// First-run practice. It never opens the microphone, uses the network or changes the real conversation.
const { computed, nextTick, ref } = globalThis.Vue;
export const ONBOARDING_STEPS = 3;
const WORD_DELAY = 350;

export function useOnboarding({ settings, dialog, exampleText, onDone }) {
  // People who already have saved settings know the app, so it is not shown to them on its own.
  const onboarded = ref(settings.onboarded ?? Object.keys(settings).length > 0);
  const step = ref(1);
  const wordCount = ref(-1);
  const practiceReply = ref('');
  let timer;

  const words = computed(() => exampleText().split(' '));
  const exampleShown = computed(() => words.value.slice(0, Math.max(0, wordCount.value)).join(' '));
  const exampleState = computed(() => {
    if (wordCount.value < 0) return 'micOff';
    return wordCount.value < words.value.length ? 'speakingNow' : 'listening';
  });

  function resetPractice() {
    clearInterval(timer);
    wordCount.value = -1;
    practiceReply.value = '';
  }

  function playExample() {
    clearInterval(timer);
    wordCount.value = 0;
    timer = setInterval(() => {
      wordCount.value += 1;
      if (wordCount.value >= words.value.length) clearInterval(timer);
    }, WORD_DELAY);
  }

  function goToStep(next) {
    resetPractice();
    step.value = next;
    // The button that was pressed may be gone, so move to the new heading.
    nextTick(() => dialog.value?.querySelector('h2')?.focus());
  }

  function openOnboarding() {
    dialog.value.showModal();
    goToStep(1);
  }

  // Finish, Skip and Escape all close the dialog, and all count as done.
  function onboardingClosed() {
    resetPractice();
    onboarded.value = true;
    onDone();
  }

  return {
    onboarded, step, practiceReply, exampleShown, exampleState,
    playExample, goToStep, openOnboarding, onboardingClosed,
  };
}
