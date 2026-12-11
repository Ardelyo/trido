/**
 * Lets the live evaluation (tests/eval) run against Vertex AI with the same request shaping as the
 * production gateway, using this computer's Google sign-in (`gcloud auth application-default login`).
 *
 *   PROXY_TOKEN=<any random text> GOOGLE_CLOUD_PROJECT=<project> npx tsx scripts/vertex-eval-proxy.ts
 *   EVAL_BASE_URL=http://127.0.0.1:8790/v1 EVAL_API_KEY=<the same text> \
 *   EVAL_MODEL=gemini-4-hydrogen@low npm run eval:live
 *
 * The model name may carry the thinking effort after "@". Listens on this computer only and refuses
 * anything without the token. The rules in ./evalGuard.ts always apply: never the live site's project,
 * one call at a time, nothing after a refusal, at most PROXY_MAX_CALLS (default 100). It closes itself
 * after PROXY_IDLE_MINUTES without a request, so a forgotten one does not stay open.
 */
import { createServer } from 'node:http';
import { GoogleAuth } from 'google-auth-library';
import { CONFIG } from '../constants';
import { buildOpenAiUrl, buildUpstreamPayload, gatewayConfig } from '../server/agentGateway';
import { createGuard } from './evalGuard';

const token = process.env.PROXY_TOKEN || '';
const project = process.env.GOOGLE_CLOUD_PROJECT || '';
const port = Number(process.env.PROXY_PORT || 8790);
if (!token || !project) throw new Error('Set PROXY_TOKEN and GOOGLE_CLOUD_PROJECT.');

const guard = createGuard({
  project,
  liveProject: CONFIG.ai.vertex.projectId,
  maxCalls: Number(process.env.PROXY_MAX_CALLS || 100),
  minGapMs: Number(process.env.PROXY_MIN_GAP_MS || 1000),
});
const url = buildOpenAiUrl(project, process.env.VERTEX_LOCATION || 'global');
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
const idleMs = Number(process.env.PROXY_IDLE_MINUTES || 10) * 60_000;
let idle = setTimeout(() => process.exit(0), idleMs);

createServer(async (req, res) => {
  clearTimeout(idle);
  idle = setTimeout(() => process.exit(0), idleMs);
  const refuse = (status: number, message: string) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message } }));
  };
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) return refuse(404, 'not found');
  if (req.headers.authorization !== `Bearer ${token}`) return refuse(401, 'wrong token');
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const [model, effort] = String(body.model || '').split('@');
    const cfg = gatewayConfig();
    const built = buildUpstreamPayload(body, { ...cfg, reasoningEffort: effort === 'medium' ? 'medium' : 'low' });
    if (built.ok === false) return refuse(400, built.reason);
    const refused = await guard.run(async () => {
      const access = (await (await auth.getClient()).getAccessToken()).token;
      const upstream = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...built.payload, model: `google/${model}` }),
        signal: AbortSignal.timeout(110_000),
      });
      res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'application/json' });
      if (upstream.body) for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
      res.end();
      if (!upstream.ok) console.error(`${model}@${effort || 'low'}: HTTP ${upstream.status}`);
      return upstream.status;
    });
    // 403 on purpose: the evaluation treats it as "stop", never as a failed answer.
    if (refused) refuse(403, refused);
  } catch (err: any) {
    console.error('proxy error', err?.name, String(err?.message || '').slice(0, 120));
    if (!res.headersSent) refuse(502, 'proxy error'); else res.end();
  }
}).listen(port, '127.0.0.1', () => console.log(`eval proxy on http://127.0.0.1:${port}/v1 for ${project}`));
