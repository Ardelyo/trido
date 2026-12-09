import React, { useEffect } from 'react';
import { useStore } from '../../store';
import { getFabric } from '../../utils/fabricRuntime';

/** Applies the active creator tool to the canvas: drawing/eraser modes, selection mode and one-shot shape/text insertion. */
export const useCanvasTools = (fabricRef: React.MutableRefObject<any>, fabricReady: boolean) => {
  const activeTool = useStore((state) => state.activeTool);
  const isShapeFilled = useStore((state) => state.isShapeFilled);
  const brushColor = useStore((state) => state.brushColor);
  const brushWidth = useStore((state) => state.brushWidth);
  const fontFamily = useStore((state) => state.fontFamily);
  const fontSize = useStore((state) => state.fontSize);
  const setActiveTool = useStore((state) => state.setActiveTool);
  const isViewerUrl = useStore((state) => state.isViewerUrl);

  useEffect(() => {
    if (!fabricRef.current) return;
    const canvas = fabricRef.current;
    const fab = getFabric();

    canvas.freeDrawingBrush = new fab.PencilBrush(canvas);
    canvas.freeDrawingBrush.color = brushColor;
    canvas.freeDrawingBrush.width = brushWidth;
    canvas.freeDrawingBrush.decimate = 2.0; // ⚡ Real-time point simplification (Douglas-Peucker approximation)

    if (isViewerUrl) {
      canvas.isDrawingMode = false;
      canvas.selection = false;
      canvas.defaultCursor = 'default';
      canvas.getObjects().forEach((o) => {
        o.selectable = false;
        o.evented = false;
      });
      canvas.requestRenderAll();
      return;
    }

    if (activeTool === 'ERASER') {
      canvas.isDrawingMode = true;
      canvas.selection = false;
      canvas.defaultCursor = 'cell';
      canvas.freeDrawingBrush = new fab.PencilBrush(canvas);
      // Eraser uses white/background color at large width
      canvas.freeDrawingBrush.color = '#ffffff';
      canvas.freeDrawingBrush.width = Math.max(brushWidth * 4, 20);
      canvas.freeDrawingBrush.decimate = 2.0; // ⚡ Real-time point simplification for eraser
      canvas.discardActiveObject();
      canvas.getObjects().forEach((o: any) => {
        o.selectable = false;
        o.evented = false;
      });
      canvas.requestRenderAll();
    } else if (activeTool === 'PENCIL') {
      canvas.isDrawingMode = true;
      canvas.selection = false;
      canvas.defaultCursor = 'crosshair';
      canvas.discardActiveObject();
      canvas.getObjects().forEach((o) => {
        o.selectable = false;
        o.evented = false;
      });
      canvas.requestRenderAll();
    } else {
      canvas.isDrawingMode = false;
      canvas.selection = activeTool === 'SELECT';
      canvas.defaultCursor = 'default';
      canvas.getObjects().forEach((o) => {
        o.selectable = true;
        o.evented = true;
      });
    }

    if (activeTool === 'TEXT') {
      const center = canvas.getVpCenter();
      const text = new fab.IText('Tulis...', {
        left: center.x,
        top: center.y,
        fontFamily: fontFamily,
        fill: brushColor,
        fontSize: fontSize,
        fontWeight: 500,
        originX: 'center',
        originY: 'center',
        id: `text_${Date.now()}`,
      });
      canvas.add(text);
      canvas.setActiveObject(text);
      text.enterEditing();
      text.selectAll();
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'RECTANGLE') {
      const center = canvas.getVpCenter();
      const rect = new fab.Rect({
        left: center.x,
        top: center.y,
        width: 120,
        height: 120,
        fill: isShapeFilled ? brushColor : 'transparent',
        stroke: brushColor,
        strokeWidth: brushWidth,
        strokeUniform: true,
        noScaleCache: false,
        rx: 8,
        ry: 8,
        shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
        originX: 'center',
        originY: 'center',
        id: `rect_${Date.now()}`,
      });
      canvas.add(rect);
      canvas.setActiveObject(rect);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'CIRCLE') {
      const center = canvas.getVpCenter();
      const circle = new fab.Circle({
        left: center.x,
        top: center.y,
        radius: 50,
        fill: isShapeFilled ? brushColor : 'transparent',
        stroke: brushColor,
        strokeWidth: brushWidth,
        strokeUniform: true,
        noScaleCache: false,
        shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
        originX: 'center',
        originY: 'center',
        id: `circle_${Date.now()}`,
      });
      canvas.add(circle);
      canvas.setActiveObject(circle);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'TRIANGLE') {
      const center = canvas.getVpCenter();
      const triangle = new fab.Triangle({
        left: center.x,
        top: center.y,
        width: 110,
        height: 110,
        fill: isShapeFilled ? brushColor : 'transparent',
        stroke: brushColor,
        strokeWidth: brushWidth,
        strokeUniform: true,
        noScaleCache: false,
        shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
        originX: 'center',
        originY: 'center',
        id: `triangle_${Date.now()}`,
      });
      canvas.add(triangle);
      canvas.setActiveObject(triangle);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'LINE') {
      const center = canvas.getVpCenter();
      const line = new fab.Line([center.x - 60, center.y, center.x + 60, center.y], {
        stroke: brushColor,
        strokeWidth: brushWidth,
        strokeUniform: true,
        noScaleCache: false,
        originX: 'center',
        originY: 'center',
        id: `line_${Date.now()}`,
      });
      canvas.add(line);
      canvas.setActiveObject(line);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'STAR') {
      const center = canvas.getVpCenter();
      const points = [];
      const numPoints = 5;
      const innerRadius = 20;
      const outerRadius = 50;
      for (let i = 0; i < numPoints * 2; i++) {
        const radius = i % 2 === 0 ? outerRadius : innerRadius;
        const angle = (Math.PI * i) / numPoints;
        points.push({
          x: radius * Math.sin(angle),
          y: -radius * Math.cos(angle),
        });
      }
      const star = new fab.Polygon(points, {
        left: center.x,
        top: center.y,
        fill: isShapeFilled ? brushColor : 'transparent',
        stroke: brushColor,
        strokeWidth: brushWidth,
        strokeUniform: true,
        noScaleCache: false,
        shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
        originX: 'center',
        originY: 'center',
        id: `star_${Date.now()}`,
      });
      canvas.add(star);
      canvas.setActiveObject(star);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'POLYGON') {
      const center = canvas.getVpCenter();
      const points = [];
      const numPoints = 6; // Hexagon
      const radius = 50;
      for (let i = 0; i < numPoints; i++) {
        const angle = (Math.PI * 2 * i) / numPoints;
        points.push({
          x: radius * Math.cos(angle),
          y: radius * Math.sin(angle),
        });
      }
      const poly = new fab.Polygon(points, {
        left: center.x,
        top: center.y,
        fill: isShapeFilled ? brushColor : 'transparent',
        stroke: brushColor,
        strokeWidth: brushWidth,
        strokeUniform: true,
        noScaleCache: false,
        shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
        originX: 'center',
        originY: 'center',
        id: `poly_${Date.now()}`,
      });
      canvas.add(poly);
      canvas.setActiveObject(poly);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'ARROW') {
      const center = canvas.getVpCenter();
      const arrowLine = new fab.Line([center.x - 80, center.y, center.x + 80, center.y], {
        stroke: brushColor,
        strokeWidth: brushWidth,
        strokeUniform: true,
        selectable: false,
        evented: false,
      });
      const arrowHead = new fab.Polygon(
        [
          { x: 0, y: -10 },
          { x: 18, y: 0 },
          { x: 0, y: 10 },
        ],
        {
          fill: brushColor,
          left: center.x + 80,
          top: center.y,
          originX: 'center',
          originY: 'center',
          selectable: false,
          evented: false,
        },
      );
      const arrowGrp = new fab.Group([arrowLine, arrowHead], {
        left: center.x,
        top: center.y,
        originX: 'center',
        originY: 'center',
        id: `arrow_${Date.now()}`,
      });
      canvas.add(arrowGrp);
      canvas.setActiveObject(arrowGrp);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'DIAMOND') {
      const center = canvas.getVpCenter();
      const diamond = new fab.Polygon(
        [
          { x: 0, y: -60 },
          { x: 60, y: 0 },
          { x: 0, y: 60 },
          { x: -60, y: 0 },
        ],
        {
          left: center.x,
          top: center.y,
          fill: isShapeFilled ? brushColor : 'transparent',
          stroke: brushColor,
          strokeWidth: brushWidth,
          strokeUniform: true,
          noScaleCache: false,
          shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
          originX: 'center',
          originY: 'center',
          id: `diamond_${Date.now()}`,
        },
      );
      canvas.add(diamond);
      canvas.setActiveObject(diamond);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'SPEECH_BUBBLE') {
      const center = canvas.getVpCenter();
      const bubble = new fab.Path(
        'M -70 -40 Q -70 -70 -40 -70 L 40 -70 Q 70 -70 70 -40 L 70 15 Q 70 45 40 45 L -10 45 L -30 70 L -20 45 L -40 45 Q -70 45 -70 15 Z',
        {
          left: center.x,
          top: center.y,
          fill: isShapeFilled ? brushColor : '#fffde7',
          stroke: brushColor,
          strokeWidth: brushWidth,
          strokeUniform: true,
          noScaleCache: false,
          shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
          originX: 'center',
          originY: 'center',
          id: `speech_${Date.now()}`,
        },
      );
      canvas.add(bubble);
      canvas.setActiveObject(bubble);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'HEART') {
      const center = canvas.getVpCenter();
      const heart = new fab.Path(
        'M 0 25 C -5 20 -50 -5 -50 -25 C -50 -45 -25 -55 0 -30 C 25 -55 50 -45 50 -25 C 50 -5 5 20 0 25 Z',
        {
          left: center.x,
          top: center.y,
          fill: isShapeFilled ? brushColor : 'transparent',
          stroke: brushColor,
          strokeWidth: brushWidth,
          strokeUniform: true,
          noScaleCache: false,
          shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
          originX: 'center',
          originY: 'center',
          id: `heart_${Date.now()}`,
        },
      );
      canvas.add(heart);
      canvas.setActiveObject(heart);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    } else if (activeTool === 'PENTAGON') {
      const center = canvas.getVpCenter();
      const r = 55;
      const pentPts = [];
      for (let i = 0; i < 5; i++) {
        pentPts.push({
          x: r * Math.cos((Math.PI * 2 * i) / 5 - Math.PI / 2),
          y: r * Math.sin((Math.PI * 2 * i) / 5 - Math.PI / 2),
        });
      }
      const pent = new fab.Polygon(pentPts, {
        left: center.x,
        top: center.y,
        fill: isShapeFilled ? brushColor : 'transparent',
        stroke: brushColor,
        strokeWidth: brushWidth,
        strokeUniform: true,
        noScaleCache: false,
        shadow: new fab.Shadow({ color: 'rgba(0,0,0,0.06)', blur: 8, offsetY: 2 }),
        originX: 'center',
        originY: 'center',
        id: `pentagon_${Date.now()}`,
      });
      canvas.add(pent);
      canvas.setActiveObject(pent);
      canvas.requestRenderAll();
      setActiveTool('SELECT');
    }
  }, [
    activeTool,
    isShapeFilled,
    brushColor,
    brushWidth,
    fontFamily,
    fontSize,
    setActiveTool,
    isViewerUrl,
    fabricReady,
  ]);
};
