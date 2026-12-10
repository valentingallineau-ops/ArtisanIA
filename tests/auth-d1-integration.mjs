import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const token = process.env.LOCAL_MIGRATION_TOKEN;
if (!token) throw new Error("LOCAL_MIGRATION_TOKEN is required for the local-only test.");

function canonicalJSON(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJSON).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJSON(value[key])).join(",") + "}";
  return JSON.stringify(value);
}

function checksum(value) {
  return createHash("sha256").update(canonicalJSON(value)).digest("hex");
}

function http(url, options = {}) {
  return fetch(url, {
    ...options,
    signal: options.signal || AbortSignal.timeout(12_000)
  });
}

function executeLocalSql(sql) {
  const result = spawnSync("npx", [
    "wrangler", "--config", "wrangler.auth-test.jsonc", "d1", "execute", "artisania-local", "--local", "--command", sql
  ], { encoding: "utf8", timeout: 30_000 });
  if (result.error || result.status !== 0) {
    throw new Error("Local D1 SQL setup failed: " + (result.stderr || result.error?.message || result.stdout));
  }
  console.log("auth-test: local D1 role seed output", result.stdout.trim());
  return result.stdout;
}

function startWrangler(config, port) {
  const child = spawn("npx", [
    "wrangler", "dev", "--config", config, "--local",
    "--ip", "127.0.0.1", "--port", String(port)
  ], {
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
    // A dedicated process group lets CI stop Wrangler and its workerd children together.
    detached: process.platform !== "win32"
  });
  child.capturedOutput = "";
  child.stdout.on("data", chunk => { child.capturedOutput += chunk.toString(); });
  child.stderr.on("data", chunk => { child.capturedOutput += chunk.toString(); });
  return child;
}

function signalWranglerTree(child, signal) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    if (signal === "SIGKILL") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    } else {
      // Windows does not support POSIX process groups; taskkill /T is used for final cleanup.
      child.kill(signal);
    }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    try { child.kill(signal); } catch {}
  }
}

async function waitForClose(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return true;
  return new Promise(resolve => {
    const onClose = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.off("close", onClose);
      resolve(false);
    }, timeoutMs);
    child.once("close", onClose);
  });
}

async function stopWrangler(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  signalWranglerTree(child, "SIGTERM");
  const closed = await waitForClose(child, 5000);
  if (!closed) {
    signalWranglerTree(child, "SIGKILL");
    await waitForClose(child, 2000);
  }
  // Do not leave inherited pipes open if a platform fails to report process closure.
  child.stdout?.destroy();
  child.stderr?.destroy();
}

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const diagnostics = String(child.capturedOutput || "").split(String.fromCharCode(10)).slice(-80).join(String.fromCharCode(10));
      throw new Error(`Wrangler exited before the local server became ready (${child.exitCode ?? child.signalCode}).` + String.fromCharCode(10) + diagnostics);
    }
    try {
      const response = await http(url);
      if (response.status < 500) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  const diagnostics = String(child.capturedOutput || "").split(String.fromCharCode(10)).slice(-80).join(String.fromCharCode(10));
  throw new Error("Timed out while waiting for the local Wrangler server." + String.fromCharCode(10) + diagnostics);
}

async function waitForVerificationUrl(child, email) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    for (const line of child.capturedOutput.split(/\r?\n/)) {
      const marker = "AUTH_TEST_VERIFICATION ";
      const index = line.indexOf(marker);
      if (index < 0) continue;
      try {
        const payload = JSON.parse(line.slice(index + marker.length));
        if (payload.email === email && typeof payload.url === "string") return payload.url;
      } catch {}
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("The local test inbox did not receive a verification link.");
}

