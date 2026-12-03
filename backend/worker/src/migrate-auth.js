import { getMigrations } from "better-auth/db/migration";
import { createAuth } from "./auth.js";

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

/**
 * Dedicated local-only migration worker.
 * It is not part of the public API worker and must never be deployed.
 */
export default {
  async fetch(request, env) {
    const requestHost = new URL(request.url).hostname;
    const isLoopback = requestHost === "localhost" || requestHost === "127.0.0.1";
    if (env.APP_ENV !== "local" || !isLoopback) {
      return json({ error: "not_found" }, 404);
    }
    if (request.method !== "POST") {
      return json({ error: "method_not_allowed" }, 405);
    }

    const token = env.LOCAL_MIGRATION_TOKEN;
    if (!token || request.headers.get("authorization") !== `Bearer ${token}`) {
      return json({ error: "forbidden" }, 403);
    }

    if (!env.DB || !env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) {
      return json({ error: "auth_not_configured" }, 503);
    }

    try {
      const auth = createAuth(env);
      const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(auth.options);
      await runMigrations();

      return json({
        ok: true,
        createdTables: toBeCreated.length,
        addedColumns: toBeAdded.length,
        migrationMode: "local-only"
      });
    } catch {
      return json({ error: "auth_migration_failed" }, 500);
    }
  }
};
