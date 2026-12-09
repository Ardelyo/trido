# CRDT board sync (Yjs) — opt-in transport

Status: server, client library, UI wiring (`hooks/useSocketSync.ts` + `hooks/useYjsBoard.ts`) and e2e (`e2e/crdt.spec.ts`) are in.
Default is OFF: with `TRIDO_CRDT` unset nothing about the legacy `canvas-update` / `canvas-delta` /
`dom-elements-update` protocol changes.

## Why

Legacy sync sends the whole canvas or ad-hoc deltas and the last write wins. The CRDT transport gives:

- incremental binary updates (one moved object on a 200-object board is ~150-300 bytes, see Perf),
- reconnect catch-up with state vectors (only what the peer lacks is sent, never the whole board),
- safe merging when the same teacher edits from two devices (two sockets holding the host token),
- durable persistence of the merged document.

Single-writer-per-room is not required: any socket holding host rights may write. Viewers/students are read-only.

## Data model (`services/yjsScene.ts`, browser + Node, no DOM)

A `Y.Doc` with:

| shared type | content |
| --- | --- |
| `objects: Y.Map<string, any>` | fabric object JSON keyed by its `id` (id-less objects get a stable `~<hash>` key, duplicates `#n`). Each object is ONE plain JSON value, so concurrent edits of the same object are last-writer-wins per object; edits of different objects always merge. |
| `widgets: Y.Map<string, any>` | `DomElementState`-shaped JSON keyed by widget id (local structural type `YWidget`). |
| `meta: Y.Map<any>` | `pageIndex`, `lastViewport`, `background`, `schemaVersion` (=1), `order` (z-order: array of object keys, LWW as a whole; keys missing from it are appended sorted so every replica derives the same array). |

Pure functions: `docFromScene`, `sceneFromDoc`, `applySceneToDoc(doc, scene, origin)` (deep-equal diff per key, one
transaction, unchanged scene = no update event at all), `observeScene(doc, cb, localOrigin)` (batched per transaction,
`{objects:{added,updated,removed,reordered}, widgets:{...}, meta:[keys]}`, transactions with `origin === localOrigin` are
ignored, i.e. no echo). Scene shape: `{ objects: any[]; widgets: Record<string, any>; meta?: {...} }`; placeholders are
not part of `objects`.

Note: `applySceneToDoc` is a full-scene diff, so a scene that omits an object deletes it. Always build the scene to push
from the CURRENT local state (which already contains applied remote changes), not from a stale copy.

## Protocol (`server/yjsTypes.ts`)

Enabled per process with `TRIDO_CRDT=1`. `room-role` then carries `crdt: true` (additive field).

Client to server:

- `y-sync {roomId, stateVector, epoch?}` — server answers with `y-update {reason:'sync'}` containing the diff the client
  lacks (hosts: FULL doc diff; viewers: VIEWER doc diff) and `y-sync-reply {roomId, stateVector, epoch?}`. A host then
  pushes `encodeStateAsUpdate(doc, serverSV)` (what the server lacks) as a normal `y-update`.
- `y-update {roomId, update}` — host sockets that are in the room only. Others are silently dropped and counted
  (`stats().droppedNotHost`).

Server to client:

- `y-update {roomId, update, reason:'sync'|'remote', epoch?, reset?}` — to OTHER host sockets the raw update; to viewers
  only updates produced by the derived viewer doc.
- `y-sync-reply {roomId, stateVector, epoch?}`.
- `sync-error {code}` with `crdt_invalid_update`, `crdt_update_too_large`, `crdt_doc_too_large`, `crdt_rate_limited`.

Viewer epoch: the viewer doc is derived data and has its own Yjs client id and clocks, rebuilt after a server restart or a
snapshot restore. Each build has a new `epoch`. If a viewer's `y-sync` carries a stale `epoch`, the server answers with the
full viewer doc and `reset:true`; the client lib then discards its doc and re-applies (`onRemoteScene` fires with the whole
scene). Also pushed to live viewers after a restore.

