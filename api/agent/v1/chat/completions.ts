import { clientIp, handleAgentChat, sendGatewayResult } from '../../../../server/agentGateway.js';
import { readBody } from '../../../_lib/common.js';

/**
 * Trido's default AI for the agent network: an OpenAI-compatible chat endpoint
 * (POST /api/agent/v1/chat/completions). Limits and rules live in server/agentGateway.ts.
 */
export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(204).end();
  }
  if (req.method !== 'POST') return res.status(405).json({ error: { message: 'Method not allowed', code: 'method_not_allowed' } });
  const controller = new AbortController();
  res.on?.('close', () => { if (!res.writableEnded) controller.abort(); });
  const result = await handleAgentChat({
    ip: clientIp(req),
    origin: req.headers?.origin,
    host: req.headers?.host,
    cookie: req.headers?.cookie,
    oidcToken: req.headers?.['x-vercel-oidc-token'],
    body: readBody(req),
    signal: controller.signal,
  });
  await sendGatewayResult(res, result);
}
