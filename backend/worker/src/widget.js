const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function withWidgetCors(response, origin) {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type");
  headers.set("Access-Control-Max-Age", "600");
  headers.set("Vary", "Origin");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function readJson(request, maxBytes = 12_288) {
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
    return { error: "content_type_must_be_json", status: 415 };
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) return { error: "request_too_large", status: 413 };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) return { error: "request_too_large", status: 413 };
  try { return { value: JSON.parse(raw) }; }
  catch { return { error: "invalid_json", status: 400 }; }
}

function validOrigin(value) {
  if (typeof value !== "string" || value.length > 255) return null;
  try {
    const url = new URL(value);
    if (url.origin !== value || url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    return url.origin;
  } catch { return null; }
}

function parseOrigins(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 10) return null;
  const origins = input.map(validOrigin);
  if (origins.some(origin => !origin)) return null;
  return [...new Set(origins)];
}

function randomPublicId() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}

async function membership(user, tenantId, env) {
  return env.DB.prepare("SELECT m.role FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.tenant_id = ? AND m.user_id = ? AND m.status = 'active' AND t.status = 'active'")
    .bind(tenantId, user.id).first();
}

export async function listWidgetInstallations(user, tenantId, env) {
  const access = await membership(user, tenantId, env);
  if (!access) return json({ error: "not_found" }, 404);
  const rows = await env.DB.prepare(
    "SELECT w.id,w.public_id,w.label,w.status,w.created_at,w.updated_at,a.origin " +
    "FROM widget_installations w LEFT JOIN widget_allowed_origins a " +
    "ON a.tenant_id = w.tenant_id AND a.widget_id = w.id " +
    "WHERE w.tenant_id = ? ORDER BY w.created_at DESC,a.origin"
  ).bind(tenantId).all();
  const grouped = new Map();
  for (const row of rows.results || []) {
    if (!grouped.has(row.id)) grouped.set(row.id, {
      id: row.id, public_id: row.public_id, label: row.label, status: row.status,
      allowed_origins: [], created_at: row.created_at, updated_at: row.updated_at
    });
    if (row.origin) grouped.get(row.id).allowed_origins.push(row.origin);
  }
  return json({ widgets: [...grouped.values()] });
}

export async function createWidgetInstallation(user, tenantId, env, request) {
  const access = await membership(user, tenantId, env);
  if (!access) return json({ error: "not_found" }, 404);
  if (!["owner", "admin"].includes(access.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request, 8_192);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const label = input.label === undefined ? "Site internet" : (typeof input.label === "string" ? input.label.trim() : null);
  if (!label || label.length > 80) return json({ error: "invalid_widget_label" }, 400);
  const origins = parseOrigins(input.allowed_origins);
  if (!origins) return json({ error: "invalid_widget_origins", message: "Indique de 1 à 10 origines HTTPS exactes (localhost accepté pour les tests)." }, 400);
  const id = crypto.randomUUID(), publicId = randomPublicId(), now = new Date().toISOString();
  const statements = [
    env.DB.prepare("INSERT INTO widget_installations (tenant_id,id,public_id,label,status,settings_json,created_at,updated_at) VALUES (?,?,?,?,'disabled','{}',?,?)")
      .bind(tenantId, id, publicId, label, now, now),
    ...origins.map(origin => env.DB.prepare("INSERT INTO widget_allowed_origins (tenant_id,widget_id,origin,created_at) VALUES (?,?,?,?)")
      .bind(tenantId, id, origin, now)),
    env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'widget.created','widget',?,?,?)")
      .bind(crypto.randomUUID(), tenantId, user.id, id, JSON.stringify({ origins }), now)
  ];
  try { await env.DB.batch(statements); }
  catch { return json({ error: "widget_creation_failed" }, 500); }
  return json({
    widget: { id, public_id: publicId, label, status: "disabled", allowed_origins: origins, created_at: now, updated_at: now },
    note: "Le widget est désactivé par défaut. Active-le après avoir vérifié le domaine autorisé."
  }, 201);
}

