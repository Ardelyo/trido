import type { SceneController } from './controller';

const controllers = new WeakMap<object, SceneController>();
export const registerScene = (canvas: object, ctl: SceneController) => { controllers.set(canvas, ctl); };
export const unregisterScene = (canvas: object) => { controllers.delete(canvas); };
export const getScene = (canvas: object | null | undefined): SceneController | undefined => (canvas ? controllers.get(canvas) : undefined);
