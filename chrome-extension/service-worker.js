// Service Worker: coordinates audio capture, API calls, and text insertion.

const COHERE_API_URL =
  "https://api.cohere.ai/compatibility/v1/audio/transcriptions";
const COHERE_MODEL = "cohere-transcribe-03-2026";

let recording = false;
let activeTabId = null;
let previousTranscript = "";
let processingQueue = Promise.resolve();
let keepAliveInterval = null;

// ---------------------------------------------------------------------------
// Offscreen document management
// ---------------------------------------------------------------------------

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  if (contexts.length === 0) {
    await chrome.offscreen.createDocument({
      url: "offscreen/offscreen.html",
      reasons: ["USER_MEDIA"],
      justification: "Audio capture with MediaRecorder for transcription",
    });
  }
}

async function closeOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  if (contexts.length > 0) {
    await chrome.offscreen.closeDocument();
  }
}

// ---------------------------------------------------------------------------
// Settings helpers
// ---------------------------------------------------------------------------

async function getSettings() {
  const defaults = {
    apiKey: "",
    language: "en",
    chunkDuration: 1,
    transcriptionMode: "api",
    localServerUrl: "http://localhost:8765",
  };
  const stored = await chrome.storage.local.get(Object.keys(defaults));
  return { ...defaults, ...stored };
}

// ---------------------------------------------------------------------------
// Cohere API call
// ---------------------------------------------------------------------------

async function transcribeAudio(audioBuffer, language) {
  const { apiKey, transcriptionMode, localServerUrl } = await getSettings();
  const isLocal = transcriptionMode === "local";

  if (!isLocal && !apiKey) {
    throw new Error("API key not configured. Open the extension popup to set it.");
  }

  const url = isLocal
    ? `${localServerUrl}/v1/audio/transcriptions`
    : COHERE_API_URL;

  const blob = new Blob([audioBuffer], { type: "audio/wav" });
  const formData = new FormData();
  formData.append("model", COHERE_MODEL);
  formData.append("language", language);
  formData.append("file", blob, "audio.wav");

  const headers = { Accept: "application/json" };
  if (!isLocal) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }

  let resp;
  try {
    resp = await fetch(url, { method: "POST", headers, body: formData });
  } catch (err) {
    if (isLocal) {
      throw new Error(
        "Local server not reachable. Make sure it is running on " + localServerUrl
      );
    }
    throw err;
  }

  if (!resp.ok) {
    const text = await resp.text();
    const label = isLocal ? "Local server" : "Cohere API";
    throw new Error(`${label} error ${resp.status}: ${text}`);
  }

  const data = await resp.json();
  return data.text || "";
}

// ---------------------------------------------------------------------------
// Delta computation & text insertion
// ---------------------------------------------------------------------------

function computeDelta(prev, full) {
  // The full transcript from accumulated audio should start with the previous
  // transcript. We extract only the new suffix.
  if (full.startsWith(prev)) {
    return full.slice(prev.length);
  }
  // Fallback: find the longest common prefix and return the rest.
  let i = 0;
  while (i < prev.length && i < full.length && prev[i] === full[i]) {
    i++;
  }
  return full.slice(i);
}

function sendTextToContent(text) {
  if (!text || !activeTabId) return;
  chrome.tabs.sendMessage(activeTabId, { action: "insert-text", text });
}

function sendStatusToContent(status, detail) {
  if (!activeTabId) return;
  chrome.tabs.sendMessage(activeTabId, { action: "status", status, detail });
}

// ---------------------------------------------------------------------------
// Process audio chunk (queued sequentially)
// ---------------------------------------------------------------------------

function enqueueChunk(audioBuffer) {
  processingQueue = processingQueue.then(async () => {
    try {
      const { language } = await getSettings();
      const fullTranscript = await transcribeAudio(audioBuffer, language);
      const delta = computeDelta(previousTranscript, fullTranscript);
      if (delta.trim()) {
        // Add leading space if needed
        const textToInsert =
          previousTranscript.length > 0 && !delta.startsWith(" ")
            ? " " + delta
            : delta;
        sendTextToContent(textToInsert);
      }
      previousTranscript = fullTranscript;
    } catch (err) {
      console.error("Transcription error:", err);
      sendStatusToContent("error", err.message);
    }
  });
}

// ---------------------------------------------------------------------------
// Recording lifecycle
// ---------------------------------------------------------------------------

async function startRecording(tabId) {
  if (recording) return;

  const { apiKey, transcriptionMode } = await getSettings();
  if (transcriptionMode !== "local" && !apiKey) {
    chrome.tabs.sendMessage(tabId, {
      action: "status",
      status: "error",
      detail: "API key not configured. Click the extension icon to set it.",
    });
    return;
  }

  recording = true;
  activeTabId = tabId;
  previousTranscript = "";
  processingQueue = Promise.resolve();

  await ensureOffscreen();

  const { chunkDuration } = await getSettings();
  chrome.runtime.sendMessage({
    target: "offscreen",
    action: "start-capture",
    chunkDuration,
  });

  chrome.tabs.sendMessage(tabId, { action: "recording-state", recording: true });

  // Keep service worker alive while recording
  keepAliveInterval = setInterval(() => {
    // No-op message to keep SW alive
  }, 20000);
}

async function stopRecording() {
  if (!recording) return;
  recording = false;

  chrome.runtime.sendMessage({ target: "offscreen", action: "stop-capture" });

  if (activeTabId) {
    chrome.tabs.sendMessage(activeTabId, {
      action: "recording-state",
      recording: false,
    });
  }

  activeTabId = null;

  if (keepAliveInterval) {
    clearInterval(keepAliveInterval);
    keepAliveInterval = null;
  }

  // Wait for any pending transcription, then close offscreen
  await processingQueue;
  await closeOffscreen();
}

// ---------------------------------------------------------------------------
// Message listener
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Messages from offscreen document
  if (msg.target === "service-worker") {
    if (msg.action === "audio-data" && recording) {
      // Decode base64 back to ArrayBuffer
      const binaryStr = atob(msg.audioBase64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      enqueueChunk(bytes.buffer);
    }
    if (msg.action === "session-reset") {
      previousTranscript = "";
      sendStatusToContent("info", "Session reset — continuing transcription.");
    }
    if (msg.action === "capture-error") {
      sendStatusToContent("error", msg.message);
      stopRecording();
    }
    if (msg.action === "silence-stop") {
      // Offscreen detected silence — stop recording gracefully
      stopRecording();
    }
    if (msg.action === "keep-alive") {
      // Just keeps SW alive, no-op
    }
    return;
  }

  // Messages from content script
  if (msg.action === "start-recording") {
    startRecording(sender.tab.id);
    return;
  }
  if (msg.action === "stop-recording") {
    stopRecording();
    return;
  }
  if (msg.action === "get-recording-state") {
    sendResponse({ recording, activeTabId });
    return true; // keep channel open for sendResponse
  }
});

// ---------------------------------------------------------------------------
// Keyboard shortcut
// ---------------------------------------------------------------------------

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-recording") return;

  if (recording) {
    await stopRecording();
  } else {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (tab) {
      startRecording(tab.id);
    }
  }
});

// ---------------------------------------------------------------------------
// Cleanup on tab navigation / close
// ---------------------------------------------------------------------------

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeTabId) stopRecording();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeTabId && changeInfo.status === "loading") {
    stopRecording();
  }
});
