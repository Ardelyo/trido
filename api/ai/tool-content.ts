import { applyCors, callVertex, checkApiToken, checkUsageBudget, clientAbortSignal, readBody, resolveApiModel, sendHandlerError, sendInvalidRequest } from '../_lib/common.js';
import { parseBody, toolContentSchema } from '../../server/requestSchemas.js';

export default async function handler(req: any, res: any) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkApiToken(req, res)) return;
  if (!checkUsageBudget(req, res, 'generate')) return;

  try {
    const parsed = parseBody(toolContentSchema, readBody(req));
    if (parsed.ok === false) return sendInvalidRequest(res, parsed.fields);
    const { toolId, prompt, selectedVertexModel } = parsed.data;
    const modelName = resolveApiModel(selectedVertexModel);
    const signal = clientAbortSignal(res);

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
Include at least 2 multiple choice questions and 1 essay question.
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

    const data = await callVertex(modelName, {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: {
        temperature: 0.2,
        thinkingConfig: {
          thinkingBudget: 0
        }
      }
    }, signal);

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
    if (toolId === 'summary') return res.status(200).json({ result: text });

    const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();
    let parsedResult;
    try {
      parsedResult = JSON.parse(jsonStr);
    } catch {
      parsedResult = null;
    }

    return res.status(200).json({ result: parsedResult });
  } catch (err: any) {
    return sendHandlerError(res, 'api/ai/tool-content', err);
  }
}
