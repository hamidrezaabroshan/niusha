// Optional Gemini rewrites: simplify a caption and suggest a corrected reply, each on request.
import { REWRITE_LIMIT } from './config.js';
import { geminiRequest } from './gemini.js';

const { reactive, watch } = globalThis.Vue;

export function useRewrites({ simplifyEnabled, correctEnabled, draft, editor, errorCode, changeDraft }) {
  const simplify = reactive({ pending: false, id: null, error: '' });
  const correct = reactive({ pending: false, suggestion: '', error: '' });
  const simplifiedCaptions = reactive(new Map());
  let simplifyRequest;
  let correctRequest;

  function cancelSimplification() {
    simplifyRequest?.abort();
    simplifyRequest = undefined;
    simplify.pending = false;
    simplify.error = '';
  }

  function cancelCorrection() {
    correctRequest?.abort();
    correctRequest = undefined;
    correct.pending = false;
    correct.suggestion = '';
    correct.error = '';
  }

  async function simplifyCaption(turn) {
    if (!simplifyEnabled.value) return;
    cancelSimplification();
    simplify.id = turn.id;
    if (Array.from(turn.text).length > REWRITE_LIMIT) {
      simplify.error = 'too_long';
      return;
    }
    const request = new AbortController();
    simplifyRequest = request;
    simplify.pending = true;
    try {
      const { text } = await geminiRequest('simplify', { text: turn.text }, request.signal);
      if (simplifyRequest === request) simplifiedCaptions.set(turn.id, text);
    } catch (error) {
      if (simplifyRequest === request) simplify.error = errorCode(error, 'gemini_unavailable');
    } finally {
      if (simplifyRequest === request) {
        simplify.pending = false;
        simplifyRequest = undefined;
      }
    }
  }

  async function correctReply() {
    if (!correctEnabled.value || !draft.value.trim()) return;
    cancelCorrection();
    if (Array.from(draft.value).length > REWRITE_LIMIT) {
      correct.error = 'too_long';
      return;
    }
    const request = new AbortController();
    correctRequest = request;
    correct.pending = true;
    try {
      const { text } = await geminiRequest('correct', { text: draft.value }, request.signal);
      if (correctRequest === request) correct.suggestion = text;
    } catch (error) {
      if (correctRequest === request) correct.error = errorCode(error, 'gemini_unavailable');
    } finally {
      if (correctRequest === request) {
        correct.pending = false;
        correctRequest = undefined;
      }
    }
  }

  function applySuggestion() {
    changeDraft(correct.suggestion, false);
    correct.suggestion = '';
    editor.value.focus();
  }

  watch(simplifyEnabled, enabled => { if (!enabled) cancelSimplification(); });
  watch(correctEnabled, enabled => { if (!enabled) cancelCorrection(); });

  return {
    simplify, correct, simplifiedCaptions,
    cancelSimplification, cancelCorrection, simplifyCaption, correctReply, applySuggestion,
  };
}
