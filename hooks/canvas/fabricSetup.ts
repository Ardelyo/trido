import type React from 'react';
import { removeObjects } from '../../utils/scene';

/** Red "X" delete control on selected fabric objects (never drawn on DOM widget placeholders). */
export const installDeleteControl = (fab: any, deleteWidget: (id: string) => void): void => {
  // --- CUSTOM CONTROLS (DELETE BUTTON ON SELECTION) ---
  const deleteIcon =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M18 6 6 18'/%3E%3Cpath d='m6 6 12 12'/%3E%3C/svg%3E";
  const img = document.createElement('img');
  img.src = deleteIcon;

  function renderIcon(ctx: CanvasRenderingContext2D, left: number, top: number, styleOverride: any, fabricObject: any) {
    if (fabricObject?.isDomPlaceholder) return; // Do NOT render duplicate red 'X' control on DOM widgets (they have their own titlebar close button)
    const size = 20;
    ctx.save();
    ctx.translate(left, top);
    ctx.rotate(fab.util.degreesToRadians(fabricObject.angle));

    // Draw background circle
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#ff4b4b';
    ctx.fill();

    ctx.drawImage(img, -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  function deleteObject(eventData: any, transform: any) {
    const target = transform.target;
    const canvas = target.canvas;
    const targets = target.type === 'activeSelection' ? target.getObjects() : [target];
    removeObjects(canvas, targets, deleteWidget);
    return true;
  }

  fab.Object.prototype.controls.deleteControl = new fab.Control({
    x: 0.5,
    y: -0.5,
    offsetY: -12,
    offsetX: 12,
    cursorStyle: 'pointer',
    mouseUpHandler: deleteObject,
    render: renderIcon,
    // @ts-ignore
    cornerSize: 28,
  });
};

/** Creates the fabric canvas and applies the Trido selection styling. */
export const createFabricCanvas = (fab: any, element: HTMLCanvasElement): any => {
  const canvas: any = new fab.Canvas(element, {
    backgroundColor: 'transparent',
    selection: true,
    allowTouchScrolling: true,
    preserveObjectStacking: true,
    renderOnAddRemove: true,
    imageSmoothingEnabled: true,
    enableRetinaScaling: true,
    fireRightClick: true,
    stopContextMenu: true,
  });

  // Selection styling with generous touch hitbox and Trido brand identity
  fab.Object.prototype.set({
    transparentCorners: false,
    cornerColor: '#ffffff',
    cornerStrokeColor: '#1550aa',
    borderColor: '#1550aa',
    cornerSize: 12,
    touchCornerSize: 28,
    padding: 8,
    cornerStyle: 'circle',
    borderDashArray: [4, 4],
    borderScaleFactor: 2,
  });
  return canvas;
};

export interface ResizeDeps {
  canvas: any;
  containerRef: React.RefObject<HTMLDivElement | null>;
  setViewport: (zoom: number, transform: number[]) => void;
  setCursorPosition: (pos: { x: number; y: number }) => void;
}

/** Keeps the canvas sized to its container (ResizeObserver + window events). Returns the disposer. */
export const installResizeHandling = ({
  canvas,
  containerRef,
  setViewport,
  setCursorPosition,
}: ResizeDeps): (() => void) => {
  const resizeCanvas = () => {
    if (!canvas || !canvas.lowerCanvasEl || !containerRef.current) return;
    const { clientWidth, clientHeight } = containerRef.current;
    canvas.setWidth(clientWidth);
    canvas.setHeight(clientHeight);
    canvas.requestRenderAll();
    setViewport(canvas.getZoom(), [...(canvas.viewportTransform || [1, 0, 0, 1, 0, 0])]);
  };

  let rafId = requestAnimationFrame(() => {
    resizeCanvas();
    if (containerRef.current) {
      setCursorPosition({ x: containerRef.current.clientWidth / 2, y: containerRef.current.clientHeight / 2 });
    }
  });

  let resizeTimeout: NodeJS.Timeout;
  const resizeObserver = new ResizeObserver(() => {
    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(() => {
      resizeCanvas();
    }, 50);
  });

  if (containerRef.current) {
    resizeObserver.observe(containerRef.current);
  }

  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', resizeCanvas);
  return () => {
    cancelAnimationFrame(rafId);
    resizeObserver.disconnect();
    clearTimeout(resizeTimeout);
    window.removeEventListener('resize', resizeCanvas);
    window.removeEventListener('orientationchange', resizeCanvas);
  };
};
