import { createAuth } from "./auth.js";
import { handlePublicWidget, listWidgetInstallations, createWidgetInstallation, updateWidgetInstallation } from "./widget.js";
import { handlePlatformRequest } from "./platform.js";
import { handleMigrationRequest } from "./migration.js";
import { handleDocumentContentRequest, handleDocumentListRequest } from "./documents.js";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const ALLOWED_ORIGINS = new Set([
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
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
    `SELECT t.id, t.name, t.timezone, m.role,
            (SELECT s.plan_key FROM subscriptions s WHERE s.tenant_id = t.id ORDER BY s.created_at DESC LIMIT 1) AS plan,
            (SELECT p.label FROM subscriptions s JOIN plans p ON p.plan_key = s.plan_key WHERE s.tenant_id = t.id ORDER BY s.created_at DESC LIMIT 1) AS plan_label,
            (SELECT s.status FROM subscriptions s WHERE s.tenant_id = t.id ORDER BY s.created_at DESC LIMIT 1) AS subscription_status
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



async function handleTenantMembers(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({error:"not_found"},404);
  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT m.user_id, u.name, u.email, m.role, m.status, m.created_at FROM memberships m JOIN \"user\" u ON u.id = m.user_id WHERE m.tenant_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.name COLLATE NOCASE LIMIT 200"
    ).bind(tenantId).all();
    return json({members:rows.results || []});
  }
  if (request.method !== "PATCH") return json({error:"method_not_allowed"},405);
  if (membership.role !== "owner") return json({error:"owner_required"},403);
  const parsed = await readJson(request,4096);
  if (parsed.error) return json({error:parsed.error},parsed.status);
  const input = parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value) ? parsed.value : null;
  const targetId = typeof input?.user_id === "string" ? input.user_id.trim() : "";
  if (!targetId || targetId.length > 128 || targetId === user.id) return json({error:"invalid_member"},400);
  const target = await env.DB.prepare("SELECT user_id,role,status FROM memberships WHERE tenant_id = ? AND user_id = ? LIMIT 1").bind(tenantId,targetId).first();
  if (!target) return json({error:"member_not_found"},404);
  if (target.role === "owner") return json({error:"owner_membership_protected"},409);
  const role = input.role === undefined ? target.role : input.role;
  const status = input.status === undefined ? target.status : input.status;
  if (!["admin","member"].includes(role) || !["active","suspended"].includes(status)) return json({error:"invalid_member_permissions"},400);
  const now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE memberships SET role = ?, status = ?, updated_at = ? WHERE tenant_id = ? AND user_id = ? AND role <> 'owner'").bind(role,status,now,tenantId,targetId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'tenant.member_updated','membership',?,?,?)")
        .bind(crypto.randomUUID(),tenantId,user.id,targetId,JSON.stringify({previous_role:target.role,role,previous_status:target.status,status}),now)
    ]);
  } catch { return json({error:"member_update_failed"},500); }
  return json({member:{user_id:targetId,role,status,updated_at:now}});
}


function invitationToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
async function invitationTokenHash(token) {
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}
async function handleTenantInvitations(user,tenantId,env,request) {
  const membership=await getTenantMembership(user,tenantId,env);
  if (!membership) return json({error:"not_found"},404);
  if (membership.role!=="owner") return json({error:"owner_required"},403);
  if (request.method==="GET") {
    const rows=await env.DB.prepare("SELECT id,email,role,expires_at,created_at,accepted_at,revoked_at FROM tenant_invitations WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100").bind(tenantId).all();
    const now=new Date().toISOString();
    return json({invitations:(rows.results||[]).map(row=>({...row,status:row.accepted_at?"accepted":row.revoked_at?"revoked":row.expires_at<=now?"expired":"pending"}))});
  }
  if (request.method!=="POST") return json({error:"method_not_allowed"},405);
  const parsed=await readJson(request,4096);
  if (parsed.error) return json({error:parsed.error},parsed.status);
  const input=parsed.value&&typeof parsed.value==="object"&&!Array.isArray(parsed.value)?parsed.value:null;
  const email=typeof input?.email==="string"?input.email.trim().toLowerCase():"";
  const role=input?.role==="admin"?"admin":input?.role==="member"?"member":null;
  if (!email||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!role) return json({error:"invalid_invitation"},400);
  const existingUser=await env.DB.prepare('SELECT id FROM "user" WHERE lower(email)=? LIMIT 1').bind(email).first();
  if (existingUser) {
    const existingMembership=await env.DB.prepare("SELECT status FROM memberships WHERE tenant_id=? AND user_id=? LIMIT 1").bind(tenantId,existingUser.id).first();
    if (existingMembership) return json({error:"member_already_exists"},409);
  }
  const now=new Date(),createdAt=now.toISOString(),expiresAt=new Date(now.getTime()+7*24*60*60*1000).toISOString();
  const pending=await env.DB.prepare("SELECT id FROM tenant_invitations WHERE tenant_id=? AND lower(email)=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>? LIMIT 1").bind(tenantId,email,createdAt).first();
  if (pending) return json({error:"invitation_already_pending"},409);
  const token=invitationToken(),tokenHash=await invitationTokenHash(token),id=crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO tenant_invitations (id,tenant_id,email,role,token_hash,created_by_user_id,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(id,tenantId,email,role,tokenHash,user.id,expiresAt,createdAt),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'tenant.invitation_created','invitation',?,?,?)").bind(crypto.randomUUID(),tenantId,user.id,id,JSON.stringify({email,role,expires_at:expiresAt}),createdAt)
    ]);
  } catch { return json({error:"invitation_creation_failed"},500); }
  return json({invitation:{id,email,role,expires_at:expiresAt,created_at:createdAt},token},201);
}
async function revokeTenantInvitation(user,tenantId,invitationId,env) {
  const membership=await getTenantMembership(user,tenantId,env);
  if (!membership) return json({error:"not_found"},404);
  if (membership.role!=="owner") return json({error:"owner_required"},403);
  const existing=await env.DB.prepare("SELECT id,email,accepted_at,revoked_at FROM tenant_invitations WHERE tenant_id=? AND id=? LIMIT 1").bind(tenantId,invitationId).first();
  if (!existing) return json({error:"invitation_not_found"},404);
  if (existing.accepted_at) return json({error:"invitation_already_accepted"},409);
  if (existing.revoked_at) return json({invitation:{id:invitationId,status:"revoked"}});
  const now=new Date().toISOString();
  const results=await env.DB.batch([
    env.DB.prepare("UPDATE tenant_invitations SET revoked_at=? WHERE tenant_id=? AND id=? AND accepted_at IS NULL AND revoked_at IS NULL").bind(now,tenantId,invitationId),
    env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) SELECT ?,?,?, 'tenant.invitation_revoked','invitation',?,?,? WHERE EXISTS (SELECT 1 FROM tenant_invitations WHERE tenant_id=? AND id=? AND revoked_at=?)").bind(crypto.randomUUID(),tenantId,user.id,invitationId,JSON.stringify({email:existing.email}),now,tenantId,invitationId,now)
  ]);
  if ((results[0]?.meta?.changes||0)!==1) return json({error:"invitation_already_used"},409);
  return json({invitation:{id:invitationId,status:"revoked"}});
}
async function acceptTenantInvitation(user,tenantId,env,request) {
  if (!user.emailVerified||typeof user.email!=="string"||!user.email) return json({error:"verified_email_required"},403);
  const parsed=await readJson(request,4096);
  if (parsed.error) return json({error:parsed.error},parsed.status);
  const token=typeof parsed.value?.token==="string"?parsed.value.token:"";
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return json({error:"invalid_invitation_token"},400);
  const tokenHash=await invitationTokenHash(token),now=new Date().toISOString();
  const invite=await env.DB.prepare("SELECT i.id,i.tenant_id,i.email,i.role,i.expires_at FROM tenant_invitations i JOIN tenants t ON t.id=i.tenant_id AND t.status='active' WHERE i.tenant_id=? AND i.token_hash=? AND lower(i.email)=lower(?) AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>? LIMIT 1").bind(tenantId,tokenHash,user.email,now).first();
  if (!invite) return json({error:"invitation_invalid_or_expired"},404);
  const current=await env.DB.prepare("SELECT status FROM memberships WHERE tenant_id=? AND user_id=? LIMIT 1").bind(tenantId,user.id).first();
  if (current) return json({error:"membership_already_exists"},409);
  const acceptedAt=new Date().toISOString();
  try {
    const results=await env.DB.batch([
      env.DB.prepare("UPDATE tenant_invitations SET accepted_at=? WHERE id=? AND tenant_id=? AND token_hash=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>? AND lower(email)=lower(?)").bind(acceptedAt,invite.id,tenantId,tokenHash,acceptedAt,user.email),
      env.DB.prepare("INSERT INTO memberships (tenant_id,user_id,role,status,created_at,updated_at) SELECT tenant_id,?,role,'active',?,? FROM tenant_invitations WHERE id=? AND tenant_id=? AND accepted_at=? AND lower(email)=lower(?)").bind(user.id,acceptedAt,acceptedAt,invite.id,tenantId,acceptedAt,user.email),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) SELECT ?,?,?, 'tenant.invitation_accepted','membership',?,?,? WHERE EXISTS (SELECT 1 FROM tenant_invitations WHERE id=? AND accepted_at=?)").bind(crypto.randomUUID(),tenantId,user.id,user.id,JSON.stringify({invitation_id:invite.id,role:invite.role}),acceptedAt,invite.id,acceptedAt)
    ]);
    if ((results[0]?.meta?.changes||0)!==1||(results[1]?.meta?.changes||0)!==1) return json({error:"invitation_already_used"},409);
  } catch { return json({error:"invitation_acceptance_failed"},409); }
  return json({membership:{tenant_id:tenantId,role:invite.role,status:"active"},tenant:{id:tenantId}});
}

const COMPANY_SETTING_FIELDS = Object.freeze({legal_name:180,legal_form:80,siren:20,rcs:120,capital:80,address:500,phone:80,email:254,vat_number:40,insurer:180,insurance_policy:120,insurance_label:120,mediator:180,payment_terms:500});
async function handleCompanySettings(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({error:"not_found"},404);
  const select = "SELECT legal_name,legal_form,siren,rcs,capital,address,phone,email,vat_number,vat_exempt,insurer,insurance_policy,insurance_label,mediator,quote_validity_days,default_deposit_percent,payment_terms,updated_at FROM company_settings WHERE tenant_id = ? LIMIT 1";
  if (request.method === "GET") return json({settings:(await env.DB.prepare(select).bind(tenantId).first()) || {}});
  if (request.method !== "PATCH") return json({error:"method_not_allowed"},405);
  if (!["owner","admin"].includes(membership.role)) return json({error:"forbidden"},403);
  const parsed = await readJson(request,12288);
  if (parsed.error) return json({error:parsed.error},parsed.status);
  const input = parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value) ? parsed.value : null;
  if (!input) return json({error:"invalid_company_settings"},400);
  const fields=[], values={};
  for (const [field,max] of Object.entries(COMPANY_SETTING_FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(input,field)) continue;
    const value=input[field];
    if (value!==null && typeof value!=="string") return json({error:"invalid_company_settings",field},400);
    const normalized=value===null?null:value.trim();
    if (normalized!==null && normalized.length>max) return json({error:"company_setting_too_long",field},400);
    values[field]=normalized||null; fields.push(field);
  }
  for (const field of ["vat_exempt","quote_validity_days","default_deposit_percent"]) {
    if (!Object.prototype.hasOwnProperty.call(input,field)) continue;
    const value=input[field];
    if (field==="vat_exempt") {
      if (value!==null && typeof value!=="boolean") return json({error:"invalid_company_settings",field},400);
      values[field]=value===null?null:(value?1:0);
    } else {
      if (value!==null && value!=="" && (!Number.isFinite(Number(value)) || Number(value)<0 || (field==="quote_validity_days" && (!Number.isInteger(Number(value)) || Number(value)>3650)) || (field==="default_deposit_percent" && Number(value)>100))) return json({error:"invalid_company_settings",field},400);
      values[field]=value===null||value===""?null:Number(value);
    }
    fields.push(field);
  }
  if (!fields.length) return json({error:"no_company_settings_to_update"},400);
  const now=new Date().toISOString(), columns=["tenant_id"].concat(fields,["created_at","updated_at"]);
  const updates=fields.map(field=>field+" = excluded."+field).concat("updated_at = excluded.updated_at");
  try {
    await env.DB.prepare("INSERT INTO company_settings ("+columns.join(",")+") VALUES ("+columns.map(()=>"?").join(",")+") ON CONFLICT(tenant_id) DO UPDATE SET "+updates.join(","))
      .bind(tenantId,...fields.map(field=>values[field]),now,now).run();
    await env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'company.settings.updated','company_settings',?,?,?)")
      .bind(crypto.randomUUID(),tenantId,user.id,tenantId,JSON.stringify({fields}),now).run();
  } catch { return json({error:"company_settings_save_failed"},500); }
  return json({settings:(await env.DB.prepare(select).bind(tenantId).first()) || {}});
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


async function updateClient(user, tenantId, clientId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const allowed = ["name","address","phone","email","notes"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_client_update" }, 400);
  const existing = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,clientId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const values = {};
  for (const field of fields) {
    const value = input[field];
    const max = field === "notes" ? 5000 : field === "name" ? 160 : 500;
    if (field === "name" && (typeof value !== "string" || !value.trim() || value.trim().length > max)) return json({ error: "invalid_client_name" }, 400);
    if (value !== null && typeof value !== "string") return json({ error: "invalid_client_field", field }, 400);
    if (typeof value === "string" && value.length > max) return json({ error: "invalid_client_field", field }, 400);
    values[field] = typeof value === "string" ? value.trim() || null : null;
  }
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE clients SET ${assignments} WHERE tenant_id = ? AND id = ? AND archived_at IS NULL`).bind(...fields.map(field => values[field]),now,tenantId,clientId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'client.updated','client',?,?,?)").bind(auditId,tenantId,user.id,clientId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "client_update_failed" }, 500); }
  const client = await env.DB.prepare("SELECT id,name,address,phone,email,notes,created_at,updated_at FROM clients WHERE tenant_id = ? AND id = ?").bind(tenantId,clientId).first();
  return json({ client });
}

