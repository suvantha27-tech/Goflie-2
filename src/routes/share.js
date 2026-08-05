import { newId, newToken, hashPassword, verifyPassword } from "../utils/crypto.js";
import { json, err, readJSON } from "../utils/http.js";
import { getAuthUser } from "../middleware/auth.js";
import { logEvent } from "../utils/analytics.js";

export async function handleShareRoutes(request, env, ctx, path) {
  if (path === "/api/shares" && request.method === "POST") return createShare(request, env);
  if (path === "/api/shares" && request.method === "GET") return listMyShares(request, env);
  if (path.match(/^\/api\/shares\/[^/]+$/) && request.method === "DELETE") return revokeShare(request, env, path);

  // Public endpoints (no auth) — used by the share landing page
  if (path.match(/^\/api\/s\/[^/]+$/) && request.method === "GET") return getShare(request, env, path);
  if (path.match(/^\/api\/s\/[^/]+\/download$/) && request.method === "POST") return downloadShare(request, env, path);

  return null;
}

async function createShare(request, env) {
  const user = await getAuthUser(request, env);
  if (!user) return err("Not authenticated", 401);

  const body = await readJSON(request);
  if (!body || (!body.fileId && !body.folderId)) return err("fileId or folderId is required");

  if (body.fileId) {
    const file = await env.DB.prepare("SELECT id FROM files WHERE id = ? AND user_id = ?")
      .bind(body.fileId, user.id).first();
    if (!file) return err("File not found", 404);
  }
  if (body.folderId) {
    const folder = await env.DB.prepare("SELECT id FROM folders WHERE id = ? AND user_id = ?")
      .bind(body.folderId, user.id).first();
    if (!folder) return err("Folder not found", 404);
  }

  const id = newId();
  const token = newToken(16);

  let passwordHash = null, passwordSalt = null;
  if (body.password) {
    const hashed = await hashPassword(body.password);
    passwordHash = hashed.hash;
    passwordSalt = hashed.salt;
  }

  const expiresAt = body.expiresInHours
    ? new Date(Date.now() + Number(body.expiresInHours) * 3600 * 1000).toISOString()
    : null;

  await env.DB.prepare(
    `INSERT INTO shares (id, token, file_id, folder_id, created_by, password_hash, password_salt, expires_at, download_limit)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, token, body.fileId || null, body.folderId || null, user.id, passwordHash, passwordSalt, expiresAt, body.downloadLimit || null).run();

  return json({ share: { id, token, url: `/s/${token}` } }, 201);
}

async function listMyShares(request, env) {
  const user = await getAuthUser(request, env);
  if (!user) return err("Not authenticated", 401);

  const { results } = await env.DB.prepare(
    `SELECT s.id, s.token, s.file_id, s.folder_id, s.download_count, s.download_limit, s.expires_at, s.created_at,
            f.name as file_name, fo.name as folder_name
     FROM shares s
     LEFT JOIN files f ON f.id = s.file_id
     LEFT JOIN folders fo ON fo.id = s.folder_id
     WHERE s.created_by = ? ORDER BY s.created_at DESC`
  ).bind(user.id).all();

  return json({ shares: results });
}

async function revokeShare(request, env, path) {
  const user = await getAuthUser(request, env);
  if (!user) return err("Not authenticated", 401);

  const id = path.split("/")[3];
  const share = await env.DB.prepare("SELECT id FROM shares WHERE id = ? AND created_by = ?")
    .bind(id, user.id).first();
  if (!share) return err("Share not found", 404);

  await env.DB.prepare("DELETE FROM shares WHERE id = ?").bind(id).run();
  return json({ ok: true });
}

async function getShare(request, env, path) {
  const token = path.split("/")[3];
  const share = await env.DB.prepare("SELECT * FROM shares WHERE token = ?").bind(token).first();
  if (!share) return err("This link doesn't exist or has been removed", 404);

  if (share.expires_at && new Date(share.expires_at) < new Date()) {
    return err("This link has expired", 410);
  }
  if (share.download_limit && share.download_count >= share.download_limit) {
    return err("This link has reached its download limit", 410);
  }

  await logEvent(env, "share_view", null, share.file_id, { token }, request);

  if (share.file_id) {
    const file = await env.DB.prepare("SELECT id, name, size, mime_type FROM files WHERE id = ?")
      .bind(share.file_id).first();
    if (!file) return err("File no longer exists", 404);
    return json({
      type: "file",
      file,
      requiresPassword: !!share.password_hash,
    });
  }

  if (share.folder_id) {
    const folder = await env.DB.prepare("SELECT id, name FROM folders WHERE id = ?")
      .bind(share.folder_id).first();
    if (!folder) return err("Folder no longer exists", 404);
    const { results: files } = await env.DB.prepare(
      "SELECT id, name, size, mime_type FROM files WHERE folder_id = ?"
    ).bind(share.folder_id).all();
    return json({
      type: "folder",
      folder,
      files,
      requiresPassword: !!share.password_hash,
    });
  }

  return err("Invalid share", 500);
}

async function downloadShare(request, env, path) {
  const token = path.split("/")[3];
  const body = (await readJSON(request)) || {};

  const share = await env.DB.prepare("SELECT * FROM shares WHERE token = ?").bind(token).first();
  if (!share) return err("This link doesn't exist or has been removed", 404);
  if (share.expires_at && new Date(share.expires_at) < new Date()) return err("This link has expired", 410);
  if (share.download_limit && share.download_count >= share.download_limit) {
    return err("This link has reached its download limit", 410);
  }

  if (share.password_hash) {
    const ok = body.password && (await verifyPassword(body.password, share.password_hash, share.password_salt));
    if (!ok) return err("Incorrect password", 401);
  }

  const fileId = body.fileId || share.file_id;
  if (!fileId) return err("fileId is required for folder shares");

  const file = await env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(fileId).first();
  if (!file) return err("File not found", 404);

  // If it's a folder share, make sure the requested file actually belongs to it.
  if (share.folder_id && file.folder_id !== share.folder_id) return err("Forbidden", 403);

  const object = await env.BUCKET.get(file.r2_key);
  if (!object) return err("File data missing from storage", 410);

  await env.DB.prepare("UPDATE shares SET download_count = download_count + 1 WHERE id = ?").bind(share.id).run();
  await env.DB.prepare("UPDATE files SET download_count = download_count + 1 WHERE id = ?").bind(file.id).run();
  await logEvent(env, "download", null, file.id, { via: "share", token }, request);

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Disposition", `attachment; filename="${encodeURIComponent(file.name)}"`);
  headers.set("Content-Length", String(object.size));

  return new Response(object.body, { headers });
}
