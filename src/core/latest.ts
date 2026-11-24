// Replies to typing and taps can arrive out of order on a weak signal: only the newest request may change the screen.
export class Latest {
  private n = 0;
  /** Call when a request starts; keep the number. */
  next(): number { return ++this.n; }
  /** True while no newer request has started since `id`. */
  isCurrent(id: number): boolean { return id === this.n; }
}
