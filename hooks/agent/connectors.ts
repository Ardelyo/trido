/**
 * Mindmap connector lines are tagged so DRAG_OBJECT / RELAYOUT_MINDMAP never touch user-drawn or AI-drawn
 * generic `path_` / `arrow_` objects. Legacy connectors (created before tagging) used the id shape
 * `path_<timestamp>_<Math.random()>` (a decimal after the 2nd underscore), which DRAW_PATH never produces.
 */
export const MINDMAP_CONNECTOR_PREFIX = 'mmpath_';
const LEGACY_MINDMAP_CONNECTOR = /^path_\d+_0\.\d+/;
export const isMindmapConnector = (o: any): boolean => {
  if (!o) return false;
  if (o.mindmapConnector === true) return true;
  const id = typeof o.id === 'string' ? o.id : '';
  return id.startsWith(MINDMAP_CONNECTOR_PREFIX) || id.startsWith('mmarrow_') || LEGACY_MINDMAP_CONNECTOR.test(id);
};
let connectorSeq = 0;
export const newConnectorId = () => `${MINDMAP_CONNECTOR_PREFIX}${Date.now()}_${(connectorSeq++).toString(36)}`;

export const CLICKABLE_SELECTOR =
  'button, [role="button"], input[type="button"], input[type="checkbox"], input[type="radio"]';