export async function updateWidgetInstallation(user, tenantId, widgetId, env, request) {
  const access = await membership(user, tenantId, env);
  if (!access) return json({ error: "not_found" }, 404);
  if (!["owner", "admin"].includes(access.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request, 8_192);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, allowed = ["label", "status", "allowed_origins"], fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_widget_update" }, 400);
  const existing = await env.DB.prepare("SELECT id FROM widget_installations WHERE tenant_id = ? AND id = ?")
    .bind(tenantId, widgetId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const values = {};
  if (fields.includes("label")) {
    if (typeof input.label !== "string" || !input.label.trim() || input.label.trim().length > 80) return json({ error: "invalid_widget_label" }, 400);
    values.label = input.label.trim();
  }
  if (fields.includes("status")) {
    if (!["disabled", "active", "suspended"].includes(input.status)) return json({ error: "invalid_widget_status" }, 400);
    values.status = input.status;
  }
  let origins;
  if (fields.includes("allowed_origins")) {
    origins = parseOrigins(input.allowed_origins);
    if (!origins) return json({ error: "invalid_widget_origins" }, 400);
  }
  const now = new Date().toISOString(), statements = [], updateFields = Object.keys(values);
  if (updateFields.length) {
    const assignments = updateFields.map(field => field + " = ?").concat("updated_at = ?").join(", ");
    statements.push(env.DB.prepare("UPDATE widget_installations SET " + assignments + " WHERE tenant_id = ? AND id = ?")
      .bind(...updateFields.map(field => values[field]), now, tenantId, widgetId));
  } else {
    statements.push(env.DB.prepare("UPDATE widget_installations SET updated_at = ? WHERE tenant_id = ? AND id = ?")
      .bind(now, tenantId, widgetId));
  }
  if (origins) {
    statements.push(env.DB.prepare("DELETE FROM widget_allowed_origins WHERE tenant_id = ? AND widget_id = ?").bind(tenantId, widgetId));
    for (const origin of origins) {
      statements.push(env.DB.prepare("INSERT INTO widget_allowed_origins (tenant_id,widget_id,origin,created_at) VALUES (?,?,?,?)")
        .bind(tenantId, widgetId, origin, now));
    }
  }
  statements.push(env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'widget.updated','widget',?,?,?)")
    .bind(crypto.randomUUID(), tenantId, user.id, widgetId, JSON.stringify({ fields }), now));
  try { await env.DB.batch(statements); }
  catch { return json({ error: "widget_update_failed" }, 500); }
  const result = await env.DB.prepare("SELECT id,public_id,label,status,created_at,updated_at FROM widget_installations WHERE tenant_id = ? AND id = ?")
    .bind(tenantId, widgetId).first();
  const allowedRows = await env.DB.prepare("SELECT origin FROM widget_allowed_origins WHERE tenant_id = ? AND widget_id = ? ORDER BY origin")
    .bind(tenantId, widgetId).all();
  return json({ widget: { ...result, allowed_origins: (allowedRows.results || []).map(row => row.origin) } });
}

async function getPublicWidget(publicId, env) {
  return env.DB.prepare(
    "SELECT w.tenant_id,w.id,w.status,t.status AS tenant_status " +
    "FROM widget_installations w JOIN tenants t ON t.id = w.tenant_id WHERE w.public_id = ? LIMIT 1"
  ).bind(publicId).first();
}

async function originAllowed(widget, origin, env) {
  const normalized = validOrigin(origin);
  if (!normalized || normalized !== origin) return false;
  const row = await env.DB.prepare("SELECT 1 AS allowed FROM widget_allowed_origins WHERE tenant_id = ? AND widget_id = ? AND origin = ?")
    .bind(widget.tenant_id, widget.id, normalized).first();
  return Boolean(row?.allowed);
}

async function incrementRateLimits(widget, request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.BETTER_AUTH_SECRET + ":" + widget.tenant_id + ":" + ip));
  const ipHash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  const bucket = Math.floor(Date.now() / 300_000), now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO widget_rate_limits (tenant_id,widget_id,bucket,ip_hash,request_count,updated_at) VALUES (?,?,?,?,1,?) " +
      "ON CONFLICT(tenant_id,widget_id,bucket,ip_hash) DO UPDATE SET request_count = request_count + 1, updated_at = excluded.updated_at"
    ).bind(widget.tenant_id, widget.id, bucket, ipHash, now),
    env.DB.prepare(
      "INSERT INTO widget_rate_limits (tenant_id,widget_id,bucket,ip_hash,request_count,updated_at) VALUES (?,?,?,'*',1,?) " +
      "ON CONFLICT(tenant_id,widget_id,bucket,ip_hash) DO UPDATE SET request_count = request_count + 1, updated_at = excluded.updated_at"
    ).bind(widget.tenant_id, widget.id, bucket, now),
    env.DB.prepare("DELETE FROM widget_rate_limits WHERE bucket < ?").bind(bucket - 288)
  ]);
  const [perIp, perWidget] = await Promise.all([
    env.DB.prepare("SELECT request_count FROM widget_rate_limits WHERE tenant_id = ? AND widget_id = ? AND bucket = ? AND ip_hash = ?")
      .bind(widget.tenant_id, widget.id, bucket, ipHash).first(),
    env.DB.prepare("SELECT request_count FROM widget_rate_limits WHERE tenant_id = ? AND widget_id = ? AND bucket = ? AND ip_hash = '*'")
      .bind(widget.tenant_id, widget.id, bucket).first()
  ]);
  return (perIp?.request_count || 0) <= 5 && (perWidget?.request_count || 0) <= 30;
}

