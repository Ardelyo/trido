import type { FunctionDeclaration } from "./types";
import { connectNodes, addTextLabel, panCamera, modifyObject, reorganizeCanvas, dragElement, dragAllElements, clickElement, createShape } from "./canvasDeclarations";
import { renderMermaid, relayoutMindmap, renderMarkmap } from "./diagramDeclarations";
import { addComponent, updateComponent, editComponent, addInteractiveApp, markAttendance, spinWheel, plotMathFunction, updateScoreboard } from "./widgetDeclarations";

// Registry: declaration order is part of the contract (tests/evals and model prompts depend on it).
export const tools: FunctionDeclaration[] = [
  renderMermaid,
  connectNodes,
  addTextLabel,
  panCamera,
  addComponent,
  updateComponent,
  editComponent,
  modifyObject,
  relayoutMindmap,
  reorganizeCanvas,
  addInteractiveApp,
  dragElement,
  dragAllElements,
  clickElement,
  createShape,
  renderMarkmap,
  markAttendance,
  spinWheel,
  plotMathFunction,
  updateScoreboard
];
