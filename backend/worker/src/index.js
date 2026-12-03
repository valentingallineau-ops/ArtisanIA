import { createAuth } from "./auth.js";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const ALLOWED_ORIGINS = new Set([
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:8787",
  "http://127.0.0.1:8787",
  "https://artisania.fr",
  "https://www.artisania.fr",
  "https://app.artisania.fr",
  "https://admin.artisania.fr"
]);

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders }
  });
}

function withCors(response, origin) {
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Credentials", "true");
  headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function isSignupRoute(pathname) {
  return pathname.startsWith("/api/auth/sign-up/");
}

async function readJson(request, maxBytes = 16_384) {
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

function authUnavailable(env) {
  return !env.DB || !env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32;
}

async function getSession(request, auth) {
  try {
    return await auth.api.getSession({ headers: request.headers });
  } catch {
    return null;
  }
}

async function listTenants(user, env) {
  const result = await env.DB.prepare(
    `SELECT t.id, t.name, t.timezone, m.role
       FROM memberships m
       JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = ? AND m.status = 'active' AND t.status = 'active'
      ORDER BY t.name COLLATE NOCASE`
  ).bind(user.id).all();
  return result.results || [];
}

async function getTenantMembership(user, tenantId, env) {
  return env.DB.prepare(
    `SELECT t.id, t.name, t.timezone, t.status, m.role
       FROM memberships m
       JOIN tenants t ON t.id = m.tenant_id
      WHERE m.tenant_id = ? AND m.user_id = ?
        AND m.status = 'active' AND t.status = 'active'
      LIMIT 1`
  ).bind(tenantId, user.id).first();
}

async function createTenant(user, env, request) {
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const name = typeof parsed.value?.name === "string" ? parsed.value.name.trim() : "";
  if (!name || name.length > 120) {
    return json({ error: "company_name_required", message: "Le nom de l'entreprise doit contenir de 1 à 120 caractères." }, 400);
  }

  const id = crypto.randomUUID();
  const subscriptionId = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const now = new Date().toISOString();
  const statements = [
    env.DB.prepare(
      "INSERT INTO tenants (id, name, status, timezone, created_at, updated_at) VALUES (?, ?, 'active', 'Europe/Paris', ?, ?)"
    ).bind(id, name, now, now),
    env.DB.prepare(
      "INSERT INTO memberships (tenant_id, user_id, role, status, created_at, updated_at) VALUES (?, ?, 'owner', 'active', ?, ?)"
    ).bind(id, user.id, now, now),
    env.DB.prepare(
      "INSERT INTO subscriptions (id, tenant_id, plan_key, status, started_at, created_at, updated_at) VALUES (?, ?, 'free', 'free', ?, ?, ?)"
    ).bind(subscriptionId, id, now, now, now),
    env.DB.prepare(
      "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, 'tenant.created', 'tenant', ?, ?, ?)"
    ).bind(auditId, id, user.id, id, JSON.stringify({ source: "self_service_onboarding" }), now)
  ];

  try {
    await env.DB.batch(statements);
  } catch {
    return json({ error: "tenant_creation_failed", message: "La création de l'entreprise n'a pas abouti. Aucun paiement n'a été effectué." }, 500);
  }

  return json({ tenant: { id, name, role: "owner", plan: "free" } }, 201);
}

async function getTenantDetails(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const subscription = await env.DB.prepare(
    `SELECT s.plan_key, s.status, p.label AS plan_label, p.limits_json
       FROM subscriptions s JOIN plans p ON p.plan_key = s.plan_key
      WHERE s.tenant_id = ? ORDER BY s.created_at DESC LIMIT 1`
  ).bind(tenantId).first();
  return json({
    tenant: {
      id: membership.id,
      name: membership.name,
      timezone: membership.timezone,
      role: membership.role,
      plan: subscription?.plan_key || "free",
      planLabel: subscription?.plan_label || "Gratuit",
      subscriptionStatus: subscription?.status || "free"
    }
  });
}

async function listClients(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare(
    `SELECT id, name, address, phone, email, notes, created_at, updated_at
       FROM clients
      WHERE tenant_id = ? AND archived_at IS NULL
      ORDER BY name COLLATE NOCASE
      LIMIT 500`
  ).bind(tenantId).all();
  return json({ clients: result.results || [] });
}

async function createClient(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner", "admin", "member"].includes(membership.role)) {
    return json({ error: "forbidden" }, 403);
  }

  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 160) return json({ error: "client_name_required" }, 400);

  const fields = ["address", "phone", "email", "notes"];
  const values = {};
  for (const field of fields) {
    const value = input[field];
    if (value === undefined || value === null || value === "") {
      values[field] = null;
    } else if (typeof value !== "string" || value.length > (field === "notes" ? 5000 : 500)) {
      return json({ error: "invalid_client_field", field }, 400);
    } else {
      values[field] = value.trim() || null;
    }
  }

  const id = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO clients (tenant_id, id, name, address, phone, email, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(tenantId, id, name, values.address, values.phone, values.email, values.notes, now, now),
      env.DB.prepare(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, 'client.created', 'client', ?, '{}', ?)"
      ).bind(auditId, tenantId, user.id, id, now)
    ]);
  } catch {
    return json({ error: "client_creation_failed" }, 500);
  }

  return json({
    client: {
      id, name, address: values.address, phone: values.phone,
      email: values.email, notes: values.notes,
      created_at: now, updated_at: now
    }
  }, 201);
}

