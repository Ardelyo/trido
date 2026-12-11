import { describe, expect, it } from 'vitest';
import { APP_CSP, APP_ERROR_MESSAGE, buildAppDocument } from '../services/appDocument';

/** The inner document, as the browser would read it from the srcdoc attribute. */
const inner = (doc: string) => new DOMParser().parseFromString(doc, 'text/html').querySelector('iframe')!.getAttribute('srcdoc')!;

describe('buildAppDocument', () => {
  it('puts the same network ban on the outer and the inner document', () => {
    const doc = buildAppDocument({ html: '<p>x</p>' });
    expect(APP_CSP).toContain("default-src 'none'");
    expect(APP_CSP).toContain("form-action 'none'");
    expect(doc.split('<iframe')[0]).toContain(APP_CSP);
    expect(inner(doc)).toContain(APP_CSP);
  });

  it('loads nothing from the internet', () => {
    const doc = buildAppDocument({ title: 'A', html: '<button>Mulai</button>', css: 'button{color:red}', js: 'var a=1' });
    expect(doc).not.toMatch(/https?:\/\/|cdn\./);
  });

  it('never gives either frame the page origin', () => {
    const doc = buildAppDocument({ html: '<p>x</p>' });
    expect(doc).toContain('sandbox="allow-scripts allow-forms"');
    expect(doc).not.toContain('allow-same-origin');
  });

  it('keeps html, css and js whole, even with closing tags inside strings', () => {
    const app = inner(buildAppDocument({ html: '<div id="a">"kutip" & tanda</div>', css: 'a::after{content:"</style>"}', js: 'var s = "</script>";' }));
    expect(app).toContain('<div id="a">"kutip" & tanda</div>');
    expect(app).toContain('<\\/style>');
    expect(app).toContain('var s = "<\\/script>";');
  });

  it('listens for errors before any of the app code runs, without wrapping it in try', () => {
    const app = inner(buildAppDocument({ html: '<p id="mine">x</p>', js: 'const mulai = () => 1;' }));
    expect(app.indexOf(APP_ERROR_MESSAGE)).toBeGreaterThan(-1);
    expect(app.indexOf(APP_ERROR_MESSAGE)).toBeLessThan(app.indexOf('id="mine"'));
    expect(app).not.toContain('try {');
  });

  it('escapes the title', () => {
    expect(buildAppDocument({ title: '<img src=x>' })).toContain('<title>&lt;img src=x&gt;</title>');
  });
});
