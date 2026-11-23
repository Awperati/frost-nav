// The Flash look: dark navy with ice blue. Colours follow the Frost suite palette (Frost Technology/branding/PALETTE.md),
// unless the owner changes it. The courier app copies this file and src/screens/ui.tsx as they are (docs/theme.md).

/** Colours. Text on navy is ice; text on an ice-blue button is navy. */
export const c = {
  navy: '#0a1a28', // screen background
  navyTop: '#102a40', // input background
  panel: '#173a57', // cards, borders
  ice: '#f2fbff', // main text
  iceDeep: '#6cc2f2', // primary button, selected choice
  iceLine: '#8fd6ff', // labels, quiet button text
  muted: '#c3d8e8', // body text
  error: '#ff9aa8',
  ok: '#8be0b0',
  placeholder: '#7f9bb2',
} as const;

/** Spacing in px. Screens use pad with gap between blocks; cards use cardPad with cardGap. */
export const space = { pad: 20, gap: 14, bottom: 48, cardPad: 14, cardGap: 6, choiceGap: 8, fieldGap: 6 } as const;

/** Corner radii in px. */
export const radius = { input: 10, button: 12, card: 14, pill: 999 } as const;

/** Type scale: size, line height and weight. */
export const font = {
  h1: { fontSize: 26, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 21 },
  label: { fontSize: 13 },
  input: { fontSize: 17 },
  button: { fontSize: 16, fontWeight: '700' },
  choice: { fontSize: 14 },
} as const;

/** A disabled button or choice is drawn at this opacity and ignores presses. */
export const disabledOpacity = 0.45;
