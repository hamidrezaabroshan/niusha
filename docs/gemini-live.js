// Gemini Live captions: streams microphone audio to Gemini over a WebSocket.
import { geminiRequest } from './gemini.js';
import { flushMicrophone, monitorMicrophone, openMicrophone } from './microphone.js';

const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
const LIVE_SOCKET = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

export async function geminiCaptions(language, callbacks, signal) {
  if (!AudioEngine) throw new Error('mic_missing');
  const context = new AudioEngine();
  let stream;
  let socket;
  let timeout;
  let worklet;
  let streaming = false;
  let audioEnded = false;
  let finishing = false;
  let finishTimer;
  let pending = '';
  let endingSoon = false;
  const monitor = monitorMicrophone(callbacks.sound);
  function releaseMicrophone() {
    stream?.getTracks().forEach(track => track.stop());
    if (worklet) worklet.port.onmessage = null;
    if (context.state !== 'closed') context.close().catch(() => {});
  }
  function stop() {
    clearTimeout(timeout);
    clearTimeout(finishTimer);
    releaseMicrophone();
    socket?.close();
  }
  function finished() {
    if (signal.aborted) return;
    clearTimeout(finishTimer);
    // Keep words Gemini had not finalized when the stream closed.
    if (pending) callbacks.final(pending);
    pending = '';
    callbacks.interim('');
    callbacks.ended();
  }
  function fail(code = endingSoon ? 'gemini_reconnect' : 'gemini_unavailable') {
    if (!signal.aborted) callbacks.error(code, pending);
  }
  signal.addEventListener('abort', stop, { once: true });
  // Resume while the user's click still authorizes audio on browsers with autoplay restrictions.
  const resumed = context.resume();
  resumed.catch(() => {});
  try {
    callbacks.connecting('micRequesting');
    stream = await openMicrophone(signal);
    signal.throwIfAborted();
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => fail('mic_missing'));
    }
    await resumed;
    await context.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
    signal.throwIfAborted();
    const { token, setup } = await geminiRequest('live-token', { language }, signal);
    signal.throwIfAborted();
    const source = context.createMediaStreamSource(stream);
    worklet = new AudioWorkletNode(context, 'niusha-mic', { channelCount: 1 });
    const silence = context.createGain();
    silence.gain.value = 0;
    silence.connect(context.destination);

    const url = new URL(LIVE_SOCKET);
    url.searchParams.set('access_token', token);
    socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    timeout = setTimeout(() => { if (!finishing) fail(); }, 15_000);
    socket.onopen = () => socket.send(JSON.stringify({ setup }));
    socket.onmessage = event => {
      if (signal.aborted) return;
      try {
        const message = JSON.parse(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data));
        if (message.setupComplete && !streaming && !finishing) {
          clearTimeout(timeout);
          worklet.port.onmessage = ({ data }) => {
            if (signal.aborted || data === 'flushed' || socket.readyState !== WebSocket.OPEN) return;
            if (!finishing) monitor(new DataView(data.buffer, data.byteOffset, data.byteLength));
            if (socket.bufferedAmount > 128_000) {
              fail();
              return;
            }
            const encoded = btoa(String.fromCharCode(...data));
            socket.send(JSON.stringify({ realtimeInput: { audio: { data: encoded, mimeType: 'audio/pcm;rate=16000' } } }));
          };
          source.connect(worklet);
          worklet.connect(silence);
          streaming = true;
          callbacks.ready();
        }
        if (message.goAway && !finishing) {
          endingSoon = true;
          callbacks.notice('gemini_ending');
        }
        const content = message.serverContent;
        if (!content) return;
        const final = content.inputTranscription;
        const interim = content.interimInputTranscription;
        const detected = final?.languageCode ?? final?.detectedLanguageCode
          ?? interim?.languageCode ?? interim?.detectedLanguageCode;
        if (detected) callbacks.detected(detected);
        if (typeof final?.text === 'string') {
          callbacks.final(final.text);
          callbacks.interim('');
          pending = '';
        }
        if (typeof interim?.text === 'string') {
          pending = interim.text.trim();
          callbacks.interim(interim.text);
        }
        if (audioEnded && typeof final?.text === 'string' && !pending) finished();
      } catch {
        if (finishing) finished();
        else fail();
      }
    };
    socket.onclose = socket.onerror = () => {
      if (signal.aborted) return;
      if (finishing) finished();
      else fail();
    };
  } catch (error) {
    stop();
    throw error;
  }

  // Stop capture, then give Gemini a moment to transcribe the audio it already received.
  return async () => {
    if (finishing || signal.aborted) return;
    finishing = true;
    stream.getTracks().forEach(track => track.stop());
    if (streaming) await flushMicrophone(worklet, signal);
    if (signal.aborted) return;
    releaseMicrophone();
    if (!streaming || socket.readyState !== WebSocket.OPEN) {
      finished();
      return;
    }
    audioEnded = true;
    socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    finishTimer = setTimeout(finished, pending ? 3000 : 1000);
  };
}
