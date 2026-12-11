/**
 * The page an interactive app (a simulation the AI wrote) runs in.
 *
 * The code is not trusted, so the browser holds it in, not a list of forbidden words:
 *
 * - a Content-Security-Policy that blocks every load and send it governs: fetch, images, styles,
 *   sockets, forms;
 * - two frames, one inside the other. A page's policy also decides where the frames inside it may
 *   go, so the app cannot even navigate itself to another address (`location.href = …`);
 * - neither frame has `allow-same-origin`, so the code cannot read Trido's data.
 *
 * WebRTC is the exception: no page policy covers it. So the first script in the app takes
 * RTCPeerConnection away and removes any frame the app makes (a new frame would have its own copy).
 * That stops what has been tried against it; it is a lock the page puts on itself, not a guarantee
 * from the browser.
 *
 * The same page is used on the board and for the downloaded file, so both work offline.
 */

export const APP_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'", // calculators often use eval; the network stays shut
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/** `type` of the message the app posts to Trido when its code throws or does not parse. */
export const APP_ERROR_MESSAGE = 'trido-app-error';
/** Posted shortly after the app has loaded: it did not lock up the page on the way in. */
export const APP_READY_MESSAGE = 'trido-app-ready';

export interface AppSource {
  title?: string;
  html?: string;
  css?: string;
  js?: string;
}

/**
 * Readable defaults, plus the layout classes older apps used when Tailwind was loaded from the
 * internet. Everything an app needs beyond this it writes in its own css.
 */
const BASE_CSS = `
*{box-sizing:border-box}
body{margin:0;padding:16px;font-family:system-ui,sans-serif;color:#0a1a3a;background:#fff;line-height:1.5}
button,input,select{font:inherit;min-height:44px}
button{cursor:pointer;padding:0 18px;border-radius:999px;border:1px solid #c9d0dc;background:#fff;color:inherit;font-weight:600}
input[type=range]{width:100%;accent-color:#1550aa}
canvas,svg,img{max-width:100%}
.flex{display:flex}.grid{display:grid}.hidden{display:none}.flex-col{flex-direction:column}.flex-wrap{flex-wrap:wrap}
.items-center{align-items:center}.justify-center{justify-content:center}.justify-between{justify-content:space-between}
.grid-cols-2{grid-template-columns:repeat(2,1fr)}.grid-cols-3{grid-template-columns:repeat(3,1fr)}
.gap-2{gap:8px}.gap-4{gap:16px}.p-2{padding:8px}.p-4{padding:16px}.p-6{padding:24px}
.mt-2{margin-top:8px}.mt-4{margin-top:16px}.mb-2{margin-bottom:8px}.mb-4{margin-bottom:16px}.mx-auto{margin-inline:auto}
.w-full{width:100%}.text-center{text-align:center}.text-sm{font-size:14px}.text-lg{font-size:18px}.text-xl{font-size:20px}.text-2xl{font-size:24px}
.font-bold{font-weight:700}.rounded{border-radius:6px}.rounded-lg{border-radius:10px}.rounded-xl{border-radius:14px}
`;

/** Runs first, so it also hears a script further down that does not even parse. */
const REPORT_ERRORS = `
(function(){
var send=function(m){parent.parent.postMessage({type:'${APP_ERROR_MESSAGE}',message:String(m).slice(0,300)},'*')};
addEventListener('error',function(e){send(e.message||'Error')});
addEventListener('unhandledrejection',function(e){send((e.reason&&e.reason.message)||e.reason)});
var later=setTimeout;
addEventListener('load',function(){later(function(){parent.parent.postMessage({type:'${APP_READY_MESSAGE}'},'*')},500)});
})();
`;

/** Runs before the app. See the note on WebRTC at the top. */
const NO_PEER_CONNECTIONS = `
(function(){
['RTCPeerConnection','webkitRTCPeerConnection'].forEach(function(n){try{Object.defineProperty(window,n,{value:undefined,writable:false,configurable:false})}catch(e){}});
var strip=function(root){root.querySelectorAll('iframe,frame,object,embed').forEach(function(e){e.remove()})};
var watch=function(root){new MutationObserver(function(){strip(root)}).observe(root,{childList:true,subtree:true})};
watch(document);
// A shadow root is outside that watch, and so is a frame put in one.
var attach=Element.prototype.attachShadow;
Element.prototype.attachShadow=function(o){var r=attach.call(this,o);watch(r);return r};
[window.Element,window.ShadowRoot,window.Document].forEach(function(C){if(!C)return;delete C.prototype.setHTMLUnsafe;delete C.parseHTMLUnsafe});
['write','writeln'].forEach(function(n){var f=Document.prototype[n];Document.prototype[n]=function(){return f.call(this,Array.prototype.join.call(arguments,'').replace(/shadowrootmode/gi,'data-no-shadow'))}});
})();
`;

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

const head = (title: string) =>
  `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${APP_CSP}">`
  + `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeText(title)}</title>`;

/**
 * Build the whole page for an app.
 *
 * :param app: The app's title, body html, css and js.
 * :return: An HTML document, to use as an iframe's srcDoc or to download.
 */
export function buildAppDocument(app: AppSource): string {
  const title = app.title || 'Aplikasi Interaktif';
  const css = String(app.css || '').replace(/<\/style/gi, '<\\/style');
  const js = String(app.js || '').replace(/<\/script/gi, '<\\/script');
  // Declared shadow roots are made by the parser, out of reach of the watch above.
  const html = String(app.html || '').replace(/shadowrootmode/gi, 'data-no-shadow');
  const inner =
    `<!DOCTYPE html><html lang="id"><head>${head(title)}<script>${REPORT_ERRORS}${NO_PEER_CONNECTIONS}</script>`
    + `<style>${BASE_CSS}</style><style>${css}</style></head><body>${html}`
    + `<script>${js}</script></body></html>`;
  return (
    `<!DOCTYPE html><html lang="id"><head>${head(title)}`
    + '<style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style></head>'
    + `<body><iframe title="${escapeAttribute(title)}" sandbox="allow-scripts allow-forms" srcdoc="${escapeAttribute(inner)}"></iframe></body></html>`
  );
}
