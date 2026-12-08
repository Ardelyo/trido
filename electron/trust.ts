import path from 'path';
import { fileURLToPath } from 'url';

/**
 * Pure trust check for URLs/origins that may reach the privileged preload bridge.
 *
 * - http: only for localhost / 127.0.0.1 on exactly our port, with no credentials
 *   (`http://localhost:3030@evil.com/` parses with hostname evil.com and is rejected).
 * - file: only for files inside the app's own bundled directory.
 */
export function isTrustedUrl(rawUrl: string, port: number, appDir: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }

  if (url.protocol === 'http:') {
    return (
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1') &&
      url.port === String(port) &&
      url.username === '' &&
      url.password === ''
    );
  }

  if (url.protocol === 'file:') {
    if (url.hostname !== '') return false; // UNC / remote file hosts
    let filePath: string;
    try {
      filePath = fileURLToPath(url);
    } catch {
      return false;
    }
    const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
    const rel = path.relative(norm(appDir), norm(filePath));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  return false;
}
