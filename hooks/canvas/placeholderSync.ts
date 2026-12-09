import { isSilenced, readPlaceholderGeometry, isPlaceholder } from '../../utils/scene';

/**
 * fabric -> store: ONLY user gestures on a placeholder, through one store action (`moveWidget`). Never deletes a widget.
 * Also normalises scale into width/height for plain rects/circles after a transform.
 */
export const installPlaceholderSync = (canvas: any, moveWidget: (id: string, geometry: any) => void): void => {
  // fabric -> store: ONLY user gestures on a placeholder, through one store action. Never deletes a widget.
  const placeholdersOf = (obj: any): any[] =>
    (obj.type === 'activeSelection' ? obj.getObjects() : [obj]).filter(isPlaceholder);

  const pushGeometry = (o: any, mode: 'live' | 'scaling' | 'final') => {
    if (isSilenced(canvas)) return;
    const g = readPlaceholderGeometry(o);
    if (mode === 'live') {
      moveWidget(o.id, { x: g.x, y: g.y, scaleX: 1, scaleY: 1, rotation: g.rotation });
      return;
    }
    moveWidget(o.id, {
      width: Math.max(250, Math.round(g.width)),
      height: Math.max(160, Math.round(g.height)),
      x: Math.round(g.x),
      y: Math.round(g.y),
      scaleX: 1,
      scaleY: 1,
      rotation: g.rotation,
    });
  };

  canvas.on('object:moving', (e: any) => {
    if (e.target) placeholdersOf(e.target).forEach((o) => pushGeometry(o, 'live'));
  });

  canvas.on('object:scaling', (e: any) => {
    const obj = e.target;
    if (!obj) return;
    (obj.type === 'activeSelection' ? obj.getObjects() : [obj]).forEach((o: any) => {
      o.strokeUniform = true;
      o.noScaleCache = false;
      if (isPlaceholder(o)) pushGeometry(o, 'scaling');
    });
  });

  canvas.on('object:rotating', (e: any) => {
    if (e.target) placeholdersOf(e.target).forEach((o) => pushGeometry(o, 'live'));
  });

  canvas.on('object:modified', (e: any) => {
    const obj = e.target;
    if (!obj || isSilenced(canvas)) return;
    const handleModified = (o: any) => {
      if (isPlaceholder(o)) {
        if (!o.group) {
          // Normalise scale into width/height (same rule as the widget frame): the store value is authoritative.
          o.set({
            width: Math.max(250, Math.round(o.width * o.scaleX)),
            height: Math.max(160, Math.round(o.height * o.scaleY)),
            scaleX: 1,
            scaleY: 1,
          });
          o.setCoords();
        }
        pushGeometry(o, 'final');
      } else if (o.type === 'rect') {
        const finalWidth = Math.max(10, Math.round(o.width * o.scaleX));
        const finalHeight = Math.max(10, Math.round(o.height * o.scaleY));
        o.set({
          width: finalWidth,
          height: finalHeight,
          scaleX: 1,
          scaleY: 1,
          strokeUniform: true,
        });
        o.setCoords();
        canvas.requestRenderAll();
      } else if (o.type === 'circle') {
        const finalRadius = Math.max(5, Math.round(o.radius * Math.max(o.scaleX, o.scaleY)));
        o.set({
          radius: finalRadius,
          scaleX: 1,
          scaleY: 1,
          strokeUniform: true,
        });
        o.setCoords();
        canvas.requestRenderAll();
      }
    };
    if (obj.type === 'activeSelection') obj.getObjects().forEach((o: any) => handleModified(o));
    else handleModified(obj);
  });
};
