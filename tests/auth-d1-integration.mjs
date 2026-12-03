import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const token = process.env.LOCAL_MIGRATION_TOKEN;
if (!token) throw new Error("LOCAL_MIGRATION_TOKEN is required for the local-only test.");

function startWrangler(config, port) {
  return spawn("npx", [
    "wrangler", "dev", "--config", config, "--local",
    "--ip", "127.0.0.1", "--port", String(port)
  ], { stdio: "ignore", env: process.env });
}

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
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

async function migrate(url) {
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(response.status, 200, "Better Auth D1 migration must succeed.");
  return response.json();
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
  console.log("Better Auth D1 migration passed:", { first, second });
} finally {
  migrator.kill("SIGTERM");
}

const api = startWrangler("wrangler.jsonc", 8787);
try {
  await waitForServer("http://127.0.0.1:8787/api/health", api);

  const health = await fetch("http://127.0.0.1:8787/api/health");
  assert.equal(health.status, 200);

  const signup = await fetch("http://127.0.0.1:8787/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Compte de test",
      email: "test@example.invalid",
      password: "not-a-real-password"
    })
  });
  assert.equal(signup.status, 503, "Public sign-up must remain disabled.");
  assert.equal((await signup.json()).error, "signups_disabled");

  const signin = await fetch("http://127.0.0.1:8787/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "missing@example.invalid",
      password: "not-a-real-password"
    })
  });
  assert.ok(signin.status < 500, `Better Auth should handle the sign-in request; received ${signin.status}.`);
  assert.notEqual(signin.status, 503, "A configured D1 schema must not be reported as unavailable.");

  console.log("Better Auth D1 runtime passed: API reachable, sign-up closed, sign-in handled.");
} finally {
  api.kill("SIGTERM");
}
