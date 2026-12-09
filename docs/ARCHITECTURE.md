# Trido — Client architecture (board / scene layer)

Status 2026-12-09. Scope: how the whiteboard state flows between the Zustand store, fabric.js, the DOM widget overlay, the AI pipeline, sync and persistence.

## 1. Data flow

```mermaid
flowchart LR
  subgraph Store["Zustand store (store.ts) = source of truth for widgets"]
    DE["domElements{id: DomElementState}"]
    PG["pages[i] = {canvas, dom}"]
  end
  subgraph Scene["utils/scene"]
    REC["reconcilePlaceholders<br/>(store -> fabric)"]
    CTL["SceneController<br/>load / commit / undo / redo"]
    HIS["SceneHistory {objects, widgets}"]
    MIG["migrateLegacyPage"]
  end
  subgraph Fabric["fabric canvas (window.fabric via utils/fabricRuntime)"]
    OBJ["drawn objects"]
    PH["widget placeholders (derived rects)"]
  end
  DOM["DomOverlay (React widgets)"]
  AI["AI: useGeminiBrain -> actionQueue -> useAgentProcessor"]
  SYNC["useSocketSync (relay)"]
  DB[("IndexedDB sessions / .trido files")]

  DE -- subscribe --> REC --> PH
  PH -- "user gesture only: moveWidget(id, geometry)" --> DE
  DOM -- "updateDomElement / moveWidget / deleteWidget" --> DE
  DE --> DOM
  AI -- "updateDomElement / moveWidget / deleteWidget" --> DE
  AI -- "canvas.add / set" --> OBJ
  OBJ -- "object:* events (not when guarded)" --> CTL --> HIS
  CTL -- "updatePageData(serializeCanvas, domElements)" --> PG
  PG -- "migrateLegacyPage on load" --> MIG --> CTL
  PG <--> DB
  DE -- "dom-elements-update" --> SYNC
  OBJ -- "canvas-delta (no placeholders)" --> SYNC
  SYNC -- "viewer: setDomElements + applyRemoteCanvas" --> DE
```

Text version of the two directions:

* **store -> fabric**: any change of `domElements` triggers `reconcilePlaceholders(canvas, widgets)` (in `CanvasManager`). It creates missing placeholders, updates geometry that differs (epsilon 0.5 px), removes placeholders of deleted widgets and duplicates. It runs inside `withoutEvents(canvas, ...)`.
* **fabric -> store**: only *user gestures on a placeholder* (`object:moving/scaling/rotating/modified`) call the single store action `moveWidget(id, geometry)`. Placeholders being dragged are passed as `skipIds` to the reconciler so it never fights the gesture.

## 2. Invariants (do not break)

1. **Widgets live only in the store.** A DOM widget is `store.domElements[id]`. The fabric placeholder rect (`isDomPlaceholder: true`) is *derived* from it, never persisted, never exported, never part of undo JSON.
2. **Fabric events never delete widgets.** There is no `object:removed -> removeDomElement`. A widget is deleted by exactly one action, `deleteWidget(id)` (`removeDomElement` is an alias). Callers: widget close button, Delete key, fabric delete control, Chat "delete selection", AI `DELETE_OBJECT` (all via `removeObjects()` for fabric selections).
3. **Programmatic canvas changes are guarded.** Reconcile, `loadFromJSON` (undo/redo/page switch/AI-undo/remote load) hold the per-canvas re-entrancy counter (`utils/scene/guard.ts`). Handlers that record history, autosave or write to the store must check `isSilenced(canvas)`.
4. **History entries are atomic `{objects, widgets}`.** Undo = `loadFromJSON(objects)` then `setDomElements(widgets)` then reconcile, all guarded. Entries compare by objects + widget ids + widget geometry; widget *content* (config/html) is tracked live (`noteLive`) and re-applied on restore, so undoing a shape never rolls back e.g. attendance marks and a deleted widget returns with its last content.
5. **A canvas that is mid-load never overwrites store data.** `commit`, `__snapshotCanvas` and the page-leave save are skipped while a load is in flight or the canvas shows another `boardGeneration`. Overlapping loads are queued (latest wins).
6. **Persistence shape is unchanged.** `pages[i].canvas` is fabric JSON (`{version, objects, ...}`) *without* placeholders; `pages[i].dom` holds widgets. Loading always runs `migrateLegacyPage`, so old sessions and `.trido` files (placeholders inside `canvas.objects`) load with exactly one placeholder per widget.
7. **Only `utils/fabricRuntime.ts` touches the fabric global** (ESLint `no-restricted-syntax` on `.fabric` member access).

