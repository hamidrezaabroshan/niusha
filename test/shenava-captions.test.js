import test from 'node:test';
import assert from 'node:assert/strict';
import { shenavaCaptions } from '../docs/shenava.js';

test('Rizeh streams each chunk once and drains committed words on stop', async t => {
  let port;
  let worker;
  const samples = [];
  let finishRequested = false;
  const replace = (object, name, value) => {
    const original = Object.getOwnPropertyDescriptor(object, name);
    Object.defineProperty(object, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(object, name, original);
      else delete object[name];
    });
  };
  replace(navigator, 'mediaDevices', {
    getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }),
  });
  replace(globalThis, 'AudioContext', class {
    audioWorklet = { addModule: async () => {} };
    resume = async () => {};
    close = async () => {};
    createMediaStreamSource = () => ({ connect() {} });
    createGain = () => ({ gain: {}, connect() {} });
  });
  replace(globalThis, 'AudioWorkletNode', class {
    constructor() {
      this.port = port = new EventTarget();
      port.postMessage = request => {
        assert.equal(request, 'flush');
        port.onmessage({ data: new Uint8Array(new Int16Array(200).fill(751).buffer) });
        port.dispatchEvent(new MessageEvent('message', { data: 'flushed' }));
      };
    }
    connect(node) { return node; }
  });
  replace(globalThis, 'Worker', class {
    constructor() { worker = this; }
    postMessage(message) {
      if (message.load) this.onmessage({ data: { ready: true } });
      else if (message.finish) finishRequested = true;
      else samples.push(message.samples);
    }
    terminate() {}
  });
  const session = new AbortController();
  t.after(() => session.abort());
  const finals = [];
  const sound = [];
  let partial;
  let ended = false;
  const finish = await shenavaCaptions({
    ready() {}, connecting() {}, interim(text) { partial = text; }, ended() { ended = true; }, final: text => finals.push(text),
    sound: active => sound.push(active), error: assert.fail,
  }, session.signal);
  for (let i = 1; i <= 250; i++) {
    port.onmessage({ data: new Uint8Array(new Int16Array(1600).fill(500 + i).buffer) });
  }
  assert.equal(samples.length, 250);
  assert.ok(samples.every((chunk, i) => chunk.length === 1600 && chunk[0] * 32768 === 501 + i));
  assert.deepEqual(sound, []);
  const voice = Int16Array.from({ length: 1600 }, (_, index) => 2400 * Math.sin(index / 12));
  const send = frame => port.onmessage({ data: new Uint8Array(frame.buffer) });
  send(voice);
  assert.deepEqual(sound, []);
  send(voice);
  assert.deepEqual(sound, [true]);
  for (let index = 0; index < 6; index++) send(new Int16Array(1600));
  assert.deepEqual(sound, [true, false]);
  worker.onmessage({ data: { consumed: 1600, events: [{ type: 'partial', open: [{ text: 'one' }], tail: [{ text: 'two' }] }] } });
  assert.equal(partial, 'one two');
  await finish();
  assert.equal(port.onmessage, null);
  assert.equal(finishRequested, true);
  assert.equal(samples.length, 259);
  assert.equal(samples.at(-1).length, 200);
  assert.equal(samples.at(-1)[0] * 32768, 751);
  worker.onmessage({ data: { ended: true, events: [{ type: 'commit', words: [{ text: 'one' }, { text: 'two' }, { text: '.', join: true }] }] } });
  assert.deepEqual(finals, ['one two.']);
  assert.equal(partial, '');
  assert.ok(ended);
});
