import { hashPassword, verifyPassword, signJWT, newId, sha256Hex } from "../utils/crypto.js";
import { json, err, readJSON, setCookie, clearCookie, isEmail, isValidUsername, getCookie } from "../utils/http.js";
import { getAuthUser } from "../middleware/auth.js";
import { logEvent } from "../utils/analytics.js";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export async function handleAuthRoutes(request, env, ctx, path) {
  if (path === "/api/auth/register" && request.method === "POST") return register(request, env);
  if (path === "/api/auth/login" && request.method === "POST") return login(request, env);
  if (path === "/api/auth/logout" && request.method === "POST") return logout(request, env);
  if (path === "/api/auth/me" && request.method === "GET") return me(request, env);
  return null;
}

async function register(request, env) {
  const body = await readJSON(request);
  if (!body) return err("Invalid JSON body");

  const username = String(body.username || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");

  if (!isValidUsername(username)) {
    return err("Username must be 3-32 characters: letters, numbers, - or _");
  }
  if (!isEmail(email)) return err("Please enter a valid email address");
  if (password.length < 8) return err("Password must be at least 8 characters");

  const existing = await env.DB.prepare(
    "SELECT id FROM users WHERE email = ? OR username = ?"
  ).bind(email, username).first();
  if (existing) return err("An account with that email or username already exists", 409);

  const { hash, salt } = await hashPassword(password);
  const id = newId();
  const storageLimit = Number(env.DEFAULT_USER_STORAGE_LIMIT || 10737418240);

  // First registered user becomes admin automatically.
  const { count } = await env.DB.prepare("SELECT COUNT(*) as count FROM users").first();
  const role = count === 0 ? "admin" : "user";

  await env.DB.prepare(
    `INSERT INTO users (id, username, email, password_hash, password_salt, role, storage_limit)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, username, email, hash, salt, role, storageLimit).run();

  await logEvent(env, "register", id, null, { username });

  return startSession(env, { id, username, email, role });
}

async function login(request, env) {
  const body = await readJSON(request);
  if (!body) return err("Invalid JSON body");

  const identifier = String(body.identifier || body.email || body.username || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!identifier || !password) return err("Email/username and password are required");

  const user = await env.DB.prepare(
    "SELECT * FROM users WHERE email = ? OR username = ?"
  ).bind(identifier, identifier).first();

  if (!user) return err("Invalid credentials", 401);
  if (user.status === "suspended") return err("This account has been suspended", 403);

  const valid = await verifyPassword(password, user.password_hash, user.password_salt);
  if (!valid) return err("Invalid credentials", 401);

  await env.DB.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?")
    .bind(user.id).run();

  await logEvent(env, "login", user.id, null, {});

  return startSession(env, user);
}

async function logout(request, env) {
  const token = getCookie(request, "session");
  if (token) {
    try {
      const { verifyJWT } = await import("../utils/crypto.js");
      const payload = await verifyJWT(token, env.JWT_SECRET);
      if (payload?.jti) {
        await env.DB.prepare("UPDATE sessions SET revoked = 1 WHERE id = ?").bind(payload.jti).run();
      }
    } catch {
      /* ignore */
    }
  }
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie("session") });
}

async function me(request, env) {
  const user = await getAuthUser(request, env);
  if (!user) return err("Not authenticated", 401);
  return json({ user });
}

async function startSession(env, user) {
  const jti = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  await env.DB.prepare(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)"
  ).bind(jti, user.id, expiresAt).run();

  const token = await signJWT(
    { sub: user.id, role: user.role, jti },
    env.JWT_SECRET,
    SESSION_TTL_SECONDS
  );

  const cookie = setCookie("session", token, { maxAge: SESSION_TTL_SECONDS });

  return json(
    {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        storage_used: user.storage_used || 0,
        storage_limit: user.storage_limit,
      },
    },
    200,
    { "Set-Cookie": cookie }
  );
}
