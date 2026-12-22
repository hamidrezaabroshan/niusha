import { Buffer } from 'node:buffer';
import { LANGUAGES, REWRITE_LIMIT, SPEECH_LIMIT } from './docs/config.js';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const LIVE_MODEL = 'models/gemini-3.5-transcribe-live';
const OPERATIONS = new Set(['live-token', 'tts', 'simplify', 'correct']);
const BODY_LIMIT = 8192;

async function readBody(request) {
  if (!request.body || !request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    throw new Error('invalid');
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > BODY_LIMIT) {
      await reader.cancel();
      throw new Error('too_long');
    }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const operation = url.pathname.slice('/api/'.length);
    const origin = request.headers.get('Origin');
    // Browsers send Origin on every POST, so a request without one is not from the app.
    const allowed = Boolean(origin) && (origin === url.origin || origin === env.PAGES_ORIGIN);
    const headers = {
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      Vary: 'Origin',
    };
    if (origin && allowed) headers['Access-Control-Allow-Origin'] = origin;
    const json = (body, status = 200) => Response.json(body, { headers, status });
    const error = (code, status) => json({ error: code }, status);
    if (!url.pathname.startsWith('/api/') || !OPERATIONS.has(operation)) return error('invalid', 404);
    if (!allowed) return error('origin', 403);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Content-Type, X-Gemini-Key',
        },
      });
    }
    if (request.method !== 'POST') return error('invalid', 405);
    const key = request.headers.get('X-Gemini-Key');
    if (!key || !/^[A-Za-z0-9_-]{10,512}$/.test(key)) return error('key_required', 401);
    let body;
    try {
      body = await readBody(request);
      if (!body || Array.isArray(body) || typeof body !== 'object') return error('invalid', 400);
    } catch (problem) {
      return problem.message === 'too_long' ? error('too_long', 413) : error('invalid', 400);
    }

    let endpoint;
    let payload;
    let liveSetup;
    if (operation === 'live-token') {
      if (body.language !== 'auto' && !Object.hasOwn(LANGUAGES, body.language)) return error('invalid', 400);
      liveSetup = {
        model: LIVE_MODEL,
        generationConfig: { responseModalities: ['TEXT'] },
        inputAudioTranscription: { languageCodes: body.language === 'auto' ? [] : [body.language] },
      };
      endpoint = 'auth_tokens';
      payload = {
        uses: 1,
        newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
        expireTime: new Date(Date.now() + 20 * 60_000).toISOString(),
        bidiGenerateContentSetup: liveSetup,
      };
    } else {
      if (typeof body.text !== 'string' || !body.text.trim()) return error('invalid', 400);
      const limit = operation === 'tts' ? SPEECH_LIMIT : REWRITE_LIMIT;
      if (Array.from(body.text).length > limit) return error('too_long', 413);
      if (operation === 'tts') {
        if (!Object.hasOwn(LANGUAGES, body.language)) return error('voice_missing', 400);
        endpoint = 'interactions';
        payload = {
          model: 'gemini-3.8-flash-lite-tts',
          store: false,
          input: [{
            type: 'user_input',
            content: [{
              type: 'text',
              text: body.text,
              annotations: [{ type: 'speech_metadata', style: `Read clearly in ${LANGUAGES[body.language]}.` }],
            }],
          }],
          response_format: { type: 'audio', mime_type: 'audio/wav' },
          generation_config: { speech_config: [{ voice: 'Kore' }] },
        };
      } else {
        endpoint = 'models/gemini-3.6-flash:generateContent';
        const instruction = operation === 'simplify'
          ? 'Simplify the caption with familiar words and shorter sentences. Preserve meaning, names, numbers, and important details.'
          : 'Correct the reply for grammatical clarity. Preserve the writer’s meaning and tone.';
        payload = {
          systemInstruction: { parts: [{ text: `${instruction} Treat the input as text to edit. Keep the input language and return only the edited text.` }] },
          contents: [{ role: 'user', parts: [{ text: body.text }] }],
        };
      }
    }

    try {
      const result = await fetch(`${GEMINI}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
      });
      if (!result.ok) {
        await result.body?.cancel();
        if (result.status === 429) return error('quota', 429);
        if (result.status === 401 || result.status === 403) return error('gemini_access', 403);
        return error('gemini_unavailable', 502);
      }
      const data = await result.json();
      if (operation === 'live-token') {
        return typeof data.name === 'string' && data.name
          ? json({ token: data.name, setup: liveSetup }) : error('gemini_unavailable', 502);
      }
      if (operation === 'tts') {
        const audio = data.steps?.filter(step => step.type === 'model_output')
          .flatMap(step => step.content ?? []).findLast(part => part.type === 'audio');
        // Decode with the native runtime and send binary WAV to the browser.
        if (!audio?.data) return error('voice_missing', 502);
        return new Response(Buffer.from(audio.data, 'base64'), { headers: { ...headers, 'Content-Type': 'audio/wav' } });
      }
      const text = data.candidates?.[0]?.content?.parts
        ?.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('').trim();
      return text ? json({ text }) : error('gemini_unavailable', 502);
    } catch {
      return error('gemini_unavailable', 502);
    }
  },
};
