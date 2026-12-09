import React, { useEffect, useRef } from 'react';
import { useStore } from '../../store';

export const useSelectionStyleSync = (fabricRef: React.MutableRefObject<any>) => {
  const brushColor = useStore((state) => state.brushColor);
  const fontFamily = useStore((state) => state.fontFamily);
  const fontSize = useStore((state) => state.fontSize);
  // Update selected objects when props change: only touch the property that actually changed,
  // and never paint DOM-widget placeholders (that would draw a solid box under the widget).
  const prevStyleRef = useRef({ brushColor, fontFamily, fontSize });
  useEffect(() => {
    const prev = prevStyleRef.current;
    const colorChanged = prev.brushColor !== brushColor;
    const fontFamilyChanged = prev.fontFamily !== fontFamily;
    const fontSizeChanged = prev.fontSize !== fontSize;
    prevStyleRef.current = { brushColor, fontFamily, fontSize };
    if (!fabricRef.current) return;
    if (!colorChanged && !fontFamilyChanged && !fontSizeChanged) return;
    const canvas = fabricRef.current;

    const activeObjects = canvas.getActiveObjects();
    activeObjects.forEach((obj: any) => {
      if (obj.isDomPlaceholder) return;
      const isText = obj.type === 'i-text' || obj.type === 'text' || obj.type === 'textbox';
      if (isText) {
        if (fontFamilyChanged) obj.set({ fontFamily });
        if (fontSizeChanged) obj.set({ fontSize });
        if (colorChanged) obj.set({ fill: brushColor });
      } else if (colorChanged && obj.type !== 'image') {
        if (obj.stroke !== undefined && obj.stroke !== null) obj.set({ stroke: brushColor });
        if (obj.fill !== undefined && obj.fill !== null && obj.fill !== 'transparent' && typeof obj.fill === 'string')
          obj.set({ fill: brushColor });
      }
    });
    canvas.requestRenderAll();
  }, [brushColor, fontFamily, fontSize]);
};
