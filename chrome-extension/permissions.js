const btn = document.getElementById("allowBtn");
const status = document.getElementById("status");

btn.addEventListener("click", async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    btn.textContent = "Microphone Allowed";
    btn.disabled = true;
    status.textContent = "Permission granted. You can close this tab.";
    status.className = "status ok";
  } catch (err) {
    status.textContent = "Permission denied. Please try again and click Allow.";
    status.className = "status err";
  }
});
