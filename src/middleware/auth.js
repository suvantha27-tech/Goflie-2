import { verifyJWT } from "../utils/crypto.js";
import { getCookie } from "../utils/http.js";

// Resolves the requesting user from the "session" cookie (or Authorization
// bearer header, useful for API/CLI clients). Returns null if not authed.
export async function getAuthUser(request, env) {
  let token = getCookie(request, "session");
  if (!token) {
    const authHeader = request.headers.get("Authorization") || "";
    if (authHeader.startsWith("Bearer ")) token = authHeader.slice(7);
  }
  if (!token) return null;

  const payload = await verifyJWT(token, env.JWT_SECRET);
  if (!payload || !payload.sub) return null;

  // Confirm the session hasn't been revoked and the user still exists/active.
  const session = await env.DB.prepare(
    "SELECT revoked FROM sessions WHERE id = ?"
  ).bind(payload.jti).first();
  if (session && session.revoked) return null;

  const user = await env.DB.prepare(
    "SELECT id, username, email, role, storage_used, storage_limit, status FROM users WHERE id = ?"
  ).bind(payload.sub).first();

  if (!user || user.status === "suspended") return null;
  return user;
}

export function requireAuth(user) {
  return !!user;
}

export function requireAdmin(user) {
  return !!user && user.role === "admin";
}
