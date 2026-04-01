// popup.js
// Manages extension ON/OFF and stores Groq API key.

const STORAGE_KEYS = {
  enabled: "uaa_enabled",
  apiKey: "uaa_groq_api_key"
};

const enabledToggle = document.getElementById("enabledToggle");
const apiKeyInput = document.getElementById("apiKey");
const saveBtn = document.getElementById("saveBtn");
const statusEl = document.getElementById("status");

function setStatus(text, ok = true) {
  statusEl.textContent = text;
  statusEl.style.color = ok ? "#065f46" : "#b91c1c";
}

async function loadSettings() {
  try {
    const data = await chrome.storage.local.get([
      STORAGE_KEYS.enabled,
      STORAGE_KEYS.apiKey
    ]);

    const enabled = data[STORAGE_KEYS.enabled];
    enabledToggle.checked = enabled !== false; // default ON

    apiKeyInput.value = data[STORAGE_KEYS.apiKey] || "";
  } catch (e) {
    setStatus(e?.message || String(e), false);
  }
}

async function saveSettings() {
  saveBtn.disabled = true;
  setStatus("Saving...");

  const enabled = enabledToggle.checked;
  const apiKey = (apiKeyInput.value || "").trim();

  try {
    await chrome.storage.local.set({
      [STORAGE_KEYS.enabled]: enabled,
      [STORAGE_KEYS.apiKey]: apiKey
    });

    setStatus("Saved.");
  } catch (e) {
    setStatus(e?.message || String(e), false);
  } finally {
    saveBtn.disabled = false;
  }
}

enabledToggle.addEventListener("change", () => {
  // Save immediately on toggle.
  saveSettings().catch((e) => setStatus(e?.message || String(e), false));
});

saveBtn.addEventListener("click", () => {
  saveSettings().catch((e) => setStatus(e?.message || String(e), false));
});

loadSettings().catch((e) => setStatus(e?.message || String(e), false));
