import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const token = process.env.LOCAL_MIGRATION_TOKEN;
if (!token) throw new Error("LOCAL_MIGRATION_TOKEN is required for the local-only test.");

function startWrangler(config, port) {
  const child = spawn("npx", [
    "wrangler", "dev", "--config", config, "--local",
    "--ip", "127.0.0.1", "--port", String(port)
  ], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
  child.capturedOutput = "";
  child.stdout.on("data", chunk => { child.capturedOutput += chunk.toString(); });
  child.stderr.on("data", chunk => { child.capturedOutput += chunk.toString(); });
  return child;
}

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error("Wrangler exited before the local test server became ready.");
    }
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch {
      // Wrangler is still starting its local runtime.
    }
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  throw new Error("Timed out while waiting for the local Wrangler server.");
}

async function waitForVerificationUrl(child, email) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const lines = child.capturedOutput.split(/\r?\n/);
    for (const line of lines) {
      const marker = "AUTH_TEST_VERIFICATION ";
      const index = line.indexOf(marker);
      if (index < 0) continue;
      try {
        const payload = JSON.parse(line.slice(index + marker.length));
        if (payload.email === email && typeof payload.url === "string") return payload.url;
      } catch {
        // Wait for a complete log line.
      }
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("The local test inbox did not receive a verification link.");
}

async function migrate(url) {
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(response.status, 200, "Better Auth D1 migration must succeed.");
  return response.json();
}

async function createVerifiedUser(baseUrl, child, { name, email, password }) {
  const signup = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "http://localhost:4173" },
    body: JSON.stringify({ name, email, password })
  });
  assert.ok(signup.status < 300, `Local sign-up should succeed; received ${signup.status}: ${await signup.clone().text()}`);

  const blockedSignin = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "http://localhost:4173" },
    body: JSON.stringify({ email, password })
  });
  assert.equal(blockedSignin.status, 403, "Unverified accounts must not receive a session.");

  const verificationUrl = await waitForVerificationUrl(child, email);
  const verification = await fetch(verificationUrl, { redirect: "manual" });
  assert.ok(
    verification.status === 302 || verification.status === 200,
    `Email verification should succeed; received ${verification.status}: ${await verification.clone().text()}`
  );

  const signin = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "http://localhost:4173" },
    body: JSON.stringify({ email, password })
  });
  assert.equal(signin.status, 200, `Verified user should sign in; received ${signin.status}: ${await signin.clone().text()}`);
  const rawCookie = signin.headers.get("set-cookie");
  assert.ok(rawCookie, "Successful sign-in must set a session cookie.");
  const sessionCookie = rawCookie.split(",").map(value => value.trim()).find(value => value.startsWith("better-auth.session_token=") || value.startsWith("__Secure-better-auth.session_token="));
  assert.ok(sessionCookie, "A Better Auth session cookie must be present.");
  return sessionCookie.split(";")[0];
}

const migrator = startWrangler("wrangler.auth-migrate.jsonc", 8790);
try {
  const migrationUrl = "http://127.0.0.1:8790/";
  await waitForServer(migrationUrl, migrator);

  const first = await migrate(migrationUrl);
  assert.equal(first.ok, true);
  assert.equal(first.migrationMode, "local-only");
  assert.ok(first.createdTables >= 4, "A fresh local D1 database must receive Better Auth core tables.");

  const second = await migrate(migrationUrl);
  assert.equal(second.createdTables, 0, "A second migration run must not recreate tables.");
  assert.equal(second.addedColumns, 0, "A second migration run must not add duplicate columns.");
  console.log("Better Auth D1 migration passed: fresh and idempotent.");
} finally {
  migrator.kill("SIGTERM");
}

const api = startWrangler("wrangler.auth-test.jsonc", 8787);
try {
  const baseUrl = "http://127.0.0.1:8787";
  await waitForServer(`${baseUrl}/api/health`, api);

  const userA = {
    name: "Entreprise test A",
    email: `artisan-a-${Date.now()}@example.invalid`,
    password: "Local-test-password-A-2026!"
  };
  const userB = {
    name: "Entreprise test B",
    email: `artisan-b-${Date.now()}@example.invalid`,
    password: "Local-test-password-B-2026!"
  };

  const cookieA = await createVerifiedUser(baseUrl, api, userA);
  const cookieB = await createVerifiedUser(baseUrl, api, userB);

  const meA = await fetch(`${baseUrl}/api/v1/me`, { headers: { Cookie: cookieA } });
  assert.equal(meA.status, 200);
  const profileA = await meA.json();
  assert.equal(profileA.user.email, userA.email);
  assert.deepEqual(profileA.memberships, []);

  const tenantAResponse = await fetch(`${baseUrl}/api/v1/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: "Atelier de test A" })
  });
  assert.equal(tenantAResponse.status, 201);
  const tenantA = (await tenantAResponse.json()).tenant;
  assert.equal(tenantA.role, "owner");
  assert.equal(tenantA.plan, "free");

  const tenantBResponse = await fetch(`${baseUrl}/api/v1/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ name: "Atelier de test B" })
  });
  assert.equal(tenantBResponse.status, 201);
  const tenantB = (await tenantBResponse.json()).tenant;
  assert.notEqual(tenantA.id, tenantB.id);

  const listA = await fetch(`${baseUrl}/api/v1/tenants`, { headers: { Cookie: cookieA } });
  const listB = await fetch(`${baseUrl}/api/v1/tenants`, { headers: { Cookie: cookieB } });
  assert.deepEqual((await listA.json()).tenants.map(item => item.id), [tenantA.id]);
  assert.deepEqual((await listB.json()).tenants.map(item => item.id), [tenantB.id]);

  const invalidCompany = await fetch(`${baseUrl}/api/v1/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: " ".repeat(2) })
  });
  assert.equal(invalidCompany.status, 400);

  const publicHealth = await fetch(`${baseUrl}/api/health`);
  assert.equal(publicHealth.status, 200);

  const signupDisabled = await fetch("http://127.0.0.1:8787/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Blocked", email: "blocked@example.invalid", password: "Local-test-password!" })
  });
  assert.ok(signupDisabled.status < 500, "This dedicated local test config is the only one with sign-ups enabled.");

  console.log("Better Auth full local flow passed: verification gate, session cookies, tenant onboarding and isolation.");
} finally {
  api.kill("SIGTERM");
}
