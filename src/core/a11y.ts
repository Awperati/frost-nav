// Words and checks for screen readers (TalkBack) and for reading the screen in daylight. Pure, so they are tested.

/** WCAG contrast ratio between two #rrggbb colours: 1 (none) to 21. Normal text needs 4.5, large text and icons 3. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.replace('#', ''), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const modeLabel = (mode: string) => `${cap(mode)} mode`;
export const loopLabel = (m: number) => (m >= 1000 ? `${m / 1000} kilometre loop` : `${m} metre loop`);
export const northLabel = (northUp: boolean) => (northUp ? 'North is up, tap to turn the map with you' : 'Map turns with you, tap for north up');
export const voiceLabel = (muted: boolean) => (muted ? 'Voice off, tap to turn on' : 'Voice on, tap to mute');
/** One spoken line for a search result row: name, then the rest, then how far. */
export const resultLabel = (title: string, subtitle?: string, dist?: string) => [title, subtitle, dist ? `${dist} away` : ''].filter(Boolean).join(', ');
/** The speed sign as one spoken line; no limit known means no claim about it. */
export function speedSignLabel(limitKph: number | null, speedKph: number, over: boolean): string {
  const you = `You are doing ${speedKph} kilometres an hour`;
  if (limitKph === null) return `Speed limit unknown. ${you}.`;
  return `Speed limit ${limitKph}. ${you}${over ? ', over the limit' : ''}.`;
}

/** The smallest a tap target should be, in dp (Android and WCAG 2.5.8 guidance). */
export const TOUCH_MIN_DP = 48;

/**
 * What a screen reader says about the next turn. The distance is rounded into a few bands, so the words change only when a band is crossed:
 * the line is a live region, and a number that changed every second would be read out every second.
 */
export function turnDistanceBand(m: number): string {
  if (m < 50) return 'now';
  if (m < 100) return '50 metres';
  if (m < 200) return '100 metres';
  if (m < 300) return '200 metres';
  if (m < 500) return '300 metres';
  if (m < 1000) return '500 metres';
  const km = Math.round(m / 500) / 2; // 1, 1.5, 2 ...
  return `${km} ${km === 1 ? 'kilometre' : 'kilometres'}`;
}
export function turnLabel(distToNextM: number, remainingM: number, toDestination = false): string {
  const band = turnDistanceBand(distToNextM), left = remainingM >= 10000 ? Math.round(remainingM / 1000) : Math.round(remainingM / 500) / 2;
  return `${band === 'now' ? (toDestination ? 'The destination is here' : 'The turn is now') : `${band} to the ${toDestination ? 'destination' : 'next turn'}`}, ${left} ${left === 1 ? 'kilometre' : 'kilometres'} left`;
}