## 3. Modules

| Module | Role |
|---|---|
| `utils/fabricRuntime.ts` | `getFabric()` (typed, throws if missing), `hasFabric()`. |
| `utils/scene/types.ts` | `Scene {objects, widgets}`, `CanvasLike`, `SERIALIZE_PROPS`. |
| `serialize.ts` | `serializeCanvas` (no placeholders), `captureScene`. |
| `migrate.ts` | `migrateLegacyPage`, `stripPlaceholders`. |
| `reconcile.ts` / `placeholder.ts` | `reconcilePlaceholders`, placeholder factory/spec, `readPlaceholderGeometry`, `removeObjects`. |
| `guard.ts` | `withoutEvents`, `beginSilent`, `isSilenced`. |
| `history.ts` | `SceneHistory`. |
| `controller.ts` | `createSceneController`: guarded load queue, commit/undo/redo, `applyScene` (also used by AI undo), `clearAll`. |
| `registry.ts`, `remote.ts` | canvas -> controller lookup; `applyRemoteCanvas` for viewers (strips placeholders). |

### 3.1 Module map: store, AI client, AI server, canvas shell

Each public import path is a thin facade/composition over cohesive modules (pure refactor, no behaviour change).

| Entry point | Modules behind it |
|---|---|
| `store.ts` (`useStore`, `defaultExperimentalConfig`) | `stores/slices/*`: `agentSlice` (cursor, queue, AI transaction, abort), `chatSlice` (messages, attachments), `canvasSlice` (zoom/viewport, creator tools, undo/redo hooks), `widgetsSlice` (`domElements`, `deleteWidget`, `moveWidget`, spawners), `uiSlice` (panel toggles, theme), `settingsSlice` (+ `settingsDefaults`: persisted prefs, voice, experimental), `pagesSlice` (pages, `boardGeneration`), `sessionSlice` (list/save/load/import), `lessonSlice` (lesson plan, mindmap registry). Shared helpers: `persistence` (serialized saves, autosave retry; bound to the store by `bindPersistenceStore`), `messages`, `types` (`AppStore` = intersection of slice interfaces). |
| `server/aiTools.ts` (same exports as before) | `server/tools/`: `types`, `capabilities`, `canvasDeclarations` / `diagramDeclarations` / `widgetDeclarations` (one `FunctionDeclaration` per tool), `registry` (the `tools` array; **declaration order is contract**), `systemInstruction`, `validate`, `thinking`, `selfCorrect`. |
| `hooks/useGeminiBrain.ts` (`useGeminiBrain`, `classifyIntent`, `evaluateJevSystemOne`, ...) | `hooks/brain/`: `intent` (reflex gate, spoken numbers, intent + lesson detection), `promptBuilder`, `boardContext`, `validation` + `toolToAction` + `callConverter` (validate, cap, de-duplicate, convert tool calls), `modelTurn` (streaming / batch round trip), `streamMessage`, `selfCorrection`, `turnTransaction`, `text`, `lock`. |
| `hooks/useAgentProcessor.ts` | `hooks/agent/`: `context` (`AgentContext`, `ActionHandler`), `cursor`, `findTarget`, `connectors`, `transaction` (snapshot, revert, close), `handlers/index.ts` (registry: action type -> handler) with `navigation`, `shapes`, `text`, `widgets`, `layout` families. |
| `components/CanvasManager.tsx` | `hooks/canvas/`: `useFabricReady`, `useBoardPageLoader`, `useCanvasInit` (composes `fabricSetup`, `navigation`, `sceneBridge`, `placeholderSync`, `smoothInking`, `history`, `snapshot` **in this order**: fabric listeners fire in registration order), `useCanvasTools`, `useSelectionStyleSync`. |

