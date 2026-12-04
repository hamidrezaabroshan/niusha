# Repository guidance

- Keep changes focused on the requested task.
- When the project has a build or test command, run the relevant checks and report the results.
- Keep secrets, machine-specific settings, and generated files out of version control.

## Project purpose

Help a Deaf or hard-of-hearing person converse with a hearing person. The hearing person speaks, and the Deaf or hard-of-hearing person reads their words as live captions. The Deaf or hard-of-hearing person types a reply, and the app reads that reply aloud using text-to-speech (TTS) so the hearing person can hear it.

## App functionality

### Speech mode

- Default to **Offline speech** with Shenava for Persian captions and Tiny-Ava for Persian and English replies. Provide one **Download offline models** button to save both models and their runtimes in the browser before use. Let the user also choose **Browser speech** or **Gemini speech**. Browser speech uses the browser's recognition and synthesis APIs. Gemini speech uses Gemini for streaming transcription and text-to-speech. Both modes offer the same optional Gemini text rewrites.
- Show which mode is active and explain before activation that Gemini speech sends microphone audio for transcription and reply text for synthesis. Leave the chosen mode in place when a feature is unavailable so the user can decide whether to switch.

### Live transcription

- Use the selected mode to caption what the hearing person says so the Deaf or hard-of-hearing person can read it. A **Live transcription** toggle starts and stops microphone capture and the active transcription stream. It starts off and clearly shows when the microphone is listening.
- Show words as they are recognized. Update the current line as recognition improves and keep completed captions in order. Stopping leaves completed captions visible.
- Let the user select a spoken language. Offer **Auto detect** only when the active speech-recognition tool provides language detection. Show the detected language when available and let the user switch to a specific language. When detection is unavailable, show the manual language selector. Keep audio within the selected speech tool.

### Typing and text-to-speech

- Provide an editable reply box for the Deaf or hard-of-hearing person. A physical keyboard and an on-screen keyboard both edit the same reply.
- Use the selected mode to read the typed reply aloud for the hearing person. Check that it provides a voice for the selected reply language. Explain any missing speech capability and keep the reply editor usable.
- A **Live speech** toggle lets the user opt in to speech while typing. It starts off. Read a completed sentence as soon as it is ready. If the user pauses before finishing a sentence, read the pending text once the pause is long enough. Adjust that threshold using the user's recent typing pace, with more time for slower typing. Use the same behavior for physical and on-screen typing.
- Give live speech a fixed character limit per spoken chunk. If uninterrupted typing reaches that limit before a sentence ends or a pause triggers playback, wait for the next space, then read a chunk up to the limit. Prefer a word boundary and carry the remaining text forward. Speak each pending part once in live mode. Turning **Live speech** off stops current playback and clears queued speech and pending timers.
- The proposed **Read now** button reads the current reply on demand, including when live speech is off. **Stop reading** stops an on-demand reading. Manual and live playback share one voice queue so they cannot speak over each other.

### Optional Gemini rewrites

- When caption simplification is enabled, **Simplify** sends the selected caption text to Gemini only when requested. Show the result alongside the original. Use familiar words and shorter sentences while preserving meaning, names, numbers, and important details. **Stop simplifying** cancels the pending request and prevents late results from appearing.
- When reply correction is enabled, **Correct reply** sends the draft text to Gemini only when requested. Suggest a grammatically clear version that preserves the user's meaning and tone. The user can review and explicitly apply the suggestion. Applying a suggestion does not start speech. **Stop correcting** cancels the pending request and leaves the draft as it was.
- In browser mode, Gemini handles only these two optional text rewrites. To reduce token use, cap the conversation text sent with each request by a fixed character count or sentence count. Start with the caption or reply being revised, and include only recent turns if context is needed and fits within the cap. If the text being revised exceeds the cap, show that it needs to be processed in smaller sections.

### Save conversation

- Provide a **Save conversation** button. Let the user enter a name, choose a destination, and confirm the save. Cancelling keeps the conversation open and skips the named export.
- The proposed first format is a UTF-8 text file. Include completed captions and replies spoken by TTS in conversation order, with labels for each side. The named export contains conversation turns. An unfinished reply is included in the recovery copy so it can be restored after a crash.
- When the user saves a named file, show a visible confirmation or a clear error and keep the conversation available after a failed save.
- Autosave the active conversation and unfinished reply at a fixed interval for crash recovery, including before the user names the conversation. Use a local recovery copy and keep the last successful copy if a write fails. After a crash, offer to restore it and keep listening and speech playback off until the user starts them.

### Controls and accessibility

- Listening, reading aloud, simplifying, and correcting each have independent controls and visible status. The caption and reply workflows work without either language-model feature.
- Use readable captions, visible status and errors, clear button labels, and controls reachable with touch and a physical keyboard. Keep the typing and reading flow usable when the microphone or language model is unavailable.

## Hosting and Gemini credentials

