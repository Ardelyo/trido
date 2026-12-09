import type { CanvasObjectData } from "../../types";
import { sanitizeMermaidCode } from "../../utils/mermaidSanitizer";
import { tools } from "./registry";

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  fixedCalls: any[];
}

export const validateFunctionCalls = (
  calls: any[],
  canvasObjects: CanvasObjectData[],
  domElements: Record<string, any> = {}
): ValidationResult => {
  const errors: string[] = [];
  const fixedCalls: any[] = [];

  for (let index = 0; index < calls.length; index++) {
    const call = calls[index];

    if (!call?.name) {
      errors.push(`Call ${index}: missing tool name`);
      continue;
    }

    const toolDef = tools.find(t => t.name === call.name);
    if (!toolDef) {
      errors.push(`Call ${index}: unknown tool "${call.name}"`);
      continue;
    }

    // Ensure args is always an object
    if (!call.args || typeof call.args !== 'object') {
      errors.push(`Call ${index}: args must be an object`);
      continue;
    }

    // Check required parameters
    const missing = (toolDef.parameters?.required || []).filter(
      req => !(req in call.args) || call.args[req] === null || call.args[req] === undefined
    );
    if (missing.length > 0) {
      errors.push(`Call ${index} (${call.name}): missing required params: ${missing.join(', ')}`);
      continue;
    }

    // Validate objectId for modify / update operations
    if (call.name === 'modify_object') {
      const id = call.args.objectId;
      const validIds = canvasObjects.map(o => o.id);
      if (id && !validIds.includes(id)) {
        if (call.args.elementText) {
          const targetText = String(call.args.elementText).toLowerCase();
          const matchedObj = canvasObjects.find(o =>
            (o.textContent || '').toLowerCase().includes(targetText)
          );
          if (matchedObj) {
            call.args.objectId = matchedObj.id;
          } else {
            delete call.args.objectId;
          }
        } else {
          errors.push(`Call ${index}: modify_object ID "${id}" not found on canvas`);
          continue;
        }
      }
    }

    if (call.name === 'edit_component') {
      const validIds = Object.keys(domElements);
      let id = call.args.objectId;
      if (!id || (validIds.length > 0 && !validIds.includes(id))) {
        // Recover from a title / sole-component instead of rejecting the whole turn
        const title = String(call.args.componentTitle || call.args.objectId || '').toLowerCase();
        const byTitle = title
          ? validIds.filter(k => {
              const t = String(domElements[k]?.title || domElements[k]?.config?.title || '').toLowerCase();
              return t && (t.includes(title) || title.includes(t));
            })
          : [];
        if (byTitle.length === 1) call.args.objectId = byTitle[0];
        else if (!byTitle.length && validIds.length === 1) call.args.objectId = validIds[0];
        else {
          errors.push(`Call ${index}: edit_component objectId "${id ?? ''}" is missing or ambiguous. Valid: ${validIds.join(', ') || '(none)'}`);
          continue;
        }
      }
      if (call.args.index !== undefined) call.args.index = Number(call.args.index);
      if (call.args.itemIndex !== undefined) call.args.itemIndex = Number(call.args.itemIndex);
    }

    if (call.name === 'update_component') {
      let id = call.args.objectId;
      const validIds = Object.keys(domElements);

      // Auto-resolution: if objectId is missing or needs resolution, resolve by componentTitle or sole active element
      if (!id || (validIds.length > 0 && !validIds.includes(id))) {
        if (call.args.componentTitle) {
          const matchedKey = validIds.find(k => 
            domElements[k]?.title?.toLowerCase().includes(call.args.componentTitle.toLowerCase()) ||
            call.args.componentTitle.toLowerCase().includes((domElements[k]?.title || '').toLowerCase())
          );
          if (matchedKey) {
            id = matchedKey;
            call.args.objectId = matchedKey;
          }
        }
        if (!call.args.objectId && validIds.length === 1) {
          id = validIds[0];
          call.args.objectId = validIds[0];
        }
      }

      if (id && validIds.length > 0 && !validIds.includes(id)) {
        errors.push(`Call ${index}: update_component ID "${id}" not in DOM elements`);
        continue;
      }
      // Safely parse configJson
      if (call.args.configJson && typeof call.args.configJson === 'string') {
        try {
          JSON.parse(call.args.configJson);
        } catch {
          errors.push(`Call ${index}: update_component.configJson is not valid JSON`);
          continue;
        }
      }
    }

    if (call.name === 'render_mermaid' && typeof call.args.code === 'string') {
      call.args.code = sanitizeMermaidCode(call.args.code, call.args.title || 'Peta Konsep');
    }

    if (call.name === 'add_component' && call.args.configJson) {
      if (typeof call.args.configJson === 'string') {
        try {
          JSON.parse(call.args.configJson);
        } catch {
          errors.push(`Call ${index}: add_component.configJson is not valid JSON`);
          continue;
        }
      }
    }

    fixedCalls.push(call);
  }

  return { isValid: errors.length === 0, errors, fixedCalls };
};
