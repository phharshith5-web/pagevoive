# PageVoice

Snap or upload up to 20 photos of pages, and PageVoice reads them aloud in order.

- **Works on Android and desktop.** "Take photo" opens the phone camera; "Choose photos" picks many at once. On desktop you can also drag images in.
- **On-device text recognition** with [Tesseract.js](https://github.com/naptha/tesseract.js). Photos never leave the device.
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

### Use it on Android

Open your Vercel URL in Chrome, then use the menu → **Add to Home screen** to get an app icon. The camera and voices work over HTTPS, which Vercel provides automatically.

## Run locally

Any static file server works, for example `npx serve .` and then open http://localhost:3000. Opening `index.html` directly as a file may block the OCR worker in some browsers.

## Tips for best results

- Take photos straight on, in good light, with the page filling the frame.
- First use downloads about 4 MB of OCR data. After that it is cached and faster.
- Voice quality depends on the device. Microsoft Edge on desktop has excellent "Natural" voices. On Android, install or update **Speech Services by Google** from the Play Store, and pick high-quality voices in Settings → Text-to-speech.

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

Better OCR can be added the same way (for example a vision model or Google Cloud Vision) if Tesseract struggles with handwriting or complex layouts.
