# Trido — API & Real-Time Protocol Reference

This document specifies the HTTP endpoints (`/api/*`), the Socket.IO collaboration protocol and the AI function-calling tools used in **Trido 1.0.0** (the version in `package.json`).

Everything below was checked against the source (`server.ts`, `server/aiRouter.ts`, `server/apiAuth.ts`, `server/rateLimit.ts`, `server/socketHandlers.ts`, `server/roomAuth.ts`, `server/requestSchemas.ts`, `api/`). When code and this file disagree, the code wins — please fix the doc.

**Contents**
1. [Conventions: auth, rate limits, body limits, errors](#1-conventions)
2. [HTTP endpoints](#2-http-endpoints)
3. [Telemetry endpoints and config masking](#3-telemetry-endpoints)
4. [Socket.IO room protocol](#4-socketio-room-protocol)
5. [AI function-calling tools](#5-ai-function-calling-declarations)
6. [Environment variables that affect the API](#6-environment-variables-that-affect-the-api)

---

## 1. Conventions

### 1.1 Authentication: `TRIDO_API_TOKEN` / `x-trido-token`

Authentication is **optional** so classroom/LAN installs keep working with zero setup.

| `TRIDO_API_TOKEN` | Routes needing the token | Loopback-only routes |
|---|---|---|
| **set** | `POST /api/ai/generate`, `/generate-stream`, `/tool-content`, `/transcribe`, `/pull-model`, and every `/api/ai/telemetry*` route | Not applicable: they accept the token from any origin instead |
| **unset** | none (open) | `POST /api/ai/pull-model` and `POST /api/ai/telemetry/config` accept requests from the host machine only (`127.0.0.1`, `::1`) |

Send the token in either header (compared in constant time):

```http
x-trido-token: <TRIDO_API_TOKEN>
# or
Authorization: Bearer <TRIDO_API_TOKEN>
```

Not protected by the token (they only report availability or serve static data): `GET /api/health`, `GET|POST /api/ai/status`, `GET /api/ai/whisper-status`, `GET /api/network-info`, `GET /download`, and the Socket.IO endpoint (rooms have their own host-token model, section 4).

Behind a reverse proxy set `TRUST_PROXY` (number of hops, `true`, `loopback` or a CIDR list). Otherwise every client looks like the proxy: rate limits are shared and the loopback check is wrong.

### 1.2 Rate limits (Express server)

Per client IP, sliding window of 60 s (`server/rateLimit.ts`, configured in `server/aiRouter.ts`):

| Route | Limit / minute / IP |
|---|---|
| `POST /api/ai/generate` and `POST /api/ai/generate-stream` (shared bucket) | 30 |
| `POST /api/ai/tool-content` | 30 |
| `POST /api/ai/transcribe` | 10 |
| `POST /api/ai/pull-model` | 3 (and only one model download at a time) |
| `GET|POST /api/ai/status` | 60 |
| `GET /api/ai/whisper-status` | 60 |
| `POST /api/log-error` | 20 |
| Socket.IO: creating new rooms | 60 per 10 min per IP |

Every limited response carries `X-RateLimit-Limit` and `X-RateLimit-Remaining`; a rejected one also has `Retry-After` (seconds) and status `429`.

The **Vercel serverless functions** in `api/ai/*` enforce the token and body validation but do **not** implement this limiter (serverless instances do not share memory). Use Vercel Firewall / rate-limiting rules for public deployments, and keep `TRIDO_API_TOKEN` set.

### 1.3 Body limits

| Route | Max JSON body |
|---|---|
| `POST /api/ai/generate`, `/generate-stream`, `/transcribe` | `CONFIG.ai.request.bodyLimit` (25 MB), hard-capped at 25 MB |
| every other `/api/ai/*` route | `CONFIG.ai.request.defaultBodyLimit` (2 MB) |
| `POST /api/log-error` | 10 KB |

Larger bodies are answered with `413`. Field-level limits (e.g. `prompt` <= 20 000 chars, `canvasObjects` <= 5 000 items, `history` <= 200 entries) are validated with zod (`server/requestSchemas.ts`) and answered with `400`.

### 1.4 Error shape

All AI and rate-limit errors share one JSON shape:

```json
{
  "error": "Kuota atau batas permintaan AI sedang tercapai. Coba lagi sebentar.",
  "code": "rate_limited",
  "retryable": true
}
```

| Field | Meaning |
|---|---|
| `error` | Human-readable (Indonesian) message safe to show to a teacher. Never contains raw upstream text unless `TRIDO_DEBUG_ERRORS=1`. |
| `code` | Machine code: `invalid_request`, `unauthorized`, `forbidden`, `rate_limited`, `invalid_key`, `no_internet`, `model_not_found`, `local_unavailable`, `server_error` |
| `retryable` | `true` when retrying later may succeed (429 rate limit, 503 offline) |
| `retryAfterSeconds` | Only on a limiter 429 (matches the `Retry-After` header) |
| `fields` | Only on `400 invalid_request`: names of the offending body fields (never their values) |
| `detail` | Only when `TRIDO_DEBUG_ERRORS=1`: raw upstream error text. **Never enable in production.** |

Status codes:

| Status | When | Example body |
|---|---|---|
| `400` | Body fails validation | `{"error":"invalid_request","code":"invalid_request","retryable":false,"fields":["prompt"]}` |
| `401` | `TRIDO_API_TOKEN` is set and the header is missing/wrong, or the upstream provider rejected the API key (`invalid_key`) | `{"error":"Token API tidak valid.","code":"unauthorized","retryable":false}` |
| `403` | Loopback-only route called from another machine while no token is configured | `{"error":"Rute ini hanya dapat diakses dari mesin lokal.","code":"forbidden","retryable":false}` |
| `404` | Model not found upstream (`model_not_found`) | |
| `413` | Body larger than the route limit | `{"error":"payload_too_large","code":"invalid_request","retryable":false}` |
| `429` | Rate limit hit, or provider quota exhausted | `{"error":"Terlalu banyak permintaan. Coba lagi sebentar.","code":"rate_limited","retryable":true,"retryAfterSeconds":12}` |
| `500` | Unexpected failure (no stack or internals are returned) | `{"error":"server_error","code":"server_error","retryable":false}` |
| `503` | No AI backend reachable (`no_internet` / `local_unavailable`); `Retry-After: 10` is set | |

> Legacy exceptions: `/api/ai/pull-model` and the telemetry write routes answer with `{ "success": false, "error": "..." }`.

---

## 2. HTTP endpoints

### `GET /api/health`
Liveness probe used by the Electron launcher, CI and load balancers.

```json
{ "status": "ok", "env": "development", "aiMode": "auto", "version": "1.0.0" }
```
(Vercel's `api/health.ts` returns `{ status, environment: "vercel-serverless", model, timestamp }`.)

### `GET /api/network-info`
LAN addresses of the host (used by the Share dialog): `{ primaryIp, addresses, port, primaryUrl, hostname }`.

### `GET /api/ai/status` · `POST /api/ai/status`
Availability of every AI backend. `GET` uses server-side configuration only; `POST` accepts the client's preferences. Results are cached briefly in a bounded LRU keyed by the probed inputs.

`POST` body (all optional): `aiPreference` (`auto|gemini|ollama|vertex`), `geminiApiKey`, `ollamaBaseUrl`, `selectedOllamaModel`, `selectedVertexModel`, `selectedGeminiModel`.

```json
{
  "mode": "ollama",
  "model": "gemma4:e2b",
  "online": true,
  "reason": "ok",
  "ollamaStatus": { "online": true, "hasModel": true, "models": ["gemma4:e2b"], "activeModel": "gemma4:e2b" },
  "geminiStatus": { "online": false, "reason": "missing_key" },
  "vertexStatus": { "online": false, "reason": "missing_project" }
}
```
`vertexStatus.online` is `true` only when a project, service-account credentials, or `AI_MODE=vertex` is configured (see section 6). `ollamaBaseUrl` overrides are pinned to the configured Ollama host **and port**; anything else is ignored.

### `GET /api/ai/whisper-status`
`{ available, engine: "faster-whisper", model, device, supportedLanguages }`. `available` is `false` when Python or `faster_whisper` is missing.

### `POST /api/ai/generate`
System 2 agentic reasoning: returns validated tool calls plus text. Token-protected, rate limited (30/min), 25 MB body cap.

Request body (validated by `generateSchema`):

| Field | Type | Notes |
|---|---|---|
| `prompt` | string, required | <= 20 000 chars |
| `canvasImageBase64`, `highResInputImage` | string | base64 screenshots, <= ~25 MB each |
| `canvasObjects` | object[] | <= 5 000 |
| `viewport` | `{ width, height, ... }` | defaults 1920x1080 |
| `history` | `{ role: 'user'\|'model', text }[]` | <= 200 |
| `pageContext` | `{ current, total }` | |
| `domElements` | object | current widgets |
| `intent`, `forceTools`, `lessonContext`, `boardObservation` | | optional steering |
| `aiPreference`, `selectedGeminiModel`, `selectedOllamaModel`, `selectedVertexModel`, `ollamaBaseUrl`, `geminiApiKey`, `sessionId` | strings | model ids must match the allowlist (`server/modelAllowlist.ts`); the Gemini key is only used for Gemini routes |

Response (`200`): `{ textResponse, functionCalls: [{ name, args }], thought?, validationErrors: string[], usageMetadata?, telemetry: { id, promptTokens, outputTokens, totalTokens, costUsd, costIdr, latencyMs, provider, model, sheetSyncStatus } }`.

### `POST /api/ai/generate-stream`
Streaming twin of `/generate`: same body, auth, rate-limit bucket and body cap, replies `text/event-stream`. Each `data:` line is one JSON event: `{type:'text',delta}`, `{type:'functionCall',call}`, `{type:'done',...}` or `{type:'error',error,code,retryable}`. A `: ping` comment is sent every 15 s (`TRIDO_STREAM_HEARTBEAT_MS`); the upstream call is cancelled when the client disconnects. Contract: `server/aiStream.ts`.

### `POST /api/ai/tool-content`
Structured content for widgets. Body: `{ toolId: 'mindmap'|'quiz'|'website'|'summary', prompt, ...provider fields }`. Response: `{ result, telemetry }`. 30/min, 2 MB.

### `POST /api/ai/transcribe`
Speech-to-text. Body: `{ base64Audio, language?: 'auto' | 'id' | 'en' | ..., ...provider fields }`. Response: `{ text, telemetry }`. 10/min, 25 MB. Transcript text is never written to logs or telemetry (only its length).

### `POST /api/ai/pull-model`
Streams `text/event-stream` progress while the host's Ollama downloads a model. Accepts only model ids matching the Ollama id pattern (otherwise `400 { success:false, error:"Nama model tidak valid." }`), allows one pull at a time (otherwise `429`), aborts upstream when the client disconnects. **Loopback-only unless `TRIDO_API_TOKEN` is set.** On Vercel the route is a no-op that answers `{ success: true, message }`.

### `POST /api/log-error`
Client error reports. Whitelisted, truncated fields only (`error|message` 500 chars, `stack`/`componentStack` 2 000, `url` 300). 10 KB body, 20/min/IP. Always `200 { ok: true }`.

### `GET /download`
Serves `dist-release/Trido Setup 1.0.0.exe` if present, otherwise redirects to `https://github.com/Ardelyo/trido/releases/latest/download/Trido-Setup-1.0.0.exe`.

---

## 3. Telemetry endpoints

Telemetry is **disabled by design** in the shipped app (no events leave the machine), but the routes and their hardening are in place. All `/api/ai/telemetry*` routes require `TRIDO_API_TOKEN` when it is set.

| Route | Purpose |
|---|---|
| `GET /api/ai/telemetry?limit=100` | `{ summary, recentLogs, config }` (`limit` 1-500) |
| `GET /api/ai/telemetry/download?format=csv\|json` | Export. CSV cells starting with `= + - @` are neutralised against formula injection |
| `POST /api/ai/telemetry/feedback` | `{ logId, rating: 'good'\|'bad'\|'neutral', feedback? }` |
| `POST /api/ai/telemetry/sync` | Push pending records to the configured sheet |
| `GET /api/ai/telemetry/config` | Public config + Apps Script template |
| `POST /api/ai/telemetry/config` | Change the sink. **Loopback-only unless a token is configured.** |

### Config masking

The Google Sheets webhook URL is a *write capability*, so it is **never returned**. `GET /telemetry/config` and the `config` object in `GET /telemetry` use `getPublicConfig()`:

```json
{
  "googleSheetId": "",
  "googleSheetName": "Trido_Telemetry",
  "googleSheetWebhookUrl": "https://script.google.com/macros/s/AKfy…/exec",
  "webhookConfigured": true,
  "configured": true,
  "autoSync": false
}
```
Only the first four characters of the deployment id are shown (`••••` if the stored value is not an Apps Script URL). A client may echo the masked value back in `POST /telemetry/config`; it is recognised and ignored, so saving the form does not overwrite the real URL. On write, the webhook must be an `https://script.google.com/macros/s/<id>/exec` URL and the sheet id is URL-encoded before use; violations return `400 { success:false, error, code:'invalid_request', field }`.

---

## 4. Socket.IO room protocol

Endpoint: `/socket.io` on the same port as the HTTP server. Implemented in `server/socketHandlers.ts` + `server/roomAuth.ts` (server) and `hooks/useSocketSync.ts` (client). Types: `ClientToServerEvents` / `ServerToClientEvents` in `types.ts`.

### 4.1 Roles and the host token

* A **room id** is 4-64 chars of `[A-Za-z0-9_-]` on the client (generated with `crypto.randomUUID`; the server accepts any non-empty id <= 128 chars). The board creator keeps one id per tab in `sessionStorage` (`trido_host_room`); viewers open `/app?room=<id>`.
* The **first socket to join a room that does not exist becomes the host** and receives a secret `hostToken` once, in `room-role`. Only its SHA-256 hash is stored/persisted. The client keeps the token in `localStorage` (`trido_host_token_<roomId>`).
* Everyone else is a **viewer**. Re-joining with the matching token (e.g. after a reload) restores host rights; a wrong token yields `viewer`.
* **Write events (`canvas-update`, `canvas-delta`, `viewport-update`, `dom-elements-update`) are accepted only from a socket that is a member of the room *and* holds host rights.** Anything else is silently dropped (no error is emitted, nothing is broadcast, nothing is persisted).

### 4.2 Events

| Event | Direction | Payload | Notes |
|---|---|---|---|
| `join-room` | C → S | `{ roomId, hostToken? }` (legacy: a bare `roomId` string) | Creates the room if needed. Server replies with `room-role`, then the initial state. |
| `room-role` | S → C | `{ roomId, role: 'host' \| 'viewer', hostToken? }` | `hostToken` is present **only** when a new token was issued (first join / legacy room claim). Sent before the initial state. |
| `canvas-init` | S → C | Fabric JSON (array or `{ objects }`) | Initial snapshot (`[]` for a new room). |
| `viewport-update` | both | C → S `{ roomId, viewport }`; S → C `{ socketId, viewport }` | `viewport` = 1-16 finite numbers (`[zoom,0,0,zoom,panX,panY]`). Initial value sent on join if known. |
| `dom-elements-init` | S → C | `Record<string, DomElementState>` | Widgets, sent on join if the host published any. |
| `canvas-update` | both (host writes) | C → S `{ roomId, data }`; S → C `data` | Full snapshot, replaces room state. |
| `canvas-delta` | both (host writes) | `{ roomId, delta: { action: 'add'\|'modify'\|'remove', objectId, objectData? } }` | `objectData` required unless `remove`. Applied to the stored state (<= 50 000 objects). |
| `dom-elements-update` | both (host writes) | C → S `{ roomId, domElements }`; S → C `domElements` | Plain object only (no arrays). |
| `sync-error` | S → C | `{ message, code? }` | e.g. `rate_limited` (too many rooms), `server_full`. Rejected *writes* do not produce this event. |

Classroom quiz / student events (`student-join`, `quiz-answer`, `quiz-control`, `quiz-results-request` and their server replies) are declared in `types.ts` and handled in `server/socketHandlers.ts` with their own per-socket limits and server-side redaction of answer keys; they are not specified here yet.

### 4.3 Payload caps and server limits (`constants.ts` → `CONFIG.server`)

| Limit | Value |
|---|---|
| `canvas-update` and `dom-elements-update` payload (JSON length) | 5 000 000 chars |
| `canvas-delta` payload | 1 000 000 chars |
| `viewport-update` payload | 2 000 chars, at most 16 numbers |
| Engine message cap (`maxHttpBufferSize`) | 6 000 000 bytes |
| Objects per room via deltas | 50 000 |
| Rooms per server | 500 (idle ones are evicted first; otherwise `sync-error: server_full`) |
| Rooms per socket | 8 |
| Room creation | 60 per 10 min per IP |
| Idle TTL | 24 h with no connected sockets (sweep every 10 min) |
| Persistence | coalesced async write, 2 s debounce, flushed synchronously on `SIGTERM`/`SIGINT` to `ROOMS_FILE_PATH` |

Oversized payloads are dropped and logged (`Rejected oversized ...`); they are not echoed back.

### 4.4 Minimal example (Node)

```ts
import { io } from 'socket.io-client';
const s = io('http://localhost:3000', { transports: ['websocket'] });
s.on('room-role', ({ role, hostToken }) => console.log(role, hostToken)); // 'host' + token for a fresh room
s.emit('join-room', { roomId: 'demo-room-1' });
// later, to resume as host:  s.emit('join-room', { roomId: 'demo-room-1', hostToken });
```

The Playwright suite exercises exactly this contract: `e2e/room-sync.spec.ts`.

---

## 5. AI function-calling declarations

Declared in `server/aiTools.ts`; the Vercel handler `api/ai/generate.ts` loads the same declarations and falls back to an aligned inline copy.

| Tool Name | Purpose | Key Parameters |
|-----------|---------|----------------|
| `render_mermaid` | Renders an interactive Mermaid `mindmap` or `flowchart` SVG widget (sanitized via the 5-layer `sanitizeMermaidCode`). | `title`, `code`, `gridPosition` |
| `add_component` | Spawns an interactive classroom widget (`TIMER`, `QUIZ`, `CALCULATOR`, `NOTES`, `PERIODIC_TABLE`, `UNIT_CONVERTER`, `ATTENDANCE`, `SPIN_WHEEL`, `SCOREBOARD`, `MATH_GRAPH`). | `componentType`, `configJson`, `gridPosition` |
| `update_component` | In-place mutation of an existing widget by `targetId`. | `targetId`, `configJson` |
| `edit_component` | One-operation precise edit (document blocks, diagram nodes, quiz questions, list items). | see `utils/boardEdit.ts` |
| `render_custom_app` | Sandboxed HTML/CSS/JS simulation inside `AppBuilderTool.tsx` (iframe without `allow-same-origin`). | `title`, `html`, `css`, `js`, `gridPosition` |
| `control_viewport` | Navigates the camera. | `action`, `x`, `y`, `zoomLevel` |
| `create_shape` / `add_text_label` / `connect_nodes` | Native Fabric.js shapes, labels and connectors. | `shapeType`, `text`, `gridPosition` |
| `modify_object` / `delete_object` / `clear_canvas` | Mutate or remove objects by `targetId`. | `targetId`, `action` |

Raw widget HTML returned by the model (`RENDER_HTML`, room-synced `dom-elements`) is rendered through the DOMPurify-based sanitizer in `utils/sanitizeHtml.ts`: `<script>`, `<iframe>`, `srcdoc`, event-handler attributes and `javascript:` URLs are removed. `e2e/widgets-xss.spec.ts` guards this.

---

## 6. Environment variables that affect the API

See [`DEPLOYMENT.md`](./DEPLOYMENT.md#1-environment-variables-reference-env) for the full list. The ones that change API behaviour: `TRIDO_API_TOKEN`, `TRIDO_DEBUG_ERRORS`, `TRUST_PROXY`, `ALLOWED_ORIGIN`, `AI_MODE`, `OLLAMA_BASE_URL`, `OLLAMA_API_KEY`, `GEMINI_API_KEY`, `GCP_SERVICE_ACCOUNT_KEY`, `ROOMS_FILE_PATH`, `PORT` / `SERVER_PORT`.
