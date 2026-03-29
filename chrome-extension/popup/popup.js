const apiKeyInput = document.getElementById("apiKey");
const languageSelect = document.getElementById("language");
const chunkDurationSelect = document.getElementById("chunkDuration");
const modeSelect = document.getElementById("transcriptionMode");
const localServerUrlInput = document.getElementById("localServerUrl");
const testConnectionBtn = document.getElementById("testConnectionBtn");
const connectionStatusEl = document.getElementById("connectionStatus");
const downloadModelBtn = document.getElementById("downloadModelBtn");
const downloadStatusEl = document.getElementById("downloadStatus");
const hfTokenInput = document.getElementById("hfToken");
const apiSection = document.getElementById("apiSection");
const localSection = document.getElementById("localSection");
const saveBtn = document.getElementById("saveBtn");
const micPermBtn = document.getElementById("micPermBtn");
const statusEl = document.getElementById("status");

// Toggle sections based on mode
function updateSections() {
  const isLocal = modeSelect.value === "local";
  apiSection.classList.toggle("hidden", isLocal);
  localSection.classList.toggle("hidden", !isLocal);
}

modeSelect.addEventListener("change", updateSections);

// Load saved settings
chrome.storage.local.get(
  ["apiKey", "language", "chunkDuration", "transcriptionMode", "localServerUrl", "hfToken"],
  (data) => {
    if (data.apiKey) apiKeyInput.value = data.apiKey;
    if (data.language) languageSelect.value = data.language;
    if (data.chunkDuration) chunkDurationSelect.value = String(data.chunkDuration);
    if (data.transcriptionMode) modeSelect.value = data.transcriptionMode;
    if (data.localServerUrl) localServerUrlInput.value = data.localServerUrl;
    if (data.hfToken) hfTokenInput.value = data.hfToken;
    updateSections();
  }
);

// Open the permissions page in a new tab so Chrome can show the mic prompt
micPermBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("permissions.html") });
});

// Update download button state based on model status
function updateDownloadBtn(modelStatus) {
  if (modelStatus === "ready") {
    downloadModelBtn.disabled = true;
    downloadModelBtn.textContent = "Model Ready";
    downloadStatusEl.textContent = "Model loaded and ready to use.";
    downloadStatusEl.className = "connection-status connected";
  } else if (modelStatus === "downloading") {
    downloadModelBtn.disabled = true;
    downloadModelBtn.textContent = "Downloading…";
    downloadStatusEl.textContent = "Download in progress, please wait…";
    downloadStatusEl.className = "connection-status connecting";
  } else {
    downloadModelBtn.disabled = false;
    downloadModelBtn.textContent = "Download Model (~4 GB)";
    downloadStatusEl.textContent = "";
    downloadStatusEl.className = "connection-status";
  }
}

// Test connection to local server
testConnectionBtn.addEventListener("click", async () => {
  const url = localServerUrlInput.value.trim() || "http://localhost:8765";
  connectionStatusEl.textContent = "Connecting…";
  connectionStatusEl.className = "connection-status connecting";

  try {
    const resp = await fetch(`${url}/health`, { method: "GET" });
    if (resp.ok) {
      const data = await resp.json();
      connectionStatusEl.textContent = `Connected — ${data.device} (${data.model})`;
      connectionStatusEl.className = "connection-status connected";
      updateDownloadBtn(data.model_status);
    } else {
      connectionStatusEl.textContent = `Server error (${resp.status})`;
      connectionStatusEl.className = "connection-status disconnected";
      updateDownloadBtn("not_downloaded");
    }
  } catch {
    connectionStatusEl.textContent = "Server not reachable";
    connectionStatusEl.className = "connection-status disconnected";
    updateDownloadBtn("not_downloaded");
  }
});

// Download model
downloadModelBtn.addEventListener("click", async () => {
  const url = localServerUrlInput.value.trim() || "http://localhost:8765";
  updateDownloadBtn("downloading");

  try {
    const body = new FormData();
    const token = hfTokenInput.value.trim();
    if (token) body.append("hf_token", token);
    const resp = await fetch(`${url}/v1/model/download`, { method: "POST", body });
    const data = await resp.json();
    if (resp.ok) {
      updateDownloadBtn("ready");
    } else {
      updateDownloadBtn("error");
      downloadStatusEl.textContent = `Error: ${data.detail || "Download failed"}`;
      downloadStatusEl.className = "connection-status disconnected";
    }
  } catch {
    updateDownloadBtn("error");
    downloadStatusEl.textContent = "Server not reachable. Start the server first.";
    downloadStatusEl.className = "connection-status disconnected";
  }
});

saveBtn.addEventListener("click", () => {
  const apiKey = apiKeyInput.value.trim();
  const language = languageSelect.value;
  const chunkDuration = parseInt(chunkDurationSelect.value, 10);
  const transcriptionMode = modeSelect.value;
  const localServerUrl = localServerUrlInput.value.trim() || "http://localhost:8765";
  const hfToken = hfTokenInput.value.trim();

  if (transcriptionMode === "api" && !apiKey) {
    statusEl.textContent = "API key is required for Cloud API mode.";
    statusEl.className = "status error";
    return;
  }

  chrome.storage.local.set(
    { apiKey, language, chunkDuration, transcriptionMode, localServerUrl, hfToken },
    () => {
      statusEl.textContent = "Settings saved!";
      statusEl.className = "status";
      setTimeout(() => {
        statusEl.textContent = "";
      }, 2000);
    }
  );
});
