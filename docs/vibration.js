// Vibrates when someone starts speaking after a quiet spell, and when captions stop by mistake.
const QUIET_MS = 5000;
const SPEECH_PATTERN = [200];
const STOPPED_PATTERN = [400, 150, 400];

// Desktop browsers accept vibrate() without having a motor. Safari does not have it at all.
export const canVibrate = () => typeof navigator.vibrate === 'function' && navigator.maxTouchPoints > 0;

export function useVibration(enabled) {
  let lastSpeech = -Infinity;
  const vibrate = pattern => { if (enabled.value && canVibrate()) navigator.vibrate(pattern); };

  return {
    // Short pauses between sentences stay silent, so the phone does not buzz all the time.
    speechChanged(status, previous) {
      const now = Date.now();
      if (previous === 'speakingNow') lastSpeech = now;
      if (status === 'speakingNow' && now - lastSpeech >= QUIET_MS) vibrate(SPEECH_PATTERN);
    },
    captionsStopped() { vibrate(STOPPED_PATTERN); },
    preview() { vibrate(SPEECH_PATTERN); },
  };
}