async function archiveClient(user, tenantId, clientId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const existing = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,clientId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE clients SET archived_at = ?, updated_at = ? WHERE tenant_id = ? AND id = ?").bind(now,now,tenantId,clientId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'client.archived','client',?,'{}',?)").bind(auditId,tenantId,user.id,clientId,now)
    ]);
  } catch { return json({ error: "client_archive_failed" }, 500); }
  return json({ archived: true, client_id: clientId, archived_at: now });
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


async function convertProspectToClient(user, tenantId, prospectId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const prospect = await env.DB.prepare("SELECT id,name,phone,email,need,notes FROM prospects WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,prospectId).first();
  if (!prospect) return json({ error: "not_found" }, 404);
  const clientId = crypto.randomUUID(), clientAuditId = crypto.randomUUID(), prospectAuditId = crypto.randomUUID(), now = new Date().toISOString();
  const clientNotes = [prospect.notes, prospect.need ? `Besoin initial : ${prospect.need}` : null, "Converti depuis le prospect"].filter(Boolean).join("\n\n").slice(0,5000);
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO clients (tenant_id,id,name,phone,email,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)").bind(tenantId,clientId,prospect.name,prospect.phone,prospect.email,clientNotes,now,now),
      env.DB.prepare("UPDATE prospects SET status = 'converti', archived_at = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(now,now,tenantId,prospectId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'client.created_from_prospect','client',?,?,?)").bind(clientAuditId,tenantId,user.id,clientId,JSON.stringify({ prospect_id: prospectId }),now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'prospect.converted','prospect',?,?,?)").bind(prospectAuditId,tenantId,user.id,prospectId,JSON.stringify({ client_id: clientId }),now)
    ]);
  } catch { return json({ error: "prospect_conversion_failed" }, 500); }
  return json({ client: { id:clientId,name:prospect.name,phone:prospect.phone,email:prospect.email,notes:clientNotes,created_at:now,updated_at:now }, converted_prospect_id:prospectId }, 201);
}

