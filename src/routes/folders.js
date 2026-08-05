import { newId } from "../utils/crypto.js";
import { json, err, readJSON, sanitizeFilename } from "../utils/http.js";
import { getAuthUser } from "../middleware/auth.js";

export async function handleFolderRoutes(request, env, ctx, path) {
  const user = await getAuthUser(request, env);
  if (!user) return err("Not authenticated", 401);

  if (path === "/api/folders" && request.method === "POST") return createFolder(request, env, user);
  if (path === "/api/folders" && request.method === "GET") return listAllFolders(request, env, user);
  if (path.match(/^\/api\/folders\/[^/]+$/) && request.method === "PATCH") return updateFolder(request, env, user, path);
  if (path.match(/^\/api\/folders\/[^/]+$/) && request.method === "DELETE") return deleteFolder(request, env, user, path);
  if (path.match(/^\/api\/folders\/[^/]+\/path$/) && request.method === "GET") return folderBreadcrumb(request, env, user, path);
  return null;
}

function folderIdFromPath(path) {
  return path.split("/")[3];
}

async function createFolder(request, env, user) {
  const body = await readJSON(request);
  if (!body || !body.name) return err("Folder name is required");

  const name = sanitizeFilename(body.name);
  const parentId = body.parentId || null;

  if (parentId) {
    const parent = await env.DB.prepare("SELECT id FROM folders WHERE id = ? AND user_id = ?")
      .bind(parentId, user.id).first();
    if (!parent) return err("Parent folder not found", 404);
  }

  const id = newId();
  await env.DB.prepare(
    "INSERT INTO folders (id, user_id, parent_id, name) VALUES (?, ?, ?, ?)"
  ).bind(id, user.id, parentId, name).run();

  return json({ folder: { id, name, parent_id: parentId } }, 201);
}

async function listAllFolders(request, env, user) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, parent_id FROM folders WHERE user_id = ? ORDER BY name ASC"
  ).bind(user.id).all();
  return json({ folders: results });
}

async function updateFolder(request, env, user, path) {
  const id = folderIdFromPath(path);
  const body = await readJSON(request);
  if (!body) return err("Invalid JSON body");

  const folder = await env.DB.prepare("SELECT * FROM folders WHERE id = ? AND user_id = ?")
    .bind(id, user.id).first();
  if (!folder) return err("Folder not found", 404);

  const updates = [];
  const binds = [];

  if (body.name !== undefined) {
    updates.push("name = ?");
    binds.push(sanitizeFilename(body.name));
  }
  if (body.parentId !== undefined) {
    if (body.parentId === id) return err("A folder cannot be its own parent");
    updates.push("parent_id = ?");
    binds.push(body.parentId || null);
  }
  if (!updates.length) return err("Nothing to update");

  updates.push("updated_at = datetime('now')");
  binds.push(id);

  await env.DB.prepare(`UPDATE folders SET ${updates.join(", ")} WHERE id = ?`).bind(...binds).run();
  return json({ ok: true });
}

async function deleteFolder(request, env, user, path) {
  const id = folderIdFromPath(path);
  const folder = await env.DB.prepare("SELECT * FROM folders WHERE id = ? AND user_id = ?")
    .bind(id, user.id).first();
  if (!folder) return err("Folder not found", 404);

  // Gather every nested folder (BFS) so we can clean up R2 objects too.
  const allFolderIds = [id];
  let frontier = [id];
  while (frontier.length) {
    const placeholders = frontier.map(() => "?").join(",");
    const { results } = await env.DB.prepare(
      `SELECT id FROM folders WHERE parent_id IN (${placeholders})`
    ).bind(...frontier).all();
    const next = results.map((r) => r.id);
    allFolderIds.push(...next);
    frontier = next;
  }

  const placeholders = allFolderIds.map(() => "?").join(",");
  const { results: files } = await env.DB.prepare(
    `SELECT id, r2_key, size FROM files WHERE folder_id IN (${placeholders})`
  ).bind(...allFolderIds).all();

  for (const file of files) {
    await env.BUCKET.delete(file.r2_key);
  }

  const totalReclaimed = files.reduce((sum, f) => sum + (f.size || 0), 0);

  await env.DB.prepare(`DELETE FROM folders WHERE id IN (${placeholders})`).bind(...allFolderIds).run();

  if (totalReclaimed) {
    await env.DB.prepare("UPDATE users SET storage_used = MAX(0, storage_used - ?) WHERE id = ?")
      .bind(totalReclaimed, user.id).run();
  }

  return json({ ok: true, deletedFolders: allFolderIds.length, deletedFiles: files.length });
}

async function folderBreadcrumb(request, env, user, path) {
  const id = folderIdFromPath(path);
  const crumbs = [];
  let currentId = id;
  let guard = 0;

  while (currentId && guard < 50) {
    const folder = await env.DB.prepare("SELECT id, name, parent_id FROM folders WHERE id = ? AND user_id = ?")
      .bind(currentId, user.id).first();
    if (!folder) break;
    crumbs.unshift({ id: folder.id, name: folder.name });
    currentId = folder.parent_id;
    guard++;
  }

  return json({ path: crumbs });
}
