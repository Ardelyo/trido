// @vitest-environment node
// Security invariant: quiz answer keys NEVER reach viewer sockets through the CRDT transport.
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { applySceneToDoc, sceneFromDoc, type YScene } from '../services/yjsScene';
import { receivedBytes, sleep, startHarness, waitUntil, type Board, type YHarness } from './yjsHarness';

const S = 'CORRECT-SENTINEL-123';
const S_ALL = [S, 'SENTINEL-EXPL', 'SENTINEL-ANS', 'SENTINEL-ESSAY', 'SENTINEL-PAIR', 'SENTINEL-TF', 'SENTINEL-APP', 'SENTINEL-CUSTOM', 'SENTINEL-LATER'];

const base = { html: '<div>Quiz CORRECT-SENTINEL-123</div>', x: 0, y: 0, width: 400, height: 300, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1 };
const quizMc = (extra: Record<string, unknown> = {}) => ({
  ...base, id: 'q-mc', componentType: 'QUIZ_MULTIPLE_CHOICE',
  config: {
    question: 'Q?', options: ['A', 'B', 'C'], correctIndex: 1,
    correct: S, explanation: 'SENTINEL-EXPL', answers: ['SENTINEL-ANS'], ...extra
  }
});
const quizEssay = () => ({ ...base, id: 'q-essay', componentType: 'QUIZ_ESSAY', config: { question: 'Why?', expectedAnswer: 'SENTINEL-ESSAY' } });
const quizTf = () => ({ ...base, id: 'q-tf', componentType: 'QUIZ_TRUE_FALSE', config: { statement: 'x', isTrue: true, explanation: 'SENTINEL-TF' } });
const quizMatch = () => ({
  ...base, id: 'q-match', componentType: 'QUIZ_DRAG_MATCH',
  config: { pairs: [{ left: 'L1', right: 'R1', explanation: 'SENTINEL-PAIR' }, { left: 'L2', right: 'R2' }, { left: 'L3', right: 'R3' }] }
});
const quizApp = () => ({
  ...base, id: 'q-app', componentType: 'QUIZ_APP',
  config: { questions: [{ type: 'multiple_choice', question: 'one', options: ['a', 'b'], correctIndex: 0, explanation: 'SENTINEL-APP' }] }
});
const custom = () => ({ ...base, id: 'q-custom', html: '<div/>', componentType: 'CUSTOM', config: { options: ['a', 'b'], correctAnswer: 'SENTINEL-CUSTOM' } });

const scene = (widgets: any[], objects: any[] = []): YScene => ({ objects, widgets: Object.fromEntries(widgets.map(w => [w.id, w])) });

const bytesHave = (buf: Buffer, needle: string) => buf.includes(Buffer.from(needle));
const expectNoSecrets = (b: Board, what: string) => {
  const raw = receivedBytes(b.c);
  for (const s of S_ALL) expect(bytesHave(raw, s), `${what}: raw bytes leaked ${s}`).toBe(false);
  const docJson = JSON.stringify(b.sync.doc.toJSON());
  for (const s of S_ALL) expect(docJson.includes(s), `${what}: decoded doc leaked ${s}`).toBe(false);
  // also the re-encoded doc
  const enc = Buffer.from(Y.encodeStateAsUpdate(b.sync.doc));
  for (const s of S_ALL) expect(bytesHave(enc, s), `${what}: encoded doc leaked ${s}`).toBe(false);
};

let h: YHarness | null = null;
afterEach(async () => { await h?.stop(); h = null; });

