import { handleAuthRoutes } from "./routes/auth.js";
import { handleFileRoutes } from "./routes/files.js";
import { handleFolderRoutes } from "./routes/folders.js";
import { handleShareRoutes } from "./routes/share.js";
import { handleAdminRoutes } from "./routes/admin.js";
import { err, withCORS } from "./utils/http.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return withCORS(new Response(null, { status: 204 }));
    }

    try {
      if (path.startsWith("/api/")) {
        const response = await routeApi(request, env, ctx, path, url);
        if (response) return withCORS(response);
        return withCORS(err("Not found", 404));
      }

      // Everything else (HTML/CSS/JS/images) is served by the
      // [assets] binding configured in wrangler.toml.
      return env.ASSETS.fetch(request);
    } catch (e) {
      console.error("Unhandled error:", e);
      return withCORS(err("Internal server error", 500));
    }
  },

  // Cron trigger (see wrangler.toml) — purges expired guest uploads
  // and stale/expired share links so storage doesn't grow unbounded.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(purgeExpired(env));
  },
};

async function routeApi(request, env, ctx, path, url) {
  if (path.startsWith("/api/auth/")) {
    const r = await handleAuthRoutes(request, env, ctx, path);
    if (r) return r;
  }
  if (path.startsWith("/api/admin/")) {
    const r = await handleAdminRoutes(request, env, ctx, path, url);
    if (r) return r;
  }
  if (path.startsWith("/api/folders")) {
    const r = await handleFolderRoutes(request, env, ctx, path);
    if (r) return r;
  }
  if (path.startsWith("/api/shares") || path.startsWith("/api/s/")) {
    const r = await handleShareRoutes(request, env, ctx, path);
    if (r) return r;
  }
  if (path.startsWith("/api/upload") || path.startsWith("/api/files")) {
    const r = await handleFileRoutes(request, env, ctx, path, url);
    if (r) return r;
  }
  return null;
}

async function purgeExpired(env) {
  const now = new Date().toISOString();

  const { results: expiredFiles } = await env.DB.prepare(
    "SELECT id, r2_key, user_id, size FROM files WHERE expires_at IS NOT NULL AND expires_at < ?"
  ).bind(now).all();

  for (const file of expiredFiles) {
    try {
      await env.BUCKET.delete(file.r2_key);
      await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(file.id).run();
      if (file.user_id) {
        await env.DB.prepare("UPDATE users SET storage_used = MAX(0, storage_used - ?) WHERE id = ?")
          .bind(file.size, file.user_id).run();
      }
    } catch (e) {
      console.error("Failed to purge expired file", file.id, e);
    }
  }

  await env.DB.prepare("DELETE FROM shares WHERE expires_at IS NOT NULL AND expires_at < ?").bind(now).run();
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run();

  console.log(`Purged ${expiredFiles.length} expired guest file(s).`);
}
