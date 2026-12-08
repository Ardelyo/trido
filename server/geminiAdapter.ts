import { GoogleGenAI, FunctionCallingConfigMode } from "@google/genai";
import { CanvasObjectData } from "../types";
import { buildSystemInstruction, validateFunctionCalls, extractThinking, ViewportBounds, getCapability, getToolsForIntent, applyIntentToSystemInstruction } from "./aiTools";
import type { AgentGenerateParams, ProviderStreamEvent, StreamUsage } from "./aiStreamTypes";
import { CONFIG } from "../constants";
import { createLogger } from "../utils/logger";
import { sanitizeModelId } from "./modelAllowlist";
import { combineSignals } from "./abortUtil";

const getAiClient = (customKey?: string) => new GoogleGenAI({ apiKey: customKey || process.env.GEMINI_API_KEY || process.env.API_KEY || "dummy" });
const logger = createLogger('gemini-adapter');

const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';
/** Client-supplied model ids are allowlisted before they reach the SDK; env/CONFIG are trusted defaults. */
const resolveGeminiModel = (modelOverride?: string): string => {
  const base = sanitizeModelId(process.env.GEMINI_MODEL || CONFIG.ai.gemini.model, GEMINI_DEFAULT_MODEL);
  return sanitizeModelId(modelOverride, base);
};
const geminiTimeoutMs = (): number => (CONFIG.ai.gemini as any).generateTimeoutMs ?? 120_000;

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

/** Builds model, contents and system instruction once for both the blocking and the streaming call. */
const prepareGeminiRequest = (p: AgentGenerateParams) => {
  const canvasPayload = extractImagePayload(p.canvasImageBase64);
  const inputImagePayload = extractImagePayload(p.highResInputImage);

  const selectedModel = resolveGeminiModel(p.model);
  const capability = getCapability(selectedModel);
  const canvasObjects = Array.isArray(p.canvasObjects) ? p.canvasObjects : [];
  const domElements = p.domElements && typeof p.domElements === 'object' ? p.domElements : {};
  let systemInstruction = buildSystemInstruction(canvasObjects, p.viewport, p.pageContext, domElements, p.lessonContext, capability);

  // Add intent context to system prompt
  const intentInstruction = p.intent === 'question'
    ? '\n\nNOTE: User is asking a QUESTION. Prioritize a helpful text answer. Only use tools if visualization would genuinely help.'
    : p.intent === 'creation'
    ? '\n\nNOTE: User wants to CREATE something. Use tools immediately. Explain briefly what you made in your text response.'
    : '';

  systemInstruction += intentInstruction;
  systemInstruction = applyIntentToSystemInstruction(systemInstruction, p.intent, p.boardObservation);

  const contents = [
    ...(Array.isArray(p.history) ? p.history : []).map(h => ({
      role: h.role,
      parts: [{ text: String(h?.text ?? '') }]
    })),
    {
      role: "user" as const,
      parts: [
        ...(canvasPayload?.data ? [{ inlineData: { mimeType: canvasPayload.mimeType, data: canvasPayload.data } }] : []),
        ...(inputImagePayload?.data ? [{ inlineData: { mimeType: inputImagePayload.mimeType, data: inputImagePayload.data } }] : []),
        { text: `User request: ${p.prompt}\n\nRemember: Thoroughly address the entire request. Use function calls for all visual artifacts, batching actions together, and explain in clear text.` }
      ]
    }
  ];

  return { selectedModel, contents, systemInstruction, canvasObjects, domElements };
};

/**
 * Streaming variant: yields text deltas and each function call as soon as Gemini sends it.
 * Calls are raw; the route validates them one by one.
 */
export async function* streamAgentActionsGemini(
  params: AgentGenerateParams & { customKey?: string }
): AsyncGenerator<ProviderStreamEvent> {
  const { selectedModel, contents, systemInstruction } = prepareGeminiRequest(params);
  const ai = getAiClient(params.customKey);
  const abortSignal = combineSignals(geminiTimeoutMs(), params.signal);

  const stream = await ai.models.generateContentStream({
    model: selectedModel,
    contents,
    config: {
      abortSignal,
      tools: [{ functionDeclarations: getToolsForIntent(params.intent) }],
      toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.AUTO } },
      systemInstruction,
      temperature: CONFIG.ai.gemini.generation.temperature,
      maxOutputTokens: CONFIG.ai.gemini.generation.maxOutputTokens,
      thinkingConfig: {
        thinkingBudget: (params.prompt.length > 300) ? 1024 : (CONFIG.ai.gemini.generation.thinkingBudget ?? 0)
      }
    }
  });

  let usage: StreamUsage | undefined;
  for await (const chunk of stream as AsyncIterable<any>) {
    if (abortSignal.aborted) break;
    const parts: any[] = chunk?.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      if (part?.functionCall?.name) {
        yield { type: 'functionCall', call: { name: part.functionCall.name, args: part.functionCall.args || {} } };
      } else if (typeof part?.text === 'string' && part.text) {
        yield part.thought ? { type: 'thought', delta: part.text } : { type: 'text', delta: part.text };
      }
    }
    if (chunk?.usageMetadata) usage = chunk.usageMetadata;
  }
  if (usage) yield { type: 'usage', usage };
}

