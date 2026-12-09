import type { AgentAction } from '../../types';
import { useStore } from '../../store';
import { CALCULATOR_TEMPLATE, TIMER_TEMPLATE } from '../../services/componentTemplates';
import { sanitizeMermaidCode } from '../../utils/mermaidSanitizer';

export interface ToolConversionContext {
  /** Maps a gridPosition name to world coordinates (and remembers it as the last position). */
  getGridPos: (gridPos?: string) => { x: number; y: number };
  centerX: number;
  centerY: number;
}

/** Converts ONE validated tool call to an AgentAction (null when the tool has no direct action). */
export const convertToolCall = (
  call: any,
  index: number,
  { getGridPos, centerX, centerY }: ToolConversionContext,
): AgentAction | null => {
  const args = (call.args || {}) as Record<string, any>;
  let actionType: AgentAction['type'] | null = null;
  let payload: any = {};

  if (call.name === 'draw_arrow_or_line') {
    actionType = 'DRAW_PATH';
    payload = {
      fromNodeText: args.fromText || args.fromNodeText,
      toNodeText: args.toText || args.toNodeText,
      fromX: args.fromX,
      fromY: args.fromY,
      toX: args.toX,
      toY: args.toY,
      direction: args.direction,
      lineStyle: args.lineStyle || 'ARROW_STRAIGHT',
      strokeColor: args.color || args.strokeColor || '#1550aa',
      isArrow: args.isArrow !== false,
    };
  } else if (call.name === 'add_text_label') {
    actionType = 'WRITE_TEXT';
    const pos = getGridPos(args.gridPosition);
    let fontSize = 24;
    if (args.size === 'TITLE') fontSize = 48;
    if (args.size === 'SUBTITLE') fontSize = 32;
    payload = { text: args.text, x: pos.x, y: pos.y, fontSize, color: '#000000' };
  } else if (call.name === 'update_component') {
    actionType = 'EDIT_HTML';
    let parsedUpdateConfig: any = {};
    if (args.configJson) {
      try {
        parsedUpdateConfig = typeof args.configJson === 'string' ? JSON.parse(args.configJson) : args.configJson;
      } catch (_) {
        parsedUpdateConfig = {};
      }
    }
    if (parsedUpdateConfig?.code && typeof parsedUpdateConfig.code === 'string') {
      parsedUpdateConfig.code = sanitizeMermaidCode(
        parsedUpdateConfig.code,
        parsedUpdateConfig.title || args.componentTitle || 'Peta Konsep',
      );
    }
    payload = {
      objectId: args.objectId || args.componentId,
      componentTitle: args.componentTitle,
      action: args.action || 'REPLACE',
      config: parsedUpdateConfig,
    };
  } else if (call.name === 'edit_component') {
    actionType = 'EDIT_COMPONENT';
    payload = {
      objectId: args.objectId || args.componentId,
      componentTitle: args.componentTitle,
      operation: args.operation,
      blockId: args.blockId,
      afterBlockId: args.afterBlockId,
      target: args.target,
      parent: args.parent,
      text: args.text,
      index: args.index,
      itemIndex: args.itemIndex,
      value: args.value,
    };
  } else if (call.name === 'update_mindmap_node') {
    actionType = 'MODIFY_PROPERTY';
    payload = {
      elementText: args.targetText,
      newText: args.newText,
      newStyle: args.newStyle,
      newParentNodeText: args.newParentNodeText,
      property: 'mindmap_node',
    };
  } else if (call.name === 'add_component') {
    actionType = 'RENDER_HTML';
    const pos = getGridPos(args.gridPosition);
    let html = `<div>${args.componentType}</div>`;
    let configObj: any = undefined;
    let pWidth = 450,
      pHeight = 400;
    let cType = args.componentType;

    if (args.configJson) {
      try {
        configObj = typeof args.configJson === 'string' ? JSON.parse(args.configJson) : args.configJson;
      } catch (e) {
        configObj = {};
      }
    }
    if (!configObj) {
      configObj = {
        title: args.title || 'Catatan Pelajaran',
        markdown: args.markdown || args.content || args.text || '',
        ...(args.questions ? { questions: args.questions } : {}),
        ...(args.seconds ? { seconds: args.seconds } : {}),
      };
    }

    if (cType === 'DOCUMENT_PAGE' || cType === 'MARKDOWN_NOTE') {
      pWidth = 600;
      pHeight = 700;
    } else if (cType === 'QUIZ_MULTIPLE_CHOICE') {
      pWidth = 480;
      pHeight = 520;
      if (configObj?.questions && Array.isArray(configObj.questions) && configObj.questions.length > 1) {
        cType = 'QUIZ_APP';
        pWidth = 540;
        pHeight = 620;
      }
    } else if (cType === 'QUIZ_TRUE_FALSE') {
      pWidth = 440;
      pHeight = 380;
    } else if (cType === 'QUIZ_APP') {
      pWidth = 540;
      pHeight = 620;
    } else if (cType === 'CALCULATOR') {
      html = CALCULATOR_TEMPLATE;
      pWidth = 350;
      pHeight = 500;
    } else if (cType === 'TIMER') {
      html = TIMER_TEMPLATE(configObj?.seconds || 300);
      pWidth = 300;
      pHeight = 250;
    } else if (cType === 'ATTENDANCE' || cType === 'PRESENSI') {
      pWidth = 440;
      pHeight = 520;
    } else if (cType === 'TODOLIST') {
      pWidth = 380;
      pHeight = 480;
    } else if (cType === 'MARKMAP_MINDMAP' || cType === 'MERMAID_DIAGRAM') {
      pWidth = 680;
      pHeight = 540;
    }

    payload = { html, x: pos.x, y: pos.y, width: pWidth, height: pHeight, componentType: cType, config: configObj };
  } else if (call.name === 'render_markmap') {
    actionType = 'RENDER_HTML';
    const pos = getGridPos(args.gridPosition || 'CENTER');
    payload = {
      html: '<div>MARKMAP</div>',
      x: pos.x,
      y: pos.y,
      width: 720,
      height: 560,
      componentType: 'MARKMAP_MINDMAP',
      config: {
        title: args.title || 'Peta Konsep Markmap',
        markdown: args.markdown,
      },
    };
  } else if (call.name === 'render_mermaid') {
    actionType = 'RENDER_HTML';
    const pos = getGridPos(args.gridPosition || 'CENTER');
    const safeMermaidCode = sanitizeMermaidCode(args.code, args.title || 'Diagram Mermaid');
    payload = {
      html: '<div>MERMAID</div>',
      x: pos.x,
      y: pos.y,
      width: 720,
      height: 560,
      componentType: 'MERMAID_DIAGRAM',
      config: { title: args.title || 'Diagram Mermaid', code: safeMermaidCode },
    };
  } else if (call.name === 'mark_attendance') {
    const doms = useStore.getState().domElements;
    const attendEntry = Object.entries(doms).find(
      ([_, el]) => el.componentType === 'ATTENDANCE' || el.componentType === 'PRESENSI',
    );
    if (attendEntry) {
      actionType = 'EDIT_HTML';
      const [id, el] = attendEntry;
      const students = Array.isArray(el.config?.students) ? [...el.config.students] : [];
      const idx = students.findIndex((s: any) =>
        s.name?.toLowerCase().includes((args.studentName || '').toLowerCase()),
      );
      if (idx >= 0) {
        students[idx] = { ...students[idx], status: args.status, note: args.note };
      } else {
        students.push({ id: `std_${Date.now()}`, name: args.studentName, status: args.status, note: args.note });
      }
      payload = { objectId: id, config: { ...el.config, students } };
    } else {
      actionType = 'RENDER_HTML';
      payload = {
        html: '<div>Presensi</div>',
        x: 960,
        y: 540,
        width: 380,
        height: 480,
        componentType: 'ATTENDANCE',
        config: {
          title: 'Presensi Kelas',
          students: [{ id: `std_${Date.now()}`, name: args.studentName, status: args.status, note: args.note }],
        },
      };
    }
  } else if (call.name === 'spin_wheel') {
    actionType = 'RENDER_HTML';
    payload = {
      html: '<div>Roda</div>',
      x: 960,
      y: 540,
      width: 440,
      height: 480,
      componentType: 'SPIN_WHEEL',
      config: { title: args.title || 'Roda Acak Siswa', items: args.items },
    };
  } else if (call.name === 'plot_math_function') {
    actionType = 'RENDER_HTML';
    payload = {
      html: '<div>Grafik</div>',
      x: 960,
      y: 540,
      width: 460,
      height: 440,
      componentType: 'MATH_GRAPH',
      config: { title: args.title || 'Grafik Matematika', type: args.type, a: args.a, b: args.b, c: args.c },
    };
  } else if (call.name === 'update_scoreboard') {
    const doms = useStore.getState().domElements;
    const scoreEntry = Object.entries(doms).find(
      ([_, el]) => el.componentType === 'SCOREBOARD' || el.componentType === 'PAPAN_SKOR',
    );
    if (scoreEntry) {
      actionType = 'EDIT_HTML';
      const [id, el] = scoreEntry;
      const teams = Array.isArray(el.config?.teams) ? [...el.config.teams] : [];
      const teamKey = String(args.teamName || '')
        .toLowerCase()
        .trim();
      const delta = Number(args.deltaScore) || 0;
      const idx = teams.findIndex(
        (t: any) =>
          teamKey &&
          String(t.name || '')
            .toLowerCase()
            .includes(teamKey),
      );
      if (idx >= 0) {
        teams[idx] = { ...teams[idx], score: (Number(teams[idx].score) || 0) + delta };
      } else if (teamKey) {
        // Unknown team: add it instead of silently dropping the update.
        teams.push({ name: String(args.teamName).trim(), score: Math.max(0, delta) });
      }
      payload = { objectId: id, config: { ...el.config, teams } };
    } else {
      actionType = 'RENDER_HTML';
      payload = {
        html: '<div>Skor</div>',
        x: 960,
        y: 540,
        width: 420,
        height: 380,
        componentType: 'SCOREBOARD',
        config: {
          title: 'Papan Skor Kelompok',
          teams: [{ name: args.teamName, score: Math.max(0, Number(args.deltaScore) || 0) }],
        },
      };
    }
  } else if (call.name === 'pan_camera') {
    actionType = 'PAN_CAMERA';
    payload = { objectId: args.targetObjectId, direction: args.direction };
  } else if (call.name === 'modify_object') {
    if (args.action === 'MOVE_TO_GRID') {
      actionType = 'DRAG_OBJECT';
      const pos = getGridPos(args.value);
      payload = { objectId: args.objectId, elementText: args.elementText, toX: pos.x, toY: pos.y };
    } else if (args.action === 'DELETE') {
      actionType = 'DELETE_OBJECT';
      payload = { objectId: args.objectId, elementText: args.elementText };
    } else if (args.action === 'UPDATE_TEXT') {
      actionType = 'MODIFY_PROPERTY';
      payload = { objectId: args.objectId, elementText: args.elementText, property: 'text', value: args.value };
    } else if (args.action === 'CHANGE_COLOR') {
      actionType = 'MODIFY_PROPERTY';
      payload = { objectId: args.objectId, elementText: args.elementText, property: 'fill', value: args.value };
    } else if (args.action === 'CHANGE_STROKE') {
      actionType = 'MODIFY_PROPERTY';
      payload = { objectId: args.objectId, elementText: args.elementText, property: 'stroke', value: args.value };
    } else if (args.action === 'RESIZE') {
      actionType = 'RESIZE_OBJECT';
      const parts = (args.value || '').split('x');
      payload = {
        objectId: args.objectId,
        elementText: args.elementText,
        width: Number(parts[0]) || 400,
        height: Number(parts[1]) || 300,
      };
    } else {
      actionType = 'MODIFY_PROPERTY';
      payload = { objectId: args.objectId, elementText: args.elementText, property: 'style', value: args.value };
    }
  } else if (call.name === 'relayout_mindmap') {
    actionType = 'RELAYOUT_MINDMAP';
    payload = {
      layoutType: args.layoutType || 'RADIAL',
      centerX: args.centerX || centerX,
      centerY: args.centerY || centerY,
    };
  } else if (call.name === 'reorganize_canvas') {
    actionType = 'REORGANIZE_CANVAS';
    payload = { style: args.style || 'AUTO_UNTANGLE' };
  } else if (call.name === 'drag_element') {
    actionType = 'DRAG_OBJECT';
    payload = { objectId: args.objectId, elementText: args.elementText, toX: args.toX, toY: args.toY };
  } else if (call.name === 'drag_all_elements') {
    actionType = 'DRAG_ALL_ELEMENTS';
    payload = { deltaX: args.deltaX, deltaY: args.deltaY };
  } else if (call.name === 'click_element') {
    actionType = 'CLICK_ELEMENT';
    payload = { objectId: args.objectId, elementText: args.elementText, x: args.x, y: args.y };
  } else if (call.name === 'create_shape') {
    actionType = 'CREATE_SHAPE';
    payload = {
      shapeType: args.shapeType,
      x: args.x,
      y: args.y,
      width: args.width,
      height: args.height,
      fill: args.fill,
      stroke: args.stroke || args.strokeColor,
      strokeWidth: args.strokeWidth,
      text: args.text,
    };
  } else if (call.name === 'add_interactive_app') {
    actionType = 'RENDER_HTML';
    const pos = getGridPos(args.gridPosition);
    payload = {
      html: '',
      x: pos.x,
      y: pos.y,
      width: 800,
      height: 600,
      componentType: 'INTERACTIVE_APP',
      config: { html: args.html || '', css: args.css || '', js: args.js || '', title: args.title || 'Interactive App' },
    };
  }

  if (!actionType) return null;
  return { id: `action_${Date.now()}_${index}`, type: actionType, payload, status: 'PENDING' };
};
