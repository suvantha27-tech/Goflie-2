// ============================================================
// Thin fetch wrapper for the Gofile-clone API.
// All requests include credentials so the httpOnly session
// cookie is sent automatically.
// ============================================================

const API = {
  async request(method, path, body) {
    const res = await fetch(path, {
      method,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { /* no body */ }
    if (!res.ok) {
      const message = (data && data.error) || `Request failed (${res.status})`;
      const e = new Error(message);
      e.status = res.status;
      throw e;
    }
    return data;
  },

  get(path) { return this.request("GET", path); },
  post(path, body) { return this.request("POST", path, body || {}); },
  patch(path, body) { return this.request("PATCH", path, body || {}); },
  del(path) { return this.request("DELETE", path); },

  // ---- Auth ----
  register(payload) { return this.post("/api/auth/register", payload); },
  login(payload) { return this.post("/api/auth/login", payload); },
  logout() { return this.post("/api/auth/logout"); },
  me() { return this.get("/api/auth/me"); },

  // ---- Files ----
  listFiles({ folderId, search, guestToken } = {}) {
    const params = new URLSearchParams();
    if (folderId) params.set("folderId", folderId);
    if (search) params.set("search", search);
    if (guestToken) params.set("guestToken", guestToken);
    return this.get(`/api/files?${params.toString()}`);
  },
  getFile(id) { return this.get(`/api/files/${id}`); },
  renameFile(id, name) { return this.patch(`/api/files/${id}`, { name }); },
  moveFile(id, folderId, guestToken) { return this.patch(`/api/files/${id}`, { folderId, guestToken }); },
  deleteFile(id, guestToken) {
    const q = guestToken ? `?guestToken=${encodeURIComponent(guestToken)}` : "";
    return this.del(`/api/files/${id}${q}`);
  },
  downloadUrl(id, guestToken) {
    const q = guestToken ? `?guestToken=${encodeURIComponent(guestToken)}` : "";
    return `/api/files/${id}/download${q}`;
  },

  // ---- Upload (XHR so we get real progress events) ----
  uploadFile(file, { folderId, onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const params = new URLSearchParams({ filename: file.name });
      if (folderId) params.set("folderId", folderId);

      const xhr = new XMLHttpRequest();
      xhr.open("PUT", `/api/upload?${params.toString()}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new Error(data.error || "Upload failed"));
        } catch {
          reject(new Error("Upload failed"));
        }
      };
      xhr.onerror = () => reject(new Error("Network error during upload"));
      xhr.send(file);
    });
  },

  // ---- Folders ----
  listFolders() { return this.get("/api/folders"); },
  createFolder(name, parentId) { return this.post("/api/folders", { name, parentId }); },
  renameFolder(id, name) { return this.patch(`/api/folders/${id}`, { name }); },
  moveFolder(id, parentId) { return this.patch(`/api/folders/${id}`, { parentId }); },
  deleteFolder(id) { return this.del(`/api/folders/${id}`); },
  folderPath(id) { return this.get(`/api/folders/${id}/path`); },

  // ---- Shares ----
  createShare(payload) { return this.post("/api/shares", payload); },
  listShares() { return this.get("/api/shares"); },
  revokeShare(id) { return this.del(`/api/shares/${id}`); },
  getShare(token) { return this.get(`/api/s/${token}`); },
  downloadShare(token, payload) { return this.post(`/api/s/${token}/download`, payload); },

  // ---- Admin ----
  adminStats() { return this.get("/api/admin/stats"); },
  adminUsers(search, page) { return this.get(`/api/admin/users?search=${encodeURIComponent(search || "")}&page=${page || 1}`); },
  adminUpdateUser(id, payload) { return this.patch(`/api/admin/users/${id}`, payload); },
  adminDeleteUser(id) { return this.del(`/api/admin/users/${id}`); },
  adminFiles(search, page) { return this.get(`/api/admin/files?search=${encodeURIComponent(search || "")}&page=${page || 1}`); },
  adminDeleteFile(id) { return this.del(`/api/admin/files/${id}`); },
  adminAnalytics(type) { return this.get(`/api/admin/analytics${type ? `?type=${type}` : ""}`); },
};

window.API = API;
