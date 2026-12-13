# Trido — AI-Powered Smartboard for Inclusive Classroom Education

[![CI — Typecheck, Test & Build](https://github.com/Ardelyo/trido/actions/workflows/ci.yml/badge.svg)](https://github.com/Ardelyo/trido/actions/workflows/ci.yml)
[![Release v1.1.0](https://img.shields.io/badge/release-v1.1.0-1550aa?style=flat-square)](https://github.com/Ardelyo/trido/releases/latest)
[![Live demo](https://img.shields.io/badge/live_demo-trido.vercel.app-ffcc00?style=flat-square&labelColor=0a1a3a)](https://trido.vercel.app)
[![Tests](https://img.shields.io/badge/tests-669%20unit%20%2B%20157%20agent%20eval-10b981?style=flat-square)](#6-testing--quality-gates)
[![License: MIT](https://img.shields.io/badge/license-MIT-0a1a3a?style=flat-square)](./LICENSE)

> *"Technology is abundant. But the people who actually care about inclusion — those are rare."*

**Trido** (**Tri**: *Teacher, Student, Technology* + **Do**: *Make it work, make it matter*) is a voice-first, AI-powered spatial smartboard built for educators — especially teachers with physical disabilities whom standard mouse-and-keyboard software leaves behind.

- **🌐 Live Web App:** [trido.vercel.app](https://trido.vercel.app)
- **🧑‍⚖️ Judging Trido 2.0?** Use the live web app: no install, no account, no key. See [`JURY_INSTALL_GUIDE.md`](./JURY_INSTALL_GUIDE.md).
- **🪟 Windows desktop app (legacy v1):** no longer offered. It was built before Trido 2.0, had no agent network and was not code-signed, so the download was removed.
- **📚 Documentation Hub:** [`docs/README.md`](./docs/README.md)
- **🏆 Recognition:** **2nd Place Worldwide** — *Gemma 4 Good Hackathon by Google*

<img src="docs/assets/trido-2-landing.jpg" alt="Halaman depan Trido 2.0 di trido.vercel.app: Ucapkan pelajarannya. Mainkan hasilnya." width="100%">

*Trido 2.0 web landing at [trido.vercel.app](https://trido.vercel.app) — "Ucapkan pelajarannya. Mainkan hasilnya."*

---

## 1. The Story Behind Trido

This project did not start from a pitch deck. It started from watching a real teacher in a real classroom.

**Pak Damar** (*Dadan Mochammad Ramdhan*) is a Bahasa Indonesia teacher in Bandung, Indonesia. He teaches with passion, patience, and depth while living with physical disabilities affecting both his hands and legs. Most digital whiteboards assume a user who can simultaneously click, drag, hold, resize, and type across tiny UI controls. Pak Damar shouldn't have to work around inaccessible software — he should just be able to teach.

We co-designed Trido with Pak Damar for real classroom instruction:
- **Zero-Touch Hands-Free Voice Control:** Speak naturally (`"Trido, buat peta konsep tentang fotosintesis"`, `"Pasang timer sepuluh menit"`).
- **Continuous In-Place Board Mutation:** Say `"Tambahkan cabang baru pada peta konsep tadi"` and Trido updates the existing diagram in-place instead of dumping duplicate widgets.
- **100% Offline Local AI Capability:** Works without internet in Indonesian schools using local Ollama (`trido-model:latest`, `trido-gemma:2b`, `gemma4:e2b`, `ornith-1.5:9b`) and offline Faster-Whisper speech-to-text.

---

## 2. Quick Start

### Option A — Live web app *(recommended for judges)*
Open **[trido.vercel.app](https://trido.vercel.app)** in Chrome or Edge. No install, account or key is needed: the default AI is funded by the site, with daily limits. Step-by-step test: [`JURY_INSTALL_GUIDE.md`](./JURY_INSTALL_GUIDE.md).

### Option B — 1-Click Localhost Launcher (`start.bat` on Windows)
1. Clone or unzip this repository.
2. Double-click **`start.bat`**.
3. It checks Node.js, installs dependencies on first run, starts the server on `http://localhost:3000`, and opens the Smartboard in Chrome/Edge.

### Option C — Developer CLI (Windows / macOS / Linux)
```bash
git clone https://github.com/Ardelyo/trido.git
cd trido
npm install
cp .env.example .env
npm run dev
```
Open **`http://localhost:3000/?app=true`** for the Smartboard (or **`http://localhost:3000`** for the Landing Page).

A local copy has no AI until you add a key: set `ANTHROPIC_API_KEY` in `.env` for the default agent AI, or add your own key in **Pengaturan → Asisten AI**. Never commit `.env`.

### Legacy — Windows desktop app (v1)
The old Windows installer was Trido v1 (Gemma 4 Good era). It predated the agent network, the default AI and the new teaching flow, and it was not code-signed, so it is no longer offered. The Electron build scripts are still in the repo for anyone who wants to build a desktop app from source.

---

## 3. AI Model & API Key Configuration

Trido supports a **Hybrid Cloud + 100% Offline Local AI** architecture configurable directly from **Settings (⚙️) → AI Configuration**:

| Mode | Model(s) | Requirements | Cost & Privacy |
|------|----------|--------------|----------------|
| **🏠 Ollama Local (Offline)** | `gemma4:e2b` (download from Settings), or `trido-model` / `trido-gemma:2b` built from `scripts/` | [Ollama](https://ollama.com) installed locally | Free; the fallback assistant runs offline |
| **✨ Google Gemini Cloud** | `gemini-3.8-flash` (Default)<br>`gemini-2.5-flash` / `gemini-2.5-pro` | Personal [Google AI Studio API Key](https://aistudio.google.com/apikey) (`GEMINI_API_KEY`) | Free tier available; key stored locally in browser |
| **🌐 Claude (hosted site)** | `claude-haiku-5-5` for commands, `claude-sonnet-5-5` for writing lessons and questions | `ANTHROPIC_API_KEY` on the server | Funded by the publisher, with daily limits |

### Pulling Local Trido Models via Ollama
```bash
ollama pull ornith-1.5:9b && ollama create trido-model -f scripts/Modelfile.trido-model
# or lightweight edge model (2.5 GB):
ollama pull gemma4:e2b
```
*(Settings can download `gemma4:e2b` for you.)*

---

## 3a. Open Agentic Web (Agen Kelas)

Trido is an [open agentic website](https://github.com/cognizant-ai-labs/agentic-web). Its classroom agent network is published as data and runs **in the teacher's browser**. Every request typed or spoken in **Asisten** runs through the agent network, on the site's default AI (no key needed) or on the teacher's own key if one is set. A request with an image or document attached goes to Trido's server AI.

**How a request runs**

1. The challenge's reference runtime (`public/runtime/`, unchanged) loads `agent-manifest.json` and `trido_classroom.network.json` and runs the agents in the browser ([`services/agentRuntime.ts`](services/agentRuntime.ts)). Its own chat widget is not mounted: Trido's chat is the interface.
2. The front agent `trido_assistant` works the board and delegates to `lesson_designer` (Kurikulum Merdeka lesson flows), `assessment_designer` (Bloom-levelled quizzes) and `inclusion_coach` (differentiation, accessibility).
3. Every board operation is a `website_*` site action ([`public/site-actions.js`](public/site-actions.js)) that drives the same action queue as Trido's voice commands ([`services/agenticBoard.ts`](services/agenticBoard.ts)): the agent cursor animates, cards are placed where they fit, and **one request is one undo** (*Batalkan*).
4. The chat shows the work live: which specialist is working and each board action, then the answer with numbered, clickable sources.

**Grounding**

- `search_knowledge`: Trido's teaching knowledge base ([`public/knowledge/kb.json`](public/knowledge/kb.json), 46 entries with sources: Kurikulum Merdeka, Pembelajaran Mendalam, KKTP, assessment and Bloom, strategies, inclusion, subject tips).
- `search_web`: Wikipedia (Indonesian, then English) through its public API ([`public/knowledge/web.js`](public/knowledge/web.js)); only the search words are sent. The teacher is asked first (*Tanya dulu*), can allow it always, or turn it off: the spec's third-party consent rule.
- Facts are cited as `[n]`; notes on the board carry a *Sumber* list; pictures come from Wikimedia with a caption and source link.

| Public file | What it is |
|---|---|
| [`/agent-manifest.json`](public/agent-manifest.json) | Site manifest: network, router, peer policy, actions |
| [`/trido_classroom.network.json`](public/trido_classroom.network.json) | Resolved network, built from [`trido_classroom.hocon`](public/trido_classroom.hocon) |
| `/runtime/` | The browser runtime from the challenge's agentify-website skill (unchanged) |
| [`/site-actions.js`](public/site-actions.js) | The 17 typed actions the agents may call (3 reads, 14 that act on the board) |
| [`/bridge/`](public/bridge/) | What other agent sites may call: the knowledge search, for every site |
| `/.well-known/nsdeploy*.json`, `/agent-mcp.json` | Discovery files (generated) |

**Network URL:** `https://trido.vercel.app/trido_classroom`

**Board actions:** `get_board_state`, `search_knowledge`, `search_web` (read); `add_lesson`, `add_note`, `add_diagram`, `add_image`, `add_quiz`, `add_interactive_app`, `add_classroom_tool`, `edit_board_item`, `update_classroom`, `manage_pages`, `point_at_board`, `read_aloud`, `undo_last_ai_change` (write, shown live in the chat and undoable); `start_new_board` (irreversible, always confirmed in Trido's dialog with what would be lost).

**Default AI, no key needed:** the manifest declares a publisher-funded router (`llm_router.publisher_funded`, spec §4 "Default inference"): `/api/agent/v1/chat/completions`, an OpenAI-compatible endpoint ([`server/agentGateway.ts`](server/agentGateway.ts)) that translates each request for the Claude API ([`server/claudeChat.ts`](server/claudeChat.ts)) with the server's own key. A visitor needs no key; the browser sends none. Everyday commands go to Claude Haiku 5.5 and the lesson and assessment designers to Claude Sonnet 5.5, both at medium effort; if Sonnet declines a request on safety grounds, Anthropic retries it on another Claude model. The server fixes the model and output size, passes only allowlisted request fields, accepts requests from the site's own origin, and limits calls per minute and per day (per client and for everyone). It stops calling for ten minutes when the key is refused or the credit has run out. The older Vertex routes under `/api/ai` stay off on Vercel unless `HOSTED_VERTEX=on`. Settings (environment variables): `ANTHROPIC_API_KEY` (required), `AGENT_GATEWAY=off` (kill switch), `AGENT_RATE_PER_MIN` (20), `AGENT_DAILY_PER_IP` (100), `AGENT_DAILY_GLOBAL` (300), `AGENT_MODEL`, `AGENT_WRITER_MODEL`, `AGENT_EFFORT` (medium), `AGENT_MAX_TOKENS` (8192), `AGENT_ALLOWED_ORIGINS`. Counters live in memory per server instance, so on serverless hosting they are best effort: the hard stop on spending is the account's credit, so keep automatic reload off. Without a key, `/api/agent/v1/status` reports `available:false` and the app asks for the visitor's own key instead.

**Voice:** the browser's own speech recognition turns speech into text, so voice needs no server (Chrome and Edge). That recognition is a service of the browser maker. Browsers without it record audio for the server to transcribe.

**Bring your own key (optional):** Google Gemini (a Gemini key already in Trido's settings is reused), Mozilla Otari, OpenRouter, Groq, OpenAI, or any OpenAI-compatible provider that allows browser requests. A teacher's key wins over the default AI. It is stored only in this browser, sent only to the chosen provider, and can be deleted from the settings.

**Declines honestly:** report-card grades, Dapodik or other school systems, messaging students or parents, websites other than Wikipedia search.

```bash
npm run agentic:build   # rebuild the network JSON + discovery files after editing the .hocon or manifest
npm run agentic:check   # same checks, no writes
npm run agentic:test    # runtime checks with a scripted model and a Wikipedia fixture (no LLM or network calls)
```

## 4. System Architecture

```text
Teacher Input (Voice / Hands-Free / Chat / Document Upload)
   │
   ├─► Spoken Number & Prefix Normalizer ("lima belas menit" → "15 menit")
   │
   ├─► Jev-1 Reflex Engine (<15ms, Zero LLM Roundtrip)
   │     ├── Instant Classroom Tools (Timer + custom duration, Calculator, Attendance, Spin Wheel, Scoreboard)
   │     ├── Canvas & Page Controls (Zoom, Reset View, Add Page, Undo / Redo)
   │     └── In-Place Diagram Target Locking (locks onto active Mermaid/Markmap ID for modifications)
   │
   └─► System 2 Agentic Brain (Ollama Local / Gemini Cloud / Vertex AI)
         ├── Intent Classifier ('navigation' | 'modification' | 'question' | 'creation')
         ├── Tool Call Validator & Auto-Fixer (server/aiTools.ts + hooks/useGeminiBrain.ts)
         ├── 5-Layer Deterministic Mermaid AST Sanitizer & Self-Healing Renderer (utils/mermaidSanitizer.ts)
         ├── Spatial Occupancy Grid & Bezier Agent Cursor (services/spatialOccupancyGrid.ts)
         └── Real-Time Socket.IO Delta Broadcast (hooks/useSocketSync.ts → Student Viewers)
```

### Key Architectural Highlights
- **120 FPS Tactile Minimalism:** GPU-composited `translate3d(-50%, -50%, 0)` DOM widget overlay (`components/DomOverlay.tsx`) with `transition: none` during `requestAnimationFrame` drag/resize.
- **5-Layer Zero-Syntax-Error Mermaid Engine (`utils/mermaidSanitizer.ts`):** Deterministically strips unescaped parentheses, brackets, colons, and Markdown bullets in mindmap child nodes, enforces a single `root((Title))` node, quotes special flowchart labels, and self-heals corrupted diagrams automatically.
- **Multilingual & UN Language Support (`utils/translations.ts`):** Full interface and voice (STT/TTS) localization across **11 languages** (`id`, `en`, `ar`, `zh`, `fr`, `ru`, `es`, `ja`, `ko`, `de`, `pt`) + offline Faster-Whisper (`server/whisperService.py`) for 99+ languages.

---

## 5. Project Structure

```text
trido/
├── App.tsx                         # Main Smartboard shell, header, left navigation & Asisten drawer
├── store.ts                        # Zustand global state (multi-page sync, DOM widgets, AI & voice state)
├── types.ts                        # Shared TypeScript interfaces & Socket.IO event contracts
├── constants.ts                    # Central model, timeout & server configuration
├── server.ts                       # Express + Socket.IO real-time server & Vite middleware
├── start.bat                       # 1-click Windows localhost launcher
│
├── components/
│   ├── CanvasManager.tsx           # Fabric.js infinite canvas, multi-page state & undo/redo stack
│   ├── DomOverlay.tsx              # 120 FPS GPU-composited widget overlay & Fullscreen Focus Portal
│   ├── ChatInterface.tsx           # Voice Island, Web Speech + Faster-Whisper STT & toolbar bridge
│   ├── MermaidTool.tsx             # Interactive SVG Mermaid Mindmap & Flowchart renderer + live editor
│   ├── ProcessingStatusHud.tsx     # IKEA-style 3-step horizontal progress HUD & pedagogical tips
│   ├── SettingsView.tsx            # AI provider config, 1-click Ollama model downloader & i18n settings
│   ├── ExportDialog.tsx            # Multi-format export (PNG, SVG, PDF, Markdown, HTML, Moodle GIFT)
│   ├── landing/                    # Bilingual (ID/EN) interactive product landing page
│   ├── smartboard/                 # Dock, Radial & Classic toolbar layout modes
│   └── *Tool.tsx                   # 11 built-in classroom tools (Timer, Quiz, Notes, Periodic Table, etc.)
│
├── hooks/
│   ├── useGeminiBrain.ts           # Jev-1 Reflex Engine, Intent Classifier & System 2 tool orchestration
│   ├── useAgentProcessor.ts        # Sequential async action queue executor & Bezier cursor animation
│   ├── useAmbientListener.ts       # Hands-free classroom voice listener ("Trido, ...")
│   ├── useSocketSync.ts            # Host ↔ Viewer real-time canvas, viewport & DOM delta sync
│   └── useAiStatus.ts              # Live AI provider & Ollama model status polling
│
├── server/
│   ├── aiRouter.ts                 # /api/ai/* Express router with SSRF protection & status caching
│   ├── aiTools.ts                  # Function declarations, system prompt builder & tool call validator
│   ├── ollamaAdapter.ts            # Local Ollama REST adapter & streaming model pull
│   ├── geminiAdapter.ts            # Google AI Studio (@google/genai) adapter
│   ├── vertexAdapter.ts            # Google Cloud Vertex AI adapter
│   ├── whisperAdapter.ts           # Node ↔ Python Faster-Whisper bridge
│   └── whisperService.py           # Offline Faster-Whisper (CTranslate2) speech-to-text service
│
├── utils/
│   ├── mermaidSanitizer.ts         # 5-layer deterministic Mermaid AST sanitizer & self-healing fallback
│   ├── mindmapLayout.ts            # Hierarchical mindmap node layout engine
│   ├── smartExport.ts              # XSS-safe HTML, Markdown, Printable Worksheet & GIFT exporters
│   ├── documentParser.ts           # Client/server PDF, DOCX, PPTX, XLSX & text parser
│   ├── translations.ts             # 11-language i18n dictionary & fallback resolver
│   └── sounds.ts                   # Web Audio API synthesized UI & voice feedback
│
├── electron/                       # Standalone desktop app (main.ts, preload.ts, splash.html, setup.html)
├── api/                            # Vercel serverless API functions (/api/ai/*, /api/health)
├── tests/                          # Vitest unit, integration and agent-evaluation tests
└── docs/                           # Comprehensive technical, pedagogical & research documentation
```

---

## 6. Testing & Quality Gates

All pull requests and commits to `main` are validated by [`.github/workflows/ci.yml`](./.github/workflows/ci.yml):

```bash
npm run check          # Strict TypeScript compilation check (tsc --noEmit)
npx vitest run --exclude "tests/eval/**"   # 669 unit & integration tests in 66 files
npm run eval           # Agent evaluation (26 scenarios) and adversarial tests: 157 tests, no model or key
npm run agentic:check && npm run agentic:test   # Open agentic web build check + 17 network tests
npm run build          # Build production frontend & PWA bundle (dist/)
npm run build:electron:win  # Package Windows installer (dist-release/Trido Setup 1.0.0.exe)
```

---

## 7. Documentation Hub

See **[`docs/README.md`](./docs/README.md)** for the full index. Key documents:

| Category | Document | Description |
|----------|----------|-------------|
| **Quick Start & Judging** | [`JURY_INSTALL_GUIDE.md`](./JURY_INSTALL_GUIDE.md) | How judges can try Trido 2.0 on the live site, and how to run it locally |
| **Educator Guides** | [`docs/TEACHER_GUIDE.md`](./docs/TEACHER_GUIDE.md) · [`docs/USAGE.md`](./docs/USAGE.md) | Classroom workflows, voice commands & widget guide for teachers |
| **Comprehensive Manual** | [`docs/TRIDO_COMPREHENSIVE_GUIDE_ID.md`](./docs/TRIDO_COMPREHENSIVE_GUIDE_ID.md) · [`EN`](./docs/TRIDO_COMPREHENSIVE_GUIDE_EN.md) | Full end-to-end documentation in Bahasa Indonesia & English |
| **Architecture & API** | [`docs/API_DOCUMENTATION.md`](./docs/API_DOCUMENTATION.md) · [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) | REST endpoints (`/api/ai/*`), Socket.IO events, Docker & Electron packaging |
| **AI Research & Models** | [`docs/TRIDO_MODEL_FINE_TUNING_RESEARCH_REPORT.md`](./docs/TRIDO_MODEL_FINE_TUNING_RESEARCH_REPORT.md) | Teacher-Student distillation (`trido-model:latest` & `trido-gemma:2b`) & benchmarks |
| **Governance & Security** | [`CONTRIBUTING.md`](./CONTRIBUTING.md) · [`SECURITY.md`](./SECURITY.md) · [`CHANGELOG.md`](./CHANGELOG.md) | Contribution rules, security architecture & release changelog |

---

## 8. License & Official Copyright

```text
TRIDO 2026
Hak Cipta Terdaftar Kementerian Hukum Republik Indonesia
(Ministry of Law, Republic of Indonesia)
Copyright (c) 2026 TRIDO by Ardellio Satria Anindito
```

- **Source Code & Software:** Licensed under the [MIT License](./LICENSE).
- **Documentation & Research Deliverables:** Licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **AI Models:** Gemma models are subject to the [Gemma Terms of Use](https://ai.google.dev/gemma/terms).
