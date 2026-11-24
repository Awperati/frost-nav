// Builds the Frost Nav icon files (concept B: Frost snowflake with a navigation arrow) from the real brand snowflake.
// Run: node scripts/gen-icon.mjs   -> writes assets/*.html; scripts/render-icon.sh screenshots them to PNG.
import { readFileSync, writeFileSync } from 'node:fs';
const raw = readFileSync('C:/Users/User/Frost Technology/Brand/logo-v4/final/frost-icon-8arm-flat.svg', 'utf8');
const defs = raw.match(/<defs>[\s\S]*?<\/defs>/)[0];
const paths = [...raw.matchAll(/<path d="([^"]+)" fill="([^"]+)"([^>]*)\/>/g)].map((m) => ({ d: m[1], fill: m[2], rest: m[3] }));
const NAVY = '#0a1a28', ICE = '#f2fbff', DEEP = '#6cc2f2';
const ARROW = 'M256,48 L420,452 L256,364 L92,452 Z';
const aT = 'translate(256 296) scale(0.36) translate(-256 -256)';
const fT = 'translate(256 250) scale(0.66) translate(-256 -256)';
const flake = (fill) => paths.map((p) => `<path d="${p.d}" fill="${fill ?? p.fill}"${fill ? '' : p.rest}/>`).join('');
const colorArt = `<g transform="${fT}">${flake()}</g><g transform="${aT}"><path d="${ARROW}" fill="${NAVY}" stroke="${NAVY}" stroke-width="64" stroke-linejoin="round"/><path d="${ARROW}" fill="${ICE}" stroke="${DEEP}" stroke-width="14" stroke-linejoin="round"/></g>`;
const monoArt = `<mask id="m"><rect width="512" height="512" fill="#fff"/><g transform="${aT}"><path d="${ARROW}" fill="#000" stroke="#000" stroke-width="64" stroke-linejoin="round"/></g></mask><g mask="url(#m)" transform="${fT}">${flake('#fff')}</g><g transform="${aT}"><path d="${ARROW}" fill="#fff"/></g>`;
const page = (body, bg, size = 1024) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:${bg};overflow:hidden}svg{display:block}</style><svg viewBox="0 0 512 512" width="${size}" height="${size}"><defs>${defs}</defs>${body}</svg>`;
const out = {
  'icon': page(`<rect width="512" height="512" fill="${NAVY}"/>${colorArt}`, NAVY),            // full-bleed, legacy launcher + store
  'adaptive-foreground': page(colorArt, 'transparent'),                                         // transparent, inside the 66% safe zone
  'adaptive-monochrome': page(monoArt, 'transparent'),                                          // Android 13 themed icon (alpha is what counts)
  'splash-logo': page(colorArt, 'transparent'),
  'logo': page(colorArt, 'transparent', 512),                                                   // in-app (login screen)
};
for (const [k, v] of Object.entries(out)) writeFileSync(`assets/${k}.html`, v);
// rim comparison on the dark wallpaper
const rimIcon = (rim) => `<svg viewBox="-8 -8 528 528" width="512" height="512"><defs>${defs}<clipPath id="c${rim ? 1 : 0}"><circle cx="256" cy="256" r="256"/></clipPath></defs><g clip-path="url(#c${rim ? 1 : 0})"><rect width="512" height="512" fill="${NAVY}"/>${colorArt}</g>${rim ? `<circle cx="256" cy="256" r="253" fill="none" stroke="${DEEP}" stroke-width="6" opacity="0.9"/>` : ''}</svg>`;
writeFileSync('docs/icon-concepts/rim-compare.html', `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:linear-gradient(160deg,#0b141d,#1f3547);font-family:Segoe UI,Arial,sans-serif;color:#e8f6ff;display:flex;gap:120px;align-items:center;justify-content:center;height:760px}div{text-align:center}span{display:block;margin-top:20px;font-size:24px}svg{filter:drop-shadow(0 10px 14px rgba(0,0,0,.6))}</style><div>${rimIcon(false)}<span>B as shown (no rim)</span></div><div>${rimIcon(true)}<span>B with a thin ice-blue rim</span></div>`);
console.log('ok');
