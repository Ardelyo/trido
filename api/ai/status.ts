import { applyCors, hostedVertexOn, readBody, sendInvalidRequest } from '../_lib/common.js';
import { sanitizeModelId } from '../../server/modelAllowlist.js';
import { statusSchema, parseBody } from '../../server/requestSchemas.js';
import { isVertexConfigured, resolveVertexLocation, resolveVertexModel, resolveVertexProject } from '../../server/vertexConfig.js';

export default async function handler(req: any, res: any) {
  if (applyCors(req, res, 'GET, POST, OPTIONS')) return;

  try {
    const parsed = parseBody(statusSchema, req.method === 'POST' ? readBody(req) : {});
    if (parsed.ok === false) return sendInvalidRequest(res, parsed.fields);
    const body = parsed.data;

    // Vertex counts as configured only with an explicit project, credentials, or AI_MODE=vertex (B23).
    const hasVertex = hostedVertexOn() && isVertexConfigured() && resolveVertexProject() !== null;
    const vertexLocation = resolveVertexLocation();

    const envVertexModel = resolveVertexModel();
    const legacy = 'gemini-3.7-flash';
    const vertexModel = sanitizeModelId(body.selectedVertexModel, envVertexModel === legacy ? 'gemini-3.8-flash' : envVertexModel);
    const envGeminiModel = sanitizeModelId(process.env.GEMINI_MODEL, 'gemini-3.8-flash');
    const geminiModel = sanitizeModelId(body.selectedGeminiModel, envGeminiModel === legacy ? 'gemini-3.8-flash' : envGeminiModel);

    const hasGemini = Boolean(process.env.GEMINI_API_KEY || body.geminiApiKey);

    const mode = hasVertex ? 'vertex' : hasGemini ? 'gemini' : 'unavailable';
    const model = mode === 'vertex' ? vertexModel : geminiModel;

    return res.status(200).json({
      mode,
      model,
      online: mode !== 'unavailable',
      reason: mode === 'unavailable' ? 'missing_project' : 'ok',
      vertexStatus: {
        online: hasVertex,
        reason: hasVertex ? 'configured' : 'missing_project'
      },
      geminiStatus: {
        online: hasGemini,
        reason: hasGemini ? 'ok' : 'missing_key'
      },
      ollamaStatus: {
        online: false,
        hasModel: false,
        models: []
      },
      envGeminiModel: geminiModel,
      gcpLocation: vertexLocation
    });
  } catch (error: any) {
    console.error('[api/ai/status] failed', { name: error?.name });
    return res.status(500).json({
      mode: 'unavailable',
      online: false,
      error: 'Gagal memeriksa status layanan AI.'
    });
  }
}
