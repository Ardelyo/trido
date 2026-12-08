import { z } from "zod";
import { CanvasObjectData } from "../types";
import { buildSystemInstruction, validateFunctionCalls, ViewportBounds, extractThinking, getCapability, getToolsForIntent, applyIntentToSystemInstruction } from "./aiTools.js";
import { NdjsonParser } from "../utils/sseParser";
import { ThinkTagFilter, StreamUnsupportedError, iterateBodyText, looksLikeStructuredPayload } from "./aiStreamTypes";
import type { AgentGenerateParams, ProviderStreamEvent, StreamUsage } from "./aiStreamTypes";
import { CONFIG } from "../constants";
import { createLogger } from "../utils/logger";
import { sanitizeOllamaModelId } from "./modelAllowlist";
import { resolveOllamaUrl, buildOllamaHeaders } from "./ollamaUrl";
import { combineSignals } from "./abortUtil";

const logger = createLogger('ollama-adapter');

const resolveOllamaModel = (modelOverride?: string): string =>
  sanitizeOllamaModelId(modelOverride, sanitizeOllamaModelId(process.env.OLLAMA_MODEL, CONFIG.ai.ollama.model));

const ollamaTimeoutMs = (): number => (CONFIG.ai.ollama as any).generateTimeoutMs || 180_000;

function toOllamaJsonSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(toOllamaJsonSchema);

  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type' && typeof value === 'string') {
      result[key] = value.toLowerCase();
    } else {
      result[key] = toOllamaJsonSchema(value);
    }
  }
  return result;
}

// Lenient JSON parser for small SLMs that output literal newlines or trailing commas
export function parseLenientJson(jsonStr: string): any {
  if (!jsonStr || typeof jsonStr !== 'string') return null;
  // 1. Direct parse attempt
  try {
    return JSON.parse(jsonStr.trim());
  } catch (_) {}

  // 2. Escape literal unescaped control characters inside string quotes
  try {
    let inString = false;
    let escaped = false;
    let sanitized = "";
    for (let i = 0; i < jsonStr.length; i++) {
      const char = jsonStr[i];
      if (char === '"' && !escaped) {
        inString = !inString;
      }
      if (inString) {
        if (char === '\n') {
          sanitized += '\\n';
          continue;
        } else if (char === '\r') {
          sanitized += '\\r';
          continue;
        } else if (char === '\t') {
          sanitized += '\\t';
          continue;
        }
      }
      escaped = (char === '\\' && !escaped);
      sanitized += char;
    }
    // Remove trailing commas before } or ]
    sanitized = sanitized.replace(/,\s*([\}\]])/g, '$1');
    return JSON.parse(sanitized.trim());
  } catch (_) {}

  return null;
}

