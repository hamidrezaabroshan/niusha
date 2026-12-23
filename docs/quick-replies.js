// Quick replies for each reply language and place: the built-in list until the user saves their own.
const { computed, nextTick, reactive, ref } = globalThis.Vue;
export const QUICK_REPLY_LIMIT = 20;
export const QUICK_REPLY_LENGTH = 200;
export const PLACES = ['general', 'doctor', 'bank', 'shop', 'taxi', 'school'];

export function cleanReplies(list) {
  if (!Array.isArray(list)) return [];
  const phrases = list.filter(phrase => typeof phrase === 'string')
    .map(phrase => Array.from(phrase.trim()).slice(0, QUICK_REPLY_LENGTH).join('')).filter(Boolean);
  return [...new Set(phrases)].slice(0, QUICK_REPLY_LIMIT);
}

export function useQuickReplies({ replyLanguage, savedPlace, saved, defaults, dialog }) {
  const place = ref(PLACES.includes(savedPlace) ? savedPlace : 'general');
  // General lists keep the plain language as their key, as saved before places were added.
  const listKey = computed(() => place.value === 'general' ? replyLanguage.value : `${replyLanguage.value}:${place.value}`);
  const builtIn = () => defaults(replyLanguage.value, place.value);
  const customReplies = reactive({});
  for (const [language, list] of Object.entries(saved ?? {})) {
    const phrases = cleanReplies(list);
    if (phrases.length) customReplies[language] = phrases;
  }
  const quickReplies = computed(() => customReplies[listKey.value] ?? builtIn());
  // Rows have ids so removing one keeps focus and text on the others.
  const phraseRows = ref([]);
  let nextRow = 1;
  const row = text => ({ id: nextRow++, text });

  function editQuickReplies() {
    phraseRows.value = quickReplies.value.map(row);
    dialog.value.showModal();
  }

  function addPhrase() {
    if (phraseRows.value.length >= QUICK_REPLY_LIMIT) return;
    const added = row('');
    phraseRows.value.push(added);
    nextTick(() => document.getElementById(`phrase-${added.id}`)?.focus());
  }

  function removePhrase(id) {
    phraseRows.value = phraseRows.value.filter(phrase => phrase.id !== id);
  }

  function resetPhrases() {
    phraseRows.value = builtIn().map(row);
  }

  // Saving the built-in list, or an empty one, goes back to the defaults.
  function savePhrases() {
    const phrases = cleanReplies(phraseRows.value.map(phrase => phrase.text));
    if (!phrases.length || phrases.join('\n') === builtIn().join('\n')) {
      delete customReplies[listKey.value];
    } else {
      customReplies[listKey.value] = phrases;
    }
    dialog.value.close();
  }

  return { place, customReplies, quickReplies, phraseRows, editQuickReplies, addPhrase, removePhrase, resetPhrases, savePhrases };
}
