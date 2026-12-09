import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

test('microphone worklet flushes the partial frame before acknowledging stop', async () => {
  const messages = [];
  let Worklet;
  const source = await readFile(new URL('../docs/pcm-worklet.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, {
    sampleRate: 16_000,
    AudioWorkletProcessor: class { port = { postMessage: value => messages.push(value) }; },
    registerProcessor: (_name, constructor) => { Worklet = constructor; },
  });
  const worklet = new Worklet();
  const audio = new Float32Array(2000).fill(0.5);
  worklet.process([[audio]]);
  worklet.port.onmessage({ data: 'flush' });
  worklet.process([[audio]]);
  worklet.port.onmessage({ data: 'flush' });
  assert.deepEqual(messages.map(message => message.byteLength ?? message), [3200, 800, 'flushed']);
  const tail = new DataView(messages[1].buffer);
  assert.equal(tail.getInt16(798, true), 16383);
});
