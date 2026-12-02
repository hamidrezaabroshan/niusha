import { SPEECH_LIMIT } from './config.js';

export function nextChunk(text, flush = false, limit = SPEECH_LIMIT) {
  const chars = Array.from(text);
  const sample = chars.slice(0, limit).join('');
  const sentence = /[.!?؟…]+[»”"'’)\]]*|\n/u.exec(sample);
  if (sentence) return sample.slice(0, sentence.index + sentence[0].length);
  if (chars.length < limit) return flush ? sample : '';
  if (/\s/u.test(chars[limit] ?? ' ') || /\s/u.test(chars[limit - 1])) return sample;
  const boundary = sample.search(/\s+\S*$/u);
  return boundary > 0 && sample.slice(0, boundary).trim() ? sample.slice(0, boundary + 1) : sample;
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
  if (!recentIntervals.length) return 1000;
  const sorted = [...recentIntervals].sort((a, b) => a - b);
  return Math.min(2600, Math.max(650, sorted[Math.floor(sorted.length / 2)] * 3.5));
}
