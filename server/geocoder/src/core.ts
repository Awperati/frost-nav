// Small offline geocoder: SQLite FTS5 over Australian places, streets and house numbers (OpenStreetMap data).
// Documents are stored most-important-first, so a rowid-ordered FTS scan stops after the first few matches
// instead of scoring millions of addresses. No network, no Google data.
import type { DatabaseSync } from 'node:sqlite';
import { buildCategoryTable, categoryRank, categoryRows, categoryRowsWithRest, oncePerPlace } from './categories.ts';
import { nearestWord, type Vocab } from './vocab.ts';

/** 2 = every row also carries two grid-cell words (0.1 and 1 degree cells), so "near me" is a word match, not a scan. */
export const DB_VERSION = 2;
export interface Doc {
  name: string; hn: string; street: string; locality: string; city: string; state: string; postcode: string;
  lat: number; lon: number; imp: number; kind: string;
}
export interface Hit extends Doc { id: number; score: number; quality: number; distKm?: number; streetOnly?: boolean; /** a short line for the app to show above this result */ note?: string; /** the house number that was typed but not found on this street */ missingNumber?: string }

export function openDb(path: string, readOnly = false): DatabaseSync {
  const { DatabaseSync: DB } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  return new DB(path, { readOnly });
}

const STAGE = `CREATE TABLE IF NOT EXISTS stage (name TEXT, hn TEXT, street TEXT, locality TEXT, city TEXT, state TEXT, postcode TEXT, lat REAL, lon REAL, imp REAL, kind TEXT)`;

