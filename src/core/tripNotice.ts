// The one ongoing notification a trip shows (and keeps the GPS alive with the screen off): where to, and the next turn with its distance.
import type { Maneuver } from './valhalla';
import { arrivalAhead } from './guidance';

/** Distance as the notification shows it: the nearer, the finer (so it does not change on every fix). */
export function noticeDistance(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  if (m >= 200) return `${Math.round(m / 50) * 50} m`;
  return `${Math.max(10, Math.round(m / 10) * 10)} m`;
}

export function noticeText(destLabel: string | undefined, next: Pick<Maneuver, 'text'> & Partial<Pick<Maneuver, 'type'>> | null, distToNextM: number | null): { title: string; text: string } {
  const title = destLabel ? `To ${destLabel}`.slice(0, 60) : 'Frost Nav trip';
  const text = next && distToNextM !== null ? (next.type !== undefined && arrivalAhead({ type: next.type }, distToNextM) ? `Destination in ${noticeDistance(distToNextM)}` : `${noticeDistance(distToNextM)} · ${next.text.replace(/\.$/, '')}`) : next ? next.text : 'Trip on';
  return { title, text };
}

/** Lets a changed notification through at most once every few seconds (the system limits notification updates, and it saves battery). */
export class NoticeThrottle {
  private last = 0; private key = '';
  constructor(private minGapMs = 4000) {}
  shouldSend(now: number, key: string): boolean {
    if (key === this.key) return false;
    if (this.key !== '' && now - this.last < this.minGapMs) return false;
    this.key = key; this.last = now; return true;
  }
  reset(): void { this.last = 0; this.key = ''; }
}
