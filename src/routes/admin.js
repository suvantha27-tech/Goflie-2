import { json, err, readJSON } from "../utils/http.js";
import { getAuthUser } from "../middleware/auth.js";

export async function handleAdminRoutes(request, env, ctx, path, url) {
  const user = await getAuthUser(request, env);
  if (!user || user.role !== "admin") return err("Admin access required", 403);

  if (path === "/api/admin/stats" && request.method === "GET") return stats(request, env);
  if (path === "/api/admin/users" && request.method === "GET") return listUsers(request, env, url);
  if (path.match(/^\/api\/admin\/users\/[^/]+$/) && request.method === "PATCH") return updateUser(request, env, path, user);
  if (path.match(/^\/api\/admin\/users\/[^/]+$/) && request.method === "DELETE") return deleteUser(request, env, path, user);
  if (path === "/api/admin/files" && request.method === "GET") return listFiles(request, env, url);
  if (path.match(/^\/api\/admin\/files\/[^/]+$/) && request.method === "DELETE") return deleteFile(request, env, path);
  if (path === "/api/admin/analytics" && request.method === "GET") return analytics(request, env, url);

  return null;
}

async function stats(request, env) {
  const [{ userCount }] = (await env.DB.prepare("SELECT COUNT(*) as userCount FROM users").all()).results;
  const [{ fileCount }] = (await env.DB.prepare("SELECT COUNT(*) as fileCount FROM files").all()).results;
  const [{ totalStorage }] = (await env.DB.prepare("SELECT COALESCE(SUM(size),0) as totalStorage FROM files").all()).results;
  const [{ totalDownloads }] = (await env.DB.prepare("SELECT COALESCE(SUM(download_count),0) as totalDownloads FROM files").all()).results;
  const [{ guestFiles }] = (await env.DB.prepare("SELECT COUNT(*) as guestFiles FROM files WHERE is_guest = 1").all()).results;
  const [{ activeShares }] = (await env.DB.prepare("SELECT COUNT(*) as activeShares FROM shares").all()).results;

  const { results: signupsPerDay } = await env.DB.prepare(
    `SELECT date(created_at) as day, COUNT(*) as count FROM users
     WHERE created_at >= datetime('now', '-30 days') GROUP BY day ORDER BY day ASC`
  ).all();

  const { results: uploadsPerDay } = await env.DB.prepare(
    `SELECT date(created_at) as day, COUNT(*) as count FROM files
     WHERE created_at >= datetime('now', '-30 days') GROUP BY day ORDER BY day ASC`
  ).all();

  return json({
    userCount, fileCount, totalStorage, totalDownloads, guestFiles, activeShares,
    signupsPerDay, uploadsPerDay,
  });
}

async function listUsers(request, env, url) {
  const search = url.searchParams.get("search")?.trim();
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const pageSize = 25;
  const offset = (page - 1) * pageSize;

  let query = `SELECT id, username, email, role, storage_used, storage_limit, status, created_at, last_login_at FROM users`;
  const binds = [];
  if (search) {
    query += ` WHERE username LIKE ? OR email LIKE ?`;
    binds.push(`%${search}%`, `%${search}%`);
  }
  query += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
  binds.push(pageSize, offset);

  const { results } = await env.DB.prepare(query).bind(...binds).all();
  return json({ users: results, page, pageSize });
}

async function updateUser(request, env, path, admin) {
  const id = path.split("/")[4];
  const body = await readJSON(request);
  if (!body) return err("Invalid JSON body");

  const target = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(id).first();
  if (!target) return err("User not found", 404);

  const updates = [];
  const binds = [];

  if (body.role && ["user", "admin"].includes(body.role)) {
    updates.push("role = ?");
    binds.push(body.role);
  }
  if (body.status && ["active", "suspended"].includes(body.status)) {
    updates.push("status = ?");
    binds.push(body.status);
  }
  if (body.storageLimit !== undefined) {
    updates.push("storage_limit = ?");
    binds.push(Number(body.storageLimit));
  }
  if (!updates.length) return err("Nothing to update");

  binds.push(id);
  await env.DB.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`).bind(...binds).run();
  return json({ ok: true });
}

async function deleteUser(request, env, path, admin) {
  const id = path.split("/")[4];
  if (id === admin.id) return err("You cannot delete your own account");

  const { results: files } = await env.DB.prepare("SELECT r2_key FROM files WHERE user_id = ?").bind(id).all();
  for (const f of files) await env.BUCKET.delete(f.r2_key);

  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id).run(); // cascades files/folders/shares/sessions
  return json({ ok: true });
}

async function listFiles(request, env, url) {
  const search = url.searchParams.get("search")?.trim();
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const pageSize = 25;
  const offset = (page - 1) * pageSize;

  let query = `SELECT f.id, f.name, f.size, f.mime_type, f.is_guest, f.download_count, f.created_at,
                      u.username as owner
               FROM files f LEFT JOIN users u ON u.id = f.user_id`;
  const binds = [];
  if (search) {
    query += ` WHERE f.name LIKE ?`;
    binds.push(`%${search}%`);
  }
  query += ` ORDER BY f.created_at DESC LIMIT ? OFFSET ?`;
  binds.push(pageSize, offset);

  const { results } = await env.DB.prepare(query).bind(...binds).all();
  return json({ files: results, page, pageSize });
}

async function deleteFile(request, env, path) {
  const id = path.split("/")[4];
  const file = await env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
  if (!file) return err("File not found", 404);

  await env.BUCKET.delete(file.r2_key);
  await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(id).run();

  if (file.user_id) {
    await env.DB.prepare("UPDATE users SET storage_used = MAX(0, storage_used - ?) WHERE id = ?")
      .bind(file.size, file.user_id).run();
  }
  return json({ ok: true });
}

async function analytics(request, env, url) {
  const eventType = url.searchParams.get("type");
  let query = `SELECT event_type, date(created_at) as day, COUNT(*) as count
               FROM analytics_events`;
  const binds = [];
  if (eventType) {
    query += ` WHERE event_type = ?`;
    binds.push(eventType);
  }
  query += ` GROUP BY event_type, day ORDER BY day ASC`;

  const { results } = await env.DB.prepare(query).bind(...binds).all();
  return json({ events: results });
}
