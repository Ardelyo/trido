import DOMPurify from 'dompurify';

/**
 * Shared HTML sanitizer for AI-generated / imported / room-synced widget markup and
 * mind-map node content. Backed by DOMPurify (HTML + SVG profiles, no scripting vectors).
 *
 * The package must be listed in package.json "dependencies" (it is a transitive dep of mermaid).
 */

const FALLBACK_HTML = '<div>Konten widget</div>';

const FORBID_TAGS = [
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'meta', 'base', 'link', 'form', 'noscript', 'template', 'portal',
];
const FORBID_ATTR = ['srcdoc', 'formaction', 'action', 'ping', 'background'];
// Only web links, mail links, in-page anchors and inline raster/svg images may be referenced.
const ALLOWED_URI_REGEXP = /^(?:https?:|mailto:|#|data:image\/)/i;

const SAFE_CSS_URL = /^\s*(?:data:image\/|#)/i;

/** Strip CSS constructs that fetch remote resources or run legacy script hooks. */
export function sanitizeCss(css: string): string {
  return css
    .replace(/@import\b[^;{}]*;?/gi, '')
    .replace(/expression\s*\(/gi, '(')
    .replace(/-moz-binding\s*:[^;}]*/gi, '')
    .replace(/behavior\s*:[^;}]*/gi, '')
    .replace(/url\(\s*(['"]?)([^)]*?)\1\s*\)/gi, (m, _q, target: string) =>
      SAFE_CSS_URL.test(target) ? m : 'none');
}

let purifier: ReturnType<typeof DOMPurify> | null = null;

function getPurifier() {
  if (purifier) return purifier;
  if (typeof window === 'undefined') return null;
  const instance = DOMPurify(window as unknown as Window & typeof globalThis);
  if (!instance.isSupported) return null;

  instance.addHook('afterSanitizeAttributes', (node: Element) => {
    if (node.tagName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
  instance.addHook('uponSanitizeAttribute', (_node: Element, data: { attrName: string; attrValue: string }) => {
    if (data.attrName === 'style') data.attrValue = sanitizeCss(data.attrValue);
  });
  instance.addHook('afterSanitizeElements', (node: Element) => {
    if (node.nodeName === 'STYLE' && node.textContent) node.textContent = sanitizeCss(node.textContent);
  });
  purifier = instance;
  return instance;
}

/** Sanitize an HTML fragment. Returns '' for empty / non-string input or when no DOM is available. */
export function sanitizeHtmlFragment(rawHtml?: unknown): string {
  if (!rawHtml || typeof rawHtml !== 'string') return '';
  const p = getPurifier();
  if (!p) return ''; // no DOM => fail closed
  return p.sanitize(rawHtml, {
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS,
    FORBID_ATTR,
    ADD_ATTR: ['target'],
    ALLOWED_URI_REGEXP,
    FORCE_BODY: true,
    ALLOW_DATA_ATTR: false,
  }) as unknown as string;
}

/** Widget variant: falls back to a placeholder when there is nothing to show. */
export function sanitizeWidgetHtml(rawHtml?: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return FALLBACK_HTML;
  return sanitizeHtmlFragment(rawHtml);
}
