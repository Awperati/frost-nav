// Makes the three icon concept sheets from the real Frost brand snowflake. Run: node gen-concepts.mjs  (then screenshot the html files)
import { readFileSync, writeFileSync } from 'node:fs';
const SRC = 'C:/Users/User/Frost Technology/Brand/logo-v4/final/frost-icon-8arm-flat.svg';
const raw = readFileSync(SRC, 'utf8');
const defs = raw.match(/<defs>[\s\S]*?<\/defs>/)[0].replace('id="g"', 'id="fg"');
const paths = [...raw.matchAll(/<path d="([^"]+)" fill="([^"]+)"([^>]*)\/>/g)].map((m) => ({ d: m[1], fill: m[2] === 'url(#g)' ? 'url(#fg)' : m[2], rest: m[3] }));
const NAVY = '#0a1a28', PANEL = '#173a57', ICE = '#f2fbff', DEEP = '#6cc2f2';

const flake = (fillOverride) => paths.map((p) => `<path d="${p.d}" fill="${fillOverride ?? p.fill}"${fillOverride ? '' : p.rest}/>`).join('');
// the flake, scaled s about the canvas centre
const flakeAt = (s, fill, dx = 0, dy = 0) => `<g transform="translate(${256 + dx} ${256 + dy}) scale(${s}) translate(-256 -256)">${flake(fill)}</g>`;
const ARROW = 'M256,48 L420,452 L256,364 L92,452 Z'; // navigation arrow, tip up
const arrowAt = (s, dy = 0) => `translate(256 ${256 + dy}) scale(${s}) translate(-256 -256)`;

const concepts = {
  A: { title: 'A  Snowflake alone', color: (id) => `<rect width="512" height="512" fill="${NAVY}"/>${flakeAt(0.62)}`,
       mono: (id) => `<g fill="currentColor">${paths.map((p) => `<path d="${p.d}" transform="translate(256 256) scale(0.62) translate(-256 -256)"/>`).join('')}</g>` },
  B: { title: 'B  Snowflake with navigation arrow', 
       color: (id) => `<rect width="512" height="512" fill="${NAVY}"/>${flakeAt(0.66, null, 0, -6)}<g transform="${arrowAt(0.36, 40)}"><path d="${ARROW}" fill="${NAVY}" stroke="${NAVY}" stroke-width="64" stroke-linejoin="round"/><path d="${ARROW}" fill="${ICE}" stroke="${DEEP}" stroke-width="14" stroke-linejoin="round"/></g>`,
       mono: (id) => `<mask id="m${id}"><rect width="512" height="512" fill="#fff"/><g transform="${arrowAt(0.36, 40)}"><path d="${ARROW}" fill="#000" stroke="#000" stroke-width="64" stroke-linejoin="round"/></g></mask><g fill="currentColor"><g mask="url(#m${id})">${paths.map((p) => `<path d="${p.d}" transform="translate(256 250) scale(0.66) translate(-256 -256)"/>`).join('')}</g><g transform="${arrowAt(0.36, 40)}"><path d="${ARROW}"/></g></g>` },
  C: { title: 'C  Snowflake inside a navigation arrow',
       color: (id) => `<rect width="512" height="512" fill="${NAVY}"/><g transform="${arrowAt(0.86, -2)}"><path d="${ARROW}" fill="${PANEL}" stroke="${DEEP}" stroke-width="12" stroke-linejoin="round"/></g>${flakeAt(0.36, null, 0, 66)}`,
       mono: (id) => `<mask id="m${id}"><rect width="512" height="512" fill="#fff"/>${paths.map((p) => `<path d="${p.d}" fill="#000" stroke="#000" stroke-width="14" transform="translate(256 322) scale(0.36) translate(-256 -256)"/>`).join('')}</mask><g fill="currentColor"><g transform="${arrowAt(0.86, -2)}"><path d="${ARROW}" mask="url(#m${id})" stroke="currentColor" stroke-width="12" stroke-linejoin="round"/></g></g>` },
};
// Superellipse ("squircle") outline of a 512 box
const squircle = (() => { const pts = []; for (let i = 0; i < 180; i++) { const t = (i / 180) * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t); pts.push(`${(256 + 256 * Math.sign(c) * Math.abs(c) ** (2 / 5)).toFixed(1)},${(256 + 256 * Math.sign(s) * Math.abs(s) ** (2 / 5)).toFixed(1)}`); } return 'M' + pts.join('L') + 'Z'; })();
const shapes = { round: 'M256,0 A256,256 0 1 1 255.99,0 Z', squircle };

const wall = { light: ['#e6f0f8', '#aac8e0', '#0b2a40'], dark: ['#0b141d', '#1f3547', '#e8f6ff'] };
let n = 0;
function tile(key, kind, shape, mode) {
  const id = `${key}${kind}${shape}${mode}${n++}`;
  const c = concepts[key];
  const bgTint = mode === 'light' ? '#c9e1f4' : '#2b4a63', glyph = mode === 'light' ? '#0b3a5a' : '#d6ecff';
  const inner = kind === 'color' ? c.color(id) : `<rect width="512" height="512" fill="${bgTint}"/><g style="color:${glyph}">${c.mono(id)}</g>`;
  return `<div class="tile ${mode}"><svg viewBox="0 0 512 512" width="512" height="512"><defs>${kind === 'color' ? '' : ''}<clipPath id="c${id}"><path d="${shapes[shape]}"/></clipPath><filter id="sh${id}" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="${mode === 'light' ? 0.28 : 0.6}"/></filter></defs><g filter="url(#sh${id})"><g clip-path="url(#c${id})">${inner}</g></g></svg><span>${kind === 'mono' ? 'themed (Android 13)' : shape}</span></div>`;
}
for (const key of Object.keys(concepts)) {
  const cells = ['light', 'dark'].map((mode) => ['round', 'squircle', 'mono'].map((k) => (k === 'mono' ? tile(key, 'mono', 'round', mode) : tile(key, 'color', k, mode))).join('')).join('');
  const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#06101a;font-family:Segoe UI,Arial,sans-serif;color:#e8f6ff}
h1{font-size:34px;margin:0;padding:22px 28px 6px}
.grid{display:grid;grid-template-columns:repeat(3,640px);grid-template-rows:repeat(2,640px)}
.tile{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;position:relative}
.tile.light{background:linear-gradient(160deg,${wall.light[0]},${wall.light[1]});color:${wall.light[2]}}
.tile.dark{background:linear-gradient(160deg,${wall.dark[0]},${wall.dark[1]});color:${wall.dark[2]}}
.tile span{font-size:20px;letter-spacing:.04em}
svg{overflow:visible}
</style><h1>${concepts[key].title}</h1><div class="grid"><svg width="0" height="0" style="position:absolute">${defs}</svg>${cells}</div>`;
  writeFileSync(`concept-${key}.html`, html);
}
console.log('ok', paths.length, 'paths');