## 4. AI pipeline

`useGeminiBrain` (prompt -> `/api/ai/generate[-stream]`) enqueues `AgentAction`s; `useAgentProcessor` executes them one by one with cursor animation. One AI turn is one transaction: before the first action it snapshots the scene (`captureScene`, stored as `aiTransaction.snapshot = {canvas:{objects}, dom}`), after the last it offers undo. `revertAiTransaction` calls `controller.applyScene(snapshot)` (objects + widgets atomically, full content restore) and refuses when board/page changed (`boardGeneration`). Widget actions (`RENDER_HTML`, `EDIT_*`, `DRAG_OBJECT`, `RESIZE_OBJECT`, `DELETE_OBJECT`, `REORGANIZE_CANVAS`) go through store actions; the reconciler moves/creates/removes the placeholder.

## 5. Sync

Host: emits `canvas-delta` for drawn objects (placeholders are skipped) and `dom-elements-update` (throttled) from the store. Viewer: `dom-elements-*` -> `setDomElements` (reconciler derives placeholders; viewer placeholders are non-interactive); `canvas-init/update` -> `applyRemoteCanvas` (strips placeholders from older hosts/servers, guarded load); placeholder deltas from older hosts are ignored. Wire format is unchanged.

## 6. Persistence

Autosave/`saveCurrentSession` snapshot via `window.__snapshotCanvas` (`serializeCanvas` + `domElements`) into `pages[currentPageIndex]`, then write the session to IndexedDB. Export (`.trido.json`) writes the same shape; import and `loadSessionData` run `migrateLegacyPage`.

## 7. How to add a new widget type

1. Add the `componentType` string and a renderer case in `components/DomOverlay.tsx` (`renderContent`); keep widget state in `config`.
2. Create it with `useStore.getState().updateDomElement(id, { id, html, componentType, config, x, y, width, height, scaleX: 1, scaleY: 1, rotation: 0, zIndex })`. Do **not** create a fabric rect: the reconciler does. Optionally `selectPlaceholder(canvas, id)`.
3. Persist edits with `updateDomElement(id, { config })` (read the freshest config at call time). Resize/move through `moveWidget`. Delete through `deleteWidget`.
4. Register the type for AI (`utils/widgetConfig.ts`, `utils/boardEdit.ts` for `EDIT_COMPONENT`, server tool schema in `server/aiTools.ts`) if the AI should create/edit it.
5. Add a unit test for the config and, if user-visible, an e2e using `addWidget`/`addQuizWidget`.

## 8. How to add a new AI tool

1. Server: declare the function in the matching `server/tools/*Declarations.ts`, add it to `server/tools/registry.ts` (order matters) and validation in `server/tools/validate.ts`; make sure `api/ai/generate.ts` mirrors it.
2. Client: map the tool call to an `AgentAction` type in `types.ts` + `hooks/brain/toolToAction.ts`.
3. Execute it with a handler in `hooks/agent/handlers/*` registered in `handlers/index.ts`. Rules: draw with `getFabric()`; widgets only via store actions; fabric deletes via `removeObjects(canvas, [obj], deleteWidget)`; never write placeholders yourself.
4. Anything that mutates the scene is covered by the turn's transaction automatically (snapshot/undo). Add an eval/unit test (`tests/aiEvals.test.ts` style) and, for board effects, an e2e.

## 9. fabric v6 migration plan (PLAN ONLY, nothing below is done)

Goal: touch `utils/fabricRuntime.ts`, `utils/scene/placeholder.ts` and the call sites listed by lint/tsc.