async function migrate(url) {
  const response = await http(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(response.status, 200, "Better Auth D1 migration must succeed.");
  return response.json();
}

function applyBusinessSchema() {
  const result = spawnSync("npx", [
    "wrangler", "--config", "wrangler.auth-test.jsonc",
    "d1", "migrations", "apply", "artisania-local", "--local"
  ], { encoding: "utf8", timeout: 60_000 });
  if (result.error || result.status !== 0) {
    throw new Error("Local D1 business schema migration failed: " +
      (result.stderr || result.error?.message || result.stdout));
  }
  console.log("auth-test: business D1 schema applied", result.stdout.trim());
}

async function createVerifiedUser(baseUrl, child, user) {
  const signup = await http(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "http://localhost:4173" },
    body: JSON.stringify(user)
  });
  assert.ok(signup.status < 300, `Local sign-up should succeed; received ${signup.status}: ${await signup.clone().text()}`);

  const blockedSignin = await http(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "http://localhost:4173" },
    body: JSON.stringify({ email: user.email, password: user.password })
  });
  assert.equal(blockedSignin.status, 403, "Unverified accounts must not receive a session.");

  const verificationUrl = await waitForVerificationUrl(child, user.email);
  const verification = await http(verificationUrl, { redirect: "manual" });
  assert.ok(verification.status === 302 || verification.status === 200,
    `Email verification should succeed; received ${verification.status}: ${await verification.clone().text()}`);

  const signin = await http(`${baseUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "http://localhost:4173" },
    body: JSON.stringify({ email: user.email, password: user.password })
  });
  assert.equal(signin.status, 200, `Verified user should sign in; received ${signin.status}: ${await signin.clone().text()}`);
  const cookies = signin.headers.getSetCookie?.() || [signin.headers.get("set-cookie") || ""];
  const sessionCookie = cookies.map(value => value.match(/(?:__Secure-)?better-auth\.session_token=[^;,]+/)?.[0]).find(Boolean);
  assert.ok(sessionCookie, "A Better Auth session cookie must be present.");
  return sessionCookie;
}

const migrator = startWrangler("wrangler.auth-migrate.jsonc", 8790);
try {
  const migrationUrl = "http://127.0.0.1:8790/";
  await waitForServer(migrationUrl, migrator);
  console.log("auth-test: applying Better Auth D1 migrations");
  const first = await migrate(migrationUrl);
  assert.equal(first.ok, true);
  assert.equal(first.migrationMode, "local-only");
  assert.ok(first.createdTables >= 4);
  const second = await migrate(migrationUrl);
  assert.equal(second.createdTables, 0);
  assert.equal(second.addedColumns, 0);
  console.log("Better Auth D1 migration passed: fresh and idempotent.");
  applyBusinessSchema();
} finally {
  await stopWrangler(migrator);
}

const api = startWrangler("wrangler.auth-test.jsonc", 8787);
try {
  const baseUrl = "http://127.0.0.1:8787";
  await waitForServer(`${baseUrl}/api/health`, api);

  const stamp = Date.now();
  const userA = {
    name: "Entreprise test A",
    email: `artisan-a-${stamp}@example.invalid`,
    password: "Local-test-password-A-2026!"
  };
  const userB = {
    name: "Entreprise test B",
    email: `artisan-b-${stamp}@example.invalid`,
    password: "Local-test-password-B-2026!"
  };

  console.log("auth-test: verifying first test account");
  const cookieA = await createVerifiedUser(baseUrl, api, userA);
  console.log("auth-test: verifying second test account");
  const cookieB = await createVerifiedUser(baseUrl, api, userB);

  const meA = await http(`${baseUrl}/api/v1/me`, { headers: { Cookie: cookieA } });
  assert.equal(meA.status, 200, `Authenticated profile should load: ${await meA.clone().text()}`);
  const profileA = await meA.json();
  assert.equal(profileA.user.email, userA.email);
  assert.deepEqual(profileA.memberships, []);
  const meB = await http(`${baseUrl}/api/v1/me`, { headers: { Cookie: cookieB } });
  assert.equal(meB.status, 200);
  const profileB = await meB.json();
  assert.equal(profileB.user.email, userB.email);

  console.log("auth-test: creating first tenant");
  const tenantAResponse = await http(`${baseUrl}/api/v1/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: "Atelier de test A" })
  });
  assert.equal(tenantAResponse.status, 201);
  const tenantA = (await tenantAResponse.json()).tenant;
  assert.equal(tenantA.role, "owner");
  assert.equal(tenantA.plan, "free");

  const tenantBResponse = await http(`${baseUrl}/api/v1/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ name: "Atelier de test B" })
  });
  assert.equal(tenantBResponse.status, 201);
  const tenantB = (await tenantBResponse.json()).tenant;

  console.log("auth-test: company profile persistence and tenant isolation");
  const companySettingsUrl = baseUrl + "/api/v1/tenants/" + tenantA.id + "/company-settings";
  const initialCompanySettings = await http(companySettingsUrl,{headers:{Cookie:cookieA}});
  assert.equal(initialCompanySettings.status,200);
  assert.deepEqual(await initialCompanySettings.json(),{settings:{}});
  const saveCompanySettings = await http(companySettingsUrl,{method:"PATCH",headers:{Cookie:cookieA,"Content-Type":"application/json"},body:JSON.stringify({legal_name:"Atelier A SARL",siren:"123456789",vat_exempt:true,quote_validity_days:30,default_deposit_percent:25})});
  assert.equal(saveCompanySettings.status,200,await saveCompanySettings.clone().text());
  const savedSettings=(await saveCompanySettings.json()).settings;
  assert.equal(savedSettings.legal_name,"Atelier A SARL");
  assert.equal(savedSettings.vat_exempt,1);
  assert.equal(savedSettings.default_deposit_percent,25);
  const crossTenantSettings=await http(companySettingsUrl,{headers:{Cookie:cookieB}});
  assert.equal(crossTenantSettings.status,404);
  const invalidSettings=await http(companySettingsUrl,{method:"PATCH",headers:{Cookie:cookieA,"Content-Type":"application/json"},body:JSON.stringify({default_deposit_percent:101})});
  assert.equal(invalidSettings.status,400);

  assert.notEqual(tenantA.id, tenantB.id);

  console.log("auth-test: verifying server-side platform roles");
  const noPlatformRole = await http(baseUrl + "/api/v1/platform/me", { headers: { Cookie: cookieB } });
  assert.equal(noPlatformRole.status, 403, "Ordinary artisan accounts must not enter the platform console.");
  const nowForRole = new Date().toISOString();
  assert.match(profileA.user.id, /^[0-9a-f-]{36}$/i, "The authenticated user must have a server-generated UUID.");
  executeLocalSql("INSERT INTO platform_roles(user_id,role,granted_by_user_id,created_at) VALUES ('" +
    profileA.user.id + "','platform_admin',NULL,'" + nowForRole + "')");
  executeLocalSql("INSERT INTO platform_roles(user_id,role,granted_by_user_id,created_at) VALUES ('" +
    profileB.user.id + "','support',NULL,'" + nowForRole + "')");
  const platformMe = await http(baseUrl + "/api/v1/platform/me", { headers: { Cookie: cookieA } });
  assert.equal(platformMe.status, 200);
  assert.equal((await platformMe.json()).role, "platform_admin");
  const supportMe = await http(baseUrl + "/api/v1/platform/me", { headers: { Cookie: cookieB } });
  assert.equal(supportMe.status, 200);
  assert.equal((await supportMe.json()).role, "support");
  const supportOverview = await http(baseUrl + "/api/v1/platform/overview", { headers: { Cookie: cookieB } });
  assert.equal(supportOverview.status, 200, "Support may consult platform overview.");
  const supportTenants = await http(baseUrl + "/api/v1/platform/tenants", { headers: { Cookie: cookieB } });
  assert.equal(supportTenants.status, 200, "Support may consult the tenant list.");
  const platformOverview = await http(baseUrl + "/api/v1/platform/overview", { headers: { Cookie: cookieA } });
  assert.equal(platformOverview.status, 200);
  assert.equal((await platformOverview.json()).overview.tenants, 2);
  const platformTenants = await http(baseUrl + "/api/v1/platform/tenants", { headers: { Cookie: cookieA } });
  assert.deepEqual((await platformTenants.json()).tenants.map(item => item.id).sort(), [tenantA.id, tenantB.id].sort());
  const supportPatchDenied = await http(baseUrl + "/api/v1/platform/tenants/" + tenantB.id + "/status", {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ status: "suspended" })
  });
  assert.equal(supportPatchDenied.status, 403);
  const suspendTenant = await http(baseUrl + "/api/v1/platform/tenants/" + tenantB.id + "/status", {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "suspended" })
  });
  assert.equal(suspendTenant.status, 200);
  assert.equal((await suspendTenant.json()).tenant.status, "suspended");
  const reactivateTenant = await http(baseUrl + "/api/v1/platform/tenants/" + tenantB.id + "/status", {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "active" })
  });
  assert.equal(reactivateTenant.status, 200);
  const platformAudit = await http(baseUrl + "/api/v1/platform/audit-events", { headers: { Cookie: cookieA } });
  assert.equal(platformAudit.status, 200);
  assert.ok((await platformAudit.json()).events.some(event => event.action === "platform.tenant_status_changed"));
  executeLocalSql("DELETE FROM platform_roles WHERE user_id IN ('" + profileA.user.id + "','" + profileB.user.id + "')");

  const listA = await http(`${baseUrl}/api/v1/tenants`, { headers: { Cookie: cookieA } });
  const listB = await http(`${baseUrl}/api/v1/tenants`, { headers: { Cookie: cookieB } });
  const listedA = (await listA.json()).tenants;
  const listedB = (await listB.json()).tenants;
  assert.deepEqual(listedA.map(item => item.id), [tenantA.id]);
  assert.deepEqual(listedB.map(item => item.id), [tenantB.id]);
  assert.equal(listedA[0].plan, "free");
  assert.equal(listedA[0].plan_label, "Gratuit - prototype");
  assert.equal(listedA[0].subscription_status, "free");

  const detailsA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}`, { headers: { Cookie: cookieA } });
  assert.equal(detailsA.status, 200);
  assert.equal((await detailsA.json()).tenant.id, tenantA.id);

  console.log("auth-test: testing tenant-scoped migration preview lifecycle");
  const migrationManifest = {
    plan_digest: "a".repeat(64),
    ready_for_import: true,
    requires_review: false,
    source_count: 1,
    document_count: 0,
    document_blob_count: 1,
    error_count: 0,
    warning_count: 0,
    source_conflict_count: 0,
    excluded_examples_count: 0,
    collection_counts: { clients: 1, prospects: 0, jobs: 0 }
  };
  const migrationPreviewResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ source_format: "artisania-v1-v6-full-backup", source_version: "1", manifest: migrationManifest })
  });
  assert.equal(migrationPreviewResponse.status, 201, `Migration preview should succeed: ${await migrationPreviewResponse.clone().text()}`);
  const migrationPreview = (await migrationPreviewResponse.json()).importJob;
  assert.equal(migrationPreview.status, "preview");
  assert.equal(migrationPreview.manifest.plan_digest, migrationManifest.plan_digest);

  const migrationJobsA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, { headers: { Cookie: cookieA } });
  assert.equal(migrationJobsA.status, 200);
  assert.deepEqual((await migrationJobsA.json()).importJobs.map(item => item.id), [migrationPreview.id]);
  const migrationDetailA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationPreview.id}`, { headers: { Cookie: cookieA } });
  assert.equal(migrationDetailA.status, 200);
  assert.equal((await migrationDetailA.json()).importJob.manifest.plan_digest, migrationManifest.plan_digest);
  const migrationCrossTenant = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationPreview.id}`, { headers: { Cookie: cookieB } });
  assert.equal(migrationCrossTenant.status, 404, "Another tenant must not read migration previews.");

  const migrationConfirmManifest = {
    ...migrationManifest,
    plan_digest: "b".repeat(64)
  };
  const migrationConfirmCreate = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ source_format: "artisania-v1-v6-full-backup", source_version: "1", manifest: migrationConfirmManifest })
  });
  assert.equal(migrationConfirmCreate.status, 201);
  const migrationConfirmJob = (await migrationConfirmCreate.json()).importJob;
  const changedPlanConfirm = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationConfirmJob.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ confirm_import: true, plan_digest: "c".repeat(64) })
  });
  assert.equal(changedPlanConfirm.status, 409, "Confirmation must be bound to the exact preview fingerprint.");
  const implicitConfirm = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationConfirmJob.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ confirm_import: false, plan_digest: migrationConfirmManifest.plan_digest })
  });
  assert.equal(implicitConfirm.status, 400, "Confirmation must be an explicit user action.");
  const migrationCrossTenantConfirm = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationConfirmJob.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ confirm_import: true, plan_digest: migrationConfirmManifest.plan_digest })
  });
  assert.equal(migrationCrossTenantConfirm.status, 404, "Another tenant must not confirm a migration preview.");
  const confirmedMigration = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationConfirmJob.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ confirm_import: true, plan_digest: migrationConfirmManifest.plan_digest })
  });
  assert.equal(confirmedMigration.status, 200);
  const confirmedMigrationPayload = await confirmedMigration.json();
  assert.equal(confirmedMigrationPayload.importJob.status, "confirmed");
  assert.equal(confirmedMigrationPayload.importStarted, false);
  const repeatedConfirmation = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationConfirmJob.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ confirm_import: true, plan_digest: migrationConfirmManifest.plan_digest })
  });
  assert.equal(repeatedConfirmation.status, 200, "The same confirmation must be idempotent.");
  assert.equal((await repeatedConfirmation.json()).alreadyConfirmed, true);

  console.log("auth-test: importing tenant-scoped client, prospect, supplier and job batches");
  const batchManifest = {
    ...migrationManifest,
    plan_digest: "f".repeat(64),
    collection_counts: { priceItems: 1, clients: 1, prospects: 1, suppliers: 1, jobs: 1, tasks: 1, taskActions: 1, calendarEvents: 1, notes: 1, materials: 1, purchaseLists: 1, purchaseListLines: 1, purchaseOrders: 1, purchaseOrderLines: 1, quotes: 1, quoteLines: 1, invoices: 1, invoicePayments: 1, expenses: 1, bankTransactions: 1, communications: 1, communicationTemplates: 1, inboundRequests: 1, brainEntities: 2, brainLinks: 1, documents: 1 }
  };
  const batchPreviewResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ source_format: "artisania-v1-v6-full-backup", source_version: "1", manifest: batchManifest })
  });
  assert.equal(batchPreviewResponse.status, 201);
  const batchJob = (await batchPreviewResponse.json()).importJob;
  const batchConfirm = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ confirm_import: true, plan_digest: batchManifest.plan_digest })
  });
  assert.equal(batchConfirm.status, 200);

  const importedClient = {
    source_key: "artisania.business.v2", legacy_id: "legacy-client-import-1",
    name: "Client migré test", address: "1 rue du Test", phone: "0600000001",
    email: "client-migre@example.invalid", notes: "Import de validation",
    created_at: "2026-12-07T10:00:00.000Z", updated_at: "2026-12-07T10:00:00.000Z",
    legacy_payload_json: JSON.stringify({ id: "legacy-client-import-1", name: "Client migré test" })
  };
  const clientBatch = { collection: "clients", batch_number: 1, records: [importedClient] };
  clientBatch.checksum_sha256 = checksum(clientBatch.records);
  const badChecksum = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ ...clientBatch, checksum_sha256: "0".repeat(64) })
  });
  assert.equal(badChecksum.status, 409, "The server must reject a batch whose content does not match its checksum.");

  const crossTenantBatch = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify(clientBatch)
  });
  assert.equal(crossTenantBatch.status, 404, "A different tenant must not import into this tenant.");

  const clientBatchResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify(clientBatch)
  });
  assert.equal(clientBatchResponse.status, 201, `Client batch must import: ${await clientBatchResponse.clone().text()}`);
  const clientBatchResult = await clientBatchResponse.json();
  assert.equal(clientBatchResult.batch.imported_records, 1);
  assert.equal(clientBatchResult.collection.completed, true);

  const repeatedClientBatch = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify(clientBatch)
  });
  assert.equal(repeatedClientBatch.status, 200);
  assert.equal((await repeatedClientBatch.json()).alreadyProcessed, true, "Retrying a completed batch must not duplicate records.");

  const importedProspect = {
    source_key: "artisania.business.v2", legacy_id: "legacy-prospect-import-1",
    name: "Prospect migré test", phone: "0600000002", email: "prospect-migre@example.invalid",
    origin: "site", need: "Réparation", status: "new", next_contact_at: "2026-12-10",
    notes: null, created_at: "2026-12-07T10:00:00.000Z", updated_at: "2026-12-07T10:00:00.000Z",
    legacy_payload_json: JSON.stringify({ id: "legacy-prospect-import-1", name: "Prospect migré test" })
  };
  const prospectBatch = { collection: "prospects", batch_number: 2, records: [importedProspect] };
  prospectBatch.checksum_sha256 = checksum(prospectBatch.records);
  const prospectBatchResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify(prospectBatch)
  });
  assert.equal(prospectBatchResponse.status, 201, `Prospect batch must import: ${await prospectBatchResponse.clone().text()}`);
  assert.equal((await prospectBatchResponse.json()).importJob.status, "running", "The migration stays open while suppliers and jobs remain.");

  const importedSupplier = {
    source_key: "artisania.business.v2", legacy_id: "legacy-supplier-import-1",
    name: "Fournisseur migré test", category: "Bois", contact: "Camille",
    phone: "0600000003", email: "fournisseur-migre@example.invalid", website: "https://example.invalid",
    terms: "Paiement à 30 jours", notes: "Fiche fournisseur de test",
    created_at: "2026-12-07T10:00:00.000Z", updated_at: "2026-12-07T10:00:00.000Z",
    legacy_payload_json: JSON.stringify({ id: "legacy-supplier-import-1", name: "Fournisseur migré test" })
  };
  const supplierBatch = { collection: "suppliers", batch_number: 3, records: [importedSupplier] };
  supplierBatch.checksum_sha256 = checksum(supplierBatch.records);
  const supplierBatchResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify(supplierBatch)
  });
  assert.equal(supplierBatchResponse.status, 201, `Supplier batch must import: ${await supplierBatchResponse.clone().text()}`);

  const invalidLinkedJob = {
    source_key: "artisania.business.v2", legacy_id: "legacy-job-import-1",
    client_legacy_id: "missing-client", title: "Chantier lié au client",
    address: "2 rue du Test", status: "planned", start_date: "2026-12-08",
    end_date: "2026-12-20", notes: null, created_at: "2026-12-07T10:00:00.000Z",
    updated_at: "2026-12-07T10:00:00.000Z",
    legacy_payload_json: JSON.stringify({ id: "legacy-job-import-1", clientId: "missing-client", title: "Chantier lié au client" })
  };
  const invalidJobBatch = { collection: "jobs", batch_number: 4, records: [invalidLinkedJob] };
  invalidJobBatch.checksum_sha256 = checksum(invalidJobBatch.records);
  const unresolvedJobRelation = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify(invalidJobBatch)
  });
  assert.equal(unresolvedJobRelation.status, 409, "A job must not be imported with a missing client mapping.");

  const importedJob = { ...invalidLinkedJob, client_legacy_id: "legacy-client-import-1" };
  importedJob.legacy_payload_json = JSON.stringify({ id: "legacy-job-import-1", clientId: "legacy-client-import-1", title: "Chantier lié au client" });
  const jobBatch = { collection: "jobs", batch_number: 4, records: [importedJob] };
  jobBatch.checksum_sha256 = checksum(jobBatch.records);
  const jobBatchResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify(jobBatch)
  });
  assert.equal(jobBatchResponse.status, 201, `Job batch must import: ${await jobBatchResponse.clone().text()}`);
  assert.equal((await jobBatchResponse.json()).importJob.status, "running", "The migration remains open while tasks, task actions, events and notes remain.");

  const relatedRecords = [
    { collection: "tasks", batch_number: 5, records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-task-import-1", client_legacy_id: "legacy-client-import-1", job_legacy_id: "legacy-job-import-1", title: "Appeler le client", due_date: "2026-12-09", priority: "high", status: "todo", notes: "Tâche migrée", created_at: "2026-12-07T10:00:00.000Z", updated_at: "2026-12-07T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-task-import-1", title: "Appeler le client" }) }] },
    { collection: "taskActions", batch_number: 6, records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-task-action-import-1", parent_legacy_id: "legacy-task-import-1", title: "Préparer les photos", due_date: "2026-12-08", due_time: "08:30", status: "todo", legacy_payload_json: JSON.stringify({ id: "legacy-task-action-import-1", title: "Préparer les photos" }) }] },
    { collection: "calendarEvents", batch_number: 7, records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-event-import-1", client_legacy_id: "legacy-client-import-1", job_legacy_id: "legacy-job-import-1", title: "Visite du chantier", event_date: "2026-12-10", event_time: "09:30", place: "Sur place", status: "planned", notes: null, created_at: "2026-12-07T10:00:00.000Z", updated_at: "2026-12-07T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-event-import-1", title: "Visite du chantier" }) }] },
    { collection: "notes", batch_number: 8, records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-note-import-1", client_legacy_id: "legacy-client-import-1", job_legacy_id: "legacy-job-import-1", title: "Compte rendu", note_date: "2026-12-07", content: "Premier échange avec le client.", created_at: "2026-12-07T10:00:00.000Z", updated_at: "2026-12-07T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-note-import-1", title: "Compte rendu" }) }] },
    { collection: "priceItems", batch_number: 9, records: [{ source_key: "artisania.v1", legacy_id: "legacy-price-import-1", category: "Bois", label: "Douglas raboté", unit: "m³", unit_price_cents: 2500, verified: 1, updated_at: "2026-12-07", legacy_payload_json: JSON.stringify({ id: "legacy-price-import-1", label: "Douglas raboté", pu: 25 }) }] },
    { collection: "quotes", batch_number: 10, records: [{ source_key: "artisania.v1", legacy_id: "legacy-quote-import-1", client_legacy_id: "legacy-client-import-1", job_legacy_id: "legacy-job-import-1", quote_number: "DEV-2026-001", quote_date: "2026-12-07", status: "draft", vat_rate_basis_points: 2000, validity_days: 30, deposit_percent: 30, subtotal_cents: 10000, vat_cents: 2000, total_cents: 12000, client_name_snapshot: "Client migré test", client_address_snapshot: "1 rue du Test", client_phone_snapshot: "0600000001", client_email_snapshot: "client-migre@example.invalid", job_title_snapshot: "Chantier lié au client", notes: "Devis migré", sent_at: null, is_example: 0, created_at: "2026-12-07T10:00:00.000Z", updated_at: "2026-12-07T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-quote-import-1", num: "DEV-2026-001" }) }] },
    { collection: "quoteLines", batch_number: 11, records: [{ source_key: "artisania.v1", legacy_id: "legacy-quote-line-import-1", parent_legacy_id: "legacy-quote-import-1", category: "Matériaux", designation: "Fourniture de bois", quantity: 2, unit: "m²", unit_price_cents: 5000, price_legacy_id: "legacy-price-import-1", indicative: 0, note: null, line_total_cents: 10000, legacy_payload_json: JSON.stringify({ designation: "Fourniture de bois", qte: 2, pu: 50, prixId: "legacy-price-import-1" }) }] },
    { collection: "invoices", batch_number: 12, records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-invoice-import-1", client_legacy_id: "legacy-client-import-1", invoice_number: "FAC-2026-001", invoice_date: "2026-12-07", due_date: "2026-12-21", amount_cents: 12000, status: "unpaid", notes: "Facture migrée", created_at: "2026-12-07T10:00:00.000Z", updated_at: "2026-12-07T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-invoice-import-1", number: "FAC-2026-001" }) }] },
    { collection: "invoicePayments", batch_number: 13, records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-invoice-payment-import-1", parent_legacy_id: "legacy-invoice-import-1", payment_date: "2026-12-08", amount_cents: 6000, method: "virement", note: "Acompte reçu", legacy_payload_json: JSON.stringify({ id: "legacy-invoice-payment-import-1", amount: 60 }) }] },
    { collection: "expenses", batch_number: 14, records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-expense-import-1", supplier_legacy_id: "legacy-supplier-import-1", title: "Dépense migrée bois", expense_date: "2026-12-08", category: "Matériaux", amount_cents: 4000, status: "paid", notes: "Dépense migrée", created_at: "2026-12-08T10:00:00.000Z", updated_at: "2026-12-08T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-expense-import-1", title: "Dépense migrée bois" }) }] },
    { collection: "communications", batch_number: 15, records: [{ source_key: "artisania.communication.v5.2", legacy_id: "legacy-communication-import-1", client_legacy_id: "legacy-client-import-1", contact_name_snapshot: "Client migré test", communication_type: "appel", communication_date: "2026-12-08", subject: "Échange migré", body: "Premier contact historique.", follow_up_date: "2026-12-10", follow_up_done: 0, task_legacy_id: "legacy-task-import-1", created_at: "2026-12-08T10:00:00.000Z", updated_at: "2026-12-08T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-communication-import-1", subject: "Échange migré" }) }] },
    { collection: "communicationTemplates", batch_number: 16, records: [{ source_key: "artisania.communication.v5.2", legacy_id: "legacy-template-import-1", name: "Relance devis migrée", subject: "Votre devis", body: "Nous revenons vers vous concernant votre devis.", created_at: "2026-12-08T10:00:00.000Z", updated_at: "2026-12-08T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-template-import-1", name: "Relance devis migrée" }) }] },
    { collection: "inboundRequests", batch_number: 17, records: [{ source_key: "artisania.contact-agent.v6", legacy_id: "legacy-inbound-import-1", prospect_legacy_id: "legacy-prospect-import-1", source: "website", name: "Demande migrée", phone: "0600000004", email: "demande-migree@example.invalid", city: "Aubin", address: "3 rue du Test", subject: "Réparation urgente", availability: "Matin", message: "Demande de réparation historique.", priority: "high", status: "new", internal_note: "À traiter", acknowledgement_draft: "Votre demande a bien été reçue.", created_at: "2026-12-08T10:00:00.000Z", updated_at: "2026-12-08T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-inbound-import-1", name: "Demande migrée" }) }] },
    { collection: "materials", batch_number: 18, records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-material-import-1", supplier_legacy_id: "legacy-supplier-import-1", name: "Bois Douglas", reference: "DOU-001", category: "Bois", unit: "m³", unit_price_cents: 3000, price_checked_at: "2026-12-08", notes: "Matériau migré", created_at: "2026-12-08T10:00:00.000Z", updated_at: "2026-12-08T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-material-import-1", name: "Bois Douglas" }) }] },
    { collection: "purchaseLists", batch_number: 19, records: [{ source_key: "artisania.purchases.v5.1", legacy_id: "legacy-purchase-list-import-1", job_legacy_id: "legacy-job-import-1", title: "Approvisionnement chantier", status: "open", notes: "Liste migrée", created_at: "2026-12-08T10:00:00.000Z", updated_at: "2026-12-08T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-purchase-list-import-1", title: "Approvisionnement chantier" }) }] },
    { collection: "purchaseListLines", batch_number: 20, records: [{ source_key: "artisania.purchases.v5.1", legacy_id: "legacy-purchase-list-line-import-1", parent_legacy_id: "legacy-purchase-list-import-1", material_legacy_id: "legacy-material-import-1", title: "Poutres Douglas", reference: "DOU-001", unit: "m³", quantity: 2, unit_price_cents: 3000, supplier_label: "Fournisseur migré test", note: "Ligne de liste", legacy_payload_json: JSON.stringify({ title: "Poutres Douglas", quantity: 2 }) }] },
    { collection: "purchaseOrders", batch_number: 21, records: [{ source_key: "artisania.purchases.v5.1", legacy_id: "legacy-purchase-order-import-1", purchase_list_legacy_id: "legacy-purchase-list-import-1", job_legacy_id: "legacy-job-import-1", supplier_legacy_id: "legacy-supplier-import-1", order_number: "CMD-2026-001", order_date: "2026-12-08", status: "ordered", notes: "Commande migrée", created_at: "2026-12-08T10:00:00.000Z", updated_at: "2026-12-08T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-purchase-order-import-1", number: "CMD-2026-001" }) }] },
    { collection: "purchaseOrderLines", batch_number: 22, records: [{ source_key: "artisania.purchases.v5.1", legacy_id: "legacy-purchase-order-line-import-1", parent_legacy_id: "legacy-purchase-order-import-1", material_legacy_id: "legacy-material-import-1", title: "Poutres Douglas", reference: "DOU-001", unit: "m³", quantity: 2, unit_price_cents: 3000, received_quantity: 1, supplier_label: "Fournisseur migré test", note: "Ligne de commande", legacy_payload_json: JSON.stringify({ title: "Poutres Douglas", quantity: 2 }) }] },
    { collection: "bankTransactions", batch_number: 23, records: [{ source_key: "artisania.bank.v5.3", legacy_id: "legacy-bank-transaction-import-1", transaction_date: "2026-12-09", description: "Virement client migré", amount_cents: 12000, category: "Encaissement", status: "matched", linked_invoice_legacy_id: "legacy-invoice-import-1", fingerprint: "legacy-bank-fingerprint-1", notes: "Mouvement bancaire migré", created_at: "2026-12-09T10:00:00.000Z", updated_at: "2026-12-09T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-bank-transaction-import-1", description: "Virement client migré", amount: 120 }) }] },
    { collection: "brainEntities", batch_number: 24, records: [
      { source_key: "artisania.brain.memory.v1", legacy_id: "legacy-brain-entity-1", entity_type: "client_context", source_type: "client", source_id: "legacy-client-import-1", data_json: JSON.stringify({ summary: "Client intéressé par la rénovation." }), confidence: 0.95, status: "confirmed", legacy_payload_json: JSON.stringify({ id: "legacy-brain-entity-1", type: "client_context", data: { summary: "Client intéressé par la rénovation." } }) },
      { source_key: "artisania.brain.memory.v1", legacy_id: "legacy-brain-entity-2", entity_type: "job_context", source_type: "job", source_id: "legacy-job-import-1", data_json: JSON.stringify({ summary: "Projet de rénovation en cours." }), confidence: 0.9, status: "confirmed", legacy_payload_json: JSON.stringify({ id: "legacy-brain-entity-2", type: "job_context", data: { summary: "Projet de rénovation en cours." } }) }
    ] },
    { collection: "brainLinks", batch_number: 25, records: [{ source_key: "artisania.brain.memory.v1", legacy_id: "legacy-brain-link-1", from_entity_legacy_id: "legacy-brain-entity-1", to_entity_legacy_id: "legacy-brain-entity-2", link_type: "related_to", legacy_payload_json: JSON.stringify({ from: "legacy-brain-entity-1", to: "legacy-brain-entity-2", type: "related_to" }) }] },
    { collection: "documents", batch_number: 26, records: [{ source_key: "artisania.documents.v4/docs", legacy_id: "legacy-document-import-1", client_legacy_id: "legacy-client-import-1", job_legacy_id: "legacy-job-import-1", supplier_legacy_id: "legacy-supplier-import-1", name: "Facture fournisseur migrée.pdf", mime_type: "application/pdf", size_bytes: 32, sha256: "DOCUMENT_SHA_PLACEHOLDER", category: "facture", document_date: "2026-12-09", invoice_number: "FAC-2026-001", amount_cents: 4000, notes: "Document de test migré", state: "active", deleted_at: null, created_at: "2026-12-09T10:00:00.000Z", updated_at: "2026-12-09T10:00:00.000Z", legacy_payload_json: JSON.stringify({ id: "legacy-document-import-1", name: "Facture fournisseur migrée.pdf" }) }] }
  ];
  const invalidTaskAction = {
    collection: "taskActions", batch_number: 6,
    records: [{ source_key: "artisania.business.v2", legacy_id: "legacy-task-action-invalid", parent_legacy_id: "missing-task", title: "Action sans parent", legacy_payload_json: JSON.stringify({ title: "Action sans parent" }) }]
  };
  invalidTaskAction.checksum_sha256 = checksum(invalidTaskAction.records);
  const unresolvedTaskAction = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST", headers: { "content-type": "application/json", Cookie: cookieA }, body: JSON.stringify(invalidTaskAction)
  });
  assert.equal(unresolvedTaskAction.status, 409, "A task action must not be imported without its parent task mapping.");

  const invalidQuoteLine = {
    collection: "quoteLines", batch_number: 11,
    records: [{ source_key: "artisania.v1", legacy_id: "legacy-quote-line-invalid", parent_legacy_id: "missing-quote", designation: "Ligne sans devis", quantity: 1, unit_price_cents: 100, indicative: 0, line_total_cents: 100, legacy_payload_json: JSON.stringify({ designation: "Ligne sans devis" }) }]
  };
  invalidQuoteLine.checksum_sha256 = checksum(invalidQuoteLine.records);
  const unresolvedQuoteLine = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST", headers: { "content-type": "application/json", Cookie: cookieA }, body: JSON.stringify(invalidQuoteLine)
  });
  assert.equal(unresolvedQuoteLine.status, 409, "A quote line must not be imported without its parent quote mapping.");

  const documentBytes = Buffer.from("ArtisanIA private document migration test");
  const documentSha = createHash("sha256").update(documentBytes).digest("hex");
  const documentUploadHeaders = {
    Cookie: cookieA,
    "content-type": "application/octet-stream",
    "x-migration-legacy-id": encodeURIComponent("legacy-document-import-1"),
    "x-migration-source-key": "artisania.documents.v4/docs",
    "x-migration-size-bytes": String(documentBytes.length),
    "x-migration-sha256": documentSha,
    "x-migration-mime-type": "application/pdf"
  };
  const documentUpload = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/document-blobs`, {
    method: "POST", headers: documentUploadHeaders, body: documentBytes
  });
  assert.equal(documentUpload.status, 201, "The private document blob must be stored in the local R2 test bucket.");
  assert.equal((await documentUpload.json()).sha256, documentSha);
  const documentUploadReplay = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/document-blobs`, {
    method: "POST", headers: documentUploadHeaders, body: documentBytes
  });
  assert.equal(documentUploadReplay.status, 200, "The same document blob upload must be idempotent.");
  assert.equal((await documentUploadReplay.json()).alreadyUploaded, true);

  const invalidCommunication = {
    collection: "communications", batch_number: 15,
    records: [{ source_key: "artisania.communication.v5.2", legacy_id: "legacy-communication-invalid", client_legacy_id: "legacy-client-import-1", task_legacy_id: "missing-task", subject: "Échange sans tâche", legacy_payload_json: JSON.stringify({ subject: "Échange sans tâche" }) }]
  };
  invalidCommunication.checksum_sha256 = checksum(invalidCommunication.records);
  const unresolvedCommunication = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
    method: "POST", headers: { "content-type": "application/json", Cookie: cookieA }, body: JSON.stringify(invalidCommunication)
  });
  assert.equal(unresolvedCommunication.status, 409, "A communication must not link to a missing task.");

  relatedRecords[relatedRecords.length - 1].records[0].sha256 = documentSha;
  relatedRecords[relatedRecords.length - 1].records[0].size_bytes = documentBytes.length;
  for (const batch of relatedRecords) {
    batch.checksum_sha256 = checksum(batch.records);
    const response = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}/batches`, {
      method: "POST", headers: { "content-type": "application/json", Cookie: cookieA }, body: JSON.stringify(batch)
    });
    assert.equal(response.status, 201, `${batch.collection} batch must import: ${await response.clone().text()}`);
  }
  const completedImport = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${batchJob.id}`, { headers: { Cookie: cookieA } });
  assert.equal((await completedImport.json()).importJob.status, "completed", "All twenty-six first-stage collections must complete the migration.");

  const importedRows = executeLocalSql(
    "SELECT " +
    "(SELECT COUNT(*) FROM clients WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-client-import-1') AS client_count, " +
    "(SELECT COUNT(*) FROM prospects WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-prospect-import-1') AS prospect_count, " +
    "(SELECT COUNT(*) FROM suppliers WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-supplier-import-1') AS supplier_count, " +
    "(SELECT COUNT(*) FROM jobs WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-job-import-1' AND client_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='clients' AND source_id='legacy-client-import-1')) AS job_count, " +
    "(SELECT COUNT(*) FROM tasks WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-task-import-1' AND client_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='clients' AND source_id='legacy-client-import-1') AND job_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='jobs' AND source_id='legacy-job-import-1')) AS task_count, " +
    "(SELECT COUNT(*) FROM task_actions WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-task-action-import-1' AND task_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='tasks' AND source_id='legacy-task-import-1')) AS task_action_count, " +
    "(SELECT COUNT(*) FROM calendar_events WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-event-import-1' AND job_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='jobs' AND source_id='legacy-job-import-1')) AS event_count, " +
    "(SELECT COUNT(*) FROM notes WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-note-import-1' AND client_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='clients' AND source_id='legacy-client-import-1')) AS note_count, " +
    "(SELECT COUNT(*) FROM quotes WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-quote-import-1' AND client_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='clients' AND source_id='legacy-client-import-1') AND job_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='jobs' AND source_id='legacy-job-import-1')) AS quote_count, " +
    "(SELECT COUNT(*) FROM price_items WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-price-import-1') AS price_item_count, " +
    "(SELECT COUNT(*) FROM quote_lines WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-quote-line-import-1' AND quote_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='quotes' AND source_id='legacy-quote-import-1') AND price_item_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='priceItems' AND source_id='legacy-price-import-1')) AS quote_line_count, " +
    "(SELECT COUNT(*) FROM invoices WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-invoice-import-1' AND client_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='clients' AND source_id='legacy-client-import-1')) AS invoice_count, " +
    "(SELECT COUNT(*) FROM invoice_payments WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-invoice-payment-import-1' AND invoice_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='invoices' AND source_id='legacy-invoice-import-1')) AS invoice_payment_count, " +
    "(SELECT COUNT(*) FROM expenses WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-expense-import-1' AND supplier_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='suppliers' AND source_id='legacy-supplier-import-1')) AS expense_count, " +
    "(SELECT COUNT(*) FROM communications WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-communication-import-1' AND client_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='clients' AND source_id='legacy-client-import-1') AND task_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='tasks' AND source_id='legacy-task-import-1')) AS communication_count, " +
    "(SELECT COUNT(*) FROM communication_templates WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-template-import-1') AS template_count, " +
    "(SELECT COUNT(*) FROM inbound_requests WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-inbound-import-1' AND prospect_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='prospects' AND source_id='legacy-prospect-import-1')) AS inbound_request_count, " +
    "(SELECT COUNT(*) FROM materials WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-material-import-1' AND supplier_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='suppliers' AND source_id='legacy-supplier-import-1')) AS material_count, " +
    "(SELECT COUNT(*) FROM purchase_lists WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-purchase-list-import-1' AND job_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='jobs' AND source_id='legacy-job-import-1')) AS purchase_list_count, " +
    "(SELECT COUNT(*) FROM purchase_list_lines WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-purchase-list-line-import-1' AND purchase_list_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='purchaseLists' AND source_id='legacy-purchase-list-import-1') AND material_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='materials' AND source_id='legacy-material-import-1')) AS purchase_list_line_count, " +
    "(SELECT COUNT(*) FROM purchase_orders WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-purchase-order-import-1' AND purchase_list_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='purchaseLists' AND source_id='legacy-purchase-list-import-1') AND job_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='jobs' AND source_id='legacy-job-import-1') AND supplier_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='suppliers' AND source_id='legacy-supplier-import-1')) AS purchase_order_count, " +
    "(SELECT COUNT(*) FROM purchase_order_lines WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-purchase-order-line-import-1' AND purchase_order_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='purchaseOrders' AND source_id='legacy-purchase-order-import-1') AND material_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='materials' AND source_id='legacy-material-import-1')) AS purchase_order_line_count, " +
    "(SELECT COUNT(*) FROM bank_transactions WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-bank-transaction-import-1' AND linked_invoice_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='invoices' AND source_id='legacy-invoice-import-1')) AS bank_transaction_count, " +
    "(SELECT COUNT(*) FROM brain_entities WHERE tenant_id='" + tenantA.id + "' AND entity_type IN ('client_context','job_context')) AS brain_entity_count, " +
    "(SELECT COUNT(*) FROM brain_links WHERE tenant_id='" + tenantA.id + "' AND from_entity_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='brainEntities' AND source_id='legacy-brain-entity-1') AND to_entity_id=(SELECT target_id FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_type='brainEntities' AND source_id='legacy-brain-entity-2')) AS brain_link_count, " +
    "(SELECT COUNT(*) FROM documents WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-document-import-1' AND storage_status='stored' AND object_key IS NOT NULL AND sha256='" + documentSha + "' AND size_bytes=" + documentBytes.length + ") AS document_count, " +
    "(SELECT COUNT(*) FROM migration_id_map WHERE tenant_id='" + tenantA.id + "' AND source_id IN ('legacy-client-import-1','legacy-prospect-import-1','legacy-supplier-import-1','legacy-job-import-1','legacy-task-import-1','legacy-task-action-import-1','legacy-event-import-1','legacy-note-import-1','legacy-price-import-1','legacy-quote-import-1','legacy-quote-line-import-1','legacy-invoice-import-1','legacy-invoice-payment-import-1','legacy-expense-import-1','legacy-communication-import-1','legacy-template-import-1','legacy-inbound-import-1','legacy-material-import-1','legacy-purchase-list-import-1','legacy-purchase-list-line-import-1','legacy-purchase-order-import-1','legacy-purchase-order-line-import-1','legacy-bank-transaction-import-1','legacy-brain-entity-1','legacy-brain-entity-2','legacy-brain-link-1','legacy-document-import-1')) AS mapping_count"
  );
  for (const [field, expected] of [["client_count", 1], ["prospect_count", 1], ["supplier_count", 1], ["job_count", 1], ["task_count", 1], ["task_action_count", 1], ["event_count", 1], ["note_count", 1], ["price_item_count", 1], ["quote_count", 1], ["quote_line_count", 1], ["invoice_count", 1], ["invoice_payment_count", 1], ["expense_count", 1], ["communication_count", 1], ["template_count", 1], ["inbound_request_count", 1], ["material_count", 1], ["purchase_list_count", 1], ["purchase_list_line_count", 1], ["purchase_order_count", 1], ["purchase_order_line_count", 1], ["bank_transaction_count", 1], ["brain_entity_count", 2], ["brain_link_count", 1], ["document_count", 1], ["mapping_count", 27]]) {
    assert.match(importedRows, new RegExp('"' + field + '":\\s*' + expected),
      "The imported " + field + " data and its historical relation must be persisted exactly once.");
  }

  const documentIdResult = executeLocalSql(
    "SELECT id AS document_id FROM documents WHERE tenant_id='" + tenantA.id + "' AND legacy_id='legacy-document-import-1' LIMIT 1"
  );
  const documentIdMatch = documentIdResult.match(/"document_id"\s*:\s*"([^"]+)"/);
  assert.ok(documentIdMatch, "The imported document must have a server-generated target ID.");
  const documentDownload = await http(
    `${baseUrl}/api/v1/tenants/${tenantA.id}/documents/${encodeURIComponent(documentIdMatch[1])}/content`,
    { headers: { Cookie: cookieA } }
  );
  assert.equal(documentDownload.status, 200, "A member of the owning tenant can download the private document.");
  assert.equal(await documentDownload.text(), documentBytes.toString("utf8"));
  assert.match(documentDownload.headers.get("content-disposition") || "", /attachment/);
  const listedDocuments = await http(
    `${baseUrl}/api/v1/tenants/${tenantA.id}/documents`,
    { headers: { Cookie: cookieA } }
  );
  assert.equal(listedDocuments.status, 200, "The owning tenant can list its documents.");
  const listedDocumentRows = (await listedDocuments.json()).documents;
  assert.equal(listedDocumentRows.length, 1);
  assert.equal(listedDocumentRows[0].id, documentIdMatch[1]);
  assert.equal(listedDocumentRows[0].storage_status, "stored");
  assert.equal(Object.hasOwn(listedDocumentRows[0], "object_key"), false, "Private R2 object keys must never be exposed.");
  const crossTenantDocumentList = await http(
    `${baseUrl}/api/v1/tenants/${tenantA.id}/documents`,
    { headers: { Cookie: cookieB } }
  );
  assert.equal(crossTenantDocumentList.status, 404, "A different tenant cannot list private documents.");
  const crossTenantDocumentDownload = await http(
    `${baseUrl}/api/v1/tenants/${tenantA.id}/documents/${encodeURIComponent(documentIdMatch[1])}/content`,
    { headers: { Cookie: cookieB } }
  );
  assert.equal(crossTenantDocumentDownload.status, 404, "A different tenant cannot access a private document.");

  const reviewManifest = {
    ...migrationManifest,
    plan_digest: "d".repeat(64),
    requires_review: true,
    warning_count: 1
  };
  const reviewPreviewResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ source_format: "artisania-v1-v6-full-backup", source_version: "1", manifest: reviewManifest })
  });
  assert.equal(reviewPreviewResponse.status, 201);
  const reviewPreview = (await reviewPreviewResponse.json()).importJob;
  const unreviewedConfirmation = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${reviewPreview.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ confirm_import: true, plan_digest: reviewManifest.plan_digest })
  });
  assert.equal(unreviewedConfirmation.status, 409, "Warnings require explicit acknowledgement.");
  const reviewedConfirmation = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${reviewPreview.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ confirm_import: true, review_acknowledged: true, plan_digest: reviewManifest.plan_digest })
  });
  assert.equal(reviewedConfirmation.status, 200);

  const blockedManifest = {
    ...migrationManifest,
    plan_digest: "e".repeat(64),
    ready_for_import: false,
    error_count: 1
  };
  const blockedPreviewResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ source_format: "artisania-v1-v6-full-backup", source_version: "1", manifest: blockedManifest })
  });
  assert.equal(blockedPreviewResponse.status, 201);
  const blockedPreview = (await blockedPreviewResponse.json()).importJob;
  const blockedConfirmation = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${blockedPreview.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ confirm_import: true, plan_digest: blockedManifest.plan_digest })
  });
  assert.equal(blockedConfirmation.status, 409, "A plan containing errors must never be confirmed.");

  executeLocalSql("INSERT INTO memberships(tenant_id,user_id,role,status,created_at,updated_at) VALUES ('" +
    tenantA.id + "','" + profileB.user.id + "','member','active','" + nowForRole + "','" + nowForRole + "')");
  const migrationMemberDenied = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, { headers: { Cookie: cookieB } });
  assert.equal(migrationMemberDenied.status, 403, "Only tenant owners and admins may manage migrations.");
  const migrationMemberConfirmDenied = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationPreview.id}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ confirm_import: true, plan_digest: migrationManifest.plan_digest })
  });
  assert.equal(migrationMemberConfirmDenied.status, 403, "A tenant member must not confirm a migration.");
  executeLocalSql("DELETE FROM memberships WHERE tenant_id='" + tenantA.id + "' AND user_id='" + profileB.user.id + "'");

  const migrationCancel = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationPreview.id}/cancel`, {
    method: "POST",
    headers: { Cookie: cookieA }
  });
  assert.equal(migrationCancel.status, 200);
  assert.equal((await migrationCancel.json()).importJob.status, "cancelled");
  const repeatedMigrationCancel = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationPreview.id}/cancel`, {
    method: "POST",
    headers: { Cookie: cookieA }
  });
  assert.equal(repeatedMigrationCancel.status, 409, "A cancelled migration must not be cancelled or audited twice.");
  const migrationAfterCancel = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs/${migrationPreview.id}`, { headers: { Cookie: cookieA } });
  assert.equal((await migrationAfterCancel.json()).importJob.status, "cancelled");
  const invalidMigrationPreview = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ source_format: "unknown", source_version: "1", manifest: migrationManifest })
  });
  assert.equal(invalidMigrationPreview.status, 400);

  const invalidDigestPreview = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({
      source_format: "artisania-v1-v6-full-backup",
      source_version: "1",
      manifest: { ...migrationManifest, plan_digest: "not-a-sha256-digest" }
    })
  });
  assert.equal(invalidDigestPreview.status, 400, "The preview must reject malformed plan fingerprints.");

  const invalidCollectionPreview = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({
      source_format: "artisania-v1-v6-full-backup",
      source_version: "1",
      manifest: { ...migrationManifest, collection_counts: { clients: 1, arbitraryTable: 1 } }
    })
  });
  assert.equal(invalidCollectionPreview.status, 400, "The preview must reject collections outside the allowlist.");

  const invalidCountPreview = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/import-jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({
      source_format: "artisania-v1-v6-full-backup",
      source_version: "1",
      manifest: { ...migrationManifest, source_count: -1 }
    })
  });
  assert.equal(invalidCountPreview.status, 400, "The preview must reject negative collection counts.");

  console.log("auth-test: testing tenant-scoped client endpoints");
  const createdClient = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: "Client confidentiel A", email: "client-a@example.invalid", phone: "0600000000" })
  });
  assert.equal(createdClient.status, 201);
  const clientA = (await createdClient.json()).client;

  const clientsA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients`, { headers: { Cookie: cookieA } });
  assert.equal(clientsA.status, 200);
  const clientsAItems = (await clientsA.json()).clients;
  assert.ok(clientsAItems.some(item => item.id === clientA.id), "The manually created client must remain available after migration.");
  assert.ok(clientsAItems.some(item => item.name === "Client migré test"), "The imported client must coexist with existing tenant data.");


  const updatedClientResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients/${clientA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ phone: "0611223344", notes: "Fiche mise à jour" })
  });
  assert.equal(updatedClientResponse.status, 200);
  assert.equal((await updatedClientResponse.json()).client.phone, "0611223344");
  const crossTenantClientUpdate = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients/${clientA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ name: "Modification interdite" })
  });
  assert.equal(crossTenantClientUpdate.status, 404, "A different tenant must not update a client.");

  const crossTenantRead = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients`, { headers: { Cookie: cookieB } });
  assert.equal(crossTenantRead.status, 404, "A different tenant must not be readable.");

  const crossTenantWrite = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ name: "Tentative non autorisée" })
  });
  assert.equal(crossTenantWrite.status, 404, "A different tenant must not be writable.");

  console.log("auth-test: testing tenant-scoped prospect endpoints");
  const createdProspect = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/prospects`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: "Prospect confidentiel A", email: "prospect-a@example.invalid", need: "Réfection toiture" })
  });
  assert.equal(createdProspect.status, 201);
  const prospectA = (await createdProspect.json()).prospect;
  assert.equal(prospectA.name, "Prospect confidentiel A");

  const prospectsA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/prospects`, { headers: { Cookie: cookieA } });
  assert.equal(prospectsA.status, 200);
  const prospectsAItems = (await prospectsA.json()).prospects;
  assert.ok(prospectsAItems.some(item => item.id === prospectA.id), "The manually created prospect must remain available after migration.");
  assert.ok(prospectsAItems.some(item => item.name === "Prospect migré test"), "The imported prospect must coexist with existing tenant data.");

  const updatedProspectResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/prospects/${prospectA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "à_contacter", next_contact_at: "2026-12-05" })
  });
  assert.equal(updatedProspectResponse.status, 200);
  const updatedProspect = (await updatedProspectResponse.json()).prospect;
  assert.equal(updatedProspect.status, "à_contacter");
  assert.equal(updatedProspect.next_contact_at, "2026-12-05");

  const crossTenantProspectUpdate = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/prospects/${prospectA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ status: "modifié sans autorisation" })
  });
  assert.equal(crossTenantProspectUpdate.status, 404, "A different tenant must not update a prospect.");

  const crossTenantProspectRead = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/prospects`, { headers: { Cookie: cookieB } });
  assert.equal(crossTenantProspectRead.status, 404, "A different tenant must not read prospects.");
  const crossTenantProspectWrite = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/prospects`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ name: "Tentative prospect non autorisée" })
  });
  assert.equal(crossTenantProspectWrite.status, 404, "A different tenant must not write prospects.");

  console.log("auth-test: testing tenant-scoped jobs and tasks");
  const createdJob = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ title: "Réfection toiture", client_id: clientA.id, status: "en_cours" })
  });
  assert.equal(createdJob.status, 201, `Job creation should succeed: ${await createdJob.clone().text()}`);
  const jobA = (await createdJob.json()).job;
  const jobsA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/jobs`, { headers: { Cookie: cookieA } });
  assert.equal(jobsA.status, 200);
  const jobsAItems = (await jobsA.json()).jobs;
  assert.ok(jobsAItems.some(item => item.id === jobA.id), "The manually created job must remain available after migration.");
  assert.ok(jobsAItems.some(item => item.title === "Chantier lié au client"), "The imported job must coexist with existing tenant data.");

  const createdTask = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ title: "Rappeler le client", job_id: jobA.id, due_date: "2026-12-05", priority: "haute" })
  });
  assert.equal(createdTask.status, 201, `Task creation should succeed: ${await createdTask.clone().text()}`);
  const taskA = (await createdTask.json()).task;
  assert.equal(taskA.client_id, clientA.id, "Task should inherit its linked job's client.");
  const tasksA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/tasks`, { headers: { Cookie: cookieA } });
  assert.equal(tasksA.status, 200);
  const tasksAItems = (await tasksA.json()).tasks;
  assert.ok(tasksAItems.some(item => item.id === taskA.id), "The manually created task must remain available after migration.");
  assert.ok(tasksAItems.some(item => item.title === "Appeler le client"), "The imported task must coexist with existing tenant data.");

  const updatedJobResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/jobs/${jobA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "termine" })
  });
  assert.equal(updatedJobResponse.status, 200);
  assert.equal((await updatedJobResponse.json()).job.status, "termine");


  const secondClientResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: "Second client for consistency test" })
  });
  assert.equal(secondClientResponse.status, 201);
  const secondClient = (await secondClientResponse.json()).client;
  const unsafeJobReassignment = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/jobs/${jobA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ client_id: secondClient.id })
  });
  assert.equal(unsafeJobReassignment.status, 409, "A job with linked tasks must not be reassigned to another client.");


  const archivedClientResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients/${secondClient.id}`, {
    method: "DELETE",
    headers: { Cookie: cookieA }
  });
  assert.equal(archivedClientResponse.status, 200);
  assert.equal((await archivedClientResponse.json()).archived, true);
  const clientsAfterArchive = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/clients`, { headers: { Cookie: cookieA } });
  assert.ok(!(await clientsAfterArchive.json()).clients.some(item => item.id === secondClient.id), "Archived clients must be hidden from the active list.");

  const updatedTaskResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/tasks/${taskA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "terminee" })
  });
  assert.equal(updatedTaskResponse.status, 200);
  assert.equal((await updatedTaskResponse.json()).task.status, "terminee");

  const crossTenantJobUpdate = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/jobs/${jobA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ status: "intrusion" })
  });
  assert.equal(crossTenantJobUpdate.status, 404);
  const crossTenantTaskUpdate = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/tasks/${taskA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ status: "intrusion" })
  });
  assert.equal(crossTenantTaskUpdate.status, 404);

  const crossTenantJobs = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/jobs`, { headers: { Cookie: cookieB } });
  assert.equal(crossTenantJobs.status, 404, "A different tenant must not read jobs.");
  const crossTenantTasks = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/tasks`, { headers: { Cookie: cookieB } });
  assert.equal(crossTenantTasks.status, 404, "A different tenant must not read tasks.");
  const invalidTaskLink = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ title: "Lien incohérent", job_id: jobA.id, client_id: "client-inexistant" })
  });
  assert.equal(invalidTaskLink.status, 404);


  console.log("auth-test: testing tenant-scoped suppliers, invoices and expenses");
  const supplierResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/suppliers`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: "Fournisseur privé A", phone: "0600000001" })
  });
  assert.equal(supplierResponse.status, 201);
  const supplierA = (await supplierResponse.json()).supplier;
  const suppliersA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/suppliers`, { headers: { Cookie: cookieA } });
  const suppliersAItems = (await suppliersA.json()).suppliers;
  assert.ok(suppliersAItems.some(item => item.id === supplierA.id), "The manually created supplier must remain available after migration.");
  assert.ok(suppliersAItems.some(item => item.name === "Fournisseur migré test"), "The imported supplier must coexist with existing tenant data.");

  const invoiceResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/invoices`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ invoice_number: "FA-TEST-001", client_id: clientA.id, amount_cents: 125000, status: "draft" })
  });
  assert.equal(invoiceResponse.status, 201, `Invoice creation should succeed: ${await invoiceResponse.clone().text()}`);
  const invoiceA = (await invoiceResponse.json()).invoice;
  const invoicesA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/invoices`, { headers: { Cookie: cookieA } });
  const invoiceItems = (await invoicesA.json()).invoices;
  assert.ok(invoiceItems.some(item => item.id === invoiceA.id), "The manually created invoice must remain available after migration.");
  assert.ok(invoiceItems.some(item => item.invoice_number === "FAC-2026-001"), "The imported invoice must coexist with existing tenant data.");

  const expenseResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/expenses`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ title: "Achat de bois", supplier_id: supplierA.id, amount_cents: 4590, status: "à_payer" })
  });
  assert.equal(expenseResponse.status, 201, `Expense creation should succeed: ${await expenseResponse.clone().text()}`);
  const expenseA = (await expenseResponse.json()).expense;

  const updatedSupplier = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/suppliers/${supplierA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ phone: "0612345678", notes: "Fournisseur vérifié" })
  });
  assert.equal(updatedSupplier.status, 200);
  assert.equal((await updatedSupplier.json()).supplier.phone, "0612345678");

  const updatedInvoice = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/invoices/${invoiceA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "sent", amount_cents: 130000 })
  });
  assert.equal(updatedInvoice.status, 200);
  assert.equal((await updatedInvoice.json()).invoice.amount_cents, 130000);

  const updatedExpense = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/expenses/${expenseA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "paid", amount_cents: 4690 })
  });
  assert.equal(updatedExpense.status, 200);
  assert.equal((await updatedExpense.json()).expense.status, "paid");

  const expensesA = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/expenses`, { headers: { Cookie: cookieA } });
  const expenseItems = (await expensesA.json()).expenses;
  assert.ok(expenseItems.some(item => item.id === expenseA.id), "The manually created expense must remain available after migration.");
  assert.ok(expenseItems.some(item => item.title === "Dépense migrée bois"), "The imported expense must coexist with existing tenant data.");

  for (const resource of ["suppliers", "invoices", "expenses"]) {
    const crossTenant = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/${resource}`, { headers: { Cookie: cookieB } });
    assert.equal(crossTenant.status, 404, `A different tenant must not read ${resource}.`);
  }
  const invalidInvoice = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/invoices`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ invoice_number: "FA-INVALID", client_id: "missing-client", amount_cents: 100 })
  });
  assert.equal(invalidInvoice.status, 404, "Invoice must not link to a missing client.");


  console.log("auth-test: testing tenant-scoped inbox, communications and calendar");
  const inboundResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/inbound-requests`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: "Demande entrante test", message: "Fuite sous évier", client_id: clientA.id, source: "manual", priority: "high" })
  });
  assert.equal(inboundResponse.status, 201, `Inbound request should succeed: ${await inboundResponse.clone().text()}`);
  const inboundA = (await inboundResponse.json()).request;
  const inboundList = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/inbound-requests`, { headers: { Cookie: cookieA } });
  const inboundItems = (await inboundList.json()).requests;
  assert.ok(inboundItems.some(item => item.id === inboundA.id), "The manually created request must remain available after migration.");
  assert.ok(inboundItems.some(item => item.name === "Demande migrée"), "The imported contact request must coexist with existing tenant data.");

  const updatedInbound = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/inbound-requests/${inboundA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "in_progress", internal_note: "Demande prise en charge" })
  });
  assert.equal(updatedInbound.status, 200);
  assert.equal((await updatedInbound.json()).request.status, "in_progress");
  const crossTenantInboundUpdate = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/inbound-requests/${inboundA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieB },
    body: JSON.stringify({ status: "intrusion" })
  });
  assert.equal(crossTenantInboundUpdate.status, 404, "A different tenant must not update an inbox request.");

  console.log("auth-test: testing public widget configuration and intake");
  const widgetCreate = await http(baseUrl + "/api/v1/tenants/" + tenantA.id + "/widget-installations", {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ label: "Site principal", allowed_origins: ["https://atelier-a.example"] })
  });
  assert.equal(widgetCreate.status, 201, "Widget creation should succeed: " + await widgetCreate.clone().text());
  const widgetA = (await widgetCreate.json()).widget;
  assert.equal(widgetA.status, "disabled");
  assert.equal(widgetA.public_id.length, 64);
  const widgetList = await http(baseUrl + "/api/v1/tenants/" + tenantA.id + "/widget-installations", { headers: { Cookie: cookieA } });
  assert.deepEqual((await widgetList.json()).widgets.map(item => item.id), [widgetA.id]);
  const crossTenantWidgetList = await http(baseUrl + "/api/v1/tenants/" + tenantA.id + "/widget-installations", { headers: { Cookie: cookieB } });
  assert.equal(crossTenantWidgetList.status, 404);

  const widgetUrl = baseUrl + "/api/public/widget/" + widgetA.public_id + "/requests";
  const disabledWidgetRequest = await http(widgetUrl, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "https://atelier-a.example", "CF-Connecting-IP": "198.51.100.10" },
    body: JSON.stringify({ name: "Visiteur", email: "visiteur@example.invalid", message: "Demande test", privacy_accepted: true })
  });
  assert.equal(disabledWidgetRequest.status, 404, "A new widget must stay disabled until explicitly activated.");

  const activatedWidget = await http(baseUrl + "/api/v1/tenants/" + tenantA.id + "/widget-installations/" + widgetA.id, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ status: "active" })
  });
  assert.equal(activatedWidget.status, 200);
  assert.equal((await activatedWidget.json()).widget.status, "active");

  const preflight = await http(widgetUrl, {
    method: "OPTIONS",
    headers: { Origin: "https://atelier-a.example", "Access-Control-Request-Method": "POST" }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://atelier-a.example");
  const blockedOrigin = await http(widgetUrl, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: "https://intrus.example", "CF-Connecting-IP": "198.51.100.10" },
    body: JSON.stringify({ name: "Intrus", email: "intrus@example.invalid", message: "Demande", privacy_accepted: true })
  });
  assert.equal(blockedOrigin.status, 403);

  const widgetHeaders = {
    "content-type": "application/json",
    Origin: "https://atelier-a.example",
    "CF-Connecting-IP": "198.51.100.10"
  };
  const publicRequest = body => http(widgetUrl, { method: "POST", headers: widgetHeaders, body: JSON.stringify(body) });
  const visitorRequest = {
    name: "Nouveau visiteur",
    email: "nouveau-visiteur@example.invalid",
    phone: "0612345678",
    subject: "Fuite sous évier",
    message: "J'ai une fuite importante sous l'évier.",
    privacy_accepted: true
  };
  const firstPublicRequest = await publicRequest(visitorRequest);
  assert.equal(firstPublicRequest.status, 202, "Public request should be accepted: " + await firstPublicRequest.clone().text());
  const duplicatePublicRequest = await publicRequest(visitorRequest);
  assert.equal(duplicatePublicRequest.status, 202, "A returning prospect should still be able to submit another request.");
  const linkedClientRequest = await publicRequest({
    name: "Client déjà connu",
    email: "client-a@example.invalid",
    phone: "0600000000",
    message: "Nouvelle demande pour mon chantier.",
    privacy_accepted: true
  });
  assert.equal(linkedClientRequest.status, 202);

  const honeypotOne = await publicRequest({ ...visitorRequest, website: "spam" });
  const honeypotTwo = await publicRequest({ ...visitorRequest, website: "bot" });
  assert.equal(honeypotOne.status, 202);
  assert.equal(honeypotTwo.status, 202);
  const rateLimited = await publicRequest(visitorRequest);
  assert.equal(rateLimited.status, 429, "The sixth request from one IP in a five-minute window must be rate limited.");

  const widgetInbound = await http(baseUrl + "/api/v1/tenants/" + tenantA.id + "/inbound-requests", { headers: { Cookie: cookieA } });
  const widgetRequests = (await widgetInbound.json()).requests.filter(item => item.source === "website_widget");
  assert.equal(widgetRequests.length, 3, "Honeypot submissions must not be stored.");
  assert.ok(widgetRequests.some(item => item.prospect_id), "New visitors must be linked to a CRM prospect.");
  assert.ok(widgetRequests.some(item => item.client_id === clientA.id), "Known clients must be linked to their existing CRM record.");
  const widgetProspects = await http(baseUrl + "/api/v1/tenants/" + tenantA.id + "/prospects", { headers: { Cookie: cookieA } });
  assert.equal((await widgetProspects.json()).prospects.filter(item => item.email === visitorRequest.email).length, 1,
    "Repeated requests must reuse the existing prospect rather than create duplicates.");

  const communicationResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/communications`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ prospect_id: prospectA.id, communication_type: "appel", subject: "Premier contact", body: "À rappeler", follow_up_date: "2026-12-06" })
  });
  assert.equal(communicationResponse.status, 201, `Communication should succeed: ${await communicationResponse.clone().text()}`);
  const communicationA = (await communicationResponse.json()).communication;

  const updatedCommunication = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/communications/${communicationA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ follow_up_done: true, subject: "Premier contact effectué" })
  });
  assert.equal(updatedCommunication.status, 200);
  assert.equal((await updatedCommunication.json()).communication.follow_up_done, 1);


  const convertedProspectResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/prospects/${prospectA.id}/convert`, {
    method: "POST",
    headers: { Cookie: cookieA }
  });
  assert.equal(convertedProspectResponse.status, 201);
  const convertedClient = (await convertedProspectResponse.json()).client;
  assert.equal(convertedClient.name, prospectA.name);
  assert.match(convertedClient.notes, /Converti depuis le prospect/);
  const prospectsAfterConversion = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/prospects`, { headers: { Cookie: cookieA } });
  assert.ok(!(await prospectsAfterConversion.json()).prospects.some(item => item.id === prospectA.id));

  const communicationList = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/communications`, { headers: { Cookie: cookieA } });
  const communicationItems = (await communicationList.json()).communications;
  assert.ok(communicationItems.some(item => item.id === communicationA.id), "The manually created communication must remain available after migration.");
  assert.ok(communicationItems.some(item => item.subject === "Échange migré"), "The imported communication must coexist with existing tenant data.");

  const eventResponse = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/calendar-events`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ title: "Visite chantier", job_id: jobA.id, event_date: "2026-12-08", event_time: "09:30" })
  });
  assert.equal(eventResponse.status, 201, `Calendar event should succeed: ${await eventResponse.clone().text()}`);
  const eventA = (await eventResponse.json()).event;
  assert.equal(eventA.client_id, clientA.id, "Calendar event should inherit the linked job's client.");

  const updatedEvent = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/calendar-events/${eventA.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ event_time: "10:00", status: "confirmed" })
  });
  assert.equal(updatedEvent.status, 200);
  assert.equal((await updatedEvent.json()).event.event_time, "10:00");

  const eventList = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/calendar-events`, { headers: { Cookie: cookieA } });
  const eventItems = (await eventList.json()).events;
  assert.ok(eventItems.some(item => item.id === eventA.id), "The manually created event must remain available after migration.");
  assert.ok(eventItems.some(item => item.title === "Visite du chantier"), "The imported event must coexist with existing tenant data.");

  for (const resource of ["inbound-requests", "communications", "calendar-events"]) {
    const crossTenant = await http(`${baseUrl}/api/v1/tenants/${tenantA.id}/${resource}`, { headers: { Cookie: cookieB } });
    assert.equal(crossTenant.status, 404, `A different tenant must not read ${resource}.`);
  }

  const invalidCompany = await http(`${baseUrl}/api/v1/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json", Cookie: cookieA },
    body: JSON.stringify({ name: "  " })
  });
  assert.equal(invalidCompany.status, 400);

  console.log("auth-test: verified tenant invitations and owner-controlled team access");
  const invitationUrl=baseUrl+"/api/v1/tenants/"+tenantA.id+"/invitations";
  const nonOwnerInvite=await http(invitationUrl,{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieB},body:JSON.stringify({email:"colleague@example.invalid",role:"member"})});
  assert.equal(nonOwnerInvite.status,404,"A non-member cannot create invitations for another tenant.");
  const invalidInvite=await http(invitationUrl,{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({email:"not-an-email",role:"owner"})});
  assert.equal(invalidInvite.status,400);
  const createInvite=await http(invitationUrl,{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({email:userB.email,role:"member"})});
  assert.equal(createInvite.status,201,await createInvite.clone().text());
  const createdInvite=await createInvite.json();
  assert.match(createdInvite.token,/^[A-Za-z0-9_-]{43}$/);
  assert.equal(createdInvite.invitation.email,userB.email);
  const inviteList=await http(invitationUrl,{headers:{Cookie:cookieA}});
  assert.equal(inviteList.status,200);
  const listedInvites=(await inviteList.json()).invitations;
  assert.equal(listedInvites.length,1);
  assert.equal(listedInvites[0].status,"pending");
  assert.equal(Object.hasOwn(listedInvites[0],"token_hash"),false,"Raw invitation secrets must never be exposed in list responses.");
  const duplicateInvite=await http(invitationUrl,{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({email:userB.email,role:"admin"})});
  assert.equal(duplicateInvite.status,409);
  const acceptWrongEmail=await http(baseUrl+"/api/v1/tenants/"+tenantA.id+"/invitations/accept",{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({token:createdInvite.token})});
  assert.equal(acceptWrongEmail.status,404,"Invitation token must match the verified account email.");
  const acceptInvite=await http(baseUrl+"/api/v1/tenants/"+tenantA.id+"/invitations/accept",{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieB},body:JSON.stringify({token:createdInvite.token})});
  assert.equal(acceptInvite.status,200,await acceptInvite.clone().text());
  assert.equal((await acceptInvite.json()).membership.role,"member");
  const replayInvite=await http(baseUrl+"/api/v1/tenants/"+tenantA.id+"/invitations/accept",{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieB},body:JSON.stringify({token:createdInvite.token})});
  assert.equal(replayInvite.status,404,"An invitation token must be one-use only.");
  const revokeCreate=await http(invitationUrl,{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({email:"revoked@example.invalid",role:"member"})});
  assert.equal(revokeCreate.status,201);
  const revokePayload=await revokeCreate.json();
  const revokeInvite=await http(invitationUrl+"/"+revokePayload.invitation.id,{method:"DELETE",headers:{Cookie:cookieA}});
  assert.equal(revokeInvite.status,200);
  const revokedToken=revokePayload.token;
  const revokedAcceptance=await http(baseUrl+"/api/v1/tenants/"+tenantA.id+"/invitations/accept",{method:"POST",headers:{"Content-Type":"application/json",Cookie:cookieB},body:JSON.stringify({token:revokedToken})});
  assert.equal(revokedAcceptance.status,404,"Revoked invitation links must not grant access.");
  const revokedInviteList=(await (await http(invitationUrl,{headers:{Cookie:cookieA}})).json()).invitations;
  assert.ok(revokedInviteList.some(item=>item.email==="revoked@example.invalid"&&item.status==="revoked"));
  const teamUrl=baseUrl+"/api/v1/tenants/"+tenantA.id+"/members";
  const teamList=await http(teamUrl,{headers:{Cookie:cookieA}});
  assert.equal(teamList.status,200,await teamList.clone().text());
  const teamMembers=(await teamList.json()).members;
  assert.equal(teamMembers.length,2);
  assert.ok(teamMembers.some(item=>item.user_id===profileB.user.id&&item.role==="member"));
  const memberCannotManage=await http(teamUrl,{method:"PATCH",headers:{"Content-Type":"application/json",Cookie:cookieB},body:JSON.stringify({user_id:profileA.user.id,role:"admin"})});
  assert.equal(memberCannotManage.status,403);
  const ownerPromotes=await http(teamUrl,{method:"PATCH",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({user_id:profileB.user.id,role:"admin",status:"active"})});
  assert.equal(ownerPromotes.status,200,await ownerPromotes.clone().text());
  assert.equal((await ownerPromotes.json()).member.role,"admin");
  const adminCanEditCompany=await http(companySettingsUrl,{method:"PATCH",headers:{"Content-Type":"application/json",Cookie:cookieB},body:JSON.stringify({legal_name:"Atelier A SARL modifié"})});
  assert.equal(adminCanEditCompany.status,200,"An active company admin may update company settings.");
  const adminCannotManageTeam=await http(teamUrl,{method:"PATCH",headers:{"Content-Type":"application/json",Cookie:cookieB},body:JSON.stringify({user_id:profileB.user.id,role:"member"})});
  assert.equal(adminCannotManageTeam.status,403,"Only the owner may alter team access.");
  const ownerCannotBeModified=await http(teamUrl,{method:"PATCH",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({user_id:profileA.user.id,role:"member",status:"suspended"})});
  assert.equal(ownerCannotBeModified.status,400);
  const ownerSuspends=await http(teamUrl,{method:"PATCH",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({user_id:profileB.user.id,role:"member",status:"suspended"})});
  assert.equal(ownerSuspends.status,200);
  const suspendedCannotAccessTenant=await http(companySettingsUrl,{headers:{Cookie:cookieB}});
  assert.equal(suspendedCannotAccessTenant.status,404,"Suspended members must lose access to tenant resources.");
  const ownerRestores=await http(teamUrl,{method:"PATCH",headers:{"Content-Type":"application/json",Cookie:cookieA},body:JSON.stringify({user_id:profileB.user.id,role:"member",status:"active"})});
  assert.equal(ownerRestores.status,200);



  const noSession = await http(`${baseUrl}/api/v1/me`);
  assert.equal(noSession.status, 401);

  console.log("auth-test: checking sign-out");
  const logout = await http(`${baseUrl}/api/auth/sign-out`, {
    method: "POST",
    headers: { Cookie: cookieA, Origin: "http://localhost:4173", "content-type": "application/json" },
    body: "{}"
  });
  assert.equal(logout.status, 200, `Sign-out should succeed; received ${logout.status}: ${await logout.clone().text()}`);
  const afterLogout = await http(`${baseUrl}/api/v1/me`, { headers: { Cookie: cookieA } });
  assert.equal(afterLogout.status, 401);

  console.log("Better Auth full local flow passed: verification, sessions, sign-out, onboarding and tenant isolation.");
} finally {
  await stopWrangler(api);
}

const closedSignupApi = startWrangler("wrangler.auth-closed-test.jsonc", 8788);
try {
  const baseUrl = "http://127.0.0.1:8788";
  await waitForServer(`${baseUrl}/api/health`, closedSignupApi);
  const signupDisabled = await http(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Blocked", email: "blocked@example.invalid", password: "Local-test-password!" })
  });
  assert.equal(signupDisabled.status, 503);
  assert.equal((await signupDisabled.json()).error, "signups_disabled");
  console.log("Configured local API keeps public sign-up disabled when the feature flag is false.");
} finally {
  await stopWrangler(closedSignupApi);
}
