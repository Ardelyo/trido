import { applyCors, callVertex, checkApiToken, checkUsageBudget, clientAbortSignal, readBody, resolveApiModel, sendHandlerError, sendInvalidRequest } from '../_lib/common.js';
import { parseAudioDataUrl, parseBody, transcribeSchema } from '../../server/requestSchemas.js';

export default async function handler(req: any, res: any) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkApiToken(req, res)) return;
  if (!checkUsageBudget(req, res, 'transcribe')) return;

  try {
    const parsed = parseBody(transcribeSchema, readBody(req));
    if (parsed.ok === false) {
      if (parsed.fields.includes('base64Audio')) {
        return res.status(400).json({ error: 'Data audio base64 diperlukan.', code: 'invalid_request', retryable: false, fields: parsed.fields });
      }
      return sendInvalidRequest(res, parsed.fields);
    }
    const { base64Audio, selectedVertexModel } = parsed.data;
    const modelName = resolveApiModel(selectedVertexModel);
    const signal = clientAbortSignal(res);
    const { mimeType: audioMimeType, data: cleanAudioRaw } = parseAudioDataUrl(base64Audio);
    const cleanAudio = cleanAudioRaw.trim();

    const data = await callVertex(modelName, {
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: audioMimeType, data: cleanAudio } },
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
    }, signal);

    let text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
    text = text.replace(/^["']|["']$/g, '').trim();
    return res.status(200).json({ text });
  } catch (err: any) {
    return sendHandlerError(res, 'api/ai/transcribe', err);
  }
}