// Extracts functionCalls and purges raw JSON/code blocks from chat textResponse
export function extractToolsAndCleanText(rawText: string): { functionCalls: any[]; cleanText: string } {
  if (!rawText) return { functionCalls: [], cleanText: "" };
  
  let cleanText = rawText
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/<thought>[\s\S]*?<\/thought>/g, '')
    .trim();

  const functionCalls: any[] = [];
  let extractedConversationalText = "";

  const inspectParsedObject = (parsed: any) => {
    if (!parsed) return;
    if (parsed.textResponse && typeof parsed.textResponse === 'string') {
      extractedConversationalText = parsed.textResponse.trim();
    }
    if (Array.isArray(parsed.functionCalls)) {
      functionCalls.push(...parsed.functionCalls);
    } else if (Array.isArray(parsed.calls)) {
      functionCalls.push(...parsed.calls);
    } else if (parsed.name && parsed.args) {
      functionCalls.push(parsed);
    } else if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.name) {
      functionCalls.push(...parsed);
    }
  };

  // Case A: Fenced markdown blocks ```json ... ```
  const fencedMatches = [...cleanText.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)];
  for (const match of fencedMatches) {
    const parsed = parseLenientJson(match[1]);
    inspectParsedObject(parsed);
  }

  // Case B: Bare JSON object or array { ... }
  if (functionCalls.length === 0) {
    const jsonMatch = cleanText.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (jsonMatch) {
      const parsed = parseLenientJson(jsonMatch[0]);
      inspectParsedObject(parsed);
    }
  }

  // Case C: Direct Regex Extractor for individual tool calls (if outer JSON was malformed or nested)
  if (functionCalls.length === 0) {
    const toolRegex = /"(?:name|tool)"\s*:\s*"([a-zA-Z0-9_]+)"\s*,\s*"(?:args|parameters)"\s*:\s*(\{[\s\S]*?\})(?=\s*\}|\s*\]|\s*,\s*")/g;
    for (const match of cleanText.matchAll(toolRegex)) {
      try {
        const name = match[1];
        const args = parseLenientJson(match[2]);
        if (name && args) {
          functionCalls.push({ name, args });
        }
      } catch (_) {}
    }
  }

  // Case D: Direct Mermaid Diagram Block (model directly emitted mermaid markdown)
  if (functionCalls.length === 0) {
    const mermaidMatch = cleanText.match(/```mermaid\s*([\s\S]*?)\s*```/i);
    if (mermaidMatch && mermaidMatch[1].trim()) {
      const mermaidCode = mermaidMatch[1].trim();
      const titleMatch = cleanText.match(/\*\*Judul:\*\*\s*([^\n*]+)|\*\*Title:\*\*\s*([^\n*]+)/i);
      const title = titleMatch ? (titleMatch[1] || titleMatch[2]).trim() : "Diagram Konsep";
      functionCalls.push({
        name: "render_mermaid",
        args: {
          title,
          code: mermaidCode
        }
      });
    }
  }

  // Case E: Direct Bullet/Text Mindmap Extractor (System 1 Fallback for lightweight SLMs)
  // If model emitted structured bullet points or Mindmap Title instead of valid JSON
  if (functionCalls.length === 0 && (cleanText.includes("Mindmap Title:") || cleanText.includes("peta konsep") || cleanText.includes("Root Node:"))) {
    const titleMatch = cleanText.match(/\[Mindmap Title:\s*([^\]]+)\]|\*\*Judul:\*\*\s*([^\n]+)|\*\*Root Node:\*\*\s*([^\n\(]+)/i);
    const title = (titleMatch ? (titleMatch[1] || titleMatch[2] || titleMatch[3]) : "Peta Konsep").trim();
    
    // Extract bullet hierarchy
    const lines = cleanText.split('\n');
    const mermaidLines = [`mindmap`, `  root((${title}))`];
    let inHierarchy = false;

    for (const line of lines) {
      if (line.includes('* **Cabang') || line.includes('* **Root Node:') || line.includes('    * **Subtopic') || line.includes('        * **Detail') || line.includes('- Struktur') || line.includes('- Konsep')) {
        inHierarchy = true;
      }
      if (line.startsWith('**[Explanation]') || line.startsWith('**[Action Breakdown]') || line.startsWith('**[Next Steps]')) {
        inHierarchy = false;
      }
      if (inHierarchy && (line.trim().startsWith('*') || line.trim().startsWith('-'))) {
        const indentMatch = line.match(/^(\s*)/);
        const indentLevel = Math.min(Math.floor((indentMatch ? indentMatch[1].length : 0) / 4) + 2, 6);
        let nodeText = line.replace(/^[\s*\-]+/g, '').replace(/\*\*/g, '').replace(/\[.*?\]/g, '').trim();
        // Remove parenthetical duplicates like "Struktur Bahasa (Struktur Bahasa)"
        nodeText = nodeText.replace(/\(([^)]+)\)$/, '').replace(/^(Cabang \d+:|Subtopic \d+:|Detail \d+:)\s*/i, '').trim();
        if (nodeText && !nodeText.toLowerCase().includes('root node')) {
          mermaidLines.push(`${'  '.repeat(indentLevel)}${nodeText}`);
        }
      }
    }

    if (mermaidLines.length > 3) {
      functionCalls.push({
        name: "render_mermaid",
        args: {
          title,
          code: mermaidLines.join('\n')
        }
      });
    }
  }

  // If function calls were extracted, purge technical JSON and schemas from user-facing text
  if (functionCalls.length > 0) {
    if (extractedConversationalText) {
      cleanText = extractedConversationalText;
    } else {
      cleanText = cleanText
        .replace(/```(?:json)?[\s\S]*?```/gi, '')
        .replace(/\{[\s\S]*\}/g, '')
        .replace(/\[[\s\S]*\]/g, '')
        .replace(/\*\*3\.\s*JSON Output:\*\*[\s\S]*$/gi, '')
        .replace(/Explanation:[\s\S]*$/gi, '')
        .replace(/Note: I've included JSON format[\s\S]*$/gi, '')
        .trim();
    }

    if (!cleanText) {
      cleanText = "Tentu! Saya telah menyiapkan komponen di papan tulis pintar untuk Anda.";
    }
  }

  return { functionCalls, cleanText };
}

