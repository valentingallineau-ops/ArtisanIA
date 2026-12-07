const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const SOURCE_FORMAT = "artisania-v1-v6-full-backup";
const SOURCE_VERSION = "1";
const COLLECTIONS = new Set([
  "priceItems", "clients", "prospects", "jobs", "tasks", "taskActions",
  "calendarEvents", "notes", "quotes", "quoteLines", "invoices",
  "invoicePayments", "expenses", "suppliers", "materials",
  "purchaseLists", "purchaseListLines", "purchaseOrders", "purchaseOrderLines",
  "communications", "communicationTemplates", "bankTransactions",
  "inboundRequests", "documents", "brainEntities", "brainLinks"
]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedInteger(value, max = 1_000_000) {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

async function readJson(request) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return { error: "content_type_must_be_json", status: 415 };
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 12_288) return { error: "request_too_large", status: 413 };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 12_288) {
    return { error: "request_too_large", status: 413 };
  }
  try {
    return { value: JSON.parse(raw) };
  } catch {
    return { error: "invalid_json", status: 400 };
  }
}

function normalizeManifest(input) {
  if (!object(input) || !/^[a-f0-9]{64}$/i.test(String(input.plan_digest || ""))) return null;
  if (typeof input.ready_for_import !== "boolean" || typeof input.requires_review !== "boolean") return null;
  const countFields = [
    "source_count", "document_count", "document_blob_count", "error_count",
    "warning_count", "source_conflict_count", "excluded_examples_count"
  ];
  const counts = {};
  for (const field of countFields) {
    const value = input[field] ?? 0;
    if (!boundedInteger(value, 1_000_000)) return null;
    counts[field] = value;
  }
  if (!object(input.collection_counts)) return null;
  const collectionCounts = {};
  for (const [key, value] of Object.entries(input.collection_counts)) {
    if (!COLLECTIONS.has(key) || !boundedInteger(value, 1_000_000)) return null;
    collectionCounts[key] = value;
  }
  return {
    plan_digest: String(input.plan_digest).toLowerCase(),
    ready_for_import: input.ready_for_import,
    requires_review: input.requires_review,
    ...counts,
    collection_counts: collectionCounts
  };
}

function parseStored(value) {
  try { return JSON.parse(value || "{}"); } catch { return {}; }
}

async function tenantAccess(user, tenantId, env, getTenantMembership) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return { response: json({ error: "not_found" }, 404) };
  if (!["owner", "admin"].includes(membership.role)) {
    return { response: json({ error: "migration_admin_required" }, 403) };
  }
  return { membership };
}

