import type { ActionHandler } from '../context';
import { useStore } from '../../../store';

export const handleCreateShape: ActionHandler = async (action, ctx) => {
  const { canvas, fab, execute } = ctx;
  const { shapeType, x, y, width, height, fill, stroke, strokeWidth, text, textColor, fontSize, nodeId } =
    action.payload;
  await execute(x, y, `Creating ${shapeType}...`, () => {
    let obj;
    const defaultColor = useStore.getState().theme === 'dark' ? '#ffffff' : '#000000';
    const shapeId = nodeId || action.payload.id || `shape_${Date.now()}`;
    const common = {
      left: x,
      top: y,
      width,
      height,
      fill: fill || defaultColor,
      stroke: stroke || 'transparent',
      strokeWidth: strokeWidth || 0,
      originX: 'center',
      originY: 'center',
      shadow: new fab.Shadow({
        color: 'rgba(0,0,0,0.1)',
        blur: 15,
        offsetX: 0,
        offsetY: 6,
      }),
      id: shapeId,
    };

    if (shapeType === 'RECTANGLE') {
      obj = new fab.Rect({ ...common, rx: 12, ry: 12 });
    } else if (shapeType === 'CIRCLE') {
      obj = new fab.Circle({ ...common, radius: (width || height || 100) / 2 });
    } else if (shapeType === 'TRIANGLE') {
      obj = new fab.Triangle(common);
    } else if (shapeType === 'STAR') {
      const numPoints = 5;
      const rad = (width || 120) / 2;
      const innerRadius = rad * 0.45;
      const points = [];
      for (let i = 0; i < numPoints * 2; i++) {
        const r = i % 2 === 0 ? rad : innerRadius;
        const angle = (Math.PI * i) / numPoints - Math.PI / 2;
        points.push({ x: r * Math.cos(angle), y: r * Math.sin(angle) });
      }
      obj = new fab.Polygon(points, common);
    } else if (shapeType === 'DIAMOND') {
      const hw = (width || 120) / 2;
      const hh = (height || 120) / 2;
      obj = new fab.Polygon(
        [
          { x: 0, y: -hh },
          { x: hw, y: 0 },
          { x: 0, y: hh },
          { x: -hw, y: 0 },
        ],
        common,
      );
    } else if (shapeType === 'HEART') {
      obj = new fab.Path(
        'M 0 25 C -5 20 -50 -5 -50 -25 C -50 -45 -25 -55 0 -30 C 25 -55 50 -45 50 -25 C 50 -5 5 20 0 25 Z',
        {
          ...common,
          scaleX: (width || 100) / 100,
          scaleY: (height || 100) / 100,
        },
      );
    } else if (shapeType === 'PENTAGON') {
      const pPoints = [];
      const pRad = (width || 110) / 2;
      for (let i = 0; i < 5; i++) {
        const angle = (Math.PI * 2 * i) / 5 - Math.PI / 2;
        pPoints.push({ x: pRad * Math.cos(angle), y: pRad * Math.sin(angle) });
      }
      obj = new fab.Polygon(pPoints, common);
    } else if (shapeType === 'POLYGON') {
      const hPoints = [];
      const hRad = (width || 110) / 2;
      for (let i = 0; i < 6; i++) {
        const angle = (Math.PI * 2 * i) / 6;
        hPoints.push({ x: hRad * Math.cos(angle), y: hRad * Math.sin(angle) });
      }
      obj = new fab.Polygon(hPoints, common);
    } else if (shapeType === 'SPEECH_BUBBLE') {
      obj = new fab.Path(
        'M -70 -40 Q -70 -70 -40 -70 L 40 -70 Q 70 -70 70 -40 L 70 15 Q 70 45 40 45 L -10 45 L -30 70 L -20 45 L -40 45 Q -70 45 -70 15 Z',
        {
          ...common,
          scaleX: (width || 140) / 140,
          scaleY: (height || 110) / 110,
        },
      );
    } else if (shapeType === 'ARROW') {
      const arrowPath = `M ${-width / 2} 0 L ${width / 2} 0 M ${width / 2 - 16} -10 L ${width / 2} 0 L ${width / 2 - 16} 10`;
      obj = new fab.Path(arrowPath, {
        ...common,
        fill: 'transparent',
        stroke: fill || defaultColor,
        strokeWidth: strokeWidth || 3,
        strokeLineCap: 'round',
        strokeLineJoin: 'round',
      });
    } else if (shapeType === 'LINE') {
      obj = new fab.Line([-width / 2, 0, width / 2, 0], {
        ...common,
        stroke: fill || defaultColor,
        strokeWidth: strokeWidth || 3,
        strokeLineCap: 'round',
      });
    }

    if (obj && text) {
      const effectiveFontSize = fontSize || 18;
      const textWidth = Math.max(50, width - 20); // 10px padding on each side
      const textObj = new fab.Textbox(text, {
        left: x,
        top: y,
        width: textWidth,
        fontSize: effectiveFontSize,
        fill: textColor || (useStore.getState().theme === 'dark' ? '#000000' : '#ffffff'),
        originX: 'center',
        originY: 'center',
        fontFamily: 'system-ui, sans-serif',
        textAlign: 'center',
        splitByGrapheme: false,
      });

      if (shapeType === 'RECTANGLE') {
        const requiredHeight = Math.max(height, textObj.height + 30);
        const requiredWidth = Math.max(width, textWidth + 20);
        obj.set({ width: requiredWidth, height: requiredHeight });
      }

      // Group them so they move together
      obj = new fab.Group([obj, textObj], {
        left: x,
        top: y,
        originX: 'center',
        originY: 'center',
        id: shapeId,
      });
    }

    if (obj) {
      canvas.add(obj);
      canvas.requestRenderAll();
    }
  });
};

