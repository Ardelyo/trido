import { buildSystemInstruction, validateFunctionCalls, extractThinking, ViewportBounds, getCapability, getToolsForIntent, applyIntentToSystemInstruction } from './aiTools';
import { SseParser } from '../utils/sseParser';
import { iterateBodyText } from './aiStreamTypes';
import type { AgentGenerateParams, ProviderStreamEvent, StreamUsage } from './aiStreamTypes';
import { CONFIG } from '../constants';
import { combineSignals } from './abortUtil';
import { AiRequestError } from './aiErrors';
import {
  VERTEX_FALLBACK_MODEL,
  buildVertexUrl,
  getInlineCredentials,
  resolveVertexLocation,
  resolveVertexModel,
  resolveVertexProject
} from './vertexConfig';

let authClient: any = null;

export const getAuthClient = async () => {
  if (!authClient) {
    const { GoogleAuth } = await import('google-auth-library');
    const credentials = getInlineCredentials();

    authClient = new GoogleAuth({
      ...(credentials ? { credentials } : {}),
      scopes: ['https://www.googleapis.com/auth/cloud-platform']
    });
  }
  return authClient;
};

const getVertexTarget = () => {
  const projectId = resolveVertexProject();
  if (!projectId) {
    throw new AiRequestError('Vertex AI project is not configured', {
      status: 503,
      aiCode: 'no_internet',
      publicMessage: 'Vertex AI belum dikonfigurasi di server ini.',
      retryable: false
    });
  }
  return { projectId, location: resolveVertexLocation() };
};

export async function callVertexRestApi(
  projectId: string,
  location: string,
  modelName: string,
  payload: any,
  signal?: AbortSignal
) {
  // Validates project/location/model and URL-encodes each segment.
  const url = buildVertexUrl(projectId, location, modelName);

  const auth = await getAuthClient();
  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();
  const token = tokenResponse.token;

  const timeoutMs = (CONFIG.ai.vertex as any).generateTimeoutMs ?? 120_000;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload),
    signal: combineSignals(timeoutMs, signal)
  });

  const data: any = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorMsg = String(data?.error?.message || response.statusText || `HTTP ${response.status}`).slice(0, 500);
    const error: any = new Error(errorMsg);
    error.status = response.status;
    error.code = data?.error?.code;
    throw error;
  }

  return data;
}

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

/** Builds the REST payload once for both the blocking and the streaming Vertex call. */
const prepareVertexRequest = (p: AgentGenerateParams) => {
  const canvasPayload = extractImagePayload(p.canvasImageBase64);
  const inputImagePayload = extractImagePayload(p.highResInputImage);

  const { projectId, location } = getVertexTarget();
  const selectedModel = resolveVertexModel(p.model);

  const capability = getCapability(selectedModel);
  let systemInstruction = buildSystemInstruction(p.canvasObjects || [], p.viewport, p.pageContext, p.domElements || {}, p.lessonContext, capability);

  const intentInstruction = p.intent === 'question'
    ? '\n\nNOTE: User is asking a QUESTION. Prioritize a helpful text answer. Only use tools if visualization would genuinely help.'
    : p.intent === 'creation'
    ? '\n\nNOTE: User wants to CREATE something. Use tools immediately. Explain briefly what you made in your text response.'
    : '';

  systemInstruction += intentInstruction;
  systemInstruction = applyIntentToSystemInstruction(systemInstruction, p.intent, p.boardObservation);

  const contents = [
    ...(Array.isArray(p.history) ? p.history : []).map(h => ({
      role: h.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(h?.text ?? '') }]
    })),
    {
      role: "user",
      parts: [
        ...(canvasPayload?.data ? [{ inlineData: { mimeType: canvasPayload.mimeType, data: canvasPayload.data } }] : []),
        ...(inputImagePayload?.data ? [{ inlineData: { mimeType: inputImagePayload.mimeType, data: inputImagePayload.data } }] : []),
        { text: `User request: ${p.prompt}\n\nRemember: Thoroughly address the entire request. Use function calls for all visual artifacts, batching actions together, and explain in clear text.` }
      ]
    }
  ];

  const payload = {
    contents,
    systemInstruction: {
      role: 'system',
      parts: [{ text: systemInstruction }]
    },
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 8192,
      thinkingConfig: {
        thinkingBudget: (p.prompt.length > 300) ? 1024 : 0
      }
    },
    tools: [{ functionDeclarations: getToolsForIntent(p.intent) as any }],
    toolConfig: {
      functionCallingConfig: {
        mode: 'AUTO'
      }
    }
  };

  return { projectId, location, selectedModel, payload };
};

export const generateAgentActionsVertex = async (
  prompt: string,
  canvasImageBase64: string,
  canvasObjects: any[],
  viewport: ViewportBounds,
  highResInputImage?: string | null,
  history: { role: 'user' | 'model'; text: string }[] = [],
  pageContext?: { current: number; total: number },
  domElements: Record<string, any> = {},
  intent?: string,
  forceTools?: boolean,
  lessonContext?: any,
  modelOverride?: string,
  signal?: AbortSignal,
  boardObservation?: string
) => {
  const { projectId, location, selectedModel, payload } = prepareVertexRequest({
    prompt, canvasImageBase64, canvasObjects, viewport, highResInputImage, history, pageContext, domElements,
    intent, forceTools, lessonContext, boardObservation, model: modelOverride
  });

  const data = await callVertexRestApi(projectId, location, selectedModel, payload, signal);

  const candidate = data.candidates?.[0];
  const parts = candidate?.content?.parts || [];

  let functionCalls: any[] = [];
  let textResponse = "";

  for (const part of parts) {
    if (part.functionCall) {
      functionCalls.push({
        name: part.functionCall.name,
        args: part.functionCall.args
      });
    }
    if (part.text) {
      textResponse += part.text;
    }
  }

  const thought = extractThinking({ text: textResponse, candidates: data.candidates });

  const validation = validateFunctionCalls(functionCalls, canvasObjects || [], domElements || {});
  if (!validation.isValid) {
    functionCalls = validation.fixedCalls;
  }

  return {
    functionCalls,
    textResponse,
    thought,
    validationErrors: validation.errors,
    usageMetadata: data.usageMetadata
  };
};

