// Optional high-accuracy OCR using Google Cloud Vision (DOCUMENT_TEXT_DETECTION).
// Enable by setting GOOGLE_VISION_API_KEY in your Vercel project's environment variables.
// Optional: set ACCESS_CODE so only people who know the code can use your key.

module.exports = async function handler(req, res) {
  const key = process.env.GOOGLE_VISION_API_KEY;
  const accessCode = process.env.ACCESS_CODE;

  if (req.method === 'GET') {
    return res.status(200).json({ enabled: Boolean(key) });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!key) return res.status(503).json({ error: 'Cloud OCR is not configured' });
  if (accessCode && req.headers['x-access-code'] !== accessCode) {
    return res.status(401).json({ error: 'Access code required' });
  }

  const image = req.body && req.body.image;
  if (typeof image !== 'string' || image.length < 100 || image.length > 4_000_000) {
    return res.status(400).json({ error: 'Send { image: <base64 JPEG> } under 3 MB' });
  }

  try {
    const r = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        requests: [{
          image: { content: image },
          features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
          imageContext: { languageHints: ['en'] },
        }],
      }),
    });
    const data = await r.json();
    const result = data.responses && data.responses[0];
    if (!r.ok || !result || result.error) {
      const msg = (result && result.error && result.error.message) || (data.error && data.error.message) || r.statusText;
      return res.status(502).json({ error: `Vision API: ${msg}` });
    }
    const text = (result.fullTextAnnotation && result.fullTextAnnotation.text) || '';
    // Vision returns one line per line; blank lines between blocks become paragraph breaks.
    return res.status(200).json({ text: blocksToParagraphs(result.fullTextAnnotation) || text });
  } catch (err) {
    return res.status(500).json({ error: String(err && err.message || err) });
  }
};

// Rebuild paragraphs from Vision's page > block > paragraph > word > symbol structure.
function blocksToParagraphs(annotation) {
  if (!annotation || !annotation.pages) return '';
  const out = [];
  for (const page of annotation.pages) {
    for (const block of page.blocks || []) {
      if (block.blockType && block.blockType !== 'TEXT') continue;
      for (const para of block.paragraphs || []) {
        let s = '';
        for (const word of para.words || []) {
          for (const sym of word.symbols || []) {
            s += sym.text;
            const br = sym.property && sym.property.detectedBreak && sym.property.detectedBreak.type;
            if (br === 'SPACE' || br === 'SURE_SPACE' || br === 'EOL_SURE_SPACE' || br === 'LINE_BREAK') s += ' ';
            else if (br === 'HYPHEN') s += sym.text === '-' ? '\n' : '-\n';
          }
        }
        s = s.trim();
        if (s) out.push(s);
      }
    }
  }
  return out.join('\n\n');
}