export const handleDrawPath: ActionHandler = async (action, ctx) => {
  const { canvas, fab, execute, findTargetObject } = ctx;
  const {
    pathSvg,
    x,
    y,
    strokeColor,
    strokeWidth,
    fromNodeText,
    toNodeText,
    lineStyle,
    fromX,
    fromY,
    toX,
    toY,
    direction,
    isArrow = true,
  } = action.payload;

  let sx: number | undefined = typeof fromX === 'number' ? fromX : undefined;
  let sy: number | undefined = typeof fromY === 'number' ? fromY : undefined;
  let tx: number | undefined = typeof toX === 'number' ? toX : undefined;
  let ty: number | undefined = typeof toY === 'number' ? toY : undefined;

  if (fromNodeText) {
    const source = findTargetObject(undefined, fromNodeText);
    if (source) {
      sx = source.left;
      sy = source.top;
    }
  }

  if (toNodeText) {
    const target = findTargetObject(undefined, toNodeText);
    if (target) {
      tx = target.left;
      ty = target.top;
    }
  }

  // If starting point found, but target point not specified, calculate from direction
  if (typeof sx === 'number' && typeof sy === 'number' && (typeof tx !== 'number' || typeof ty !== 'number')) {
    const dir = (direction || 'RIGHT').toUpperCase();
    const dist = 180;
    if (dir.includes('RIGHT')) tx = sx + dist;
    else if (dir.includes('LEFT')) tx = sx - dist;
    else tx = sx;

    if (dir.includes('DOWN')) ty = sy + dist;
    else if (dir.includes('UP')) ty = sy - dist;
    else ty = sy;
  }

  // If no start point specified at all, fallback to canvas center
  if (typeof sx !== 'number' || typeof sy !== 'number') {
    const center = canvas.getCenter();
    sx = center.left - 100;
    sy = center.top;
    tx = center.left + 100;
    ty = center.top;
  }

  if (typeof sx === 'number' && typeof sy === 'number' && typeof tx === 'number' && typeof ty === 'number') {
    await execute((sx + tx) / 2, (sy + ty) / 2, isArrow ? 'Drawing Arrow...' : 'Drawing Line...', () => {
      const effectiveColor = strokeColor || '#1550aa';
      const effectiveWidth = strokeWidth || 3;
      const hasArrow =
        isArrow !== false && (!lineStyle || lineStyle === 'ARROW_STRAIGHT' || lineStyle === 'ARROW_CURVED');
      let pathStr =
        lineStyle === 'ARROW_CURVED'
          ? `M ${sx} ${sy} Q ${sx + (tx - sx) / 2} ${sy - 80} ${tx} ${ty}`
          : `M ${sx} ${sy} L ${tx} ${ty}`;

      const path = new fab.Path(pathStr, {
        fill: 'transparent',
        stroke: effectiveColor,
        strokeWidth: effectiveWidth,
        strokeLineCap: 'round',
        id: `path_${Date.now()}`,
      });
      canvas.add(path);
      canvas.sendToBack(path);

      if (hasArrow) {
        const angle = Math.atan2(ty - sy, tx - sx);
        const aLen = 14,
          aWidth = 8;
        const ax1 = tx - aLen * Math.cos(angle - 0.45);
        const ay1 = ty - aLen * Math.sin(angle - 0.45);
        const ax2 = tx - aLen * Math.cos(angle + 0.45);
        const ay2 = ty - aLen * Math.sin(angle + 0.45);
        const head = new fab.Polygon(
          [
            { x: tx, y: ty },
            { x: ax1, y: ay1 },
            { x: ax2, y: ay2 },
          ],
          {
            fill: effectiveColor,
            stroke: 'transparent',
            strokeWidth: 0,
            id: `arrow_${Date.now()}`,
            selectable: false,
            evented: false,
          },
        );
        canvas.add(head);
        canvas.sendToBack(head);
      }
      canvas.requestRenderAll();
    });
  } else if (pathSvg) {
    await execute(x || canvas.width / 2, y || canvas.height / 2, 'Sketching...', () => {
      const path = new fab.Path(pathSvg);
      path.set({
        left: x || canvas.width / 2,
        top: y || canvas.height / 2,
        originX: 'center',
        originY: 'center',
        fill: 'transparent',
        stroke: strokeColor || '#ff003c',
        strokeWidth: strokeWidth || 2,
        id: `path_${Date.now()}`,
      });
      canvas.add(path);
      canvas.requestRenderAll();
    });
  }
};

export const handleCreateSvg: ActionHandler = async (action, ctx) => {
  const { canvas, fab, execute } = ctx;
  const { svgXml, x, y } = action.payload;
  await execute(x, y, 'Drawing Vector...', () => {
    fab.loadSVGFromString(svgXml, (objs: any[], opts: any) => {
      if (!objs?.length) return;
      const grp = fab.util.groupSVGElements(objs, opts);
      grp.set({ left: x, top: y, originX: 'center', originY: 'center', id: `svg_${Date.now()}` });
      canvas.add(grp);
      canvas.requestRenderAll();
    });
  });
};

export const handleCreateImage: ActionHandler = async (action, ctx) => {
  const { canvas, fab, execute } = ctx;
  const { base64, x, y, width } = action.payload;
  await execute(x, y, 'Placing Asset...', () => {
    fab.Image.fromURL(base64, (img: any) => {
      if (width) img.scaleToWidth(width);
      img.set({ left: x, top: y, originX: 'center', originY: 'center', id: `img_${Date.now()}` });
      canvas.add(img);
      canvas.requestRenderAll();
    });
  });
};
