import { useEffect, useState } from 'react';
import { hasFabric } from '../../utils/fabricRuntime';

export type FabricState = 'loading' | 'ready' | 'missing';

/**
 * fabric is a global script (vendored); expose a visible 'missing' state instead of silently doing nothing when it is absent.
 * Waits briefly for the global (script may still be loading), falls back to the vendored copy, then gives up visibly.
 */
export const useFabricReady = () => {
  const [fabricState, setFabricState] = useState<'loading' | 'ready' | 'missing'>(hasFabric() ? 'ready' : 'loading');
  const fabricReady = fabricState === 'ready';

  // Wait briefly for the fabric global (script may still be loading); fall back to the vendored copy; then give up visibly
  useEffect(() => {
    if (fabricState === 'ready') return;
    let tries = 0;
    const id = setInterval(() => {
      if (hasFabric()) {
        setFabricState('ready');
        clearInterval(id);
        return;
      }
      tries++;
      if (tries === 6 && !document.querySelector('script[data-trido-fabric], script[src*="fabric"]')) {
        const s = document.createElement('script');
        s.src = '/vendor/fabric.min.js';
        s.async = true;
        s.setAttribute('data-trido-fabric', '');
        document.head.appendChild(s);
      }
      if (tries > 30) {
        setFabricState('missing');
        clearInterval(id);
      }
    }, 200);
    return () => clearInterval(id);
  }, [fabricState]);
  return { fabricState, setFabricState, fabricReady };
};
