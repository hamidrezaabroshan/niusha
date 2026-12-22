import assert from 'node:assert/strict';
import { test } from 'node:test';

test('Gemini keeps an incomplete caption on disconnect and flushes audio before a normal stop', async t => {
  const ref = value => ({ value });
  let socket;
  let trackStopped = false;
  const replace = (object, name, value) => {
    const previous = Object.getOwnPropertyDescriptor(object, name);
    Object.defineProperty(object, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(object, name, previous);
      else delete object[name];
    });
  };
  replace(globalThis, 'Vue', { ref, watch() {}, nextTick() {}, computed() {} });
  replace(globalThis, 'isSecureContext', true);
  replace(globalThis, 'location', new URL('http://localhost:8787'));
  const track = Object.assign(new EventTarget(), { stop() { trackStopped = true; } });
  replace(navigator, 'mediaDevices', {
    getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }),
  });
  replace(globalThis, 'AudioContext', class {
    state = 'running';
    audioWorklet = { addModule: async () => {} };
    resume = async () => {};
    close = async () => { this.state = 'closed'; };
    createMediaStreamSource = () => ({ connect() {} });
    createGain = () => ({ gain: {}, connect() {} });
  });
  replace(globalThis, 'AudioWorkletNode', class {
    port = new EventTarget();
    constructor() {
      this.port.postMessage = request => {
        assert.equal(request, 'flush');
        assert.equal(trackStopped, true);
        this.port.onmessage({ data: Uint8Array.of(1, 2) });
        this.port.dispatchEvent(new MessageEvent('message', { data: 'flushed' }));
      };
    }
    connect() {}
  });
  replace(globalThis, 'WebSocket', class {
    static OPEN = 1;
    readyState = 1;
    messages = [];
    constructor() { socket = this; }
    send(message) { this.messages.push(JSON.parse(message)); }
    close() { this.readyState = 3; }
    receive(message) { this.onmessage({ data: JSON.stringify(message) }); }
  });
  t.mock.method(globalThis, 'fetch', () => Response.json({ token: 'test-token', setup: {} }));
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = new Uint8Array(12);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('test-key'));
  replace(globalThis, 'indexedDB', {
    databases: async () => [{ name: 'coda-credentials' }],
    open() {
      const request = { result: {
        transaction() {
          const transaction = { objectStore: () => ({ get: () => ({ result: { key, iv, ciphertext } }) }) };
          queueMicrotask(() => transaction.oncomplete());
          return transaction;
        },
        close() {},
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  });

  const { useCaptions } = await import('../docs/captions.js');
  const finals = [];
  const session = useCaptions({
    mode: ref('gemini'), spoken: ref('en-US'), offlineStatus: ref(''),
    offlineBlocked: ref(false), keySaved: ref(true), addTurn: (_side, text) => finals.push(text),
    reserveTurn: () => 1, errorCode: error => error.message,
  });
  t.after(() => session.stopListening());
  await session.toggleListening();
  socket.receive({ setupComplete: {} });
  socket.receive({ serverContent: { interimInputTranscription: { text: 'Meet at five' } } });
  socket.receive({ goAway: { timeLeft: '10s' } });
  assert.equal(session.listeningNotice.value, 'gemini_ending');
  socket.onclose();
  assert.equal(session.listening.value, 'micOff');
  assert.equal(session.interim.value, 'Meet at five');
  assert.equal(session.listeningError.value, 'gemini_reconnect');
  assert.deepEqual(finals, []);

  trackStopped = false;
  await session.toggleListening();
  socket.receive({ setupComplete: {} });
  const stopping = session.toggleListening();
  assert.equal(trackStopped, true);
  await stopping;
  assert.equal(socket.messages[0].realtimeInput.audio.data, 'AQI=');
  assert.equal(socket.messages[1].realtimeInput.audioStreamEnd, true);
  socket.receive({ serverContent: { inputTranscription: { text: 'Meet at six.' } } });
  assert.deepEqual(finals, ['Meet at six.']);
  assert.equal(session.listening.value, 'micOff');
});
