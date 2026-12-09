// Browser and OS checks only choose a recognition strategy. The constructor and its
// runtime errors still determine whether the device can actually recognize speech.
export function browserRecognitionProfile(navigator = globalThis.navigator) {
  const agent = navigator?.userAgent ?? '';
  const hints = navigator?.userAgentData;
  const platform = hints?.platform || navigator?.platform || '';
  const platformHint = hints?.platform || agent || platform;
  const os = /Android/i.test(platformHint) ? 'android'
    : /iPhone|iPad|iPod|^iOS/i.test(platformHint)
      || (platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'ios'
    : /CrOS|Chrome OS/i.test(platformHint) ? 'chromeos'
    : /Win/i.test(platformHint) ? 'windows'
    : /Mac/i.test(platformHint) ? 'macos'
    : /Linux/i.test(platformHint) ? 'linux' : 'unknown';
  const chrome = hints?.brands?.find(({ brand }) => brand === 'Google Chrome');
  const family = /Edg(?:A|iOS)?\//i.test(agent)
      || hints?.brands?.some(({ brand }) => brand === 'Microsoft Edge') ? 'edge'
    : /Firefox\/|FxiOS\//i.test(agent) ? 'firefox'
    : chrome || /CriOS\//i.test(agent) ? 'chrome'
    : /Version\/.*Safari\//i.test(agent) ? 'safari' : 'other';
  const chromeVersion = Number.parseInt(chrome?.version, 10);
  const desktop = os !== 'android' && os !== 'ios' && !hints?.mobile;
  // Chrome 158 on Android can deliver multiple final captions in one microphone session.
  const continuous = desktop || (os === 'android' && family === 'chrome' && chromeVersion >= 158);

  return {
    os,
    family,
    continuous,
    // Keep the explicit live track on the desktop Chrome versions using this capture path.
    useAudioTrack: desktop && family === 'chrome' && chromeVersion >= 135
      && Boolean(navigator?.mediaDevices?.getUserMedia),
    retryServiceErrors: os !== 'android',
    serviceError: os === 'ios' ? 'recognition_ios'
      : family === 'safari' && os === 'macos' ? 'recognition_safari'
      : family === 'edge' && (os === 'windows' || os === 'macos') ? 'recognition_edge'
      : 'recognition_service',
  };
}
