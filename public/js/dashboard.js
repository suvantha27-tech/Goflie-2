// ============================================================
// Dashboard: file manager (folders, upload, search, CRUD, share)
// ============================================================

let currentUser = null;
let currentFolderId = null;
let currentView = localStorage.getItem("vaultly_view") || "grid";
let currentSearch = "";
let contextTarget = null; // { type: 'file'|'folder', id, name }

const fileArea = document.getElementById("fileArea");
const breadcrumbsEl = document.getElementById("breadcrumbs");
const itemCountEl = document.getElementById("itemCount");
const contextMenu = document.getElementById("contextMenu");

init();

async function init() {
  try {
    const { user } = await window.API.me();
    currentUser = user;
  } catch {
    window.location.href = "/login.html";
    return;
  }

  renderSidebar();
  bindGlobalEvents();
  await loadFolder(null);
}

function renderSidebar() {
  const tpl = document.getElementById("sidebarNavTemplate");
  const nav = document.getElementById("sidebarNav");
  nav.appendChild(tpl.content.cloneNode(true));
  nav.querySelector('[data-nav="files"]').classList.add("active");
  nav.querySelector('[data-nav="files"]').addEventListener("click", (e) => {
    e.preventDefault();
    document.querySelectorAll(".nav-item").forEach((el) => el.classList.remove("active"));
    nav.querySelector('[data-nav="files"]').classList.add("active");
    document.getElementById("newFolderBtn").classList.remove("hidden");
    document.getElementById("uploadBtn").classList.remove("hidden");
    currentSearch = "";
    document.getElementById("searchInput").value = "";
    loadFolder(null);
  });
  nav.querySelector('[data-nav="shares"]').addEventListener("click", (e) => {
    e.preventDefault();
    showSharesView();
  });
  if (currentUser.role === "admin") {
    document.getElementById("adminNavItem").style.display = "flex";
  }

  const pct = Math.min(100, Math.round((currentUser.storage_used / currentUser.storage_limit) * 100));
  document.getElementById("storageWidget").innerHTML = `
    <div class="storage-label"><span>Storage</span><span>${pct}%</span></div>
    <div class="storage-bar-track"><div class="storage-bar-fill" style="width:${pct}%"></div></div>
    <div class="storage-label"><span>${window.UI.formatBytes(currentUser.storage_used)}</span><span>${window.UI.formatBytes(currentUser.storage_limit)}</span></div>
  `;

  const initials = currentUser.username.slice(0, 2).toUpperCase();
  document.getElementById("userChip").innerHTML = `
    <div class="avatar">${initials}</div>
    <div style="min-width:0;">
      <div class="user-chip-name">${window.UI.escapeHtml(currentUser.username)}</div>
      <div class="user-chip-role">${currentUser.role}</div>
    </div>
  `;
  document.getElementById("userChip").addEventListener("click", async () => {
    const ok = await window.UI.confirmModal({ title: "Log out?", message: "You'll need to log in again to access your files.", confirmLabel: "Log out", danger: false });
    if (ok) { await window.API.logout(); window.location.href = "/login.html"; }
  });
}

function bindGlobalEvents() {
  document.getElementById("menuToggle").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
  });

  const searchInput = document.getElementById("searchInput");
  let searchDebounce;
  searchInput.addEventListener("input", () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      currentSearch = searchInput.value.trim();
      loadFolder(currentFolderId);
    }, 250);
  });

  document.getElementById("viewGridBtn").addEventListener("click", () => setView("grid"));
  document.getElementById("viewListBtn").addEventListener("click", () => setView("list"));
  setView(currentView);

  document.getElementById("uploadBtn").addEventListener("click", () => document.getElementById("fileInput").click());
  document.getElementById("fileInput").addEventListener("change", (e) => {
    if (e.target.files.length) uploadFiles([...e.target.files]);
    e.target.value = "";
  });

  document.getElementById("newFolderBtn").addEventListener("click", () => {
    document.getElementById("folderNameInput").value = "";
    window.UI.openModal("folderModal");
    setTimeout(() => document.getElementById("folderNameInput").focus(), 50);
  });
  document.getElementById("folderConfirmBtn").addEventListener("click", createFolder);

  document.getElementById("renameConfirmBtn").addEventListener("click", confirmRename);
  document.getElementById("moveConfirmBtn").addEventListener("click", confirmMove);
  document.getElementById("shareCreateBtn").addEventListener("click", confirmCreateShare);
  document.getElementById("shareCopyBtn").addEventListener("click", () => {
    window.UI.copyToClipboard(document.getElementById("shareResultUrl").value);
  });

  // Drag & drop anywhere in the content area
  const content = document.querySelector(".content");
  const dropzone = document.getElementById("dropzone");
  let dragCounter = 0;
  content.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragCounter++;
    dropzone.classList.remove("hidden");
  });
  content.addEventListener("dragover", (e) => e.preventDefault());
  content.addEventListener("dragleave", () => {
    dragCounter--;
    if (dragCounter <= 0) { dragCounter = 0; dropzone.classList.add("hidden"); }
  });
  content.addEventListener("drop", (e) => {
    e.preventDefault();
    dragCounter = 0;
    dropzone.classList.add("hidden");
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) uploadFiles(files);
  });

  document.addEventListener("click", (e) => {
    if (!contextMenu.contains(e.target)) contextMenu.classList.remove("open");
  });
}