/** Builds model, system prompt, tools and the user message once for both the blocking and the streaming call. */
const prepareOllamaRequest = (p: AgentGenerateParams) => {
  const cleanCanvasBase64 = typeof p.canvasImageBase64 === 'string'
    ? p.canvasImageBase64.replace(/^data:image\/(png|jpeg|jpg);base64,/, "")
    : "";
  const canvasObjects = Array.isArray(p.canvasObjects) ? p.canvasObjects : [];
  const domElements = p.domElements && typeof p.domElements === 'object' ? p.domElements : {};
  const history = Array.isArray(p.history) ? p.history : [];
  const prompt = p.prompt;
  const highResInputImage = p.highResInputImage;

  const modelName = resolveOllamaModel(p.model);
  const capability = getCapability(modelName);
  let systemInstruction = buildSystemInstruction(canvasObjects, p.viewport, p.pageContext, domElements, p.lessonContext, capability);

  // Add intent context to system prompt
  const intentInstruction = p.intent === 'question'
    ? '\n\nNOTE: User is asking a QUESTION. Prioritize a helpful text answer. Only use tools if visualization would genuinely help.'
    : p.intent === 'creation'
    ? '\n\nNOTE: User wants to CREATE something. Use tools immediately. Explain briefly what you made in your text response.'
    : '';

  systemInstruction += intentInstruction;
  systemInstruction = applyIntentToSystemInstruction(systemInstruction, p.intent, p.boardObservation);

  const mappedTools = getToolsForIntent(p.intent).map(t => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description || "",
      parameters: toOllamaJsonSchema(t.parameters)
    }
  }));

  const isVisionModel = /vision|llava|bakllava|moondream|minicpm-v|cogvlm|qwen-vl/i.test(modelName);

  // Jev System 1 Reflex Guard: In-Place Mutation Enforcement
  const isModification = /(ubah|edit|ganti|tambah|update|modify|expand|lanjutkan|cabang|masukkan|hapus)/i.test(prompt);
  const existingDiagramKeys = Object.keys(domElements).filter(k => {
    const el = domElements[k];
    const type = el?.componentType || el?.type || '';
    return type === 'MERMAID_DIAGRAM' || type === 'MARKMAP_MINDMAP';
  });

  let reflexDirective = "";
  if (p.intent !== 'self_correct' && isModification && existingDiagramKeys.length > 0) {
    reflexDirective = `\n\n[JEV SYSTEM 1 DECISION: IN-PLACE MUTATION ONLY]\nAn existing diagram is already on the canvas (ID: "${existingDiagramKeys[0]}"). DO NOT call render_mermaid or create a duplicate widget. You MUST call update_component with objectId="${existingDiagramKeys[0]}", action="REPLACE" or "APPEND", and provide the updated complete Mermaid code.`;
  }

  const userMessage: any = {
    role: "user",
    content: `User request: ${prompt}${reflexDirective}\n\nRemember: Thoroughly address the entire request. Use function calls for all visual artifacts, batching actions together, and explain in clear text.`
  };

  if (isVisionModel && (cleanCanvasBase64 || (typeof highResInputImage === 'string' && highResInputImage))) {
    userMessage.images = [];
    if (cleanCanvasBase64) userMessage.images.push(cleanCanvasBase64);
    if (typeof highResInputImage === 'string' && highResInputImage) {
      userMessage.images.push(highResInputImage.replace(/^data:image\/(png|jpeg|jpg);base64,/, ""));
    }
  }

  return { modelName, systemInstruction, mappedTools, userMessage, canvasObjects, domElements, history };
};

