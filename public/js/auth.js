// ============================================================
// Handles both login.html and register.html forms
// ============================================================

function showError(message) {
  const el = document.getElementById("formError");
  el.textContent = message;
  el.classList.add("show");
}
function hideError() {
  const el = document.getElementById("formError");
  el.classList.remove("show");
}
function setLoading(btn, loading, label) {
  btn.disabled = loading;
  btn.innerHTML = loading ? `<span class="spinner"></span>` : label;
}

const loginForm = document.getElementById("loginForm");
if (loginForm) {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideError();
    const btn = document.getElementById("submitBtn");
    setLoading(btn, true, "Log in");
    try {
      await window.API.login({
        identifier: document.getElementById("identifier").value.trim(),
        password: document.getElementById("password").value,
      });
      window.location.href = "/dashboard.html";
    } catch (err) {
      showError(err.message);
      setLoading(btn, false, "Log in");
    }
  });
}

const registerForm = document.getElementById("registerForm");
if (registerForm) {
  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideError();
    const btn = document.getElementById("submitBtn");
    setLoading(btn, true, "Create account");
    try {
      await window.API.register({
        username: document.getElementById("username").value.trim(),
        email: document.getElementById("email").value.trim(),
        password: document.getElementById("password").value,
      });
      window.location.href = "/dashboard.html";
    } catch (err) {
      showError(err.message);
      setLoading(btn, false, "Create account");
    }
  });
}
