/**
 * The ONLY module allowed to touch the fabric global.
 *
 * fabric 5.3.x is loaded as a vendored classic script (`public/vendor/fabric.min.js`) and exposed as `window.fabric`.
 * Everything else in the app goes through `getFabric()` / `hasFabric()` so that a future migration to fabric v6
 * (ESM named exports) only has to change this file and the call sites that use removed APIs.
 * ESLint (`no-restricted-syntax`) forbids `.fabric` member access anywhere else.
 */
import type { fabric as FabricTypes } from 'fabric';

/** The fabric namespace as typed by @types/fabric (5.x). */
export type Fabric = typeof FabricTypes;

const readGlobal = (): Fabric | undefined => {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { fabric?: Fabric }).fabric;
};

/** True once the vendored script has been evaluated. */
export const hasFabric = (): boolean => !!readGlobal();

/** The fabric namespace. Throws a descriptive error when the vendored script is not loaded (yet). */
export const getFabric = (): Fabric => {
  const f = readGlobal();
  if (!f) {
    throw new Error(
      'fabric.js is not loaded: expected the vendored script /vendor/fabric.min.js to define window.fabric. ' +
      'Check hasFabric() before using the canvas.'
    );
  }
  return f;
};
