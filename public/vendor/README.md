# Vendored third-party scripts

Served from our own origin so the board works offline and a CDN compromise can't inject script.

| File | Version | Source | SHA-256 |
|---|---|---|---|
| `fabric.min.js` | 5.3.x (cdnjs build "5.3.1") | https://cdnjs.cloudflare.com/ajax/libs/fabric.js/5.3.1/fabric.min.js (MIT) | `bb0442d69a4d4673320f689bc6e16c05a0e3f16ccfbf551f394d90a7e7cfc772` |
| `mermaid.min.js` | see file header | mermaid (MIT) | — |

To update: download the new build, replace the file, update the hash above, and run the app once to confirm undo/redo and widget placeholders still work.
