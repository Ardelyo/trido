import { applyCors, callVertex, checkApiToken, clientAbortSignal, readBody, resolveApiModel, sendHandlerError, sendInvalidRequest } from '../_lib/common.js';
import { generateSchema, parseBody } from '../../server/requestSchemas.js';

type SharedTools = {
  tools: any[];
  buildSystemInstruction: (...args: any[]) => string;
  validateFunctionCalls: (calls: any[], canvasObjects: any[], domElements?: Record<string, any>) => { isValid: boolean; errors: string[]; fixedCalls: any[] };
  getCapability: (model: string) => any;
  // Self-correction helpers (present once server/aiTools.ts ships them; the handler degrades gracefully otherwise).
  applyIntentToSystemInstruction?: (systemInstruction: string, intent?: string | null, boardObservation?: string | null) => string;
  getToolsForIntent?: (intent?: string | null) => any[];
  filterCallsForIntent?: <T>(calls: T[], intent?: string | null) => T[];
};

let sharedTools: SharedTools | null = null;
let sharedTried = false;

/**
 * Prefer the SAME tool schema / system prompt / validation as the Express server (server/aiTools.ts)
 * so both deployments behave identically (B37). If the serverless bundler cannot resolve it, fall back
 * to the inline copy below (which is kept aligned with server/aiTools.ts).
 */
const loadSharedTools = async (): Promise<SharedTools | null> => {
  if (sharedTried) return sharedTools;
  sharedTried = true;
  try {
    const mod: any = await import('../../server/aiTools.js');
    if (Array.isArray(mod.tools) && typeof mod.buildSystemInstruction === 'function' && typeof mod.validateFunctionCalls === 'function') {
      sharedTools = mod as SharedTools;
    }
  } catch (e: any) {
    console.warn('[api/ai/generate] shared aiTools unavailable, using inline tool schema', { name: e?.name });
  }
  return sharedTools;
};

