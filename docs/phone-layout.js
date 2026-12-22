// Phone layout: one screen without page scrolling, and the state of the speaking indicator.
const { computed, ref } = globalThis.Vue;
// Below this height, usually because a keyboard is open, the header gives its space to captions.
const SHORT_SCREEN = 480;
// Below this height, quick replies make room for Coda's own keyboard.
const SMALL_SCREEN = 600;

// The indicator has a separate shape for each state. Only sound and speech pulse.
export function indicatorState(captionStatus) {
  if (captionStatus === 'micOff') return 'off';
  if (captionStatus === 'speakingNow') return 'speech';
  if (captionStatus === 'soundDetected') return 'sound';
  if (captionStatus === 'listening' || captionStatus === 'listeningWhileReading') return 'ready';
  return 'busy';
}

export function usePhoneLayout() {
  const query = matchMedia('(max-width: 600px)');
  const viewport = globalThis.visualViewport;
  const phone = ref(query.matches);
  const height = ref(viewport?.height ?? innerHeight);
  const shortScreen = computed(() => phone.value && height.value < SHORT_SCREEN);
  const smallScreen = computed(() => phone.value && height.value < SMALL_SCREEN);

  function measure() {
    // Pinch zoom also shrinks the visual viewport. Reflowing then would fight the reader.
    if (viewport && Math.abs(viewport.scale - 1) > 0.01) return;
    height.value = viewport?.height ?? innerHeight;
    document.documentElement.style.setProperty('--app-height', `${height.value}px`);
  }
  function apply() {
    phone.value = query.matches;
    document.documentElement.classList.toggle('phone', phone.value);
    measure();
  }
  query.addEventListener('change', apply);
  (viewport ?? globalThis).addEventListener('resize', measure);
  apply();
  return { phone, shortScreen, smallScreen };
}