async function listProspects(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare(
    `SELECT id, name, phone, email, origin, need, status, next_contact_at, notes, created_at, updated_at
       FROM prospects
      WHERE tenant_id = ? AND archived_at IS NULL
      ORDER BY updated_at DESC
      LIMIT 500`
  ).bind(tenantId).all();
  return json({ prospects: result.results || [] });
}

async function createProspect(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner", "admin", "member"].includes(membership.role)) {
    return json({ error: "forbidden" }, 403);
  }

  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 160) return json({ error: "prospect_name_required" }, 400);

  const fields = ["phone", "email", "origin", "need", "status", "next_contact_at", "notes"];
  const values = {};
  for (const field of fields) {
    const value = input[field];
    const maxLength = field === "notes" || field === "need" ? 5000 : 500;
    if (value === undefined || value === null || value === "") {
      values[field] = null;
    } else if (typeof value !== "string" || value.length > maxLength) {
      return json({ error: "invalid_prospect_field", field }, 400);
    } else {
      values[field] = value.trim() || null;
    }
  }

  const id = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO prospects (tenant_id, id, name, phone, email, origin, need, status, next_contact_at, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(tenantId, id, name, values.phone, values.email, values.origin, values.need, values.status, values.next_contact_at, values.notes, now, now),
      env.DB.prepare(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, 'prospect.created', 'prospect', ?, '{}', ?)"
      ).bind(auditId, tenantId, user.id, id, now)
    ]);
  } catch {
    return json({ error: "prospect_creation_failed" }, 500);
  }

  return json({ prospect: { id, name, ...values, created_at: now, updated_at: now } }, 201);
}

