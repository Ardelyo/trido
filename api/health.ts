import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors } from './_lib/common.js';
import { resolveVertexModel } from '../server/vertexConfig.js';

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, 'GET, OPTIONS')) return;

  res.status(200).json({
    status: 'ok',
    environment: 'vercel-serverless',
    model: resolveVertexModel(),
    timestamp: new Date().toISOString()
  });
}