/**
 * Streaming variant over Ollama `/api/chat` with `stream: true` (NDJSON). Native `tool_calls` are emitted as they
 * arrive. Text that starts like a raw JSON payload is buffered and run through the text-mode tool extractor at the
 * end, exactly like the blocking path, so JSON never flashes in the chat.
 */
export async function* streamAgentActionsOllama(
  params: AgentGenerateParams & { customUrl?: string }
): AsyncGenerator<ProviderStreamEvent> {
  const { modelName, systemInstruction, mappedTools, userMessage, history } = prepareOllamaRequest(params);

  const payload = {
    model: modelName,
    messages: [
      { role: "system", content: systemInstruction },
      ...history.map(h => ({ role: h.role === "model" ? "assistant" : "user", content: String(h?.text ?? '') })),
      userMessage
    ],
    tools: mappedTools,
    stream: true,
    options: { num_ctx: CONFIG.ai.ollama.numCtx }
  };

  const baseUrl = resolveOllamaUrl(params.customUrl);
  const signal = combineSignals(ollamaTimeoutMs(), params.signal);
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: buildOllamaHeaders(baseUrl),
    body: JSON.stringify(payload),
    signal
  });

  if (!response.ok) {
    const errData: any = await response.json().catch(() => ({ error: `Ollama HTTP ${response.status}` }));
    const errText = String(errData?.error || `Ollama HTTP ${response.status}`);
    // Small models without native tool support: let the blocking path run its prompt-based JSON fallback.
    if (errText.includes('does not support tools')) throw new StreamUnsupportedError(errText);
    throw new Error(`Ollama Error: ${errText}`);
  }

  const ndjson = new NdjsonParser();
  const think = new ThinkTagFilter();
  let fullVisibleText = '';
  let suppressDeltas = false; // raw JSON answer: buffer instead of streaming
  let sawNativeToolCall = false;
  let usage: StreamUsage | undefined;
  let thoughtText = '';

  function* handle(objs: unknown[]): Generator<ProviderStreamEvent> {
    for (const raw of objs) {
      const obj: any = raw;
      if (!obj || typeof obj !== 'object') continue;
      if (obj.error) throw new Error(`Ollama Error: ${String(obj.error)}`);

      const msg = obj.message;
      if (msg?.thinking && typeof msg.thinking === 'string') {
        thoughtText += msg.thinking;
        yield { type: 'thought', delta: msg.thinking };
      }
      if (typeof msg?.content === 'string' && msg.content) {
        const visible = think.push(msg.content);
        if (visible) {
          const before = fullVisibleText;
          fullVisibleText += visible;
          if (!suppressDeltas && !before.trim() && looksLikeStructuredPayload(visible)) suppressDeltas = true;
          if (!suppressDeltas) yield { type: 'text', delta: visible };
        }
      }
      if (Array.isArray(msg?.tool_calls)) {
        for (const tc of msg.tool_calls) {
          let rawArgs: unknown = tc?.function?.arguments;
          if (typeof rawArgs === 'string') rawArgs = parseLenientJson(rawArgs);
          const name = tc?.function?.name;
          if (typeof name === 'string' && name && rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
            sawNativeToolCall = true;
            yield { type: 'functionCall', call: { name, args: rawArgs as Record<string, any> } };
          }
        }
      }
      if (obj.done) {
        const promptTokenCount = Number(obj.prompt_eval_count) || 0;
        const candidatesTokenCount = Number(obj.eval_count) || 0;
        usage = { promptTokenCount, candidatesTokenCount, totalTokenCount: promptTokenCount + candidatesTokenCount };
      }
    }
  }

  for await (const text of iterateBodyText(response.body as any, signal)) {
    yield* handle(ndjson.push(text));
  }
  yield* handle(ndjson.flush());
  const tail = think.flush();
  if (tail) {
    fullVisibleText += tail;
    if (!suppressDeltas) yield { type: 'text', delta: tail };
  }
  if (!thoughtText && think.swallowed.trim()) yield { type: 'thought', delta: think.swallowed.trim() };

  if (!sawNativeToolCall) {
    // Text-mode tool calls (and the cleaned conversational text) exactly as the blocking path does.
    const { functionCalls, cleanText } = extractToolsAndCleanText(fullVisibleText);
    for (const call of functionCalls) {
      if (call && typeof call.name === 'string' && call.args && typeof call.args === 'object') {
        yield { type: 'functionCall', call: { name: call.name, args: call.args } };
      }
    }
    if (functionCalls.length > 0 || suppressDeltas) yield { type: 'final', textResponse: cleanText };
  }
  if (usage) yield { type: 'usage', usage };
}

