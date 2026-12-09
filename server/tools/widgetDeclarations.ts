// Interactive widget / app tool declarations. Schemas are order-independent; the registry fixes declaration order.
import { Type, type FunctionDeclaration } from "./types";

export const addComponent: FunctionDeclaration = {
  name: "add_component",
  description: "Add a pre-built interactive educational widget to the canvas. Use this for quizzes, documents, timers, attendance rosters, todo lists, calculators, and flashcards.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      componentType: {
        type: Type.STRING,
        enum: [
          "QUIZ_MULTIPLE_CHOICE",
          "QUIZ_ESSAY",
          "QUIZ_TRUE_FALSE",
          "QUIZ_DRAG_MATCH",
          "FLASHCARD",
          "CALCULATOR",
          "TIMER",
          "ATTENDANCE",
          "TODOLIST",
          "MARKDOWN_NOTE",
          "DOCUMENT_PAGE",
          "MARKMAP_MINDMAP",
          "MERMAID_DIAGRAM",
          "INTERACTIVE_APP",
          "STEM_SIMULATION",
          "APP_BUILDER"
        ],
        description: "Widget type to instantiate. Use STEM_SIMULATION or INTERACTIVE_APP for interactive physics, chemistry, biology, or math simulations."
      },
      gridPosition: {
        type: Type.STRING,
        enum: [
          "TOP_LEFT", "TOP_CENTER", "TOP_RIGHT",
          "CENTER_LEFT", "CENTER", "CENTER_RIGHT",
          "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"
        ]
      },
      configJson: {
        type: Type.STRING,
        description: `JSON string configuring the component. Schemas by type:
QUIZ_MULTIPLE_CHOICE: {"question":"string","options":["A","B","C","D"],"correctIndex":0}
QUIZ_ESSAY: {"question":"string","placeholder":"optional hint text"}
QUIZ_TRUE_FALSE: {"statement":"string","isTrue":true}
QUIZ_DRAG_MATCH: {"pairs":[{"left":"term","right":"definition"}]}
FLASHCARD: {"front":"string","back":"string"}
TIMER: {"mode":"TIMER|STOPWATCH|CLOCK|ALARM","seconds":300,"alarmAt":"HH:MM","isRunning":true,"isVisualPie":true}
ATTENDANCE: {"title":"Presensi Siswa","className":"Kelas 8A","students":[{"name":"Budi Santoso","status":"H"}]}
TODOLIST: {"tasks":[{"text":"Bahas materi","completed":false}]}
MARKMAP_MINDMAP: {"title":"string","markdown":"# Root\\n## Branch 1\\n- Detail A\\n## Branch 2"}
MERMAID_DIAGRAM: {"title":"string","code":"flowchart TD\\n  A-->B"}
DOCUMENT_PAGE or MARKDOWN_NOTE: {"title":"string","markdown":"# Heading\\n\\nBody text. Math: $E=mc^2$"}
STEM_SIMULATION or INTERACTIVE_APP: {"title":"string","html":"HTML string with canvas/controls","css":"optional CSS","js":"JavaScript for physics simulation, sliders, and animation loop"}`
      }
    },
    required: ["componentType", "gridPosition"]
  }
};

export const updateComponent: FunctionDeclaration = {
  name: "update_component",
  description: "Replace or update the content of an existing component (Document note, Quiz, Markmap, Mermaid diagram, Timer, Attendance roster, or App). Target by componentTitle (e.g. 'Absensi', 'Catatan', 'Timer') or objectId.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      componentTitle: {
        type: Type.STRING,
        description: "Title or text label of the component to update (e.g. 'Catatan Materi', 'Absensi Kelas', 'Timer')"
      },
      objectId: {
        type: Type.STRING,
        description: "Optional exact ID of the component"
      },
      action: {
        type: Type.STRING,
        enum: ["REPLACE", "APPEND", "UPDATE_CONFIG"],
        description: "Update mode: REPLACE full config, APPEND to existing text/markdown/students, or UPDATE_CONFIG"
      },
      configJson: {
        type: Type.STRING,
        description: "New JSON configuration — same schema as add_component.configJson (e.g. {\"markdown\":\"...\"}, {\"code\":\"...\"}, {\"seconds\":180}, or {\"students\":[...]})"
      }
    },
    required: ["configJson"]
  }
};