/** Collects documents, then orders them by importance and builds the search index. */
export class Builder {
  db: DatabaseSync; private ins; count = 0;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(STAGE);
    this.ins = db.prepare('INSERT INTO stage VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  }
  add(d: Doc) {
    this.ins.run(d.name, d.hn, d.street, d.locality, d.city, d.state, d.postcode, d.lat, d.lon, d.imp, d.kind);
    this.count++;
  }
  begin() { this.db.exec('BEGIN'); }
  commit() { this.db.exec('COMMIT'); }
  /** places.id = rank order (1 = most important); fts rowid = places.id. */
  finish() {
    const db = this.db;
    db.exec(`
      DROP TABLE IF EXISTS fts; DROP TABLE IF EXISTS places;
      CREATE TABLE places (id INTEGER PRIMARY KEY, name TEXT, hn TEXT, street TEXT, locality TEXT, city TEXT, state TEXT, postcode TEXT, lat REAL, lon REAL, imp REAL, kind TEXT);
      INSERT INTO places (name, hn, street, locality, city, state, postcode, lat, lon, imp, kind)
        SELECT name, hn, street, locality, city, state, postcode, lat, lon, imp, kind FROM stage ORDER BY imp DESC;
      DROP TABLE stage;
      CREATE VIRTUAL TABLE fts USING fts5(text, content='', tokenize='unicode61 remove_diacritics 2', prefix='2 3');
      INSERT INTO fts (rowid, text)
        SELECT id, trim(name || ' ' || hn || ' ' || street || ' ' || locality || ' ' || city || ' ' || postcode || ' ' || CASE WHEN street = '' THEN state ELSE '' END
          || ' gca' || CAST((lat + 90) * 10 AS INTEGER) || 'x' || CAST((lon + 180) * 10 AS INTEGER) || ' gcb' || CAST(lat + 90 AS INTEGER) || 'x' || CAST(lon + 180 AS INTEGER)) FROM places;
      INSERT INTO fts(fts) VALUES ('optimize');
      PRAGMA user_version = ${DB_VERSION};
    `);
    buildCategoryTable(db, db);
  }
}


/** Street-type abbreviations people type. Only expanded after the first word, so "St Kilda" stays "St Kilda". */
const ABBREV: Record<string, string> = {
  st: 'street', rd: 'road', ave: 'avenue', av: 'avenue', dr: 'drive', ct: 'court', pl: 'place', cres: 'crescent',
  hwy: 'highway', pde: 'parade', ln: 'lane', blvd: 'boulevard', tce: 'terrace', cl: 'close', sq: 'square',
  cct: 'circuit', esp: 'esplanade', pkwy: 'parkway', fwy: 'freeway',
};
/** Slang people type for a brand. */
/** Short forms of place words, expanded in any position ("mt pleasant", "slade pt"). */
const PLACE_ABBREV: Record<string, string> = { mt: 'mount', pt: 'point' };
const ALIAS: Record<string, string> = { woolies: 'woolworths', maccas: 'mcdonalds', macdonalds: 'mcdonalds' };
const UNIT_WORDS = new Set(['unit', 'flat', 'apt', 'apartment', 'suite', 'shop', 'level', 'lot']);
/** "unit 5 21 mitchell street" and "5/21 mitchell street" are the building 21: drop the unit word and the unit number. */
export function withoutUnit(toks: string[]): string[] {
  let t = toks;
  if (t.length > 2 && UNIT_WORDS.has(t[0]) && /^\d+[a-z]?$/.test(t[1])) t = t.slice(2);
  if (t.length > 3 && /^\d+[a-z]?$/.test(t[0]) && /^\d+[a-z]?$/.test(t[1]) && !/^\d+$/.test(t[2])) t = t.slice(1);
  return t;
}
/** Lowercase words and numbers from what the person typed (apostrophes dropped: McDonald's -> mcdonalds). */
export function tokens(q: string): string[] {
  const raw = (q.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’‘`]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
  return raw.map((t, i) => (i > 0 && ABBREV[t]) || PLACE_ABBREV[t] || ALIAS[t] || t);
}
/** FTS5 query: every word must match; the last word may be unfinished (prefix). */
export function buildMatch(toks: string[], prefixAll = false): string {
  // a house number is never a prefix: 77 must not match 770 or 771
  return toks.map((t, i) => `"${t}"${(prefixAll || i === toks.length - 1) && !/^\d+$/.test(t) ? '*' : ''}`).join(' ');
}

/** buildMatch without the prefix star when the last word is long enough to be finished (4+ letters): much cheaper on common words. */
export function matchFor(toks: string[]): string {
  const last = toks[toks.length - 1] ?? '';
  return last.length >= 4 ? toks.map((t) => `"${t}"`).join(' ') : buildMatch(toks);
}

const rad = (d: number) => (d * Math.PI) / 180;
export function km(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const x = rad(bLon - aLon) * Math.cos(rad((aLat + bLat) / 2)), y = rad(bLat - aLat);
  return Math.hypot(x, y) * 6371;
}

export interface Near { lat: number; lon: number }

/** The grid-cell words around a position: the 3x3 cells of 0.1 degree (level a, about 10 km) or 1 degree (level b, about 100 km). */
export function cellWords(near: Near, level: 'a' | 'b'): string[] {
  const k = level === 'a' ? 10 : 1;
  const y = Math.floor((near.lat + 90) * k), x = Math.floor((near.lon + 180) * k), out: string[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(`gc${level}${y + dy}x${x + dx}`);
  return out;
}
const versionCache = new WeakMap<DatabaseSync, number>();
function dbVersion(db: DatabaseSync): number {
  let v = versionCache.get(db);
  if (v === undefined) { v = Number((db.prepare('PRAGMA user_version').get() as any)?.user_version ?? 0); versionCache.set(db, v); }
  return v;
}

/** How many text matches are read before ranking (they come most-important-first). Wider than the answer so a near place is not cut. */
export const CANDIDATES = 200;
/** A match counts as "good" when its text quality is within this of the best match; good matches are then ordered nearest-first. */
export const GOOD_MARGIN = 0.5;
/** With a position, text matches inside these radii (km) are added to the candidates, smallest ring first, until NEAR_ENOUGH are found. Plain lat/lon filter on the places table: an R*Tree was tried and was slower and 350 MB bigger. */
export const RADII_KM = [10, 100];
export const NEAR_ENOUGH = 40;
/** With a house number typed, exact addresses farther than this give way to the same street near you. */
export const STREET_NEAR_KM = 50;
/** Kinds that are places to go to rather than shops: an exact name match is pinned first wherever it is. */
const PINNED = new Set(['place', 'boundary', 'natural', 'aeroway', 'railway']);
export const LOCAL_KM = 25;
/** A station or landmark this close to a town of the same name is part of that town for ordering. */
export const SAME_TOWN_KM = 5;

const TOWN_KINDS = new Set(['place:city', 'place:town', 'place:suburb', 'place:village', 'place:hamlet', 'place:locality', 'place:neighbourhood', 'place:borough']);

/** A word of the query that names a town or suburb ("mackay" in "queensland xray mackay"): the most important place with that exact name, preferring one whose state or city is also typed. */
const vocabs = new WeakMap<DatabaseSync, Vocab>();
/** Give a db its word list (see vocab.ts) so a search that finds nothing can try the words spelled right. */
export function attachVocab(db: DatabaseSync, v: Vocab) { vocabs.set(db, v); }

function findTown(db: DatabaseSync, toks: string[]): { i: number; row: any } | null {
  const stmt = db.prepare('SELECT p.* FROM fts JOIN places p ON p.id = fts.rowid WHERE fts MATCH ? ORDER BY fts.rowid LIMIT 80');
  for (let i = toks.length - 1; i >= 1; i--) {
    let rows: any[] = [];
    try { rows = stmt.all(`"${toks[i]}"`) as any[]; } catch { rows = []; }
    const towns = rows.filter((r) => TOWN_KINDS.has(r.kind) && tokens(r.name).join(' ') === toks[i]);
    if (!towns.length) continue;
    const others = toks.filter((_, j) => j !== i);
    const fit = (r: any) => { const t = `${r.state} ${r.city} ${r.locality}`.toLowerCase(); return others.filter((o) => t.includes(o)).length; };
    return { i, row: towns.reduce((b, r) => (fit(r) > fit(b) ? r : b)) };
  }
  return null;
}

/** Category rows first; the name matches only fill what is left, and are not searched for when the list is already full. */
function filled(hits: Hit[], byName: () => { hits: Hit[] }, limit: number): Hit[] {
  const top = oncePerPlace(hits.slice(0, limit));
  if (top.length >= limit) return top;
  const seen = new Set(hits.slice(0, limit).map((h) => h.id));
  return oncePerPlace([...hits.slice(0, limit), ...byName().hits.filter((h) => !seen.has(h.id))]).slice(0, limit);
}

/**
 * Text search. When nothing matches ALL the words and one of them is a town ("queensland xray mackay"), the town comes first and the
 * rest of the words are searched nearest to that town, so a place word is never just dropped.
 */
function searchInner(db: DatabaseSync, q: string, near?: Near | null, limit = 6): Hit[] {
  const toks = withoutUnit(tokens(q));
  if (!toks.length) return [];
  let ran: ReturnType<typeof run> | undefined;
  const byName = () => (ran ??= run(db, toks, near, limit)); // every name with these words: slow when cold, so only when needed
  // a generic word (hospital, servo, atm): places of that kind, nearest first, above places that only have the word in their name
  if (near) {
    const cat = categoryRows(db, toks, near, limit);
    if (cat.length) {
      const hits = cat.map((r): Hit => ({ ...r, score: 99, quality: 99, distKm: km(near.lat, near.lon, r.lat, r.lon) })).sort((a, b) => categoryRank(toks, a) - categoryRank(toks, b) || a.distKm! - b.distKm!);
      return filled(hits, byName, limit);
    }
  }
  // a brand and a kind together ("bp servo", "shell petrol"): places of that kind whose name has the brand, nearest first
  if (near && toks.length > 1) {
    const cat = categoryRowsWithRest(db, toks, near, limit);
    if (cat.length) {
      const hits = cat.map((r): Hit => ({ ...r, score: 99, quality: 99, distKm: km(near.lat, near.lon, r.lat, r.lon) }));
      return filled(hits, byName, limit);
    }
  }
  const first = byName();
  // nothing found: try the words spelled right ("bunings" -> "bunnings")
  // (also when the best answer is not local and a corrected spelling has one near you: "mckay airport" -> "mackay airport")
  const farOnly = !!near && first.hits.length > 0 && km(near.lat, near.lon, first.hits[0].lat, first.hits[0].lon) > LOCAL_KM;
  if (!first.hits.length || farOnly) {
    const v = vocabs.get(db);
    if (v) {
      const fixed = toks.map((t) => (/^\d/.test(t) ? t : nearestWord(v, t) ?? t));
      if (fixed.join(' ') !== toks.join(' ')) {
        const again = run(db, fixed, near, limit);
        if (again.hits.length && (!farOnly || again.hits.some((h) => km(near!.lat, near!.lon, h.lat, h.lon) <= LOCAL_KM))) {
          const seen = new Set(again.hits.map((h) => h.id));
          return [...again.hits, ...first.hits.filter((h) => !seen.has(h.id))].slice(0, limit);
        }
      }
    }
  }
  if (first.full || toks.length < 2) return first.hits;
  const town = findTown(db, toks);
  if (!town) return first.hits;
  const rest = toks.filter((_, j) => j !== town.i);
  // the rest of the words near that town; when they do not all match, drop words from the end ("mcdonalds north" -> "mcdonalds")
  // (an answer more than 60 km from the town is no answer: keep dropping words, and use it only if nothing better turns up)
  let sub: Hit[] = [], farSub: Hit[] = [];
  for (let k = rest.length; k >= 1 && !sub.length; k--) {
    const s = run(db, rest.slice(0, k), { lat: town.row.lat, lon: town.row.lon }, limit).hits;
    if (s.length && km(town.row.lat, town.row.lon, s[0].lat, s[0].lon) <= 60) sub = s;
    else if (s.length && !farSub.length) farSub = s;
  }
  if (!sub.length) sub = farSub;
  const withDist = (h: Hit): Hit => ({ ...h, distKm: near ? km(near.lat, near.lon, h.lat, h.lon) : undefined });
  const townHit = withDist({ ...town.row, score: 99, quality: 99 });
  return [townHit, ...sub.filter((h) => h.id !== town.row.id).map(withDist)].slice(0, limit);
}

function run(db: DatabaseSync, toks: string[], near: Near | null | undefined, limit: number): { hits: Hit[]; full: boolean } {
  // "full" = a match on every word (exact, prefix, or only the house number missing); the typo and drop-a-word fallbacks are not
  // fast = no prefix star on a finished word (the star on "street" costs about 150 ms); slow = the last word may be unfinished
  const fast = matchFor(toks), slow = buildMatch(toks);
  const attempts: string[] = [fast];
  const fullSet = new Set([fast, slow]);
  let possMatch = '';
  // "mcdonalds" is indexed as "mcdonald" + "s" (McDonald's): also try the possessive spelling of words ending in s
  if (toks.some((t) => t.length >= 5 && t.endsWith('s'))) {
    const poss = toks.map((t, i) => { const w = t.length >= 5 && t.endsWith('s') ? `"${t.slice(0, -1)} s"` : `"${t}"`; return w; }).join(' ');
    possMatch = poss;
  }
  // no such house number: fall back to the street itself (before any typo guess, so a street that exists is never swapped for a near spelling)
  const noNum = toks.filter((t) => !/^\d+[a-z]?$/.test(t));
  const hasStreetFallback = noNum.length > 0 && noNum.length < toks.length;
  if (hasStreetFallback) { attempts.push(matchFor(noNum)); fullSet.add(matchFor(noNum)); } // cheap and common: the number is missing, the street is there
  attempts.push(slow);
  if (hasStreetFallback) { attempts.push(buildMatch(noNum)); fullSet.add(buildMatch(noNum)); }
  // several unfinished words ("circ qua")
  if (toks.length > 1) { attempts.push(buildMatch(toks, true)); fullSet.add(buildMatch(toks, true)); }
  // cheap typo help: drop the last letter of long words (Circulr -> Circul*), then the last word altogether
  const trimmed = toks.map((t) => (t.length >= 5 ? t.slice(0, -1) : t));
  attempts.push(buildMatch(trimmed, true));
  if (toks.length > 2) attempts.push(buildMatch(toks.slice(0, -1), true));

  const have = new Set<number>();
  /** Text matches inside the growing radii around you (10 km, then 100 km; stops once NEAR_ENOUGH are found), not already in rows. */
  const nearRows = (match: string): any[] => {
    if (!near) return [];
    const cells = dbVersion(db) >= 2;
    const geoStmt = cells
      ? db.prepare('SELECT p.* FROM fts JOIN places p ON p.id = fts.rowid WHERE fts MATCH ? ORDER BY fts.rowid LIMIT ' + CANDIDATES)
      : db.prepare('SELECT p.* FROM fts JOIN places p ON p.id = fts.rowid WHERE fts MATCH ? AND p.lat >= ? AND p.lat <= ? AND p.lon >= ? AND p.lon <= ? ORDER BY fts.rowid LIMIT ' + CANDIDATES);
    const got: any[] = [];
    for (const [i, r] of RADII_KM.entries()) {
      const dLat = r / 111, dLon = r / (111 * Math.max(0.05, Math.cos(rad(near.lat))));
      let more: any[] = [];
      try {
        more = cells
          ? geoStmt.all(`(${match}) AND (${cellWords(near, i === 0 ? 'a' : 'b').join(' OR ')})`) as any[]
          : geoStmt.all(match, near.lat - dLat, near.lat + dLat, near.lon - dLon, near.lon + dLon) as any[];
      } catch { more = []; }
      for (const m of more) if (!have.has(m.id)) { have.add(m.id); got.push(m); }
      if (more.length >= NEAR_ENOUGH) break;
    }
    return got;
  };
  const stmt = db.prepare('SELECT p.* FROM fts JOIN places p ON p.id = fts.rowid WHERE fts MATCH ? ORDER BY fts.rowid LIMIT ' + CANDIDATES);
  let rows: any[] = [];
  let used = '';
  // a house number and a position: look near you first (cheap, a few ms); a nationwide scan costs 300-600 ms on the Pi's disk. Only when the exact address is not near do we scan the country.
  const numbered = toks.some((t) => /^\d+[a-z]?$/.test(t));
  if (near && numbered && dbVersion(db) >= 2) {
    const nearHits = nearRows(fast);
    const exact = nearHits.filter((r) => r.hn && r.street && String(r.hn).toLowerCase().split(/[-–]/).some((x) => toks.includes(x)) && tokens(r.street).every((t: string) => toks.includes(t)));
    if (exact.length) { rows = nearHits; used = fast; for (const r of rows) have.add(r.id); }
    else for (const r of nearHits) have.delete(r.id);
  }
  for (const m of used ? [] : [...new Set(attempts)]) {
    try { rows = stmt.all(m) as any[]; } catch { rows = []; }
    if (rows.length) {
      used = m;
      if (m === fast && slow !== fast && rows.length < 10) { // few whole-word matches: the last word may be unfinished, add those too
        let more: any[] = []; try { more = stmt.all(slow) as any[]; } catch { more = []; }
        const ids = new Set(rows.map((r) => r.id));
        for (const r of more) if (!ids.has(r.id)) rows.push(r);
      }
      break;
    }
  }
  // the possessive spelling is searched as well, not only when the plain one finds nothing ("mcdonalds" also matches the road McDonalds Road)
  let possRows: any[] = [];
  const typed = toks.join(' ');
  if (possMatch && !rows.some((r) => r.name && tokens(r.name).join(' ') === typed && (!near || km(near.lat, near.lon, r.lat, r.lon) <= LOCAL_KM))) { // skipped when a place named exactly what was typed is already near you (saves a slow phrase search)
    try { possRows = stmt.all(possMatch) as any[]; } catch { possRows = []; }
    const ids = new Set(rows.map((r) => r.id));
    for (const r of possRows) if (!ids.has(r.id)) rows.push(r);
    if (possRows.length) used ||= possMatch;
  }
  for (const r of rows) have.add(r.id);
  // the most important matches can all be far away ("coles" from Bondi): add the matches near you too. Fewer than CANDIDATES means nothing was cut off.
  if (near && used && rows.length >= CANDIDATES) rows.push(...nearRows(used));
  if (near && possMatch && possRows.length >= CANDIDATES) rows.push(...nearRows(possMatch));
  // a house number was typed: the street itself near you is a fallback when the exact address is only found far away (no "49 Bridge Road" in Mackay, but Bridge Road is)
  const streetIds = new Set<number>();
  // an exact address within STREET_NEAR_KM makes the street fallback unnecessary (and saves two more index scans)
  const exactNearby = !!near && rows.some((r) => r.hn && r.street
    && String(r.hn).toLowerCase().split(/[-–]/).some((x) => toks.includes(x)) && tokens(r.street).every((t: string) => toks.includes(t))
    && km(near.lat, near.lon, r.lat, r.lon) <= STREET_NEAR_KM);
  if (near && !exactNearby && noNum.length && noNum.length < toks.length) {
    const streetText = noNum.join(' ');
    const found = nearRows(matchFor(noNum)); // (the road may already be in the rows, found by the number-less attempt: it counts as the street too)
    for (const r of [...rows, ...found]) {
      if (r.hn === "" && tokens(r.street).join(" ").includes(streetText) && (!r.name || tokens(r.name).join(" ") === tokens(r.street).join(" "))) { if (found.includes(r)) rows.push(r); streetIds.add(r.id); }
    }
  }
  const lq = toks.join(' ');
  const hits = rows.map((r): Hit => {
    const nm = String(r.name).toLowerCase().replace(/['’‘`]/g, '');
    const title = `${r.name} ${r.hn} ${r.street}`.toLowerCase().replace(/['’‘`]/g, '');
    let quality = 0; // how well the text matches, without the importance prior
    if (r.name && toks.every((t) => nm.includes(t))) quality += 1.5; // the name itself matches
    if (r.name && nm.startsWith(lq)) quality += 1; // typed the start of the name
    if (r.name && tokens(r.name).join(' ') === lq) quality += 1; // typed the whole name: these come first, nearest of them first
    if (title.includes(lq)) quality += 0.5;
    if (r.hn && String(r.hn).toLowerCase().split(/[-–]/).some((x) => toks.includes(x)) && r.street && tokens(r.street).every((t: string) => toks.includes(t))) quality += 2; // the exact address typed
    const distKm = near ? km(near.lat, near.lon, r.lat, r.lon) : undefined;
    const score = Math.log10(1 + r.imp * 1000) + quality; // importance prior, 0..~3, plus text quality
    return { ...r, score, quality: streetIds.has(r.id) ? 1 : quality, distKm, streetOnly: streetIds.has(r.id), missingNumber: streetIds.has(r.id) ? toks.find((t) => /^\d+[a-z]?$/.test(t)) : undefined };
  });
  if (near) {
    // With a position: among the matches that read as well as the best one, nearest first (an exact-name match far away stays in the
    // good group, just later); the weaker matches follow, also nearest first. One exception: if a house number was typed and every exact
    // address is more than STREET_NEAR_KM away, the same street near you (no such number there) comes first.
    const best = hits.reduce((m, h) => Math.max(m, h.quality), 0);
    const good = (h: Hit) => !h.streetOnly && h.quality >= best - GOOD_MARGIN;
    const exactNear = hits.some((h) => good(h) && h.quality >= 1.5 && h.distKm! <= STREET_NEAR_KM); // something that really reads as what was typed, not just the best of weak matches
    // a number that is nowhere, on a street that is not near you: still the street, not shops that happen to be on it
    const streetElsewhere = !hits.some((h) => h.streetOnly && h.distKm! <= STREET_NEAR_KM) && !hits.some((h) => good(h) && h.quality >= 1.5);
    const streetFirst = (h: Hit) => !!h.streetOnly && !exactNear && (h.distKm! <= STREET_NEAR_KM || streetElsewhere);
    // Brands and categories ("bunnings", "pharmacy"): when no good match is within 50 km, the ones that name it within 25 km come first.
    // Exact places such as a city ("sydney") stay pinned first wherever they are.
    const pinned = hits.some((h) => h.quality >= 4 && PINNED.has(h.kind.split(':')[0]));
    const nearGood = hits.some((h) => good(h) && h.distKm! <= STREET_NEAR_KM);
    const localFirst = (h: Hit) => !pinned && !nearGood && !h.streetOnly && h.distKm! <= LOCAL_KM && h.quality >= 1.5;
    const tier = (h: Hit) => (streetFirst(h) ? 0 : localFirst(h) ? 1 : good(h) ? 2 : 3);
    // A town typed by name comes above anything else of the same name right by it ("ballarat": the city, then its railway station), by letting it take that distance.
    const order = new Map(hits.map((h) => [h, h.distKm!]));
    for (const t of hits) {
      if (!TOWN_KINDS.has(t.kind) || tokens(t.name).join(' ') !== lq) continue;
      for (const o of hits) if (o !== t && !TOWN_KINDS.has(o.kind) && tier(o) === tier(t) && tokens(o.name).join(' ') === lq && km(t.lat, t.lon, o.lat, o.lon) <= SAME_TOWN_KM) order.set(t, Math.min(order.get(t)!, o.distKm! - 0.001));
    }
    hits.sort((a, b) => tier(a) - tier(b) || order.get(a)! - order.get(b)!);
  } else {
    hits.sort((a, b) => b.score - a.score);
  }
  // drop duplicates (same name in the same place)
  const seen = new Set<string>(), out: Hit[] = [];
  for (const h of hits) {
    const key = `${h.name}|${h.hn}|${h.street}|${h.hn ? h.locality : ""}|${h.city}`; // numbered addresses differ by suburb; road segments do not
    if (seen.has(key)) continue;
    seen.add(key); out.push(h);
    if (out.length >= limit) break;
  }
  return { hits: out, full: !!used && (fullSet.has(used) || used === possMatch) };
}