function setView(view) {
  currentView = view;
  localStorage.setItem("vaultly_view", view);
  document.getElementById("viewGridBtn").classList.toggle("active", view === "grid");
  document.getElementById("viewListBtn").classList.toggle("active", view === "list");
  renderItems(lastFiles, lastFolders);
}

// ---------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------
let lastFiles = [];
let lastFolders = [];

async function loadFolder(folderId) {
  currentFolderId = folderId;
  document.getElementById("pageTitle").textContent = "My Files";
  document.getElementById("pageSub").textContent = "Everything you've uploaded, organized your way";

  try {
    const { files, folders } = await window.API.listFiles({ folderId, search: currentSearch || undefined });
    lastFiles = files;
    lastFolders = folders || [];
    renderItems(lastFiles, lastFolders);
    await renderBreadcrumbs(folderId);
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

async function renderBreadcrumbs(folderId) {
  breadcrumbsEl.innerHTML = "";
  const rootCrumb = document.createElement("a");
  rootCrumb.textContent = "My Files";
  rootCrumb.href = "#";
  rootCrumb.className = folderId ? "" : "current";
  rootCrumb.addEventListener("click", (e) => { e.preventDefault(); loadFolder(null); });
  breadcrumbsEl.appendChild(rootCrumb);

  if (!folderId) return;

  try {
    const { path } = await window.API.folderPath(folderId);
    path.forEach((crumb, i) => {
      const sep = document.createElement("span");
      sep.className = "sep";
      sep.textContent = "/";
      breadcrumbsEl.appendChild(sep);

      const a = document.createElement("a");
      a.textContent = crumb.name;
      a.href = "#";
      if (i === path.length - 1) a.className = "current";
      a.addEventListener("click", (e) => { e.preventDefault(); loadFolder(crumb.id); });
      breadcrumbsEl.appendChild(a);
    });
  } catch { /* ignore */ }
}

function showSharesView() {
  document.querySelectorAll(".nav-item").forEach((el) => el.classList.remove("active"));
  document.querySelector('[data-nav="shares"]').classList.add("active");
  document.getElementById("pageTitle").textContent = "Share Links";
  document.getElementById("pageSub").textContent = "Links you've created to share files and folders";
  breadcrumbsEl.innerHTML = "";
  document.getElementById("newFolderBtn").classList.add("hidden");
  document.getElementById("uploadBtn").classList.add("hidden");

  loadShares();
}

async function loadShares() {
  itemCountEl.textContent = "";
  try {
    const { shares } = await window.API.listShares();
    if (!shares.length) {
      fileArea.innerHTML = emptyState("No share links yet", "Create one from any file's menu.");
      return;
    }
    fileArea.innerHTML = `<div class="file-list">${shares.map(shareRow).join("")}</div>`;
    shares.forEach((s) => {
      document.getElementById(`share-copy-${s.id}`)?.addEventListener("click", () => {
        window.UI.copyToClipboard(`${location.origin}/s.html?token=${s.token}`);
      });
      document.getElementById(`share-revoke-${s.id}`)?.addEventListener("click", async () => {
        const ok = await window.UI.confirmModal({ title: "Revoke this link?", message: "Anyone with the link will lose access immediately." });
        if (!ok) return;
        try { await window.API.revokeShare(s.id); window.UI.toast("Share link revoked", "success"); loadShares(); }
        catch (e) { window.UI.toast(e.message, "error"); }
      });
    });
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

function shareRow(s) {
  const name = s.file_name || s.folder_name || "Untitled";
  const expiry = s.expires_at ? `expires ${window.UI.timeAgo(s.expires_at)}` : "no expiry";
  return `
    <div class="file-list-row" style="cursor:default;">
      <div class="file-list-icon">${window.UI.icons.file}</div>
      <div class="file-list-name">${window.UI.escapeHtml(name)} <span class="mono" style="color:var(--text-faint); font-size:11.5px;">· ${s.download_count} downloads · ${expiry}</span></div>
      <div class="file-list-actions">
        <button class="btn btn-sm" id="share-copy-${s.id}">Copy link</button>
        <button class="btn btn-sm btn-danger" id="share-revoke-${s.id}">Revoke</button>
      </div>
    </div>`;
}

// ---------------------------------------------------------------
// Rendering files/folders
// ---------------------------------------------------------------
function emptyState(title, sub) {
  return `<div class="empty-state">${window.UI.icons.folder}<div class="empty-state-title">${title}</div><div>${sub}</div></div>`;
}

function renderItems(files, folders) {
  itemCountEl.textContent = `${folders.length} folder${folders.length !== 1 ? "s" : ""}, ${files.length} file${files.length !== 1 ? "s" : ""}`;

  if (!files.length && !folders.length) {
    fileArea.innerHTML = emptyState(
      currentSearch ? "No matches found" : "This folder is empty",
      currentSearch ? "Try a different search term." : "Drag files here or click Upload to get started."
    );
    return;
  }

  if (currentView === "grid") {
    fileArea.innerHTML = `<div class="file-grid">
      ${folders.map(folderCard).join("")}
      ${files.map(fileCard).join("")}
    </div>`;
  } else {
    fileArea.innerHTML = `<div class="file-list">
      ${folders.map(folderRow).join("")}
      ${files.map(fileRow).join("")}
    </div>`;
  }

  folders.forEach((f) => {
    const el = document.getElementById(`item-folder-${f.id}`);
    el?.addEventListener("click", () => loadFolder(f.id));
    document.getElementById(`menu-folder-${f.id}`)?.addEventListener("click", (e) => {
      e.stopPropagation();
      openContextMenu(e.currentTarget, { type: "folder", id: f.id, name: f.name });
    });
  });
  files.forEach((f) => {
    const el = document.getElementById(`item-file-${f.id}`);
    el?.addEventListener("click", () => window.UI.triggerDownload(window.API.downloadUrl(f.id), f.name));
    document.getElementById(`menu-file-${f.id}`)?.addEventListener("click", (e) => {
      e.stopPropagation();
      openContextMenu(e.currentTarget, { type: "file", id: f.id, name: f.name });
    });
  });
}

function folderCard(f) {
  return `
    <div class="file-card" id="item-folder-${f.id}">
      <button class="file-card-menu" id="menu-folder-${f.id}">${dotsIcon()}</button>
      <div class="file-card-icon folder">${window.UI.icons.folder}</div>
      <div class="file-card-name">${window.UI.escapeHtml(f.name)}</div>
      <div class="file-card-meta">Folder</div>
    </div>`;
}
function fileCard(f) {
  return `
    <div class="file-card" id="item-file-${f.id}">
      <button class="file-card-menu" id="menu-file-${f.id}">${dotsIcon()}</button>
      <div class="file-card-icon">${window.UI.extIcon(f.name, f.mime_type)}</div>
      <div class="file-card-name">${window.UI.escapeHtml(f.name)}</div>
      <div class="file-card-meta">${window.UI.formatBytes(f.size)} · ${window.UI.timeAgo(f.created_at)}</div>
    </div>`;
}
function folderRow(f) {
  return `
    <div class="file-list-row" id="item-folder-${f.id}">
      <div class="file-list-icon folder">${window.UI.icons.folder}</div>
      <div class="file-list-name">${window.UI.escapeHtml(f.name)}</div>
      <div class="file-list-size">—</div>
      <div class="file-list-date">Folder</div>
      <div class="file-list-actions">
        <button class="btn btn-icon btn-sm" id="menu-folder-${f.id}">${dotsIcon()}</button>
      </div>
    </div>`;
}
function fileRow(f) {
  return `
    <div class="file-list-row" id="item-file-${f.id}">
      <div class="file-list-icon">${window.UI.extIcon(f.name, f.mime_type)}</div>
      <div class="file-list-name">${window.UI.escapeHtml(f.name)}</div>
      <div class="file-list-size mono">${window.UI.formatBytes(f.size)}</div>
      <div class="file-list-date">${window.UI.timeAgo(f.created_at)}</div>
      <div class="file-list-actions">
        <button class="btn btn-icon btn-sm" id="menu-file-${f.id}">${dotsIcon()}</button>
      </div>
    </div>`;
}
function dotsIcon() {
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/></svg>`;
}

// ---------------------------------------------------------------
// Context menu
// ---------------------------------------------------------------
function openContextMenu(anchor, target) {
  contextTarget = target;
  const isFile = target.type === "file";
  contextMenu.innerHTML = `
    ${isFile ? `<div class="dropdown-item" data-action="download">${window.UI.icons.file} Download</div>` : `<div class="dropdown-item" data-action="open">${window.UI.icons.folder} Open</div>`}
    <div class="dropdown-item" data-action="rename">${renameIcon()} Rename</div>
    <div class="dropdown-item" data-action="move">${moveIcon()} Move to…</div>
    ${isFile ? `<div class="dropdown-item" data-action="share">${shareIcon()} Get share link</div>` : ""}
    <div class="dropdown-item danger" data-action="delete">${trashIcon()} Delete</div>
  `;
  const rect = anchor.getBoundingClientRect();
  contextMenu.style.top = `${rect.bottom + window.scrollY + 4}px`;
  contextMenu.style.left = `${Math.min(rect.left + window.scrollX, window.innerWidth - 190)}px`;
  contextMenu.classList.add("open");

  contextMenu.querySelectorAll(".dropdown-item").forEach((item) => {
    item.addEventListener("click", () => {
      contextMenu.classList.remove("open");
      handleContextAction(item.dataset.action);
    });
  });
}

function renameIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>`; }
function moveIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 9l7-6 7 6M12 3v14M5 21h14"/></svg>`; }
function shareIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.6l6.8-3.2M8.6 13.4l6.8 3.2"/></svg>`; }
function trashIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6"/></svg>`; }

async function handleContextAction(action) {
  const { type, id, name } = contextTarget;
  if (action === "open") return loadFolder(id);
  if (action === "download") return window.UI.triggerDownload(window.API.downloadUrl(id), name);

  if (action === "rename") {
    document.getElementById("renameInput").value = name;
    window.UI.openModal("renameModal");
    setTimeout(() => document.getElementById("renameInput").select(), 50);
    return;
  }

  if (action === "move") {
    await openMoveModal();
    return;
  }

  if (action === "share") {
    document.getElementById("sharePassword").value = "";
    document.getElementById("shareExpiry").value = "";
    document.getElementById("shareLimit").value = "";
    document.getElementById("shareResult").classList.add("hidden");
    window.UI.openModal("shareModal");
    return;
  }

  if (action === "delete") {
    const ok = await window.UI.confirmModal({
      title: `Delete ${type === "folder" ? "folder" : "file"}?`,
      message: type === "folder"
        ? `"${name}" and everything inside it will be permanently deleted.`
        : `"${name}" will be permanently deleted.`,
    });
    if (!ok) return;
    try {
      if (type === "folder") await window.API.deleteFolder(id);
      else await window.API.deleteFile(id);
      window.UI.toast("Deleted", "success");
      loadFolder(currentFolderId);
    } catch (e) {
      window.UI.toast(e.message, "error");
    }
  }
}

async function confirmRename() {
  const newName = document.getElementById("renameInput").value.trim();
  if (!newName) return;
  try {
    if (contextTarget.type === "folder") await window.API.renameFolder(contextTarget.id, newName);
    else await window.API.renameFile(contextTarget.id, newName);
    window.UI.closeModal("renameModal");
    window.UI.toast("Renamed", "success");
    loadFolder(currentFolderId);
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

async function openMoveModal() {
  const list = document.getElementById("moveFolderList");
  list.innerHTML = `<div class="page-sub">Loading…</div>`;
  window.UI.openModal("moveModal");
  try {
    const { folders } = await window.API.listFolders();
    const options = [{ id: null, name: "My Files (root)" }, ...folders.filter((f) => f.id !== contextTarget.id)];
    let selected = null;
    list.innerHTML = options.map((f) => `
      <div class="dropdown-item move-option" data-id="${f.id || ""}" style="border-radius:6px;">${window.UI.icons.folder} ${window.UI.escapeHtml(f.name)}</div>
    `).join("");
    list.querySelectorAll(".move-option").forEach((el) => {
      el.addEventListener("click", () => {
        list.querySelectorAll(".move-option").forEach((o) => o.style.background = "");
        el.style.background = "var(--surface-hover)";
        selected = el.dataset.id || null;
        list.dataset.selected = selected || "";
      });
    });
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

async function confirmMove() {
  const list = document.getElementById("moveFolderList");
  const folderId = list.dataset.selected || null;
  try {
    if (contextTarget.type === "folder") await window.API.moveFolder(contextTarget.id, folderId);
    else await window.API.moveFile(contextTarget.id, folderId);
    window.UI.closeModal("moveModal");
    window.UI.toast("Moved", "success");
    loadFolder(currentFolderId);
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

async function confirmCreateShare() {
  try {
    const payload = { fileId: contextTarget.id };
    const password = document.getElementById("sharePassword").value;
    const expiry = document.getElementById("shareExpiry").value;
    const limit = document.getElementById("shareLimit").value;
    if (password) payload.password = password;
    if (expiry) payload.expiresInHours = Number(expiry);
    if (limit) payload.downloadLimit = Number(limit);

    const { share } = await window.API.createShare(payload);
    const url = `${location.origin}/s.html?token=${share.token}`;
    document.getElementById("shareResultUrl").value = url;
    document.getElementById("shareResult").classList.remove("hidden");
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

async function createFolder() {
  const name = document.getElementById("folderNameInput").value.trim();
  if (!name) return;
  try {
    await window.API.createFolder(name, currentFolderId);
    window.UI.closeModal("folderModal");
    window.UI.toast("Folder created", "success");
    loadFolder(currentFolderId);
  } catch (e) {
    window.UI.toast(e.message, "error");
  }
}

// ---------------------------------------------------------------
// Upload
// ---------------------------------------------------------------
async function uploadFiles(files) {
  const queue = document.getElementById("uploadQueue");
  for (const file of files) {
    const row = document.createElement("div");
    row.className = "upload-row";
    row.innerHTML = `
      <div class="upload-row-icon">${window.UI.extIcon(file.name, file.type)}</div>
      <div class="upload-row-info">
        <div class="upload-row-name">${window.UI.escapeHtml(file.name)}</div>
        <div class="upload-row-meta">${window.UI.formatBytes(file.size)}</div>
        <div class="progress-track"><div class="progress-fill" style="width:0%"></div></div>
      </div>
      <div class="upload-row-status">0%</div>
    `;
    queue.appendChild(row);
    const fill = row.querySelector(".progress-fill");
    const status = row.querySelector(".upload-row-status");

    try {
      await window.API.uploadFile(file, {
        folderId: currentFolderId,
        onProgress: (p) => { fill.style.width = `${Math.round(p * 100)}%`; status.textContent = `${Math.round(p * 100)}%`; },
      });
      fill.style.width = "100%";
      status.textContent = "Done";
      status.classList.add("done");
      setTimeout(() => row.remove(), 2500);
    } catch (e) {
      status.textContent = "Failed";
      status.classList.add("error");
      window.UI.toast(`${file.name}: ${e.message}`, "error");
    }
  }
  loadFolder(currentFolderId);
  try {
    const { user } = await window.API.me();
    currentUser = user;
    const pct = Math.min(100, Math.round((currentUser.storage_used / currentUser.storage_limit) * 100));
    const widget = document.getElementById("storageWidget");
    if (widget) {
      widget.innerHTML = `
        <div class="storage-label"><span>Storage</span><span>${pct}%</span></div>
        <div class="storage-bar-track"><div class="storage-bar-fill" style="width:${pct}%"></div></div>
        <div class="storage-label"><span>${window.UI.formatBytes(currentUser.storage_used)}</span><span>${window.UI.formatBytes(currentUser.storage_limit)}</span></div>
      `;
    }
  } catch { /* ignore */ }
}
