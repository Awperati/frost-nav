/** Seconds the server asked us to wait after a 429 (rate limit), or 0 for any other answer. */
export function retryAfterS(res: { status: number; headers: { get(n: string): string | null } }): number {
  if (res.status !== 429) return 0;
  const n = Number(res.headers.get('retry-after'));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 60) : 5;
}