async function listJobs(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare(
    `SELECT id, client_id, title, address, status, start_date, end_date, notes, created_at, updated_at
       FROM jobs WHERE tenant_id = ? AND archived_at IS NULL
      ORDER BY updated_at DESC LIMIT 500`
  ).bind(tenantId).all();
  return json({ jobs: result.results || [] });
}

async function createJob(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner", "admin", "member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > 200) return json({ error: "job_title_required" }, 400);
  const fields = ["client_id", "address", "status", "start_date", "end_date", "notes"];
  const values = {};
  for (const field of fields) {
    const value = input[field];
    const max = field === "notes" ? 5000 : 500;
    if (value === undefined || value === null || value === "") values[field] = null;
    else if (typeof value !== "string" || value.length > max) return json({ error: "invalid_job_field", field }, 400);
    else values[field] = value.trim() || null;
  }
  if (values.client_id) {
    const client = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL")
      .bind(tenantId, values.client_id).first();
    if (!client) return json({ error: "client_not_found" }, 404);
  }
  const id = crypto.randomUUID(), auditId = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO jobs (tenant_id,id,client_id,title,address,status,start_date,end_date,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(tenantId,id,values.client_id,title,values.address,values.status,values.start_date,values.end_date,values.notes,now,now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'job.created','job',?,'{}',?)")
        .bind(auditId,tenantId,user.id,id,now)
    ]);
  } catch { return json({ error: "job_creation_failed" }, 500); }
  return json({ job: { id, title, ...values, created_at: now, updated_at: now } }, 201);
}

async function listTasks(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare(
    `SELECT id, client_id, job_id, title, due_date, priority, status, notes, created_at, updated_at
       FROM tasks WHERE tenant_id = ? AND archived_at IS NULL
      ORDER BY CASE WHEN due_date IS NULL THEN 1 ELSE 0 END, due_date LIMIT 500`
  ).bind(tenantId).all();
  return json({ tasks: result.results || [] });
}

async function createTask(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner", "admin", "member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > 200) return json({ error: "task_title_required" }, 400);
  const fields = ["client_id", "job_id", "due_date", "priority", "status", "notes"];
  const values = {};
  for (const field of fields) {
    const value = input[field];
    const max = field === "notes" ? 5000 : 500;
    if (value === undefined || value === null || value === "") values[field] = null;
    else if (typeof value !== "string" || value.length > max) return json({ error: "invalid_task_field", field }, 400);
    else values[field] = value.trim() || null;
  }
  if (values.client_id) {
    const client = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL")
      .bind(tenantId, values.client_id).first();
    if (!client) return json({ error: "client_not_found" }, 404);
  }
  if (values.job_id) {
    const job = await env.DB.prepare("SELECT id, client_id FROM jobs WHERE tenant_id = ? AND id = ? AND archived_at IS NULL")
      .bind(tenantId, values.job_id).first();
    if (!job) return json({ error: "job_not_found" }, 404);
    if (values.client_id && job.client_id && values.client_id !== job.client_id) {
      return json({ error: "task_client_job_mismatch" }, 400);
    }
    if (!values.client_id && job.client_id) values.client_id = job.client_id;
  }
  const id = crypto.randomUUID(), auditId = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO tasks (tenant_id,id,client_id,job_id,title,due_date,priority,status,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(tenantId,id,values.client_id,values.job_id,title,values.due_date,values.priority,values.status,values.notes,now,now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'task.created','task',?,'{}',?)")
        .bind(auditId,tenantId,user.id,id,now)
    ]);
  } catch { return json({ error: "task_creation_failed" }, 500); }
  return json({ task: { id, title, ...values, created_at: now, updated_at: now } }, 201);
}

