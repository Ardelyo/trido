# Voice control: "Hey Trido" drives the board and the app

Date: 2026-12-09 · Status: awaiting the owner's approval

## Why

Trido began with Pak Damar, a teacher with a physical disability. Today a teacher still has to
walk to the board, tap through menus and type to get things done. The owner wants a teacher to
stand in front of the class, say "Hey Trido, …" and have the board respond: point at what the
teacher is explaining, rearrange itself, open any screen or tool, and keep the lesson moving with
as few words as possible. It must be easy, work on common classroom hardware, and be friendly to
people with disabilities. It is also the clearest demo of an *agentic* website for the Open Agentic
Web Challenge (deadline 2027-01-11).

## What the owner asked for (their words, paraphrased)

1. **Show on the board**: "Hey Trido, garisin bagian A", "lingkari bagian B", "lingkari yang aku
   tunjukkan".
2. **Arrange the board**: "geserkan card-nya", "organisir / rapikan".
3. **Drive the whole app**: "buka pengaturan", "buka alat …", "buka itu".
4. **Predict the lesson flow** "tanpa banyak kata": Trido knows what comes next and prepares it.
   **Decision: it waits for "lanjut"; it never changes the board on its own.**
5. Fewer clicks overall; easy; compatible; disability-friendly.

**Decision: three layers** (see Approaches).

## Goals

- Every command below works by voice after the wake word, and the common ones feel instant.
- "Hey Trido" is always one tap away, visible, and says what it heard.
- Marks, moves and arrangements are undoable like any other change (one undo per command).
- The same actions are available to the agent team and to other agentic sites (public manifest).

## Non-goals

- Pointing from a distance by camera / hand tracking. "Yang aku tunjukkan" means what the teacher
  last touched or selected on the board.
- Trido acting on its own predictions. It prepares; the teacher says "lanjut".
- A new speech engine. We use the browser's speech recognition already in the app.

## Anti-goals (would be a failure even if it technically works)

- A simple command ("buka pengaturan") that takes more than ~1 s, or goes to the AI team.
- The board changing while the teacher is still explaining (moving cards, new content) without a
  command.
- Trido talking a lot. Replies to commands are one short line, or silence plus a visible change.
- Mishearing classroom chatter as a command: nothing happens without the wake word (existing rule
  stays), and destructive commands keep the spoken "ya" confirmation.

## How it works today (relevant parts)