Limits (`YjsLimits`, defaults): update <= 1 MiB, <= 60 updates/s per socket (token bucket, shared by y-sync and
y-update, burst = rate), doc <= 20 MiB (rejected beyond), state vector <= 64 KiB. Room count is capped by `RoomStore`
(docs exist only for rooms in the store).

Validation: every update is first applied to a scratch doc (a malformed update never touches the live doc). The live
apply is wrapped in try/catch; on exception the room restores the last good snapshot (kept in memory, refreshed by a
timer, default 2 s), rebuilds the viewer doc and emits `sync-error {code:'crdt_invalid_update'}` to the sender. Never
crashes.

## Security invariant: answer keys never reach viewers

Binary updates cannot be redacted, so viewers are served from a SEPARATE derived doc:

1. Per room the server keeps the FULL doc (authoritative, host view) and a VIEWER doc.
2. On every change of the full doc the changed keys are re-derived: each widget goes through `redactQuizConfigForViewers`
   (`server/quizRedact.ts`) and is written into the viewer doc; `objects` and `meta` are mirrored unchanged.
3. Viewer sockets only ever receive updates / sync diffs / sync replies produced by the viewer doc. A viewer doing
   `y-sync` gets the viewer doc, never the full one; a viewer `y-update` is dropped.
4. Fail closed: widget values that are not plain objects, or whose redaction throws, are withheld from the viewer doc;
   Yjs shared types nested inside widgets are converted to JSON before redaction; unknown root types are never mirrored;
   a derive error rebuilds the viewer doc from scratch.
5. A widget whose type changes to a quiz later is re-derived and redacted from that moment.

Tests (`tests/yjsRedaction.test.ts`) capture all bytes sent to viewer sockets (raw byte search for sentinel strings plus
JSON decode of the received docs) across initial sync, incremental updates, later edits, reconnects, late joins, forged
host writes/syncs and malformed widgets. Disabling the redactor makes them fail.

Limitations:

- An element's earlier NON-quiz content is not retroactively scrubbed: if a widget with `explanation` was synced as a
  plain widget and only later becomes a quiz, viewers that were connected already received the earlier content. The
  stale value is replaced in their live doc, and new joiners never get it.
- Redaction keys are the existing `QUIZ_SECRET_KEYS` list; new secret field names need adding there.
- Host sockets (any device with the host token) see everything, by design.
- Quiz answer collection / results / reveal still use the legacy `quiz-*` events; the server mirrors the full
  `widgets` map into `room.domElements` so those handlers keep validating against the live widget configs.

## Persistence

