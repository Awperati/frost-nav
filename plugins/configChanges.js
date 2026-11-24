// Changes the phone can make while the app is open that the app handles itself instead of being restarted (a restart loses the trip on the screen).
// Expo already lists keyboard, orientation, screen size and uiMode; these are the ones it leaves out: the font size, display size, language, layout direction, colour mode and bold text.
const EXTRA = ['fontScale', 'density', 'locale', 'layoutDirection', 'colorMode', 'fontWeightAdjustment'];

/** "a|b" -> "a|b|fontScale|..." with no repeats and the existing order kept. */
function addConfigChanges(current) {
  const have = (current || '').split('|').filter(Boolean);
  for (const x of EXTRA) if (!have.includes(x)) have.push(x);
  return have.join('|');
}
module.exports = { addConfigChanges, EXTRA };
