// Microphone access shared by the caption modes.

export async function openMicrophone(signal, audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true }) {
  signal.throwIfAborted();
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('mic_missing');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    if (signal.aborted) {
      for (const track of stream.getTracks()) track.stop();
      signal.throwIfAborted();
    }
    return stream;
  } catch (error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') throw new Error('mic_permission');
    if (error.name === 'NotFoundError' || error.name === 'NotReadableError') throw new Error('mic_missing');
    throw error;
  }
}

// Show local microphone activity before the recognizer has words. Loudness alone
// cannot identify speech, so this feeds the separate sound-detected status.
export function monitorMicrophone(onActivity) {
  let floor = 0.003;
  let loudSamples = 0;
  let quietSamples = 0;
  let active = false;
  return pcm => {
    if (!onActivity || !pcm.byteLength) return;
    const count = pcm.byteLength / 2;
    let sum = 0;
    let squares = 0;
    for (let offset = 0; offset < pcm.byteLength; offset += 2) {
      const sample = pcm.getInt16(offset, true) / 32768;
      sum += sample;
      squares += sample * sample;
    }
    const level = Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2));
    const loud = level > Math.max(0.012, floor * 3);
    loudSamples = loud ? loudSamples + count : 0;
    quietSamples = loud ? 0 : quietSamples + count;
    if (!active && !loud) floor = floor * 0.95 + level * 0.05;
    const next = active ? quietSamples < 9600 : loudSamples >= 3200;
    if (next !== active) onActivity(active = next);
  };
}

// Keep the worklet connected until it posts its last samples and acknowledges the flush.
export function flushMicrophone(worklet, signal) {
  const { port } = worklet;
  return new Promise(resolve => {
    function finish() {
      clearTimeout(timer);
      port.removeEventListener('message', acknowledge);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    function acknowledge({ data }) {
      if (data === 'flushed') finish();
    }
    const timer = setTimeout(finish, 250);
    port.addEventListener('message', acknowledge);
    signal.addEventListener('abort', finish, { once: true });
    port.postMessage('flush');
  });
}
