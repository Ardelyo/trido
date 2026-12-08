# Trido accessibility

Trido is a voice-first smartboard for teachers, including teachers with physical disabilities. Voice is the primary input, but every on-screen action must also be reachable by keyboard, switch or screen reader, because voice recognition fails in noisy classrooms and some teachers cannot speak reliably.

- **Target:** WCAG 2.2 Level AA (plus the axe `best-practice` rules).
- **Status:** automated checks are green (see "How it is enforced"). **No manual run with NVDA, JAWS, VoiceOver, TalkBack or Dragon/Voice Control has been done.** Automated tools find roughly a third of real problems, so treat everything below as "implemented and machine-checked", not "verified with real assistive technology".

## What was audited

Pages and states scanned with axe on every `e2e/a11y.spec.ts` run (`wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice`):

| State | Before (blocking rules) | After |
|---|---|---|
| Landing page | color-contrast (6), meta-viewport | none |
| `/app` board | button-name (3), color-contrast (2), meta-viewport, page-has-heading-one | none |
| Settings dialog | button-name (4), color-contrast (2), select-name, h1, meta-viewport | none |
| History | button-name (3), color-contrast (3), h1, meta-viewport | none |
| Export / import dialog | button-name (3), color-contrast (2), region (9), meta-viewport | none |
| Widget on the board | button-name (3), color-contrast (2), h1, meta-viewport | none |
| AI chat drawer | button-name (5), color-contrast (2), landmark-unique, h1, meta-viewport | none |
| Lesson planner dialog | button-name (3), color-contrast (2), meta-viewport | none |
| Quick guide | button-name (3), color-contrast (2), region (89), meta-viewport | none |
| Share dialog | button-name (3), color-contrast (2), region (4), svg-img-alt, meta-viewport | none |
| `/app` with high contrast + 150% UI scale | same as `/app` | none |

"Before" was measured with the old allowlist bypassed and the extended tag set. `e2e/a11y-known-issues.json` is now `[]`: the test fails on any critical, serious or moderate violation and nothing is allowlisted. Minor findings are still written to `e2e/.artifacts/` for review.

Not scanned by axe: the viewer URL mode and student quiz pages were outside this pass, and widgets other than the one used in the scan are only covered by the unit test `tests/a11yNames.test.tsx`.

## How it is enforced

- `e2e/a11y.spec.ts`: axe scans (above), plus real-browser tests for the skip link, landmarks and `<html lang>`, a visible focus ring on the first tab stops, dialog focus trap / Esc / focus restore (settings, export, share), typing in the chat box not triggering canvas shortcuts, and keyboard move/resize/delete of widgets.
- Target size: the same spec fails for any visible interactive element smaller than 24x24 CSS px (WCAG 2.5.8) and writes `e2e/.artifacts/a11y-target-sizes.json`, annotating primary controls (header, sidebar nav, toolbars, widget chrome) below 44px. Last run: 46 elements checked, none below 24px, no primary control below 44px.
- `tests/a11yDialogs.test.tsx`: focus trap, restore and Esc for the shared dialog helpers.
- `tests/a11yNames.test.tsx`: every `button`, `[role=button]`, link, input, select and textarea in the app chrome, dialogs and all widget tools has an accessible name (computed with `dom-accessibility-api`).
- `tests/a11ySettings.test.ts`: persistence and sanitising of the scale / contrast / shortcut settings.

## Keyboard map

| Key | Action |
|---|---|
| Tab / Shift+Tab | Move through controls in visual order. The first stop is the "Lewati ke konten utama" skip link. |
| Esc | Close the top-most dialog or the chat drawer; on the board, close the toolbar flyout and switch to Select. |
| V / P / E / T | Select / Pencil / Eraser / Text tool (single-key; see "Single-key shortcuts"). |
| `+` / `-` / `0` | Zoom in / out / reset (Ctrl or Cmd variants always work). |
| `1` | Fit all content to the screen (single-key). |
| Ctrl/Cmd+S | Save the board. |
| Delete / Backspace | Delete the canvas selection. |
| Widget focused: Arrow | Move 10 px. |
| Widget focused: Shift+Arrow | Move 50 px. |
| Widget focused: Alt+Arrow | Resize (same step sizes with Shift). |
| Widget focused: Delete / Backspace | Ask for confirmation (alert dialog), then delete. Undo still works afterwards. |
| Widget focused: Enter | Open the widget full screen. |
| Arrow keys in tab lists / radio groups | Roving focus (Settings tabs, export tabs, scale and contrast options). |