export async function handleMigrationRequest(request, tenantId, jobId, action, user, env, getTenantMembership) {
  const access = await tenantAccess(user, tenantId, env, getTenantMembership);
  if (access.response) return access.response;

  if (!jobId && !action && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, source_format, source_version, status, created_at, updated_at FROM import_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50"
    ).bind(tenantId).all();
    return json({ importJobs: result.results || [] });
  }

  if (!jobId && !action && request.method === "POST") {
    const parsed = await readJson(request);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    const body = parsed.value;
    if (body?.source_format !== SOURCE_FORMAT || String(body?.source_version) !== SOURCE_VERSION) {
      return json({ error: "unsupported_migration_source" }, 400);
    }
    const manifest = normalizeManifest(body.manifest);
    if (!manifest) return json({ error: "invalid_migration_manifest" }, 400);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const report = {
      issue_counts: { errors: manifest.error_count, warnings: manifest.warning_count },
      source_conflicts: manifest.source_conflict_count,
      excluded_examples: manifest.excluded_examples_count
    };
    const statements = [
      env.DB.prepare(
        "INSERT INTO import_jobs (tenant_id, id, source_format, source_version, status, manifest_json, report_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'preview', ?, ?, ?, ?)"
      ).bind(tenantId, id, SOURCE_FORMAT, SOURCE_VERSION, JSON.stringify(manifest), JSON.stringify(report), now, now),
      env.DB.prepare(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, 'migration.preview_created', 'import_job', ?, ?, ?)"
      ).bind(crypto.randomUUID(), tenantId, user.id, id, JSON.stringify({
        source_format: SOURCE_FORMAT,
        source_version: SOURCE_VERSION,
        plan_digest: manifest.plan_digest,
        collection_counts: manifest.collection_counts
      }), now)
    ];
    await env.DB.batch(statements);
    return json({
      importJob: { id, status: "preview", source_format: SOURCE_FORMAT, source_version: SOURCE_VERSION, manifest, report }
    }, 201);
  }

  if (!jobId) return json({ error: "not_found" }, 404);

  if (!action && request.method === "GET") {
    const row = await env.DB.prepare(
      "SELECT id, source_format, source_version, status, manifest_json, report_json, created_at, updated_at FROM import_jobs WHERE tenant_id = ? AND id = ? LIMIT 1"
    ).bind(tenantId, jobId).first();
    if (!row) return json({ error: "not_found" }, 404);
    return json({
      importJob: {
        ...row,
        manifest: parseStored(row.manifest_json),
        report: parseStored(row.report_json)
      }
    });
  }

  if (action === "confirm" && request.method === "POST") {
    const parsed = await readJson(request);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    const body = parsed.value;
    if (!object(body) || body.confirm_import !== true || !/^[a-f0-9]{64}$/i.test(String(body.plan_digest || ""))) {
      return json({ error: "invalid_migration_confirmation" }, 400);
    }

    const row = await env.DB.prepare(
      "SELECT status, manifest_json FROM import_jobs WHERE tenant_id = ? AND id = ? LIMIT 1"
    ).bind(tenantId, jobId).first();
    if (!row) return json({ error: "not_found" }, 404);

    const manifest = parseStored(row.manifest_json);
    const suppliedDigest = String(body.plan_digest).toLowerCase();
    const storedDigest = String(manifest.plan_digest || "").toLowerCase();
    if (!storedDigest || suppliedDigest !== storedDigest) {
      return json({ error: "migration_plan_changed" }, 409);
    }

    // A repeated confirmation for the same immutable plan is safe and idempotent.
    if (row.status === "confirmed") {
      return json({ importJob: { id: jobId, status: "confirmed", plan_digest: storedDigest }, alreadyConfirmed: true });
    }
    if (row.status !== "preview") {
      return json({ error: "migration_job_not_confirmable", status: row.status }, 409);
    }
    if (manifest.ready_for_import !== true || Number(manifest.error_count || 0) > 0) {
      return json({ error: "migration_plan_not_ready" }, 409);
    }
    if (manifest.requires_review === true && body.review_acknowledged !== true) {
      return json({ error: "migration_review_acknowledgement_required" }, 409);
    }

    const now = new Date().toISOString();
    // Keep the state transition and its audit event in one D1 transaction.
    // The audit INSERT runs only when the conditional UPDATE changed one row.
    const confirmationResults = await env.DB.batch([
      env.DB.prepare(
        "UPDATE import_jobs SET status = 'confirmed', updated_at = ? WHERE tenant_id = ? AND id = ? AND status = 'preview' AND json_extract(manifest_json, '$.plan_digest') = ?"
      ).bind(now, tenantId, jobId, storedDigest),
      env.DB.prepare(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) SELECT ?, ?, ?, 'migration.preview_confirmed', 'import_job', ?, ?, ? WHERE changes() > 0"
      ).bind(crypto.randomUUID(), tenantId, user.id, jobId, JSON.stringify({
        plan_digest: storedDigest,
        review_acknowledged: manifest.requires_review === true
      }), now)
    ]);
    if (!confirmationResults[0]?.meta?.changes) {
      return json({ error: "migration_job_state_changed" }, 409);
    }

    // Confirmation records consent only. It does not upload data or start an import.
    return json({ importJob: { id: jobId, status: "confirmed", plan_digest: storedDigest }, importStarted: false });
  }

  if (action === "cancel" && request.method === "POST") {
    const row = await env.DB.prepare(
      "SELECT status FROM import_jobs WHERE tenant_id = ? AND id = ? LIMIT 1"
    ).bind(tenantId, jobId).first();
    if (!row) return json({ error: "not_found" }, 404);
    if (row.status !== "preview") return json({ error: "migration_job_not_cancellable", status: row.status }, 409);
    const now = new Date().toISOString();
    // Cancellation and its audit event must commit together, just like confirmation.
    const cancellationResults = await env.DB.batch([
      env.DB.prepare(
        "UPDATE import_jobs SET status = 'cancelled', updated_at = ? WHERE tenant_id = ? AND id = ? AND status = 'preview'"
      ).bind(now, tenantId, jobId),
      env.DB.prepare(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) SELECT ?, ?, ?, 'migration.preview_cancelled', 'import_job', ?, '{}', ? WHERE changes() > 0"
      ).bind(crypto.randomUUID(), tenantId, user.id, jobId, now)
    ]);
    if (!cancellationResults[0]?.meta?.changes) return json({ error: "migration_job_state_changed" }, 409);
    return json({ importJob: { id: jobId, status: "cancelled" } });
  }

  return json({ error: "not_found" }, 404);
}
