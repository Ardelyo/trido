import type { ActionHandler } from '../context';
import { handleMoveCursor, handleClickElement, handlePanCamera } from './navigation';
import {
  handleDragAllElements,
  handleDragObject,
  handleResizeObject,
  handleDeleteObject,
  handleRelayoutMindmap,
  handleReorganizeCanvas,
} from './layout';
import { handleCreateShape, handleDrawPath, handleCreateSvg, handleCreateImage } from './shapes';
import { handleWriteText, handleModifyProperty } from './text';
import { handleRenderHtml, handleEditHtml, handleEditComponent } from './widgets';

/** Action type -> handler. Types without an entry (EDIT_SVG, REORDER_OBJECT, SELECT_OBJECTS) are intentionally no-ops. */
export const actionHandlers: Record<string, ActionHandler> = {
  MOVE_CURSOR: handleMoveCursor,
  CLICK_ELEMENT: handleClickElement,
  DRAG_ALL_ELEMENTS: handleDragAllElements,
  PAN_CAMERA: handlePanCamera,
  CREATE_SHAPE: handleCreateShape,
  WRITE_TEXT: handleWriteText,
  DRAW_PATH: handleDrawPath,
  RENDER_HTML: handleRenderHtml,
  CREATE_SVG: handleCreateSvg,
  CREATE_IMAGE: handleCreateImage,
  EDIT_HTML: handleEditHtml,
  EDIT_COMPONENT: handleEditComponent,
  DRAG_OBJECT: handleDragObject,
  RESIZE_OBJECT: handleResizeObject,
  MODIFY_PROPERTY: handleModifyProperty,
  DELETE_OBJECT: handleDeleteObject,
  RELAYOUT_MINDMAP: handleRelayoutMindmap,
  REORGANIZE_CANVAS: handleReorganizeCanvas,
};