/**
 * Streaming variant over Vertex REST `:streamGenerateContent?alt=sse`. Uses the same URL builder, model
 * allowlist and timeout as the blocking call; stops reading (and cancels the HTTP body) on abort.
 */
export async function* streamAgentActionsVertex(params: AgentGenerateParams): AsyncGenerator<ProviderStreamEvent> {
  const { projectId, location, selectedModel, payload } = prepareVertexRequest(params);
  // Validates project/location/model and URL-encodes each segment.
  const url = `${buildVertexUrl(projectId, location, selectedModel, 'streamGenerateContent')}?alt=sse`;

  const auth = await getAuthClient();
  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();
  const token = tokenResponse.token;

  const timeoutMs = (CONFIG.ai.vertex as any).generateTimeoutMs ?? 120_000;
  const signal = combineSignals(timeoutMs, params.signal);
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'text/event-stream'
    },
    body: JSON.stringify(payload),
    signal
  });

  if (!response.ok) {
    const data: any = await response.json().catch(() => ({}));
    // Vertex answers errors as a JSON object (or a one-element array when streaming).
    const errBody = Array.isArray(data) ? data[0] : data;
    const error: any = new Error(String(errBody?.error?.message || response.statusText || `HTTP ${response.status}`).slice(0, 500));
    error.status = response.status;
    error.code = errBody?.error?.code;
    throw error;
  }

  const parser = new SseParser();
  let usage: StreamUsage | undefined;

  function* handle(events: ReturnType<SseParser['push']>): Generator<ProviderStreamEvent> {
    for (const ev of events) {
      let chunk: any;
      try { chunk = JSON.parse(ev.data); } catch { continue; }
      if (chunk?.error) {
        const error: any = new Error(String(chunk.error.message || 'Vertex stream error').slice(0, 500));
        error.status = chunk.error.code;
        throw error;
      }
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
  }

  for await (const text of iterateBodyText(response.body as any, signal)) {
    yield* handle(parser.push(text));
  }
  yield* handle(parser.flush());
  if (usage) yield { type: 'usage', usage };
}

export const generateToolContentVertex = async (toolId: string, prompt: string, modelOverride?: string, signal?: AbortSignal): Promise<any> => {
  const { projectId, location } = getVertexTarget();
  const modelName = resolveVertexModel(modelOverride);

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
- RETURN ONLY RAW VALID JSON, no markdown, no explanation.`;
  } else if (toolId === 'quiz') {
    promptText = `Generate a JSON object for a comprehensive quiz about: "${prompt}".
    Format EXACTLY: {
      "title": "string",
      "questions": [
        { "type": "multiple_choice", "question": "string", "options": ["string", "string", "string", "string"], "correctIndex": number, "explanation": "string" },
        { "type": "essay", "question": "string", "expectedAnswer": "string" }
      ]
    }
    Include at least 2 multiple choice questions with 4 options and 1 essay question.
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

  const payload = {
    contents: [{ role: 'user', parts: [{ text: promptText }] }],
    generationConfig: {
      temperature: 0.2,
      thinkingConfig: {
        thinkingBudget: 0
      }
    }
  };

  let data;
  try {
    data = await callVertexRestApi(projectId, location, modelName, payload, signal);
  } catch (error: any) {
    if (error.status === 404 && modelName !== VERTEX_FALLBACK_MODEL) {
      data = await callVertexRestApi(projectId, location, VERTEX_FALLBACK_MODEL, payload, signal);
    } else {
      throw error;
    }
  }

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
  if (toolId === 'summary') return text;

  try {
    const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
};

export const transcribeAudioVertex = async (audioBase64: string, mimeType = 'audio/webm', modelOverride?: string, signal?: AbortSignal): Promise<string> => {
  const { projectId, location } = getVertexTarget();
  const modelName = resolveVertexModel(modelOverride);
  const safeMime = /^audio\/[a-zA-Z0-9.+-]+$/.test(mimeType) ? mimeType : 'audio/webm';
  const cleanAudio = audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+-]+(?:;[a-zA-Z0-9=._+-]+)*;base64,/, "");

  const payload = {
    contents: [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: safeMime, data: cleanAudio } },
        { text: "Transkripsikan rekaman suara audio ini secara akurat ke dalam teks bahasa Indonesia. Tangkap istilah pembelajaran, instruksi papan tulis, rumus, atau pertanyaan secara jelas dan tepat. Kembalikan HANYA teks transkripsi murni tanpa tanda petik pembuka/penutup atau catatan tambahan." }
      ]
    }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 2048,
      thinkingConfig: {
        thinkingBudget: 0
      }
    }
  };

  try {
    const data = await callVertexRestApi(projectId, location, modelName, payload, signal);
    let text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
    return text.replace(/^["']|["']$/g, '').trim();
  } catch (error: any) {
    if (error.status === 404 && modelName !== VERTEX_FALLBACK_MODEL) {
      const fallbackData = await callVertexRestApi(projectId, location, VERTEX_FALLBACK_MODEL, payload, signal);
      let text = fallbackData.candidates?.[0]?.content?.parts?.[0]?.text || "";
      return text.replace(/^["']|["']$/g, '').trim();
    }
    throw error;
  }
};
