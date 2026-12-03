import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const token = process.env.LOCAL_MIGRATION_TOKEN;
if (!token) throw new Error("LOCAL_MIGRATION_TOKEN is required for the local-only test.");

function startWrangler(config, port) {
  const child = spawn("npx", [
    "wrangler", "dev", "--config", config, "--local",
    "--ip", "127.0.0.1", "--port", String(port)
  ], {
    stdio: "ignore",
    env: process.env
  });
  return child;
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

const migrator = startWrangler("wrangler.auth-migrate.jsonc", 8790);
try {
  await waitForServer("http://127.0.0.1:8790/", migrator);

  const migration = await fetch("http://127.0.0.1:8790/", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(migration.status, 200, "Better Auth D1 migration must succeed.");
  const migrationResult = await migration.json();
  assert.equal(migrationResult.ok, true);
  assert.equal(migrationResult.migrationMode, "local-only");
  assert.ok(migrationResult.createdTables + migrationResult.addedColumns >= 0);
  console.log("Better Auth D1 migration passed:", migrationResult);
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
