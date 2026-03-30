"""
Local transcription server using CohereLabs/cohere-transcribe-03-2026.

Exposes a POST /v1/audio/transcriptions endpoint compatible with the
Cohere cloud API so the Chrome extension can target localhost instead.

The server starts lightweight. Use POST /v1/model/download to download
and load the model (~4 GB on first run).
"""

from __future__ import annotations

import asyncio
import io
import logging
import os

import librosa
import numpy as np
import soundfile as sf
import torch
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

MODEL_ID = "CohereLabs/cohere-transcribe-03-2026"
HOST = "127.0.0.1"
PORT = 8765
TARGET_SR = 16000  # Whisper-family models expect 16 kHz

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

device = "cuda" if torch.cuda.is_available() else "cpu"
torch_dtype = torch.float16 if device == "cuda" else torch.float32

# ---------------------------------------------------------------------------
# Model state (loaded on demand via /v1/model/download)
# ---------------------------------------------------------------------------

model = None
processor = None
model_status = "not_downloaded"  # not_downloaded | downloading | ready | error
model_error = None

# ---------------------------------------------------------------------------
# FastAPI app
# ---------------------------------------------------------------------------

app = FastAPI(title="Cohere Transcribe Local Server")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "model": MODEL_ID,
        "device": device,
        "model_status": model_status,
        "model_error": model_error,
    }


def _download_and_load_model(hf_token: str | None = None):
    """Blocking call — downloads and loads the model."""
    global model, processor, model_status, model_error

    model_status = "downloading"
    model_error = None
    logger.info("Downloading model %s …", MODEL_ID)

    token = hf_token or os.environ.get("HF_TOKEN") or None

    try:
        processor = AutoProcessor.from_pretrained(MODEL_ID, token=token, trust_remote_code=True)
        model = AutoModelForSpeechSeq2Seq.from_pretrained(
            MODEL_ID,
            torch_dtype=torch_dtype,
            low_cpu_mem_usage=True,
            token=token,
            trust_remote_code=True,
        ).to(device)
        model_status = "ready"
        logger.info("Model loaded on %s", device)
    except Exception as exc:
        model_status = "error"
        model_error = str(exc)
        logger.error("Failed to load model: %s", exc)
        raise


@app.post("/v1/model/download")
async def download_model(hf_token: str | None = Form(None)):
    global model_status

    if model_status == "ready":
        return {"status": "ready", "message": "Model already loaded."}
    if model_status == "downloading":
        return {"status": "downloading", "message": "Download already in progress."}

    loop = asyncio.get_event_loop()
    try:
        await loop.run_in_executor(None, _download_and_load_model, hf_token)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    return {"status": "ready", "message": "Model downloaded and loaded."}


@app.post("/v1/audio/transcriptions")
async def transcribe(
    file: UploadFile = File(...),
    model_name: str = Form("cohere-transcribe-03-2026", alias="model"),
    language: str = Form("en"),
):
    if model_status != "ready":
        raise HTTPException(
            status_code=503,
            detail="Model not loaded. Call POST /v1/model/download first.",
        )

    audio_bytes = await file.read()

    # Read audio and resample to 16 kHz mono
    audio_data, sr = sf.read(io.BytesIO(audio_bytes))
    if audio_data.ndim > 1:
        audio_data = audio_data.mean(axis=1)  # stereo → mono
    if sr != TARGET_SR:
        audio_data = librosa.resample(audio_data, orig_sr=sr, target_sr=TARGET_SR)

    audio_data = audio_data.astype(np.float32)

    # Tokenize
    inputs = processor(
        audio_data,
        sampling_rate=TARGET_SR,
        return_tensors="pt",
    )
    input_features = inputs.input_features.to(device, dtype=torch_dtype)

    # Build generation kwargs
    gen_kwargs: dict = {}
    if language:
        forced_decoder_ids = processor.get_decoder_prompt_ids(
            language=language, task="transcribe"
        )
        if forced_decoder_ids:
            gen_kwargs["forced_decoder_ids"] = forced_decoder_ids

    # Generate
    with torch.no_grad():
        predicted_ids = model.generate(input_features, **gen_kwargs)

    transcription = processor.batch_decode(predicted_ids, skip_special_tokens=True)
    text = transcription[0] if transcription else ""

    return {"text": text}


# ---------------------------------------------------------------------------
# Entry-point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT)