Widgets are focusable (`tabindex=0`, `role=group`, label "Widget: <title>") and expose `aria-keyshortcuts` and an `aria-describedby` hint. The same keys are listed on screen in Quick Guide under "Keyboard & Aksesibilitas".

### Rules the code follows

- Global shortcuts never fire while focus is in an input, textarea, select, contenteditable, dialog, widget host, or an element marked `data-keyboard-owner` (`components/a11y/keyboardTargets.ts`).
- **Single-key shortcuts (WCAG 2.1.4):** V/P/E/T/1 and unmodified `+ - 0` can be switched off in Settings > Aksesibilitas. Ctrl/Cmd combinations keep working either way.
- Focus is always visible: global `:focus-visible` ring (ink outline plus the brand sun halo; thicker in high contrast; honours Windows forced colors).
- No keyboard traps: dialogs trap Tab on purpose and always close with Esc; the drawing canvas is a single stop and does not capture Tab.

## Dialogs

All dialogs (confirm, settings, history, export, share, quick guide, lesson planner, widget full screen) have `role=dialog` or `alertdialog`, `aria-modal`, an accessible name, move focus in on open (cancel is the default focus in destructive confirms), trap Tab, close on Esc, and return focus to the control that opened them. Implemented once in `components/a11y/useFocusTrap.ts` and `components/a11y/Modal.tsx` (`Modal`, `useDialog`). Nested dialogs: only the innermost one handles Esc and Tab.

## Screen-reader behaviour

- Landmarks: skip link, `header` (banner, with a visually hidden `h1`), labelled `nav` and `aside`, `main#main-content` (focus target of the skip link), a labelled chat `aside`. `<html lang>` and `dir` follow the UI language.
- Live regions (`components/a11y/LiveAnnouncer.tsx`, mounted once in the app layout): one polite `role=status` and one assertive `role=alert` region, debounced 250 ms and cleared between messages so identical messages are repeated. `announce(message, politeness)` is the single entry point.
  - AI status: "AI sedang berpikir...", and on completion "Selesai. Asisten: <reply, first 400 characters>". New chat messages are announced once when complete, never per streamed delta.
  - Toasts: errors are `role=alert`, others `role=status`, inside a labelled "Notifikasi" region, with a named dismiss button.
  - Microphone on/off, widget moved/resized/deleted, and timer alarms (assertive) are announced.
- The chat history is `role=log` with `aria-live=off` (announcements come from the announcer, so nothing is read twice).
- Icon-only buttons have `aria-label`; decorative icons are `aria-hidden`; toggles use `aria-pressed` / `aria-expanded` / `aria-controls`; tab strips use `tablist/tab/tabpanel`; option groups use `radiogroup/radio`; the current page button has `aria-current="page"`; colour swatches have names ("Merah", ...); images have `alt`.
- Labels live in `components/a11y/labels.ts` (Indonesian default, English for `en`).

## Motor and visual settings

Settings > Aksesibilitas (stored in `localStorage` key `trido.a11y.v1`, applied as classes and CSS variables on `<html>`, `components/a11y/a11ySettings.ts`):

- **Ukuran antarmuka ("Besar"):** 100%, 125%, 150%.
- **Kontras tinggi:** follow the system / on / off. `prefers-contrast: more` is honoured when set to "system".
- **Pintasan satu tombol:** on/off (WCAG 2.1.4).
- `prefers-reduced-motion` is honoured by a global CSS rule and `MotionConfig reducedMotion="user"` (decorative animation and smooth scrolling stop; state changes still happen).
- Zoom is not blocked (`index.html` viewport has no `maximum-scale` or `user-scalable=no`).
- Primary controls are 44x44 px or larger; secondary controls are at least 24x24 px.

## Voice versus visible/keyboard gaps

Voice (the AI assistant) can do things the visible UI cannot do quickly, and the reverse. Known gaps, so teachers who cannot rely on voice know where they are blocked:

- **Voice only (no direct keyboard control):** creating many shapes, tables or diagrams in one command, arranging layouts, "put this on page 3", multi-step edits to several widgets at once. Keyboard users can reach the same result through the chat box, which accepts typed prompts, but drawing complex content without voice is slow.
- **Mouse/touch only:** freehand drawing, selecting, resizing and rotating canvas shapes (fabric.js canvas). The canvas is not exposed to assistive technology; there is no keyboard way to move, resize or read an individual drawn shape. Widgets (DOM overlay) are keyboard-operable, canvas objects are not.
- **Mouse/touch only:** panning the canvas with space-drag; there is no keyboard pan, only zoom and fit.
- **Voice only:** hands-free microphone start from a wake word is not provided; the microphone is a button (keyboard operable) and must be activated once.
- **Visible but not voice-driven:** Settings, Export/Import and History dialogs are operable by keyboard and by typed AI prompts, but not all of them by spoken commands.
- **Dwell click / switch scanning:** out of scope for this pass. The 44px targets and the single-key shortcut toggle help external switch and eye-gaze software but do not replace them.

## Known gaps and limits (be honest)

1. **No manual assistive-technology testing.** Everything was checked with axe, jsdom accessible-name computation and keyboard tests in Chromium only.
2. **Text in `px` does not scale with "Besar".** Only `rem`-sized UI follows the scale setting; fixed `text-[11px]` style captions stay small. Browser zoom to 200-400% works.
3. **Toasts auto-dismiss** (WCAG 2.2.2 / 2.2.1 concern for slow readers). Their content is also announced via the live region, but there is no setting to keep them open or a message history.
4. **Live-region reliability.** `role=status` inserted with content at the same time is announced inconsistently by some screen readers; the dedicated announcer regions are persistent to avoid this, but it is untested with real software.
5. **Drawing canvas** has no text alternative for its content; exported PNG/PDF have no alt text. Quick Guide and the AI can describe the board only if asked.
6. **AI-generated widget HTML** (sanitised, but authored by the model) may lack headings, labels or contrast. Only widget chrome and Trido's own tools are checked.
7. **Flyout menus and dropdowns** (drawing toolbar, Save menu) are operable by keyboard, but Esc/arrow behaviour is "simple": Tab moves through items rather than arrow-key menu semantics.
8. **Languages other than Indonesian and English** use English for accessibility labels.
9. **Secondary controls** (some flyout swatches and compact icon buttons) are 24-43px: above the WCAG 2.2 AA minimum, below the 44px recommendation.
10. **Viewer and student pages** were only touched for shared components; they need their own pass.
11. **High-contrast theme** is implemented with CSS overrides of the brand scale. It has been scanned with axe, but not reviewed visually on every screen.
12. Windows forced-colors mode has a focus rule only; images and some custom backgrounds are not adapted.

## Needs human testing

- NVDA + Firefox/Chrome, JAWS, and VoiceOver (macOS and iOS), TalkBack: skip link, landmark navigation, dialog announcement on open, the live regions (AI status, toasts, alarms, mic), the chat log, widget keyboard move/resize/delete and the confirmation dialog.
- Voice Control / Dragon: say-what-you-see names (visible label must be contained in the accessible name; axe checks this, humans must confirm real recognition).
- Keyboard-only run of a full lesson: open, draw with the mouse-free tools, add a widget, use chat, export; check tab order feels right and focus never gets lost after closing dialogs or deleting a widget.
- Switch access and eye-gaze with the 44px targets and with single-key shortcuts both on and off.
- Zoom 200-400%, "Besar" 150%, high contrast, Windows forced colors, and `prefers-reduced-motion` on a real classroom display and projector.
- Alarm and timer audibility: sound plus announcement for deaf/hard-of-hearing teachers; a visible alarm state exists but there is no flashing/vibration alternative.

## Where things live

- `components/a11y/` (trap, `Modal`, announcer, labels, settings, keyboard helpers, `tabKeys`)
- `index.css` (focus ring, skip link, scale variable, reduced motion, `html.a11y-hc`, forced colors)
- `design/BRAND.md` (colour token adjustments)
- `e2e/a11y.spec.ts`, `e2e/a11y-known-issues.json` (empty), `tests/a11y*.test.ts(x)`
