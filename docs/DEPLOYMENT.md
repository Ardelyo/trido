# Trido — Deployment & Desktop Packaging Guide

This guide covers deploying and packaging **Trido** across four target environments:
1. **Standalone Windows Desktop Installer (`.exe`)**
2. **Local Production Server (`start.bat` / Node.js)**
3. **Vercel Cloud + Serverless API Deployment**
4. **Docker & Docker Compose (with Local Ollama)**

---

## 1. Environment Variables Reference (`.env`)

Copy `.env.example` to `.env` (it is gitignored; never commit real keys). The server loads it with `dotenv`. Every variable below was verified against the code that reads it.

### Server & networking

| Variable | Default | Read by | Purpose |
|---|---|---|---|
| `PORT` | – | `server.ts`, Electron | Listen port injected by Heroku/Render/Railway. **Checked first.** |
| `SERVER_PORT` | `3000` | `server.ts`, `vite.config.ts`, Electron | Listen port when `PORT` is unset. Resolution order: `PORT` → `SERVER_PORT` → `3000` (Electron picks a free port from `3030` and sets both). |
| `NODE_ENV` | `development` | `server.ts` | `production` serves the built `dist/` (and refuses to start if it is missing); anything else mounts the Vite dev middleware. |
| `APP_DIST_PATH` | `./dist` | `server.ts`, Electron | Folder containing the built frontend (`index.html`). |
| `ALLOWED_ORIGIN` | `*` in dev, **none** in production | `server.ts`, `api/_lib/common.ts` | CORS origin for Socket.IO and the Vercel functions. Set it to your domain (e.g. `https://trido.vercel.app`) when deploying publicly. |
| `TRUST_PROXY` | unset | `server.ts` | Number of reverse-proxy hops (`1`), `true` (= 1), `loopback` or a CIDR list. Required behind Render/Heroku/nginx so rate limits and the loopback-only checks see the real client IP. |
| `ROOMS_FILE_PATH` | `./rooms_persistence.json` | `server.ts`, Electron | Where Socket.IO room state is persisted. Point it at a mounted volume on hosts with ephemeral disks. |

### API protection & diagnostics

