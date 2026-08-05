import { sha256Hex } from "./crypto.js";

export async function logEvent(env, eventType, userId, fileId, meta = {}, request = null) {
  try {
    let ipHash = null;
    if (request) {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      ipHash = await sha256Hex(ip + (env.JWT_SECRET || "salt"));
    }
    await env.DB.prepare(
      `INSERT INTO analytics_events (event_type, user_id, file_id, meta, ip_hash) VALUES (?, ?, ?, ?, ?)`
    ).bind(eventType, userId || null, fileId || null, JSON.stringify(meta || {}), ipHash).run();
  } catch (e) {
    // Analytics failures should never break the primary request.
    console.error("logEvent failed", e);
  }
}
