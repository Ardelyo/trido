// Registers Trido's board operations with the open agentic web runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Every action wraps a method of window.TridoBoard (services/agenticBoard.ts in the app),
// which runs the same action queue as Trido's own voice commands and buttons, so the board's
// rules live in one place. Methods refuse bad input with {ok: false, reason, field} before
// changing anything; a throw is reported to the agent as "unknown".
import { searchKnowledge, TOPICS } from "./knowledge/search.js";
import { searchWeb } from "./knowledge/web.js";

// Where a card should go, in the words a teacher uses. The board maps them to its 3x3 grid.
const WHERE = { left: "CENTER_LEFT", right: "CENTER_RIGHT", top: "TOP_CENTER", bottom: "BOTTOM_CENTER", center: "CENTER" };
const SOURCES = {
  type: "array", maxItems: 8, description: "Sources you used (from search results).",
  items: { type: "object", additionalProperties: false, required: ["title"], properties: { title: { type: "string", maxLength: 160 }, url: { type: "string", maxLength: 400 }, site: { type: "string", maxLength: 120 } } },
};
const POSITION = { type: "string", enum: Object.keys(WHERE) };
const TEXT = (max, description) => ({ type: "string", minLength: 1, maxLength: max, description });

/**
 * Call one board method, or refuse when the board is not open in this tab.
 *
 * :param method: The TridoBoard method name.
 * :param args: The validated arguments.
 * :return: The method's receipt.
 */
function board(method, args) {
  const api = globalThis.TridoBoard;
  if (!api) {
    return { ok: false, reason: "The board is not open in this tab. Ask the teacher to open the board (Papan Tulis) first." };
  }
  const input = args || {};
  if (typeof input.position === "string" && WHERE[input.position]) input.position = WHERE[input.position];
  return Promise.resolve(api[method](input)).then((receipt) => clearReceipt(method, receipt));
}

const UNCLEAR = "The board gave an unclear answer, so Trido cannot tell whether it worked. Read the board with website_get_board_state before trying again.";

/**
 * A receipt the model can build on: reading the board returns an object, and every other
 * call returns one with a boolean ok. Anything else (nothing, a bare string, an unknown shape)
 * is reported as a failure rather than passed on as a success.
 */
function clearReceipt(method, receipt) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return { ok: false, reason: UNCLEAR };
  if (method !== "getState" && typeof receipt.ok !== "boolean") return { ok: false, reason: UNCLEAR };
  return receipt;
}

/**
 * Drop schema keys that cost model-call characters but add little: string maxLength and the
 * additionalProperties:false. The board clamps long text and checks every field it uses, and
 * a misspelled required argument is still refused.
 *
 * :param node: A JSON Schema fragment.
 * :param top: True for the schema's root.
 * :return: The slimmed copy.
 */
function slim(node, top = true) {
  if (Array.isArray(node)) return node.map((x) => slim(x, false));
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "maxLength") continue;
    if (key === "additionalProperties") continue;
    out[key] = key === "properties" || key === "items" || key === "inputSchema" ? slimChildren(value) : slim(value, false);
  }
  return out;
}

function slimChildren(value) {
  if (Array.isArray(value)) return value.map((x) => slim(x, false));
  if (value && typeof value === "object" && !("type" in value) && !("enum" in value)) {
    // a "properties" map: every value is a schema
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = slim(v, false);
    return o;
  }
  return slim(value, false);
}

/** Register an action with its input schema slimmed. */
/** What a class reads after answering. why: one entry per option, "" for the right one. */
const REASONS = {
  explanation: { type: "string" },
  hint: { type: "string" },
  why: { type: "array", description: "Per option.", items: { type: "string" } },
};

function slimAction(action) {
  return { ...action, inputSchema: slim(action.inputSchema, true) };
}

