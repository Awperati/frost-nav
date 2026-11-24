// A dead login in the middle of a trip must not throw you out of the trip: the route and the GPS keep working, you sign in again after it.
export class SignInGate {
  private trip = false;
  private later = false;
  /** A trip started or ended (a route is on the screen or not). */
  setTrip(on: boolean): void { this.trip = on; }
  /** The login is dead. 'now': go to the sign-in screen. 'later': keep navigating, sign in after the trip. */
  request(): 'now' | 'later' { if (this.trip) { this.later = true; return 'later'; } return 'now'; }
  /** The trip is over: true when the sign-in screen is due now. */
  tripEnded(): boolean { const due = this.later; this.later = false; return due; }
}
export const SIGN_IN_LATER_MESSAGE = 'Your login has ended. Sign in again after this trip.';
