/** The saved "voice muted" choice is stored as the text "1" (muted); anything else, or nothing, means voice on. */
export const parseMuted = (v: string | null | undefined): boolean => v === '1';
export const mutedValue = (muted: boolean): string => (muted ? '1' : '0');
