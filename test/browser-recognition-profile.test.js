import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserRecognitionProfile } from '../docs/browser-recognition-profile.js';

test('only desktop Chrome uses the dedicated audio track', () => {
  const mediaDevices = { getUserMedia() {} };
  const brands = [{ brand: 'Google Chrome', version: '146' }];
  for (const [platform, expectedOS] of [
    ['Windows', 'windows'], ['macOS', 'macos'], ['Linux', 'linux'], ['Chrome OS', 'chromeos'],
  ]) {
    const profile = browserRecognitionProfile({ mediaDevices, userAgentData: { brands, platform } });
    assert.equal(profile.os, expectedOS);
    assert.equal(profile.family, 'chrome');
    assert.equal(profile.useAudioTrack, true);
    assert.equal(profile.continuous, true);
  }
  const android = browserRecognitionProfile({ mediaDevices, userAgentData: { brands, platform: 'Android', mobile: false } });
  assert.equal(android.useAudioTrack, false);
  assert.equal(android.continuous, false);
  assert.equal(android.retryServiceErrors, false);
  const newerAndroidChrome = browserRecognitionProfile({
    mediaDevices, userAgentData: { brands: [{ brand: 'Google Chrome', version: '158' }], platform: 'Android', mobile: true },
  });
  assert.equal(newerAndroidChrome.continuous, true);
  assert.equal(newerAndroidChrome.useAudioTrack, false);
  assert.equal(newerAndroidChrome.retryServiceErrors, false);
  const edge = browserRecognitionProfile({
    mediaDevices, userAgent: 'Windows NT; Chrome/146.0 Edg/146.0',
    userAgentData: { brands: [{ brand: 'Microsoft Edge', version: '146' }], platform: 'Windows' },
  });
  assert.equal(edge.useAudioTrack, false);
  assert.equal(edge.serviceError, 'recognition_edge');
});

test('Safari on a desktop-style iPad stays on the iOS recognition path', () => {
  const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/26.0 Safari/605.1.15';
  const ipad = browserRecognitionProfile({ userAgent, platform: 'MacIntel', maxTouchPoints: 5 });
  assert.equal(ipad.os, 'ios');
  assert.equal(ipad.family, 'safari');
  assert.equal(ipad.continuous, false);
  assert.equal(ipad.serviceError, 'recognition_ios');
  const mac = browserRecognitionProfile({ userAgent, platform: 'MacIntel', maxTouchPoints: 0 });
  assert.equal(mac.os, 'macos');
  assert.equal(mac.continuous, true);
  assert.equal(mac.serviceError, 'recognition_safari');
});
