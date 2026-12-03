function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

async function getPlatformRole(user, env) {
  return env.DB.prepare("SELECT role FROM platform_roles WHERE user_id = ? LIMIT 1")
    .bind(user.id).first();
}

async function requirePlatformAccess(user, env, adminOnly = false) {
  const role = await getPlatformRole(user, env);
  if (!role || !["platform_admin", "support"].includes(role.role)) return null;
  if (adminOnly && role.role !== "platform_admin") return null;
  return role;
}

export async function handlePlatformRequest(request, url, user, env) {
  const path = url.pathname;
  if (path === "/api/v1/platform/me" && request.method === "GET") {
    const role = await getPlatformRole(user, env);
    if (!role) return json({ error: "platform_access_required" }, 403);
    return json({ user: { id: user.id, name: user.name || null, email: user.email || null }, role: role.role });
  }

  const readRole = await requirePlatformAccess(user, env);
  if (!readRole) return json({ error: "platform_access_required" }, 403);

  if (path === "/api/v1/platform/overview" && request.method === "GET") {
    const [tenants, users, requests, subscriptions] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS count FROM tenants").first(),
      env.DB.prepare("SELECT COUNT(DISTINCT user_id) AS count FROM memberships WHERE status = 'active'").first(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM inbound_requests").first(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM subscriptions WHERE status IN ('free','trial','active')").first()
    ]);
    return json({
      overview: {
        tenants: tenants?.count || 0,
        active_users: users?.count || 0,
        inbound_requests: requests?.count || 0,
        active_subscriptions: subscriptions?.count || 0
      }
    });
  }

  if (path === "/api/v1/platform/tenants" && request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT t.id,t.name,t.status,t.created_at," +
      "(SELECT COUNT(*) FROM memberships m WHERE m.tenant_id = t.id AND m.status = 'active') AS member_count," +
      "(SELECT s.plan_key FROM subscriptions s WHERE s.tenant_id = t.id ORDER BY s.created_at DESC LIMIT 1) AS plan_key," +
      "(SELECT s.status FROM subscriptions s WHERE s.tenant_id = t.id ORDER BY s.created_at DESC LIMIT 1) AS subscription_status " +
      "FROM tenants t ORDER BY t.created_at DESC LIMIT 200"
    ).all();
    return json({ tenants: rows.results || [] });
  }

  if (path === "/api/v1/platform/audit-events" && request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at " +
      "FROM audit_events ORDER BY created_at DESC LIMIT 100"
    ).all();
    return json({ events: rows.results || [] });
  }

  const statusMatch = path.match(/^\/api\/v1\/platform\/tenants\/([^/]+)\/status$/);
  if (statusMatch && request.method === "PATCH") {
    const adminRole = await requirePlatformAccess(user, env, true);
    if (!adminRole) return json({ error: "platform_admin_required" }, 403);
    let tenantId;
    try { tenantId = decodeURIComponent(statusMatch[1]); }
    catch { return json({ error: "not_found" }, 404); }
    let input;
    try { input = await request.json(); }
    catch { return json({ error: "invalid_json" }, 400); }
    if (!input || !["active", "suspended"].includes(input.status)) {
      return json({ error: "invalid_tenant_status" }, 400);
    }
    const tenant = await env.DB.prepare("SELECT id,status FROM tenants WHERE id = ?").bind(tenantId).first();
    if (!tenant) return json({ error: "not_found" }, 404);
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE tenants SET status = ?, updated_at = ? WHERE id = ?").bind(input.status, now, tenantId),
      env.DB.prepare(
        "INSERT INTO audit_events (id,tenant_id,actor_user_id,action,entity_type,entity_id,details_json,created_at) " +
        "VALUES (?,?,?,?,?,?,?,?)"
      ).bind(crypto.randomUUID(), tenantId, user.id, "platform.tenant_status_changed", "tenant", tenantId,
        JSON.stringify({ previous_status: tenant.status, status: input.status }), now)
    ]);
    return json({ tenant: { id: tenantId, status: input.status } });
  }

  return json({ error: "not_found" }, 404);
}
