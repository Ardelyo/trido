import { useStore } from '../../store';

/** Resolves a canvas object by id, then by (fuzzy) visible text / widget title. */
export const createFindTargetObject = (canvas: any) => (objectId?: string, textLabel?: string) => {
  const objs = canvas.getObjects();
  if (objectId) {
    const found = objs.find((o: any) => o.id === objectId);
    if (found) return found;
  }
  if (!textLabel) return null;
  const search = textLabel.toLowerCase().trim();

  const getNodeText = (o: any): string | null => {
    if (o.type === 'group') {
      for (const inner of o.getObjects()) {
        if ((inner.type === 'i-text' || inner.type === 'text' || inner.type === 'textbox') && inner.text)
          return inner.text.toLowerCase().trim();
      }
    } else if ((o.type === 'i-text' || o.type === 'text' || o.type === 'textbox') && o.text) {
      return o.text.toLowerCase().trim();
    }
    return null;
  };

  for (const o of objs) {
    const t = getNodeText(o);
    if (t === search) return o;
  }
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/^\d+[\.\)]\s*/, '')
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const cleanSearch = clean(search);
  for (const o of objs) {
    const t = getNodeText(o);
    if (t && clean(t) === cleanSearch) return o;
  }
  for (const o of objs) {
    const t = getNodeText(o);
    if (t && (t.includes(search) || search.includes(t))) return o;
  }
  for (const o of objs) {
    const t = getNodeText(o);
    if (t) {
      const ct = clean(t);
      if ((ct.length > 2 && cleanSearch.includes(ct)) || (cleanSearch.length > 2 && ct.includes(cleanSearch))) return o;
    }
  }
  const domElements = useStore.getState().domElements;
  for (const [domId, dom] of Object.entries(domElements)) {
    const title = (dom as any)?.config?.title || (dom as any)?.title || '';
    if (title.toLowerCase().includes(search)) {
      const domObj = objs.find((o: any) => o.id === domId);
      if (domObj) return domObj;
    }
  }
  return null;
};