class SiteActions {
  static registerActions(actions) {
    actions.register(slimAction(SiteActions.getBoardState()));
    actions.register(slimAction(SiteActions.searchKnowledgeAction()));
    actions.register(slimAction(SiteActions.searchWebAction()));
    actions.register(slimAction(SiteActions.addNote()));
    actions.register(slimAction(SiteActions.addLesson()));
    actions.register(slimAction(SiteActions.addImage()));
    actions.register(slimAction(SiteActions.addDiagram()));
    actions.register(slimAction(SiteActions.addQuiz()));
    actions.register(slimAction(SiteActions.addClassroomTool()));
    actions.register(slimAction(SiteActions.addInteractiveApp()));
    actions.register(slimAction(SiteActions.editBoardItem()));
    actions.register(slimAction(SiteActions.updateClassroom()));
    actions.register(slimAction(SiteActions.managePages()));
    actions.register(slimAction(SiteActions.readAloud()));
    actions.register(slimAction(SiteActions.pointAtBoard()));
    actions.register(slimAction(SiteActions.undoLastAiChange()));
    actions.register(slimAction(SiteActions.startNewBoard()));
  }

  static getBoardState() {
    return {
      name: "get_board_state",
      description: "Read the board: page, items (id, type, title, summary), text, lesson, undo, today, version. Call before editing an item.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => board("getState"),
    };
  }