| Variable | Default | Purpose |
|---|---|---|
| `TRIDO_API_TOKEN` | unset | Optional shared secret. When set, clients must send `x-trido-token: <value>` (or `Authorization: Bearer <value>`) on `POST /api/ai/generate`, `/generate-stream`, `/tool-content`, `/transcribe`, `/pull-model` and every `/api/ai/telemetry*` route. **Strongly recommended for any internet-facing deployment**, because those routes spend your AI credentials. When unset, `POST /api/ai/pull-model` and `POST /api/ai/telemetry/config` only accept loopback callers. See [`API_DOCUMENTATION.md`](./API_DOCUMENTATION.md#1-conventions). |
| `TRIDO_DEBUG_ERRORS` | unset | `1` adds a raw upstream `detail` field to AI error responses. Debugging only: it can expose project and account names. |
| `TRIDO_STREAM_HEARTBEAT_MS` | `15000` | Interval of `: ping` comments on `/api/ai/generate-stream` (minimum 20). |

### AI providers

| Variable | Purpose |
|---|---|
| `AI_MODE` | `auto` (default) \| `vertex` \| `gemini` \| `ollama`. `gemini` without a key and `vertex` without configuration fall back to `auto`. |
| `GEMINI_API_KEY` (alias `API_KEY`), `GEMINI_MODEL` | Google AI Studio key and default model (`gemini-3.8-flash`). |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | Local Ollama endpoint (`http://localhost:11434`) and model (`gemma4:e2b`). Client-supplied overrides are pinned to this host **and port**. |
| `OLLAMA_API_KEY` | Optional bearer token for a protected Ollama endpoint (Ollama Cloud / reverse proxy). Sent only to `OLLAMA_BASE_URL`, never to a client-supplied URL. |
| `VERTEX_PROJECT_ID` / `GOOGLE_CLOUD_PROJECT`, `VERTEX_LOCATION` / `GOOGLE_CLOUD_LOCATION`, `VERTEX_MODEL` | Vertex AI project, location (`global`) and model. Vertex counts as *configured* **only** if a project, inline/file credentials, or `AI_MODE=vertex` is present, so Gemini-only and Ollama-only installs never call Vertex. |
| `GCP_SERVICE_ACCOUNT_KEY` / `GOOGLE_APPLICATION_CREDENTIALS_JSON` | Service-account (or ADC) JSON for Vercel/serverless where `gcloud` is unavailable. Raw JSON **or base64-encoded JSON**; `project_id` inside is used when no project variable is set. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to a credentials file (standard ADC). |

> **Upgrade note:** deployments that relied on the old built-in demo project (`gemma4good-494311`) must now set `VERTEX_PROJECT_ID`/`GOOGLE_CLOUD_PROJECT`, provide credentials, or use `AI_MODE=vertex`.

### Telemetry (disabled by default in the app)

`GOOGLE_SHEET_WEBHOOK_URL` (Apps Script `https://script.google.com/macros/s/.../exec`), `GOOGLE_SHEET_ID`, `GOOGLE_SHEET_NAME`. The webhook URL is never returned by the API (masked).

### Frontend (build-time)

`VITE_API_URL` points the browser at a separate stateful backend (needed for Socket.IO rooms when the frontend is on Vercel, which cannot hold WebSockets).

### Tests only

`TRIDO_REQUIRE_WHISPER=1` makes `tests/whisperOffline.test.ts` *require* Python + `faster_whisper`; without it those cases skip. See [`TESTING.md`](./TESTING.md).

Minimal `.env` for a classroom server:

```ini
SERVER_PORT=3000
NODE_ENV=production
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=gemma4:e2b
TRIDO_API_TOKEN=change-me-to-a-long-random-string
ROOMS_FILE_PATH=/data/rooms_persistence.json
```

---

## 2. Building the Standalone Windows Desktop App (`.exe`)

Trido includes an automated Electron + Express + Faster-Whisper builder (`scripts/build-electron.js` + `electron-builder`) configured for **Windows 11 Smart App Control compatibility** (`"asar": false`, `"signAndEditExecutable": false`).

### Build Command
```bash
npm run build:electron:win
```

### Generated Artifacts (`dist-release/`)
- **`dist-release/Trido-Setup-1.0.0.exe` (~168 MB):** (name comes from `build.win.artifactName` in `package.json`: `${productName}-Setup-${version}.${ext}`, so it follows the `package.json` version) Full NSIS installer that creates Desktop & Start Menu shortcuts and bundles the Node/Express server, frontend assets, Smartboard icon (`public/icon.ico`), and offline `whisperService.py`.
- **`dist-release/win-unpacked/Trido.exe`:** Unpacked portable desktop executable.

### Publishing to GitHub Releases & Vercel `/download`
Pushing a `v*` tag triggers [`.github/workflows/release.yml`](../.github/workflows/release.yml) (the tag should match `package.json`, e.g. `v1.0.0`) or you can upload manually with GitHub CLI:
```bash
gh release upload v1.0.0 "dist-release/Trido-Setup-1.0.0.exe" --clobber
```
Both `vercel.json` (`/download`) and the Landing Page download buttons point directly to:
`https://github.com/Ardelyo/trido/releases/latest/download/Trido-Setup-1.0.0.exe`

> When you bump `package.json`'s version, the installer file name changes with it: update this URL everywhere at once (`vercel.json`, `server.ts` `/download`, `README.md`, the Landing Page, `JURY_INSTALL_GUIDE.md`, `release.yml`), or the download links will 404.

---

## 3. Local Production Server Deployment

```bash
# 1. Install dependencies & verify TypeScript
npm ci
npm run check

# 2. Build optimized Vite + PWA bundle into dist/
npm run build

# 3. Start the production Express + Socket.IO server.
#    NODE_ENV=production is required: `npm start` is `tsx server.ts`, and without it the server
#    mounts the Vite dev middleware instead of serving dist/.
NODE_ENV=production npm start            # Windows cmd: set NODE_ENV=production && npm start
```
In production the server refuses to start when `dist/index.html` is missing (run `npm run build` first or set `APP_DIST_PATH`). On SIGTERM/SIGINT it flushes the room store to `ROOMS_FILE_PATH` before exiting.
Verify server health:
```bash
curl http://localhost:3000/api/health   # {"status":"ok",...}
```

---

## 4. Vercel Cloud Deployment

Trido includes serverless API routes under `api/` (`api/health.ts`, `api/ai/status.ts`, `api/ai/generate.ts`, `api/ai/transcribe.ts`, `api/ai/tool-content.ts`) and routing rules in `vercel.json`:

1. Import `Ardelyo/trido` into Vercel.
2. Build Command: `npm run build` | Output Directory: `dist`.
3. Configure Environment Variables in Vercel Project Settings: an AI backend (`GEMINI_API_KEY`, or `VERTEX_PROJECT_ID` + `GCP_SERVICE_ACCOUNT_KEY`), **`TRIDO_API_TOKEN`** (the functions are otherwise open to anyone who finds the URL) and `ALLOWED_ORIGIN`. The serverless functions do not implement the Express rate limiter; add a Vercel Firewall rate-limit rule for `/api/ai/*`. Socket.IO rooms need a separate stateful backend (`VITE_API_URL`); `pull-model` is a no-op on Vercel.
4. Visiting `/download` on Vercel automatically redirects (`302`) to the latest `Trido-Setup-1.0.0.exe` on GitHub Releases.

---

## 5. Docker & Docker Compose (Self-Hosted School Server + Ollama)

> The repository does not ship a `Dockerfile`; the compose file below assumes you provide one that runs `npm ci && npm run build` and then `NODE_ENV=production npm start`. Mount a volume for `ROOMS_FILE_PATH` and put the service behind a proxy with `TRUST_PROXY=1`.

```yaml
version: '3.8'

services:
  trido:
    build: .
    ports:
      - "3000:3000"
    environment:
      - PORT=3000
      - NODE_ENV=production
      - TRUST_PROXY=1
      - ROOMS_FILE_PATH=/data/rooms_persistence.json
      - OLLAMA_BASE_URL=http://ollama:11434
      - OLLAMA_MODEL=trido-model:latest
    volumes:
      - trido_data:/data
    depends_on:
      - ollama

  ollama:
    image: ollama/ollama:latest
    ports:
      - "11434:11434"
    volumes:
      - ollama_data:/root/.ollama
    command: serve

volumes:
  ollama_data:
  trido_data:
```