Debounced (2 s) `Y.encodeStateAsUpdate(fullDoc)` is written atomically (tmp + rename, mode 0600) to
`<dir of the rooms file>/crdt/<sha256(roomId)[0:40]>.bin`, loaded lazily when a room is first joined (a file older than
its room's `createdAt` belongs to a previous room with the same id and is deleted). A brand-new doc is seeded from the
legacy `room.state` / `room.domElements`. The legacy `rooms_persistence.json` is kept meaningful: widgets are mirrored
live into `room.domElements`, `meta.lastViewport` into `room.lastViewport`, and objects into `room.state` on each
persistence flush. Idle docs (no sockets for 5 min) are flushed and unloaded; docs of evicted rooms are deleted.

## Enabling and wiring

```
TRIDO_CRDT=1 npm start
```

Server: no wiring needed in `server.ts` beyond what exists. `registerSocketHandlers(io, deps)` returns
`{ dispose, crdt? }`; `handlers.dispose()` (already called in the shutdown handler before `store.flushSync()`) now also
synchronously flushes the CRDT docs. `handlers.crdt` (only when enabled) exposes `flushSync()`, `idle()`, `stats()`.
`deps.crdt = { enabled?, limits? }` overrides env and limits (tests).

Client integration (implemented): `hooks/useYjsBoard.ts` exports `createYjsBoardBinding({ roomId, role, send, getCanvas, store })`
(framework-free, unit tested in `tests/useYjsBoard.test.ts`), `hooks/useSocketSync.ts` creates it when `room-role.crdt === true`:

```ts
socket.on('room-role', p => { if (p.crdt) { binding = reuseOrCreate(p.role); binding.start(); } else { binding?.dispose(); binding = null; } });
socket.on('y-update', p => binding?.handle('y-update', p));
socket.on('y-sync-reply', p => binding?.handle('y-sync-reply', p));
socket.on('disconnect', () => binding?.handleDisconnect());
// fabric object:added/modified/removed, store domElements / viewport / page index  ->  binding.notifyLocalChange()
```

Behaviour:

- With `crdt` absent/false nothing changes (legacy `canvas-*` / `dom-elements-*` / `viewport-update` path). With it on, the legacy
  write events are not emitted and the legacy init/update/delta listeners are ignored.
- `notifyLocalChange()` builds the scene from the CURRENT local state (`serializeCanvas` objects minus placeholders and
  `agent_cursor`/`spatial_indicator`, store `domElements`, `meta.pageIndex`, `meta.lastViewport`) in a microtask (so it always runs
  before the next remote message) and diffs it into the doc; `createYjsBoardSync` coalesces sending to one `y-update` per 50 ms. Viewport
  panning is throttled to 100 ms. While the canvas is silenced (undo/redo, page load) the push waits until the load is done.
- First sync of a host: a fresh (empty) server doc is seeded from the host's local board; a non-empty server doc wins (it is
  applied to the canvas). Local edits made before the first sync reply are not pushed in that case.
- Remote scenes are applied via `store.setDomElements` (widgets, only if they changed) and `applyRemoteCanvas` (objects, only if
  objects changed; guarded by the scene event guard, so no echo) and never produce a push. Viewers also apply `meta.lastViewport`.
- Reconnect: `room-role` arrives again; a binding with the same role is kept (its doc holds the offline edits) and only `start()`ed, so
  state vectors catch up in both directions.

Limitations: only the current page is synced (as in the legacy protocol; `meta.pageIndex` is informational); a remote change that
touches objects reloads the host canvas through `loadFromJSON` (an in-progress drag on the other device can be interrupted);
edits made while two devices are connected to the same object are LWW per object; `crdt` is announced per `room-role`, so a server
restarted WITHOUT `TRIDO_CRDT` makes clients fall back to the legacy path on the next join.

## e2e

`npx playwright test e2e/crdt.spec.ts --trace off` runs against a second server (port 3101, `TRIDO_CRDT=1`, own rooms file) defined as
the `crdt` project / second `webServer` in `playwright.config.ts`; the default `chromium` project ignores that spec and keeps using
port 3100 without CRDT. Vite's HMR port clashes between the two dev servers (a harmless `Port 24678 is already in use` log line).

## Perf (measured in `tests/yjsScene.test.ts`, 200 objects: 150 rects + 50 paths of 12 segments, 2 widgets)

| operation | bytes |
| --- | --- |
| scene as JSON (chars) | 42,793 |
| full doc (`encodeStateAsUpdate`) | 39,676 |
| move one object (a 12-segment path) | 293 |
| add one object | 91 |
| delete one object | 10 |
| move one widget | 142 |
| nudge 20 objects (one transaction) | 3,682 |
| unchanged scene | 0 (no update event) |

Notes: a single object value is rewritten whole when any of its fields change (LWW per object), so big objects such as
paths or objects with embedded data URLs cost their full size per edit. Adding objects only rewrites `meta.order` when
the new object does not sort after the existing order, so appends are cheap. The 1 MiB update cap also bounds the first
full push of a very large host board (images as data URLs should be kept out of objects).