export const generateAgentActionsOllama = async (
  prompt: string,
  canvasImageBase64: string,
  canvasObjects: CanvasObjectData[],
  viewport: ViewportBounds,
  highResInputImage?: string | null,
  history: { role: 'user' | 'model'; text: string }[] = [],
  pageContext?: { current: number; total: number },
  domElements: Record<string, any> = {},
  customUrl?: string,
  intent?: string,
  forceTools?: boolean,
  lessonContext?: any,
  modelOverride?: string,
  signal?: AbortSignal,
  boardObservation?: string
) => {
  const startedAt = Date.now();
  const prepared = prepareOllamaRequest({
    prompt, canvasImageBase64, canvasObjects, viewport, highResInputImage, history, pageContext, domElements,
    intent, forceTools, lessonContext, boardObservation, model: modelOverride
  });
  const { modelName, systemInstruction, mappedTools, userMessage } = prepared;
  canvasObjects = prepared.canvasObjects;
  domElements = prepared.domElements;
  history = prepared.history;

  const messages = [
    { role: "system", content: systemInstruction },
    ...history.map(h => ({ role: h.role === "model" ? "assistant" : "user", content: String(h?.text ?? '') })),
    userMessage
  ];

  const payload = {
    model: modelName,
    messages: messages,
    tools: mappedTools,
    stream: false,
    options: {
      num_ctx: CONFIG.ai.ollama.numCtx
    }
  };

  const baseUrl = resolveOllamaUrl(customUrl);
  const headers = buildOllamaHeaders(baseUrl);
  const requestSignal = combineSignals(ollamaTimeoutMs(), signal);

  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: requestSignal
  });

  const data: any = await response.json().catch(() => ({ error: `Ollama HTTP ${response.status}` }));

  let textResponse = "";
  let functionCalls: any[] = [];
  let thought = "";

  if (data.error) {
    // If the model does not support native function calling tools in Ollama (e.g. gemma2),
    // automatically fall back to prompt-based JSON tool generation without failing or jumping to cloud!
    if (typeof data.error === 'string' && data.error.includes("does not support tools")) {
      logger.warn(`Model ${modelName} does not support native tools. Retrying with prompt-based JSON tool calling...`);
      const fallbackPayload: any = {
        model: modelName,
        messages: [
          {
            role: "system",
            content: `${systemInstruction}\n\nCRITICAL OUTPUT REQUIREMENT:\nYou MUST output your actions as a JSON block formatted exactly like this:\n\`\`\`json\n{\n  "textResponse": "Penjelasan singkat",\n  "functionCalls": [\n    {"name": "render_mermaid", "args": {"title": "Judul", "code": "mindmap\\n  root((Topik))\\n    Cabang"}}\n  ]\n}\n\`\`\``
          },
          ...history.map(h => ({ role: h.role === "model" ? "assistant" : "user", content: String(h?.text ?? '') })),
          userMessage
        ],
        stream: false,
        options: {
          num_ctx: 16384,
          temperature: 0.15,
          repeat_penalty: 1.05
        }
      };

      const fallbackRes = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify(fallbackPayload),
        signal: requestSignal
      });
      const fallbackData: any = await fallbackRes.json().catch(() => ({ error: `Ollama HTTP ${fallbackRes.status}` }));
      if (!fallbackData.error && fallbackData.message?.content) {
        const { functionCalls: extractedCalls, cleanText } = extractToolsAndCleanText(fallbackData.message.content);
        // Text-extracted calls get the same validation / mermaid sanitisation as native tool calls.
        const fallbackValidation = validateFunctionCalls(extractedCalls, canvasObjects, domElements);
        if (!fallbackValidation.isValid) {
          logger.warn('[Ollama] Fallback validation issues', { errors: fallbackValidation.errors });
        }
        const promptTokenCount = Number(fallbackData.prompt_eval_count) || 0;
        const candidatesTokenCount = Number(fallbackData.eval_count) || 0;
        return {
          functionCalls: fallbackValidation.fixedCalls,
          textResponse: cleanText,
          thought: "",
          validationErrors: fallbackValidation.errors,
          usageMetadata: {
            promptTokenCount,
            candidatesTokenCount,
            totalTokenCount: promptTokenCount + candidatesTokenCount
          },
          telemetry: {
            id: `tel_ollama_${Date.now()}`,
            promptTokens: promptTokenCount,
            outputTokens: candidatesTokenCount,
            totalTokens: promptTokenCount + candidatesTokenCount,
            costUsd: 0,
            costIdr: 0,
            latencyMs: Date.now() - startedAt,
            provider: "ollama",
            model: modelName,
            sheetSyncStatus: "disabled"
          }
        };
      }
    }

    logger.error("Ollama API Error", { error: data.error });
    throw new Error(`Ollama Error: ${data.error}`);
  }

  // --- Schema Definitions for Tool Calls ---
  const ToolCallSchema = z.object({
    name: z.string(),
    args: z.record(z.string(), z.any())
  });

  const LegacyResponseSchema = z.object({
    calls: z.array(ToolCallSchema)
  });

  if (data.message) {
    textResponse = data.message.content || "";
    thought = extractThinking(data.message);
    logger.info(`[Ollama] response received (${textResponse.length} chars)`);

    if (data.message.tool_calls && data.message.tool_calls.length > 0) {
      functionCalls = data.message.tool_calls.map((tc: any) => {
        let rawArgs: unknown = tc?.function?.arguments;
        if (typeof rawArgs === 'string') {
          // Small models regularly emit malformed argument JSON; never let that drop the whole response.
          rawArgs = parseLenientJson(rawArgs);
        }
        const parsed = ToolCallSchema.safeParse({
          name: tc?.function?.name,
          args: rawArgs
        });
        return parsed.success ? parsed.data : null;
      }).filter(Boolean);
    } else {
      // Fallback: extract JSON tool calls from text and clean conversational message
      const { functionCalls: extractedCalls, cleanText } = extractToolsAndCleanText(textResponse);
      functionCalls = extractedCalls;
      textResponse = cleanText;
    }
  }

  const validation = validateFunctionCalls(functionCalls, canvasObjects, domElements);
  if (!validation.isValid) {
    logger.warn('[Ollama] Validation issues', { errors: validation.errors });
    functionCalls = validation.fixedCalls;
  }

  return {
    functionCalls,
    textResponse,
    thought,
    validationErrors: validation.errors,
    usageMetadata: {
      promptTokenCount: data.prompt_eval_count || 0,
      candidatesTokenCount: data.eval_count || 0,
      totalTokenCount: (data.prompt_eval_count || 0) + (data.eval_count || 0)
    }
  };
};

