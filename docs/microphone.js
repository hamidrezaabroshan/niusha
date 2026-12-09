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
