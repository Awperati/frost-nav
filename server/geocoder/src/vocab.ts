// Spelling help: the words that appear in the database (with how many places use each), so a mistyped word can be swapped for the real one.
// Built on the PC next to the db:   node src/vocab.ts geocode.db vocab.txt      (one "word<TAB>count" per line)
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export interface Vocab { count: Map<string, number>; byLen: Map<number, string[]> }

export function makeVocab(entries: Iterable<[string, number]>): Vocab {
  const count = new Map<string, number>(), byLen = new Map<number, string[]>();
  for (const [w, n] of entries) {
    count.set(w, n);
    const l = byLen.get(w.length); if (l) l.push(w); else byLen.set(w.length, [w]);
  }
  return { count, byLen };
}
export function loadVocab(path: string): Vocab {
  const out: [string, number][] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) { const [w, n] = line.split('\t'); if (w && n) out.push([w, Number(n)]); }
  return makeVocab(out);
}
/** Optimal-string-alignment distance (a swap of two letters is one edit), giving up above `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const m = a.length, n = b.length;
  let prev2: number[] = [], prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    let min = i;
    for (let j = 1; j <= n; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v); if (v < min) min = v;
    }
    if (min > max) return max + 1;
    prev2 = prev; prev = cur;
  }
  return prev[n];
}
/** The real word a typed word was most likely meant to be, or null. Words that are common enough already are left alone. */
export function nearestWord(v: Vocab, w: string): string | null {
  if (w.length < 4 || !/^\p{L}+$/u.test(w)) return null;
  const own = v.count.get(w) ?? 0;
  const max = w.length >= 8 ? 2 : 1;
  let best: string | null = null, bd = max + 1, bn = 0;
  for (let l = w.length - max; l <= w.length + max; l++) {
    for (const c of v.byLen.get(l) ?? []) {
      if (c === w) continue;
      const d = editDistance(w, c, bd);
      if (d > max) continue;
      const n = v.count.get(c)!;
      if (d < bd || (d === bd && n > bn)) { best = c; bd = d; bn = n; }
    }
  }
  return best && bn >= Math.max(3, own * 8) ? best : null;
}

function main() {
  const [dbPath, out] = process.argv.slice(2);
  if (!dbPath || !out) { console.error('usage: vocab.ts <geocode.db> <vocab.txt>'); process.exit(1); }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("CREATE VIRTUAL TABLE temp.v USING fts5vocab(main, fts, 'row')");
  const lines: string[] = [];
  for (const r of db.prepare('SELECT term, doc FROM temp.v WHERE doc >= 4').iterate() as Iterable<any>) {
    if (/^\p{L}{3,24}$/u.test(r.term)) lines.push(`${r.term}\t${r.doc}`);
  }
  writeFileSync(out, lines.join('\n'));
  console.log(`${lines.length} words`);
}
if (process.argv[1]?.endsWith('vocab.ts')) main();