/** Far away this is no match for a typed house number: farther than this from you means "no address like that near you". */
export const NO_ADDRESS_KM = 200;
export const NO_ADDRESS_NOTE = 'No address like that near you';

/** Text search with a position: see searchInner. A typed house number that exists only far away says so on the first result. */
export function search(db: DatabaseSync, q: string, near?: Near | null, limit = 6): Hit[] {
  const hits = searchInner(db, q, near, limit);
  if (near && hits.length && tokens(q).some((t) => /^\d+[a-z]?$/.test(t)) && hits[0].hn && hits[0].quality >= 2 && hits.every((h) => !h.streetOnly && (h.distKm ?? 0) > NO_ADDRESS_KM)) hits[0] = { ...hits[0], note: NO_ADDRESS_NOTE };
  return hits;
}

/** Same shape as Photon's answer, so the app and Caddy path stay as they are. */
export function toGeoJson(hits: Hit[]) {
  return {
    type: 'FeatureCollection',
    features: hits.map((h) => ({
      type: 'Feature',
      properties: {
        ...(h.name ? { name: h.name } : {}), ...(h.hn ? { housenumber: h.hn } : {}), ...(h.street ? { street: h.street } : {}),
        ...(h.locality ? { locality: h.locality } : {}), ...(h.city ? { city: h.city } : {}), ...(h.state ? { state: h.state } : {}),
        ...(h.postcode ? { postcode: h.postcode } : {}), ...(h.missingNumber ? { number_not_found: h.missingNumber } : {}), ...(h.note ? { note: h.note } : {}), osm_key: h.kind.split(':')[0], osm_value: h.kind.split(':')[1] ?? '', ...(h.distKm !== undefined ? { distance_m: Math.round(h.distKm * 1000) } : {}),
      },
      geometry: { type: 'Point', coordinates: [h.lon, h.lat] },
    })),
  };
}
