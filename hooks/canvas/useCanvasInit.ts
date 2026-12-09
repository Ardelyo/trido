import React, { useEffect } from 'react';
import { useStore } from '../../store';
import { getFabric, hasFabric } from '../../utils/fabricRuntime';
import type { SceneController } from '../../utils/scene';
import { installDeleteControl, createFabricCanvas, installResizeHandling } from './fabricSetup';
import { installNavigation } from './navigation';
import { installSceneBridge } from './sceneBridge';
import { installPlaceholderSync } from './placeholderSync';
import { installSmoothInking } from './smoothInking';
import { installHistory } from './history';
import { installSnapshot } from './snapshot';

export interface CanvasInitDeps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  fabricRef: React.MutableRefObject<any>;
  sceneRef: React.MutableRefObject<SceneController | null>;
  loadedGeneration: React.MutableRefObject<number>;
  fabricReady: boolean;
  onCanvasReady: (canvas: any) => void;
}

/**
 * Creates the fabric canvas once fabric is available and wires every concern to it (resize, navigation, scene,
 * placeholder gestures, inking, history, snapshots). Installation order is part of the contract: fabric event
 * listeners fire in registration order.
 */
export const useCanvasInit = ({
  canvasRef,
  containerRef,
  fabricRef,
  sceneRef,
  loadedGeneration,
  fabricReady,
  onCanvasReady,
}: CanvasInitDeps) => {
  const addLog = useStore((state) => state.addLog);
  const setViewport = useStore((state) => state.setViewport);
  const setCursorPosition = useStore((state) => state.setCursorPosition);
  const moveWidget = useStore((state) => state.moveWidget);
  const deleteWidget = useStore((state) => state.deleteWidget);

  useEffect(() => {
    if (!canvasRef.current || !fabricReady || !hasFabric()) return;
    const fab = getFabric();

    installDeleteControl(fab, deleteWidget);
    const canvas: any = createFabricCanvas(fab, canvasRef.current);
    fabricRef.current = canvas;

    const disposeResize = installResizeHandling({ canvas, containerRef, setViewport, setCursorPosition });
    const disposeNavigation = installNavigation({ canvas, fab, containerRef, setViewport, addLog, deleteWidget });

    // The snapshot module is installed after the scene (its listeners must register later); the scene only
    // needs the trigger at call time.
    const snapshotHolder = { trigger: () => {} };
    const { ctl, dispose: disposeScene } = installSceneBridge({
      canvas,
      sceneRef,
      loadedGeneration,
      deleteWidget,
      triggerSnapshot: () => snapshotHolder.trigger(),
    });

    installPlaceholderSync(canvas, moveWidget);
    installSmoothInking(canvas, fab);
    installHistory(canvas, ctl, loadedGeneration);
    const snapshot = installSnapshot(canvas, ctl, loadedGeneration);
    snapshotHolder.trigger = snapshot.trigger;

    onCanvasReady(fabricRef);
    addLog('Pemetaan kanvas aktif.');

    return () => {
      disposeScene();
      snapshot.dispose();
      disposeResize();
      canvas.dispose();
      disposeNavigation();
    };
  }, [fabricReady]);
};
