// The published graph consumes 16 kHz audio through the existing PCM worklet.
const SAMPLE_RATE = 16_000;
const UPDATE = SAMPLE_RATE * 0.8;
const PAUSE = SAMPLE_RATE * 1.3;
const LINE = SAMPLE_RATE * 9.6;
const LOOKAHEAD = SAMPLE_RATE * 1.6;
const CONTEXT = SAMPLE_RATE * 2.4;
const STEP = SAMPLE_RATE * 0.08;

export async function shenavaCaptions(callbacks, signal) {
  const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!navigator.mediaDevices?.getUserMedia || !AudioEngine || !globalThis.AudioWorkletNode) {
    throw new Error('mic_missing');
  }
  const context = new AudioEngine();
  const audio = new Float32Array(SAMPLE_RATE * 19.2);
  let stream;
  let worklet;
  let worker;
  let length = 0;
  let lastVoice = 0;
  let lineStart = 0;
  let lastRequest = 0;
  let pending;
  function stop() {
    worker?.terminate();
    stream?.getTracks().forEach(track => track.stop());
    if (worklet) worklet.port.onmessage = null;
    if (context.state !== 'closed') context.close().catch(() => {});
  }
  function discard(count) {
    audio.copyWithin(0, count, length);
    length -= count;
    lastVoice = Math.max(0, lastVoice - count);
    lastRequest = Math.max(0, lastRequest - count);
  }
  function decode() {
    if (pending || !lastVoice) return;
    const pauseAt = lastVoice + PAUSE;
    const splitAt = lineStart + LINE;
    const splitReady = length >= splitAt + LOOKAHEAD;
    const pauseReady = length >= pauseAt;
    const end = Math.min(length, pauseAt, splitAt + LOOKAHEAD);
    if (!pauseReady && !splitReady && end - lastRequest < UPDATE) return;
    const complete = pauseReady && pauseAt <= splitAt + LOOKAHEAD;
    pending = { end, splitAt: !complete && splitReady ? splitAt : null, complete };
    lastRequest = end;
    const samples = audio.slice(0, end);
    worker.postMessage({ samples }, [samples.buffer]);
  }
  function receive(words) {
    const { end, splitAt, complete } = pending;
    pending = undefined;
    const line = words.filter(word => word.sample >= lineStart);
    if (complete) {
      callbacks.final(line.map(word => word.text).join(' '));
      callbacks.interim('');
      discard(lastVoice > end ? end : length);
      lineStart = 0;
      lastRequest = 0;
    } else if (splitAt !== null) {
      const next = line.findIndex(word => word.sample >= splitAt);
      const boundary = next < 0 ? splitAt : line[next].sample - STEP / 2;
      const finished = next < 0 ? line : line.slice(0, next);
      callbacks.final(finished.map(word => word.text).join(' '));
      callbacks.interim(next < 0 ? '' : line.slice(next).map(word => word.text).join(' '));
      const trim = Math.max(0, Math.floor((boundary - CONTEXT) / STEP) * STEP);
      discard(trim);
      lineStart = boundary - trim;
    } else {
      callbacks.interim(line.map(word => word.text).join(' '));
    }
    decode();
  }

  signal.addEventListener('abort', stop, { once: true });
  // Resume within the click that starts listening. Open the microphone after model setup.
  const resumed = context.resume();
  resumed.catch(() => {});
  try {
    signal.throwIfAborted();
    callbacks.connecting('shenavaLoading');
    worker = new Worker(new URL('./shenava-worker.js', import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      function finish(error) {
        signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve();
      }
      worker.onmessage = ({ data }) => finish(data.ready ? null : new Error('shenava_unavailable'));
      worker.onerror = () => finish(new Error('shenava_unavailable'));
      worker.postMessage({ load: true });
    });
    signal.throwIfAborted();
    worker.onmessage = ({ data }) => {
      if (signal.aborted) return;
      if (data.error) callbacks.error('shenava_unavailable');
      else receive(data.words);
    };
    worker.onerror = () => { if (!signal.aborted) callbacks.error('shenava_unavailable'); };
    callbacks.connecting();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    signal.throwIfAborted();
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => { if (!signal.aborted) callbacks.error('mic_missing'); });
    }
    await resumed;
    await context.audioWorklet.addModule(new URL('./microphone.js', import.meta.url));
    signal.throwIfAborted();
    const source = context.createMediaStreamSource(stream);
    worklet = new AudioWorkletNode(context, 'niusha-mic', { channelCount: 1 });
    const silence = context.createGain();
    silence.gain.value = 0;
    worklet.port.onmessage = ({ data }) => {
      if (signal.aborted) return;
      const pcm = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const count = pcm.byteLength / 2;
      if (length + count > audio.length) {
        callbacks.error('shenava_slow');
        return;
      }
      let energy = 0;
      for (let index = 0; index < count; index++) {
        const sample = pcm.getInt16(index * 2, true) / 32768;
        audio[length + index] = sample;
        energy += sample * sample;
      }
      length += count;
      if (energy / count >= 0.000025) lastVoice = length;
      // Keep one quiet chunk before the first voiced chunk.
      if (!lastVoice && length > count) discard(length - count);
      decode();
    };
    source.connect(worklet);
    worklet.connect(silence).connect(context.destination);
    callbacks.ready();
  } catch (error) {
    stop();
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') throw new Error('mic_permission');
    if (error.name === 'NotFoundError' || error.name === 'NotReadableError') throw new Error('mic_missing');
    throw error;
  }
}
