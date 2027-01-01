/**
 * A Google Cloud access token for the hosted site, without any stored key.
 *
 * On Vercel each request carries a short-lived OIDC token that says which project and environment
 * is running. Google's Workload Identity Federation trusts it and lends the "trido-web" service
 * account for an hour. Elsewhere (a developer's machine, self-hosting) the usual Application
 * Default Credentials are used.
 *
 * Relative imports use ".js" suffixes so the module also resolves in a native-ESM bundle.
 */
import { getInlineCredentials } from './vertexConfig.js';

const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';

const federation = () => {
  const provider = process.env.GCP_WORKLOAD_PROVIDER?.trim();
  const serviceAccount = process.env.GCP_SERVICE_ACCOUNT?.trim();
  return provider && serviceAccount ? { provider, serviceAccount } : null;
};

/** Whether this server has a way to sign in to Google Cloud. */
export const cloudAuthAvailable = (): boolean => !!federation() || !process.env.VERCEL || !!getInlineCredentials();

let cached: { token: string; expires: number; key: string } | null = null;
export const resetCloudToken = (): void => { cached = null; };

const readJson = async (res: Response, step: string): Promise<any> => {
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(`Google sign-in failed at ${step} (${res.status})`);
    err.status = res.status === 401 || res.status === 403 ? res.status : 502;
    err.signIn = true;
    throw err;
  }
  return data;
};

export async function getCloudToken(
  oidcToken: string | undefined,
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<string> {
  const config = federation();
  if (!config) {
    const { GoogleAuth } = await import('google-auth-library');
    const credentials = getInlineCredentials();
    const auth = new GoogleAuth({ ...(credentials ? { credentials } : {}), scopes: [SCOPE] });
    const token = (await (await auth.getClient()).getAccessToken()).token;
    if (!token) throw Object.assign(new Error('No Google credentials'), { status: 401, signIn: true });
    return token;
  }

  const key = `${config.provider}|${config.serviceAccount}`;
  if (cached && cached.key === key && cached.expires - 60_000 > now) return cached.token;
  const subject = oidcToken || process.env.VERCEL_OIDC_TOKEN;
  if (!subject) throw Object.assign(new Error('No OIDC token on this request'), { status: 401, signIn: true });

  const sts = await readJson(await fetchImpl('https://sts.googleapis.com/v1/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
      audience: config.provider,
      scope: SCOPE,
      requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
      subjectToken: subject,
    }),
  }), 'token exchange');

  const lent = await readJson(await fetchImpl(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(config.serviceAccount)}:generateAccessToken`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${sts.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: [SCOPE] }),
    },
  ), 'service account');

  cached = { token: lent.accessToken, expires: Date.parse(lent.expireTime) || now + 3_000_000, key };
  return cached.token;
}
