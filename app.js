/* PageVoice: photos of pages -> OCR (Tesseract.js, on device) -> read aloud (Web Speech API). */
(() => {
  'use strict';

  const MAX_PAGES = 20;
  const STORE_KEY = 'pagevoice:v1';
  // Optional override (used for offline testing / self-hosting the OCR files).
  const OCR_PATHS = window.PAGEVOICE_OCR_PATHS || {};

  const $ = (id) => document.getElementById(id);
  const el = {
    cameraInput: $('cameraInput'), fileInput: $('fileInput'), dropZone: $('dropZone'),
    thumbs: $('thumbs'), pageCount: $('pageCount'), readBtn: $('readBtn'),
    ocrProgress: $('ocrProgress'), ocrLabel: $('ocrLabel'), ocrBar: $('ocrBar'),
    pagesSection: $('pagesSection'), readerSection: $('readerSection'),
    reader: $('reader'), editor: $('editor'), editBtn: $('editBtn'), backBtn: $('backBtn'),
    newSessionBtn: $('newSessionBtn'),
    player: $('player'), voiceChips: $('voiceChips'), voiceSelect: $('voiceSelect'),
    playBtn: $('playBtn'), prevBtn: $('prevBtn'), nextBtn: $('nextBtn'),
    rate: $('rate'), rateOut: $('rateOut'), position: $('position'), toast: $('toast'),
    cloudRow: $('cloudRow'), cloudToggle: $('cloudToggle'),
  };

  /** @type {{id:number, file:File|null, url:string|null, text:string|null}[]} */
  let pages = [];
  let nextId = 1;
  let busy = false;

  // ---------- utils ----------
  let toastTimer;
  function toast(msg, ms = 3500) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.toast.hidden = true), ms);
  }
  const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function loadStore() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
  }
  function saveStore(patch) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ ...loadStore(), ...patch })); } catch { /* quota */ }
  }

  // ---------- page management ----------
  function addFiles(fileList) {
    const files = [...fileList].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    const room = MAX_PAGES - pages.length;
    if (room <= 0) { toast(`You can add up to ${MAX_PAGES} pages.`); return; }
    if (files.length > room) toast(`Only the first ${room} added (limit ${MAX_PAGES} pages).`);
    for (const file of files.slice(0, room)) {
      pages.push({ id: nextId++, file, url: URL.createObjectURL(file), text: null });
    }
    renderThumbs();
  }

  function renderThumbs() {
    el.thumbs.innerHTML = '';
    pages.forEach((p, i) => {
      const li = document.createElement('li');
      li.className = 'thumb';
      li.innerHTML = `
        ${p.url ? `<img src="${p.url}" alt="Page ${i + 1}" />` : `<div style="aspect-ratio:3/4;display:grid;place-items:center" class="muted small-text">Saved text</div>`}
        <span class="num">${i + 1}</span>
        ${p.text !== null ? '<span class="done">✓ read</span>' : ''}
        <div class="actions">
          <button type="button" data-act="up" aria-label="Move page ${i + 1} earlier" ${i === 0 ? 'disabled' : ''}>←</button>
          <button type="button" data-act="down" aria-label="Move page ${i + 1} later" ${i === pages.length - 1 ? 'disabled' : ''}>→</button>
          <button type="button" data-act="del" aria-label="Remove page ${i + 1}">✕</button>
        </div>`;
      li.querySelector('.actions').addEventListener('click', (e) => {
        const act = e.target.closest('button')?.dataset.act;
        if (!act || busy) return;
        if (act === 'up' && i > 0) [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]];
        if (act === 'down' && i < pages.length - 1) [pages[i + 1], pages[i]] = [pages[i], pages[i + 1]];
        if (act === 'del') { if (p.url) URL.revokeObjectURL(p.url); pages.splice(i, 1); }
        renderThumbs();
      });
      el.thumbs.appendChild(li);
    });
    el.pageCount.textContent = pages.length ? `${pages.length} of ${MAX_PAGES} pages` : '';
    el.readBtn.disabled = !pages.length || busy;
    el.newSessionBtn.hidden = !pages.length;
  }

  el.cameraInput.addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  el.fileInput.addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach((t) => el.dropZone.addEventListener(t, (e) => { e.preventDefault(); el.dropZone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => el.dropZone.addEventListener(t, (e) => { e.preventDefault(); el.dropZone.classList.remove('over'); }));
  el.dropZone.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));

  // ---------- OCR ----------
  let workerPromise = null;
  let currentOcrPage = 0;
  let totalToOcr = 1;
  let passNote = '';

  function getWorker() {
    if (!workerPromise) {
      if (!window.Tesseract) throw new Error('OCR library failed to load. Check your connection and reload.');
      workerPromise = (async () => {
        const worker = await Tesseract.createWorker('eng', 1, {
          ...OCR_PATHS,
          logger: (m) => {
            if (m.status === 'recognizing text') setProgress(currentOcrPage, m.progress);
          },
        });
        await worker.setParameters({
          // "Single column of text of variable sizes": keeps reading order on skewed or angled
          // phone photos far better than the defaults in our tests.
          tessedit_pageseg_mode: '4',
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
        });
        return worker;
      })();
      workerPromise.catch(() => { workerPromise = null; });
    }
    return workerPromise;
  }

  function setProgress(done, frac) {
    const pct = Math.min(100, Math.round(((done + (frac || 0)) / totalToOcr) * 100));
    el.ocrBar.style.width = `${pct}%`;
    if (frac !== undefined) el.ocrLabel.textContent = `Reading page ${done + 1} of ${totalToOcr}${passNote}… ${pct}%`;
  }

  // Load a photo (EXIF rotation applied by the browser) and scale it so text is a good size for OCR.
  async function loadToCanvas(file, maxSide, maxPixels, minSide) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = img.naturalWidth, h = img.naturalHeight;
      let scale = Math.min(1, maxSide / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
      if (minSide && Math.max(w, h) * scale < minSide) scale = minSide / Math.max(w, h);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // Grayscale + contrast stretch, and an adaptive-threshold (black and white) version that removes
  // shadows and uneven lighting. Done with plain pixel math so it also works on iPhone Safari.
  function preprocess(canvas) {
    const w = canvas.width, h = canvas.height, n = w * h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, w, h);
    const px = img.data;
    const gray = new Uint8ClampedArray(n);
    const hist = new Uint32Array(256);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const g = (px[j] * 299 + px[j + 1] * 587 + px[j + 2] * 114) / 1000;
      gray[i] = g;
      hist[gray[i]]++;
    }
    // Contrast stretch between the 1st and 99th percentile.
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.01) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.01) { hi = v; break; } }
    const range = Math.max(1, hi - lo);
    for (let i = 0; i < n; i++) gray[i] = ((gray[i] - lo) * 255) / range;

    // Bradley adaptive threshold using an integral image.
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += gray[y * w + x];
        integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + rowSum;
      }
    }
    const half = Math.max(8, Math.round(Math.max(w, h) / 50));
    const T = 0.15;
    const bin = new Uint8ClampedArray(n);
    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - half), y2 = Math.min(h - 1, y + half);
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - half), x2 = Math.min(w - 1, x + half);
        const count = (x2 - x1 + 1) * (y2 - y1 + 1);
        const sum = integral[(y2 + 1) * (w + 1) + x2 + 1] - integral[y1 * (w + 1) + x2 + 1]
          - integral[(y2 + 1) * (w + 1) + x1] + integral[y1 * (w + 1) + x1];
        bin[y * w + x] = gray[y * w + x] * count <= sum * (1 - T) ? 0 : 255;
      }
    }

    const toCanvas = (arr) => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const cctx = c.getContext('2d');
      const out = cctx.createImageData(w, h);
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        out.data[j] = out.data[j + 1] = out.data[j + 2] = arr[i];
        out.data[j + 3] = 255;
      }
      cctx.putImageData(out, 0, 0);
      return c;
    };
    return { gray: toCanvas(gray), bin: toCanvas(bin) };
  }

  const freeCanvas = (c) => { if (c) { c.width = 0; c.height = 0; } };

  // Build clean text from Tesseract's layout, dropping low-confidence junk (photo edges, pictures, noise).
  function extractText(data) {
    const paras = [];
    let letters = 0, confSum = 0, confChars = 0;
    for (const block of data.blocks || []) {
      for (const para of block.paragraphs || []) {
        const lines = [];
        for (const line of para.lines || []) {
          const words = (line.words || []).filter((wd) => wd.text && wd.text.trim());
          if (!words.length) continue;
          const lineText = words.map((wd) => wd.text).join(' ');
          const nonSpace = lineText.replace(/\s/g, '').length;
          const lineLetters = (lineText.match(/\p{L}/gu) || []).length;
          const conf = words.reduce((s, wd) => s + wd.confidence * wd.text.length, 0)
            / words.reduce((s, wd) => s + wd.text.length, 0);
          if (conf < 55 || lineLetters / nonSpace < 0.55 || lineLetters < 2) continue;
          const kept = words.filter((wd) => !(wd.confidence < 45 && !/\p{L}{2}/u.test(wd.text)));
          if (!kept.length) continue;
          lines.push(kept.map((wd) => wd.text).join(' '));
          for (const wd of kept) {
            const L = (wd.text.match(/\p{L}/gu) || []).length;
            letters += L; confSum += wd.confidence * L; confChars += L;
          }
        }
        if (lines.length) paras.push(lines.join('\n'));
      }
    }
    const conf = confChars ? confSum / confChars : 0;
    return { text: cleanText(paras.join('\n\n')), letters, conf, score: letters * (conf / 100) ** 2 };
  }

  // Turn OCR output into readable paragraphs.
  function cleanText(raw) {
    const paras = raw
      .replace(/\r/g, '')
      .replace(/(\p{L})[-‐‑­]\n(\p{L})/gu, '$1$2')   // re-join hyphenated line breaks
      .replace(/[ \t]+/g, ' ')
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s*\n\s*/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim())
      .filter((p) => p.length > 1 && /[\p{L}\p{N}]/u.test(p));
    // Re-join paragraphs that were split mid-sentence (common with photos).
    const out = [];
    for (const p of paras) {
      const prev = out[out.length - 1];
      if (prev && !/[.!?:;"”’)\]]$/.test(prev) && /^[\p{Ll}\d(“"]/u.test(p)) out[out.length - 1] = `${prev} ${p}`;
      else out.push(p);
    }
    return out.join('\n\n');
  }

  async function ocrOnDevice(file) {
    const worker = await getWorker();
    const canvas = await loadToCanvas(file, 3000, 7.5e6, 1800);
    const { gray, bin } = preprocess(canvas);
    freeCanvas(canvas);
    try {
      passNote = '';
      const a = extractText((await worker.recognize(bin, { rotateAuto: true }, { blocks: true, text: false })).data);
      if (a.conf >= 82 && a.letters > 40) return a.text;
      // Not confident: try the grayscale version too and keep whichever reads better.
      passNote = ' (double-checking)';
      const b = extractText((await worker.recognize(gray, { rotateAuto: true }, { blocks: true, text: false })).data);
      return (b.score > a.score ? b : a).text;
    } finally {
      passNote = '';
      freeCanvas(gray); freeCanvas(bin);
    }
  }

  // ---- Optional cloud OCR (enabled when the /api/ocr function has a key configured) ----
  let cloudAvailable = false;
  async function detectCloud() {
    try {
      const r = await fetch('/api/ocr', { method: 'GET' });
      if (!r.ok) return;
      const j = await r.json();
      cloudAvailable = !!j.enabled;
      if (cloudAvailable) {
        el.cloudRow.hidden = false;
        el.cloudToggle.checked = loadStore().cloud !== false;
      }
    } catch { /* static hosting without functions: on-device only */ }
  }
  el.cloudToggle.addEventListener('change', () => saveStore({ cloud: el.cloudToggle.checked }));

  async function ocrCloud(file) {
    const canvas = await loadToCanvas(file, 2400, 6e6, 0);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    freeCanvas(canvas);
    const b64 = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).split(',')[1]);
      fr.onerror = rej;
      fr.readAsDataURL(blob);
    });
    const headers = { 'content-type': 'application/json' };
    const code = loadStore().accessCode;
    if (code) headers['x-access-code'] = code;
    let r = await fetch('/api/ocr', { method: 'POST', headers, body: JSON.stringify({ image: b64 }) });
    if (r.status === 401) {
      const entered = prompt('Enter the access code for high-accuracy mode:');
      if (!entered) throw new Error('No access code');
      saveStore({ accessCode: entered });
      headers['x-access-code'] = entered;
      r = await fetch('/api/ocr', { method: 'POST', headers, body: JSON.stringify({ image: b64 }) });
    }
    if (!r.ok) throw new Error(`cloud OCR failed (${r.status})`);
    const j = await r.json();
    return cleanText(j.text || '');
  }

  async function runOcr() {
    const todo = pages.filter((p) => p.text === null);
    if (!todo.length) return true;
    busy = true;
    renderThumbs();
    el.ocrProgress.hidden = false;
    totalToOcr = todo.length;
    currentOcrPage = 0;
    setProgress(0);
    const useCloud = cloudAvailable && el.cloudToggle.checked;
    el.ocrLabel.textContent = useCloud ? 'Sending pages for high-accuracy reading…' : 'Loading text recognition (first time only)…';
    let cloudFailed = false;
    try {
      for (let i = 0; i < todo.length; i++) {
        currentOcrPage = i;
        setProgress(i, 0);
        let text = null;
        if (useCloud && !cloudFailed) {
          try { text = await ocrCloud(todo[i].file); } catch (err) {
            console.warn(err);
            cloudFailed = true;
            toast('High-accuracy mode is unavailable right now. Reading on this device instead.', 5000);
          }
        }
        if (text === null) text = await ocrOnDevice(todo[i].file);
        todo[i].text = text;
        renderThumbs();
      }
      setProgress(todo.length);
      return true;
    } catch (err) {
      console.error(err);
      toast(`Couldn't read the pages: ${err.message || err}`, 6000);
      return false;
    } finally {
      busy = false;
      el.ocrProgress.hidden = true;
      renderThumbs();
    }
  }

  el.readBtn.addEventListener('click', async () => {
    if (!(await runOcr())) return;
    saveStore({ pages: pages.map((p) => p.text), index: 0 });
    openReader(0);
  });

  // ---------- reader: sentences ----------
  /** @type {{text:string, page:number}[]} */
  let sentences = [];
  let index = 0;

  const segmenter = 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;
  function splitSentences(paragraph) {
    let parts = segmenter
      ? [...segmenter.segment(paragraph)].map((s) => s.segment)
      : paragraph.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [paragraph];
    parts = parts.map((s) => s.trim()).filter(Boolean);
    // Very long sentences can get cut off by some speech engines: split them gently.
    const out = [];
    for (const s of parts) {
      if (s.length <= 240) { out.push(s); continue; }
      let rest = s;
      while (rest.length > 240) {
        let cut = Math.max(rest.lastIndexOf(', ', 220), rest.lastIndexOf('; ', 220));
        if (cut < 80) cut = rest.lastIndexOf(' ', 220);
        if (cut < 1) cut = 220;
        out.push(rest.slice(0, cut + 1).trim());
        rest = rest.slice(cut + 1).trim();
      }
      if (rest) out.push(rest);
    }
    return out;
  }

  function buildReader() {
    sentences = [];
    const html = [];
    pages.forEach((p, pi) => {
      html.push(`<h2>Page ${pi + 1}</h2>`);
      const text = (p.text || '').trim();
      if (!text) { html.push('<p class="empty">No text found on this page.</p>'); return; }
      for (const para of text.split(/\n\n+/)) {
        const spans = splitSentences(para).map((s) => {
          const i = sentences.push({ text: s, page: pi }) - 1;
          return `<span class="s" data-i="${i}">${escapeHtml(s)}</span>`;
        });
        html.push(`<p>${spans.join(' ')}</p>`);
      }
    });
    el.reader.innerHTML = html.join('');
  }

  function openReader(startIndex) {
    buildReader();
    if (!sentences.length) {
      toast('No readable text was found. Try clearer, well-lit photos taken straight on.', 6000);
      return;
    }
    el.pagesSection.hidden = true;
    el.readerSection.hidden = false;
    el.player.hidden = false;
    el.editor.hidden = true;
    el.reader.hidden = false;
    el.editBtn.textContent = 'Fix text';
    document.body.style.setProperty('--player-h', `${el.player.offsetHeight}px`);
    index = Math.min(startIndex || 0, sentences.length - 1);
    highlight(index, false);
    window.scrollTo({ top: 0 });
  }

  el.reader.addEventListener('click', (e) => {
    const s = e.target.closest('.s');
    if (!s) return;
    index = Number(s.dataset.i);
    speakFrom(index);
  });

  el.backBtn.addEventListener('click', () => {
    stop();
    el.readerSection.hidden = true;
    el.player.hidden = true;
    el.pagesSection.hidden = false;
    renderThumbs();
  });

  el.newSessionBtn.addEventListener('click', () => {
    if (!confirm('Remove all pages and start over?')) return;
    stop();
    pages.forEach((p) => p.url && URL.revokeObjectURL(p.url));
    pages = [];
    sentences = [];
    saveStore({ pages: [], index: 0 });
    el.readerSection.hidden = true;
    el.player.hidden = true;
    el.pagesSection.hidden = false;
    renderThumbs();
  });

  // Edit OCR text (to fix recognition mistakes)
  el.editBtn.addEventListener('click', () => {
    if (el.editor.hidden) {
      stop();
      el.editor.innerHTML = pages.map((p, i) =>
        `<label for="ed${i}">Page ${i + 1}</label><textarea id="ed${i}" data-i="${i}">${escapeHtml(p.text || '')}</textarea>`
      ).join('');
      el.editor.hidden = false;
      el.reader.hidden = true;
      el.editBtn.textContent = 'Done';
    } else {
      el.editor.querySelectorAll('textarea').forEach((t) => { pages[Number(t.dataset.i)].text = t.value.trim(); });
      saveStore({ pages: pages.map((p) => p.text), index: 0 });
      openReader(0);
    }
  });

  // ---------- speech ----------
  const synth = window.speechSynthesis;
  let voices = [];
  let voice = null;
  let rate = 1;
  let playing = false;
  let token = 0;
  let wakeLock = null;

  function friendlyName(v) {
    return v.name
      .replace(/^(Microsoft|Google|Apple)\s+/i, '')
      .replace(/\s*Online\s*\(Natural\)/i, '')
      .replace(/\s*-\s*English.*$/i, '')
      .replace(/\s*\(.*?\)\s*/g, ' ')
      .trim() || v.name;
  }
  function localeTag(v) {
    const r = (v.lang || '').split(/[-_]/)[1];
    return r ? r.toUpperCase() : '';
  }
  // Higher score = more natural-sounding voice, generally.
  function voiceScore(v) {
    const n = v.name.toLowerCase();
    let s = 0;
    if (/natural|neural|wavenet|premium|enhanced|siri/.test(n)) s += 50;
    if (/google/.test(n)) s += 25;
    if (/samantha|daniel|karen|moira|ava|allison|aria|jenny|guy|libby|ryan|sonia/.test(n)) s += 15;
    if (!v.localService) s += 5;
    if (/^en[-_](us|gb)/i.test(v.lang)) s += 8;
    if (/espeak|compact|novelty|bells|bad news|bubbles|cellos|zarvox|whisper|trinoids|wobble|organ|boing|jester|superstar|albert|fred|junior|ralph|grandma|grandpa|rocko|shelley|sandy|flo|eddy|reed/.test(n)) s -= 60;
    return s;
  }

  function pickFeatured(list) {
    // Pick up to 4 good voices, preferring variety in accent / name.
    const sorted = [...list].sort((a, b) => voiceScore(b) - voiceScore(a));
    const out = [];
    const seenLocale = new Map();
    for (const v of sorted) {
      if (out.length >= 4) break;
      const loc = localeTag(v);
      if ((seenLocale.get(loc) || 0) >= 2) continue;
      if (out.some((o) => friendlyName(o) === friendlyName(v))) continue;
      out.push(v);
      seenLocale.set(loc, (seenLocale.get(loc) || 0) + 1);
    }
    for (const v of sorted) { if (out.length >= 4) break; if (!out.includes(v)) out.push(v); }
    return out;
  }

  function loadVoices() {
    if (!synth) return;
    const all = synth.getVoices();
    if (!all.length) {
      el.voiceChips.innerHTML = '<span class="muted small-text">Loading voices… (if none appear, install a text-to-speech voice in your device settings)</span>';
      return;
    }
    voices = all.filter((v) => /^en/i.test(v.lang));
    if (!voices.length) voices = all;
    const saved = loadStore().voice;
    const featured = pickFeatured(voices);
    voice = voices.find((v) => v.voiceURI === saved) || featured[0] || voices[0];

    el.voiceChips.innerHTML = '';
    const chipSet = featured.includes(voice) ? featured : [voice, ...featured.slice(0, 3)];
    chipSet.forEach((v) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'voice-chip';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(v === voice));
      b.innerHTML = `${escapeHtml(friendlyName(v))}${localeTag(v) ? `<small>${localeTag(v)}</small>` : ''}`;
      b.addEventListener('click', () => setVoice(v));
      el.voiceChips.appendChild(b);
    });

    el.voiceSelect.innerHTML = [...voices]
      .sort((a, b) => voiceScore(b) - voiceScore(a))
      .map((v) => `<option value="${escapeHtml(v.voiceURI)}" ${v === voice ? 'selected' : ''}>${escapeHtml(v.name)} (${escapeHtml(v.lang)})</option>`)
      .join('');
  }

  function setVoice(v) {
    voice = v;
    saveStore({ voice: v.voiceURI });
    loadVoices();
    if (playing) speakFrom(index); // restart current sentence in new voice
  }
  el.voiceSelect.addEventListener('change', () => {
    const v = voices.find((x) => x.voiceURI === el.voiceSelect.value);
    if (v) setVoice(v);
  });

  function setRate(r) {
    rate = Math.round(r * 10) / 10;
    el.rate.value = String(rate);
    el.rateOut.textContent = `${rate.toFixed(1)}×`;
  }
  el.rate.addEventListener('input', () => setRate(Number(el.rate.value)));
  el.rate.addEventListener('change', () => {
    saveStore({ rate });
    if (playing) speakFrom(index);
  });

  function highlight(i, scroll = true) {
    el.reader.querySelectorAll('.s.active').forEach((n) => {
      n.classList.remove('active');
      n.textContent = sentences[Number(n.dataset.i)].text; // drop word <mark>
    });
    const node = el.reader.querySelector(`.s[data-i="${i}"]`);
    if (node) {
      node.classList.add('active');
      if (scroll) {
        const r = node.getBoundingClientRect();
        const bottomLimit = window.innerHeight - el.player.offsetHeight - 40;
        if (r.top < 70 || r.bottom > bottomLimit) node.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
    const s = sentences[i];
    el.position.textContent = s ? `Page ${s.page + 1} · ${i + 1} / ${sentences.length}` : '';
    saveStore({ index: i });
  }

  function markWord(i, charIndex, charLength) {
    const node = el.reader.querySelector(`.s[data-i="${i}"]`);
    if (!node) return;
    const text = sentences[i].text;
    let end = charLength ? charIndex + charLength : charIndex + (text.slice(charIndex).search(/\s|$/));
    if (end <= charIndex) end = text.length;
    node.innerHTML = `${escapeHtml(text.slice(0, charIndex))}<mark>${escapeHtml(text.slice(charIndex, end))}</mark>${escapeHtml(text.slice(end))}`;
  }

  function setPlayingUi(on) {
    el.playBtn.textContent = on ? '⏸' : '▶';
    el.playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
  }

  async function keepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => (wakeLock = null));
      } else if (!on && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch { /* not allowed, ignore */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && playing) keepAwake(true); });

  function speakFrom(i) {
    if (!synth) { toast('Speech is not supported in this browser. Try Chrome or Edge.'); return; }
    if (!sentences.length) return;
    index = Math.max(0, Math.min(i, sentences.length - 1));
    if (!voices.length) loadVoices();
    const wasBusy = synth.speaking || synth.pending;
    const myToken = ++token;
    playing = true;
    setPlayingUi(true);
    keepAwake(true);
    if (wasBusy) synth.cancel();
    highlight(index);

    const u = new SpeechSynthesisUtterance(sentences[index].text);
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    u.rate = rate;
    u.pitch = 1;
    u.onboundary = (e) => {
      if (myToken !== token || e.name === 'sentence') return;
      markWord(index, e.charIndex, e.charLength);
    };
    u.onend = () => {
      if (myToken !== token) return;
      if (index < sentences.length - 1) speakFrom(index + 1);
      else { stop(); index = 0; toast('Finished reading.'); }
    };
    u.onerror = (e) => {
      if (myToken !== token || e.error === 'interrupted' || e.error === 'canceled') return;
      console.warn('speech error', e.error);
      stop();
      toast(e.error === 'not-allowed' ? 'Tap play to start audio.' : "Couldn't play that voice. Try another voice.");
    };
    if (!wasBusy) {
      // Speak right away, inside the tap: iPhone Safari only allows speech started by a user gesture.
      if (synth.paused) synth.resume();
      synth.speak(u);
    } else {
      // Small delay avoids a Chrome bug where speak() right after cancel() is dropped.
      setTimeout(() => {
        if (myToken !== token) return;
        if (synth.paused) synth.resume();
        synth.speak(u);
      }, 60);
    }
  }

  // Pause is implemented as stop-and-remember, which is far more reliable on Android than synth.pause().
  function stop() {
    token++;
    playing = false;
    setPlayingUi(false);
    keepAwake(false);
    if (synth) synth.cancel();
  }

  el.playBtn.addEventListener('click', () => (playing ? stop() : speakFrom(index)));
  el.prevBtn.addEventListener('click', () => { if (playing) speakFrom(index - 1); else { index = Math.max(0, index - 1); highlight(index); } });
  el.nextBtn.addEventListener('click', () => { if (playing) speakFrom(index + 1); else { index = Math.min(sentences.length - 1, index + 1); highlight(index); } });
  document.addEventListener('keydown', (e) => {
    if (el.player.hidden || e.target.closest('textarea, input, select')) return;
    if (e.code === 'Space') { e.preventDefault(); el.playBtn.click(); }
    if (e.code === 'ArrowRight') el.nextBtn.click();
    if (e.code === 'ArrowLeft') el.prevBtn.click();
  });
  window.addEventListener('pagehide', () => synth && synth.cancel());
  window.addEventListener('resize', () => { if (!el.player.hidden) document.body.style.setProperty('--player-h', `${el.player.offsetHeight}px`); });

  // ---------- init ----------
  function init() {
    detectCloud();
    const store = loadStore();
    setRate(Number(store.rate) || 1);
    if (synth) {
      loadVoices();
      if (synth.addEventListener) synth.addEventListener('voiceschanged', loadVoices);
      else synth.onvoiceschanged = loadVoices;
      setTimeout(loadVoices, 1000); // some iOS versions never fire voiceschanged
    } else {
      toast('This browser cannot speak text. Please use Chrome, Edge or Safari.', 8000);
    }
    // Restore last session's text (photos are not stored, only their text).
    if (Array.isArray(store.pages) && store.pages.length) {
      pages = store.pages.map((text) => ({ id: nextId++, file: null, url: null, text: text || '' }));
      renderThumbs();
      openReader(Number(store.index) || 0);
    } else {
      renderThumbs();
    }
  }
  init();
})();
