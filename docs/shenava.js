import { flushMicrophone, monitorMicrophone, openMicrophone } from './microphone.js';

export async function shenavaCaptions(callbacks, signal) {
  const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AudioEngine || !globalThis.AudioWorkletNode) {
    throw new Error('mic_missing');
  }
  const context = new AudioEngine();
  let stream;
  let worklet;
  let worker;
  let queuedSamples = 0;
  let finishing = false;
  let finishTimer;
  const monitor = monitorMicrophone(callbacks.sound);
  function closeMic() {
    stream?.getTracks().forEach(track => track.stop());
    if (worklet) worklet.port.onmessage = null;
    if (context.state !== 'closed') context.close().catch(() => {});
  }
  function stop() {
    clearTimeout(finishTimer);
    worker?.terminate();
    closeMic();
  }
  function wordsText(words) {
    return words.map((word, index) => (index && !word.join ? ' ' : '') + word.text).join('');
  }

  signal.addEventListener('abort', stop, { once: true });
  // Resume within the click that starts listening.
  const resumed = context.resume();
  resumed.catch(() => {});
  try {
    callbacks.connecting('micRequesting');
    stream = await openMicrophone(signal);
    signal.throwIfAborted();
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => { if (!signal.aborted) callbacks.error('mic_missing'); });
    }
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
      worker.onmessage = ({ data }) => finish(data.ready ? null : new Error(data.error));
      worker.onerror = () => finish(new Error('shenava_unavailable'));
      worker.postMessage({ load: true });
    });
    signal.throwIfAborted();
    worker.onmessage = ({ data }) => {
      if (signal.aborted) return;
      if (data.error) callbacks.error(data.error);
      else {
        queuedSamples -= data.consumed ?? 0;
        for (const event of data.events) {
          if (event.type === 'commit') {
            callbacks.final(wordsText(event.words));
            callbacks.interim('');
          } else if (event.type === 'partial') {
            callbacks.interim(wordsText([...event.open, ...event.tail]));
          }
        }
        if (data.ended) callbacks.ended();
      }
    };
    worker.onerror = () => { if (!signal.aborted) callbacks.error('shenava_unavailable'); };
    await resumed;
    await context.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
    signal.throwIfAborted();
    const source = context.createMediaStreamSource(stream);
    worklet = new AudioWorkletNode(context, 'niusha-mic', { channelCount: 1 });
    const silence = context.createGain();
    silence.gain.value = 0;
    worklet.port.onmessage = ({ data }) => {
      if (signal.aborted || data === 'flushed') return;
      const pcm = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (!finishing) monitor(pcm);
      const count = pcm.byteLength / 2;
      queuedSamples += count;
      if (queuedSamples > 16000 * 120) return callbacks.error('shenava_slow');
      const samples = new Float32Array(count);
      for (let index = 0; index < count; index++) samples[index] = pcm.getInt16(index * 2, true) / 32768;
      worker.postMessage({ samples }, [samples.buffer]);
    };
    source.connect(worklet);
    worklet.connect(silence).connect(context.destination);
    callbacks.ready();
    return async () => {
      if (finishing || signal.aborted) return;
      finishing = true;
      stream.getTracks().forEach(track => track.stop());
      await flushMicrophone(worklet, signal);
      if (signal.aborted) return;
      closeMic();
      finishTimer = setTimeout(() => callbacks.error('shenava_slow'), 30000);
      worker.postMessage({ finish: true });
    };
  } catch (error) {
    stop();
    throw error;
  }
}