async function updateProspect(user, tenantId, prospectId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner", "admin", "member"].includes(membership.role)) {
    return json({ error: "forbidden" }, 403);
  }

  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const allowed = ["name", "phone", "email", "origin", "need", "status", "next_contact_at", "notes"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) {
    return json({ error: "invalid_prospect_update" }, 400);
  }

  const values = {};
  for (const field of fields) {
    const value = input[field];
    const maxLength = field === "notes" || field === "need" ? 5000 : field === "name" ? 160 : 500;
    if (typeof value !== "string" || value.length > maxLength || (field === "name" && !value.trim())) {
      return json({ error: "invalid_prospect_field", field }, 400);
    }
    values[field] = value.trim() || null;
  }

  const existing = await env.DB.prepare(
    "SELECT id FROM prospects WHERE tenant_id = ? AND id = ? AND archived_at IS NULL LIMIT 1"
  ).bind(tenantId, prospectId).first();
  if (!existing) return json({ error: "not_found" }, 404);

  const now = new Date().toISOString();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  const auditId = crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE prospects SET ${assignments} WHERE tenant_id = ? AND id = ?`)
        .bind(...fields.map(field => values[field]), now, tenantId, prospectId),
      env.DB.prepare(
        "INSERT INTO audit_events (id, tenant_id, actor_user_id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, 'prospect.updated', 'prospect', ?, ?, ?)"
      ).bind(auditId, tenantId, user.id, prospectId, JSON.stringify({ fields }), now)
    ]);
  } catch {
    return json({ error: "prospect_update_failed" }, 500);
  }

  const updated = await env.DB.prepare(
    "SELECT id, name, phone, email, origin, need, status, next_contact_at, notes, created_at, updated_at FROM prospects WHERE tenant_id = ? AND id = ?"
  ).bind(tenantId, prospectId).first();
  return json({ prospect: updated });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    if (request.method === "OPTIONS") {
      if (!origin || !ALLOWED_ORIGINS.has(origin)) return json({ error: "origin_not_allowed" }, 403);
      return withCors(new Response(null, { status: 204 }), origin);
    }

    let response;
    if (url.pathname === "/api/health" && request.method === "GET") {
      response = json({ ok: true, service: "artisania-api", environment: env.APP_ENV || "unknown" });
    } else if (url.pathname.startsWith("/api/auth/")) {
      if (authUnavailable(env)) {
        response = json({ error: "auth_not_configured", message: "L'authentification n'est pas encore configurée." }, 503);
      } else if (isSignupRoute(url.pathname) && env.AUTH_SIGNUPS_ENABLED !== "true") {
        response = json({ error: "signups_disabled", message: "La création de comptes est désactivée pendant le développement." }, 503);
      } else {
        try {
          const auth = createAuth(env);
          response = await auth.handler(request);
        } catch {
          response = json({ error: "auth_unavailable" }, 503);
        }
      }
    } else if (url.pathname.startsWith("/api/v1/")) {
      if (authUnavailable(env)) {
        response = json({ error: "auth_not_configured" }, 503);
      } else {
        try {
          const auth = createAuth(env);
          const session = await getSession(request, auth);
          if (!session?.user?.id) {
            response = json({ error: "authentication_required" }, 401);
          } else if (url.pathname === "/api/v1/me" && request.method === "GET") {
            const memberships = await listTenants(session.user, env);
            response = json({
              user: {
                id: session.user.id,
                name: session.user.name || null,
                email: session.user.email || null,
                emailVerified: Boolean(session.user.emailVerified)
              },
              memberships
            });
          } else if (url.pathname === "/api/v1/tenants" && request.method === "GET") {
            response = json({ tenants: await listTenants(session.user, env) });
          } else if (url.pathname === "/api/v1/tenants" && request.method === "POST") {
            response = await createTenant(session.user, env, request);
          } else {
            const match = url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)(?:\/(clients|prospects)(?:\/([^/]+))?)?$/);
            if (!match) {
              response = json({ error: "not_found" }, 404);
            } else {
              let tenantId;
              try { tenantId = decodeURIComponent(match[1]); }
              catch { response = json({ error: "not_found" }, 404); }
              if (tenantId) {
                if (!match[2] && request.method === "GET") {
                  response = await getTenantDetails(session.user, tenantId, env);
                } else if (match[2] === "clients" && request.method === "GET") {
                  response = await listClients(session.user, tenantId, env);
                } else if (match[2] === "clients" && request.method === "POST") {
                  response = await createClient(session.user, tenantId, env, request);
                } else if (match[2] === "prospects" && request.method === "GET") {
                  response = await listProspects(session.user, tenantId, env);
                } else if (match[2] === "prospects" && request.method === "POST") {
                  response = await createProspect(session.user, tenantId, env, request);
                } else if (match[2] === "prospects" && request.method === "PATCH") {
                  const prospectId = url.pathname.split("/").at(-1);
                  response = await updateProspect(session.user, tenantId, prospectId, env, request);
                } else {
                  response = json({ error: "not_found" }, 404);
                }
              }
            }
          }
        } catch {
          response = json({ error: "internal_error" }, 500);
        }
      }
    } else {
      response = json({ error: "not_found" }, 404);
    }

    return withCors(response, origin);
  }
};
