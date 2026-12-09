import type { ActionHandler } from '../context';
import { useStore } from '../../../store';

export const handleWriteText: ActionHandler = async (action, ctx) => {
  const { canvas, fab, execute } = ctx;
  const { text, x, y, color, fontSize } = action.payload;
  await execute(x, y, 'Writing...', () => {
    const defaultColor = useStore.getState().theme === 'dark' ? '#ffffff' : '#000000';
    const maxTextWidth = Math.min(400, (canvas.width || 800) - 40);
    const obj = new fab.Textbox(text, {
      left: x,
      top: y,
      width: maxTextWidth,
      fontFamily: 'system-ui, sans-serif',
      fill: color || defaultColor,
      fontSize: fontSize || 20,
      originX: 'center',
      originY: 'center',
      textAlign: 'center',
      id: `text_${Date.now()}`,
    });
    canvas.add(obj);
    canvas.setActiveObject(obj);
    canvas.requestRenderAll();
  });
};

export const handleModifyProperty: ActionHandler = async (action, ctx) => {
  const { canvas, execute, findTargetObject } = ctx;
  const { objectId, elementText, property, value, newText, newStyle, newParentNodeText } = action.payload;
  const target = findTargetObject(objectId, elementText);
  const resolvedText = newText || value;
  if (target) {
    await execute(target.left, target.top, `Updating...`, () => {
      const hasNewText = typeof resolvedText === 'string' && resolvedText.length > 0;
      if ((property === 'text' || property === 'mindmap_node') && !hasNewText) {
        // style/parent-only mindmap update: keep the label as is
      } else if ((property === 'text' || property === 'mindmap_node') && target.isType('group')) {
        target.getObjects().forEach((o: any) => {
          if (o.type === 'i-text' || o.type === 'text' || o.type === 'textbox') o.set('text', resolvedText);
        });
        canvas.requestRenderAll();
      } else if (property === 'text' || property === 'mindmap_node') {
        target.set('text', resolvedText);
        canvas.requestRenderAll();
      } else if (property === 'fill') {
        if (target.isType('group')) {
          const shape = target
            .getObjects()
            .find(
              (o: any) =>
                o.type === 'rect' ||
                o.type === 'circle' ||
                o.type === 'triangle' ||
                o.type === 'path' ||
                o.type === 'polygon',
            );
          if (shape) shape.set('fill', value);
        } else {
          target.set('fill', value);
        }
        canvas.requestRenderAll();
      } else if (property === 'stroke' || property === 'strokeColor') {
        if (target.isType('group')) {
          const shape = target
            .getObjects()
            .find(
              (o: any) =>
                o.type === 'rect' ||
                o.type === 'circle' ||
                o.type === 'triangle' ||
                o.type === 'path' ||
                o.type === 'polygon' ||
                o.type === 'line',
            );
          if (shape) shape.set('stroke', value);
        } else {
          target.set('stroke', value);
        }
        canvas.requestRenderAll();
      } else if (property === 'strokeWidth') {
        const sw = Number(value) || 2;
        if (target.isType('group')) {
          const shape = target
            .getObjects()
            .find(
              (o: any) =>
                o.type === 'rect' ||
                o.type === 'circle' ||
                o.type === 'triangle' ||
                o.type === 'path' ||
                o.type === 'polygon' ||
                o.type === 'line',
            );
          if (shape) shape.set('strokeWidth', sw);
        } else {
          target.set('strokeWidth', sw);
        }
        canvas.requestRenderAll();
      }

      // Synchronize mindmap node updates in store
      if (property === 'text' || property === 'mindmap_node') {
        const store = useStore.getState();
        const oldLabel = elementText || '';
        const matched = store.activeMindmapNodes.find(
          (n) => n.canvasObjectId === target.id || (oldLabel && n.text.toLowerCase() === oldLabel.toLowerCase()),
        );
        if (matched) {
          const finalText = typeof resolvedText === 'string' && resolvedText ? resolvedText : matched.text;
          // Replace-by-old-text (not by new text) so the old record never lingers as a duplicate (B19).
          if (finalText !== matched.text) store.renameMindmapNode(matched.text, finalText);
          if (newStyle || newParentNodeText !== undefined) {
            const current = useStore.getState().activeMindmapNodes.find((n) => n.text === finalText);
            if (current) {
              useStore.getState().registerMindmapNode({
                ...current,
                style: newStyle || current.style,
                parentNodeText: newParentNodeText !== undefined ? newParentNodeText : current.parentNodeText,
              });
            }
          }
        }
      }
    });
  }
};