- `hooks/ambientCommands.ts` (pure, unit tested) strips the wake word ("Trido", "Tri do", "Hey
  Trido") and matches fixed commands: timer, attendance, spin wheel, calculator, quiz, reset view,
  undo/redo, add page, clear board (with spoken "ya"). Anything else goes to the AI **only** if it
  starts with one of a few verbs ("buat", "jelaskan", …); other sentences are silently dropped.
- `hooks/useAmbientListener.ts` runs continuous Web Speech recognition. It is only reachable by
  turning on Mode Asistif in Settings and then pressing "Suara" in `components/AssistiveDock.tsx`.
- The agent team runs headless behind the Asisten (`services/agentRuntime.ts`, `agentChat.ts`).
  Board actions live in `services/agenticBoard.ts` (`window.TridoBoard`) and are exposed to agents
  by `public/site-actions.js` (15 actions: add_note, add_lesson, edit_board_item, manage_pages, …).
- Drawings are Fabric.js objects; AI cards are DOM overlays (`domElements` in the store) with a
  Fabric placeholder rect. Undo of a whole agent turn exists (`undo_last_ai_change`).
- Screens: Settings, Export, Guide are local `useState` in `App.tsx`; History is in the store.
- `store.ts` has a `lessonPlan` with phases, but lessons from `add_lesson` are not linked to it.

## Approaches considered

| | How a command is understood | Trade-off |
|---|---|---|
| A | Every command goes to the agent team | Most flexible; 10–50 s per command. Rejected: too slow, worst for a disabled teacher. |
| B | Only fixed phrases, in the browser | Instant, free, offline; rigid: "garis bawahi kata fotosintesis dong" fails. Rejected alone. |
| **C (chosen)** | **Three layers**: fixed phrases → one fast model call → agent team | Instant for common commands, still understands free phrasing; slightly more to build. |

## Design

### 1. Always-ready listening ("Dengar")

- A **Dengar** button in the bottom bar (next to the existing mic), visible to everyone, not only in
  Mode Asistif. On: blue, with a live caption of what was heard; off: neutral.
- Keyboard shortcut and an accessible label; state is announced to screen readers (`aria-live`).
- Turning it on asks for microphone permission once (browser prompt). A one-line note explains
  that Trido only acts after "Trido", and that audio is handled by the browser's speech service.
- When speech recognition is not available (e.g. Firefox), the button explains it and offers the
  typed Asisten instead. (Compatibility: Chrome, Edge, Android Chrome; Safari partial.)
- Feedback after each command: a short chime + the caption turns into what Trido did ("Dilingkari:
  kartu Kuis Siklus Air") for ~3 s. No spoken reply unless the teacher turned voice replies on.

### 2. Three layers

1. **Layer 1, fixed phrases (browser, instant, offline).** Extend `ambientCommands.ts`. New kinds:
   - App: open/close settings, export, history, guide, Asisten; Mode Kelas on/off; next/previous
     page; zoom in/out; fullscreen; "berhenti" (stop the agent).
   - Board: `mark` (underline / circle / highlight) with a target phrase; `move` (left/right/up/
     down/center + target); `arrange` ("rapikan papan"); `focus` ("perbesar kartu X");
     `remove_marks` ("hapus coretan / tanda").
   - Lesson: `next` ("lanjut", "berikutnya") and `previous` ("kembali").
2. **Layer 2, one fast model call (~2–4 s).** If layer 1 finds nothing, send the sentence plus a
   short list of card titles on the board to one model call (the existing gateway, low reasoning)
   that must answer with exactly one command in the same command format, or "content" if it is a
   request for new material. No tool loop, no board writes from this call.
3. **Layer 3, agent team.** "Content" requests ("jelaskan…", "buat kuis…") and "lanjut" when the
   next step needs new material go to the agent team as today. The verb whitelist is removed:
   anything after the wake word that layers 1–2 cannot place goes here.

### 3. Board actions (one set, shared by all layers and by agents)

New methods on `window.TridoBoard`, also added to `site-actions.js` and the public manifest so the
agent team and other agentic sites can call them:

- `markText({ target, style })`: style is `underline | circle | highlight`. Finds the target text
  inside the cards on the current page (case- and accent-insensitive; prefers the card that is
  selected or was touched last), measures its on-screen box, and draws a Fabric mark over it in
  board coordinates: yellow highlight (brand sun at ~45%), blue underline, or a hand-drawn-looking
  blue ellipse. If the target is a card title or "kartu X", the whole card is marked. Marks are
  tagged so they can be listed and removed together, and they follow their card when it moves.
- `markHere({ style })`: marks the card or spot the teacher touched/selected in the last ~15 s
  ("lingkari ini", "lingkari yang aku tunjukkan"). If nothing was touched, Trido says so.
- `removeMarks()`.
- `moveCard({ target, direction | position })`: by title, "ini" (selected/last touched), or "yang
  baru". Directions move by one card width or to a named region (left, right, top, center).
- `arrangeBoard({ by })`: lays the cards on the page out in reading order without overlaps
  (lesson phases left-to-right, then other cards), then fits the view (existing readable fit).
- `focusCard({ target })`: zooms the view to one card (readable size, not covered by the drawer).
- `openView({ view })` / `closeView`: settings, export, history, guide, assistant, tool panels.
  Requires lifting Settings/Export/Guide open state from `App.tsx` into the store.

When a target matches several things, Trido picks the best match, marks it, and the caption says
which one ("Dilingkari: 'fotosintesis' di kartu Catatan"); "bukan, yang lain" moves to the next
match. When nothing matches, the caption says what it could not find. Each command is one undo step.

### 4. Predicting the lesson flow ("lanjut")

- When the agent team places a lesson (`add_lesson`), Trido records its sequence: Memahami →
  Mengaplikasi → Merefleksi, plus the quiz, as the current lesson plan (link `add_lesson` to
  `lessonPlan`). For a lesson made of loose cards, the plan is inferred from what is on the board.
- Trido keeps a "next step" ready: which card to focus next, and, at the end, a suggested follow-up
  (quiz, reflection prompt, summary). It is shown as one quiet chip ("Berikutnya: Mengaplikasi")
  near the bottom bar and in the Asisten suggestions. Nothing changes on the board.
- "Trido, lanjut" → focus the next phase card (and mark its key idea), or, when the next step needs
  new material, ask the agent team for it. "Trido, kembali" goes back one step.
- No proactive speech, no automatic board changes.

### 5. Ease of use and accessibility

- Every voice command has a visible equivalent; no feature is voice-only.
- Fewer clicks: Dengar is one tap; "lanjut" replaces several taps (pan, zoom, find the card).
- Contrast and target sizes follow the existing tokens (44 px, 56 px in Mode Kelas); captions use
  `aria-live="polite"`; marks use colour **and** shape (underline vs circle), never colour alone.
- A short "Perintah suara" card in Panduan Guru and in the welcome card lists example phrases.

## Testing

- Unit tests for every new layer-1 phrase (Indonesian and English variants, with and without
  "hey"), the layer-2 response parser (bad JSON, unknown command, "content"), and target matching
  (accents, partial words, several matches).
- Browser tests through the real board: mark text in a note, mark a touched card, move, arrange,
  open/close each screen, "lanjut" through a three-phase lesson; each undone with one undo.
- Real-voice smoke test by the owner on a laptop and a phone.

## Left to the builder

- Exact phrase lists and regexes; the layer-2 prompt; how marks are drawn (Fabric objects) and kept
  attached to cards; the arrange algorithm; where the Dengar button sits on small screens; how long
  "last touched" stays valid (proposal: 15 s).

## Decided by the owner

- **Marks persist and can be removed.** A mark stays like highlighter ink until removed. It is saved
  with the session, appears in exports and history previews, follows its card when the card moves,
  and is sent to student screens when a live room exists. It is removed by voice ("hapus tanda"),
  by a tap on the mark, or by undo. Because cards are DOM overlays above the Fabric canvas, a mark
  must be stored with the card (or drawn on a layer above cards), not as a plain Fabric object
  under it: the builder decides which.

## Decided after the builder check (my calls, owner to check)

- **Undo**: every voice command (and layer-2 command) runs as one Trido change using the existing
  per-turn transaction (`aiTransaction`), extended to snapshot card positions/sizes and marks.
  The result bar's "Batalkan" and spoken "Trido, batalkan" undo the last Trido change; the
  canvas Undo button keeps undoing ink. A full unified undo stack is out of scope.
- **Phrases**: "hapus tanda" / "hapus lingkaran" / "hapus stabilo" remove only Trido's marks.
  "hapus coretan" / "bersihkan papan" keep their current meaning (clear board, spoken "ya").
- **Budget and safety**: the owner said cost is not a concern. Anything sent to layer 3 shows a
  short "Mengirim ke Asisten…" step in the caption that "batal" or a tap cancels for ~2 s before
  the agent starts. Layer 2 uses the teacher's own key when one is set, else the gateway. When
  no AI is available, the caption says so; layer 1 keeps working offline.
- **Speech fallback**: the existing server transcription fallback stays only for browsers without
  speech recognition, and the Dengar note says plainly that in that case audio is sent to Trido's
  server to be turned into text.
- **"lanjut"** follows the lesson on the current page (cards with a phase), in reading order; it
  may go to the next page when the lesson continues there. At the end of a lesson, "lanjut" shows
  the suggested follow-up in the caption and needs a second "lanjut" (or "ya") before the agent
  team creates anything.
- **Language**: Dengar listens in the UI language; layer 1 has Indonesian and English phrase tables;
  other UI languages go straight to layer 2.

## Calls I made (owner to check)

- "Yang aku tunjukkan" = last touched/selected on the board, not camera pointing.
- Layer 2 uses the existing publisher-funded gateway (low reasoning).
- Dengar is available to everyone, not only in Mode Asistif; Mode Asistif keeps its big dock.
- Marks: yellow highlight, blue underline, blue circle.
