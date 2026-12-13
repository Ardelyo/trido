# Open Agentic Web Challenge: submission draft

Draft for the Devpost form. Check every line against the **deployed** site before submitting: the
voice, teaching-flow and partner features are live only after their pull requests are merged.

## Text description

**Trido is a classroom smartboard that a teacher can run by asking.** It is built for teachers in
Indonesia and shaped with a teacher who has physical disabilities: they say or type what the class
needs, and a team of agents puts it on the board.

- Plan, prepare, teach and review one lesson: lesson cards, mind maps, diagrams, quizzes, timers,
  spin wheel, scoreboard and attendance.
- Four agents in the teacher's browser: `trido_assistant` (front), `lesson_designer`,
  `assessment_designer`, `inclusion_coach`.
- Facts are looked up in Wikipedia and cited; curriculum advice comes from Trido's knowledge base.
- "Hey Trido" voice control to write, point, move and step through the lesson.
- Works with no key (publisher-funded default model, daily limits) or with the visitor's own router,
  model and key.

## Live site and public files

| What | Address |
| --- | --- |
| Site | https://trido.vercel.app |
| Manifest | https://trido.vercel.app/agent-manifest.json |
| Network (JSON) | https://trido.vercel.app/trido_classroom.network.json |
| Network (HOCON source) | https://trido.vercel.app/trido_classroom.hocon |
| Browser runtime | https://trido.vercel.app/runtime/engine.js |
| Peer links | https://trido.vercel.app/links.json |
| Action bridge for other sites | https://trido.vercel.app/bridge/action-bridge.html |

## How it uses the specification

| Spec | In Trido |
| --- | --- |
| Portable network (§2) | Data-only HOCON, published as resolved JSON; checked by the skill's builder |
| Browser runtime (§3.1) | The reference runtime runs the graph; arguments are validated, an irreversible action asks first |
| Site actions (§3.1) | 17 typed actions (3 reads, 14 that act on the board); only the front agent may write |
| Calling a peer (§3.2) | VoiceLoom, for text rewritten as short spoken sentences. A card shows the destination and the exact text before every call |
| Being called (§3.4) | Public files send CORS headers; the bridge shares one read, the teaching knowledge search |
| Inference (§4) | Default router on Trido's server, or bring your own key, kept in the browser and deletable |
| Privacy (§5) | The board and roster never leave the tab; peers get only the request text |

## What was built during the submission period

Before 11 November 2026 Trido was a smartboard with a single server-side AI call and no agent files.
Since then: the agent network, manifest and in-browser runtime; the default model gateway with
limits; web grounding with citations; the whole-lesson generator with teacher preview; voice control;
the four-step teaching flow; the cross-site bridge and partner call; a 26-scenario agent evaluation
and the instruction fixes it led to; security hardening and tests.

## Testing instructions

The interface is in Indonesian. No account or key is needed.

1. Open https://trido.vercel.app and go to the board.
2. Type: `Siapkan pelajaran siklus air untuk kelas 5` (prepare a water cycle lesson for grade 5).
3. Check the preview, add it to the board, then press **Mulai mengajar** (start teaching).
4. Type: `Pasang timer 10 menit` (set a 10 minute timer).
5. Cross-site call, type: `Tanya VoiceLoom: jadikan ini kalimat pendek untuk dibacakan: Air laut
   menguap, menjadi awan, lalu turun sebagai hujan.` Press **Izinkan sekali** (allow once) on the card.
6. Your own model (optional): menu **...** > **Pengaturan** > **Asisten AI**. Under **Lanjutan** you can
   also try the other offered default models and a longer thinking time.

## Third-party services

nsDeploy browser runtime and agentify-website tools (see their LICENSE files), Wikipedia and
Wikimedia Commons (cited, under their licences), Anthropic Claude API (default models), the browser's
own speech recognition (voice), VoiceLoom (public peer network, contacted only with consent).

## Demo video outline (under 2 minutes, your own voice)

1. 0:00 Who it is for and the problem (a teacher who cannot easily click and drag).
2. 0:20 Ask for a lesson by voice; show the agents working and the preview.
3. 0:55 Teach it: next part, highlight, timer.
4. 1:25 Ask VoiceLoom; show the consent card and the answer.
5. 1:45 The public files and bring-your-own-key.

Use no copyrighted music and avoid third-party logos on screen. If the form or video is in
Indonesian, add an English translation.
