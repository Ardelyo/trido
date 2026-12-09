// Canvas shape / text / camera / drag tool declarations. Schemas are order-independent; the registry fixes declaration order.
import { Type, type FunctionDeclaration } from "./types";

export const connectNodes: FunctionDeclaration = {
  name: "connect_nodes",
  description: "Draw a line or arrow between elements, coordinates, or in a specific direction.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      fromNodeText: {
        type: Type.STRING,
        description: "Source element label or text (optional)"
      },
      toNodeText: {
        type: Type.STRING,
        description: "Destination element label or text (optional)"
      },
      fromX: {
        type: Type.NUMBER,
        description: "Start X coordinate (optional)"
      },
      fromY: {
        type: Type.NUMBER,
        description: "Start Y coordinate (optional)"
      },
      toX: {
        type: Type.NUMBER,
        description: "End X coordinate (optional)"
      },
      toY: {
        type: Type.NUMBER,
        description: "End Y coordinate (optional)"
      },
      direction: {
        type: Type.STRING,
        enum: ["RIGHT", "LEFT", "UP", "DOWN", "UP_RIGHT", "UP_LEFT", "DOWN_RIGHT", "DOWN_LEFT"],
        description: "Direction to point arrow (e.g. RIGHT, DOWN)"
      },
      lineStyle: {
        type: Type.STRING,
        enum: ["ARROW_STRAIGHT", "ARROW_CURVED", "LINE"],
        description: "Arrow style. Use ARROW_CURVED for organic flow diagrams."
      },
      strokeColor: {
        type: Type.STRING,
        description: "Hex stroke color (default #1550aa)"
      }
    }
  }
};

export const addTextLabel: FunctionDeclaration = {
  name: "add_text_label",
  description: "Add standalone text on the canvas — titles, captions, annotations, headings.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      text: { type: Type.STRING, description: "Text content to display" },
      gridPosition: {
        type: Type.STRING,
        enum: [
          "TOP_LEFT", "TOP_CENTER", "TOP_RIGHT",
          "CENTER_LEFT", "CENTER", "CENTER_RIGHT",
          "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"
        ],
        description: "Grid zone on the visible canvas"
      },
      size: {
        type: Type.STRING,
        enum: ["TITLE", "SUBTITLE", "BODY", "CAPTION"],
        description: "Font size preset"
      }
    },
    required: ["text", "gridPosition"]
  }
};

export const panCamera: FunctionDeclaration = {
  name: "pan_camera",
  description: "Move the canvas viewport. Use targetObjectId to navigate to a specific existing object, or direction to pan freely.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      targetObjectId: {
        type: Type.STRING,
        description: "ID from the EXISTING OBJECTS or INTERACTIVE COMPONENTS list. Used to center the view on that object."
      },
      direction: {
        type: Type.STRING,
        enum: ["UP", "DOWN", "LEFT", "RIGHT"],
        description: "Pan direction relative to current view."
      }
    }
  }
};

export const modifyObject: FunctionDeclaration = {
  name: "modify_object",
  description: "Modify, recolor, resize, rename, restyle border, or delete ANY object or element on the canvas. Target by elementText (label) or objectId.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      elementText: {
        type: Type.STRING,
        description: "Text or label of the element to modify"
      },
      objectId: {
        type: Type.STRING,
        description: "Optional ID of the object from the EXISTING OBJECTS list"
      },
      action: {
        type: Type.STRING,
        enum: ["UPDATE_TEXT", "CHANGE_COLOR", "CHANGE_STROKE", "RESIZE", "DELETE", "MOVE_TO_GRID"],
        description: "Operation to perform"
      },
      value: {
        type: Type.STRING,
        description: "New value: new text for UPDATE_TEXT, hex fill color for CHANGE_COLOR (e.g. #10B981), hex border for CHANGE_STROKE (e.g. #1550aa), dimensions (e.g. '500x400') for RESIZE, or grid position"
      }
    },
    required: ["action"]
  }
};

export const reorganizeCanvas: FunctionDeclaration = {
  name: "reorganize_canvas",
  description: "Tidy up and reorganize all elements on the canvas (shapes, widgets, notes, mindmap) to eliminate all overlaps and distribute space cleanly.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      style: {
        type: Type.STRING,
        enum: ["AUTO_UNTANGLE", "GRID_ALIGNED", "SPREAD_OUT"],
        description: "Reorganization style"
      }
    }
  }
};

export const dragElement: FunctionDeclaration = {
  name: "drag_element",
  description: "Agentic Computer Use: Drag and drop an element or node across the canvas to a new (toX, toY) coordinate. Target by elementText (label/title) OR by objectId. Fast, snappy, and adaptive.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      elementText: {
        type: Type.STRING,
        description: "Text or label of the node/element to drag (e.g. 'Fotosintesis', 'Kuis')"
      },
      objectId: {
        type: Type.STRING,
        description: "Optional exact object ID"
      },
      toX: {
        type: Type.NUMBER,
        description: "Target X position on canvas (e.g. 600)"
      },
      toY: {
        type: Type.NUMBER,
        description: "Target Y position on canvas (e.g. 400)"
      }
    },
    required: ["toX", "toY"]
  }
};

export const dragAllElements: FunctionDeclaration = {
  name: "drag_all_elements",
  description: "Agentic Computer Use: Reposition and shift ALL elements on the canvas together by deltaX and deltaY offset pixels. Use to make space, center diagrams, or shift content.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      deltaX: {
        type: Type.NUMBER,
        description: "Horizontal shift distance in pixels (e.g. 300 to move right, -300 to move left)"
      },
      deltaY: {
        type: Type.NUMBER,
        description: "Vertical shift distance in pixels (e.g. 200 to move down, -200 to move up)"
      }
    },
    required: ["deltaX", "deltaY"]
  }
};

export const clickElement: FunctionDeclaration = {
  name: "click_element",
  description: "Agentic Computer Use: Point and click on an interactive element, button, option, or coordinate on the canvas or within widgets.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      elementText: {
        type: Type.STRING,
        description: "Text or label of the button or element to click"
      },
      objectId: {
        type: Type.STRING,
        description: "Optional object ID"
      },
      x: {
        type: Type.NUMBER,
        description: "Target X coordinate"
      },
      y: {
        type: Type.NUMBER,
        description: "Target Y coordinate"
      }
    }
  }
};

export const createShape: FunctionDeclaration = {
  name: "create_shape",
  description: "Draw a geometric shape with customizable dimensions, fill color, stroke border, and label text. Supports all 11 shapes.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      shapeType: {
        type: Type.STRING,
        enum: [
          "RECTANGLE", "CIRCLE", "TRIANGLE", "STAR", "DIAMOND",
          "HEART", "PENTAGON", "POLYGON", "SPEECH_BUBBLE", "LINE", "ARROW"
        ],
        description: "Shape geometry"
      },
      x: { type: Type.NUMBER, description: "Center X position" },
      y: { type: Type.NUMBER, description: "Center Y position" },
      width: { type: Type.NUMBER, description: "Width in pixels" },
      height: { type: Type.NUMBER, description: "Height in pixels" },
      fill: { type: Type.STRING, description: "Hex fill color (e.g. #1550aa)" },
      strokeColor: { type: Type.STRING, description: "Hex stroke/border color (optional)" },
      strokeWidth: { type: Type.NUMBER, description: "Stroke line width in pixels (optional)" },
      text: { type: Type.STRING, description: "Optional text label inside shape" }
    },
    required: ["shapeType", "x", "y", "width", "height"]
  }
};