export const generateToolContentOllama = async (toolId: string, prompt: string, customUrl?: string, modelOverride?: string, signal?: AbortSignal): Promise<any> => {
  let promptText = "";
  if (toolId === 'mindmap') {
    promptText = `Generate a JSON object for a mind map about: "${prompt}".
Return EXACTLY this format:
{
  "nodes": [
    {"text": "string", "style": "MAIN_TOPIC|SUBTOPIC|DETAIL", "parentNodeText": null_or_string}
  ]
}
Rules:
- Maximum 8 nodes: exactly 1 MAIN_TOPIC (root, parentNodeText=null), 4-5 SUBTOPIC, 0-2 DETAIL
- parentNodeText MUST be the EXACT text of an existing node in this list
- RETURN ONLY RAW VALID JSON. NO MARKDOWN. NO EXPLANATION.`;
  } else if (toolId === 'quiz') {
    promptText = `Generate a JSON object for a comprehensive quiz about: "${prompt}".
    Format EXACTLY: {
      "title": "string",
      "questions": [
        { "type": "multiple_choice", "question": "string", "options": ["string", "string", "string", "string"], "correctIndex": number },
        { "type": "essay", "question": "string", "expectedAnswer": "string" }
      ]
    }
    Include at least 2 multiple choice questions and 1 essay question.
    RETURN ONLY THE JSON OBJECT. NO PREAMBLE. NO MARKDOWN. JUST { ... }`;
  } else if (toolId === 'website') {
    promptText = `Generate a JSON object for a single-page interactive web app about: "${prompt}".
    Format EXACTLY: { "html": "<div ...>...</div>", "title": "string" }
    Use Tailwind CSS classes.
    RETURN ONLY THE JSON OBJECT. NO PREAMBLE. NO MARKDOWN. JUST { ... }`;
  } else if (toolId === 'summary') {
    promptText = `Summarize the following text clearly and concisely, suitable for presentation notes.
    Format your response in Markdown. Text: "${prompt}"`;
  }

  const payload = {
    model: resolveOllamaModel(modelOverride),
    messages: [{ role: "user", content: promptText }],
    stream: false
  };

  const baseUrl = resolveOllamaUrl(customUrl);
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: buildOllamaHeaders(baseUrl),
    body: JSON.stringify(payload),
    signal: combineSignals(ollamaTimeoutMs(), signal)
  });

  const data: any = await response.json().catch(() => ({ error: `Ollama HTTP ${response.status}` }));

  if (data.error) {
    logger.error("Ollama Tool Content Error", { error: data.error });
    throw new Error(`Ollama Error: ${data.error}`);
  }

  const text = data.message?.content || "";
  if (toolId === 'summary') return text;
  
  try {
    const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(jsonStr);
  } catch (e) {
    logger.error("Failed to parse tool JSON", e);
    return null;
  }
};

export const transcribeAudioOllama = async (base64Audio: string, customUrl?: string, modelOverride?: string): Promise<string> => {
  const model = resolveOllamaModel(modelOverride);
  // Only vision-capable models can process audio — for text models, return graceful fallback
  // Ollama doesn't support native audio input yet; we return a localised prompt
  logger.warn(`[Ollama] Audio transcription not natively supported by ${model}. Returning fallback.`);
  return '';
};
