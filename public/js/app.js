// ============================================================
// Landing page: anonymous / guest drag-and-drop upload
// ============================================================

const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("fileInput");
const uploadQueue = document.getElementById("uploadQueue");
const guestLinkBox = document.getElementById("guestLinkBox");
const guestLinkList = document.getElementById("guestLinkList");

const GUEST_TOKEN_KEY = "vaultly_guest_token";

["dragenter", "dragover"].forEach((evt) =>
  dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add("dragover"); })
);
["dragleave", "drop"].forEach((evt) =>
  dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove("dragover"); })
);
dropzone.addEventListener("drop", (e) => {
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) handleFiles(files);
});
dropzone.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  if (fileInput.files.length) handleFiles([...fileInput.files]);
  fileInput.value = "";
});

async function handleFiles(files) {
  for (const file of files) {
    const row = buildRow(file);
    uploadQueue.appendChild(row.el);
    try {
      const result = await UI ? window.API.uploadFile(file, {
        onProgress: (p) => row.setProgress(p),
      }) : null;
      row.setDone();
      if (result?.guestToken) {
        localStorage.setItem(GUEST_TOKEN_KEY, result.guestToken);
      }
      addShareableLink(result.file, result.guestToken);
    } catch (e) {
      row.setError(e.message);
      window.UI.toast(e.message, "error");
    }
  }
}

function buildRow(file) {
  const el = document.createElement("div");
  el.className = "upload-row";
  el.innerHTML = `
    <div class="upload-row-icon">${window.UI.extIcon(file.name, file.type)}</div>
    <div class="upload-row-info">
      <div class="upload-row-name">${window.UI.escapeHtml(file.name)}</div>
      <div class="upload-row-meta">${window.UI.formatBytes(file.size)}</div>
      <div class="progress-track"><div class="progress-fill" style="width:0%"></div></div>
    </div>
    <div class="upload-row-status">0%</div>
  `;
  const fill = el.querySelector(".progress-fill");
  const status = el.querySelector(".upload-row-status");
  return {
    el,
    setProgress(p) {
      fill.style.width = `${Math.round(p * 100)}%`;
      status.textContent = `${Math.round(p * 100)}%`;
    },
    setDone() {
      fill.style.width = "100%";
      status.textContent = "Done";
      status.classList.add("done");
    },
    setError(msg) {
      status.textContent = "Failed";
      status.classList.add("error");
    },
  };
}

function addShareableLink(file, guestToken) {
  guestLinkBox.classList.add("show");
  const row = document.createElement("div");
  row.className = "guest-link-row";
  const downloadUrl = `${location.origin}${window.API.downloadUrl(file.id, guestToken)}`;
  row.innerHTML = `
    <input class="input mono" readonly value="${downloadUrl}" />
    <button class="btn btn-sm">Copy</button>
    <button class="btn btn-sm btn-primary">Share link</button>
  `;
  const [input, copyBtn, shareBtn] = row.querySelectorAll("input, button");
  copyBtn.addEventListener("click", () => window.UI.copyToClipboard(downloadUrl));
  shareBtn.addEventListener("click", async () => {
    try {
      const { share } = await window.API.createShare({ fileId: file.id });
      const shareUrl = `${location.origin}/s.html?token=${share.token}`;
      window.UI.copyToClipboard(shareUrl);
    } catch (e) {
      window.UI.toast("Sign up to create trackable share links for guest files", "error");
    }
  });
  guestLinkList.appendChild(row);
}
