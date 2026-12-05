// Something stored on the phone is read once at start. A change asked for before the read is back waits for it,
// so a shared link opened at start cannot write an almost empty list over Home and Work.
// A read that fails or takes too long lets changes (and the screen) go ahead; a late read must then not overwrite
// a change that was already made (the route options use this so an old "on" cannot come back).
export const FIRST_LOAD_TIMEOUT_MS = 2000;

export function loadFirst<S>(
  load: () => Promise<S>,
  put: (s: S) => void,
  opts: { onReady?: () => void; timeoutMs?: number } = {},
): (change: () => void) => void {
  let settled = false, changed = false;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const finish = () => { if (settled) return; settled = true; opts.onReady?.(); release(); };
  const timer = opts.timeoutMs !== undefined ? setTimeout(finish, opts.timeoutMs) : undefined;
  load()
    .then((s) => { if (!changed) put(s); })
    .catch(() => {})
    .finally(() => { if (timer !== undefined) clearTimeout(timer); finish(); });
  return (change) => {
    gate.then(() => { changed = true; change(); });
  };
}
