// Content Script: focus tracking, floating mic button, text insertion.

(() => {
  // Avoid double-injection
  if (window.__cohereTranscribeInjected) return;
  window.__cohereTranscribeInjected = true;

  let focusedElement = null;
  let isRecording = false;
  let pendingText = ""; // text queued while input is not focused

  // -------------------------------------------------------------------------
  // Focus tracking
  // -------------------------------------------------------------------------

  const EDITABLE_SELECTOR =
    'input[type="text"], input[type="search"], input[type="email"], input[type="url"], input:not([type]), textarea, [contenteditable="true"], [contenteditable=""]';

  function isEditable(el) {
    if (!el || !el.matches) return false;
    return el.matches(EDITABLE_SELECTOR);
  }

  document.addEventListener(
    "focusin",
    (e) => {
      if (isEditable(e.target)) {
        focusedElement = e.target;
        showButton(e.target);
        // Flush pending text
        if (pendingText && isRecording) {
          insertText(pendingText);
          pendingText = "";
        }
      }
    },
    true
  );

  document.addEventListener(
    "focusout",
    (e) => {
      // Delay to allow clicking the mic button before hiding
      setTimeout(() => {
        if (
          document.activeElement &&
          isEditable(document.activeElement)
        )
          return;
        // Don't remove focusedElement ref — we may still receive text
      }, 200);
    },
    true
  );

  // -------------------------------------------------------------------------
  // Floating mic button (Shadow DOM)
  // -------------------------------------------------------------------------

  const host = document.createElement("div");
  host.id = "cohere-transcribe-host";
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      z-index: 2147483647;
      pointer-events: none;
    }
    .mic-btn {
      pointer-events: auto;
      position: fixed;
      display: none;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      border: none;
      background: #ea580c;
      color: white;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2);
      transition: background 0.2s, transform 0.15s;
      z-index: 2147483647;
    }
    .mic-btn:hover {
      background: #f97316;
      transform: scale(1.1);
    }
    .mic-btn.recording {
      background: #dc2626;
      animation: pulse 1.2s infinite;
    }
    .mic-btn svg {
      width: 20px;
      height: 20px;
      fill: currentColor;
    }
    @keyframes pulse {
      0%, 100% { box-shadow: 0 0 0 0 rgba(220,38,38,0.5); }
      50% { box-shadow: 0 0 0 10px rgba(220,38,38,0); }
    }
    .status-toast {
      pointer-events: none;
      position: fixed;
      bottom: 80px;
      right: 20px;
      background: #1f2937;
      color: #f9fafb;
      padding: 8px 14px;
      border-radius: 8px;
      font: 13px/1.4 system-ui, sans-serif;
      max-width: 320px;
      opacity: 0;
      transition: opacity 0.3s;
      z-index: 2147483647;
    }
    .status-toast.visible { opacity: 1; }
  `;

  const micSVG = `<svg viewBox="0 0 24 24"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11h-2z"/></svg>`;

  const btn = document.createElement("button");
  btn.className = "mic-btn";
  btn.innerHTML = micSVG;
  btn.title = "Toggle transcription (Ctrl+Shift+S)";

  const toast = document.createElement("div");
  toast.className = "status-toast";

  shadow.appendChild(style);
  shadow.appendChild(btn);
  shadow.appendChild(toast);
  document.documentElement.appendChild(host);

  function showButton(el) {
    const rect = el.getBoundingClientRect();
    btn.style.display = "flex";
    btn.style.top = `${Math.max(4, rect.top - 40)}px`;
    btn.style.left = `${rect.right - 40}px`;
  }

  function hideButton() {
    btn.style.display = "none";
  }

  let toastTimeout;
  function showToast(message, duration = 4000) {
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove("visible"), duration);
  }

  btn.addEventListener("mousedown", (e) => {
    e.preventDefault(); // Prevent stealing focus from the input
    e.stopPropagation();
  });

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    // Re-focus the element before toggling so text insertion works
    if (focusedElement) {
      focusedElement.focus();
    }
    toggleRecording();
  });

  function toggleRecording() {
    if (isRecording) {
      chrome.runtime.sendMessage({ action: "stop-recording" });
    } else {
      chrome.runtime.sendMessage({ action: "start-recording" });
    }
  }

  // Update button position on scroll/resize
  function repositionButton() {
    if (focusedElement && btn.style.display !== "none") {
      showButton(focusedElement);
    }
  }
  window.addEventListener("scroll", repositionButton, true);
  window.addEventListener("resize", repositionButton, true);

  // -------------------------------------------------------------------------
  // Text insertion — word-by-word typewriter effect
  // -------------------------------------------------------------------------

  let wordQueue = [];
  let typingActive = false;
  const WORD_DELAY_MS = 60; // ms between each word

  function enqueueText(text) {
    const el = focusedElement;
    if (!el) {
      pendingText += text;
      return;
    }

    // Split into words keeping spaces/punctuation attached
    const words = text.match(/\S+\s*/g) || [text];
    wordQueue.push(...words);

    if (!typingActive) {
      typingActive = true;
      typeNextWord();
    }
  }

  function typeNextWord() {
    if (wordQueue.length === 0) {
      typingActive = false;
      return;
    }

    const word = wordQueue.shift();
    insertTextDirect(word);

    setTimeout(typeNextWord, WORD_DELAY_MS);
  }

  function insertTextDirect(text) {
    const el = focusedElement;
    if (!el) {
      pendingText += text;
      return;
    }

    if (el.isContentEditable) {
      el.focus();
      document.execCommand("insertText", false, text);
    } else {
      el.focus();
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const before = el.value.slice(0, start);
      const after = el.value.slice(end);
      const newValue = before + text + after;

      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(el),
        "value"
      )?.set;
      if (nativeInputValueSetter) {
        nativeInputValueSetter.call(el, newValue);
      } else {
        el.value = newValue;
      }

      const newCursorPos = start + text.length;
      el.setSelectionRange(newCursorPos, newCursorPos);

      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  // -------------------------------------------------------------------------
  // Message listener
  // -------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.action === "insert-text") {
      enqueueText(msg.text);
    }

    if (msg.action === "recording-state") {
      isRecording = msg.recording;
      btn.classList.toggle("recording", isRecording);
      if (!isRecording) {
        pendingText = "";
      }
    }

    if (msg.action === "status") {
      if (msg.status === "error") {
        showToast(`Error: ${msg.detail}`);
      } else {
        showToast(msg.detail);
      }
    }
  });

  // On load, check if already recording
  chrome.runtime.sendMessage({ action: "get-recording-state" }, (resp) => {
    if (chrome.runtime.lastError) return;
    if (resp && resp.recording) {
      isRecording = true;
      btn.classList.add("recording");
    }
  });
})();
