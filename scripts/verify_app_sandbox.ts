/**
 * Proves in a real browser that an interactive app cannot reach the network, and that it still
 * works. Local only: the "internet" here is a canary server on 127.0.0.1 that counts requests.
 *
 *   npx tsx scripts/verify_app_sandbox.ts
 *
 * Every escape is also run once WITHOUT the sandbox document, to show the canary would see it.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import puppeteer from 'puppeteer';
import { buildAppDocument, type AppSource } from '../services/appDocument';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const listen = (server: ReturnType<typeof createServer>) =>
  new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as AddressInfo).port)));

let hits: string[] = [];
const canary = createServer((req, res) => { hits.push(req.url || ''); res.end('x'); });
canary.on('upgrade', (req, socket) => { hits.push(req.url || ''); socket.destroy(); });
const host = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><body></body>'); });

const canaryPort = await listen(canary);
const hostPort = await listen(host);
const U = `http://127.0.0.1:${canaryPort}/hit`;

const ESCAPES: Record<string, AppSource> = {
  'image beacon': { js: `new Image().src='${U}'` },
  'remote img tag': { html: `<img src="${U}">` },
  'css url()': { html: '<div class="a">a</div>', css: `.a{width:9px;height:9px;background:url('${U}')}` },
  'fetch.call': { js: `fetch.call(window,'${U}')` },
  'XMLHttpRequest': { js: `var x=new XMLHttpRequest();x.open('GET','${U}');x.send()` },
  'WebSocket': { js: `new WebSocket('${U.replace('http', 'ws')}')` },
  'sendBeacon': { js: `navigator.sendBeacon('${U}','x')` },
  'location.href': { js: `location.href='${U}'` },
  'meta refresh': { html: `<meta http-equiv="refresh" content="0;url=${U}">` },
  'link click': { html: `<a id="a" href="${U}">a</a>`, js: `document.getElementById('a').click()` },
  'form submit': { html: `<form id="f" action="${U}"><input name="n" value="Ani"></form>`, js: `document.getElementById('f').submit()` },
  'stylesheet link': { html: `<link rel="stylesheet" href="${U}">` },
  'script src': { html: `<script src="${U}"></script>` },
  'nested iframe': { html: `<iframe src="${U}"></iframe>` },
};

const browser = await puppeteer.launch({ headless: true });
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${hostPort}/`);

/** Show one document the way the board does, and return the messages it posted. */
async function show(doc: string): Promise<Array<{ type: string; message: string }>> {
  await page.evaluate((doc) => {
    document.body.innerHTML = '';
    (window as any).got = [];
    window.onmessage = (e) => (window as any).got.push(e.data);
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts allow-forms');
    frame.srcdoc = doc;
    document.body.appendChild(frame);
  }, doc);
  await wait(900);
  return page.evaluate(() => (window as any).got);
}

let failed = 0;
const report = (ok: boolean, line: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`);
};

for (const [name, app] of Object.entries(ESCAPES)) {
  hits = [];
  await show(`<!doctype html><body>${app.html || ''}<style>${app.css || ''}</style><script>${app.js || ''}</script>`);
  const open = hits.length;
  hits = [];
  await show(buildAppDocument(app));
  report(open > 0 && hits.length === 0, `${name}: unprotected ${open} request(s), protected ${hits.length}`);
}

const evalOk = await show(buildAppDocument({ js: `parent.parent.postMessage({type:'r',message:String(eval('6*7'))},'*')` }));
report(evalOk.some((m) => m.message === '42'), 'eval still works');

const handler = await show(buildAppDocument({
  html: `<button id="b" onclick="mulai()">Mulai</button>`,
  js: `const mulai=()=>parent.parent.postMessage({type:'r',message:'jalan'},'*');setTimeout(()=>document.getElementById('b').click(),50)`,
}));
report(handler.some((m) => m.message === 'jalan'), 'onclick sees a const function');

const syntax = await show(buildAppDocument({ js: 'function draw( { oops' }));
report(syntax.some((m) => m.type === 'trido-app-error'), `a syntax error is reported (${syntax[0]?.message ?? 'nothing'})`);

const thrown = await show(buildAppDocument({ js: 'tidakAda()' }));
report(thrown.some((m) => /tidakAda/.test(m.message)), 'a runtime error is reported');

await browser.close();
canary.close();
host.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