* **Loading**: v6 is ESM with named exports (`import { Canvas, Rect, ... } from 'fabric'`); no `window.fabric`. `getFabric()` becomes a module namespace import; remove the vendored script + `hasFabric` polling in `CanvasManager`, update `public/vendor/README.md`, CSP and the e2e/`smoke` check for `window.fabric`.
* **Async APIs**: `loadFromJSON(json)` returns a Promise (callback form removed); `Image.fromURL` / `FabricImage.fromURL` return Promises; `loadSVGFromString`, `util.enlivenObjects` are Promise based; `canvas.toJSON()`/`toObject` semantics changed (`toObject(propertiesToInclude)` is the supported form; `toJSON` args deprecated). `SceneController.runLoad`/`applyRemoteCanvas`, `ChatInterface`, `useCanvasDrop`, `useBoardExport`, `useAgentProcessor` (`CREATE_IMAGE`, `CREATE_SVG`) must be adapted. The load queue in the controller already serialises loads, so awaiting a Promise slots in.
* **Origin defaults**: v6 default `originX/originY` is `'left'/'top'` as before but strings are `'left'|'center'|'right'`; numeric origins were removed. Verify every `originX: 'center'` site and the placeholder spec.
* **Class names / props**: `fabric.Image` -> `FabricImage`, `fabric.Object` -> `FabricObject`, `fabric.Text/IText/Textbox` kept; `Canvas` options (`allowTouchScrolling`, `stopContextMenu`) and `controls` (`Control`, `controlsUtils`) APIs changed; custom props (`id`, `zIndex`, `isDomPlaceholder`, `mindmapConnector`) must be declared via `FabricObject.customProperties` / type augmentation and listed in `toObject` calls (replace `SERIALIZE_PROPS` usage and `fabric-augment.d.ts`).
* **Events**: payload shapes changed (`opt.e` -> `opt.e` plus `opt.target`, `scenePoint`/`viewportPoint` replace `pointer`, `absolutePointer`); `touch:gesture` self-state events need re-implementation or the `fabric/extensions` gesture module; `object:modified` still fires after transforms. Re-check `CanvasManager` (`mouse:down/move/up`, `touch:gesture`, `path:created`) and `skipIds` detection via `_currentTransform` (renamed/typed in v6).
* **Utils**: `fabric.util.invertTransform/transformPoint/qrDecompose` remain but `transformPoint` takes `Point`; `degreesToRadians` moved. `fabric.Point` arithmetic is immutable.
* **Free drawing**: `PencilBrush` stays; `freeDrawingBrush` must be assigned explicitly (no default), `decimate` kept.
* **Filters/shadows/groups**: `fabric.Shadow` options typed; `Group` constructor `new Group(objects, options)` unchanged but `forEachObject/getObjects` semantics for nested groups and `activeSelection` (now `ActiveSelection`) changed; `object.group` + `calcTransformMatrix` still valid for `readPlaceholderGeometry`.
* **Rendering**: `renderOnAddRemove`, `enableRetinaScaling`, `toDataURL` options (`multiplier`, crop) kept; `dispose()` becomes async.
* **Persisted data**: v5 JSON loads in v6 through `loadFromJSON` (version field, `rx/ry`, `path` arrays). Keep `migrateLegacyPage`; add a fixture round-trip test (v5 fixture -> v6 load -> serialise) before switching. The `.trido` format does not change.
* **Types**: drop `@types/fabric` (v6 ships types), delete `fabric-augment.d.ts`, replace with module augmentation of `FabricObject`.
* **Order**: (1) wrap promise APIs behind `fabricRuntime` helpers (`loadImage`, `loadJson`) while still on v5; (2) switch dependency; (3) fix events; (4) run the full e2e suite incl. `tests/fixtures/legacy-board.trido.json`.

## 10. Known behaviour notes

* Placeholders are re-created on top of the fabric z-order after a load/undo (they were previously restored at their old stack position). They are invisible; effect is only on which object a click hits when a shape overlaps a widget outside the widget frame.
* Undo does not roll back widget *content* edits (config/html) — only existence and geometry. AI undo (`revertAiTransaction`) restores full content of its turn.
