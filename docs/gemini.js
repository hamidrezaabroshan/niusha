import { WORKER_ORIGIN } from './config.js';
import { readKey } from './storage.js';

export async function geminiRequest(operation, body, signal) {
  let url = new URL('/api/', location.origin);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    if (!WORKER_ORIGIN) throw new Error('worker_missing');
    url = new URL('/api/', WORKER_ORIGIN);
    if (url.protocol !== 'https:') throw new Error('worker_missing');
  }
  const key = await readKey().catch(error => {
    throw new Error(error.message === 'key_required' ? 'key_required' : 'key_error');
  });
  signal.throwIfAborted();
  const response = await fetch(new URL(operation, url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Gemini-Key': key },
    body: JSON.stringify(body),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error ?? 'gemini_unavailable');
  }
  return operation === 'tts' ? response.arrayBuffer() : response.json();
}