export default async function handler(req: any, res: any) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkApiToken(req, res)) return;

  try {
    const parsed = parseBody(generateSchema, readBody(req));
    if (parsed.ok === false) return sendInvalidRequest(res, parsed.fields);
    const {
      prompt,
      canvasImageBase64,
      canvasObjects,
      viewport,
      highResInputImage,
      history,
      pageContext,
      domElements,
      selectedVertexModel,
      selectedGeminiModel,
      intent,
      lessonContext,
      boardObservation
    } = parsed.data;

    const modelName = resolveApiModel(selectedVertexModel || selectedGeminiModel);
    const signal = clientAbortSignal(res);
    const shared = await loadSharedTools();

    const extractImagePayload = (rawUri?: string | null) => {
      if (!rawUri || typeof rawUri !== 'string') return null;
      const trimmed = rawUri.trim();
      if (!trimmed) return null;
      const match = trimmed.match(/^data:([a-zA-Z0-9+.-]+\/[a-zA-Z0-9+.-]+);base64,(.*)$/s);
      if (match) {
        return { mimeType: match[1], data: match[2].trim() };
      }
      return { mimeType: 'image/png', data: trimmed };
    };

    const canvasPayload = extractImagePayload(canvasImageBase64);
    const inputImagePayload = extractImagePayload(highResInputImage);

    const existingObjectsContext = canvasObjects && canvasObjects.length > 0
      ? canvasObjects.map((o: any) => `  - [ID: ${o.id}] "${o.textContent || o.text || o.label || o.id}" (${o.type}) at X=${o.left}, Y=${o.top}, W=${o.width || 0}, H=${o.height || 0}`).join('\n')
      : '  (Canvas is currently empty)';

    const domContext = domElements && Object.keys(domElements).length > 0
      ? Object.entries(domElements).map(([id, d]: any) => {
          const cfg = (d && d.config) || {};
          let detail = '';
          if (d.componentType === 'MERMAID_DIAGRAM' || d.componentType === 'MARKMAP_MINDMAP') {
            const code = typeof cfg.code === 'string' && cfg.code ? ` code="${cfg.code.replace(/\n/g, ' ')}"` : typeof cfg.markdown === 'string' && cfg.markdown ? ` markdown="${cfg.markdown.replace(/\n/g, ' ')}"` : '';
            detail = `${code}`;
          }
          const outline = typeof d.outline === 'string' && d.outline.trim()
            ? '\n' + d.outline.split('\n').map((l: string) => '      ' + l).join('\n')
            : '';
          return `  - [Widget ID: ${id}] ${d.componentType || 'Widget'} at X=${d.x || 0}, Y=${d.y || 0} title="${cfg.title || d.title || ''}"${detail}${outline}`;
        }).join('\n')
      : '  (None)';

    const inlineSystemInstruction = `You are Trido, an autonomous agentic interactive whiteboard and pedagogical AI.
You have FULL AUTONOMOUS COMPUTER USE capabilities to create, draw, move, and manipulate content on the whiteboard canvas.

PRECISE EDITING: for any change to something already on the board (ubah, ganti, hapus, sisipkan, pindahkan, sambung, lanjutkan, tambah cabang), call edit_component with the component's exact Widget ID and ONE operation per call. Read the structure listed under each widget (block ids b1.., node names, numbered items) and quote names/ids exactly; indexes are 1-based. Never recreate or fully rewrite a component for a partial change. If the target is ambiguous or missing, ask one short clarifying question.

CURRENT CANVAS STATE:
- Viewport: width=${viewport.width}, height=${viewport.height}
- Existing Canvas Objects:
${existingObjectsContext}
- Existing Interactive Widgets:
${domContext}

FULL AUTONOMOUS COMPUTER USE CAPABILITIES:
1. PINDAHKAN ELEMEN (Move/Drag):
   - When asked to move or drag an element (e.g. "pindahkan", "geser"), call \`drag_element\` with \`elementText\` matching the element label (or \`objectId\`) and destination \`toX\`, \`toY\`.
2. PINDAHKAN SEMUA (Move/Shift All):
   - When asked to move or shift all elements (e.g. "geser semua ke kanan"), call \`drag_all_elements\` with \`deltaX\` and \`deltaY\`.
3. TARIK GARIS & BUAT PANAH (Draw Lines & Arrows):
   - When asked to draw lines or arrows (e.g. "tarik garis", "buatkan panah ke arah...", "hubungkan"), call \`connect_nodes\`:
     * From one node to another: \`fromNodeText\` and \`toNodeText\`.
     * From a node pointing in a direction: \`fromNodeText\` and \`direction\` ("RIGHT", "LEFT", "UP", "DOWN", "UP_RIGHT", "DOWN_RIGHT", etc.).
     * Between explicit coordinates: \`fromX\`, \`fromY\` to \`toX\`, \`toY\`.
     * Line style: \`lineStyle\` ("ARROW_STRAIGHT", "ARROW_CURVED", "LINE").
4. BUAT BENTUK (Shapes):
   - Call \`create_shape\` with \`shapeType\` ("RECTANGLE", "CIRCLE", "TRIANGLE", "ARROW", "LINE"), \`x\`, \`y\`, \`width\`, \`height\`, and optional \`fill\` and \`text\`.
5. KLIK ELEMEN (Click):
   - Call \`click_element\` with \`elementText\` or coordinates to click buttons, interactive quiz options, or select objects.
6. MIND MAP:
   - For ALL mindmaps and concept maps, call \`render_mermaid\` with 'mindmap' syntax: mindmap\\n  root((Topik))\\n    Cabang 1\\n      Detail A.
7. WIDGET & KUIS:
   - Call \`add_component\` for quizzes, markdown notes, timer, calculator.
8. APP MINI INTERAKTIF:
   - Call \`add_interactive_app\` with custom HTML/JS simulation.

CRITICAL EXECUTION RULES:
- ALWAYS call the appropriate tool immediately! NEVER say "I will move it" without calling the tool.
- Batch multiple actions together in a single turn when appropriate.
- Respond fluently in the same language as the user's request (Indonesian, English, Arabic, Chinese, French, Russian, Spanish, Japanese, Korean, German, Portuguese, or any global language).`;

    const intentInstruction = intent === 'question'
      ? '\n\nNOTE: User is asking a QUESTION. Prioritize a helpful text answer. Only use tools if visualization would genuinely help.'
      : intent === 'creation'
      ? '\n\nNOTE: User wants to CREATE something. Use tools immediately. Explain briefly what you made in your text response.'
      : '';

    const SELF_CORRECT_TOOLS = ['drag_element', 'modify_object', 'reorganize_canvas', 'relayout_mindmap', 'pan_camera'];
    const baseSystemInstruction = (shared
      ? shared.buildSystemInstruction(canvasObjects, viewport, pageContext, domElements, lessonContext, shared.getCapability(modelName))
      : inlineSystemInstruction) + intentInstruction;
    const systemInstruction = shared?.applyIntentToSystemInstruction
      ? shared.applyIntentToSystemInstruction(baseSystemInstruction, intent, boardObservation)
      : intent === 'self_correct'
        ? `## SELF-CORRECTION MODE (layout repair only)\nYou are fixing layout problems listed below. Use only ${SELF_CORRECT_TOOLS.join('/')}; do not create new content; stop if no fix is needed.\n<board_observation>\n${String(boardObservation || '').slice(0, 4096)}\n</board_observation>\n\n${baseSystemInstruction}`
        : baseSystemInstruction;

    const inlineToolsDeclarations = [
      {
        name: "render_mermaid",
        description: "Render an interactive mindmap, flowchart, biological cycle, timeline, or sequence diagram using Mermaid.js syntax. For ALL mindmaps and concept maps, ALWAYS use the 'mindmap' syntax with root((Central Topic)) and indented sub-branches (e.g. 'mindmap\\n  root((Fotosintesis))\\n    Reaksi Terang\\n      Tilakoid\\n    Siklus Calvin'). STRICT SYNTAX RULE: Inside mindmap child nodes, NEVER use parentheses (), brackets [], colons :, or markdown bullets - (write 'Arteri - Pembuluh Nadi' instead of 'Arteri (Pembuluh Nadi)'). Only root((Title)) uses double parentheses.",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "Diagram title" },
            code: { type: "STRING", description: "Mermaid syntax code, e.g. mindmap or flowchart TD or sequenceDiagram" },
            gridPosition: {
              type: "STRING",
              enum: ["TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "CENTER_LEFT", "CENTER", "CENTER_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"]
            }
          },
          required: ["code"]
        }
      },
      {
        name: "connect_nodes",
        description: "Draw a line or arrow between elements, coordinates, or in a specific direction.",
        parameters: {
          type: "OBJECT",
          properties: {
            fromNodeText: { type: "STRING", description: "Source element label or text (optional)" },
            toNodeText: { type: "STRING", description: "Destination element label or text (optional)" },
            fromX: { type: "NUMBER", description: "Start X coordinate (optional)" },
            fromY: { type: "NUMBER", description: "Start Y coordinate (optional)" },
            toX: { type: "NUMBER", description: "End X coordinate (optional)" },
            toY: { type: "NUMBER", description: "End Y coordinate (optional)" },
            direction: { type: "STRING", enum: ["RIGHT", "LEFT", "UP", "DOWN", "UP_RIGHT", "UP_LEFT", "DOWN_RIGHT", "DOWN_LEFT"], description: "Direction to point arrow (e.g. RIGHT, DOWN)" },
            lineStyle: { type: "STRING", enum: ["ARROW_STRAIGHT", "ARROW_CURVED", "LINE"], description: "Arrow or line style" },
            strokeColor: { type: "STRING", description: "Hex stroke color code" }
          }
        }
      },
      {
        name: "add_component",
        description: "Add a complex pre-built educational UI component to the board canvas.",
        parameters: {
          type: "OBJECT",
          properties: {
            componentType: {
              type: "STRING",
              enum: [
                "QUIZ_MULTIPLE_CHOICE", "QUIZ_APP", "QUIZ_TRUE_FALSE", "QUIZ_ESSAY",
                "DOCUMENT_PAGE", "MARKDOWN_NOTE", "TIMER", "ATTENDANCE", "TODOLIST",
                "MARKMAP_MINDMAP", "MERMAID_DIAGRAM", "CALCULATOR"
              ],
              description: "Component type. For quizzes use QUIZ_MULTIPLE_CHOICE or QUIZ_APP."
            },
            title: { type: "STRING", description: "Header title displayed on top of the widget" },
            configJson: {
              type: "STRING",
              description: "JSON configuration string. For QUIZ_MULTIPLE_CHOICE: {\"question\":\"Teks soal lengkap\",\"options\":[\"Opsi A\",\"Opsi B\",\"Opsi C\",\"Opsi D\"],\"correctIndex\":0,\"explanation\":\"Penjelasan pembahasan\"}. For ATTENDANCE: {\"title\":\"Presensi Siswa\",\"className\":\"Kelas 8A\",\"students\":[{\"name\":\"Budi Santoso\",\"status\":\"H\"}]}. For TIMER: {\"mode\":\"TIMER\",\"seconds\":300}. For DOCUMENT_PAGE/MARKDOWN_NOTE: {\"markdown\":\"# Judul\\n\\nTeks pembahasan materi...\"}."
            },
            x: { type: "NUMBER", description: "X coordinate (e.g. 1100)" },
            y: { type: "NUMBER", description: "Y coordinate (e.g. 100)" }
          },
          required: ["componentType", "title"]
        }
      },
      {
        name: "add_interactive_app",
        description: "Add a fully interactive, self-contained mini web app or simulation widget.",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "Widget title" },
            html: { type: "STRING", description: "Complete HTML snippet with Tailwind & script" },
            width: { type: "NUMBER", description: "Width" },
            height: { type: "NUMBER", description: "Height" }
          },
          required: ["title", "html"]
        }
      },
      {
        name: "create_shape",
        description: "Draw a geometric shape on the canvas. Supports 11 shapes.",
        parameters: {
          type: "OBJECT",
          properties: {
            shapeType: {
              type: "STRING",
              enum: [
                "RECTANGLE", "CIRCLE", "TRIANGLE", "STAR", "DIAMOND",
                "HEART", "PENTAGON", "POLYGON", "SPEECH_BUBBLE", "LINE", "ARROW"
              ],
              description: "Geometry"
            },
            x: { type: "NUMBER", description: "X coordinate" },
            y: { type: "NUMBER", description: "Y coordinate" },
            width: { type: "NUMBER", description: "Width" },
            height: { type: "NUMBER", description: "Height" },
            fill: { type: "STRING", description: "Hex fill color (e.g. #1550aa)" },
            strokeColor: { type: "STRING", description: "Hex stroke/border color" },
            strokeWidth: { type: "NUMBER", description: "Stroke width" },
            text: { type: "STRING", description: "Optional text label inside shape" }
          },
          required: ["shapeType", "x", "y", "width", "height"]
        }
      },
      {
        name: "add_text_label",
        description: "Add standalone text on the canvas — titles, captions, annotations, headings.",
        parameters: {
          type: "OBJECT",
          properties: {
            text: { type: "STRING", description: "Text content to display" },
            gridPosition: {
              type: "STRING",
              enum: ["TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "CENTER_LEFT", "CENTER", "CENTER_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"],
              description: "Grid zone on the visible canvas"
            },
            size: { type: "STRING", enum: ["TITLE", "SUBTITLE", "BODY", "CAPTION"], description: "Font size preset" }
          },
          required: ["text", "gridPosition"]
        }
      },
      {
        name: "drag_element",
        description: "Agentic Computer Use: Drag and drop an element or node across the canvas to a new (toX, toY) coordinate. Target by elementText (label/title) OR by objectId.",
        parameters: {
          type: "OBJECT",
          properties: {
            elementText: { type: "STRING", description: "Text or label of the node/element to drag" },
            objectId: { type: "STRING", description: "Optional object ID" },
            toX: { type: "NUMBER", description: "Target X position" },
            toY: { type: "NUMBER", description: "Target Y position" }
          },
          required: ["toX", "toY"]
        }
      },
      {
        name: "drag_all_elements",
        description: "Agentic Computer Use: Reposition and shift ALL elements on the canvas together by deltaX and deltaY offset pixels.",
        parameters: {
          type: "OBJECT",
          properties: {
            deltaX: { type: "NUMBER", description: "Horizontal shift distance in pixels" },
            deltaY: { type: "NUMBER", description: "Vertical shift distance in pixels" }
          },
          required: ["deltaX", "deltaY"]
        }
      },
      {
        name: "click_element",
        description: "Agentic Computer Use: Move agent cursor and click an element, button, option, or coordinate.",
        parameters: {
          type: "OBJECT",
          properties: {
            elementText: { type: "STRING", description: "Text or label of the button or element to click" },
            objectId: { type: "STRING", description: "Optional object ID" },
            x: { type: "NUMBER", description: "Target X coordinate" },
            y: { type: "NUMBER", description: "Target Y coordinate" }
          }
        }
      },
    {
      name: "edit_component",
      description: "PRECISE edit of ONE part of an existing component without rewriting it. PREFER this over update_component whenever the user wants to change, insert, delete, move, rename or continue part of existing content. Use the structure listed under 'Interactive components' (block ids b1.., node names, item numbers). Indexes are 1-based. One call = one operation; send several calls for several changes.\nDocuments/notes: insert_after(blockId|'start'|'end', text) · replace_block(blockId, text) · delete_block(blockId) · move_block(blockId, afterBlockId|'start') · append_to_section(target=heading, text).\nDiagrams (mindmap/markmap/flowchart): add_node(parent, text) · rename_node(target, text) · delete_node(target) · move_node(target, parent). Use the node's exact name.\nQuizzes: set_question(text, itemIndex?) · set_option(index, text) · add_option(text) · remove_option(index) · set_correct(index).\nTodo/attendance: add_item(text) · remove_item(index|target) · update_item(index|target, text?, value?) · toggle_item(index|target). For attendance value is H/I/S/A.",
      parameters: {
        type: "OBJECT",
        properties: {
          objectId: { type: "STRING", description: "Exact component ID from the 'Interactive components' list (e.g. web_123)" },
          operation: {
            type: "STRING",
            enum: ["insert_after", "replace_block", "delete_block", "move_block", "append_to_section", "add_node", "rename_node", "delete_node", "move_node", "set_question", "set_option", "add_option", "remove_option", "set_correct", "add_item", "remove_item", "update_item", "toggle_item"],
            description: "The single edit operation to apply"
          },
          blockId: { type: "STRING", description: "Document block id (b1, b2, …) — or 'start'/'end' for insert_after" },
          afterBlockId: { type: "STRING", description: "move_block destination: place after this block id, or 'start'" },
          target: { type: "STRING", description: "Exact existing node name / list item text / section heading to act on" },
          parent: { type: "STRING", description: "Exact name of the parent node (add_node, move_node)" },
          text: { type: "STRING", description: "New or replacement text. Markdown allowed for documents; several items/nodes may be separated by newlines" },
          index: { type: "INTEGER", description: "1-based option / item number" },
          itemIndex: { type: "INTEGER", description: "1-based question number for multi-question quizzes" },
          value: { type: "STRING", description: "Extra value, e.g. attendance status H/I/S/A or done/not-done for a task" }
        },
        required: ["objectId", "operation"]
      }
    },
      {
        name: "modify_object",
        description: "Modify, recolor, resize, rename, or delete ANY object or element on the canvas. Target by elementText (label) or objectId.",
        parameters: {
          type: "OBJECT",
          properties: {
            elementText: { type: "STRING", description: "Text or label of the element to modify" },
            objectId: { type: "STRING", description: "Optional ID of the object" },
            action: { type: "STRING", enum: ["UPDATE_TEXT", "CHANGE_COLOR", "CHANGE_STROKE", "RESIZE", "DELETE", "MOVE_TO_GRID"], description: "Operation to perform" },
            value: { type: "STRING", description: "New value: new text for UPDATE_TEXT, hex color code for CHANGE_COLOR, hex stroke code for CHANGE_STROKE, dimensions (e.g. '500x400') for RESIZE, or grid position" }
          },
          required: ["action"]
        }
      },
      {
        name: "update_component",
        description: "Replace or update the content of an existing component (Document note, Quiz, Markmap, Mermaid diagram, or App). Target by componentTitle (e.g. 'Catatan Materi') or objectId.",
        parameters: {
          type: "OBJECT",
          properties: {
            componentTitle: { type: "STRING", description: "Title or text label of the component to update" },
            objectId: { type: "STRING", description: "Optional exact ID of the component" },
            action: { type: "STRING", enum: ["REPLACE", "APPEND", "UPDATE_CONFIG"], description: "Update mode: REPLACE or APPEND" },
            configJson: { type: "STRING", description: "New JSON configuration matching the component type" }
          },
          required: ["configJson"]
        }
      },
      {
        name: "relayout_mindmap",
        description: "Redesign, reorganize, and tidy up the mindmap layout to fix overlaps and make it beautiful and clean. Layout options: 'RADIAL' or 'TREE_HORIZONTAL'.",
        parameters: {
          type: "OBJECT",
          properties: {
            layoutType: { type: "STRING", enum: ["RADIAL", "TREE_HORIZONTAL", "TREE_VERTICAL"], description: "Target layout style. Default RADIAL." },
            centerX: { type: "NUMBER", description: "Optional new center X coordinate" },
            centerY: { type: "NUMBER", description: "Optional new center Y coordinate" }
          }
        }
      },
      {
        name: "reorganize_canvas",
        description: "Tidy up and reorganize all elements on the canvas (shapes, widgets, notes, mindmap) to eliminate all overlaps and distribute space cleanly.",
        parameters: {
          type: "OBJECT",
          properties: {
            style: { type: "STRING", enum: ["AUTO_UNTANGLE", "GRID_ALIGNED", "SPREAD_OUT"], description: "Reorganization style" }
          }
        }
      },
      {
        name: "render_markmap",
        description: "Render an interactive D3 mindmap using Markmap from markdown bullet list. Features smooth pan/zoom, interactive branching, and zero overlap.",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "Mindmap title" },
            markdown: { type: "STRING", description: "Markdown hierarchical list starting with # Root heading and ## Subheadings or - bullets" },
            gridPosition: {
              type: "STRING",
              enum: ["TOP_LEFT", "TOP_CENTER", "TOP_RIGHT", "CENTER_LEFT", "CENTER", "CENTER_RIGHT", "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"]
            }
          },
          required: ["markdown"]
        }
      },
      {
        name: "mark_attendance",
        description: "Mark or update attendance status for a student in the classroom attendance roster.",
        parameters: {
          type: "OBJECT",
          properties: {
            studentName: { type: "STRING", description: "Name of the student" },
            status: { type: "STRING", enum: ["H", "I", "S", "A"], description: "Status: H, I, S, A" },
            note: { type: "STRING", description: "Optional note" }
          },
          required: ["studentName", "status"]
        }
      },
      {
        name: "spin_wheel",
        description: "Spawn a fair random student picker / Wheel of Fortune to engage students in classroom questions.",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "Wheel title" },
            items: { type: "ARRAY", items: { type: "STRING" }, description: "Optional list of student names or choices" }
          }
        }
      },
      {
        name: "plot_math_function",
        description: "Spawn an interactive 2D mathematical function graphing tool with Cartesian plane for quadratic, linear, or trigonometric curves.",
        parameters: {
          type: "OBJECT",
          properties: {
            title: { type: "STRING", description: "Graph title" },
            type: { type: "STRING", enum: ["QUADRATIC", "LINEAR", "SIN"], description: "Function family" },
            a: { type: "NUMBER", description: "Leading coefficient a" },
            b: { type: "NUMBER", description: "Coefficient b" },
            c: { type: "NUMBER", description: "Constant c" }
          }
        }
      },
      {
        name: "update_scoreboard",
        description: "Add or deduct points on the classroom team scoreboard widget for student gamification.",
        parameters: {
          type: "OBJECT",
          properties: {
            teamName: { type: "STRING", description: "Target team name, e.g. 'Kelompok 1'" },
            deltaScore: { type: "NUMBER", description: "Point change (e.g. 10, 5, -5)" }
          },
          required: ["teamName", "deltaScore"]
        }
      }
    ];

    const toolsDeclarations = shared
      ? (shared.getToolsForIntent ? shared.getToolsForIntent(intent) : shared.tools)
      : (intent === 'self_correct' ? inlineToolsDeclarations.filter((t: any) => SELF_CORRECT_TOOLS.includes(t.name)) : inlineToolsDeclarations);

    const contents = [
      ...history.map((h: any) => ({
        role: h.role === 'model' ? 'model' : 'user',
        parts: [{ text: h.text }]
      })),
      {
        role: "user",
        parts: [
          ...(canvasPayload?.data ? [{ inlineData: { mimeType: canvasPayload.mimeType, data: canvasPayload.data } }] : []),
          ...(inputImagePayload?.data ? [{ inlineData: { mimeType: inputImagePayload.mimeType, data: inputImagePayload.data } }] : []),
          { text: `User request: ${prompt}\n\nRemember: Use function calls, not descriptions. Batch all actions together.` }
        ]
      }
    ];

    const data = await callVertex(modelName, {
      contents,
      systemInstruction: {
        role: 'system',
        parts: [{ text: systemInstruction }]
      },
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 8192,
        thinkingConfig: {
          thinkingBudget: 0
        }
      },
      tools: [{ functionDeclarations: toolsDeclarations }],
      toolConfig: {
        functionCallingConfig: {
          mode: 'AUTO'
        }
      }
    }, signal);

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts || [];

    let functionCalls: any[] = [];
    let textResponse = "";

    for (const part of parts) {
      if (part.functionCall) {
        functionCalls.push({
          name: part.functionCall.name,
          args: part.functionCall.args || {}
        });
      }
      if (part.text) {
        textResponse += part.text;
      }
    }

    // Same validation / mermaid sanitisation as the Express server when the shared module is available.
    let validationErrors: string[] = [];
    if (shared) {
      const validation = shared.validateFunctionCalls(functionCalls, canvasObjects, domElements);
      validationErrors = validation.errors;
      if (!validation.isValid) functionCalls = validation.fixedCalls;
    }

    if (intent === 'self_correct') {
      functionCalls = shared?.filterCallsForIntent
        ? shared.filterCallsForIntent(functionCalls, intent)
        : functionCalls.filter((c: any) => SELF_CORRECT_TOOLS.includes(c?.name) && (c.name !== 'modify_object' || ['MOVE_TO_GRID', 'RESIZE'].includes(String(c.args?.action))));
    }

    if (signal.aborted) return;
    return res.status(200).json({
      functionCalls,
      textResponse,
      thought: "",
      validationErrors
    });
  } catch (err: any) {
    return sendHandlerError(res, 'api/ai/generate', err);
  }
}
