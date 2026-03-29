# Local Transcription Server

Runs the **CohereLabs/cohere-transcribe-03-2026** model locally and exposes an HTTP endpoint compatible with the Cohere cloud API.

## Requirements

- Python 3.10+
- ~4 GB disk space (model download on first run)
- GPU recommended (CUDA) but CPU works too

## Setup

```bash
cd local-server
pip install -r requirements.txt
python server.py
```

The server starts on `http://localhost:8765`. The first run downloads the model from HuggingFace.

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
→ { "status": "ok", "model": "...", "device": "cuda|cpu" }
```
