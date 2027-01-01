/**
 * Pictures a board or a reply may load by itself. Any other address would tell its server that the
 * card was opened, together with whatever a hidden instruction put into the address.
 */
const TRUSTED_HOSTS = new Set(['upload.wikimedia.org', 'commons.wikimedia.org', 'images.unsplash.com']);

export const safeImageSource = (src: unknown): string | null => {
  if (typeof src !== 'string') return null;
  if (/^data:image\//i.test(src) || /^blob:/i.test(src)) return src;
  if (src.startsWith('/') && !src.startsWith('//')) return src;
  try {
    const url = new URL(src);
    return url.protocol === 'https:' && TRUSTED_HOSTS.has(url.hostname) ? src : null;
  } catch {
    return null;
  }
};
