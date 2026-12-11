import { tools, buildSystemInstruction, validateFunctionCalls, extractThinking, ViewportBounds, getCapability } from './aiTools';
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
  signal?: AbortSignal
) => {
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

  const canvasPayload = extractImagePayload(canvasImageBase64);
  const inputImagePayload = extractImagePayload(highResInputImage);

  const { projectId, location } = getVertexTarget();
  const selectedModel = resolveVertexModel(modelOverride);

  const capability = getCapability(selectedModel);
  let systemInstruction = buildSystemInstruction(canvasObjects || [], viewport, pageContext, domElements || {}, lessonContext, capability);

  const intentInstruction = intent === 'question'
    ? '\n\nNOTE: User is asking a QUESTION. Prioritize a helpful text answer. Only use tools if visualization would genuinely help.'
    : intent === 'creation'
    ? '\n\nNOTE: User wants to CREATE something. Use tools immediately. Explain briefly what you made in your text response.'
    : '';

  systemInstruction += intentInstruction;

  const contents = [
    ...(Array.isArray(history) ? history : []).map(h => ({
      role: h.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(h?.text ?? '') }]
    })),
    {
      role: "user",
      parts: [
        ...(canvasPayload?.data ? [{ inlineData: { mimeType: canvasPayload.mimeType, data: canvasPayload.data } }] : []),
        ...(inputImagePayload?.data ? [{ inlineData: { mimeType: inputImagePayload.mimeType, data: inputImagePayload.data } }] : []),
        { text: `User request: ${prompt}\n\nRemember: Thoroughly address the entire request. Use function calls for all visual artifacts, batching actions together, and explain in clear text.` }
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
        thinkingBudget: (prompt.length > 300) ? 1024 : 0
      }
    },
    tools: [{ functionDeclarations: tools as any }],
    toolConfig: {
      functionCallingConfig: {
        mode: 'AUTO'
      }
    }
  };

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
        { "type": "multiple_choice", "question": "string", "options": ["string", "string", "string", "string"], "correctIndex": number, "explanation": "string", "hint": "string" },
        { "type": "essay", "question": "string", "expectedAnswer": "string" }
      ]
    }
    Include at least 2 multiple choice questions with 4 options and 1 essay question.
    RETURN ONLY RAW VALID JSON without markdown formatting.`;
  } else if (toolId === 'website') {
    promptText = `Generate a JSON object for a single-page interactive web app about: "${prompt}".
    Format: { "html": "<div ...>...</div>", "title": "string" }
    Plain HTML, CSS and JavaScript only: no libraries, CDN, images from the web, links or network calls. Make it clear and usable by touch. Include inline style and script.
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
