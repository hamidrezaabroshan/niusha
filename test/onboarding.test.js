import assert from 'node:assert/strict';
import { test } from 'node:test';

test('the introduction shows once, plays its example, and clears practice when it moves or closes', async t => {
  globalThis.Vue = {
    ref: value => ({ value }), computed: fn => ({ get value() { return fn(); } }), nextTick: fn => fn(),
  };
  t.after(() => { delete globalThis.Vue; });
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { useOnboarding } = await import('../docs/onboarding.js');

  let opened = 0;
  let saved = 0;
  const dialog = { value: { showModal() { opened += 1; }, querySelector: () => null } };
  const create = settings => useOnboarding({
    settings, dialog, exampleText: () => 'one two three', onDone() { saved += 1; },
  });
  assert.equal(create({}).onboarded.value, false);
  assert.equal(create({ locale: 'fa' }).onboarded.value, true);
  // A reload partway through, after choosing a language, still counts as unfinished.
  assert.equal(create({ locale: 'fa', onboarded: false }).onboarded.value, false);

  const intro = create({});
  intro.openOnboarding();
  assert.deepEqual([opened, intro.step.value], [1, 1]);
  intro.goToStep(2);
  assert.equal(intro.exampleState.value, 'micOff');
  intro.playExample();
  t.mock.timers.tick(350);
  assert.deepEqual([intro.exampleShown.value, intro.exampleState.value], ['one', 'speakingNow']);
  t.mock.timers.tick(5000);
  assert.deepEqual([intro.exampleShown.value, intro.exampleState.value], ['one two three', 'listening']);

  intro.playExample();
  intro.goToStep(3);
  t.mock.timers.tick(5000);
  assert.deepEqual([intro.exampleShown.value, intro.exampleState.value], ['', 'micOff']);
  intro.practiceReply.value = 'Yes';
  intro.onboardingClosed();
  assert.deepEqual([intro.practiceReply.value, intro.onboarded.value, saved], ['', true, 1]);
});
