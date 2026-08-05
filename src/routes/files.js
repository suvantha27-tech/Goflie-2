import { newId, newToken } from "../utils/crypto.js";
import { json, err, readJSON, sanitizeFilename } from "../utils/http.js";
import { getAuthUser } from "../middleware/auth.js";
import { logEvent } from "../utils/analytics.js";

export async function handleFileRoutes(request, env, ctx, path, url) {
  const user = await getAuthUser(request, env);

  if (path === "/api/upload" && request.method === "PUT") return upload(request, env, user);
  if (path === "/api/files" && request.method === "GET") return listFiles(request, env, user, url);
  if (path.match(/^\/api\/files\/[^/]+$/) && request.method === "GET") return getFile(request, env, user, path);
  if (path.match(/^\/api\/files\/[^/]+$/) && request.method === "PATCH") return updateFile(request, env, user, path);
  if (path.match(/^\/api\/files\/[^/]+$/) && request.method === "DELETE") return deleteFile(request, env, user, path);
  if (path.match(/^\/api\/files\/[^/]+\/download$/) && request.method === "GET") return downloadFile(request, env, user, path);
  return null;
}

function fileIdFromPath(path) {
  return path.split("/")[3];
}

// ---------------------------------------------------------------
// Upload: PUT /api/upload?filename=...&folderId=...&guestToken=...
// Body = raw file bytes, streamed directly into R2.
// ---------------------------------------------------------------
async function upload(request, env, user) {
  const url = new URL(request.url);
  const rawName = url.searchParams.get("filename") || "untitled";
  const filename = sanitizeFilename(decodeURIComponent(rawName));
  const folderId = url.searchParams.get("folderId") || null;
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  const contentType = request.headers.get("Content-Type") || "application/octet-stream";

  const isGuest = !user;
  const maxSize = isGuest
    ? Number(env.MAX_GUEST_FILE_SIZE || 2147483648)
    : Number(env.MAX_USER_FILE_SIZE || 10737418240);

  if (contentLength && contentLength > maxSize) {
    return err(`File exceeds the maximum allowed size (${(maxSize / 1073741824).toFixed(1)} GB)`, 413);
  }

  if (!isGuest) {
    const remaining = user.storage_limit - user.storage_used;
    if (contentLength && contentLength > remaining) {
      return err("Not enough storage space remaining", 413);
    }
  }

  if (folderId) {
    const owner = isGuest ? null : user.id;
    const folder = await env.DB.prepare(
      "SELECT id FROM folders WHERE id = ? AND (user_id = ? OR ? IS NULL)"
    ).bind(folderId, owner, owner).first();
    if (!folder) return err("Target folder not found", 404);
  }

  const id = newId();
  const guestToken = isGuest ? newToken() : null;
  const ownerSegment = isGuest ? "guest" : user.id;
  const r2Key = `${ownerSegment}/${id}/${filename}`;

  if (!request.body) return err("No file data received");

  const uploaded = await env.BUCKET.put(r2Key, request.body, {
    httpMetadata: { contentType },
  });

  const size = uploaded?.size ?? contentLength ?? 0;

  let expiresAt = null;
  if (isGuest) {
    const ttlHours = Number(env.GUEST_FILE_TTL_HOURS || 24);
    expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
  }

  await env.DB.prepare(
    `INSERT INTO files (id, user_id, folder_id, name, size, mime_type, r2_key, is_guest, guest_owner_token, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, isGuest ? null : user.id, folderId, filename, size, contentType, r2Key, isGuest ? 1 : 0, guestToken, expiresAt).run();

  if (!isGuest) {
    await env.DB.prepare("UPDATE users SET storage_used = storage_used + ? WHERE id = ?")
      .bind(size, user.id).run();
  }

  await logEvent(env, "upload", isGuest ? null : user.id, id, { name: filename, size }, request);

  return json({
    file: { id, name: filename, size, mime_type: contentType, folder_id: folderId, is_guest: isGuest },
    guestToken,
  }, 201);
}

// ---------------------------------------------------------------
// List / search files
// GET /api/files?folderId=&search=&guestToken=
// ---------------------------------------------------------------
async function listFiles(request, env, user, url) {
  const folderId = url.searchParams.get("folderId");
  const search = url.searchParams.get("search")?.trim();
  const guestToken = url.searchParams.get("guestToken");

  let query, binds;

  if (user) {
    if (search) {
      query = `SELECT id, name, size, mime_type, folder_id, download_count, created_at, updated_at
                FROM files WHERE user_id = ? AND name LIKE ? ORDER BY created_at DESC`;
      binds = [user.id, `%${search}%`];
    } else {
      query = `SELECT id, name, size, mime_type, folder_id, download_count, created_at, updated_at
                FROM files WHERE user_id = ? AND folder_id ${folderId ? "= ?" : "IS NULL"} ORDER BY created_at DESC`;
      binds = folderId ? [user.id, folderId] : [user.id];
    }
  } else if (guestToken) {
    query = `SELECT id, name, size, mime_type, folder_id, download_count, created_at, expires_at
              FROM files WHERE guest_owner_token = ? ORDER BY created_at DESC`;
    binds = [guestToken];
  } else {
    return err("Not authenticated", 401);
  }

  const { results } = await env.DB.prepare(query).bind(...binds).all();

  let folders = [];
  if (user) {
    const folderQuery = `SELECT id, name, parent_id, created_at FROM folders
                          WHERE user_id = ? AND parent_id ${folderId ? "= ?" : "IS NULL"} ORDER BY name ASC`;
    const folderBinds = folderId ? [user.id, folderId] : [user.id];
    const folderResult = await env.DB.prepare(folderQuery).bind(...folderBinds).all();
    folders = folderResult.results;
  }

  return json({ files: results, folders });
}

async function getFile(request, env, user, path) {
  const id = fileIdFromPath(path);
  const file = await env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
  if (!file) return err("File not found", 404);
  if (file.user_id && (!user || file.user_id !== user.id)) return err("Forbidden", 403);
  return json({ file });
}

async function updateFile(request, env, user, path) {
  const id = fileIdFromPath(path);
  const body = await readJSON(request);
  if (!body) return err("Invalid JSON body");

  const file = await env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
  if (!file) return err("File not found", 404);

  const isOwner = file.user_id && user && file.user_id === user.id;
  const isGuestOwner = !file.user_id && body.guestToken && body.guestToken === file.guest_owner_token;
  if (!isOwner && !isGuestOwner) return err("Forbidden", 403);

  const updates = [];
  const binds = [];

  if (body.name !== undefined) {
    const newName = sanitizeFilename(body.name);
    updates.push("name = ?");
    binds.push(newName);
  }
  if (body.folderId !== undefined) {
    if (body.folderId) {
      const owner = user ? user.id : null;
      const folder = await env.DB.prepare(
        "SELECT id FROM folders WHERE id = ? AND (user_id = ? OR ? IS NULL)"
      ).bind(body.folderId, owner, owner).first();
      if (!folder) return err("Target folder not found", 404);
    }
    updates.push("folder_id = ?");
    binds.push(body.folderId || null);
  }

  if (!updates.length) return err("Nothing to update");

  updates.push("updated_at = datetime('now')");
  binds.push(id);

  await env.DB.prepare(`UPDATE files SET ${updates.join(", ")} WHERE id = ?`).bind(...binds).run();
  return json({ ok: true });
}

async function deleteFile(request, env, user, path) {
  const id = fileIdFromPath(path);
  const url = new URL(request.url);
  const guestToken = url.searchParams.get("guestToken");

  const file = await env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
  if (!file) return err("File not found", 404);

  const isOwner = file.user_id && user && file.user_id === user.id;
  const isAdmin = user && user.role === "admin";
  const isGuestOwner = !file.user_id && guestToken && guestToken === file.guest_owner_token;
  if (!isOwner && !isAdmin && !isGuestOwner) return err("Forbidden", 403);

  await env.BUCKET.delete(file.r2_key);
  await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(id).run();
  await env.DB.prepare("DELETE FROM shares WHERE file_id = ?").bind(id).run();

  if (file.user_id) {
    await env.DB.prepare("UPDATE users SET storage_used = MAX(0, storage_used - ?) WHERE id = ?")
      .bind(file.size, file.user_id).run();
  }

  await logEvent(env, "delete", user?.id, id, { name: file.name }, request);
  return json({ ok: true });
}

async function downloadFile(request, env, user, path) {
  const id = fileIdFromPath(path);
  const url = new URL(request.url);
  const guestToken = url.searchParams.get("guestToken");

  const file = await env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
  if (!file) return err("File not found", 404);

  const isOwner = file.user_id && user && file.user_id === user.id;
  const isGuestOwner = !file.user_id && guestToken && guestToken === file.guest_owner_token;
  const isPublicGuestFile = !file.user_id; // anonymous uploads are downloadable by link holders
  if (file.user_id && !isOwner) return err("Forbidden", 403);
  if (!file.user_id && !isPublicGuestFile && !isGuestOwner) return err("Forbidden", 403);

  const object = await env.BUCKET.get(file.r2_key);
  if (!object) return err("File data missing from storage", 410);

  await env.DB.prepare("UPDATE files SET download_count = download_count + 1 WHERE id = ?").bind(id).run();
  await logEvent(env, "download", user?.id, id, { name: file.name }, request);

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Disposition", `attachment; filename="${encodeURIComponent(file.name)}"`);
  headers.set("Content-Length", String(object.size));
  headers.set("Cache-Control", "private, max-age=0, no-cache");

  return new Response(object.body, { headers });
}