export const generateAgentActionsGemini = async (
  prompt: string,
  canvasImageBase64: string,
  canvasObjects: CanvasObjectData[],
  viewport: ViewportBounds,
  highResInputImage?: string | null,
  history: { role: 'user' | 'model'; text: string }[] = [],
  pageContext?: { current: number; total: number },
  domElements: Record<string, any> = {},
  customKey?: string,
  intent?: string,
  forceTools?: boolean,
  lessonContext?: any,
  modelOverride?: string,
  signal?: AbortSignal,
  boardObservation?: string
) => {
  const prepared = prepareGeminiRequest({
    prompt, canvasImageBase64, canvasObjects, viewport, highResInputImage, history, pageContext, domElements,
    intent, forceTools, lessonContext, boardObservation, model: modelOverride
  });
  const { selectedModel, contents, systemInstruction } = prepared;
  canvasObjects = prepared.canvasObjects;
  domElements = prepared.domElements;

  const ai = getAiClient(customKey);

  // Hard timeout + caller abort (client disconnect) are both wired into the SDK request.
  const abortSignal = combineSignals(geminiTimeoutMs(), signal);

  const response = await ai.models.generateContent({
    model: selectedModel,
    contents: contents,
    config: {
      abortSignal,
      tools: [{ functionDeclarations: getToolsForIntent(intent) }],
      toolConfig: {
        functionCallingConfig: {
          mode: FunctionCallingConfigMode.AUTO
        }
      },
      systemInstruction: systemInstruction,
      temperature: CONFIG.ai.gemini.generation.temperature,
      maxOutputTokens: CONFIG.ai.gemini.generation.maxOutputTokens,
      thinkingConfig: {
        thinkingBudget: (prompt.length > 300) ? 1024 : (CONFIG.ai.gemini.generation.thinkingBudget ?? 0)
      }
    }
  });

  // Extract text AND function calls from raw parts — avoids SDK .text getter warning
  const _candidate = (response as any).candidates?.[0];
  const _parts: any[] = _candidate?.content?.parts || [];
  const textResponse = _parts
    .filter((p: any) => p.text && !p.thought)
    .map((p: any) => p.text)
    .join('') || '';
  // Extract function calls from parts directly (bypasses SDK getter that triggers the warning)
  let functionCalls: any[] = _parts
    .filter((p: any) => p.functionCall)
    .map((p: any) => ({ name: p.functionCall.name, args: p.functionCall.args || {} }));
  const thought = extractThinking(response);

  const validation = validateFunctionCalls(functionCalls, canvasObjects, domElements);
  if (!validation.isValid) {
    logger.warn('Function call validation issues', { errors: validation.errors });
    functionCalls = validation.fixedCalls;
  }

  return { 
    functionCalls, 
    textResponse, 
    thought,
    validationErrors: validation.errors,
    usageMetadata: (response as any).usageMetadata
  };
};

export const generateToolContentGemini = async (toolId: string, prompt: string, customKey?: string, modelOverride?: string, signal?: AbortSignal): Promise<any> => {
  const model = resolveGeminiModel(modelOverride);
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
    RETURN ONLY RAW VALID JSON without markdown formatting.`;
  } else if (toolId === 'website') {
    promptText = `Generate a JSON object for a single-page interactive web app about: "${prompt}".
    Format: { "html": "<div ...>...</div>", "title": "string" }
    Use Tailwind CSS classes. Make it beautiful and functional. Include inline script if needed.
    RETURN ONLY RAW VALID JSON without markdown formatting.`;
  } else if (toolId === 'summary') {
    promptText = `Summarize the following text clearly and concisely, suitable for presentation notes.
    Format your response in Markdown. Text: "${prompt}"`;
  }

  const ai = getAiClient(customKey);
  const response = await ai.models.generateContent({
    model,
    contents: [{ role: 'user', parts: [{ text: promptText }] }],
    config: {
      abortSignal: combineSignals(geminiTimeoutMs(), signal),
      temperature: CONFIG.ai.gemini.generation.temperature,
      thinkingConfig: {
        thinkingBudget: 0
      }
    }
  });

  const text = response.text || "";
  if (toolId === 'summary') return text;
  
  try {
    const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(jsonStr);
  } catch (e) {
    logger.error("Failed to parse tool JSON", e);
    return null;
  }
};

export const transcribeAudioGemini = async (
  base64Audio: string,
  customKey?: string,
  modelOverride?: string,
  audioMimeType = 'audio/webm',
  signal?: AbortSignal
): Promise<string> => {
  const model = resolveGeminiModel(modelOverride);
  const mimeType = /^audio\/[a-zA-Z0-9.+-]+$/.test(audioMimeType) ? audioMimeType : 'audio/webm';
  const ai = getAiClient(customKey);
  const response = await ai.models.generateContent({
    model: model,
    contents: [
      {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Audio.replace(/^data:audio\/[a-zA-Z0-9.+-]+(?:;[a-zA-Z0-9=._+-]+)*;base64,/, ""),
            },
          },
          {
            text: "Transcribe this audio exactly as spoken. Detect the language automatically and return the transcript in that same language. Return only the transcribed text — no commentary, no explanation, no punctuation corrections. If there is no human speech, return an empty string.",
          },
        ],
      },
    ],
    config: {
      abortSignal: combineSignals(geminiTimeoutMs(), signal),
      temperature: CONFIG.ai.gemini.transcription.temperature,
      thinkingConfig: {
        thinkingBudget: 0
      }
    },
  });

  return response.text?.trim() || "";
};
