# Trido 2.0 — Guide for Judges

Trido is a voice-first classroom smartboard, built with Pak Damar, a teacher with motor disabilities.
Its classroom agents plan a lesson and build it on the board, in the teacher's own browser.

## Fastest: the live web app (recommended)

Open **[trido.vercel.app](https://trido.vercel.app)** in Chrome or Edge.
No install, account or key is needed. The default AI is funded by the site and has daily limits.
The interface is in Indonesian.

1. Open the site and go to the board (**Buka papan**).
2. Type: `Siapkan pelajaran siklus air untuk kelas 5` (prepare a water cycle lesson for grade 5).
3. Check the preview, add it to the board, then press **Mulai mengajar** (start teaching).
4. Type: `Pasang timer 10 menit` (set a 10 minute timer).
5. Cross-site call, type: `Tanya VoiceLoom: jadikan ini kalimat pendek untuk dibacakan: Air laut menguap, menjadi awan, lalu turun sebagai hujan.`
   Press **Izinkan sekali** (allow once) on the card that shows where the text goes.
6. Optional, your own model: menu **...** > **Pengaturan** > **Asisten AI** > **Lanjutan**.
   Your key stays in your browser and goes only to the provider you choose.

Voice (“Hey Trido”) uses the browser's own speech recognition, so it works best in Chrome and Edge.

## Open agentic web files

| What | Address |
| --- | --- |
| Network URL | https://trido.vercel.app/trido_classroom |
| Manifest | https://trido.vercel.app/agent-manifest.json |
| Network (JSON) | https://trido.vercel.app/trido_classroom.network.json |
| Network (HOCON source) | https://trido.vercel.app/trido_classroom.hocon |
| Peer links | https://trido.vercel.app/links.json |
| Action bridge for other sites | https://trido.vercel.app/bridge/action-bridge.html |

More detail: [`docs/SUBMISSION_OPEN_AGENTIC_WEB.md`](docs/SUBMISSION_OPEN_AGENTIC_WEB.md).

## Run it yourself (optional)

Needs Node.js 22.

```bash
git clone https://github.com/Ardelyo/trido.git
cd trido
npm ci
cp .env.example .env
npm run dev
```

Open `http://localhost:3000/?app=true`. A local copy has no AI until you add a key:
set `ANTHROPIC_API_KEY` in `.env` for the default agent AI, or add your own key in the app's settings.
On Windows, `start.bat` does the install and start for you.

Checks that run on every push (see [`.github/workflows/ci.yml`](.github/workflows/ci.yml)):

```bash
npm run check                               # TypeScript
npx vitest run --exclude "tests/eval/**"    # 669 unit and integration tests
npm run eval                                # agent evaluation and adversarial tests, no model or key
npm run agentic:check && npm run agentic:test   # open agentic web build check and 17 network tests
npm run build                               # production build
```

## About the Windows .exe

The `.exe` on the [Releases page](https://github.com/Ardelyo/trido/releases) is **Trido v1**, built for the
Gemma 4 Good Hackathon. It does not include the agent network, the default AI or the new teaching flow,
so please judge Trido 2.0 on the live site. The installer is not code-signed, so Windows shows an
"unknown publisher" warning.