async function updateJob(user, tenantId, entityId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner", "admin", "member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const allowed = ["client_id", "title", "address", "status", "start_date", "end_date", "notes"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_job_update" }, 400);
  const values = {};
  for (const field of fields) {
    const value = input[field];
    const max = field === "notes" ? 5000 : field === "title" ? 200 : 500;
    if (value !== null && typeof value !== "string") return json({ error: "invalid_job_field", field }, 400);
    if (typeof value === "string" && (value.length > max || (field === "title" && !value.trim()))) return json({ error: "invalid_job_field", field }, 400);
    values[field] = typeof value === "string" ? value.trim() || null : null;
  }
  if (values.client_id) {
    const client = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId, values.client_id).first();
    if (!client) return json({ error: "client_not_found" }, 404);
  }
  const existing = await env.DB.prepare("SELECT id,client_id FROM jobs WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId, entityId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  if (fields.includes("client_id") && values.client_id !== existing.client_id) {
    const linkedTasks = await env.DB.prepare("SELECT COUNT(*) AS total FROM tasks WHERE tenant_id = ? AND job_id = ? AND archived_at IS NULL").bind(tenantId, entityId).first();
    if ((linkedTasks?.total || 0) > 0) return json({ error: "job_client_change_blocked", message: "Le client du chantier ne peut pas être modifié tant que des tâches lui sont rattachées." }, 409);
  }
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE jobs SET ${assignments} WHERE tenant_id = ? AND id = ?`).bind(...fields.map(field => values[field]), now, tenantId, entityId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'job.updated','job',?,?,?)").bind(auditId,tenantId,user.id,entityId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "job_update_failed" }, 500); }
  const updated = await env.DB.prepare("SELECT id,client_id,title,address,status,start_date,end_date,notes,created_at,updated_at FROM jobs WHERE tenant_id = ? AND id = ?").bind(tenantId,entityId).first();
  return json({ job: updated });
}

async function updateTask(user, tenantId, entityId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner", "admin", "member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const allowed = ["client_id", "job_id", "title", "due_date", "priority", "status", "notes"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_task_update" }, 400);
  const values = {};
  for (const field of fields) {
    const value = input[field];
    const max = field === "notes" ? 5000 : field === "title" ? 200 : 500;
    if (value !== null && typeof value !== "string") return json({ error: "invalid_task_field", field }, 400);
    if (typeof value === "string" && (value.length > max || (field === "title" && !value.trim()))) return json({ error: "invalid_task_field", field }, 400);
    values[field] = typeof value === "string" ? value.trim() || null : null;
  }
  const existing = await env.DB.prepare("SELECT id,client_id,job_id FROM tasks WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,entityId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const nextJobId = fields.includes("job_id") ? values.job_id : existing.job_id;
  const nextClientId = fields.includes("client_id") ? values.client_id : existing.client_id;
  if (nextClientId) {
    const client = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,nextClientId).first();
    if (!client) return json({ error: "client_not_found" }, 404);
  }
  if (nextJobId) {
    const job = await env.DB.prepare("SELECT id,client_id FROM jobs WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,nextJobId).first();
    if (!job) return json({ error: "job_not_found" }, 404);
    if (nextClientId && job.client_id && nextClientId !== job.client_id) return json({ error: "task_client_job_mismatch" }, 400);
    if (!nextClientId && job.client_id && !fields.includes("client_id")) values.client_id = job.client_id;
  }
  if (!fields.includes("client_id") && values.client_id !== undefined) fields.push("client_id");
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE tasks SET ${assignments} WHERE tenant_id = ? AND id = ?`).bind(...fields.map(field => values[field]),now,tenantId,entityId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'task.updated','task',?,?,?)").bind(auditId,tenantId,user.id,entityId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "task_update_failed" }, 500); }
  const updated = await env.DB.prepare("SELECT id,client_id,job_id,title,due_date,priority,status,notes,created_at,updated_at FROM tasks WHERE tenant_id = ? AND id = ?").bind(tenantId,entityId).first();
  return json({ task: updated });
}


async function listSuppliers(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare("SELECT id,name,category,contact,phone,email,website,terms,notes,created_at,updated_at FROM suppliers WHERE tenant_id = ? ORDER BY name COLLATE NOCASE LIMIT 500").bind(tenantId).all();
  return json({ suppliers: result.results || [] });
}
async function createSupplier(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 200) return json({ error: "supplier_name_required" }, 400);
  const fields = ["category","contact","phone","email","website","terms","notes"], values = {};
  for (const field of fields) {
    const value = input[field], max = field === "notes" || field === "terms" ? 5000 : 500;
    if (value === undefined || value === null || value === "") values[field] = null;
    else if (typeof value !== "string" || value.length > max) return json({ error: "invalid_supplier_field", field }, 400);
    else values[field] = value.trim() || null;
  }
  const id = crypto.randomUUID(), auditId = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO suppliers (tenant_id,id,name,category,contact,phone,email,website,terms,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(tenantId,id,name,values.category,values.contact,values.phone,values.email,values.website,values.terms,values.notes,now,now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'supplier.created','supplier',?,'{}',?)").bind(auditId,tenantId,user.id,id,now)
    ]);
  } catch { return json({ error: "supplier_creation_failed" }, 500); }
  return json({ supplier: { id,name,...values,created_at:now,updated_at:now } }, 201);
}
async function listInvoices(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare("SELECT id,client_id,invoice_number,invoice_date,due_date,amount_cents,status,notes,created_at,updated_at FROM invoices WHERE tenant_id = ? AND archived_at IS NULL ORDER BY invoice_date DESC LIMIT 500").bind(tenantId).all();
  return json({ invoices: result.results || [] });
}
async function createInvoice(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, invoiceNumber = typeof input.invoice_number === "string" ? input.invoice_number.trim() : "";
  if (!invoiceNumber || invoiceNumber.length > 100) return json({ error: "invoice_number_required" }, 400);
  if (!Number.isSafeInteger(input.amount_cents) || input.amount_cents < 0) return json({ error: "invalid_invoice_amount" }, 400);
  const fields = ["client_id","invoice_date","due_date","status","notes"], values = {};
  for (const field of fields) {
    const value = input[field];
    if (value === undefined || value === null || value === "") values[field] = null;
    else if (typeof value !== "string" || value.length > (field === "notes" ? 5000 : 500)) return json({ error: "invalid_invoice_field", field }, 400);
    else values[field] = value.trim() || null;
  }
  if (values.client_id) {
    const client = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.client_id).first();
    if (!client) return json({ error: "client_not_found" }, 404);
  }
  const id = crypto.randomUUID(), auditId = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO invoices (tenant_id,id,client_id,invoice_number,invoice_date,due_date,amount_cents,status,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(tenantId,id,values.client_id,invoiceNumber,values.invoice_date,values.due_date,input.amount_cents,values.status,values.notes,now,now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'invoice.created','invoice',?,'{}',?)").bind(auditId,tenantId,user.id,id,now)
    ]);
  } catch { return json({ error: "invoice_creation_failed" }, 500); }
  return json({ invoice: { id,client_id:values.client_id,invoice_number:invoiceNumber,invoice_date:values.invoice_date,due_date:values.due_date,amount_cents:input.amount_cents,status:values.status,notes:values.notes,created_at:now,updated_at:now } }, 201);
}
async function listExpenses(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare("SELECT id,supplier_id,title,expense_date,category,amount_cents,status,notes,created_at,updated_at FROM expenses WHERE tenant_id = ? ORDER BY expense_date DESC LIMIT 500").bind(tenantId).all();
  return json({ expenses: result.results || [] });
}
async function createExpense(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > 200) return json({ error: "expense_title_required" }, 400);
  if (!Number.isSafeInteger(input.amount_cents) || input.amount_cents < 0) return json({ error: "invalid_expense_amount" }, 400);
  const fields = ["supplier_id","expense_date","category","status","notes"], values = {};
  for (const field of fields) {
    const value = input[field];
    if (value === undefined || value === null || value === "") values[field] = null;
    else if (typeof value !== "string" || value.length > (field === "notes" ? 5000 : 500)) return json({ error: "invalid_expense_field", field }, 400);
    else values[field] = value.trim() || null;
  }
  if (values.supplier_id) {
    const supplier = await env.DB.prepare("SELECT id FROM suppliers WHERE tenant_id = ? AND id = ?").bind(tenantId,values.supplier_id).first();
    if (!supplier) return json({ error: "supplier_not_found" }, 404);
  }
  const id = crypto.randomUUID(), auditId = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO expenses (tenant_id,id,supplier_id,title,expense_date,category,amount_cents,status,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(tenantId,id,values.supplier_id,title,values.expense_date,values.category,input.amount_cents,values.status,values.notes,now,now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'expense.created','expense',?,'{}',?)").bind(auditId,tenantId,user.id,id,now)
    ]);
  } catch { return json({ error: "expense_creation_failed" }, 500); }
  return json({ expense: { id,supplier_id:values.supplier_id,title,expense_date:values.expense_date,category:values.category,amount_cents:input.amount_cents,status:values.status,notes:values.notes,created_at:now,updated_at:now } }, 201);
}



