import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { hasLegacyPlaceholders, legacyPlaceholderIds, migrateLegacyPage, stripPlaceholders } from '../utils/scene/migrate';
import { serializeCanvas } from '../utils/scene/serialize';
import { reconcilePlaceholders } from '../utils/scene/reconcile';
import { FakeCanvas, fakePlaceholderFactory, shape } from './sceneHelpers';

const legacy = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/legacy-board.trido.json'), 'utf8'));

describe('migrateLegacyPage', () => {
  it('detects and strips placeholders, keeping drawn objects and dom untouched', () => {
    const page = legacy.pages[0];
    expect(hasLegacyPlaceholders(page.canvas)).toBe(true);
    expect(legacyPlaceholderIds(page.canvas)).toEqual(['web_1', 'note_1', 'ghost_1']);
    const migrated = migrateLegacyPage(page);
    expect(migrated.canvas.objects.map((o: any) => o.id)).toEqual(['shape_1']);
    expect(migrated.canvas.background).toBe('transparent');
    expect(Object.keys(migrated.dom)).toEqual(['web_1', 'note_1', 'no_placeholder_1']);
    expect(page.canvas.objects).toHaveLength(4); // input not mutated
  });

  it('drops orphan placeholders (ghost_1 has no widget) and a widget without placeholder is fine', () => {
    const m = migrateLegacyPage(legacy.pages[0]);
    expect(m.canvas.objects.some((o: any) => o.id === 'ghost_1')).toBe(false);
    expect(m.dom.no_placeholder_1).toBeDefined();
  });

  it('after load + reconcile there is exactly one placeholder per widget', () => {
    const m = migrateLegacyPage(legacy.pages[0]);
    const c = new FakeCanvas();
    m.canvas.objects.forEach((o: any) => c.add({ ...o, set() {} }));
    reconcilePlaceholders(c, m.dom, { createPlaceholder: fakePlaceholderFactory });
    const ph = c.objects.filter(o => o.isDomPlaceholder).map(o => o.id).sort();
    expect(ph).toEqual(['no_placeholder_1', 'note_1', 'web_1']);
  });

  it('is idempotent and tolerant of empty / missing data', () => {
    const once = migrateLegacyPage(legacy.pages[0]);
    expect(migrateLegacyPage(once)).toBe(once);
    expect(migrateLegacyPage({ canvas: {}, dom: {} } as any)).toEqual({ canvas: {}, dom: {} });
    expect(migrateLegacyPage({} as any)).toEqual({ canvas: {}, dom: {} });
    expect(stripPlaceholders([{ id: 'a', isDomPlaceholder: true }, { id: 'b' }])).toEqual([{ id: 'b' }]);
  });
});

describe('serializeCanvas', () => {
  it('never writes placeholders and keeps the fabric JSON shape + extra props', () => {
    const c = new FakeCanvas();
    c.add(shape('s', { zIndex: 3 }), fakePlaceholderFactory({ id: 'w', x: 1, y: 2, width: 3, height: 4 }));
    const json = serializeCanvas(c);
    expect(json.version).toBe('5.3.1');
    expect(json.objects).toHaveLength(1);
    expect(json.objects[0]).toMatchObject({ id: 's', zIndex: 3 });
    expect(JSON.stringify(json)).not.toContain('isDomPlaceholder');
  });
});
