# Research for the mobile redesign

Date: 2026-12-22. This is desk research. No Deaf person has been interviewed yet, so treat the design choices as proposals to test.

## خلاصه

- در گوشی ۳۶۰×۶۴۰، کادر پاسخ حتی هنگام گفت‌وگو پایین‌تر از صفحه است و کاربر باید اسکرول کند.
- شکایت‌های پرتکرار در نظر کاربران برنامه‌های مشابه: هزینهٔ پنهان، دقت پایین، و قطع شدن بدون اطلاع.
- پیشنهاد: نشانگر صحبت در بالا، زیرنویس بزرگ در وسط، پاسخ و پاسخ‌های آماده در پایین، همه بدون اسکرول.
- هنوز با کاربر ناشنوا مصاحبه نشده است. این کار باید پیش از قطعی شدن طراحی انجام شود.

## Coda on a phone today

Measured in Chrome at release 17, English, Browser speech, with a simulated conversation running. Values are pixels from the top of the page.

| Screen | Captions | Reply box | Read aloud | Quick replies | Page height |
| --- | --- | --- | --- | --- | --- |
| 360 × 640 | 362–509 | 676–782 | 791–839 | 848–944 | 1160 |
| 390 × 844 | 362–556 | 723–829 | 838–886 | 895–939 | 1134 |

On the smaller screen the whole reply side is below the first screen. Captions take 147 of 640 pixels. In Persian everything sits lower: the reply box starts at 803. The main causes are the face-to-face explanation, two panel headings, and tools that are rarely needed during a conversation.

## Store reviews

The 250 most recent US App Store reviews available for each of three apps, read on 2026-12-22. Low means 1 to 3 stars. Themes are keyword matches, so they overlap and are approximate.

| Theme, in low reviews | Live Transcribe for iPhone (113 low) | Ava (112 low) | Rylo, formerly Nagish (79 low) |
| --- | --- | --- | --- |
| Price or subscription | 70 | 34 | 4 |
| Accuracy | 10 | 21 | 3 |
| Stops, crashes, glitches | 4 | 22 | 6 |
| Noise or distance | 8 | 4 | 1 |
| Saved history | 0 | 11 | 0 |

Reviews that shaped the proposals, shortened:

- **Silent stops.** An Ava user found captions had paused without warning and noticed only halfway through a conversation.
- **Nothing in the way.** An Ava user wrote that survey prompts appeared mid-conversation and made the app unusable at home.
- **Replies aloud.** A Live Transcribe user wished the app could speak their message to other people. Coda does this.
- **Clear start and pause.** One user could not work out how to start, and another could not find a way to pause.
- **Going back and correcting.** A user asked to pause, scroll back and correct the transcript. Coda has caption editing.
- **Large text** is praised by several families.

Limits: US and mostly English reviews, often from people who lost hearing later in life or from relatives. Reviewers with strong opinions are over-represented. Google Play showed only three reviews without signing in. Persian reviews could not be read in bulk; a search summary of [a Persian speech-to-text app](https://cafebazaar.ir/app/com.bbgroup.speechtotext) mentions sentences being cut off before the last words.

## Similar apps

[Google Live Transcribe](https://support.google.com/accessibility/android/answer/9158064?hl=en) offers:

- a sound indicator at the top of the screen
- typing a message, enlarging it, and reading it aloud
- pinch and a slider for text size
- a hold button that freezes the text while listening continues
- a view for the other person on foldable phones

It does not caption phone calls.

## Published studies

The full papers could not be opened from the development machine. These points come from search summaries and need checking against the papers.

- How the hearing person speaks, including pace, clarity and eye contact, [affects how satisfied Deaf and hard-of-hearing people are](https://par.nsf.gov/biblio/10355407) with a captioned conversation.
- Showing the recogniser's confidence inside captions interested participants, but they [preferred familiar captions and worried about distraction](https://www.springerprofessional.de/doi/10.1145/3132525.3132541).
- People using AI replies in other communication aids want to [edit and remove suggestions](https://discovery.ucl.ac.uk/10185220/1/3544548.3581560.pdf). The participants were not Deaf users.

## Proposals

1. **Speaking indicator at the top.** It shows off, starting, ready, sound and speech, each with its own shape and words. *Why:* silent stops in reviews, the sound indicator in Live Transcribe, and the product designers' feedback.
2. **The indicator pulses only while sound arrives.** It never flashes, and it stays still when the device asks for reduced motion. Pausing the conversation stops it. *Why:* continuous motion beside text distracts, and [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide) limits it.
3. **Captions, reply box and actions fit one screen**, including while a keyboard is open. *Why:* the measurements above.
4. **Quick replies as a visible row** beside the reply box. *Why:* typing is slower than speech, and the current menu hides them.
5. **Rare tools move to a More menu:** introduce me, face to face, save, new conversation and install. *Why:* they push the conversation off the screen.
6. **No surveys or prompts during a conversation**, and an error stays visible when listening stops. *Why:* the Ava reviews.

Not proposed: speaker identification. Coda is for two people, and one microphone cannot do it reliably.

## Still to do

- Interview 3 to 5 Deaf Persian speakers, including people whose first language is Persian Sign Language. Persian text may be a second language for them.
- Watch each person hold one conversation with the current screen and one with the new screen.
- Ask: How do you notice that someone has started or finished speaking? Where is your phone? What do you reply most often? What would you never want read aloud?
- Read recent Persian reviews on Cafe Bazaar and Myket.