function cleanText(value, max) {
  if (value === undefined || value === null || value === "") return "";
  return typeof value === "string" && value.trim().length <= max ? value.trim() : null;
}

function isUrgent(text) {
  return /urgence|urgent|fuite importante|inondation|plus d.?eau|panne totale|court.?circuit/i.test(text);
}

async function receiveWidgetRequest(widget, request, env) {
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const allowed = ["name", "email", "phone", "city", "address", "subject", "availability", "message", "privacy_accepted", "website"];
  if (Object.keys(input).some(key => !allowed.includes(key))) return json({ error: "unexpected_field" }, 400);
  if (input.website !== undefined && typeof input.website !== "string") return json({ error: "invalid_field_type" }, 400);
  if (typeof input.website === "string" && input.website.trim()) {
    return json({ accepted: true, message: "Votre demande a bien été transmise." }, 202);
  }
  const name = cleanText(input.name, 160), email = cleanText(input.email, 254), phone = cleanText(input.phone, 40);
  const city = cleanText(input.city, 120), address = cleanText(input.address, 200);
  const subject = cleanText(input.subject, 160), availability = cleanText(input.availability, 500);
  const message = cleanText(input.message, 5000);
  if ([name, email, phone, city, address, subject, availability, message].includes(null)) return json({ error: "invalid_field_length_or_type" }, 400);
  if (!name || !message || (!email && !phone)) return json({ error: "name_message_and_contact_required" }, 400);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "invalid_email" }, 400);
  if (phone && !/^[+()\d .-]{6,40}$/.test(phone)) return json({ error: "invalid_phone" }, 400);
  if (input.privacy_accepted !== true) return json({ error: "privacy_acceptance_required" }, 400);

  const emailKey = email.toLowerCase();
  const existingClient = await env.DB.prepare(
    "SELECT id FROM clients WHERE tenant_id = ? AND archived_at IS NULL " +
    "AND ((? <> '' AND lower(email) = ?) OR (? <> '' AND phone = ?)) LIMIT 1"
  ).bind(widget.tenant_id, emailKey, emailKey, phone, phone).first();
  const clientId = existingClient?.id || null;
  let prospectId = null;
  const now = new Date().toISOString(), statements = [];
  if (!clientId) {
    const existingProspect = await env.DB.prepare(
      "SELECT id FROM prospects WHERE tenant_id = ? AND archived_at IS NULL " +
      "AND ((? <> '' AND lower(email) = ?) OR (? <> '' AND phone = ?)) LIMIT 1"
    ).bind(widget.tenant_id, emailKey, emailKey, phone, phone).first();
    prospectId = existingProspect?.id || crypto.randomUUID();
    if (!existingProspect) {
      statements.push(env.DB.prepare(
        "INSERT INTO prospects (tenant_id,id,name,phone,email,origin,need,status,notes,created_at,updated_at) " +
        "VALUES (?,?,?,?,?,'widget',?,'nouveau',?,?,?)"
      ).bind(widget.tenant_id, prospectId, name, phone || null, email || null, message,
        "Demande reçue via le formulaire du site.", now, now));
      statements.push(env.DB.prepare(
        "INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) " +
        "VALUES (?,?,NULL,'prospect.created_from_widget','prospect',?,?,?)"
      ).bind(crypto.randomUUID(), widget.tenant_id, prospectId, JSON.stringify({ widget_id: widget.id }), now));
    }
  }

  const requestId = crypto.randomUUID(), priority = isUrgent(subject + " " + message) ? "urgent" : "normal";
  const acknowledgement = "Bonjour " + name + ", merci pour votre message. Votre demande a bien été reçue. L'artisan reviendra vers vous dès que possible.";
  const consentText = "J'accepte que mes coordonnées et ma demande soient transmises à l'entreprise contactée afin qu'elle puisse me répondre.";
  statements.push(env.DB.prepare(
    "INSERT INTO inbound_requests " +
    "(tenant_id,id,widget_id,client_id,prospect_id,source,name,phone,email,city,address,subject,availability,message,priority,status,acknowledgement_draft,consent_text,consent_at,spam_state,created_at,updated_at) " +
    "VALUES (?,?,?,?,?,'website_widget',?,?,?,?,?,?,?,?,?,'new',?,?,?,'unchecked',?,?)"
  ).bind(widget.tenant_id, requestId, widget.id, clientId, prospectId, name, phone || null,
    email || null, city || null, address || null, subject || null, availability || null,
    message, priority, acknowledgement, consentText, now, now, now));
  statements.push(env.DB.prepare(
    "INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) " +
    "VALUES (?,?,NULL,'inbound_request.received_from_widget','inbound_request',?,?,?)"
  ).bind(crypto.randomUUID(), widget.tenant_id, requestId, JSON.stringify({ widget_id: widget.id, priority }), now));
  try { await env.DB.batch(statements); }
  catch { return json({ error: "request_not_saved" }, 500); }
  return json({ accepted: true, message: "Votre demande a bien été transmise." }, 202);
}

export async function handlePublicWidget(request, publicId, env) {
  const widget = await getPublicWidget(publicId, env);
  if (!widget || widget.status !== "active" || widget.tenant_status !== "active") return json({ error: "widget_unavailable" }, 404);
  const origin = request.headers.get("Origin");
  if (!(await originAllowed(widget, origin, env))) return json({ error: "origin_not_allowed" }, 403);
  if (request.method === "OPTIONS") {
    return withWidgetCors(new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }), origin);
  }
  if (request.method !== "POST") return withWidgetCors(json({ error: "method_not_allowed" }, 405), origin);
  if (typeof env.BETTER_AUTH_SECRET !== "string" || env.BETTER_AUTH_SECRET.length < 32) {
    return withWidgetCors(json({ error: "widget_security_not_configured" }, 503), origin);
  }
  const rateAllowed = await incrementRateLimits(widget, request, env);
  if (!rateAllowed) return withWidgetCors(json({ error: "rate_limit_exceeded", message: "Merci de réessayer dans quelques minutes." }, 429), origin);
  return withWidgetCors(await receiveWidgetRequest(widget, request, env), origin);
}