- Publish the static frontend on GitHub Pages over HTTPS. Use a Cloudflare Worker on the Free plan as the backend for Gemini requests. Test Gemini from a Google-supported country outside Iran.
- Let users enter their own Gemini API key once and save it in the current browser profile with **Save key**. Use Web Crypto to encrypt the saved API key with a browser-generated, non-extractable encryption key. Store the encrypted API key and the encryption key in IndexedDB. Scripts running on the app origin can still use the stored encryption key. See [Web Crypto key storage](https://www.w3.org/TR/webcrypto/#key-storage).
- On later visits in the same browser profile, load the saved credential automatically without a passphrase or unlock prompt. Decrypt it when a Gemini action needs it. Provide **Forget key** to remove the saved credential and encryption key from this browser and clear any in-memory copy. Keep credentials out of deployment files, URLs, logs, conversations, and autosave data.
- Send the key via an HTTPS request header only when the user invokes a Gemini feature. The Worker handles the key in memory to call Gemini and discards it with the request. Keep the Worker limited to the app's Gemini operations. Keep private request content out of logs and caches.
- Use ordinary Worker requests for text rewrites and TTS. Test having the Worker exchange the user's key for a short-lived Gemini Live token so the browser can stream microphone audio directly to Gemini. Google receives that audio connection from the user's network.
- Cloudflare lists 100,000 Worker requests per day per account, 10 ms of CPU time per invocation, 128 MB of memory per isolate, and 50 external subrequests per invocation on the Free plan. Network wait and active CPU are measured separately. During the pilot, measure Worker CPU for Gemini requests, especially text-to-speech responses, and check Gemini project quotas. See [Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/), [Gemini key guidance](https://aistudio.google.com/docs/api-key#security), and [Gemini Live tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens).

## Planning decisions

1. Live speech combines sentence completion and an adaptive typing pause. Confirm the separate **Read now** control. Set the language-model limit and its unit, the live speech character limit, and the autosave interval.
2. Choose the first device and languages after the interaction is agreed. Confirm which languages are needed for captions, typing, on-screen keys, voices, and rewriting. Include a right-to-left layout if needed.
3. Verify speech recognition and available voices in Chrome and Edge for the target languages before choosing the supported browsers. Verify Gemini transcription, language detection, synthesis, and availability for the intended rollout. Confirm where each mode processes audio and text. Verify offline model downloads, cache reuse, and speech quality on the intended devices.

## Minimal development and deployment setup

- Use **Vue 3.5.46** with HTML, CSS, and browser JavaScript in `docs/`. Serve the pinned Vue production browser build from the app origin and use templates in the HTML. Publish `main` and `/docs` directly on GitHub Pages without a frontend build step. Use relative links for frontend assets so they load under the repository's Pages URL. See the [Vue 3.5.46 release](https://github.com/vuejs/core/releases/tag/v3.5.46) and [Vue browser setup](https://vuejs.org/guide/quick-start.html#using-vue-from-cdn).
- Use one **Node.js-compatible JavaScript Cloudflare Worker**. Use the native `fetch` handler for incoming requests and `fetch()` for calls to Gemini. Cloudflare runs the Worker in `workerd` and enables Node.js compatibility by default for compatibility dates on or after `2026-08-04`. Use Node.js 24 LTS and npm locally to run Wrangler. Keep the Wrangler configuration at the repository root. See [Cloudflare Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/) and [Wrangler requirements](https://developers.cloudflare.com/workers/wrangler/install-and-update/).
- JavaScript keeps the backend in the same language as the frontend and uses native HTTP APIs for Gemini requests. Cloudflare's Python workflow adds `uv` and `pywrangler` for local development and deployment. See [Python Workers](https://developers.cloudflare.com/workers/languages/python/).
- For local testing, run `npx wrangler dev --assets ./docs` from the repository root. This serves the frontend and the Worker API on one local address. The local frontend uses that local API.
- For online testing, deploy the Worker with `npx wrangler deploy` and publish `/docs` on GitHub Pages. The hosted frontend calls the deployed Worker URL. Test the cross-origin request from the actual Pages site as well as the conversation features. See [Wrangler Worker commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/) and [GitHub Pages publishing sources](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

## Implementation plan

1. Sketch one screen with mode selection, live captions, language selection, an editable reply, an on-screen keyboard, and the function controls. Review the flow before implementation.
2. Build and verify streaming captions and reply editing. Check microphone and transcription stream start and stop in both speech modes. Check manual language selection and that **Auto detect** appears only where the selected mode supports it. Check physical and on-screen typing and visible errors.
3. Connect TTS in both speech modes. Check completed sentences, pauses during unfinished sentences, and how the pause threshold adjusts to different typing speeds. Check long stretches of typing that reach the character limit, on-demand reading, and cancellation. Verify playback stops when requested and queued text does not resume afterward.
4. Add Gemini caption simplification and reply correction as independent, optional actions. Verify that disabled features send no requests to Gemini, each enabled request stays within the conversation-text cap, and cancelled or stale results cannot change the visible text or the draft.
5. Add named conversation saving and fixed-interval autosave. Verify the exported conversation order, naming, destination selection, and cancellation. Simulate a failed autosave and a crash to check that the last successful recovery copy restores both sides and the unfinished reply.
6. Deploy the frontend to GitHub Pages and the backend to Cloudflare Workers Free. In a Gemini-supported country, verify that the saved key can be used after a browser restart without an unlock prompt, works only when Gemini is requested, and is removed by **Forget key**. Check token issuance, speech stop controls, privacy of saved data, and behavior at quota limits.
7. Try a complete conversation with intended users. Check caption readability, keyboard layout, speech intelligibility, response time, and whether both people can control their side of the conversation.

The initial implementation is available locally. Hosted deployment and the live speech pilot are pending.
