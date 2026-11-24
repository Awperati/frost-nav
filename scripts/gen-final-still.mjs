// Draws the final icon the way a launcher does: background + foreground layers on a 108 dp canvas, cropped to the mask.
// Run: node scripts/gen-final-still.mjs && bash scripts/render-icon.sh   -> docs/icon-concepts/final-icon.png
import { readFileSync, writeFileSync } from 'node:fs';
const MONO = 'data:image/png;base64,' + readFileSync('assets/adaptive-monochrome.png').toString('base64'); // a data URI: browsers refuse file:// masks
const S = 512, CANVAS = S * (108 / 72); // the visible 72 dp is 512 px, the whole canvas 768 px
const off = -(CANVAS - S) / 2;
const squircle = (() => { const pts = []; for (let i = 0; i < 180; i++) { const t = (i / 180) * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t); pts.push(`${(256 + 256 * Math.sign(c) * Math.abs(c) ** (2 / 5)).toFixed(1)}px ${(256 + 256 * Math.sign(s) * Math.abs(s) ** (2 / 5)).toFixed(1)}px`); } return pts.join(','); })();
const layer = (img, extra = '') => `<img src="../../assets/${img}.png" style="position:absolute;left:${off}px;top:${off}px;width:${CANVAS}px;height:${CANVAS}px;${extra}">`;
const tile = (mode, kind) => {
  const mask = kind === 'squircle' ? `polygon(${squircle})` : 'circle(50%)';
  const inner = kind === 'mono'
    ? `<div style="position:absolute;inset:0;background:${mode === 'light' ? '#c9e1f4' : '#2b4a63'}"></div><div style="position:absolute;left:${off}px;top:${off}px;width:${CANVAS}px;height:${CANVAS}px;background:${mode === 'light' ? '#0b3a5a' : '#d6ecff'};-webkit-mask:url(${MONO}) center/100% 100%;mask:url(${MONO}) center/100% 100%"></div>`
    : layer('adaptive-background') + layer('adaptive-foreground');
  const label = kind === 'mono' ? 'themed (Android 13, no rim)' : kind;
  return `<div class="tile ${mode}"><div class="shadow"><div class="icon" style="clip-path:${kind === 'squircle' ? mask : 'circle(50%)'}">${inner}</div></div><span>${label}</span></div>`;
};
const cells = ['light', 'dark'].map((m) => ['round', 'squircle', 'mono'].map((k) => tile(m, k)).join('')).join('');
writeFileSync('docs/icon-concepts/final-icon.html', `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#06101a;font-family:Segoe UI,Arial,sans-serif;color:#e8f6ff}
h1{font-size:30px;margin:0;padding:20px 28px 6px}
.grid{display:grid;grid-template-columns:repeat(3,640px);grid-template-rows:repeat(2,640px)}
.tile{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px}
.tile.light{background:linear-gradient(160deg,#e6f0f8,#aac8e0);color:#0b2a40}
.tile.dark{background:linear-gradient(160deg,#0b141d,#1f3547);color:#e8f6ff}
.tile span{font-size:20px;letter-spacing:.04em}
.shadow{filter:drop-shadow(0 10px 12px rgba(0,0,0,.45))}
.icon{position:relative;width:${S}px;height:${S}px;overflow:hidden}
</style><h1>Frost Nav icon, final (concept B with rim)</h1><div class="grid">${cells}</div>`);
console.log('ok');
