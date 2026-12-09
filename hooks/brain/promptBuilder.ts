import type { LessonPlan, MindmapNodeRecord, AttachedDocument } from '../../types';

export interface PromptContextInput {
  prompt: string;
  intent: string;
  attachedDocument: AttachedDocument | null;
  lessonPlan: LessonPlan | null;
  activeMindmapNodes: MindmapNodeRecord[];
  /** Component id the Jev reflex gate locked an in-place edit onto. */
  jevLockedTargetId?: string;
}

/** Wraps the user's message with document / lesson / mindmap context and directives for the model. */
export const buildEnrichedPrompt = ({
  prompt,
  intent,
  attachedDocument,
  lessonPlan,
  activeMindmapNodes,
  jevLockedTargetId,
}: PromptContextInput): string => {
  // Build document context if user attached a document/PDF/file
  const docContextStr = attachedDocument
    ? `
[ATTACHED FILE/DOCUMENT: ${attachedDocument.name}]
[TYPE: ${attachedDocument.category.toUpperCase()} | SIZE: ${(attachedDocument.size / 1024).toFixed(1)} KB${attachedDocument.pageCount ? ` | PAGES: ${attachedDocument.pageCount}` : ''}${attachedDocument.wordCount ? ` | WORDS: ${attachedDocument.wordCount}` : ''}]
--- DOCUMENT CONTENT START ---
${attachedDocument.text.slice(0, 120000)}
--- DOCUMENT CONTENT END ---
NOTE: The user has attached this document. Use its factual details, structure, and text to fulfill their request (such as answering questions, generating whiteboard mindmaps, summaries, diagrams, or explanations).
`
    : '';

  // Build lesson context string
  const lessonContextStr = lessonPlan
    ? `
LESSON CONTEXT:
- Subject: ${lessonPlan.subject}
- Topic: ${lessonPlan.topic}  
- Grade: ${lessonPlan.gradeLevel}
- Current Phase: ${lessonPlan.phase}
- Completed: ${lessonPlan.completedSteps.length} steps done
`
    : '';

  // Build existing mindmap context
  const mindmapContextStr =
    activeMindmapNodes.length > 0
      ? `
EXISTING MINDMAP NODES (DO NOT RECREATE THESE):
${activeMindmapNodes
  .map((n) => `- "${n.text}" (${n.style})${n.parentNodeText ? ` → child of "${n.parentNodeText}"` : ' → ROOT'}`)
  .join('\n')}

INSTRUCTIONS FOR CONTINUING / EXPANDING / MODIFYING MINDMAP:
- To EXPAND / CONTINUE this mindmap: call add_mindmap_node with text and parentNodeText set to the exact branch/node to extend.
- To MODIFY a node: call modify_object with elementText (e.g. UPDATE_TEXT, CHANGE_COLOR) or drag_element.
- To TIDY UP or REDESIGN layout: call relayout_mindmap.
- To CREATE NEW mindmap: previous mindmap nodes will be cleared first.
`
      : '';

  const isLongPrompt = prompt.length > 200 || prompt.includes('\n') || prompt.split(/\s+/).length > 30;
  const longPromptDirective = isLongPrompt
    ? `
[MULTI-STEP / LONG PROMPT DIRECTIVE]
The user provided a detailed, multi-step, or structured request.
1. Fulfill EVERY item, question, and visual requirement specified in the user message.
2. Do not stop after the first step or truncate output; deliver both complete textual explanation and all required visual tool calls.
3. Use clear markdown formatting with headings and bullet points.
`
    : '';

  const jevDirective = jevLockedTargetId
    ? `
[JEV SYSTEM 1 DECISION: IN-PLACE MUTATION ONLY]
Target Component ID: "${jevLockedTargetId}".
DO NOT create a new widget. Call update_component targeting "${jevLockedTargetId}" with the updated code.
`
    : '';

  const enrichedPrompt = `
${docContextStr}
${longPromptDirective}
${lessonContextStr}
${mindmapContextStr}
${jevDirective}
[USER INTENT: ${intent.toUpperCase()}]
[USER MESSAGE]: ${prompt}
`.trim();
  return enrichedPrompt;
};

/** Compact lesson description that is sent to the server (system instruction builder). */
export const buildLessonContext = (lessonPlan: LessonPlan | null, activeMindmapNodes: MindmapNodeRecord[]) =>
  lessonPlan
    ? {
        subject: lessonPlan.subject,
        topic: lessonPlan.topic,
        gradeLevel: lessonPlan.gradeLevel,
        phase: lessonPlan.phase,
        existingMindmapNodes: activeMindmapNodes.map((n) => n.text),
        completedSteps: lessonPlan.completedSteps,
      }
    : undefined;
