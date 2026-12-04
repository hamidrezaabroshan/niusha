// On-screen keyboard for the reply language. Keys edit the reply like physical typing.
const { computed, ref } = globalThis.Vue;
const keyboardLayouts = {
  'fa-IR': [
    ['ض ص ث ق ف غ ع ه خ ح ج چ', 'ش س ی ب ل ا ت ن م ک گ', 'ظ ط ز ر ذ د پ و ژ آ', '، . ؟ !'],
    ['۱ ۲ ۳ ۴ ۵ ۶ ۷ ۸ ۹ ۰', 'ء أ إ ؤ ئ ۀ ‌', 'َ ِ ُ ّ ؛ : « »', '+ - / @'],
  ],
  'en-US': [
    ['q w e r t y u i o p', 'a s d f g h j k l', 'z x c v b n m', ', . ? !'],
    ['Q W E R T Y U I O P', 'A S D F G H J K L', 'Z X C V B N M', '1 2 3 4 5 6 7 8 9 0'],
  ],
};

export function useKeyboard({ editor, replyLanguage, changeDraft }) {
  const alternativeKeys = ref(false);
  const keyboardRows = computed(() => keyboardLayouts[replyLanguage.value][Number(alternativeKeys.value)]
    .map(row => row.split(' ')));

  function pressKey(key) {
    const element = editor.value;
    let start = element.selectionStart;
    const end = element.selectionEnd;
    if (key === 'Backspace') {
      if (start === end && start > 0) {
        const graphemes = [...new Intl.Segmenter(replyLanguage.value, { granularity: 'grapheme' })
          .segment(element.value.slice(0, start))];
        start = graphemes.at(-1)?.index ?? 0;
      }
      key = '';
    }
    element.setRangeText(key, start, end, 'end');
    changeDraft(element.value);
    element.focus({ preventScroll: true });
  }

  return { alternativeKeys, keyboardRows, pressKey };
}
