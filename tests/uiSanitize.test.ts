// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { sanitizeWidgetHtml, sanitizeHtmlFragment, sanitizeCss } from '../utils/sanitizeHtml';

function parse(html: string) {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d;
}
function hasDanger(html: string): boolean {
  const d = parse(html);
  if (d.querySelector('script, iframe, object, embed, form')) return true;
  for (const el of Array.from(d.querySelectorAll('*'))) {
    for (const a of Array.from(el.attributes)) {
      if (/^on/i.test(a.name)) return true;
      if (/^\s*javascript:/i.test(a.value)) return true;
    }
  }
  return false;
}

describe('sanitizeWidgetHtml', () => {
  const attacks: Record<string, string> = {
    'img onerror (slash)': '<img src=x/onerror=alert(1)>',
    'img onerror (space)': '<img src=x onerror=alert(1)>',
    'js href unquoted': '<a href=javascript:alert(1)>x</a>',
    'js href entity': '<a href="jav&#x61;script:alert(1)">x</a>',
    'svg onload': '<svg onload=alert(1)></svg>',
    script: '<script>alert(1)</script>',
    iframe: '<iframe src="https://evil.example"></iframe>',
    'iframe srcdoc': '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    'form action': '<form action="javascript:alert(1)"><button formaction="javascript:alert(1)">x</button></form>',
  };
  for (const [name, html] of Object.entries(attacks)) {
    it(`neutralises ${name}`, () => {
      const out = sanitizeWidgetHtml(html);
      expect(hasDanger(out)).toBe(false);
      expect(out.toLowerCase()).not.toContain('javascript:');
    });
  }

  it('keeps benign markup', () => {
    expect(sanitizeWidgetHtml('<b>hi</b>')).toBe('<b>hi</b>');
    expect(sanitizeWidgetHtml('<div style="color:red">x</div>')).toContain('style="color:red"');
    const a = parse(sanitizeWidgetHtml('<a href="https://x.y">link</a>')).querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://x.y');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.getAttribute('target')).toBe('_blank');
  });

  it('keeps leading <style> blocks and data images but strips remote css', () => {
    const out = sanitizeWidgetHtml('<style>@import url(https://evil/x.css); .a{color:red;background:url(https://evil/p.png)}</style><div class="a">x</div>');
    expect(out).toContain('<style>');
    expect(out).not.toContain('evil');
    expect(out).toContain('color:red');
    expect(sanitizeWidgetHtml('<img src="data:image/png;base64,AAAA">')).toContain('data:image/png');
  });

  it('returns a placeholder for empty input', () => {
    expect(sanitizeWidgetHtml('')).toContain('Konten widget');
    expect(sanitizeWidgetHtml(undefined)).toContain('Konten widget');
    expect(sanitizeHtmlFragment(undefined)).toBe('');
  });

  it('sanitizeCss drops non-data urls and @import', () => {
    expect(sanitizeCss('@import "x.css"; a{b:url(http://x)}')).not.toMatch(/import|http/);
  });
});
