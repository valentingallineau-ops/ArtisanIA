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

export async function handleDocumentContentRequest(request, tenantId, documentId, user, env, getTenantMembership) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);
  if (!env.DOCUMENTS_BUCKET || typeof env.DOCUMENTS_BUCKET.get !== "function") {
    return json({ error: "document_storage_not_configured" }, 503);
  }

  let row;
  try {
    row = await env.DB.prepare(
      "SELECT id, name, mime_type, object_key, storage_status FROM documents WHERE tenant_id = ? AND id = ? LIMIT 1"
    ).bind(tenantId, documentId).first();
  } catch {
    return json({ error: "document_unavailable" }, 503);
  }
  if (!row || row.storage_status !== "stored" || !row.object_key ||
      !row.object_key.startsWith(tenantId + "/")) {
    return json({ error: "not_found" }, 404);
  }

  let object;
  try {
    object = await env.DOCUMENTS_BUCKET.get(row.object_key);
  } catch {
    return json({ error: "document_storage_unavailable" }, 503);
  }
  if (!object) return json({ error: "document_file_missing" }, 404);

  const safeName = String(row.name || "document").replace(/[\r\n"]/g, "_").slice(0, 180) || "document";
  const asciiName = safeName.normalize("NFKD").replace(/[^\x20-\x7E]/g, "_").replace(/[\\;]/g, "_");
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Content-Disposition": "attachment; filename=\"" + asciiName + "\"; filename*=UTF-8''" + encodeURIComponent(safeName),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  });
  if (Number.isFinite(object.size)) headers.set("Content-Length", String(object.size));
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  return new Response(object.body, { status: 200, headers });
}


export async function handleDocumentListRequest(request, tenantId, user, env, getTenantMembership) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const membership = await getTenantMembership(user, tenantId, env);
  if (!membership) return json({ error: "not_found" }, 404);

  try {
    const result = await env.DB.prepare(
      "SELECT id, name, mime_type, size_bytes, category, document_date, client_id, job_id, storage_status, created_at " +
      "FROM documents WHERE tenant_id = ? AND state = 'active' ORDER BY created_at DESC LIMIT 500"
    ).bind(tenantId).all();
    return json({ documents: result.results || [] });
  } catch {
    return json({ error: "documents_unavailable" }, 503);
  }
}
