# PageVoice

Snap or upload up to 20 photos of pages, and PageVoice reads them aloud in order.

- **Works on Android, iPhone and desktop.** "Take photo" opens the phone camera; "Choose photos" picks many at once. On desktop you can also drag images in.
- **On-device text recognition** with [Tesseract.js](https://github.com/naptha/tesseract.js). Each photo is cleaned up first (grayscale, contrast boost, shadow removal with adaptive thresholding, automatic straightening), low-confidence junk is filtered out, and a second pass runs when the first one is unsure.
- **Optional high-accuracy mode** using Google Cloud Vision through a small Vercel function. Much better on angled, curved or shadowy photos. Off unless you add an API key.
- **Read aloud** with the device's built-in voices (Web Speech API). The four best-sounding English voices are shown as one-tap chips, and every installed voice is under "All voices".
- Play/pause, previous/next sentence, speed from 0.5× to 3×, tap any sentence to jump there.
- The sentence being read is highlighted, and the current word is too where the voice supports it (most desktop voices).
- "Fix text" lets you correct recognition mistakes before listening.
- Remembers your voice, speed, last text and position. Keeps the screen awake while reading.
- No build step, no server, no API keys. Plain HTML, CSS and JavaScript.

## Files

```
index.html             page layout
styles.css             styling (light and dark mode)
app.js                 photos, OCR, sentence splitting, playback
icon.svg               app icon
manifest.webmanifest   lets Android "Add to Home screen" as an app
vercel.json            small Vercel config (security headers)
api/ocr.js             optional cloud OCR function (only active with an API key)
```

## Deploy to Vercel

You need a free Vercel account (sign up with GitHub, GitLab, or email at https://vercel.com/signup).

### Option A: from your computer with the Vercel CLI (about 2 minutes)

1. Install Node.js (https://nodejs.org) if you don't have it.
2. Unzip the project and open a terminal in the `pagevoice` folder.
3. Run `npx vercel` and log in when asked.
4. Accept the defaults (answer **No** to "modify these settings?"). Vercel detects a plain static site, so there is nothing to build.
5. You get a preview URL. Run `npx vercel --prod` to publish to your main `*.vercel.app` address.

### Option B: through GitHub (auto-deploys every time you push)

1. Create a new GitHub repository and upload these files to it.
2. In Vercel, click **Add New → Project**, and import the repository.
3. Framework preset: **Other**. Leave the build command and output directory empty.
4. Click **Deploy**.

### Use it on your phone

Android: open your Vercel URL in Chrome, then menu → **Add to Home screen**. iPhone: open it in Safari, tap Share → **Add to Home Screen**. The camera and voices work over HTTPS, which Vercel provides automatically.

## Run locally

Any static file server works, for example `npx serve .` and then open http://localhost:3000. Opening `index.html` directly as a file may block the OCR worker in some browsers.

## Tips for best results

- Take photos straight on, in good light, with the page filling the frame.
- Photograph one page at a time, rather than a two-page spread.
- First use downloads about 4 MB of OCR data. After that it is cached and faster.
- Use **Fix text** to correct any mistakes before listening.
- iPhone: if you hear nothing, check that the ringer/silent switch is not on silent and the volume is up. Better voices can be downloaded in Settings → Accessibility → Spoken Content → Voices → English (look for "Enhanced" or "Premium").
- Voice quality depends on the device. Microsoft Edge on desktop has excellent "Natural" voices. On Android, install or update **Speech Services by Google** from the Play Store, and pick high-quality voices in Settings → Text-to-speech.

## Turn on high-accuracy mode (optional, recommended for real book photos)

On-device recognition works well on flat, well-lit pages shot straight on. For angled shots, curved book pages, two-page spreads or small print, Google Cloud Vision is far more accurate. The first 1,000 pages each month are free; after that it is about $1.50 per 1,000 pages (check current pricing at https://cloud.google.com/vision/pricing).

1. Go to https://console.cloud.google.com, create a project, and enable billing (needed even for the free tier).
2. Open **APIs & Services → Library**, search for **Cloud Vision API**, and click **Enable**.
3. Open **APIs & Services → Credentials → Create credentials → API key**. Click the new key, and under **API restrictions** limit it to the Cloud Vision API.
4. In Vercel, open your project → **Settings → Environment Variables**, and add `GOOGLE_VISION_API_KEY` with the key as its value.
5. Recommended: also add `ACCESS_CODE` with any password you like. The app asks for it once per device, so strangers who find your URL can't spend your quota.
6. Redeploy (Deployments → ⋯ → Redeploy, or `npx vercel --prod`).

A "High-accuracy mode" switch now appears above the Read button. It is on by default, and the app falls back to on-device reading if the cloud call fails. Photos are sent to Google only while that switch is on.

## Upgrade path: studio-quality cloud voices (optional)

Browser voices are free but vary by device. For consistent, very natural voices on every device, add a small Vercel serverless function that calls a cloud text-to-speech API and plays the returned audio. Good options:

- **OpenAI TTS** (`gpt-4o-mini-tts` and similar): simple API, several voices, low cost per character.
- **Google Cloud Text-to-Speech** (Neural2, Studio, Chirp HD voices): generous free tier.
- **Azure AI Speech** (Neural voices): the same voices Edge uses, with a free tier.
- **ElevenLabs**: very expressive voices, paid beyond a small free tier.

Sketch:

1. Add `api/tts.js` that reads `{ text, voice }`, calls the provider with an API key stored as a Vercel environment variable, and returns `audio/mpeg`.
2. In `app.js`, add a "Cloud voices" option to the voice list. When chosen, fetch audio for each sentence (or each paragraph) and play it with an `<audio>` element, moving the highlight on each clip's `ended` event. Prefetch the next sentence so there is no gap.
3. Watch costs: a 20-page book chapter is roughly 40,000 characters.

