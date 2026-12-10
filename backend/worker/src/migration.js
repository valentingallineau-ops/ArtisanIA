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

async function readJson(request, maxBytes = 12_288) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return { error: "content_type_must_be_json", status: 415 };
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) return { error: "request_too_large", status: 413 };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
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



function canonicalize(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (object(value)) {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalize(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(typeof value === "string" ? value : canonicalize(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function validLegacyRecord(record, collection) {
  if (!object(record)) return "record_must_be_object";
  const sourceKeysByCollection = {
    quotes: ["artisania.v1", "artisania.business.v2"],
    quoteLines: ["artisania.v1", "artisania.business.v2"],
    communications: ["artisania.business.v2", "artisania.communication.v5.2"],
    communicationTemplates: ["artisania.business.v2", "artisania.communication.v5.2"],
    inboundRequests: ["artisania.contact-agent.v6"],
    priceItems: ["artisania.v1"],
    materials: ["artisania.business.v2"],
    purchaseLists: ["artisania.business.v2", "artisania.purchases.v5.1"],
    purchaseListLines: ["artisania.business.v2", "artisania.purchases.v5.1"],
    purchaseOrders: ["artisania.business.v2", "artisania.purchases.v5.1"],
    purchaseOrderLines: ["artisania.business.v2", "artisania.purchases.v5.1"],
    bankTransactions: ["artisania.business.v2", "artisania.bank.v5.3"],
    brainEntities: ["artisania.brain.memory.v1"],
    brainLinks: ["artisania.brain.memory.v1"],
    documents: ["artisania.documents.v4/docs", "artisania.documents.v4/trash"]
  };
  const allowedSources = new Set(sourceKeysByCollection[collection] || ["artisania.business.v2"]);
  if (!allowedSources.has(record.source_key)) return "unsupported_source_key";
  if (typeof record.legacy_id !== "string" || !record.legacy_id.trim() || record.legacy_id.length > 200) return "invalid_legacy_id";

  const requiredFields = {
    clients: "name", prospects: "name", suppliers: "name",
    jobs: "title", tasks: "title", taskActions: "title",
    calendarEvents: "title", notes: "title",
    quotes: "quote_number", quoteLines: "designation", expenses: "title",
    communicationTemplates: "name", inboundRequests: "name",
    priceItems: "label", materials: "name", purchaseLists: "title",
    purchaseListLines: "title", purchaseOrders: "order_number",
    purchaseOrderLines: "title", bankTransactions: "description",
    brainEntities: "entity_type", brainLinks: "link_type", documents: "name"
  };
  const requiredField = requiredFields[collection];
  if (!requiredField) {
    if (!["invoices", "invoicePayments", "communications"].includes(collection)) return "unsupported_collection";
  } else if (typeof record[requiredField] !== "string" || !record[requiredField].trim() || record[requiredField].trim().length > 500) {
    return "invalid_" + requiredField;
  }
  if (collection === "inboundRequests" && (typeof record.message !== "string" || !record.message.trim())) return "invalid_message";

  const limitsByCollection = {
    clients: { address: 500, phone: 80, email: 254, notes: 5000 },
    prospects: { phone: 80, email: 254, origin: 120, need: 3000, status: 80, next_contact_at: 64, notes: 5000 },
    suppliers: { category: 120, contact: 120, phone: 80, email: 254, website: 500, terms: 2000, notes: 5000 },
    jobs: { client_legacy_id: 200, address: 500, status: 80, start_date: 64, end_date: 64, notes: 5000 },
    tasks: { client_legacy_id: 200, job_legacy_id: 200, due_date: 64, priority: 80, status: 80, notes: 5000 },
    taskActions: { parent_legacy_id: 200, due_date: 64, due_time: 16, status: 80 },
    calendarEvents: { client_legacy_id: 200, job_legacy_id: 200, event_date: 64, event_time: 16, place: 500, status: 80, notes: 5000 },
    notes: { client_legacy_id: 200, job_legacy_id: 200, note_date: 64, content: 10000 },
    quotes: { client_legacy_id: 200, job_legacy_id: 200, quote_number: 80, quote_date: 64, status: 80, client_name_snapshot: 200, client_address_snapshot: 500, client_phone_snapshot: 80, client_email_snapshot: 254, job_title_snapshot: 200, notes: 5000, sent_at: 64 },
    quoteLines: { parent_legacy_id: 200, category: 120, designation: 500, unit: 80, price_legacy_id: 200, note: 2000 },
    invoices: { client_legacy_id: 200, invoice_number: 80, invoice_date: 64, due_date: 64, status: 80, notes: 5000 },
    invoicePayments: { parent_legacy_id: 200, payment_date: 64, method: 80, note: 2000 },
    expenses: { supplier_legacy_id: 200, title: 200, expense_date: 64, category: 120, status: 80, notes: 5000 },
    communications: { client_legacy_id: 200, prospect_legacy_id: 200, contact_name_snapshot: 200, communication_type: 80, communication_date: 64, subject: 300, body: 5000, follow_up_date: 64, task_legacy_id: 200 },
    communicationTemplates: { name: 200, subject: 300, body: 5000 },
    inboundRequests: { client_legacy_id: 200, prospect_legacy_id: 200, source: 80, name: 200, phone: 80, email: 254, city: 120, address: 500, subject: 300, availability: 300, message: 10000, priority: 80, status: 80, internal_note: 5000, acknowledgement_draft: 5000 },
    priceItems: { category: 120, label: 300, unit: 80 },
    materials: { supplier_legacy_id: 200, name: 200, reference: 120, category: 120, unit: 80, notes: 5000 },
    purchaseLists: { job_legacy_id: 200, title: 200, status: 80, notes: 5000 },
    purchaseListLines: { parent_legacy_id: 200, material_legacy_id: 200, title: 300, reference: 120, unit: 80, supplier_label: 200, note: 2000 },
    purchaseOrders: { purchase_list_legacy_id: 200, job_legacy_id: 200, supplier_legacy_id: 200, order_number: 80, order_date: 64, status: 80, notes: 5000 },
    purchaseOrderLines: { parent_legacy_id: 200, material_legacy_id: 200, title: 300, reference: 120, unit: 80, supplier_label: 200, note: 2000 },
    bankTransactions: { transaction_date: 64, description: 500, category: 120, status: 80, linked_invoice_legacy_id: 200, linked_expense_legacy_id: 200, fingerprint: 200, notes: 5000 },
    brainEntities: { entity_type: 120, source_type: 120, source_id: 200, data_json: 50000, status: 80 },
    brainLinks: { from_entity_legacy_id: 200, to_entity_legacy_id: 200, link_type: 120 },
    documents: { client_legacy_id: 200, job_legacy_id: 200, supplier_legacy_id: 200, name: 500, mime_type: 120, sha256: 64, category: 120, document_date: 64, invoice_number: 80, notes: 5000, state: 10, deleted_at: 64 }
  };
  const limits = limitsByCollection[collection];
  if (!limits) return "unsupported_collection";
  for (const [field, max] of Object.entries(limits)) {
    const value = record[field];
    if (value !== undefined && value !== null && (typeof value !== "string" || value.length > max)) return "invalid_" + field;
  }

  const numericByCollection = {
    quotes: {
      vat_rate_basis_points: { integer: true, min: 0, max: 10000 },
      validity_days: { integer: true, min: 0, max: 3650 },
      deposit_percent: { min: 0, max: 100 },
      subtotal_cents: { integer: true, min: 0 },
      vat_cents: { integer: true, min: 0 },
      total_cents: { integer: true, min: 0 },
      is_example: { integer: true, min: 0, max: 1 }
    },
    quoteLines: {
      quantity: { min: 0, max: 1000000 },
      unit_price_cents: { integer: true, min: 0 },
      indicative: { integer: true, min: 0, max: 1 },
      line_total_cents: { integer: true, min: 0 }
    },
    invoices: { amount_cents: { integer: true, min: 0 } },
    invoicePayments: { amount_cents: { integer: true, min: 0 } },
    expenses: { amount_cents: { integer: true, min: 0 } },
    communications: { follow_up_done: { integer: true, min: 0, max: 1 } },
    priceItems: { unit_price_cents: { integer: true, min: 0 }, verified: { integer: true, min: 0, max: 1 } },
    materials: { unit_price_cents: { integer: true, min: 0 } },
    purchaseListLines: { quantity: { min: 0, max: 1000000 }, unit_price_cents: { integer: true, min: 0 } },
    purchaseOrderLines: { quantity: { min: 0, max: 1000000 }, unit_price_cents: { integer: true, min: 0 }, received_quantity: { min: 0, max: 1000000 } },
    bankTransactions: { amount_cents: { integer: true } },
    brainEntities: { confidence: { min: 0, max: 1 } },
    documents: { size_bytes: { integer: true, min: 0, max: 26214400 }, amount_cents: { integer: true, min: 0 } }
  };
  for (const [field, rule] of Object.entries(numericByCollection[collection] || {})) {
    const value = record[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "number" || !Number.isFinite(value) ||
        (rule.integer && !Number.isInteger(value)) ||
        (rule.min !== undefined && value < rule.min) ||
        (rule.max !== undefined && value > rule.max)) return "invalid_" + field;
  }

  if (collection === "brainEntities") {
    try {
      const data = JSON.parse(record.data_json);
      if (!object(data)) return "invalid_data_json";
    } catch {
      return "invalid_data_json";
    }
  }
  if (collection === "documents" && record.sha256 != null && !/^[a-f0-9]{64}$/i.test(String(record.sha256))) return "invalid_sha256";
  if (collection === "documents" && !["active", "trash"].includes(record.state)) return "invalid_state";
  for (const field of ["created_at", "updated_at"]) {
    const value = record[field];
    if (value !== undefined && value !== null && (typeof value !== "string" || value.length > 64)) return "invalid_" + field;
  }
  if (typeof record.legacy_payload_json !== "string" || record.legacy_payload_json.length > 12_000) return "invalid_legacy_payload";
  try {
    const payload = JSON.parse(record.legacy_payload_json);
    if (!object(payload)) return "invalid_legacy_payload";
  } catch {
    return "invalid_legacy_payload";
  }

  const allowedByCollection = {
    clients: ["source_key", "legacy_id", "name", "address", "phone", "email", "notes", "created_at", "updated_at", "legacy_payload_json"],
    prospects: ["source_key", "legacy_id", "name", "phone", "email", "origin", "need", "status", "next_contact_at", "notes", "created_at", "updated_at", "legacy_payload_json"],
    suppliers: ["source_key", "legacy_id", "name", "category", "contact", "phone", "email", "website", "terms", "notes", "created_at", "updated_at", "legacy_payload_json"],
    jobs: ["source_key", "legacy_id", "client_legacy_id", "title", "address", "status", "start_date", "end_date", "notes", "created_at", "updated_at", "legacy_payload_json"],
    tasks: ["source_key", "legacy_id", "client_legacy_id", "job_legacy_id", "title", "due_date", "priority", "status", "notes", "created_at", "updated_at", "legacy_payload_json"],
    taskActions: ["source_key", "legacy_id", "parent_legacy_id", "title", "due_date", "due_time", "status", "legacy_payload_json"],
    calendarEvents: ["source_key", "legacy_id", "client_legacy_id", "job_legacy_id", "title", "event_date", "event_time", "place", "status", "notes", "created_at", "updated_at", "legacy_payload_json"],
    notes: ["source_key", "legacy_id", "client_legacy_id", "job_legacy_id", "title", "note_date", "content", "created_at", "updated_at", "legacy_payload_json"],
    quotes: ["source_key", "legacy_id", "client_legacy_id", "job_legacy_id", "quote_number", "quote_date", "status", "vat_rate_basis_points", "validity_days", "deposit_percent", "subtotal_cents", "vat_cents", "total_cents", "client_name_snapshot", "client_address_snapshot", "client_phone_snapshot", "client_email_snapshot", "job_title_snapshot", "notes", "sent_at", "is_example", "created_at", "updated_at", "legacy_payload_json"],
    quoteLines: ["source_key", "legacy_id", "parent_legacy_id", "category", "designation", "quantity", "unit", "unit_price_cents", "price_legacy_id", "indicative", "note", "line_total_cents", "legacy_payload_json"],
    invoices: ["source_key", "legacy_id", "client_legacy_id", "invoice_number", "invoice_date", "due_date", "amount_cents", "status", "notes", "created_at", "updated_at", "legacy_payload_json"],
    invoicePayments: ["source_key", "legacy_id", "parent_legacy_id", "payment_date", "amount_cents", "method", "note", "legacy_payload_json"],
    expenses: ["source_key", "legacy_id", "supplier_legacy_id", "title", "expense_date", "category", "amount_cents", "status", "notes", "created_at", "updated_at", "legacy_payload_json"],
    communications: ["source_key", "legacy_id", "client_legacy_id", "prospect_legacy_id", "contact_name_snapshot", "communication_type", "communication_date", "subject", "body", "follow_up_date", "follow_up_done", "task_legacy_id", "created_at", "updated_at", "legacy_payload_json"],
    communicationTemplates: ["source_key", "legacy_id", "name", "subject", "body", "created_at", "updated_at", "legacy_payload_json"],
    inboundRequests: ["source_key", "legacy_id", "client_legacy_id", "prospect_legacy_id", "source", "name", "phone", "email", "city", "address", "subject", "availability", "message", "priority", "status", "internal_note", "acknowledgement_draft", "created_at", "updated_at", "legacy_payload_json"],
    priceItems: ["source_key", "legacy_id", "category", "label", "unit", "unit_price_cents", "verified", "updated_at", "legacy_payload_json"],
    materials: ["source_key", "legacy_id", "supplier_legacy_id", "name", "reference", "category", "unit", "unit_price_cents", "price_checked_at", "notes", "created_at", "updated_at", "legacy_payload_json"],
    purchaseLists: ["source_key", "legacy_id", "job_legacy_id", "title", "status", "notes", "created_at", "updated_at", "legacy_payload_json"],
    purchaseListLines: ["source_key", "legacy_id", "parent_legacy_id", "material_legacy_id", "title", "reference", "unit", "quantity", "unit_price_cents", "supplier_label", "note", "legacy_payload_json"],
    purchaseOrders: ["source_key", "legacy_id", "purchase_list_legacy_id", "job_legacy_id", "supplier_legacy_id", "order_number", "order_date", "status", "notes", "created_at", "updated_at", "legacy_payload_json"],
    purchaseOrderLines: ["source_key", "legacy_id", "parent_legacy_id", "material_legacy_id", "title", "reference", "unit", "quantity", "unit_price_cents", "received_quantity", "supplier_label", "note", "legacy_payload_json"],
    bankTransactions: ["source_key", "legacy_id", "transaction_date", "description", "amount_cents", "category", "status", "linked_invoice_legacy_id", "linked_expense_legacy_id", "fingerprint", "notes", "created_at", "updated_at", "legacy_payload_json"],
    brainEntities: ["source_key", "legacy_id", "entity_type", "source_type", "source_id", "data_json", "confidence", "status", "legacy_payload_json"],
    brainLinks: ["source_key", "legacy_id", "from_entity_legacy_id", "to_entity_legacy_id", "link_type", "legacy_payload_json"],
    documents: ["source_key", "legacy_id", "client_legacy_id", "job_legacy_id", "supplier_legacy_id", "name", "mime_type", "size_bytes", "sha256", "category", "document_date", "invoice_number", "amount_cents", "notes", "state", "deleted_at", "created_at", "updated_at", "legacy_payload_json"]
  };
  const allowed = new Set(allowedByCollection[collection] || []);
  if (Object.keys(record).some(key => !allowed.has(key))) return "unexpected_record_field";
  return null;
}
async function importBusinessBatch(request, tenantId, jobId, user, env) {
  const parsed = await readJson(request, 65_536);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!object(body) || !["clients", "prospects", "suppliers", "jobs", "tasks", "taskActions", "calendarEvents", "notes", "quotes", "quoteLines", "invoices", "invoicePayments", "expenses", "communications", "communicationTemplates", "inboundRequests", "priceItems", "materials", "purchaseLists", "purchaseListLines", "purchaseOrders", "purchaseOrderLines", "bankTransactions", "brainEntities", "brainLinks", "documents"].includes(body.collection) ||
      !boundedInteger(body.batch_number, 100_000) || body.batch_number < 1 ||
      !Array.isArray(body.records) || body.records.length < 1 || body.records.length > 8 ||
      !/^[a-f0-9]{64}$/i.test(String(body.checksum_sha256 || ""))) {
    return json({ error: "invalid_migration_batch" }, 400);
  }

  const collection = body.collection;
  const checksum = await sha256Hex(body.records);
  if (checksum !== String(body.checksum_sha256).toLowerCase()) {
    return json({ error: "migration_batch_checksum_mismatch" }, 409);
  }
  const errors = body.records.map(record => validLegacyRecord(record, collection));
  if (errors.some(Boolean)) return json({ error: "invalid_migration_record", reasons: errors }, 400);
  const identities = new Set();
  for (const record of body.records) {
    const identity = record.source_key + "\u0000" + record.legacy_id;
    if (identities.has(identity)) return json({ error: "duplicate_record_in_batch" }, 400);
    identities.add(identity);
  }

  const job = await env.DB.prepare(
    "SELECT status, manifest_json FROM import_jobs WHERE tenant_id = ? AND id = ? LIMIT 1"
  ).bind(tenantId, jobId).first();
  if (!job) return json({ error: "not_found" }, 404);
  if (!["confirmed", "running"].includes(job.status)) {
    return json({ error: "migration_job_not_executable", status: job.status }, 409);
  }
  const manifest = parseStored(job.manifest_json);
  if (manifest.ready_for_import !== true || Number(manifest.error_count || 0) > 0) {
    return json({ error: "migration_plan_not_ready" }, 409);
  }
  const expected = Number(manifest.collection_counts?.[collection] || 0);
  if (!Number.isInteger(expected) || expected < 1) {
    return json({ error: "migration_collection_not_expected" }, 409);
  }

  const priorBatch = await env.DB.prepare(
    "SELECT id, collection, checksum_sha256, total_records, imported_records, skipped_records, status FROM import_job_batches WHERE tenant_id = ? AND import_job_id = ? AND batch_number = ? LIMIT 1"
  ).bind(tenantId, jobId, body.batch_number).first();
  if (priorBatch) {
    if (priorBatch.collection !== collection || priorBatch.checksum_sha256 !== checksum || priorBatch.total_records !== body.records.length) {
      return json({ error: "migration_batch_number_conflict" }, 409);
    }
    if (priorBatch.status === "completed") {
      return json({
        batch: { id: priorBatch.id, collection, batch_number: body.batch_number, status: "completed",
          imported_records: priorBatch.imported_records, skipped_records: priorBatch.skipped_records },
        alreadyProcessed: true
      });
    }
    return json({ error: "migration_batch_incomplete" }, 409);
  }

  const aggregate = await env.DB.prepare(
    "SELECT COALESCE(SUM(total_records), 0) AS total FROM import_job_batches WHERE tenant_id = ? AND import_job_id = ? AND collection = ? AND status = 'completed'"
  ).bind(tenantId, jobId, collection).first();
  const alreadyProcessed = Number(aggregate?.total || 0);
  if (alreadyProcessed + body.records.length > expected) {
    return json({ error: "migration_collection_count_exceeded", expected, alreadyProcessed }, 409);
  }

  const now = new Date().toISOString();
  const batchId = crypto.randomUUID();
  const statements = [
    env.DB.prepare(
      "INSERT INTO import_job_batches (tenant_id, id, import_job_id, batch_number, collection, status, total_records, processed_records, imported_records, skipped_records, failed_records, checksum_sha256, started_at, completed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, 0, 0, 0, ?, ?, ?, ?, ?)"
    ).bind(tenantId, batchId, jobId, body.batch_number, collection, body.records.length, body.records.length, checksum, now, now, now, now)
  ];
  let imported = 0;
  let skipped = 0;

  for (const record of body.records) {
    const mapped = await env.DB.prepare(
      "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = ? AND source_id = ? LIMIT 1"
    ).bind(tenantId, collection, record.legacy_id).first();
    if (mapped && mapped.target_type !== collection) {
      return json({ error: "migration_identity_type_conflict", legacy_id: record.legacy_id }, 409);
    }
    let clientTargetId = null;
    let jobTargetId = null;
    let taskTargetId = null;
    let quoteTargetId = null;
    let invoiceTargetId = null;
    let supplierTargetId = null;
    let prospectTargetId = null;
    let priceItemTargetId = null;
    let materialTargetId = null;
    let purchaseListTargetId = null;
    let purchaseOrderTargetId = null;
    let linkedInvoiceTargetId = null;
    let linkedExpenseTargetId = null;
    let fromBrainTargetId = null;
    let toBrainTargetId = null;
    if (["jobs", "tasks", "calendarEvents", "notes", "quotes", "invoices", "communications", "inboundRequests", "documents"].includes(collection) && record.client_legacy_id) {
      const clientMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'clients' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.client_legacy_id).first();
      if (!clientMap || clientMap.target_type !== "clients") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "client_legacy_id" }, 409);
      }
      clientTargetId = clientMap.target_id;
    }
    if (["communications", "inboundRequests"].includes(collection) && record.prospect_legacy_id) {
      if (clientTargetId) return json({ error: "migration_relation_conflict", collection, legacy_id: record.legacy_id }, 409);
      const prospectMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'prospects' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.prospect_legacy_id).first();
      if (!prospectMap || prospectMap.target_type !== "prospects") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "prospect_legacy_id" }, 409);
      }
      prospectTargetId = prospectMap.target_id;
    }
    if (collection === "communications" && record.task_legacy_id) {
      const communicationTaskMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'tasks' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.task_legacy_id).first();
      if (!communicationTaskMap || communicationTaskMap.target_type !== "tasks") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "task_legacy_id" }, 409);
      }
      taskTargetId = communicationTaskMap.target_id;
    }
    if (collection === "taskActions") {
      const taskMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'tasks' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.parent_legacy_id).first();
      if (!taskMap || taskMap.target_type !== "tasks") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "parent_legacy_id" }, 409);
      }
      taskTargetId = taskMap.target_id;
    }
    if (["materials", "purchaseOrders", "documents"].includes(collection)) {
      if (record.supplier_legacy_id) {
        const supplierMap = await env.DB.prepare(
          "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'suppliers' AND source_id = ? LIMIT 1"
        ).bind(tenantId, record.supplier_legacy_id).first();
        if (!supplierMap || supplierMap.target_type !== "suppliers") {
          return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "supplier_legacy_id" }, 409);
        }
        supplierTargetId = supplierMap.target_id;
      }
    }
    if (["purchaseLists", "purchaseOrders", "documents"].includes(collection)) {
      if (record.job_legacy_id) {
        const purchaseJobMap = await env.DB.prepare(
          "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'jobs' AND source_id = ? LIMIT 1"
        ).bind(tenantId, record.job_legacy_id).first();
        if (!purchaseJobMap || purchaseJobMap.target_type !== "jobs") {
          return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "job_legacy_id" }, 409);
        }
        jobTargetId = purchaseJobMap.target_id;
      }
    }
    if (collection === "purchaseOrders" && record.purchase_list_legacy_id) {
      const listMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'purchaseLists' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.purchase_list_legacy_id).first();
      if (!listMap || listMap.target_type !== "purchaseLists") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "purchase_list_legacy_id" }, 409);
      }
      purchaseListTargetId = listMap.target_id;
    }
    if (collection === "purchaseListLines" || collection === "purchaseOrderLines") {
      const parentCollection = collection === "purchaseListLines" ? "purchaseLists" : "purchaseOrders";
      const parentMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = ? AND source_id = ? LIMIT 1"
      ).bind(tenantId, parentCollection, record.parent_legacy_id).first();
      if (!parentMap || parentMap.target_type !== parentCollection) {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "parent_legacy_id" }, 409);
      }
      if (collection === "purchaseListLines") purchaseListTargetId = parentMap.target_id;
      else purchaseOrderTargetId = parentMap.target_id;
      if (record.material_legacy_id) {
        const materialMap = await env.DB.prepare(
          "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'materials' AND source_id = ? LIMIT 1"
        ).bind(tenantId, record.material_legacy_id).first();
        if (!materialMap || materialMap.target_type !== "materials") {
          return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "material_legacy_id" }, 409);
        }
        materialTargetId = materialMap.target_id;
      }
    }
    if (collection === "quoteLines") {
      const quoteMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'quotes' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.parent_legacy_id).first();
      if (!quoteMap || quoteMap.target_type !== "quotes") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "parent_legacy_id" }, 409);
      }
      quoteTargetId = quoteMap.target_id;
      if (record.price_legacy_id) {
        const priceMap = await env.DB.prepare(
          "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'priceItems' AND source_id = ? LIMIT 1"
        ).bind(tenantId, record.price_legacy_id).first();
        if (!priceMap || priceMap.target_type !== "priceItems") {
          return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "price_legacy_id" }, 409);
        }
        priceItemTargetId = priceMap.target_id;
      }
    }
    if (collection === "documents") {
      const storedBlob = await env.DB.prepare(
        "SELECT object_key, sha256, size_bytes FROM migration_document_blobs WHERE tenant_id = ? AND import_job_id = ? AND legacy_id = ? AND source_key = ? LIMIT 1"
      ).bind(tenantId, jobId, record.legacy_id, record.source_key).first();
      if (storedBlob && (storedBlob.size_bytes !== record.size_bytes || (record.sha256 && storedBlob.sha256 !== record.sha256.toLowerCase()))) {
        return json({ error: "migration_document_blob_mismatch", legacy_id: record.legacy_id }, 409);
      }
      record._stored_object_key = storedBlob?.object_key || null;
      record._stored_sha256 = storedBlob?.sha256 || record.sha256 || null;
      record._storage_status = storedBlob ? "stored" : "missing";
    }
    if (collection === "brainLinks") {
      const fromBrainMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'brainEntities' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.from_entity_legacy_id).first();
      const toBrainMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'brainEntities' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.to_entity_legacy_id).first();
      if (!fromBrainMap || fromBrainMap.target_type !== "brainEntities" || !toBrainMap || toBrainMap.target_type !== "brainEntities") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "brain_entity" }, 409);
      }
      fromBrainTargetId = fromBrainMap.target_id;
      toBrainTargetId = toBrainMap.target_id;
    }
    if (collection === "bankTransactions") {
      if (record.linked_invoice_legacy_id && record.linked_expense_legacy_id) {
        return json({ error: "migration_relation_conflict", collection, legacy_id: record.legacy_id }, 409);
      }
      if (record.linked_invoice_legacy_id) {
        const invoiceMap = await env.DB.prepare(
          "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'invoices' AND source_id = ? LIMIT 1"
        ).bind(tenantId, record.linked_invoice_legacy_id).first();
        if (!invoiceMap || invoiceMap.target_type !== "invoices") {
          return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "linked_invoice_legacy_id" }, 409);
        }
        linkedInvoiceTargetId = invoiceMap.target_id;
      }
      if (record.linked_expense_legacy_id) {
        const expenseMap = await env.DB.prepare(
          "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'expenses' AND source_id = ? LIMIT 1"
        ).bind(tenantId, record.linked_expense_legacy_id).first();
        if (!expenseMap || expenseMap.target_type !== "expenses") {
          return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "linked_expense_legacy_id" }, 409);
        }
        linkedExpenseTargetId = expenseMap.target_id;
      }
    }
    if (collection === "invoicePayments") {
      const invoiceMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'invoices' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.parent_legacy_id).first();
      if (!invoiceMap || invoiceMap.target_type !== "invoices") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "parent_legacy_id" }, 409);
      }
      invoiceTargetId = invoiceMap.target_id;
    }
    if (collection === "expenses" && record.supplier_legacy_id) {
      const supplierMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'suppliers' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.supplier_legacy_id).first();
      if (!supplierMap || supplierMap.target_type !== "suppliers") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "supplier_legacy_id" }, 409);
      }
      supplierTargetId = supplierMap.target_id;
    }
    if (["tasks", "calendarEvents", "notes", "quotes"].includes(collection) && record.job_legacy_id) {
      const jobMap = await env.DB.prepare(
        "SELECT target_type, target_id FROM migration_id_map WHERE tenant_id = ? AND source_type = 'jobs' AND source_id = ? LIMIT 1"
      ).bind(tenantId, record.job_legacy_id).first();
      if (!jobMap || jobMap.target_type !== "jobs") {
        return json({ error: "migration_relation_not_ready", collection, legacy_id: record.legacy_id, relation: "job_legacy_id" }, 409);
      }
      jobTargetId = jobMap.target_id;
    }
    const targetId = mapped?.target_id || crypto.randomUUID();
    const recordHash = await sha256Hex(record);
    if (!mapped) {
      if (collection === "clients") {
        statements.push(env.DB.prepare(
          "INSERT INTO clients (tenant_id, id, legacy_id, name, address, phone, email, notes, created_at, updated_at, archived_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)"
        ).bind(tenantId, targetId, record.legacy_id, record.name.trim(), record.address || null,
          record.phone || null, record.email || null, record.notes || null,
          record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "prospects") {
        statements.push(env.DB.prepare(
          "INSERT INTO prospects (tenant_id, id, legacy_id, name, phone, email, origin, need, status, next_contact_at, notes, created_at, updated_at, archived_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)"
        ).bind(tenantId, targetId, record.legacy_id, record.name.trim(), record.phone || null,
          record.email || null, record.origin || null, record.need || null, record.status || null,
          record.next_contact_at || null, record.notes || null, record.created_at || now,
          record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "suppliers") {
        statements.push(env.DB.prepare(
          "INSERT INTO suppliers (tenant_id, id, legacy_id, name, category, contact, phone, email, website, terms, notes, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, record.name.trim(), record.category || null,
          record.contact || null, record.phone || null, record.email || null, record.website || null,
          record.terms || null, record.notes || null, record.created_at || now,
          record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "jobs") {
        statements.push(env.DB.prepare(
          "INSERT INTO jobs (tenant_id, id, legacy_id, client_id, title, address, status, start_date, end_date, notes, created_at, updated_at, archived_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, record.title.trim(),
          record.address || null, record.status || null, record.start_date || null, record.end_date || null,
          record.notes || null, record.created_at || now, record.updated_at || record.created_at || now,
          record.legacy_payload_json));
      } else if (collection === "tasks") {
        statements.push(env.DB.prepare(
          "INSERT INTO tasks (tenant_id, id, legacy_id, client_id, job_id, title, due_date, priority, status, notes, created_at, updated_at, archived_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, jobTargetId, record.title.trim(),
          record.due_date || null, record.priority || null, record.status || null, record.notes || null,
          record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "priceItems") {
        statements.push(env.DB.prepare(
          "INSERT INTO price_items (tenant_id, id, legacy_id, category, label, unit, unit_price_cents, verified, updated_at, legacy_payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, record.category || null, record.label.trim(), record.unit || null,
          record.unit_price_cents ?? null, record.verified ?? 0, record.updated_at || null, record.legacy_payload_json, now));
      } else if (collection === "quotes") {
        statements.push(env.DB.prepare(
          "INSERT INTO quotes (tenant_id, id, legacy_id, client_id, job_id, quote_number, quote_date, status, vat_rate_basis_points, validity_days, deposit_percent, subtotal_cents, vat_cents, total_cents, client_name_snapshot, client_address_snapshot, client_phone_snapshot, client_email_snapshot, job_title_snapshot, notes, sent_at, is_example, legacy_payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, jobTargetId, record.quote_number,
          record.quote_date || null, record.status || null, record.vat_rate_basis_points ?? null,
          record.validity_days ?? null, record.deposit_percent ?? null, record.subtotal_cents ?? null,
          record.vat_cents ?? null, record.total_cents ?? null, record.client_name_snapshot || null,
          record.client_address_snapshot || null, record.client_phone_snapshot || null,
          record.client_email_snapshot || null, record.job_title_snapshot || null, record.notes || null,
          record.sent_at || null, record.is_example ?? 0, record.legacy_payload_json,
          record.created_at || now, record.updated_at || record.created_at || now));
      } else if (collection === "quoteLines") {
        statements.push(env.DB.prepare(
          "INSERT INTO quote_lines (tenant_id, id, quote_id, legacy_id, category, designation, quantity, unit, unit_price_cents, price_item_id, indicative, note, line_total_cents, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, quoteTargetId, record.legacy_id, record.category || null,
          record.designation.trim(), record.quantity ?? 1, record.unit || null, record.unit_price_cents ?? 0,
          priceItemTargetId, record.indicative ?? 0, record.note || null, record.line_total_cents ?? null, record.legacy_payload_json));
      } else if (collection === "invoices") {
        statements.push(env.DB.prepare(
          "INSERT INTO invoices (tenant_id, id, legacy_id, client_id, invoice_number, invoice_date, due_date, amount_cents, status, notes, created_at, updated_at, archived_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, record.invoice_number || null,
          record.invoice_date || null, record.due_date || null, record.amount_cents ?? 0, record.status || null,
          record.notes || null, record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "invoicePayments") {
        statements.push(env.DB.prepare(
          "INSERT INTO invoice_payments (tenant_id, id, invoice_id, legacy_id, payment_date, amount_cents, method, note, created_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, invoiceTargetId, record.legacy_id, record.payment_date || null,
          record.amount_cents, record.method || null, record.note || null, now, record.legacy_payload_json));
      } else if (collection === "expenses") {
        statements.push(env.DB.prepare(
          "INSERT INTO expenses (tenant_id, id, legacy_id, supplier_id, title, expense_date, category, amount_cents, status, notes, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, supplierTargetId, record.title.trim(),
          record.expense_date || null, record.category || null, record.amount_cents ?? 0, record.status || null,
          record.notes || null, record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "materials") {
        statements.push(env.DB.prepare(
          "INSERT INTO materials (tenant_id, id, legacy_id, supplier_id, name, reference, category, unit, unit_price_cents, price_checked_at, notes, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, supplierTargetId, record.name.trim(), record.reference || null,
          record.category || null, record.unit || null, record.unit_price_cents ?? null, record.price_checked_at || null,
          record.notes || null, record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "purchaseLists") {
        statements.push(env.DB.prepare(
          "INSERT INTO purchase_lists (tenant_id, id, legacy_id, job_id, title, status, notes, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, jobTargetId, record.title.trim(), record.status || null,
          record.notes || null, record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "purchaseListLines") {
        statements.push(env.DB.prepare(
          "INSERT INTO purchase_list_lines (tenant_id, id, purchase_list_id, material_id, legacy_id, title, reference, unit, quantity, unit_price_cents, supplier_label, note, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, purchaseListTargetId, materialTargetId, record.legacy_id, record.title.trim(),
          record.reference || null, record.unit || null, record.quantity ?? 0, record.unit_price_cents ?? null,
          record.supplier_label || null, record.note || null, record.legacy_payload_json));
      } else if (collection === "purchaseOrders") {
        statements.push(env.DB.prepare(
          "INSERT INTO purchase_orders (tenant_id, id, legacy_id, purchase_list_id, job_id, supplier_id, order_number, order_date, status, notes, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, purchaseListTargetId, jobTargetId, supplierTargetId,
          record.order_number, record.order_date || null, record.status || null, record.notes || null,
          record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "purchaseOrderLines") {
        statements.push(env.DB.prepare(
          "INSERT INTO purchase_order_lines (tenant_id, id, purchase_order_id, material_id, legacy_id, title, reference, unit, quantity, unit_price_cents, received_quantity, supplier_label, note, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, purchaseOrderTargetId, materialTargetId, record.legacy_id, record.title.trim(),
          record.reference || null, record.unit || null, record.quantity ?? 0, record.unit_price_cents ?? 0,
          record.received_quantity ?? 0, record.supplier_label || null, record.note || null, record.legacy_payload_json));
      } else if (collection === "bankTransactions") {
        statements.push(env.DB.prepare(
          "INSERT INTO bank_transactions (tenant_id, id, legacy_id, transaction_date, description, amount_cents, category, status, linked_invoice_id, linked_expense_id, fingerprint, notes, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, record.transaction_date || null, record.description.trim(),
          record.amount_cents, record.category || null, record.status || null, linkedInvoiceTargetId, linkedExpenseTargetId,
          record.fingerprint || null, record.notes || null, record.created_at || now, record.updated_at || record.created_at || now,
          record.legacy_payload_json));
      } else if (collection === "documents") {
        statements.push(env.DB.prepare(
          "INSERT INTO documents (tenant_id, id, legacy_id, client_id, job_id, supplier_id, invoice_id, name, mime_type, size_bytes, sha256, object_key, category, document_date, invoice_number, amount_cents, notes, state, deleted_at, created_at, updated_at, legacy_payload_json, storage_status) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, jobTargetId, supplierTargetId,
          record.name.trim(), record.mime_type || null, record.size_bytes, record._stored_sha256,
          record._stored_object_key, record.category || null, record.document_date || null,
          record.invoice_number || null, record.amount_cents ?? null, record.notes || null, record.state,
          record.deleted_at || null, record.created_at || now, record.updated_at || record.created_at || now,
          record.legacy_payload_json, record._storage_status));
      } else if (collection === "brainEntities") {
        statements.push(env.DB.prepare(
          "INSERT INTO brain_entities (tenant_id, id, entity_type, source_type, source_id, data_json, confidence, status, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.entity_type.trim(), record.source_type || null, record.source_id || null,
          record.data_json, record.confidence ?? 1, record.status || "confirmed", now, now, record.legacy_payload_json));
      } else if (collection === "brainLinks") {
        statements.push(env.DB.prepare(
          "INSERT INTO brain_links (tenant_id, id, from_entity_id, to_entity_id, link_type, created_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, fromBrainTargetId, toBrainTargetId, record.link_type.trim(), now, record.legacy_payload_json));
      } else if (collection === "communications") {
        statements.push(env.DB.prepare(
          "INSERT INTO communications (tenant_id, id, legacy_id, client_id, prospect_id, contact_name_snapshot, communication_type, communication_date, subject, body, follow_up_date, follow_up_done, task_id, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, prospectTargetId,
          record.contact_name_snapshot || null, record.communication_type || null, record.communication_date || null,
          record.subject || null, record.body || null, record.follow_up_date || null, record.follow_up_done ?? 0,
          taskTargetId, record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "communicationTemplates") {
        statements.push(env.DB.prepare(
          "INSERT INTO communication_templates (tenant_id, id, legacy_id, name, subject, body, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, record.name.trim(), record.subject || null, record.body || null,
          record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "inboundRequests") {
        statements.push(env.DB.prepare(
          "INSERT INTO inbound_requests (tenant_id, id, legacy_id, client_id, prospect_id, source, name, phone, email, city, address, subject, availability, message, priority, status, internal_note, acknowledgement_draft, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, prospectTargetId, record.source || "manual",
          record.name.trim(), record.phone || null, record.email || null, record.city || null, record.address || null,
          record.subject || null, record.availability || null, record.message.trim(), record.priority || null,
          record.status || "new", record.internal_note || null, record.acknowledgement_draft || null,
          record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else if (collection === "taskActions") {
        statements.push(env.DB.prepare(
          "INSERT INTO task_actions (tenant_id, id, task_id, legacy_id, title, due_date, due_time, status, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, taskTargetId, record.legacy_id, record.title.trim(),
          record.due_date || null, record.due_time || null, record.status || null, now, now, record.legacy_payload_json));
      } else if (collection === "calendarEvents") {
        statements.push(env.DB.prepare(
          "INSERT INTO calendar_events (tenant_id, id, legacy_id, client_id, job_id, title, event_date, event_time, place, status, notes, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, jobTargetId, record.title.trim(),
          record.event_date || null, record.event_time || null, record.place || null, record.status || null,
          record.notes || null, record.created_at || now, record.updated_at || record.created_at || now, record.legacy_payload_json));
      } else {
        statements.push(env.DB.prepare(
          "INSERT INTO notes (tenant_id, id, legacy_id, client_id, job_id, title, note_date, content, created_at, updated_at, legacy_payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(tenantId, targetId, record.legacy_id, clientTargetId, jobTargetId, record.title.trim(),
          record.note_date || null, record.content || null, record.created_at || now,
          record.updated_at || record.created_at || now, record.legacy_payload_json));
      }
      statements.push(env.DB.prepare(
        "INSERT INTO migration_id_map (tenant_id, source_key, source_type, source_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).bind(tenantId, record.source_key, collection, record.legacy_id, collection, targetId, now));
      imported++;
    } else {
      skipped++;
    }
    statements.push(env.DB.prepare(
      "INSERT INTO import_job_records (tenant_id, import_job_id, batch_id, source_key, source_type, source_id, target_type, target_id, status, attempt_count, record_hash_sha256, error_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?, ?)"
    ).bind(tenantId, jobId, batchId, record.source_key, collection, record.legacy_id,
      collection, targetId, mapped ? "skipped" : "imported", recordHash, now, now));
  }

  statements.push(env.DB.prepare(
    "UPDATE import_job_batches SET imported_records = ?, skipped_records = ?, updated_at = ? WHERE tenant_id = ? AND import_job_id = ? AND id = ?"
  ).bind(imported, skipped, now, tenantId, jobId, batchId));

  const newCollectionTotal = alreadyProcessed + body.records.length;
  const firstStageCollections = ["priceItems", "clients", "prospects", "suppliers", "jobs", "tasks", "taskActions", "calendarEvents", "notes", "materials", "purchaseLists", "purchaseListLines", "purchaseOrders", "purchaseOrderLines", "quotes", "quoteLines", "invoices", "invoicePayments", "expenses", "bankTransactions", "communications", "communicationTemplates", "inboundRequests", "brainEntities", "brainLinks", "documents"];
  const firstStageTotals = {};
  for (const key of firstStageCollections) {
    if (key === collection) {
      firstStageTotals[key] = newCollectionTotal;
    } else {
      const result = await env.DB.prepare(
        "SELECT COALESCE(SUM(total_records), 0) AS total FROM import_job_batches WHERE tenant_id = ? AND import_job_id = ? AND collection = ? AND status = 'completed'"
      ).bind(tenantId, jobId, key).first();
      firstStageTotals[key] = Number(result?.total || 0);
    }
  }
  const firstStageComplete = firstStageCollections.every(key => {
    const expectedCount = Number(manifest.collection_counts?.[key] || 0);
    return expectedCount === 0 || firstStageTotals[key] === expectedCount;
  });
  const otherCollectionsRemain = Object.entries(manifest.collection_counts || {}).some(([key, count]) =>
    Number(count) > 0 && !firstStageCollections.includes(key));
  const nextStatus = firstStageComplete && !otherCollectionsRemain ? "completed" : "running";
  statements.push(env.DB.prepare(
    "UPDATE import_jobs SET status = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND status IN ('confirmed','running')"
  ).bind(nextStatus, now, tenantId, jobId));
  statements.push(env.DB.prepare(
    "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, 'migration.batch_imported', 'import_job', ?, ?, ?)"
  ).bind(crypto.randomUUID(), tenantId, user.id, jobId, JSON.stringify({
    collection, batch_number: body.batch_number, total_records: body.records.length,
    imported_records: imported, skipped_records: skipped, checksum_sha256: checksum
  }), now));

  try {
    await env.DB.batch(statements);
  } catch {
    return json({ error: "migration_batch_write_failed" }, 409);
  }

  return json({
    batch: { id: batchId, collection, batch_number: body.batch_number, status: "completed",
      total_records: body.records.length, imported_records: imported, skipped_records: skipped },
    collection: { name: collection, processed_records: newCollectionTotal, expected_records: expected,
      completed: newCollectionTotal === expected },
    importJob: { id: jobId, status: nextStatus }
  }, 201);
}

async function importDocumentBlob(request, tenantId, jobId, env) {
  if (!env.DOCUMENTS_BUCKET || typeof env.DOCUMENTS_BUCKET.put !== "function") {
    return json({ error: "document_storage_not_configured" }, 503);
  }
  let legacyId = request.headers.get("x-migration-legacy-id") || "";
  try { legacyId = decodeURIComponent(legacyId); } catch { return json({ error: "invalid_document_blob_metadata" }, 400); }
  const sourceKey = request.headers.get("x-migration-source-key") || "";
  const declaredSize = Number(request.headers.get("x-migration-size-bytes"));
  const declaredSha = (request.headers.get("x-migration-sha256") || "").toLowerCase();
  const mimeType = request.headers.get("x-migration-mime-type") || "application/octet-stream";
  if (!legacyId || legacyId.length > 200 || !["artisania.documents.v4/docs", "artisania.documents.v4/trash"].includes(sourceKey) ||
      !Number.isInteger(declaredSize) || declaredSize < 0 || declaredSize > 25 * 1024 * 1024 ||
      (declaredSha && !/^[a-f0-9]{64}$/.test(declaredSha)) || mimeType.length > 120) {
    return json({ error: "invalid_document_blob_metadata" }, 400);
  }
  const job = await env.DB.prepare(
    "SELECT status, manifest_json FROM import_jobs WHERE tenant_id = ? AND id = ? LIMIT 1"
  ).bind(tenantId, jobId).first();
  if (!job) return json({ error: "not_found" }, 404);
  if (!["confirmed", "running"].includes(job.status)) {
    return json({ error: "migration_job_not_executable", status: job.status }, 409);
  }
  const manifest = parseStored(job.manifest_json);
  if (manifest.ready_for_import !== true || Number(manifest.error_count || 0) > 0 ||
      Number(manifest.collection_counts?.documents || 0) < 1) {
    return json({ error: "migration_plan_not_ready" }, 409);
  }

  let bytes;
  try {
    const reader = request.body?.getReader();
    if (!reader) {
      bytes = new Uint8Array(0);
    } else {
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > declaredSize || totalBytes > 25 * 1024 * 1024) {
          await reader.cancel();
          return json({ error: "document_blob_size_mismatch" }, 409);
        }
        chunks.push(value);
      }
      bytes = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
  } catch {
    return json({ error: "invalid_document_blob" }, 400);
  }
  if (bytes.byteLength !== declaredSize) return json({ error: "document_blob_size_mismatch" }, 409);
  const digestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const digest = [...digestBytes].map(value => value.toString(16).padStart(2, "0")).join("");
  if (declaredSha && declaredSha !== digest) return json({ error: "document_blob_checksum_mismatch" }, 409);

  const prior = await env.DB.prepare(
    "SELECT object_key, sha256, size_bytes FROM migration_document_blobs WHERE tenant_id = ? AND import_job_id = ? AND legacy_id = ? LIMIT 1"
  ).bind(tenantId, jobId, legacyId).first();
  if (prior && (prior.sha256 !== digest || prior.size_bytes !== bytes.byteLength)) {
    return json({ error: "migration_document_blob_conflict" }, 409);
  }
  const objectKey = prior?.object_key || (tenantId + "/migration/" + jobId + "/" + encodeURIComponent(legacyId) + "/" + digest);
  try {
    const existingObject = prior && typeof env.DOCUMENTS_BUCKET.head === "function"
      ? await env.DOCUMENTS_BUCKET.head(objectKey)
      : null;
    if (!existingObject) {
      await env.DOCUMENTS_BUCKET.put(objectKey, bytes, {
        httpMetadata: { contentType: mimeType },
        customMetadata: { tenantId, importJobId: jobId, legacyId, sourceKey, sha256: digest }
      });
    }
  } catch {
    return json({ error: "document_storage_write_failed" }, 503);
  }

  if (!prior) {
    try {
      await env.DB.prepare(
        "INSERT INTO migration_document_blobs (tenant_id, import_job_id, legacy_id, source_key, object_key, sha256, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(tenantId, jobId, legacyId, sourceKey, objectKey, digest, bytes.byteLength, new Date().toISOString()).run();
    } catch {
      try { await env.DOCUMENTS_BUCKET.delete(objectKey); } catch {}
      return json({ error: "document_blob_tracking_failed" }, 409);
    }
  }
  return json({ uploaded: true, alreadyUploaded: Boolean(prior), sha256: digest, size_bytes: bytes.byteLength }, prior ? 200 : 201);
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

  if (action === "document-blobs" && request.method === "POST") {
    return importDocumentBlob(request, tenantId, jobId, env);
  }

  if (action === "batches" && request.method === "POST") {
    return importBusinessBatch(request, tenantId, jobId, user, env);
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
