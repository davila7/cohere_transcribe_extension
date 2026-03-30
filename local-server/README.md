# Local Transcription Server

Runs the **CohereLabs/cohere-transcribe-03-2026** model locally and exposes an HTTP endpoint compatible with the Cohere cloud API.

## Requirements

- Python 3.10+
- PyTorch >= 2.4 and Transformers >= 4.52
- ~4 GB disk space (model download on first run)
- GPU recommended (CUDA) but CPU works too
- A [HuggingFace token](https://huggingface.co/settings/tokens) with access to the [gated model](https://huggingface.co/CohereLabs/cohere-transcribe-03-2026)

## Setup

```bash
cd local-server
pip install -r requirements.txt
HF_TOKEN=hf_your_token python server.py
```

The server starts on `http://localhost:8765`. The model is downloaded on demand via the `/v1/model/download` endpoint.

## Download the model

After the server is running, trigger the model download (~4 GB):

```bash
curl -X POST http://localhost:8765/v1/model/download
```

## Endpoint

```
POST /v1/audio/transcriptions
Content-Type: multipart/form-data

Fields:
  file      — audio file (WAV, MP3, etc.)
  model     — model name (ignored, always uses local model)
  language  — language code (e.g. "es", "en")

Response: { "text": "transcribed text" }
```

## Health check

```
GET /health
→ { "status": "ok", "model": "...", "device": "cuda|cpu", "model_status": "ready|not_downloaded" }
```
