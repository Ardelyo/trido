// @vitest-environment node
import { describe, it, expect } from 'vitest';
import path from 'path';
import { pathToFileURL } from 'url';
import { isTrustedUrl } from '../electron/trust';

const PORT = 3030;
const APP_DIR = path.resolve('/opt/trido/dist-electron');

describe('electron isTrustedUrl', () => {
  it('accepts our own localhost origin', () => {
    expect(isTrustedUrl('http://localhost:3030/x', PORT, APP_DIR)).toBe(true);
    expect(isTrustedUrl('http://localhost:3030/?app=true', PORT, APP_DIR)).toBe(true);
    expect(isTrustedUrl('http://127.0.0.1:3030/', PORT, APP_DIR)).toBe(true);
  });

  it('rejects userinfo spoofing', () => {
    expect(isTrustedUrl('http://localhost:3030@evil.com/', PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl('http://user:pw@localhost:3030/', PORT, APP_DIR)).toBe(false);
  });

  it('rejects port / host prefix tricks', () => {
    expect(isTrustedUrl('http://localhost:30301', PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl('http://localhost:3030.evil.com', PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl('http://localhost.evil.com:3030/', PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl('https://localhost:3030/', PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl('http://localhost/', PORT, APP_DIR)).toBe(false);
  });

  it('rejects garbage', () => {
    expect(isTrustedUrl('', PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl('not a url', PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl('javascript:alert(1)', PORT, APP_DIR)).toBe(false);
  });

  it('only trusts file: URLs inside the bundled directory', () => {
    expect(isTrustedUrl('file:///etc/passwd', PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl(pathToFileURL(path.join(APP_DIR, 'splash.html')).href, PORT, APP_DIR)).toBe(true);
    expect(isTrustedUrl(pathToFileURL(path.join(APP_DIR, '..', 'secret.html')).href, PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl(pathToFileURL(path.join(APP_DIR + '-evil', 'x.html')).href, PORT, APP_DIR)).toBe(false);
    expect(isTrustedUrl('file://evil-host/share/x.html', PORT, APP_DIR)).toBe(false);
  });
});
