# One screen pattern + voice control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Every app screen opens full-screen in one Trido style, and "Hey Trido" can point at, arrange and drive the board and the app.

**Architecture:** Part A (PR 1): a `useScreens` store and one `Screen` shell replace four different overlay patterns. Part B (PR 2): the existing pure phrase parser grows (layer 1), a one-shot model call translates the rest (layer 2), the agent team keeps content requests (layer 3); all board changes go through `services/boardCommands.ts` and one undo per command.

**Tech Stack:** React 19, TypeScript, Zustand, Tailwind v4 tokens, Fabric.js, Web Speech API, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-09-voice-control-design.md` (Part A comes from the owner's screen complaints of 2026-12-09/10).

## Global Constraints

- Keep the current Trido brand: tokens `trido`, `ink`, `sun`, `paper`; touch targets `min-h-(--hit)`.
- Use `components/ui/Button` (`Button`, `IconButton`); `npm run design:audit` counts must not go up.
- Copy shown to teachers is plain Indonesian: no "Port", "Fabric.js", "Mermaid", "CORS", "Vertex".
- Simple commands never go to the AI and finish within about 1 s.
- Nothing changes on the board without a command; "lanjut" is the only way a suggested step runs.
- Nothing happens without the wake word; clearing the board keeps the spoken "ya".
- One undo per voice command.

## Review Focus

- Esc while a confirm dialog sits on top of a screen: only the dialog closes.
- A target phrase that matches nothing, or several cards: no silent change; the caption says which.
- "Trido" followed by classroom chatter: no board change.
- No speech recognition / no microphone permission: the Dengar button explains, nothing crashes.
- Undo after switching page: refused with a message, never restored onto the wrong page.

---

## Part A — one screen pattern (branch `fix/screens`)

### Task A1: `useScreens` store
**Files:** Create `services/screens.ts`; modify `App.tsx`, `store.ts` (remove `isHistoryOpen`, `toggleHistory`), `components/SaveMenu.tsx`; test `tests/screens.test.ts`.
**Produces:** `type ScreenName = 'settings'|'export'|'guide'|'share'|'history'`; `useScreens: { screen: ScreenName|null; openScreen(n: ScreenName): void; closeScreen(): void }`.
- [ ] Test: opening a second screen replaces the first; `closeScreen` sets `null`. Run (fails), implement, run (passes).
- [ ] Replace the four `useState` flags and `isHistoryOpen` with the store. `npm run check` passes. Commit.

### Task A2: `Screen` shell
**Files:** Create `components/ui/Screen.tsx`; test `tests/screen.test.tsx`.
**Produces:** `<Screen title subtitle? icon? tabs?: {id,label,icon?}[] tab? onTab? actions? onClose>children</Screen>` — `fixed inset-0`, `role="dialog" aria-modal`, header 64 px, tabs as a left rail from `lg` and a scroll row below it, content `max-w-4xl` scrolling.
- [ ] Tests: shows the title as the dialog's name; Esc calls `onClose`; Esc with a `[role=alertdialog]` present does not; the tab button for `tab` has `aria-selected="true"`; focus returns to the opener after unmount.
- [ ] Implement, pass, commit.

### Task A3: move Settings, History, Export, Guide onto `Screen`
**Files:** `components/SettingsView.tsx`, `HistoryView.tsx`, `ExportDialog.tsx`, `QuickGuideModal.tsx`, `ConfirmDialog.tsx` (`role="alertdialog"`).
- [ ] Each renders `Screen`; their own headers, close buttons, backdrops and widths are removed.
- [ ] Guide content becomes task-based "cara pakai": Mulai mengajar, Bicara dengan Trido (voice phrases), Mengatur papan, Alat kelas, Aksesibilitas. No technology names.
- [ ] Browser: each screen fills 1280×656, Esc closes. Commit.

### Task A4: Share that works on the web
**Files:** Create `services/liveShare.ts`; modify `components/ShareDialog.tsx`, `hooks/useSocketSync.ts`; test `tests/liveShare.test.ts`.
**Produces:** `canLiveShare(hostname: string, apiUrl?: string): boolean` (false on `*.vercel.app` without apiUrl; true on localhost, private LAN ranges, or with apiUrl); `shareBoardImage(dataUrl: string, name: string): Promise<'shared'|'downloaded'|'cancelled'>`.
- [ ] Tests for both (stub `navigator.share`/`canShare`; AbortError → `cancelled`).
- [ ] Dialog: "Kirim papan" (gambar, PDF) always; QR + link only when `canLiveShare`. No "Port". Commit.

### Task A5: no overlaps at the bottom
**Files:** `components/ChatInterface.tsx`, `components/AssistiveDock.tsx`.
- [ ] Idle island shows no AI status text (the header already does); it shows text only while listening/thinking/applying or on a voice notice.
- [ ] AssistiveDock sits above the zoom card. Browser check at 1280×656 and 390×844. Full tests, build, push, PR.

---

## Part B — voice control (branch `feat/voice-control`, stacked on A)

### Task B1: layer 1 phrases
**Files:** `hooks/ambientCommands.ts`; test `tests/client_ambientCommands.test.ts`.
**Produces:** new `AmbientCommand` kinds: `open_screen{screen}`, `close_screen`, `assistant{open}`, `density{on}`, `page{dir:'next'|'prev'}`, `zoom{dir:'in'|'out'}`, `stop`, `mark{style:'underline'|'circle'|'highlight', target:string|null}`, `remove_marks`, `move{target:string|null, direction:'left'|'right'|'up'|'down'|'center'}`, `arrange`, `focus{target:string|null}`, `lesson{dir:'next'|'prev'}`, `ai{prompt,chatText}` (content verbs), `unknown{phrase,chatText}` (anything else after the wake word).
- [ ] Tests, Indonesian and English, e.g. "trido garisin fotosintesis" → mark underline "fotosintesis"; "hey trido lingkari ini" → mark circle null; "trido hapus tanda" → remove_marks; "trido hapus coretan" → confirm_request; "trido lanjut" → lesson next; "trido buka pengaturan" → open_screen settings; "lingkari ini" without wake word → none.
- [ ] Implement, pass, commit.

### Task B2: marks on cards
**Files:** `types.ts` (`DomElementState.marks?: CardMark[]`), create `services/boardTargets.ts`, `components/CardMarks.tsx`; modify `components/DomOverlay.tsx`; tests `tests/boardTargets.test.ts`, `tests/cardMarks.test.tsx`.
**Produces:** `CardMark = {id:string; style:'underline'|'circle'|'highlight'; text:string|null}`; `normalizeText(s): string` (lowercase, no accents/punctuation); `findTargets(cards: DomElementState[], phrase: string|null, preferredId?: string): {id:string; text:string|null}[]` best first (card title match → whole card; text match inside config → that text).
- [ ] Tests for matching: accents, partial title, "kartu kuis", no match → `[]`, preferred card first.
- [ ] `CardMarks` renders inside the widget host: finds the text with a TreeWalker, draws highlight/underline/ellipse from Range rects, recomputes on scroll/resize/mutation; whole-card mark when `text` is null; click on a mark removes it.
- [ ] DomOverlay records `lastTouched = {id, at}` on pointer down. Commit.

### Task B3: board commands with one undo
**Files:** create `services/boardCommands.ts`; test `tests/boardCommands.test.ts`.
**Produces:** `markBoard(style, target): Result`, `removeMarks(): Result`, `moveCard(target, direction): Result`, `arrangeBoard(): Result`, `focusCard(target): Result`, `lessonStep(dir): Result` where `Result = {ok:boolean; say:string}` (`say` is the Indonesian caption). Each change snapshots canvas + domElements into `aiTransaction` before writing; card moves also move the Fabric placeholder.
- [ ] Tests: mark then revert restores; move changes x by one card width + 32 and revert restores; arrange leaves no overlapping boxes; "this" with nothing touched in 15 s → `ok:false`; lesson order Memahami → Mengaplikasi → Merefleksi → quiz; at the end `lessonStep('next')` returns a suggestion and changes nothing.
- [ ] Implement, pass, commit.

### Task B4: dispatch, layer 2, one listener, Dengar
**Files:** create `services/voice.ts` (singleton listener state + caption), `services/voiceInterpret.ts`, `components/ListenButton.tsx`; modify `hooks/useAmbientListener.ts`, `components/AssistiveDock.tsx`, `components/ChatInterface.tsx`, `App.tsx`; tests `tests/voiceInterpret.test.ts`, `tests/ambientListener.test.ts`.
**Produces:** `interpretCommand(sentence, cardTitles, signal): Promise<AmbientCommand | {kind:'content'}>`; `parseInterpretation(text): AmbientCommand | {kind:'content'} | null`; `useVoice: {active:boolean; heard:string; say:string; toggle(): void}`.
- [ ] Tests: fenced JSON, unknown kind → null, "content", a `clear` answer is refused (destructive commands only from layer 1 with "ya").
- [ ] Layer 3 waits 2 s with "Mengirim ke Asisten…" and "batal" cancels it.
- [ ] Dengar button in the bottom island with caption (`aria-live="polite"`). Commit.

### Task B5: agents, guide, verification
**Files:** `public/site-actions.js`, `public/agent-manifest.json`, `services/agenticBoard.ts`, `tools` build step as in the repo, `components/QuickGuideModal.tsx`, `components/BoardWelcome.tsx`; test `tests/agentic/network.check.mjs`.
- [ ] One compact site action `point_at_board {operation: mark|remove_marks|focus|arrange|move, target?, style?, direction?}` for the front agent; front-agent call stays ≤ 15,000 characters (limit 16,000).
- [ ] Guide and welcome card list the phrases.
- [ ] Browser: type the phrases through `matchAndExecuteHandsFreeCommand`, check each on screen and one undo each. Full tests, build, push, PR.
