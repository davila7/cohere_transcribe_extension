// Offscreen document: captures raw PCM audio via AudioContext,
// encodes as WAV, and sends to the service worker periodically.
//
// Uses ScriptProcessorNode to capture raw PCM (avoids webm format issues).
// Includes silence detection to auto-stop recording.

let mediaStream = null;
let audioContext = null;
let sourceNode = null;
let processorNode = null;
let pcmChunks = []; // Float32Array segments
let chunkTimer = null;
let chunkDuration = 1; // seconds — send every 1s for near real-time
let sessionStartTime = 0;
let totalSamples = 0;
const MAX_SESSION_SECONDS = 30;
const BUFFER_SIZE = 2048; // smaller buffer = lower latency

// Silence detection
const SILENCE_THRESHOLD = 0.01; // RMS below this = silence
const SILENCE_TIMEOUT_MS = 3000; // stop after 3s of silence
let lastSpeechTime = 0;
let silenceCheckTimer = null;

// Keep the service worker alive while recording
let keepAliveTimer = null;

function startKeepAlive() {
  keepAliveTimer = setInterval(() => {
    chrome.runtime.sendMessage({ target: "service-worker", action: "keep-alive" });
  }, 20000);
}

function stopKeepAlive() {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

// ---------------------------------------------------------------------------
// WAV encoding from raw PCM Float32 samples
// ---------------------------------------------------------------------------

function encodeWav(samples, sampleRate) {
  const numChannels = 1;
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeStr(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(view, 8, "WAVE");

  writeStr(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, bytesPerSample * 8, true);

  writeStr(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

function writeStr(view, offset, str) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function flattenPcmChunks(chunks) {
  let length = 0;
  for (const c of chunks) length += c.length;
  const result = new Float32Array(length);
  let offset = 0;
  for (const c of chunks) {
    result.set(c, offset);
    offset += c.length;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Silence detection
// ---------------------------------------------------------------------------

function computeRMS(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

function startSilenceDetection() {
  lastSpeechTime = Date.now();
  silenceCheckTimer = setInterval(() => {
    const silentFor = Date.now() - lastSpeechTime;
    if (silentFor >= SILENCE_TIMEOUT_MS) {
      // Send any remaining audio before stopping
      sendAccumulatedAudio();
      chrome.runtime.sendMessage({
        target: "service-worker",
        action: "silence-stop",
      });
      stopCapture();
    }
  }, 500);
}

function stopSilenceDetection() {
  if (silenceCheckTimer) {
    clearInterval(silenceCheckTimer);
    silenceCheckTimer = null;
  }
}

// ---------------------------------------------------------------------------
// Audio capture using AudioContext + ScriptProcessorNode
// ---------------------------------------------------------------------------

async function startCapture(duration) {
  chunkDuration = duration || 1;
  sessionStartTime = Date.now();
  pcmChunks = [];
  totalSamples = 0;

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, sampleRate: 16000 },
    });
  } catch (err) {
    console.error("Microphone access denied:", err);
    chrome.runtime.sendMessage({
      target: "service-worker",
      action: "capture-error",
      message: "Microphone access denied. Please allow microphone access.",
    });
    return;
  }

  audioContext = new AudioContext({ sampleRate: 16000 });
  sourceNode = audioContext.createMediaStreamSource(mediaStream);

  processorNode = audioContext.createScriptProcessor(BUFFER_SIZE, 1, 1);
  processorNode.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    const copy = new Float32Array(input);
    pcmChunks.push(copy);
    totalSamples += copy.length;

    // Silence detection: check RMS of this buffer
    const rms = computeRMS(copy);
    if (rms > SILENCE_THRESHOLD) {
      lastSpeechTime = Date.now();
    }
  };

  sourceNode.connect(processorNode);
  processorNode.connect(audioContext.destination);

  startKeepAlive();
  startSilenceDetection();

  // Send accumulated audio every chunkDuration seconds
  chunkTimer = setInterval(() => {
    sendAccumulatedAudio();
  }, chunkDuration * 1000);
}

function sendAccumulatedAudio() {
  if (pcmChunks.length === 0) return;

  const elapsed = (Date.now() - sessionStartTime) / 1000;
  const sampleRate = audioContext ? audioContext.sampleRate : 16000;

  if (elapsed > MAX_SESSION_SECONDS) {
    chrome.runtime.sendMessage({
      target: "service-worker",
      action: "session-reset",
    });
    const samplesToKeep = sampleRate * chunkDuration;
    const allSamples = flattenPcmChunks(pcmChunks);
    const kept = allSamples.slice(Math.max(0, allSamples.length - samplesToKeep));
    pcmChunks = [kept];
    totalSamples = kept.length;
    sessionStartTime = Date.now();
  }

  try {
    const allSamples = flattenPcmChunks(pcmChunks);
    const wavBuffer = encodeWav(allSamples, sampleRate);

    // Encode as base64
    const bytes = new Uint8Array(wavBuffer);
    const chunkSize = 8192;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(
        null,
        bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
      );
    }
    const base64 = btoa(binary);

    chrome.runtime.sendMessage({
      target: "service-worker",
      action: "audio-data",
      audioBase64: base64,
    });
  } catch (err) {
    console.error("WAV encoding error:", err);
    chrome.runtime.sendMessage({
      target: "service-worker",
      action: "capture-error",
      message: "Audio encoding failed: " + err.message,
    });
  }
}

function stopCapture() {
  if (chunkTimer) {
    clearInterval(chunkTimer);
    chunkTimer = null;
  }

  stopSilenceDetection();

  if (processorNode) {
    processorNode.disconnect();
    processorNode = null;
  }
  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }
  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }

  pcmChunks = [];
  totalSamples = 0;
  stopKeepAlive();
}

// ---------------------------------------------------------------------------
// Message listener
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.target !== "offscreen") return;

  if (msg.action === "start-capture") {
    startCapture(msg.chunkDuration);
  } else if (msg.action === "stop-capture") {
    stopCapture();
  }
});