export const editComponent: FunctionDeclaration = {
  name: "edit_component",
  description: "PRECISE edit of ONE part of an existing component without rewriting it. PREFER this over update_component whenever the user wants to change, insert, delete, move, rename or continue part of existing content. Use the structure listed under 'Interactive components' (block ids b1.., node names, item numbers). Indexes are 1-based. One call = one operation; send several calls for several changes.\nDocuments/notes: insert_after(blockId|'start'|'end', text) · replace_block(blockId, text) · delete_block(blockId) · move_block(blockId, afterBlockId|'start') · append_to_section(target=heading, text).\nDiagrams (mindmap/markmap/flowchart): add_node(parent, text) · rename_node(target, text) · delete_node(target) · move_node(target, parent). Use the node's exact name.\nQuizzes: set_question(text, itemIndex?) · set_option(index, text) · add_option(text) · remove_option(index) · set_correct(index).\nTodo/attendance: add_item(text) · remove_item(index|target) · update_item(index|target, text?, value?) · toggle_item(index|target). For attendance value is H/I/S/A.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      objectId: { type: Type.STRING, description: "Exact component ID from the 'Interactive components' list (e.g. web_123)" },
      operation: {
        type: Type.STRING,
        enum: ["insert_after", "replace_block", "delete_block", "move_block", "append_to_section", "add_node", "rename_node", "delete_node", "move_node", "set_question", "set_option", "add_option", "remove_option", "set_correct", "add_item", "remove_item", "update_item", "toggle_item"],
        description: "The single edit operation to apply"
      },
      blockId: { type: Type.STRING, description: "Document block id (b1, b2, …) — or 'start'/'end' for insert_after" },
      afterBlockId: { type: Type.STRING, description: "move_block destination: place after this block id, or 'start'" },
      target: { type: Type.STRING, description: "Exact existing node name / list item text / section heading to act on" },
      parent: { type: Type.STRING, description: "Exact name of the parent node (add_node, move_node)" },
      text: { type: Type.STRING, description: "New or replacement text. Markdown allowed for documents; several items/nodes may be separated by newlines" },
      index: { type: Type.INTEGER, description: "1-based option / item number" },
      itemIndex: { type: Type.INTEGER, description: "1-based question number for multi-question quizzes" },
      value: { type: Type.STRING, description: "Extra value, e.g. attendance status H/I/S/A or done/not-done for a task" }
    },
    required: ["objectId", "operation"]
  }
};

export const addInteractiveApp: FunctionDeclaration = {
  name: "add_interactive_app",
  description: "Build and embed a fully custom interactive web application or simulation on the canvas. The AI writes complete HTML/CSS/JS source code. Use for simulations, games, calculators, visualization tools, and any custom UI not covered by add_component.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: "App display title shown in its header bar" },
      html: {
        type: Type.STRING,
        description: "Complete body HTML. Tailwind CSS v3 CDN is pre-loaded. Keep code self-contained."
      },
      css: { type: Type.STRING, description: "Additional CSS styles (optional)" },
      js: {
        type: Type.STRING,
        description: "JavaScript for interactivity. Use vanilla JS — no bundler, no imports."
      },
      gridPosition: {
        type: Type.STRING,
        enum: [
          "TOP_LEFT", "TOP_CENTER", "TOP_RIGHT",
          "CENTER_LEFT", "CENTER", "CENTER_RIGHT",
          "BOTTOM_LEFT", "BOTTOM_CENTER", "BOTTOM_RIGHT"
        ]
      }
    },
    required: ["title", "html", "gridPosition"]
  }
};

export const markAttendance: FunctionDeclaration = {
  name: "mark_attendance",
  description: "Mark or update attendance status for a student in the classroom attendance roster.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      studentName: { type: Type.STRING, description: "Name of the student" },
      status: { type: Type.STRING, enum: ["H", "I", "S", "A"], description: "Status: H (Hadir), I (Izin), S (Sakit), A (Alpa)" },
      note: { type: Type.STRING, description: "Optional note (e.g. 'Izin lomba', 'Flu')" }
    },
    required: ["studentName", "status"]
  }
};

export const spinWheel: FunctionDeclaration = {
  name: "spin_wheel",
  description: "Spawn or trigger a fair random student picker / Wheel of Fortune to engage students in classroom questions.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: "Wheel title, e.g. 'Giliran Menjawab Kuis'" },
      items: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Optional list of student names or choices" }
    }
  }
};

export const plotMathFunction: FunctionDeclaration = {
  name: "plot_math_function",
  description: "Spawn an interactive 2D mathematical function graphing tool with Cartesian plane for quadratic, linear, or trigonometric curves.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: "Graph title" },
      type: { type: Type.STRING, enum: ["QUADRATIC", "LINEAR", "SIN"], description: "Function family" },
      a: { type: Type.NUMBER, description: "Leading coefficient a" },
      b: { type: Type.NUMBER, description: "Coefficient b" },
      c: { type: Type.NUMBER, description: "Constant c" }
    }
  }
};

export const updateScoreboard: FunctionDeclaration = {
  name: "update_scoreboard",
  description: "Add or deduct points on the classroom team scoreboard widget for student gamification.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      teamName: { type: Type.STRING, description: "Target team name, e.g. 'Kelompok 1' or 'Kelompok 2'" },
      deltaScore: { type: Type.NUMBER, description: "Point change (e.g. 10, 5, -5)" }
    },
    required: ["teamName", "deltaScore"]
  }
};
