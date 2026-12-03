# VoxPrep AI service (`ai-service/`)

Stateless Python FastAPI service for audio/speech analysis, ASR, metrics, resume parsing and
Groq-backed interview LLM calls. No database, no users: the TypeScript backend (`server/`) owns
persistence and calls this service. HTTP contract: [`docs/AI_SERVICE_CONTRACT.md`](../docs/AI_SERVICE_CONTRACT.md).

## Run

```bash
cd ai-service
pip install -r requirements.txt          # optionally: faster-whisper vosk webrtcvad-wheels
export AI_SERVICE_TOKEN=change-me         # required, otherwise every /v1 route returns 503
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Docker: `docker build -t voxprep-ai-service . && docker run -p 127.0.0.1:8000:8000 -e AI_SERVICE_TOKEN=... voxprep-ai-service`

## Environment

Read from the process env; the repo-root `.env` (or `ai-service/.env`) is loaded with `override=False`.

| Var | Purpose |
|---|---|
| `AI_SERVICE_TOKEN` | Shared secret; callers send `X-Service-Token`. Unset → 503 (fail closed), wrong/missing → 401 |
| `GROQ_API_KEY`, `GROQ_MODEL` | Both required for Groq; otherwise heuristic fallbacks (and 503 on `/v1/llm/questions/simple`) |
| `GROQ_BASE_URL` | Default `https://api.groq.com/openai/v1` |
| `ALLOW_MOCK_ASR` | `1` enables the deterministic `mock` ASR provider (tests/demo only) |
| `MAX_UPLOAD_MB` | Upload limit (default 25) → 413 |
| `VAD_BACKEND` | `auto` (default: WebRTC if `webrtcvad` is installed, else energy), `webrtc`, `energy` |
| `VAD_AGGRESSIVENESS` | WebRTC VAD mode 0-3 (default 2) |
| `HF_HOME` | Passed through to faster-whisper's model cache |

## Endpoints

`GET /health` (no token, liveness) and the `/v1/*` routes from the contract: health, audio inspect/analyze/waveform,
speech analyze, ASR transcribe, metrics wer/kappa/compare-runs, text resume/skills, LLM jd-analyze/questions
simple+session/evaluate/report, and QA checks. OpenAPI docs at `/docs`.

## Tests

```bash
cd ai-service && python -m pytest -q               # Groq is mocked (httpx.MockTransport); mock ASR only
RUN_LIVE_ASR=1 python -m pytest -q -m live         # real faster-whisper tiny.en on a macOS `say` clip
```
