// Public facade for the AI tool layer. Implementation lives in server/tools/*.
export { Type } from "./tools/types";
export type { FunctionDeclaration, ViewportBounds, ModelCapability } from "./tools/types";
export { MODEL_CAPABILITIES, getCapability } from "./tools/capabilities";
export { tools } from "./tools/registry";
export { buildSystemInstruction } from "./tools/systemInstruction";
export type { ValidationResult } from "./tools/validate";
export { validateFunctionCalls } from "./tools/validate";
export { extractThinking } from "./tools/thinking";
export {
  SELF_CORRECT_INTENT,
  SELF_CORRECT_TOOL_NAMES,
  MAX_BOARD_OBSERVATION_CHARS,
  isSelfCorrectIntent,
  getToolsForIntent,
  filterCallsForIntent,
  sanitizeBoardObservation,
  buildSelfCorrectInstruction,
  applyIntentToSystemInstruction
} from "./tools/selfCorrect";
