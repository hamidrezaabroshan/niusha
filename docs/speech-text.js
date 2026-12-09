import { SPEECH_LIMIT } from './config.js';

export function nextChunk(text, flush = false, limit = SPEECH_LIMIT, { splitAtSentence = true } = {}) {
  const trimmed = text.trimStart();
  const chars = Array.from(trimmed);
  const leadingLength = text.length - trimmed.length;
  const sample = chars.slice(0, limit).join('');
  const sentence = /(?:[!?؟…]+|\.+(?![\p{L}\p{N}.]))[»”"'’)\]]*|\n/u;
  const end = splitAtSentence ? sentence.exec(trimmed) : null;
  if (end && end.index + end[0].length <= sample.length) {
    return text.slice(0, leadingLength + end.index + end[0].length);
  }
  if (chars.length < limit) return flush ? text : '';
  if (!flush && !end && !/\s$/u.test(text)) return '';

  // The space that triggers reading can be just beyond the character limit.
  if (/\s/u.test(chars[limit] ?? ' ') || /\s/u.test(chars[limit - 1])) {
    return text.slice(0, leadingLength + sample.length);
  }
  const boundary = sample.search(/\s+\S*$/u);
  return text.slice(0, leadingLength + (boundary > 0 ? boundary + 1 : sample.length));
}

export function moveSpeechCursor(previous, next, cursor) {
  let start = 0;
  while (start < previous.length && start < next.length && previous[start] === next[start]) start++;
  if (start >= cursor) return cursor;
  let beforeEnd = previous.length;
  let afterEnd = next.length;
  while (beforeEnd > start && afterEnd > start && previous[beforeEnd - 1] === next[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  return cursor > beforeEnd ? cursor + afterEnd - beforeEnd : start;
}

export function typingPause(recentIntervals) {
  if (!recentIntervals.length) return 2400;
  const sorted = [...recentIntervals].sort((a, b) => a - b);
  return Math.min(4500, Math.max(1800, sorted[Math.floor(sorted.length / 2)] * 5));
}
