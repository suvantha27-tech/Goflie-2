// ============================================================
// Admin dashboard
// ============================================================

let editingUserId = null;

init();

async function init() {
  let user;
  try {
    ({ user } = await window.API.me());
  } catch {
    window.location.href = "/login.html";
    return;
  }
  if (user.role !== "admin") {
    window.location.href = "/dashboard.html";
    return;
  }

  document.getElementById("userChip").innerHTML = `
    <div class="avatar">${user.username.slice(0, 2).toUpperCase()}</div>
    <div style="min-width:0;">
      <div class="user-chip-name">${window.UI.escapeHtml(user.username)}</div>
      <div class="user-chip-role">admin</div>
    </div>`;
  document.getElementById("userChip").addEventListener("click", async () => {
    const ok = await window.UI.confirmModal({ title: "Log out?", message: "You'll return to the login screen.", confirmLabel: "Log out", danger: false });
    if (ok) { await window.API.logout(); window.location.href = "/login.html"; }
  });

  document.getElementById("menuToggle").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));

  document.querySelectorAll("[data-tab]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      switchTab(el.dataset.tab);
    });
  });

  let searchDebounce;
  document.getElementById("searchInput").addEventListener("input", (e) => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      if (activeTab === "users") loadUsers(e.target.value.trim());
      else if (activeTab === "files") loadFiles(e.target.value.trim());
    }, 250);
  });

  document.getElementById("saveUserBtn").addEventListener("click", saveUser);
  document.getElementById("deleteUserBtn").addEventListener("click", deleteUser);

  await loadOverview();
}

let activeTab = "overview";
function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll("[data-tab]").forEach((el) => el.classList.toggle("active", el.dataset.tab === tab));
  ["overview", "users", "files"].forEach((t) => document.getElementById(`tab-${t}`).classList.toggle("hidden", t !== tab));
  if (tab === "overview") loadOverview();
  if (tab === "users") loadUsers();
  if (tab === "files") loadFiles();
}

async function loadOverview() {
  try {
    const stats = await window.API.adminStats();
    document.getElementById("statGrid").innerHTML = `
      ${statCard("Total users", stats.userCount)}
      ${statCard("Total files", stats.fileCount)}
      ${statCard("Storage used", window.UI.formatBytes(stats.totalStorage))}
      ${statCard("Total downloads", stats.totalDownloads)}
      ${statCard("Guest uploads", stats.guestFiles)}
      ${statCard("Active share links", stats.activeShares)}
    `;
    renderBarChart("signupsChart", stats.signupsPerDay);
    renderBarChart("uploadsChart", stats.uploadsPerDay);
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

function statCard(label, value) {
  return `<div class="stat-card"><div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`;
}

function renderBarChart(elId, data) {
  const el = document.getElementById(elId);
  if (!data.length) { el.innerHTML = `<div class="page-sub" style="padding-top:40px;">No data yet</div>`; return; }
  const max = Math.max(...data.map((d) => d.count), 1);
  el.innerHTML = data.map((d) => `<div class="bar" style="height:${(d.count / max) * 100}%" data-label="${d.day}: ${d.count}"></div>`).join("");
}

async function loadUsers(search = "") {
  const wrap = document.getElementById("usersTableWrap");
  wrap.innerHTML = `<div class="page-sub">Loading…</div>`;
  try {
    const { users } = await window.API.adminUsers(search);
    if (!users.length) { wrap.innerHTML = `<div class="page-sub">No users found.</div>`; return; }
    wrap.innerHTML = `
      <table class="data-table">
        <thead><tr><th>User</th><th>Email</th><th>Role</th><th>Status</th><th>Storage</th><th>Joined</th><th></th></tr></thead>
        <tbody>
          ${users.map((u) => `
            <tr>
              <td><strong>${window.UI.escapeHtml(u.username)}</strong></td>
              <td>${window.UI.escapeHtml(u.email)}</td>
              <td><span class="badge badge-${u.role}">${u.role}</span></td>
              <td><span class="badge badge-${u.status}">${u.status}</span></td>
              <td class="mono">${window.UI.formatBytes(u.storage_used)} / ${window.UI.formatBytes(u.storage_limit)}</td>
              <td>${window.UI.timeAgo(u.created_at)}</td>
              <td><button class="btn btn-sm" data-edit-user="${u.id}">Manage</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>`;
    users.forEach((u) => {
      document.querySelector(`[data-edit-user="${u.id}"]`).addEventListener("click", () => openEditUser(u));
    });
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

function openEditUser(u) {
  editingUserId = u.id;
  document.getElementById("editUserName").textContent = `${u.username} · ${u.email}`;
  document.getElementById("editUserRole").value = u.role;
  document.getElementById("editUserStatus").value = u.status;
  document.getElementById("editUserLimit").value = (u.storage_limit / 1073741824).toFixed(1);
  window.UI.openModal("editUserModal");
}

async function saveUser() {
  try {
    await window.API.adminUpdateUser(editingUserId, {
      role: document.getElementById("editUserRole").value,
      status: document.getElementById("editUserStatus").value,
      storageLimit: Math.round(Number(document.getElementById("editUserLimit").value) * 1073741824),
    });
    window.UI.closeModal("editUserModal");
    window.UI.toast("User updated", "success");
    loadUsers(document.getElementById("searchInput").value.trim());
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

async function deleteUser() {
  const ok = await window.UI.confirmModal({ title: "Delete this user?", message: "All of their files and folders will be permanently deleted too." });
  if (!ok) return;
  try {
    await window.API.adminDeleteUser(editingUserId);
    window.UI.closeModal("editUserModal");
    window.UI.toast("User deleted", "success");
    loadUsers();
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

async function loadFiles(search = "") {
  const wrap = document.getElementById("filesTableWrap");
  wrap.innerHTML = `<div class="page-sub">Loading…</div>`;
  try {
    const { files } = await window.API.adminFiles(search);
    if (!files.length) { wrap.innerHTML = `<div class="page-sub">No files found.</div>`; return; }
    wrap.innerHTML = `
      <table class="data-table">
        <thead><tr><th>Name</th><th>Owner</th><th>Size</th><th>Downloads</th><th>Uploaded</th><th></th></tr></thead>
        <tbody>
          ${files.map((f) => `
            <tr>
              <td><strong>${window.UI.escapeHtml(f.name)}</strong></td>
              <td>${f.is_guest ? '<span class="badge badge-user">guest</span>' : window.UI.escapeHtml(f.owner || "—")}</td>
              <td class="mono">${window.UI.formatBytes(f.size)}</td>
              <td>${f.download_count}</td>
              <td>${window.UI.timeAgo(f.created_at)}</td>
              <td><button class="btn btn-sm btn-danger" data-del-file="${f.id}">Delete</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>`;
    files.forEach((f) => {
      document.querySelector(`[data-del-file="${f.id}"]`).addEventListener("click", async () => {
        const ok = await window.UI.confirmModal({ title: "Delete this file?", message: `"${f.name}" will be permanently removed from storage.` });
        if (!ok) return;
        try { await window.API.adminDeleteFile(f.id); window.UI.toast("File deleted", "success"); loadFiles(search); }
        catch (e) { window.UI.toast(e.message, "error"); }
      });
    });
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}
