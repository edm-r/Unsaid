const { AndroidConfig, withAndroidManifest, withInfoPlist } = require('expo/config-plugins');

module.exports = function withUnsaidVoice(config, options = {}) {
  const origin = new URL(options.apiOrigin ?? process.env.EXPO_PUBLIC_API_URL ?? 'https://13.62.247.76');
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') {
    throw new Error('VOICE_HTTPS_API_ORIGIN_REQUIRED');
  }
  config = withInfoPlist(config, (mod) => {
    mod.modResults.NSMicrophoneUsageDescription = 'Unsaid utilise le microphone lorsque tu maintiens le bouton pour envoyer un vocal.';
    mod.modResults.UnsaidVoiceAPIOrigin = origin.origin;
    return mod;
  });
  return withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    const entries = application['meta-data'] ?? [];
    application['meta-data'] = entries.filter((item) => item.$?.['android:name'] !== 'com.merh.unsaid.VOICE_API_ORIGIN');
    application['meta-data'].push({ $: { 'android:name': 'com.merh.unsaid.VOICE_API_ORIGIN', 'android:value': origin.origin } });
    return mod;
  });
};
