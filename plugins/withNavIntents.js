// Adds the Android intent filters other apps use to hand us a destination:
// geo:, google.navigation:, the Share sheet (text/plain) and our own frostnav:// link (the scheme itself is added by Expo).
// It deliberately does NOT claim another app's own scheme (no waze://).
const { withAndroidManifest } = require('expo/config-plugins');

const filter = (datas) => ({
  action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
  category: [
    { $: { 'android:name': 'android.intent.category.DEFAULT' } },
    { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
  ],
  data: datas,
});

module.exports = (config) =>
  withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application[0];
    const main = app.activity.find((a) => a.$['android:name'] === '.MainActivity');
    main['intent-filter'] = main['intent-filter'] || [];
    main['intent-filter'].push(
      filter([{ $: { 'android:scheme': 'geo' } }]),
      filter([{ $: { 'android:scheme': 'google.navigation' } }]),
      {
        action: [{ $: { 'android:name': 'android.intent.action.SEND' } }],
        category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
        data: [{ $: { 'android:mimeType': 'text/plain' } }],
      }
    );
    return cfg;
  });
