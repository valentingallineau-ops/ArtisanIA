import test from "node:test";
import assert from "node:assert/strict";
import worker from "../backend/worker/src/index.js";
import { TRUSTED_ORIGINS } from "../backend/worker/src/auth.js";

const env = {
  APP_ENV: "test",
  AUTH_SIGNUPS_ENABLED: "false"
};

test("health endpoint returns a minimal status without exposing secrets", async () => {
  const response = await worker.fetch(new Request("http://localhost:8787/api/health"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    service: "artisania-api",
    environment: "test"
  });
});

test("unknown paths return JSON 404", async () => {
  const response = await worker.fetch(new Request("http://localhost:8787/nope"), env);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "not_found");
});

test("authentication stays closed when no local secret/database is configured", async () => {
  const response = await worker.fetch(new Request("http://localhost:8787/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "demo@example.test", password: "not-a-real-password" })
  }), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "auth_not_configured");
});

test("private API refuses requests until authentication is configured", async () => {
  const response = await worker.fetch(new Request("http://localhost:8787/api/v1/tenants"), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "auth_not_configured");
});

test("unknown origins cannot use credentialed CORS", async () => {
  const response = await worker.fetch(new Request("http://localhost:8787/api/health", {
    headers: { Origin: "https://untrusted.example" }
  }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});

test("preflight requests from unknown origins are rejected", async () => {
  const response = await worker.fetch(new Request("http://localhost:8787/api/v1/tenants", {
    method: "OPTIONS",
    headers: { Origin: "https://untrusted.example" }
  }), env);
  assert.equal(response.status, 403);
});

test("local app origins on ports 4173 and 8000 are allowed for CORS and Better Auth", async () => {
  for (const origin of ["http://127.0.0.1:4173", "http://127.0.0.1:8000"]) {
    const response = await worker.fetch(new Request("http://localhost:8787/api/health", {
      headers: { Origin: origin }
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");
    assert.ok(TRUSTED_ORIGINS.includes(origin), origin + " must also be trusted by Better Auth.");
  }
});
