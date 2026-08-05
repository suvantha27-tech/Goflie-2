// ============================================================
// Shared UI helpers used across dashboard / admin / landing pages
// ============================================================

const UI = {
  formatBytes(bytes) {
    if (!bytes) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = 0, n = Number(bytes);
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  },

  timeAgo(iso) {
    if (!iso) return "";
    const diff = (Date.now() - new Date(iso + "Z").getTime()) / 1000;
    if (diff < 60) return "just now";
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}d ago`;
    return new Date(iso + "Z").toLocaleDateString();
  },

  escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  },

  extIcon(name, mime) {
    const ext = (name.split(".").pop() || "").toLowerCase();
    const imageExts = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];
    const videoExts = ["mp4", "mov", "webm", "mkv", "avi"];
    const audioExts = ["mp3", "wav", "flac", "ogg", "m4a"];
    const archiveExts = ["zip", "rar", "7z", "tar", "gz"];
    const docExts = ["pdf", "doc", "docx", "txt", "md"];

    if (imageExts.includes(ext) || (mime || "").startsWith("image/")) return UI.icons.image;
    if (videoExts.includes(ext) || (mime || "").startsWith("video/")) return UI.icons.video;
    if (audioExts.includes(ext) || (mime || "").startsWith("audio/")) return UI.icons.audio;
    if (archiveExts.includes(ext)) return UI.icons.archive;
    if (docExts.includes(ext)) return UI.icons.doc;
    return UI.icons.file;
  },

  icons: {
    file: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`,
    folder: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`,
    image: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>`,
    video: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="5" width="14" height="14" rx="2"/><path d="M16 10l6-4v12l-6-4"/></svg>`,
    audio: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    archive: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16M12 8h.01M12 12h.01M12 16h.01"/></svg>`,
    doc: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h6"/></svg>`,
  },

  toast(message, type = "info") {
    let stack = document.querySelector(".toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.className = "toast-stack";
      document.body.appendChild(stack);
    }
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  },

  openModal(id) { document.getElementById(id)?.classList.add("open"); },
  closeModal(id) { document.getElementById(id)?.classList.remove("open"); },

  confirmModal({ title, message, confirmLabel = "Delete", danger = true }) {
    return new Promise((resolve) => {
      let overlay = document.getElementById("confirm-modal");
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = "confirm-modal";
        overlay.className = "modal-overlay";
        overlay.innerHTML = `
          <div class="modal">
            <div class="modal-title" id="confirm-title"></div>
            <div class="modal-sub" id="confirm-message"></div>
            <div class="modal-actions">
              <button class="btn" id="confirm-cancel">Cancel</button>
              <button class="btn btn-danger" id="confirm-ok"></button>
            </div>
          </div>`;
        document.body.appendChild(overlay);
      }
      overlay.querySelector("#confirm-title").textContent = title;
      overlay.querySelector("#confirm-message").textContent = message;
      const okBtn = overlay.querySelector("#confirm-ok");
      okBtn.textContent = confirmLabel;
      okBtn.className = danger ? "btn btn-danger" : "btn btn-primary";
      overlay.classList.add("open");

      const cleanup = (result) => {
        overlay.classList.remove("open");
        okBtn.onclick = null;
        overlay.querySelector("#confirm-cancel").onclick = null;
        resolve(result);
      };
      okBtn.onclick = () => cleanup(true);
      overlay.querySelector("#confirm-cancel").onclick = () => cleanup(false);
      overlay.onclick = (e) => { if (e.target === overlay) cleanup(false); };
    });
  },

  triggerDownload(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    if (filename) a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  async copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      UI.toast("Copied to clipboard", "success");
    } catch {
      UI.toast("Couldn't copy — copy it manually", "error");
    }
  },
};

window.UI = UI;
