// Something stored on the phone is read once at start. A change asked for before the read is back waits for it,
// so a shared link opened at start cannot write an almost empty list over Home and Work.
export function loadFirst<S>(load: () => Promise<S>, put: (s: S) => void): (change: () => void) => void {
  const ready = load().then(put).catch(() => {}); // a failed read must not hold changes back for ever
  return (change) => { ready.then(change); };
}
