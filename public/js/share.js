// ============================================================
// Public share landing page (/s.html?token=...)
// ============================================================

const root = document.getElementById("shareRoot");
const token = new URLSearchParams(location.search).get("token");

init();

async function init() {
  if (!token) {
    renderError("No share token provided", "Check that you copied the full link.");
    return;
  }
  try {
    const data = await window.API.getShare(token);
    if (data.type === "file") renderFile(data);
    else renderFolder(data);
  } catch (e) {
    renderError("This link isn't available", e.message);
  }
}

function renderError(title, message) {
  root.innerHTML = `
    <div class="share-card">
      <div class="share-file-icon">${window.UI.icons.file}</div>
      <h2>${title}</h2>
      <p class="page-sub mt-8">${window.UI.escapeHtml(message)}</p>
    </div>`;
}

function renderFile({ file, requiresPassword }) {
  root.innerHTML = `
    <div class="share-card">
      <div class="share-file-icon">${window.UI.extIcon(file.name, file.mime_type)}</div>
      <h2>${window.UI.escapeHtml(file.name)}</h2>
      <p class="page-sub mt-8">${window.UI.formatBytes(file.size)}</p>

      ${requiresPassword ? `
        <div class="field mt-24" style="text-align:left;">
          <label>This file is password protected</label>
          <input class="input" id="sharePwInput" type="password" placeholder="Enter password" />
        </div>
      ` : ""}

      <button class="btn btn-primary btn-block mt-16" id="downloadBtn">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v12M6 12l6 6 6-6"/><path d="M4 20h16"/></svg>
        Download
      </button>
      <div class="form-error" id="shareErr"></div>
    </div>`;

  document.getElementById("downloadBtn").addEventListener("click", async () => {
    const btn = document.getElementById("downloadBtn");
    const errEl = document.getElementById("shareErr");
    errEl.classList.remove("show");
    const password = document.getElementById("sharePwInput")?.value;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span>`;
    try {
      const res = await fetch(`/api/s/${token}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId: file.id, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Download failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.UI.triggerDownload(url, file.name);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e) {
      errEl.textContent = e.message;
      errEl.classList.add("show");
    } finally {
      btn.disabled = false;
      btn.innerHTML = `Download`;
    }
  });
}

function renderFolder({ folder, files, requiresPassword }) {
  root.innerHTML = `
    <div class="share-card" style="max-width:560px;">
      <div class="share-file-icon">${window.UI.icons.folder}</div>
      <h2>${window.UI.escapeHtml(folder.name)}</h2>
      <p class="page-sub mt-8">${files.length} file${files.length !== 1 ? "s" : ""}</p>

      ${requiresPassword ? `
        <div class="field mt-24" style="text-align:left;">
          <label>This folder is password protected</label>
          <input class="input" id="sharePwInput" type="password" placeholder="Enter password" />
        </div>
      ` : ""}

      <div class="file-list mt-16" style="text-align:left;">
        ${files.map((f) => `
          <div class="file-list-row" data-file-id="${f.id}">
            <div class="file-list-icon">${window.UI.extIcon(f.name, f.mime_type)}</div>
            <div class="file-list-name">${window.UI.escapeHtml(f.name)}</div>
            <div class="file-list-size mono">${window.UI.formatBytes(f.size)}</div>
          </div>
        `).join("")}
      </div>
      <div class="form-error" id="shareErr"></div>
    </div>`;

  root.querySelectorAll("[data-file-id]").forEach((row) => {
    row.addEventListener("click", () => downloadFolderFile(row.dataset.fileId, files));
  });
}

async function downloadFolderFile(fileId, files) {
  const errEl = document.getElementById("shareErr");
  errEl.classList.remove("show");
  const password = document.getElementById("sharePwInput")?.value;
  const file = files.find((f) => f.id === fileId);
  try {
    const res = await fetch(`/api/s/${token}/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileId, password }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Download failed");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    window.UI.triggerDownload(url, file?.name || "download");
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.add("show");
  }
}