describe('yjs viewer redaction', () => {
  it('control: the host really does hold the answer keys (test is meaningful)', async () => {
    h = await startHarness();
    const host = await h.board('sec0');
    host.sync.pushScene(scene([quizMc()]));
    const host2 = await h.board('sec0', { token: host.token });
    await waitUntil(() => Object.keys(host2.sync.getScene().widgets).length === 1, 3000, 'host2');
    expect(bytesHave(receivedBytes(host2.c), S)).toBe(true);
    expect(JSON.stringify(host2.sync.getScene())).toContain('SENTINEL-EXPL');
  });

  it('never sends answer keys to viewers: live, late join, edits, reconnect, all quiz kinds', async () => {
    h = await startHarness();
    const host = await h.board('sec1');
    const live = await h.board('sec1'); // viewer present before any quiz exists
    expect(live.role).toBe('viewer');

    host.sync.pushScene(scene([quizMc(), quizEssay(), quizTf(), quizMatch(), quizApp(), custom()], [{ id: 'o1', type: 'rect' }]));
    await waitUntil(() => Object.keys(live.sync.getScene().widgets).length === 6, 3000, 'live viewer got widgets');
    expectNoSecrets(live, 'incremental');

    const w = live.sync.getScene().widgets;
    // structure survives, keys are gone, drag-match mapping hidden
    expect(w['q-mc'].config.options).toEqual(['A', 'B', 'C']);
    expect(w['q-mc'].config).not.toHaveProperty('correctIndex');
    expect(w['q-mc'].html).not.toContain('SENTINEL');
    expect(w['q-match'].config.pairs.map((p: any) => p.right)).toEqual(['', '', '']);
    expect(w['q-match'].config.matchRights.slice().sort()).toEqual(['R1', 'R2', 'R3']);
    expect(w['q-match'].config.matchRights).not.toEqual(['R1', 'R2', 'R3']);
    expect(live.sync.getScene().objects.map(o => o.id)).toEqual(['o1']);

    // later edits (host changes the key, adds more)
    host.sync.pushScene(scene([quizMc({ explanation: 'SENTINEL-EXPL', correct: S }), quizEssay(), quizTf(), quizMatch(), quizApp(), custom(), { ...quizMc(), id: 'q-mc2' }], [{ id: 'o1', type: 'rect' }, { id: 'o2' }]));
    await waitUntil(() => live.sync.getScene().objects.length === 2 && Object.keys(live.sync.getScene().widgets).length === 7, 3000, 'edit arrived');
    expectNoSecrets(live, 'after edits');

    // late joiner
    const late = await h.board('sec1');
    await waitUntil(() => Object.keys(late.sync.getScene().widgets).length === 7, 3000, 'late');
    expectNoSecrets(late, 'late join');

    // reconnect with a state vector (same socket) and with a brand-new socket + stale-epoch claim
    late.sync.handleDisconnect();
    host.sync.pushScene(scene([quizMc({ explanation: 'SENTINEL-EXPL', correct: S, question: 'changed?' })], []));
    late.sync.start();
    await waitUntil(() => late.sync.getScene().widgets['q-mc']?.config?.question === 'changed?', 3000, 'reconnect diff');
    expectNoSecrets(late, 'reconnect');
    const fresh = await h.board('sec1');
    await waitUntil(() => fresh.sync.getScene().widgets['q-mc']?.config?.question === 'changed?', 3000, 'fresh');
    expectNoSecrets(fresh, 'fresh socket');

    // the viewer doc server-side never contains a secret either
    const yroom = h.handlers.crdt!.registry.get('sec1')!;
    const viewerBytes = Buffer.from(Y.encodeStateAsUpdate(yroom.viewer));
    for (const s of S_ALL) expect(bytesHave(viewerBytes, s)).toBe(false);
    expect(bytesHave(Buffer.from(Y.encodeStateAsUpdate(yroom.full)), S)).toBe(true);
  });

  it('a viewer posing as host (y-update, y-sync, token-less join, forged epoch) gets nothing and writes nothing', async () => {
    h = await startHarness();
    const host = await h.board('sec2');
    host.sync.pushScene(scene([quizMc(), quizEssay()]));
    await waitUntil(() => h!.handlers.crdt!.stats().applied >= 1, 3000, 'applied');
    const evilViewer = await h.board('sec2');
    expect(evilViewer.role).toBe('viewer');

    // forged host writes: an update that would overwrite the quiz with an attacker widget
    const forged = new Y.Doc();
    applySceneToDoc(forged, scene([{ ...base, id: 'q-mc', componentType: 'TIMER', config: { pwn: true } }]), 'x');
    evilViewer.c.emit('y-update', { roomId: 'sec2', update: Y.encodeStateAsUpdate(forged) });
    // join-room again with garbage token, then sync as if host, with several epoch/state-vector variants
    evilViewer.c.emit('join-room', { roomId: 'sec2', hostToken: 'not-the-token' });
    for (const p of [
      { stateVector: [] }, { stateVector: [0] }, { stateVector: Array.from(Y.encodeStateVector(forged)) },
      { stateVector: [], epoch: 'forged-epoch' }, { stateVector: [], role: 'host', hostToken: 'x', full: true }
    ]) evilViewer.c.emit('y-sync', { roomId: 'sec2', ...p });
    await sleep(150);
    expect(h.handlers.crdt!.stats().droppedNotHost).toBeGreaterThanOrEqual(1);
    expect(h.handlers.crdt!.stats().applied).toBe(1);
    expectNoSecrets(evilViewer, 'forged host');
    expect(sceneFromDoc(h.handlers.crdt!.registry.get('sec2')!.full).widgets['q-mc'].componentType).toBe('QUIZ_MULTIPLE_CHOICE');
    // every y-update the viewer got is a viewer-doc diff: decode them all on one doc and look for secrets
    const probe = new Y.Doc();
    for (const p of evilViewer.c.all('y-update')) Y.applyUpdate(probe, new Uint8Array(p.update));
    expect(JSON.stringify(probe.toJSON())).not.toContain('SENTINEL');
    // forged epoch on a viewer sync triggers a reset onto the viewer doc, never the full doc
    const resets = evilViewer.c.all('y-update').filter(p => p.reset === true);
    expect(resets.length).toBeGreaterThanOrEqual(1);
  });

  it('a widget that becomes a quiz LATER is redacted from that moment (documented limitation)', async () => {
    h = await startHarness();
    const host = await h.board('sec3');
    const early = await h.board('sec3');
    const plain = { ...base, id: 'w-late', html: '<div/>', componentType: 'NOTE', config: { text: 'hi', explanation: 'SENTINEL-LATER' } };
    host.sync.pushScene(scene([plain]));
    await waitUntil(() => !!early.sync.getScene().widgets['w-late'], 3000, 'plain arrived');
    // LIMITATION: it was not a quiz yet, so its earlier content was legitimately sent.
    expect(bytesHave(receivedBytes(early.c), 'SENTINEL-LATER')).toBe(true);

    host.sync.pushScene(scene([{ ...plain, componentType: 'QUIZ_MULTIPLE_CHOICE', config: { question: 'Q', options: ['a', 'b'], correctIndex: 1, explanation: 'SENTINEL-LATER' } }]));
    await waitUntil(() => early.sync.getScene().widgets['w-late']?.componentType === 'QUIZ_MULTIPLE_CHOICE', 3000, 'became quiz');
    const cfg = early.sync.getScene().widgets['w-late'].config;
    expect(cfg).not.toHaveProperty('explanation');
    expect(cfg).not.toHaveProperty('correctIndex');
    // the client's live doc no longer holds the old value; new joiners never get it
    expect(JSON.stringify(early.sync.doc.toJSON())).not.toContain('SENTINEL-LATER');
    const late = await h.board('sec3');
    await waitUntil(() => late.sync.getScene().widgets['w-late']?.componentType === 'QUIZ_MULTIPLE_CHOICE', 3000, 'late');
    expect(bytesHave(receivedBytes(late.c), 'SENTINEL-LATER')).toBe(false);
  });

  it('a malformed widget (non-object / nested shared type) is withheld from viewers, not leaked', async () => {
    h = await startHarness();
    const host = await h.board('sec4');
    const viewer = await h.board('sec4');
    const d = host.sync.doc;
    d.transact(() => {
      d.getMap('widgets').set('weird', 'SENTINEL-CUSTOM raw string');
      const nested = new Y.Map<any>();
      nested.set('componentType', 'QUIZ_ESSAY');
      nested.set('config', { expectedAnswer: 'SENTINEL-ESSAY' });
      d.getMap('widgets').set('nested', nested);
      d.getMap('secrets').set('k', 'SENTINEL-APP'); // unknown root type: never mirrored
    }, 'trido-local');
    host.sync.flush();
    await waitUntil(() => h!.handlers.crdt!.stats().applied >= 1, 3000, 'applied');
    await sleep(100);
    expectNoSecrets(viewer, 'malformed');
    expect(viewer.sync.getScene().widgets.weird).toBeUndefined();
    // the nested Y.Map is converted to JSON and redacted like any other widget
    expect(viewer.sync.getScene().widgets.nested?.config ?? {}).not.toHaveProperty('expectedAnswer');
  });
});
