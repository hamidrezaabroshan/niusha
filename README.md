# Coda

**[Open Coda](https://hamidrezaabroshan.github.io/niusha/)** · A communication app for Deaf and hard-of-hearing people. Read what the other person says and type a reply to be read aloud.

<div dir="rtl">

Coda دستیار ناشنوایان و کم‌شنوایان برای گفت‌وگوی حضوری با افراد شنواست. با تبدیل گفتار به متن، حرف‌های طرف مقابل را می‌خوانید و پاسخ‌تان را تایپ می‌کنید تا Coda آن را بلند بخواند. وقتی مترجم زبان اشاره در دسترس نیست، تایپ صوتی حرف‌های طرف مقابل می‌تواند به گفت‌وگو کمک کند. پس از یک بار دانلود، تبدیل گفتار فارسی به متن و خواندن پاسخ‌های فارسی یا انگلیسی بدون اینترنت هم کار می‌کند.

</div>

![Coda on a desktop browser: live captions on the right, the reply editor with on-screen Persian keyboard on the left](.github/screenshot.png)

## Features

- **Live captions** of what the hearing person says, updated word by word, with adjustable caption size.
- **Edit a caption** to fix a misheard word before saving the conversation.
- **Short introduction** on the first visit: three screens to choose language and text size, read an example caption, and try a reply. It can be skipped, and opened again from **Settings**.
- **Quick replies by place**: general, doctor, bank, shop, taxi and school. Every list can be edited and works offline.
- **Speaking indicator** on phones shows when the microphone is off, ready, hearing sound, or hearing speech. The phone layout keeps captions, the reply box and quick replies on one screen. The top of the screen changes colour while someone is speaking. Less common tools, language and **Settings** are under **Menu**.
- **Vibration** (Android, off by default) when the other person starts speaking after a pause, or when captions stop because of an error. Turn it on in **Settings**.
- **Spoken replies**: type with a physical or on-screen keyboard. One **Start conversation** button starts captions and automatic reply reading together. **Stop reading** cancels the current and queued speech while the microphone stays on.
- **Screen stays on** during a conversation, in browsers that support it.
- **Three speech modes**: **Offline speech** (Shenava captions and Tiny-Ava voices, running in the browser after a one-time download), **Browser speech**, and **Gemini speech**.
- **Quick replies** for common phrases. **Edit quick replies** saves your own list for each reply language in this browser.
- **Optional Gemini rewrites**: simplify a caption or correct a reply, sent only when you ask, using your own Gemini API key.
- **New conversation** clears both sides after offering to save. **Clear reply** empties the reply box and can be undone.
- **Save conversation** as a UTF-8 text file. Export both sides together, captions only, or spoken replies only. Automatic crash recovery keeps both sides and the draft.
- **Earlier conversations** (off by default) keeps conversations on this device so you can read, search, save or delete them later. The text stays in this browser and is never uploaded. Turn it on in **Earlier conversations**, next to **New conversation**.
- **Install app** to use Coda from your home screen, including offline.

## How to use

1. Open Coda in Chrome or Edge on a phone or computer. On iPhone or iPad, use Safari.
2. In **Offline speech**, select **Download offline models** once while connected.
3. Select **Start conversation**. The microphone status distinguishes waiting for speech from active speech.
4. Type your reply. Coda shows the words it's reading aloud. Use **Show my reply** to display large text, or **Quick replies** to add a common phrase.
5. Use **Pause conversation** to stop the microphone and voice. While paused, **Read aloud** speaks the current draft on demand.
6. In **Settings**, select **Save conversation** to keep a copy.

## Offline use and automatic updates

Open Coda online over HTTPS or localhost. Wait for the offline save confirmation, then use **Download offline models** once for on-device speech. The app can reopen in the same browser profile or as an installed app. Browser storage must remain available. Gemini needs a connection.

Coda checks for updates on launch, on reconnect, on return to the foreground and every 15 minutes while visible. A complete new version is cached before activation. Open pages switch automatically after a quiet period outside conversations, editing and dialogs. Speech models and personal data are stored separately.

For each frontend release, increment `release` in `docs/offline.js` and include any new offline assets in `paths`. Run `npm test` before publishing.

## Install on your phone

Coda is a web app. Installing it adds an icon to your home screen and lets it open without the browser bar, including offline.

- **Android (Chrome or Edge):** select **Install app** in Coda’s **Settings**, or open the browser menu and choose **Install app** or **Add to Home screen**.
- **iPhone or iPad (Safari):** open the link, tap **Share**, choose **Add to Home Screen**, and keep **Open as Web App** on.
- **Computer (Chrome or Edge):** select **Install app** in Coda’s **Settings**, or the install icon in the address bar.

Open the installed app once while online and select **Download offline models**. After that, captions and spoken replies work without internet.

<div dir="rtl">

**نصب روی گوشی:** در اندروید با کروم یا اج، دکمه‌ی «نصب برنامه» را بزنید. در آیفون با سافاری، «اشتراک‌گذاری» و سپس «افزودن به صفحه اصلی» را بزنید. یک بار با اینترنت «دانلود مدل‌های آفلاین» را بزنید تا بعد از آن بدون اینترنت هم کار کند.

</div>

## Your privacy

- **Offline speech (default):** your microphone audio and replies are processed on your device and are not sent anywhere.
- **Browser speech:** the browser's own speech service handles audio. Some browsers send it to their provider.
- **Gemini speech and Gemini rewrites** are off by default. Audio or text is sent to Google only when you turn these on or press **Simplify** or **Correct reply**, using your own API key.
- Conversations stay in your browser unless you choose **Save conversation**. There are no accounts, ads, or analytics.

<div dir="rtl">

**حریم خصوصی:** در حالت پیش‌فرض (گفتار آفلاین) صدای میکروفون و پاسخ‌های شما فقط روی دستگاه خودتان پردازش می‌شود و به جایی فرستاده نمی‌شود. گفت‌وگوها فقط در مرورگر شما می‌ماند. حساب کاربری، تبلیغ و ردیابی وجود ندارد.

</div>

## About

Coda helps a Deaf or hard-of-hearing person read live captions and type a reply for the app to read aloud. The interface starts in Persian when your browser language is Persian or your device uses the Tehran time zone, and in English otherwise. Choose English or فارسی at the top of the app to save your preference in this browser. Captions, the reply voice, and the on-screen keyboard initially use Persian. Listening, live speech, and both Gemini text rewrites start off on a fresh profile.

## Local development

Use Node.js 24 LTS and npm.

```sh
npm ci
npm run dev
npm test
```

Open the loopback address printed by Wrangler. Vue 3.5.46 and the Vazirmatn font are served from `docs/vendor/` with their licenses. The frontend uses HTML templates and requires no build step.

## Conversation and privacy

- Browser speech uses the browser's recognition service for captions. If there is no browser voice for the reply language, Coda uses Tiny-Ava for replies after the offline models are downloaded. The caption mode stays on Browser speech. Reply editing works while the download is pending.
- **Offline speech** is the default for new profiles. Select **Download offline models** once in the speech mode panel while connected. Coda stores the pinned Shenava Rizeh v1.6 Persian caption model, voice activity detector, Tiny-Ava v2 Persian and English voices, and both runtimes in the current browser. Both speech tools reuse the saved files. If this browser has a v1.5 download, Coda automatically downloads v1.6 when you open the updated app. Offline captions become available once the download finishes and Coda removes the v1.5 files. An interrupted download resumes with the files that are still missing. Optional rewrites use Gemini only when requested.
- Gemini speech sends microphone audio directly from the browser to Gemini Live using a single-use token from the Worker. A selected language biases recognition. Auto detect is available in Gemini mode and displays the detected language when Gemini reports it.
- **Read aloud** reads the current reply on demand while the conversation is paused. **Reading speed** in **Settings** applies to browser voices only. During a conversation, automatic reading starts at sentence punctuation, after an adaptive typing pause of 1.8–4.5 seconds, or at the next space once the pending text reaches 180 Unicode characters. That limit is applied at a word boundary when possible. The shared playback queue reads one chunk at a time. The conversation view shows completed captions and fully played reply chunks in order and labels spoken replies **You**.
- Optional simplification and correction send only the selected text, up to 1,200 Unicode characters. The Worker uses the supplied Gemini key for the current request. The browser stores a non-extractable AES-GCM key and the encrypted API key together in IndexedDB. Scripts on the app origin can use that encryption key.
- Use **Install app** to open Coda from your home screen. On iPhone or iPad, use Safari’s **Add to Home Screen** with **Open as Web App**. Open the installed app online and finish **Download offline models** before using it offline.
- On launch, Coda fetches the app files from the server when reachable and falls back to its saved files offline. **Update** fetches the app files again and reloads after saving the current conversation. Model downloads, recovery data, and exported text files are kept.
- Each active tab saves its own recovery copy in browser storage every 10 seconds while changes are pending and when the page closes normally. The copy includes the unfinished reply. The next visit offers to restore it and lets you choose when several copies are available. Microphone capture and speech playback require a fresh action after restore.

### Debugging browser captions

| Browser and operating system | Caption capture |
| --- | --- |
| Chrome 135+ on Windows, macOS, Linux, and ChromeOS | Uses an explicit microphone track when Chrome identifies itself through browser hints. Other desktop Chrome builds use the browser's default input. [MDN start()](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/start) |
| Android | Chrome 157+ identified through browser hints requests [continuous recognition with interim words](https://github.com/chromium/chromium/commit/becd144e644325b46da9c56b0bb23e95fd36eb8c). Older and unidentified browsers use one utterance per session. |
| Safari on macOS and iOS/iPadOS | Uses the browser's microphone input. On iOS/iPadOS, each recognizer handles one utterance. Siri and system settings can affect availability. [WebKit](https://webkit.org/blog/11648/new-webkit-features-in-safari-14-1/) |
| Edge on Windows and macOS | Uses Edge's default microphone path. Microsoft documents an enterprise policy that can disable recognition. [Microsoft Learn](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-browser-policies/speechrecognitionenabled) |
| Other browsers, including browsers on iOS/iPadOS | Uses recognition when the browser exposes it. Service availability is checked through the result of starting the recognizer. An unavailable service leaves the reply editor and other speech modes available. |

These are capture strategies. Recognition accuracy and available languages depend on the browser's speech service.

On Android, pause the conversation to change **Try continuous listening to reduce beeps and gaps** in **Settings**. If Chrome detects speech but returns no words for 12 seconds, Coda falls back to one utterance at a time for the rest of that conversation session. Android can play a tone and miss speech during restarts. For Persian, **Offline speech** avoids Android recognition restarts.

Select **Browser speech** and start a conversation. If captions stop, open **Browser speech diagnostics** in **Settings** and choose **Copy log** or **Download log**. Coda keeps the most recent 1,000 events in the current page until it is reloaded or closed. The log includes recognition attempts, microphone events, result counts, errors, and restart timing. Enable **Include caption text** before reproducing a cutoff to capture new interim and final text in the export. Turning it off removes the captured text from the current log. Audio and credentials are excluded.

For a live developer console trace, open Coda with `?debugSpeech=1`, enable **Preserve log** in the console, and filter for `Coda Web Speech`.

## Hosting

1. Set `PAGES_ORIGIN` in `wrangler.jsonc` to the exact HTTPS origin of the GitHub Pages site, with the hostname only and no path. For example, use `https://OWNER.github.io` for a project Pages site.
2. Authenticate Wrangler against the intended Cloudflare Workers Free account and run `npm run deploy`. Set `WORKER_ORIGIN` in `docs/config.js` to the deployed HTTPS Worker origin. The Worker URL is public configuration. Gemini credentials are entered in the app.
3. Push the project to the intended GitHub repository. Under **Settings → Pages**, select **Deploy from a branch**, then **main** and **/docs**. Enforce HTTPS.
4. Verify from the actual Pages origin in Chrome and Edge. Use a Gemini project and a network in a Google-supported country outside Iran. Check Persian recognition and voices in each mode, the Live token exchange and language status, stopping playback and capture, key persistence and removal, and the resulting UTF-8 file. During the pilot, check Google model quotas and Cloudflare Worker CPU usage with short and long TTS requests.

Shenava captions run from the static HTTPS Pages site with the same `main` and `/docs` settings. They need a browser that can reach the model and runtime hosts for the initial download. CPU inference uses one WebAssembly thread so it can run on a standard Pages deployment. Check caption latency on the intended devices.

[Shenava browser model](https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.6) · [tinyasr browser runtime](https://github.com/dkaraush/tinyasr/tree/074a32767c4e9a1088355399156372b38ee09354/web)

[GitHub Pages publishing](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/) · [Gemini regions](https://aistudio.google.com/docs/available-regions) · [Gemini Live transcription](https://aistudio.google.com/docs/live-api/live-transcribe)

## Search indexing

After publishing, verify that [Coda’s homepage](https://hamidrezaabroshan.github.io/niusha/) and [sitemap](https://hamidrezaabroshan.github.io/niusha/sitemap.xml) are publicly accessible. Add the homepage URL as a URL-prefix property in [Google Search Console](https://search.google.com/search-console), verify ownership, and submit `sitemap.xml`. Use URL Inspection to request indexing of the homepage. Submit the same sitemap in [Bing Webmaster Tools](https://www.bing.com/webmasters/) after verifying the site there.

## License

Coda is released under the [MIT License](LICENSE). Vue and the Vazirmatn font in `docs/vendor/` keep their own licenses, included beside them. The offline speech models and runtimes downloaded in the browser are covered by their publishers' licenses.
