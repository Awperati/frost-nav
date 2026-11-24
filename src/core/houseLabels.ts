// House numbers on the map at high zoom. Pure maths: which part of the map to ask for, what to keep when two labels would overlap.
// Nothing is asked below LABEL_ZOOM, so a zoomed-out map costs no extra data, time or battery.
export const LABEL_ZOOM = 17;
export const CELL_DEG = 0.004; // the phone asks in fixed squares of about 440 m, so panning around reuses what it already has
export const MAX_LABELS = 60;
export interface Box { south: number; west: number; north: number; east: number }
export interface Pt { hn: string; lat: number; lon: number }

export const showsNumbers = (zoom: number) => zoom >= LABEL_ZOOM;
/** The fixed squares ("row,col" keys) that cover the box; a close-up screen needs a handful. */
export function cellsFor(b: Box): { key: string; box: Box }[] {
  const out: { key: string; box: Box }[] = [];
  const r0 = Math.floor(b.south / CELL_DEG), r1 = Math.floor(b.north / CELL_DEG), c0 = Math.floor(b.west / CELL_DEG), c1 = Math.floor(b.east / CELL_DEG);
  if (r1 - r0 > 4 || c1 - c0 > 4) return []; // not a close-up: ask for nothing
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push({ key: `${r},${c}`, box: { south: r * CELL_DEG, north: (r + 1) * CELL_DEG, west: c * CELL_DEG, east: (c + 1) * CELL_DEG } });
  return out;
}
/** Metres per screen pixel at this zoom and latitude (512 px tiles, as MapLibre). */
export const metresPerPixel = (zoom: number, lat: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
/** The map area on screen as a box, widened to the half-diagonal so any turn of the map stays inside, and a little more so a label at the edge is already there. */
export function viewBox(center: { lat: number; lon: number }, zoom: number, wPx: number, hPx: number): Box {
  const m = metresPerPixel(zoom, center.lat), half = (Math.hypot(wPx, hPx) / 2) * m * 1.1;
  const dLat = half / 111320, dLon = half / (111320 * Math.cos((center.lat * Math.PI) / 180));
  return { south: center.lat - dLat, north: center.lat + dLat, west: center.lon - dLon, east: center.lon + dLon };
}
/** A point as pixels from the screen centre: east right and north up on a north-up map; `bearingDeg` is the way the map is turned (that direction points up). Tilt is ignored. */
export function toPixels(p: { lat: number; lon: number }, center: { lat: number; lon: number }, zoom: number, bearingDeg: number): { x: number; y: number } {
  const m = metresPerPixel(zoom, center.lat);
  const e = ((p.lon - center.lon) * 111320 * Math.cos((center.lat * Math.PI) / 180)) / m, n = ((p.lat - center.lat) * 111320) / m;
  const a = (bearingDeg * Math.PI) / 180;
  return { x: e * Math.cos(a) - n * Math.sin(a), y: -(e * Math.sin(a) + n * Math.cos(a)) };
}
export const labelSize = (hn: string) => ({ w: Math.max(22, hn.length * 9 + 10), h: 20 });
/** The labels to draw: the ones nearest the middle of the screen first, dropping any that would overlap one already kept, at most MAX_LABELS. */
export function pickLabels(points: Pt[], center: { lat: number; lon: number }, zoom: number, bearingDeg: number, wPx: number, hPx: number): (Pt & { x: number; y: number })[] {
  if (!showsNumbers(zoom)) return [];
  const seen = new Set<string>(), cand: (Pt & { x: number; y: number; w: number; h: number; d: number })[] = [];
  for (const p of points) {
    const k = `${p.hn}|${p.lat.toFixed(5)}|${p.lon.toFixed(5)}`; if (seen.has(k)) continue; seen.add(k);
    const px = toPixels(p, center, zoom, bearingDeg), { w, h } = labelSize(p.hn);
    if (Math.abs(px.x) > wPx / 2 + w || Math.abs(px.y) > hPx / 2 + h) continue; // off the screen
    cand.push({ ...p, ...px, w, h, d: Math.hypot(px.x, px.y) });
  }
  cand.sort((a, b) => a.d - b.d);
  const kept: typeof cand = [];
  for (const c of cand) {
    if (kept.length >= MAX_LABELS) break;
    if (kept.some((k) => Math.abs(k.x - c.x) < (k.w + c.w) / 2 + 2 && Math.abs(k.y - c.y) < (k.h + c.h) / 2 + 2)) continue;
    kept.push(c);
  }
  return kept.map(({ hn, lat, lon, x, y }) => ({ hn, lat, lon, x, y }));
}

/** The request for one square of addresses. */
export const addressesUrl = (base: string, b: Box) => `${base}?s=${b.south.toFixed(6)}&w=${b.west.toFixed(6)}&n=${b.north.toFixed(6)}&e=${b.east.toFixed(6)}`;
/** What the server sent, kept only if it is a list of numbers with real points. Never throws. */
export function parseAddresses(body: unknown): Pt[] {
  if (!Array.isArray(body)) return [];
  const out: Pt[] = [];
  for (const r of body.slice(0, 1000)) if (r && typeof r.hn === 'string' && r.hn.length > 0 && r.hn.length <= 8 && Number.isFinite(r.lat) && Number.isFinite(r.lon) && Math.abs(r.lat) <= 90 && Math.abs(r.lon) <= 180) out.push({ hn: r.hn, lat: r.lat, lon: r.lon });
  return out;
}
/** How close to a numbered destination the camera comes in far enough to show the numbers (driving is otherwise zoomed out too far). */
export const CLOSE_TO_DEST_M = 400, CLOSE_ZOOM = 17.2;
export const cameraZoom = (base: number, numberedDestRemainingM: number | null) => (numberedDestRemainingM !== null && numberedDestRemainingM <= CLOSE_TO_DEST_M ? Math.max(base, CLOSE_ZOOM) : base);
/** Square keys not yet loaded and not failed lately. */
export const missingCells = (want: string[], have: Map<string, unknown>, failedAt: Map<string, number>, now: number, retryMs = 60_000) => want.filter((k) => !have.has(k) && now - (failedAt.get(k) ?? -Infinity) >= retryMs);

/** Is a label at this screen point clear of the panels (top: the route text and search; bottom: the buttons) and on the screen? Labels under a panel are dropped. */
export function inFreeArea(p: { x: number; y: number }, wPx: number, hPx: number, topPx: number, bottomPx: number, pad = 10, leftPx = 0): boolean {
  return p.x >= pad + leftPx && p.x <= wPx - pad && p.y >= topPx + pad && p.y <= hPx - bottomPx - pad;
}
