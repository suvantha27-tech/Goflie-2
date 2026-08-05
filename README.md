# Vaultly — Cloud Storage on Cloudflare Workers

A production-ready, Gofile-style file storage & sharing app built entirely on
Cloudflare's edge stack:

- **Cloudflare Workers** — API + routing (vanilla JS, zero framework)
- **D1** — users, folders, files, shares, analytics, sessions
- **R2** — actual file bytes, streamed directly (no buffering, no size limits from the Worker itself)
- **Workers Static Assets** — serves the HTML/CSS/vanilla-JS frontend
- **Cron Trigger** — hourly cleanup of expired guest uploads & share links

No build step, no frontend framework, no npm frontend dependencies — just HTML, CSS and vanilla JS, calling a small JSON API.

## Features

- Email/username + password auth (PBKDF2-SHA256 hashing, HS256 JWT session cookie, server-side session revocation)
- Guest (anonymous) uploads with 24h auto-expiry, no account required
- Dashboard file manager: folders (nested), drag & drop upload with real progress bars, search, rename, move, delete, download
- Share links: optional password, optional expiry, optional download limit, per-file or per-folder
- Admin dashboard: platform stats, user management (roles/suspend/storage limits), global file oversight, 30-day signup/upload charts
- Fully responsive, dark-themed UI

## Project layout

```
gofile-clone/
├── wrangler.toml           # Worker + D1 + R2 + cron config
├── schema.sql               # D1 schema
├── package.json
├── src/
│   ├── index.js              # Worker entry / router / scheduled cleanup
│   ├── middleware/auth.js    # session resolution from JWT cookie
│   ├── utils/                # crypto (PBKDF2/JWT), http helpers, analytics
│   └── routes/                # auth, files, folders, share, admin
└── public/                   # static frontend served via [assets]
    ├── index.html             # landing + guest upload
    ├── login.html / register.html
    ├── dashboard.html          # file manager
    ├── admin.html              # admin dashboard
    ├── s.html                  # public share-link landing page
    ├── css/style.css
    └── js/                     # api.js (fetch client), ui.js, + one script per page
```

## Setup

1. **Install Wrangler & log in**
   ```bash
   npm install
   npx wrangler login
   ```

2. **Create the D1 database**
   ```bash
   npm run db:create
   ```
   Copy the `database_id` it prints into `wrangler.toml` under `[[d1_databases]]`.

3. **Apply the schema**
   ```bash
   npm run db:migrate:local   # for local `wrangler dev`
   npm run db:migrate:remote  # for the deployed database
   ```

4. **Create the R2 bucket**
   ```bash
   npm run r2:create
   ```

5. **Set a real JWT secret** (don't ship the placeholder in `wrangler.toml`)
   ```bash
   npm run secret:jwt
   ```

6. **Run locally**
   ```bash
   npm run dev
   ```
   The first account you register through `/register.html` is automatically
   promoted to `admin`.

7. **Deploy**
   ```bash
   npm run deploy
   ```

## Notes on design decisions

- **Uploads stream directly to R2.** The frontend uses `XMLHttpRequest` with
  a `PUT` request (not `multipart/form-data`) so the browser reports real
  upload progress and the Worker never buffers the whole file in memory —
  it pipes `request.body` straight into `env.BUCKET.put()`.
- **Sessions are JWTs backed by a `sessions` table**, so a "log out" or an
  admin suspension revokes access immediately instead of waiting for token
  expiry.
- **Guest uploads** are anonymous (`user_id IS NULL`), tagged with an opaque
  `guest_owner_token` stored in the browser's `localStorage` so a guest can
  still manage (rename/delete) their own uploads, and are purged by the
  hourly cron job after `GUEST_FILE_TTL_HOURS`.
- **Storage quotas** are enforced per-user (`storage_used` / `storage_limit`
  columns on `users`), checked against `Content-Length` before the R2 write.

## Extending

- Swap PBKDF2 for a WASM bcrypt/Argon2 build if you need stricter password-hashing guarantees.
- Add multipart/resumable uploads if you need files larger than what a single R2 `put()` stream comfortably handles in one request.
- Add email verification / password reset by extending `src/routes/auth.js`.
