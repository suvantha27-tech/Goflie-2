-- ============================================================
-- Gofile-Clone D1 Schema
-- Apply with: wrangler d1 execute gofile-db --file=./schema.sql
-- ============================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  username        TEXT UNIQUE NOT NULL,
  email           TEXT UNIQUE NOT NULL,
  password_hash   TEXT NOT NULL,
  password_salt   TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'user',      -- 'user' | 'admin'
  storage_used    INTEGER NOT NULL DEFAULT 0,
  storage_limit   INTEGER NOT NULL DEFAULT 10737418240,
  status          TEXT NOT NULL DEFAULT 'active',     -- 'active' | 'suspended'
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at   TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

-- ---------------------------------------------------------------
-- Folders (self-referencing tree, NULL parent_id = root)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS folders (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id   TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_folders_user ON folders(user_id);
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);

-- ---------------------------------------------------------------
-- Files
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS files (
  id              TEXT PRIMARY KEY,
  user_id         TEXT REFERENCES users(id) ON DELETE CASCADE, -- NULL for guest uploads
  folder_id       TEXT REFERENCES folders(id) ON DELETE CASCADE, -- NULL = root
  name            TEXT NOT NULL,
  size            INTEGER NOT NULL DEFAULT 0,
  mime_type       TEXT NOT NULL DEFAULT 'application/octet-stream',
  r2_key          TEXT NOT NULL UNIQUE,
  is_guest        INTEGER NOT NULL DEFAULT 0,       -- 1 = anonymous upload
  guest_owner_token TEXT,                            -- opaque token so a guest can manage own uploads
  download_count  INTEGER NOT NULL DEFAULT 0,
  expires_at      TEXT,                              -- guest uploads auto-expire
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_files_user ON files(user_id);
CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder_id);
CREATE INDEX IF NOT EXISTS idx_files_name ON files(name);
CREATE INDEX IF NOT EXISTS idx_files_expires ON files(expires_at);

-- ---------------------------------------------------------------
-- Share links
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shares (
  id              TEXT PRIMARY KEY,
  token           TEXT UNIQUE NOT NULL,
  file_id         TEXT REFERENCES files(id) ON DELETE CASCADE,
  folder_id       TEXT REFERENCES folders(id) ON DELETE CASCADE,
  created_by      TEXT REFERENCES users(id) ON DELETE CASCADE,
  password_hash   TEXT,                     -- optional password protection
  password_salt   TEXT,
  expires_at      TEXT,                     -- optional expiry
  download_limit  INTEGER,                  -- optional max downloads
  download_count  INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_shares_token ON shares(token);
CREATE INDEX IF NOT EXISTS idx_shares_file ON shares(file_id);

-- ---------------------------------------------------------------
-- Analytics events (downloads, uploads, logins, views)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS analytics_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type  TEXT NOT NULL,     -- 'upload' | 'download' | 'login' | 'register' | 'share_view' | 'delete'
  user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  file_id     TEXT,
  meta        TEXT,              -- JSON blob for extra context
  ip_hash     TEXT,              -- hashed IP for coarse geo/abuse stats (not raw IP)
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_analytics_type ON analytics_events(event_type);
CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events(created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_user ON analytics_events(user_id);

-- ---------------------------------------------------------------
-- Sessions (allows server-side revocation of JWT-issued sessions)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,     -- jti embedded in the JWT
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT NOT NULL,
  revoked     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
