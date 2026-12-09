import type { ActionHandler } from '../context';
import { useStore } from '../../../store';
import { applyComponentEdit, resolveComponent, componentFamily } from '../../../utils/boardEdit';
import { sanitizeMermaidCode } from '../../../utils/mermaidSanitizer';
import { selectPlaceholder } from '../../../utils/scene';

export const handleRenderHtml: ActionHandler = async (action, ctx) => {
  const { canvas, execute, updateDomElement } = ctx;
  const { html, x, y, width, height, componentType, config } = action.payload;
  await execute(x, y, 'Compiling App...', () => {
    const id = `web_${Date.now()}`;
    // The widget lives in the store; the reconciler derives (and we then select) its placeholder.
    updateDomElement(id, {
      id,
      html,
      x,
      y,
      width,
      height,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      zIndex: 10,
      componentType,
      config,
    });
    selectPlaceholder(canvas, id);
    canvas.requestRenderAll();
  });
};

export const handleEditHtml: ActionHandler = async (action, ctx) => {
  const { canvas, execute } = ctx;
  const { objectId, componentTitle, config, action: editAction } = action.payload;
  const storeState = useStore.getState();
  const doms = storeState.domElements;

  let targetDomId = objectId;
  if (!targetDomId || !doms[targetDomId]) {
    const search = (componentTitle || '').toLowerCase().trim();
    const entry = Object.entries(doms).find(([id, el]) => {
      if (id === objectId) return true;
      const title = (el.config?.title || '').toLowerCase();
      const cType = (el.componentType || '').toLowerCase();
      if (!search) return false;
      if (title.includes(search) || search.includes(title)) return true;
      if (cType.includes(search)) return true;

      // Smart educational aliases
      const isDiagramSearch =
        search.includes('mindmap') ||
        search.includes('peta') ||
        search.includes('konsep') ||
        search.includes('diagram') ||
        search.includes('alur') ||
        search.includes('mermaid');
      if (isDiagramSearch && (cType.includes('mermaid') || cType.includes('markmap'))) return true;

      const isDocSearch =
        search.includes('catatan') ||
        search.includes('materi') ||
        search.includes('dokumen') ||
        search.includes('note');
      if (isDocSearch && (cType.includes('document') || cType.includes('markdown'))) return true;

      const isAttendanceSearch =
        search.includes('absensi') ||
        search.includes('presensi') ||
        search.includes('kehadiran') ||
        search.includes('siswa');
      if (isAttendanceSearch && (cType.includes('attendance') || cType.includes('presensi'))) return true;

      return false;
    });

    if (entry) {
      targetDomId = entry[0];
    } else if (
      search.includes('mindmap') ||
      search.includes('diagram') ||
      search.includes('peta') ||
      search.includes('alur')
    ) {
      // Fallback to the existing diagram if only one exists
      const diagrams = Object.entries(doms).filter(([_, el]) => {
        const ct = (el.componentType || '').toLowerCase();
        return ct.includes('mermaid') || ct.includes('markmap');
      });
      if (diagrams.length > 0) targetDomId = diagrams[diagrams.length - 1][0];
    }
  }

  if (targetDomId && doms[targetDomId]) {
    const existingConfig = doms[targetDomId].config || {};
    let mergedConfig = { ...existingConfig, ...config };
    if (editAction === 'APPEND') {
      if (config.markdown && existingConfig.markdown) {
        mergedConfig.markdown = existingConfig.markdown + '\n\n' + config.markdown;
      }
      if (config.code && existingConfig.code) {
        mergedConfig.code = existingConfig.code + '\n  ' + config.code;
      }
      if (
        config.students &&
        Array.isArray(config.students) &&
        existingConfig.students &&
        Array.isArray(existingConfig.students)
      ) {
        mergedConfig.students = [...existingConfig.students, ...config.students];
      }
    }
    const target = canvas.getObjects().find((o: any) => o.id === targetDomId);
    const posX = target ? target.left : doms[targetDomId].x;
    const posY = target ? target.top : doms[targetDomId].y;

    await execute(posX, posY, 'Mengedit komponen...', () => {
      storeState.updateDomElement(targetDomId, { config: mergedConfig });
    });
  }
};

export const handleEditComponent: ActionHandler = async (action, ctx) => {
  const { canvas, execute, setCurrentAction, txRef } = ctx;
  const p = action.payload || {};
  const fail = (msg: string) => {
    txRef.current?.failures.push(msg);
    setCurrentAction('Gagal mengedit');
  };
  const doms = useStore.getState().domElements;
  const res = resolveComponent(doms, {
    objectId: p.objectId,
    componentTitle: p.componentTitle,
    operation: p.operation,
  });
  if ('error' in res) {
    fail(`${res.error} Kandidat: ${res.candidates.join('; ') || '(tidak ada komponen)'}`);
    return;
  }
  const el = doms[res.id];
  const result = applyComponentEdit(el, p);
  if (result.ok === false) {
    fail(`${result.error}${result.hint ? ` — ${result.hint}` : ''}`);
    return;
  }

  const nextConfig: Record<string, any> = { ...result.config };
  const fam = componentFamily(el);
  if (typeof nextConfig.code === 'string' && (fam === 'mindmap' || fam === 'flowchart')) {
    nextConfig.code = sanitizeMermaidCode(nextConfig.code, el.config?.title || 'Peta Konsep');
  }
  const anchor = canvas.getObjects().find((o: any) => o.id === res.id);
  const title = el.config?.title || el.componentType || 'komponen';
  await execute(anchor?.left ?? el.x, anchor?.top ?? el.y, `Mengedit ${title}...`, () => {
    useStore.getState().updateDomElement(res.id, { config: { ...(el.config || {}), ...nextConfig } });
  });
  txRef.current?.notes.push(`${title}: ${result.message}`);
};