async function updateSupplier(user, tenantId, supplierId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, allowed = ["name","category","contact","phone","email","website","terms","notes"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_supplier_update" }, 400);
  const existing = await env.DB.prepare("SELECT id FROM suppliers WHERE tenant_id = ? AND id = ?").bind(tenantId,supplierId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const values = {};
  for (const field of fields) {
    const value = input[field], max = field === "notes" ? 5000 : 500;
    if (field === "name" && (typeof value !== "string" || !value.trim() || value.trim().length > max)) return json({ error: "invalid_supplier_name" }, 400);
    if (value !== null && typeof value !== "string") return json({ error: "invalid_supplier_field", field }, 400);
    if (typeof value === "string" && value.length > max) return json({ error: "invalid_supplier_field", field }, 400);
    values[field] = typeof value === "string" ? value.trim() || null : null;
  }
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE suppliers SET ${assignments} WHERE tenant_id = ? AND id = ?`).bind(...fields.map(field => values[field]),now,tenantId,supplierId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'supplier.updated','supplier',?,?,?)").bind(auditId,tenantId,user.id,supplierId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "supplier_update_failed" }, 500); }
  const supplier = await env.DB.prepare("SELECT id,name,category,contact,phone,email,website,terms,notes,created_at,updated_at FROM suppliers WHERE tenant_id = ? AND id = ?").bind(tenantId,supplierId).first();
  return json({ supplier });
}

async function updateInvoice(user, tenantId, invoiceId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, allowed = ["client_id","invoice_number","invoice_date","due_date","amount_cents","status","notes"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_invoice_update" }, 400);
  const existing = await env.DB.prepare("SELECT id FROM invoices WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,invoiceId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const values = {};
  for (const field of fields) {
    const value = input[field], max = field === "notes" ? 5000 : 500;
    if (field === "amount_cents") {
      if (!Number.isSafeInteger(value) || value < 0) return json({ error: "invalid_invoice_amount" }, 400);
      values[field] = value;
    } else {
      if (field === "invoice_number" && (typeof value !== "string" || !value.trim() || value.trim().length > 100)) return json({ error: "invalid_invoice_number" }, 400);
      if (value !== null && typeof value !== "string") return json({ error: "invalid_invoice_field", field }, 400);
      if (typeof value === "string" && value.length > max) return json({ error: "invalid_invoice_field", field }, 400);
      values[field] = typeof value === "string" ? value.trim() || null : null;
    }
  }
  if (fields.includes("client_id") && values.client_id) {
    const client = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.client_id).first();
    if (!client) return json({ error: "client_not_found" }, 404);
  }
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE invoices SET ${assignments} WHERE tenant_id = ? AND id = ? AND archived_at IS NULL`).bind(...fields.map(field => values[field]),now,tenantId,invoiceId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'invoice.updated','invoice',?,?,?)").bind(auditId,tenantId,user.id,invoiceId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "invoice_update_failed" }, 500); }
  const invoice = await env.DB.prepare("SELECT id,client_id,invoice_number,invoice_date,due_date,amount_cents,status,notes,created_at,updated_at FROM invoices WHERE tenant_id = ? AND id = ?").bind(tenantId,invoiceId).first();
  return json({ invoice });
}

async function updateExpense(user, tenantId, expenseId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, allowed = ["supplier_id","title","expense_date","category","amount_cents","status","notes"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_expense_update" }, 400);
  const existing = await env.DB.prepare("SELECT id FROM expenses WHERE tenant_id = ? AND id = ?").bind(tenantId,expenseId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const values = {};
  for (const field of fields) {
    const value = input[field], max = field === "notes" ? 5000 : field === "title" ? 200 : 500;
    if (field === "amount_cents") {
      if (!Number.isSafeInteger(value) || value < 0) return json({ error: "invalid_expense_amount" }, 400);
      values[field] = value;
    } else {
      if (field === "title" && (typeof value !== "string" || !value.trim() || value.trim().length > max)) return json({ error: "invalid_expense_title" }, 400);
      if (value !== null && typeof value !== "string") return json({ error: "invalid_expense_field", field }, 400);
      if (typeof value === "string" && value.length > max) return json({ error: "invalid_expense_field", field }, 400);
      values[field] = typeof value === "string" ? value.trim() || null : null;
    }
  }
  if (fields.includes("supplier_id") && values.supplier_id) {
    const supplier = await env.DB.prepare("SELECT id FROM suppliers WHERE tenant_id = ? AND id = ?").bind(tenantId,values.supplier_id).first();
    if (!supplier) return json({ error: "supplier_not_found" }, 404);
  }
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE expenses SET ${assignments} WHERE tenant_id = ? AND id = ?`).bind(...fields.map(field => values[field]),now,tenantId,expenseId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'expense.updated','expense',?,?,?)").bind(auditId,tenantId,user.id,expenseId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "expense_update_failed" }, 500); }
  const expense = await env.DB.prepare("SELECT id,supplier_id,title,expense_date,category,amount_cents,status,notes,created_at,updated_at FROM expenses WHERE tenant_id = ? AND id = ?").bind(tenantId,expenseId).first();
  return json({ expense });
}

async function listInboundRequests(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare("SELECT id,widget_id,client_id,prospect_id,source,name,phone,email,city,address,subject,availability,message,priority,status,internal_note,acknowledgement_draft,consent_at,spam_state,created_at,updated_at FROM inbound_requests WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 500").bind(tenantId).all();
  return json({ requests: result.results || [] });
}
async function createInboundRequest(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (!name || name.length > 160 || !message || message.length > 10000) return json({ error: "invalid_inbound_request" }, 400);
  const fields = ["client_id","prospect_id","source","phone","email","city","address","subject","availability","priority","status","internal_note","acknowledgement_draft"];
  const values = {};
  for (const field of fields) {
    const value = input[field], max = ["internal_note","acknowledgement_draft"].includes(field) ? 5000 : 1000;
    if (value === undefined || value === null || value === "") values[field] = null;
    else if (typeof value !== "string" || value.length > max) return json({ error: "invalid_inbound_field", field }, 400);
    else values[field] = value.trim() || null;
  }
  if (values.client_id && values.prospect_id) return json({ error: "request_link_must_be_single" }, 400);
  if (values.client_id) {
    const linked = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.client_id).first();
    if (!linked) return json({ error: "client_not_found" }, 404);
  }
  if (values.prospect_id) {
    const linked = await env.DB.prepare("SELECT id FROM prospects WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.prospect_id).first();
    if (!linked) return json({ error: "prospect_not_found" }, 404);
  }
  const id = crypto.randomUUID(), auditId = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO inbound_requests (tenant_id,id,client_id,prospect_id,source,name,phone,email,city,address,subject,availability,message,priority,status,internal_note,acknowledgement_draft,spam_state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'unchecked',?,?)")
        .bind(tenantId,id,values.client_id,values.prospect_id,values.source || "manual",name,values.phone,values.email,values.city,values.address,values.subject,values.availability,message,values.priority,values.status || "new",values.internal_note,values.acknowledgement_draft,now,now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'inbound_request.created','inbound_request',?,'{}',?)")
        .bind(auditId,tenantId,user.id,id,now)
    ]);
  } catch { return json({ error: "inbound_request_creation_failed" }, 500); }
  return json({ request: { id,...values,source:values.source || "manual",name,message,status:values.status || "new",spam_state:"unchecked",created_at:now,updated_at:now } }, 201);
}

async function updateInboundRequest(user, tenantId, requestId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const allowed = ["client_id","prospect_id","priority","status","internal_note","acknowledgement_draft"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_inbound_request_update" }, 400);
  const existing = await env.DB.prepare("SELECT id,client_id,prospect_id FROM inbound_requests WHERE tenant_id = ? AND id = ? LIMIT 1").bind(tenantId,requestId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const values = {};
  for (const field of fields) {
    const value = input[field], max = ["internal_note","acknowledgement_draft"].includes(field) ? 5000 : 500;
    if (value !== null && typeof value !== "string") return json({ error: "invalid_inbound_field", field }, 400);
    if (typeof value === "string" && value.length > max) return json({ error: "invalid_inbound_field", field }, 400);
    values[field] = typeof value === "string" ? value.trim() || null : null;
  }
  const nextClient = fields.includes("client_id") ? values.client_id : existing.client_id;
  const nextProspect = fields.includes("prospect_id") ? values.prospect_id : existing.prospect_id;
  if (nextClient && nextProspect) return json({ error: "request_link_must_be_single" }, 400);
  if (nextClient) {
    const linked = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,nextClient).first();
    if (!linked) return json({ error: "client_not_found" }, 404);
  }
  if (nextProspect) {
    const linked = await env.DB.prepare("SELECT id FROM prospects WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,nextProspect).first();
    if (!linked) return json({ error: "prospect_not_found" }, 404);
  }
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE inbound_requests SET ${assignments} WHERE tenant_id = ? AND id = ?`).bind(...fields.map(field => values[field]),now,tenantId,requestId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'inbound_request.updated','inbound_request',?,?,?)").bind(auditId,tenantId,user.id,requestId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "inbound_request_update_failed" }, 500); }
  const updated = await env.DB.prepare("SELECT id,client_id,prospect_id,source,name,phone,email,city,address,subject,availability,message,priority,status,internal_note,acknowledgement_draft,consent_at,spam_state,created_at,updated_at FROM inbound_requests WHERE tenant_id = ? AND id = ?").bind(tenantId,requestId).first();
  return json({ request: updated });
}

async function listCommunications(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare("SELECT id,client_id,prospect_id,contact_name_snapshot,communication_type,communication_date,subject,body,follow_up_date,follow_up_done,task_id,created_at,updated_at FROM communications WHERE tenant_id = ? ORDER BY communication_date DESC LIMIT 500").bind(tenantId).all();
  return json({ communications: result.results || [] });
}
async function createCommunication(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {};
  const fields = ["client_id","prospect_id","contact_name_snapshot","communication_type","communication_date","subject","body","follow_up_date","task_id"];
  const values = {};
  for (const field of fields) {
    const value = input[field], max = field === "body" ? 10000 : 1000;
    if (value === undefined || value === null || value === "") values[field] = null;
    else if (typeof value !== "string" || value.length > max) return json({ error: "invalid_communication_field", field }, 400);
    else values[field] = value.trim() || null;
  }
  if (values.client_id && values.prospect_id) return json({ error: "communication_link_must_be_single" }, 400);
  if (!values.communication_type) return json({ error: "communication_type_required" }, 400);
  if (values.client_id) {
    const linked = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.client_id).first();
    if (!linked) return json({ error: "client_not_found" }, 404);
  }
  if (values.prospect_id) {
    const linked = await env.DB.prepare("SELECT id FROM prospects WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.prospect_id).first();
    if (!linked) return json({ error: "prospect_not_found" }, 404);
  }
  if (values.task_id) {
    const linked = await env.DB.prepare("SELECT id FROM tasks WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.task_id).first();
    if (!linked) return json({ error: "task_not_found" }, 404);
  }
  if (input.follow_up_done !== undefined && typeof input.follow_up_done !== "boolean") return json({ error: "invalid_follow_up_done" }, 400);
  const done = input.follow_up_done ? 1 : 0, id = crypto.randomUUID(), auditId = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO communications (tenant_id,id,client_id,prospect_id,contact_name_snapshot,communication_type,communication_date,subject,body,follow_up_date,follow_up_done,task_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(tenantId,id,values.client_id,values.prospect_id,values.contact_name_snapshot,values.communication_type,values.communication_date,values.subject,values.body,values.follow_up_date,done,values.task_id,now,now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'communication.created','communication',?,'{}',?)")
        .bind(auditId,tenantId,user.id,id,now)
    ]);
  } catch { return json({ error: "communication_creation_failed" }, 500); }
  return json({ communication: { id,...values,follow_up_done:done,created_at:now,updated_at:now } }, 201);
}

async function updateCommunication(user, tenantId, communicationId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, allowed = ["client_id","prospect_id","contact_name_snapshot","communication_type","communication_date","subject","body","follow_up_date","follow_up_done","task_id"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_communication_update" }, 400);
  const existing = await env.DB.prepare("SELECT id,client_id,prospect_id FROM communications WHERE tenant_id = ? AND id = ?").bind(tenantId,communicationId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const values = {};
  for (const field of fields) {
    const value = input[field];
    if (field === "follow_up_done") {
      if (typeof value !== "boolean") return json({ error: "invalid_follow_up_done" }, 400);
      values[field] = value ? 1 : 0;
      continue;
    }
    const max = field === "body" ? 10000 : 1000;
    if (value !== null && typeof value !== "string") return json({ error: "invalid_communication_field", field }, 400);
    if (typeof value === "string" && value.length > max) return json({ error: "invalid_communication_field", field }, 400);
    values[field] = typeof value === "string" ? value.trim() || null : null;
  }
  const nextClient = fields.includes("client_id") ? values.client_id : existing.client_id;
  const nextProspect = fields.includes("prospect_id") ? values.prospect_id : existing.prospect_id;
  if (nextClient && nextProspect) return json({ error: "communication_link_must_be_single" }, 400);
  if (nextClient) {
    const client = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,nextClient).first();
    if (!client) return json({ error: "client_not_found" }, 404);
  }
  if (nextProspect) {
    const prospect = await env.DB.prepare("SELECT id FROM prospects WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,nextProspect).first();
    if (!prospect) return json({ error: "prospect_not_found" }, 404);
  }
  if (fields.includes("task_id") && values.task_id) {
    const task = await env.DB.prepare("SELECT id FROM tasks WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.task_id).first();
    if (!task) return json({ error: "task_not_found" }, 404);
  }
  if (fields.includes("communication_type") && !values.communication_type) return json({ error: "communication_type_required" }, 400);
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE communications SET ${assignments} WHERE tenant_id = ? AND id = ?`).bind(...fields.map(field => values[field]),now,tenantId,communicationId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'communication.updated','communication',?,?,?)").bind(auditId,tenantId,user.id,communicationId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "communication_update_failed" }, 500); }
  const communication = await env.DB.prepare("SELECT id,client_id,prospect_id,contact_name_snapshot,communication_type,communication_date,subject,body,follow_up_date,follow_up_done,task_id,created_at,updated_at FROM communications WHERE tenant_id = ? AND id = ?").bind(tenantId,communicationId).first();
  return json({ communication });
}

async function updateCalendarEvent(user, tenantId, eventId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, allowed = ["client_id","job_id","title","event_date","event_time","place","status","notes"];
  const fields = Object.keys(input);
  if (!fields.length || fields.some(field => !allowed.includes(field))) return json({ error: "invalid_event_update" }, 400);
  const existing = await env.DB.prepare("SELECT id,client_id,job_id FROM calendar_events WHERE tenant_id = ? AND id = ?").bind(tenantId,eventId).first();
  if (!existing) return json({ error: "not_found" }, 404);
  const values = {};
  for (const field of fields) {
    const value = input[field], max = field === "notes" ? 5000 : field === "title" ? 200 : 500;
    if (field === "title" && (typeof value !== "string" || !value.trim() || value.trim().length > max)) return json({ error: "event_title_required" }, 400);
    if (value !== null && typeof value !== "string") return json({ error: "invalid_event_field", field }, 400);
    if (typeof value === "string" && value.length > max) return json({ error: "invalid_event_field", field }, 400);
    values[field] = typeof value === "string" ? value.trim() || null : null;
  }
  const nextClient = fields.includes("client_id") ? values.client_id : existing.client_id;
  const nextJob = fields.includes("job_id") ? values.job_id : existing.job_id;
  if (nextClient) {
    const client = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,nextClient).first();
    if (!client) return json({ error: "client_not_found" }, 404);
  }
  if (nextJob) {
    const job = await env.DB.prepare("SELECT id,client_id FROM jobs WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,nextJob).first();
    if (!job) return json({ error: "job_not_found" }, 404);
    if (nextClient && job.client_id && nextClient !== job.client_id) return json({ error: "event_client_job_mismatch" }, 400);
    if (!nextClient && job.client_id) {
      values.client_id = job.client_id;
      if (!fields.includes("client_id")) fields.push("client_id");
    }
  }
  const now = new Date().toISOString(), auditId = crypto.randomUUID();
  const assignments = [...fields.map(field => `${field} = ?`), "updated_at = ?"].join(", ");
  try {
    await env.DB.batch([
      env.DB.prepare(`UPDATE calendar_events SET ${assignments} WHERE tenant_id = ? AND id = ?`).bind(...fields.map(field => values[field]),now,tenantId,eventId),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'calendar_event.updated','calendar_event',?,?,?)").bind(auditId,tenantId,user.id,eventId,JSON.stringify({ fields }),now)
    ]);
  } catch { return json({ error: "event_update_failed" }, 500); }
  const event = await env.DB.prepare("SELECT id,client_id,job_id,title,event_date,event_time,place,status,notes,created_at,updated_at FROM calendar_events WHERE tenant_id = ? AND id = ?").bind(tenantId,eventId).first();
  return json({ event });
}

async function listCalendarEvents(user, tenantId, env) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  const result = await env.DB.prepare("SELECT id,client_id,job_id,title,event_date,event_time,place,status,notes,created_at,updated_at FROM calendar_events WHERE tenant_id = ? ORDER BY event_date,event_time LIMIT 500").bind(tenantId).all();
  return json({ events: result.results || [] });
}
async function createCalendarEvent(user, tenantId, env, request) {
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!["owner","admin","member"].includes(membership.role)) return json({ error: "forbidden" }, 403);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const input = parsed.value || {}, title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > 200) return json({ error: "event_title_required" }, 400);
  const fields = ["client_id","job_id","event_date","event_time","place","status","notes"], values = {};
  for (const field of fields) {
    const value = input[field], max = field === "notes" ? 5000 : 500;
    if (value === undefined || value === null || value === "") values[field] = null;
    else if (typeof value !== "string" || value.length > max) return json({ error: "invalid_event_field", field }, 400);
    else values[field] = value.trim() || null;
  }
  if (values.client_id) {
    const linked = await env.DB.prepare("SELECT id FROM clients WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.client_id).first();
    if (!linked) return json({ error: "client_not_found" }, 404);
  }
  if (values.job_id) {
    const linked = await env.DB.prepare("SELECT id,client_id FROM jobs WHERE tenant_id = ? AND id = ? AND archived_at IS NULL").bind(tenantId,values.job_id).first();
    if (!linked) return json({ error: "job_not_found" }, 404);
    if (values.client_id && linked.client_id && values.client_id !== linked.client_id) return json({ error: "event_client_job_mismatch" }, 400);
    if (!values.client_id && linked.client_id) values.client_id = linked.client_id;
  }
  const id = crypto.randomUUID(), auditId = crypto.randomUUID(), now = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO calendar_events (tenant_id,id,client_id,job_id,title,event_date,event_time,place,status,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(tenantId,id,values.client_id,values.job_id,title,values.event_date,values.event_time,values.place,values.status,values.notes,now,now),
      env.DB.prepare("INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) VALUES (?,?,?,'calendar_event.created','calendar_event',?,'{}',?)")
        .bind(auditId,tenantId,user.id,id,now)
    ]);
  } catch { return json({ error: "event_creation_failed" }, 500); }
  return json({ event: { id,title,...values,created_at:now,updated_at:now } }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const publicWidgetMatch = url.pathname.match(/^\/api\/public\/widget\/([a-f0-9]{64})\/requests$/i);
    if (publicWidgetMatch) {
      if (request.method !== "OPTIONS" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      try {
        return await handlePublicWidget(request, publicWidgetMatch[1], env);
      } catch {
        return json({ error: "widget_unavailable" }, 503);
      }
    }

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
          } else if (url.pathname.startsWith("/api/v1/platform/")) {
            response = await handlePlatformRequest(request, url, session.user, env);
          } else if (url.pathname === "/api/v1/tenants" && request.method === "GET") {
            response = json({ tenants: await listTenants(session.user, env) });
          } else if (url.pathname === "/api/v1/tenants" && request.method === "POST") {
            response = await createTenant(session.user, env, request);

          } else if (url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations\/accept$/) && request.method === "POST") {
            const invitationAcceptMatch=url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations\/accept$/);
            try { response=await acceptTenantInvitation(session.user,decodeURIComponent(invitationAcceptMatch[1]),env,request); }
            catch { response=json({error:"invitation_acceptance_unavailable"},503); }
          } else if (url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations$/)) {
            const invitationMatch=url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations$/);
            try { response=await handleTenantInvitations(session.user,decodeURIComponent(invitationMatch[1]),env,request); }
            catch { response=json({error:"invitations_unavailable"},503); }
          } else if (url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations\/([^/]+)$/) && request.method === "DELETE") {
            const revokeMatch=url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/invitations\/([^/]+)$/);
            try { response=await revokeTenantInvitation(session.user,decodeURIComponent(revokeMatch[1]),decodeURIComponent(revokeMatch[2]),env); }
            catch { response=json({error:"invitation_revocation_unavailable"},503); }
          } else if (url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/members$/)) {
            const memberMatch = url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/members$/);
            try { response = await handleTenantMembers(session.user, decodeURIComponent(memberMatch[1]), env, request); }
            catch { response = json({error:"members_unavailable"},503); }
          } else if (url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/company-settings$/)) {
            const m = url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/company-settings$/);
            try { response = await handleCompanySettings(session.user, decodeURIComponent(m[1]), env, request); }
            catch { response = json({error:"company_settings_unavailable"},503); }
          } else if (url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/documents$/)) {
            const documentListMatch = url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/documents$/);
            try {
              response = await handleDocumentListRequest(request, decodeURIComponent(documentListMatch[1]), session.user, env, getTenantMembership);
            } catch {
              response = json({ error: "documents_unavailable" }, 503);
            }
          } else if (url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/documents\/([^/]+)\/content$/)) {
            const documentContentMatch = url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/documents\/([^/]+)\/content$/);
            try {
              response = await handleDocumentContentRequest(
                request,
                decodeURIComponent(documentContentMatch[1]),
                decodeURIComponent(documentContentMatch[2]),
                session.user,
                env,
                getTenantMembership
              );
            } catch {
              response = json({ error: "document_unavailable" }, 503);
            }
          } else {
            const migrationMatch = url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)\/import-jobs(?:\/([^/]+))?(?:\/(confirm|cancel|batches|document-blobs))?$/);
            if (migrationMatch) {
              let tenantId = null;
              let jobId = null;
              try {
                tenantId = decodeURIComponent(migrationMatch[1]);
                jobId = migrationMatch[2] ? decodeURIComponent(migrationMatch[2]) : null;
              } catch {
                response = json({ error: "not_found" }, 404);
              }
              if (tenantId) {
                response = await handleMigrationRequest(
                  request, tenantId, jobId, migrationMatch[3] || null,
                  session.user, env, getTenantMembership
                );
              }
            } else {
            const match = url.pathname.match(/^\/api\/v1\/tenants\/([^/]+)(?:\/(clients|prospects|jobs|tasks|suppliers|invoices|expenses|inbound-requests|communications|calendar-events|widget-installations)(?:\/([^/]+(?:\/convert)?))?)?$/);
            if (!match) {
              response = json({ error: "not_found" }, 404);
            } else {
              let tenantId;
              try { tenantId = decodeURIComponent(match[1]); }
              catch { response = json({ error: "not_found" }, 404); }
              if (tenantId) {
                if (!match[2] && request.method === "GET") {
                  response = await getTenantDetails(session.user, tenantId, env);
                } else if (match[2] === "widget-installations" && request.method === "GET") {
                  response = await listWidgetInstallations(session.user, tenantId, env);
                } else if (match[2] === "widget-installations" && request.method === "POST") {
                  response = await createWidgetInstallation(session.user, tenantId, env, request);
                } else if (match[2] === "widget-installations" && match[3] && request.method === "PATCH") {
                  response = await updateWidgetInstallation(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "clients" && request.method === "GET") {
                  response = await listClients(session.user, tenantId, env);
                } else if (match[2] === "clients" && request.method === "POST") {
                  response = await createClient(session.user, tenantId, env, request);
                } else if (match[2] === "clients" && match[3] && request.method === "PATCH") {
                  response = await updateClient(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "clients" && match[3] && request.method === "DELETE") {
                  response = await archiveClient(session.user, tenantId, decodeURIComponent(match[3]), env);
                } else if (match[2] === "prospects" && request.method === "GET") {
                  response = await listProspects(session.user, tenantId, env);
                } else if (match[2] === "prospects" && !match[3] && request.method === "POST") {
                  response = await createProspect(session.user, tenantId, env, request);
                } else if (match[2] === "prospects" && match[3]?.endsWith("/convert") && request.method === "POST") {
                  response = await convertProspectToClient(session.user, tenantId, decodeURIComponent(match[3].slice(0, -8)), env);
                } else if (match[2] === "prospects" && match[3] && request.method === "PATCH") {
                  response = await updateProspect(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "jobs" && request.method === "GET") {
                  response = await listJobs(session.user, tenantId, env);
                } else if (match[2] === "jobs" && request.method === "POST") {
                  response = await createJob(session.user, tenantId, env, request);
                } else if (match[2] === "jobs" && match[3] && request.method === "PATCH") {
                  response = await updateJob(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "tasks" && request.method === "GET") {
                  response = await listTasks(session.user, tenantId, env);
                } else if (match[2] === "tasks" && request.method === "POST") {
                  response = await createTask(session.user, tenantId, env, request);
                } else if (match[2] === "tasks" && match[3] && request.method === "PATCH") {
                  response = await updateTask(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "suppliers" && request.method === "GET") {
                  response = await listSuppliers(session.user, tenantId, env);
                } else if (match[2] === "suppliers" && request.method === "POST") {
                  response = await createSupplier(session.user, tenantId, env, request);
                } else if (match[2] === "suppliers" && match[3] && request.method === "PATCH") {
                  response = await updateSupplier(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "invoices" && request.method === "GET") {
                  response = await listInvoices(session.user, tenantId, env);
                } else if (match[2] === "invoices" && request.method === "POST") {
                  response = await createInvoice(session.user, tenantId, env, request);
                } else if (match[2] === "invoices" && match[3] && request.method === "PATCH") {
                  response = await updateInvoice(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "expenses" && request.method === "GET") {
                  response = await listExpenses(session.user, tenantId, env);
                } else if (match[2] === "expenses" && request.method === "POST") {
                  response = await createExpense(session.user, tenantId, env, request);
                } else if (match[2] === "expenses" && match[3] && request.method === "PATCH") {
                  response = await updateExpense(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "inbound-requests" && request.method === "GET") {
                  response = await listInboundRequests(session.user, tenantId, env);
                } else if (match[2] === "inbound-requests" && request.method === "POST") {
                  response = await createInboundRequest(session.user, tenantId, env, request);
                } else if (match[2] === "inbound-requests" && match[3] && request.method === "PATCH") {
                  response = await updateInboundRequest(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "communications" && request.method === "GET") {
                  response = await listCommunications(session.user, tenantId, env);
                } else if (match[2] === "communications" && request.method === "POST") {
                  response = await createCommunication(session.user, tenantId, env, request);
                } else if (match[2] === "communications" && match[3] && request.method === "PATCH") {
                  response = await updateCommunication(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else if (match[2] === "calendar-events" && request.method === "GET") {
                  response = await listCalendarEvents(session.user, tenantId, env);
                } else if (match[2] === "calendar-events" && request.method === "POST") {
                  response = await createCalendarEvent(session.user, tenantId, env, request);
                } else if (match[2] === "calendar-events" && match[3] && request.method === "PATCH") {
                  response = await updateCalendarEvent(session.user, tenantId, decodeURIComponent(match[3]), env, request);
                } else {
                  response = json({ error: "not_found" }, 404);
                }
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
