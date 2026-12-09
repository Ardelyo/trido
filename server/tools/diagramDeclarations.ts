// Diagram and mindmap tool declarations. Schemas are order-independent; the registry fixes declaration order.
import { Type, type FunctionDeclaration } from "./types";

export const renderMermaid: FunctionDeclaration = {
  name: "render_mermaid",
  description: "Render an interactive mindmap, science flowchart, biological cycle, timeline, or sequence diagram using Mermaid.js syntax. For ALL mindmaps and concept maps, ALWAYS use the 'mindmap' syntax with root((Central Topic)) and indented sub-branches (e.g. 'mindmap\\n  root((Bahasa Indonesia))\\n    Tata Bahasa\\n      Morfologi\\n      Sintaksis\\n    Kesusastraan\\n      Puisi\\n      Prosa'). STRICT SYNTAX RULE: Inside mindmap child nodes, NEVER use parentheses (), brackets [], colons :, or markdown bullets - (write 'Arteri - Pembuluh Nadi' instead of 'Arteri (Pembuluh Nadi)'). Only root((Title)) uses double parentheses.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: "Diagram or mindmap title" },
      code: { type: Type.STRING, description: "Mermaid syntax code, e.g. mindmap or flowchart TD or sequenceDiagram" },
      gridPosition: {
        type: Type.STRING,
        enum: ["TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "CENTER_LEFT", "CENTER", "CENTER_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"]
      }
    },
    required: ["code"]
  }
};

export const relayoutMindmap: FunctionDeclaration = {
  name: "relayout_mindmap",
  description: "Redesign, reorganize, and tidy up the mindmap layout to fix overlaps and make it beautiful and clean. Layout options: 'RADIAL' (circular outward) or 'TREE_HORIZONTAL' (clean left-to-right hierarchy).",
  parameters: {
    type: Type.OBJECT,
    properties: {
      layoutType: {
        type: Type.STRING,
        enum: ["RADIAL", "TREE_HORIZONTAL", "TREE_VERTICAL"],
        description: "Target layout style. Default RADIAL."
      },
      centerX: { type: Type.NUMBER, description: "Optional new center X coordinate" },
      centerY: { type: Type.NUMBER, description: "Optional new center Y coordinate" }
    }
  }
};

export const renderMarkmap: FunctionDeclaration = {
  name: "render_markmap",
  description: "Render an interactive D3 mindmap using Markmap from markdown bullet list. Features smooth pan/zoom, interactive branching, and zero overlap.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: "Mindmap title" },
      markdown: { type: Type.STRING, description: "Markdown hierarchical list starting with # Root heading and ## Subheadings or - bullets" },
      gridPosition: {
        type: Type.STRING,
        enum: ["TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "CENTER_LEFT", "CENTER", "CENTER_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"]
      }
    },
    required: ["markdown"]
  }
};
