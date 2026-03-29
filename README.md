# Cohere Transcribe Extension

Real-time speech transcription powered by [Cohere's multilingual ASR model](https://huggingface.co/CohereLabs/cohere-transcribe-03-2026). Includes a Chrome extension, a local inference server, and a Gradio demo app.

## Components

### Chrome Extension (`chrome-extension/`)

A Manifest V3 Chrome extension that captures microphone audio and transcribes it in real-time, inserting the text into any focused input field.

- Toggle recording with `Ctrl+Shift+S` (Mac: `Cmd+Shift+S`)
- Supports Cohere Cloud API or a local server
- Configurable language and HuggingFace token for gated models

### Local Server (`local-server/`)

A FastAPI server that runs the **CohereLabs/cohere-transcribe-03-2026** model locally, exposing a Cohere-compatible HTTP endpoint.

- GPU recommended but CPU works
- ~4 GB disk for model download
- Endpoint: `POST /v1/audio/transcriptions`

See [local-server/README.md](local-server/README.md) for setup instructions.

### Gradio Demo (`cohere-transcribe-03-2026/`)

A Gradio app for evaluating multilingual speech recognition via the Cohere API.

See [cohere-transcribe-03-2026/README.md](cohere-transcribe-03-2026/README.md) for details.

## Quick Start

### Chrome Extension

1. Go to `chrome://extensions/` and enable **Developer mode**
2. Click **Load unpacked** and select the `chrome-extension/` folder
3. Click the extension icon, enter your Cohere API key, and start transcribing

### Local Server

```bash
cd local-server
pip install -r requirements.txt
python server.py
```

Then configure the Chrome extension to use `http://localhost:8765` as the server URL.

## Environment Variables

| Variable | Description |
|---|---|
| `COHERE_API_KEY` | Cohere API key (for Gradio app) |
| `HF_TOKEN` | HuggingFace token (for gated model access) |

## License

This project is licensed under the [MIT License](LICENSE).