  static searchKnowledgeAction() {
    return {
      name: "search_knowledge",
      description: "Trido's teaching knowledge: curriculum, Pembelajaran Mendalam, strategies, assessment, inclusion, subject tips, Trido's limits. Returns entries with sources. Call before teaching advice.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: TEXT(200, "Plain keywords."),
          topic: { type: "string", enum: TOPICS },
          limit: { type: "integer", minimum: 1, maximum: 6 },
        },
      },
      execute: async (args) => {
        const found = await searchKnowledge(args.query, args.topic, args.limit);
        const entries = Array.isArray(found && found.entries) ? found.entries : [];
        globalThis.TridoBoard?.reportSources?.(entries.map(e => ({ title: e.title, site: e.source || "Basis pengetahuan Trido" })));
        return found;
      },
    };
  }

  static searchWebAction() {
    return {
      name: "search_web",
      description: "Search Wikipedia (id, then en) for subject facts. Returns numbered results with title, summary, url, image; cite as [n]. Call before putting facts on the board. The teacher may decline.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: TEXT(120, "Short keywords."),
          language: { type: "string", enum: ["id", "en"] },
        },
      },
      execute: async (args) => {
        const api = globalThis.TridoBoard;
        if (api && api.requestWebAccess) {
          const refusal = await api.requestWebAccess({ origin: "id.wikipedia.org / en.wikipedia.org", query: args.query });
          if (refusal) return { ok: false, reason: refusal };
        }
        const found = await searchWeb(args.query, args.language || "id", 4);
        api?.reportSources?.(found.results.map(r => ({ title: r.title, url: r.url, site: r.site })));
        if (!found.results.length) return { ok: true, query: args.query, results: [], note: "No page found. Do not invent facts." };
        return { ok: true, ...found };
      },
    };
  }

  static addNote() {
    return {
      name: "add_note",
      description: "Put a Markdown note or document (headings, lists, tables, $math$) on the board. Only when the teacher asks.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["title", "markdown"],
        properties: {
          title: TEXT(120, "Title."),
          markdown: TEXT(12000, "Markdown content."),
          style: { type: "string", enum: ["note", "document"], description: "document = full page." },
          facts: { type: "boolean", description: "false if it states no facts." },
          sources: SOURCES,
          position: POSITION,
        },
      },
      execute: (args) => board("addNote", args),
    };
  }

  static addLesson() {
    return {
      name: "add_lesson",
      description: "A whole lesson as cards: Memahami, Mengaplikasi, Merefleksi, quiz. The teacher previews it. Only when asked.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["title", "phases"],
        properties: {
          title: { type: "string", maxLength: 120 },
          grade: { type: "string", maxLength: 40 },
          minutes: { type: "integer", description: "Total; the phases add up to it." },
          phases: {
            type: "array", description: "Exactly 3, one each.",
            items: {
              type: "object", required: ["phase", "title", "minutes", "markdown"],
              properties: {
                phase: { type: "string", enum: ["memahami", "mengaplikasi", "merefleksi"] },
                title: { type: "string", maxLength: 100 },
                minutes: { type: "integer" },
                markdown: { type: "string", maxLength: 6000, description: "Board style; cite facts [n]." },
                facts: { type: "boolean", description: "false if no facts." },
              },
            },
          },
          quiz: {
            type: "array", description: "Multiple choice, 3-6 options.",
            items: { type: "object", required: ["explanation"], properties: { question: { type: "string" }, options: { type: "array", items: { type: "string" } }, correctIndex: { type: "integer" }, ...REASONS } },
          },
          sources: SOURCES,
        },
      },
      execute: (args) => board("addLesson", args),
    };
  }

  static addDiagram() {
    return {
      name: "add_diagram",
      description: "Draw on the board. mind_map: markdown with '# Root', '## Branch', '- detail' (5-12 nodes). mermaid: flowchart, sequence or timeline. Only when the teacher asks.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "title"],
        properties: {
          kind: { type: "string", enum: ["mind_map", "mermaid"] },
          title: TEXT(120, "Title."),
          markdown: { type: "string", maxLength: 6000 },
          mermaid: { type: "string", maxLength: 6000 },
          position: POSITION,
        },
      },
      execute: (args) => board("addDiagram", args),
    };
  }

  static addQuiz() {
    return {
      name: "add_quiz",
      description: "Quiz on the board: multiple_choice (questions, 0-based correctIndex), true_false, essay, matching, flashcards. Only when asked.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["kind"],
        properties: {
          kind: { type: "string", enum: ["multiple_choice", "true_false", "essay", "matching", "flashcards"] },
          title: { type: "string", maxLength: 120 },
          questions: {
            type: "array", minItems: 1, maxItems: 15,
            items: {
              type: "object", additionalProperties: false, required: ["question", "options", "correctIndex", "explanation"],
              properties: {
                question: TEXT(500, "Question."),
                options: { type: "array", minItems: 3, maxItems: 6, items: { type: "string" } },
                correctIndex: { type: "integer", minimum: 0, maximum: 5 },
                ...REASONS,
              },
            },
          },
          statement: { type: "string", maxLength: 500 },
          isTrue: { type: "boolean" },
          explanation: { type: "string" },
          prompt: { type: "string", maxLength: 800 },
          pairs: {
            type: "array", minItems: 2, maxItems: 10,
            items: { type: "object", additionalProperties: false, required: ["left", "right"], properties: { left: { type: "string", maxLength: 120 }, right: { type: "string", maxLength: 200 } } },
          },
          cards: {
            type: "array", minItems: 1, maxItems: 9,
            items: { type: "object", additionalProperties: false, required: ["front", "back"], properties: { front: { type: "string", maxLength: 200 }, back: { type: "string", maxLength: 400 } } },
          },
          position: POSITION,
        },
      },
      execute: (args) => board("addQuiz", args),
    };
  }

  static addClassroomTool() {
    return {
      name: "add_classroom_tool",
      description: "Classroom tool: timer (seconds), stopwatch, spin_wheel (items), scoreboard (teams), attendance (students), todo_list (tasks), math_graph (linear, quadratic, sine), calculator, periodic_table, unit_converter. Only when asked, with the names given.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["tool"],
        properties: {
          tool: { type: "string", enum: ["timer", "stopwatch", "spin_wheel", "scoreboard", "calculator", "periodic_table", "unit_converter", "math_graph", "todo_list", "attendance"] },
          title: { type: "string", maxLength: 80 },
          seconds: { type: "integer", minimum: 5, maximum: 14400 },
          items: { type: "array", maxItems: 40, items: { type: "string", maxLength: 60 } },
          teams: { type: "array", maxItems: 12, items: { type: "string", maxLength: 40 } },
          students: { type: "array", maxItems: 60, items: { type: "string", maxLength: 60 } },
          tasks: { type: "array", maxItems: 30, items: { type: "string", maxLength: 120 } },
          graph: {
            type: "object", additionalProperties: false,
            properties: { type: { type: "string", enum: ["linear", "quadratic", "sine"] }, a: { type: "number" }, b: { type: "number" }, c: { type: "number" } },
          },
          position: POSITION,
        },
      },
      execute: (args) => board("addClassroomTool", args),
    };
  }

  static addInteractiveApp() {
    return {
      name: "add_interactive_app",
      description: "A working app or simulation on the board: inline html, css, js; no libraries or network. Only when asked.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["title"],
        properties: {
          title: TEXT(120, "Title."),
          html: { type: "string", maxLength: 30000 },
          css: { type: "string", maxLength: 8000 },
          js: { type: "string", maxLength: 30000 },
          position: POSITION,
        },
      },
      execute: (args) => board("addInteractiveApp", args),
    };
  }

  static editBoardItem() {
    return {
      name: "edit_board_item",
      description: "Change one board item by id: update_content (title, markdown or mermaid; mode), move (position), resize (width, height) or delete. Only when asked.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["itemId", "operation"],
        properties: {
          itemId: TEXT(80, "Item id."),
          operation: { type: "string", enum: ["update_content", "move", "resize", "delete"] },
          title: { type: "string", maxLength: 120 },
          markdown: { type: "string", maxLength: 12000 },
          mermaid: { type: "string", maxLength: 6000 },
          mode: { type: "string", enum: ["replace", "append"] },
          position: POSITION,
          width: { type: "integer", minimum: 200, maximum: 1600 },
          height: { type: "integer", minimum: 150, maximum: 1200 },
        },
      },
      execute: (args) => board("editItem", args),
    };
  }

  static updateClassroom() {
    return {
      name: "update_classroom",
      description: "attendance: mark a student H (hadir), S (sakit), I (izin) or A (alpa), creating the roster if needed. score: add or subtract a team's points. Only when asked, with the names said.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["kind"],
        properties: {
          kind: { type: "string", enum: ["attendance", "score"] },
          studentName: { type: "string", maxLength: 60 },
          status: { type: "string", enum: ["H", "S", "I", "A"] },
          note: { type: "string", maxLength: 120 },
          teamName: { type: "string", maxLength: 40 },
          points: { type: "integer", minimum: -1000, maximum: 1000 },
        },
      },
      execute: (args) => board("updateClassroom", args),
    };
  }

  static managePages() {
    return {
      name: "manage_pages",
      description: "add: new empty page. go_to: show page number 'page' (1-based). Only when asked.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["operation"],
        properties: {
          operation: { type: "string", enum: ["add", "go_to"] },
          page: { type: "integer", minimum: 1, maximum: 100 },
        },
      },
      execute: (args) => board("managePages", args),
    };
  }

  static addImage() {
    return {
      name: "add_image",
      description: "Show a picture from a website_search_web result (its image.url, width, height and page url) with a short caption. Only when it helps the lesson.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["imageUrl", "caption"],
        properties: {
          imageUrl: TEXT(600, "image.url"),
          caption: TEXT(200, "Caption."),
          sourceUrl: { type: "string", maxLength: 400 },
          width: { type: "integer" },
          height: { type: "integer" },
          position: POSITION,
        },
      },
      execute: (args) => board("addImage", args),
    };
  }

  static readAloud() {
    return {
      name: "read_aloud",
      description: "Read text aloud in the classroom with the browser's voice. Only when asked.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["text"],
        properties: { text: TEXT(1500, "Plain text."), language: { type: "string", enum: ["id", "en"] } },
      },
      execute: (args) => board("readAloud", args),
    };
  }

  static pointAtBoard() {
    return {
      name: "point_at_board",
      description: "Point at or tidy what is already on the board: mark words, remove marks, focus or move a card, arrange all cards. Only when asked.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["operation"],
        properties: {
          operation: { type: "string", enum: ["mark", "remove_marks", "focus", "move", "arrange"] },
          target: TEXT(80, "Words on a card, or a card title."),
          style: { type: "string", enum: ["highlight", "underline", "circle"] },
          direction: { type: "string", enum: ["left", "right", "up", "down", "center"] },
        },
      },
      execute: (args) => board("pointAtBoard", args),
    };
  }

  static undoLastAiChange() {
    return {
      name: "undo_last_ai_change",
      description: "Undo the last AI change on this page (the Batalkan button). Only when asked.",
      effect: "write",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => board("undoLastAiChange"),
    };
  }

  static startNewBoard() {
    return {
      name: "start_new_board",
      description: "New empty board (a saved one stays in Riwayat; an unsaved one is cleared). First call website_get_board_state this turn and pass its version. The teacher confirms. Only when asked.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion"],
        properties: {
          expectedVersion: { type: "integer", minimum: 0, description: "version from website_get_board_state this turn." },
        },
      },
      execute: (args) => board("startNewBoard", args),
    };
  }
}

export const registerActions = SiteActions.registerActions;
