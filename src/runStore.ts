// Runs and weight live on the phone only. The newest 30 runs keep their full record in the phone's secure store (one key each, plus a short index).
// Every run ever also keeps one small summary row in a file, so the lifetime totals and personal bests survive the 30-run limit. Nothing is sent anywhere.
// The rules are in core/runStorage.ts and core/runStats.ts.
import * as SecureStore from 'expo-secure-store';
import { Directory, File, Paths } from 'expo-file-system';
import type { RunRecord, RunSnapshot } from './core/run';
import { clearActiveFrom, deleteRunFrom, loadActiveFrom, loadRunsFrom, loadWeightFrom, saveActiveTo, saveRunTo, saveWeightTo, type KV } from './core/runStorage';
import { loadRows, rowOf, type Row } from './core/runStats';

const secure: KV = { get: (k) => SecureStore.getItemAsync(k), set: (k, v) => SecureStore.setItemAsync(k, v), del: (k) => SecureStore.deleteItemAsync(k) };
const dir = new Directory(Paths.document, 'frostnav-runs');
const fileOf = (k: string) => new File(dir, `${encodeURIComponent(k)}.json`);
/** Files in the app's own document folder. A write goes to a temporary file first and then replaces the real one, so a kill never leaves half a file. */
const files: KV = {
  get: async (k) => { const f = fileOf(k); return f.exists ? await f.text() : null; },
  set: async (k, v) => { dir.create({ idempotent: true, intermediates: true }); const tmp = new File(dir, `${encodeURIComponent(k)}.tmp`); await tmp.write(v); await tmp.move(fileOf(k), { overwrite: true }); },
  del: async (k) => { const f = fileOf(k); if (f.exists) f.delete(); },
};
/** The newest 30 runs in full, and a summary row for every run ever (if the file store is not working, just the rows of the 30). */
export async function loadRuns(): Promise<{ runs: RunRecord[]; rows: Row[] }> { const runs = await loadRunsFrom(secure, undefined, files); return { runs, rows: (await loadRows(files)) ?? runs.map(rowOf) }; }
export const saveRun = (r: RunRecord) => saveRunTo(secure, r, files);
export const deleteRun = (id: string) => deleteRunFrom(secure, id, files);
export const loadWeight = () => loadWeightFrom(secure);
export const saveWeight = (kg: number | null) => saveWeightTo(secure, kg);
export const loadActiveRun = () => loadActiveFrom(secure);
export const saveActiveRun = (s: RunSnapshot) => saveActiveTo(secure, s);
export const clearActiveRun = () => clearActiveFrom(secure);
