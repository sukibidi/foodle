/**
 * pdf-ocr.js — browser-side menu reader.
 *
 * Reads a PDF menu (digital text layer or scanned image) and returns
 * structured menu items. Everything is served locally from /ocr/vendor;
 * no CDN is contacted at runtime.
 *
 *   import { extractMenuFromPdf } from '/ocr/pdf-ocr.js';
 *   const res = await extractMenuFromPdf(file, { onProgress });
 *
 * res = {
 *   pages: number,
 *   text: string,                                  // raw text, pages split by "\f"
 *   items: [{ name, priceSen, confidence }],        // document order
 *   usedOcr: boolean,
 *   warnings: string[]
 * }
 */

/* ------------------------------------------------------------------ config */

const MAX_BYTES = 20 * 1024 * 1024;   // 20 MB upload ceiling
const MAX_PAGES = 30;                 // guard against pathological documents
const TEXT_LAYER_MIN_CHARS = 40;      // below this a page is treated as scanned
const DEFAULT_OCR_SCALE = 2.0;
const MAX_PRICE_SEN = 200000;         // RM 2000

const BASE = new URL('.', import.meta.url).href;
const VENDOR = BASE + 'vendor/';

const PDF_MODULE_URL = VENDOR + 'pdf.mjs';
const PDF_WORKER_URL = VENDOR + 'pdf.worker.mjs';
const TESS_MODULE_URL = VENDOR + 'tesseract.esm.min.js';
const TESS_WORKER_URL = VENDOR + 'worker.min.js';
const TESS_CORE_DIR = VENDOR + 'tesseract-core';
const TESS_LANG_DIR = VENDOR; // eng.traineddata.gz lives here
const STANDARD_FONTS_URL = VENDOR + 'standard_fonts/';
const PDF_WASM_URL = VENDOR + 'pdfwasm/';

const HEADER_FOOTER = [
  /\btotal\b/i,
  /\bsub[\s-]*total\b/i,
  /\bsst\b/i,
  /\bservice\s*charge\b/i,
  /\bthank\s*you\b/i,
  /\bpage\s*\d+/i,
  /\bpage\s*$/i,
];

/* ------------------------------------------------------------- small utils */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function normaliseSpace(s) {
  return String(s).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

function stripDecorations(line) {
  let s = normaliseSpace(line);
  // leading bullets / dashes / asterisks
  s = s.replace(/^[•·‣▪◦●*+\-\u2013\u2014>»]+\s*/, '');
  // leading list numbers: "1.", "12)", "3 -"
  s = s.replace(/^\d{1,3}[.)]\s+/, '').replace(/^\d{1,3}[.)](?=[A-Za-z])/, '');
  s = s.replace(/^\d{1,3}\s*[-\u2013\u2014]\s+/, '');
  // trailing dots / colons / pipes used as leader lines
  s = s.replace(/[\s.:;|\u2026]+$/, '');
  return normaliseSpace(s);
}

/** "12.50" -> 1250, "12" -> 1200, "RM 1,234.50" -> 123450, "12,50" -> 1250 */
function priceToSen(raw) {
  let t = String(raw).replace(/[^\d.,]/g, '');
  if (!t) return null;
  // treat a lone comma as a decimal separator, otherwise drop thousands commas
  if (t.includes(',') && !t.includes('.')) {
    t = t.replace(/,(\d{1,2})$/, '.$1').replace(/,/g, '');
  } else {
    t = t.replace(/,/g, '');
  }
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [ringgit, cents = ''] = t.split('.');
  const sen = Number(ringgit) * 100 + Number((cents + '00').slice(0, 2));
  if (!Number.isFinite(sen) || sen <= 0 || sen > MAX_PRICE_SEN) return null;
  return sen;
}

function looksLikeHeader(line) {
  return HEADER_FOOTER.some((re) => re.test(line));
}

function nameIsUsable(name) {
  if (name.length < 3) return false;
  if (!/[A-Za-z\u00C0-\u024F]/.test(name)) return false;
  const letters = (name.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  if (letters < 3) return false;
  if (name.length > 80) return false;
  if (name.split(' ').length > 12) return false;
  return true;
}

/* ----------------------------------------------------------------- parsing */

// A price token: optional RM/MYR prefix, 1-4 digits, optional 1-2 decimals.
const PRICE_TOKEN = /(?:\bRM|\bMYR)?\s?(\d{1,4}(?:[.,]\d{1,2})?)/gi;

// OCR often loses the decimal point: "Nasi Lemak 12 50" -> "12.50".
// Only repair "nn nn" pairs, never a token that already has a separator.
const LOST_DECIMAL = /(?<![\d.,])(\d{1,4})\s+(\d{2})(?=\s|$)/g;

function repairLostDecimals(line) {
  return line.replace(LOST_DECIMAL, '$1.$2');
}

/** true when the tail after a price contains nothing but price-ish clutter */
function tailIsPriceJunk(tail) {
  const t = tail
    .replace(/\b(?:RM|MYR)\b/gi, ' ')
    .replace(/[\d.,:;/*+\-\u2013\u2014|]/g, ' ')
    .replace(/\s+/g, '');
  return t.length === 0;
}

/** "12.50 (large)" / "12.50 large" — a price that still ends the line */
function tailIsAnnotation(tail) {
  const t = tail.trim();
  if (!t) return true;
  if (/^\([^()]{1,24}\)$/.test(t)) return true;
  const words = t.split(/\s+/);
  return words.length <= 2 && !/\d/.test(t) && /^[A-Za-z/().'’-]+$/.test(t);
}

/**
 * Parse one cleaned line into menu items (0, 1 or more).
 * A line is "name + price"; extra name+price pairs on the same line (two
 * column menus flattened by the text layer) are split out when the trailing
 * segment looks like a real dish name (2+ words).
 */
function parseLine(line, confidence) {
  const out = [];
  let rest = line;
  let first = true;

  while (rest) {
    const found = findNamePrice(rest);
    if (!found) {
      if (first) {
        // a price we rejected (over RM 2000, or RM 0.00) still leaves a usable
        // dish name, so keep the line and let the user type the price in
        const stripped = stripTrailingPrice(rest);
        const candidate = stripped && stripped !== rest ? stripped : rest;
        if (nameIsUsable(candidate) && !looksLikeHeader(candidate) && !looksLikeHeadingOrAddress(candidate)) {
          out.push({ name: candidate, priceSen: null, confidence });
        }
      }
      break;
    }
    const okName = nameIsUsable(found.name) && !looksLikeHeader(found.name);
    if (okName) {
      out.push({ name: found.name, priceSen: found.priceSen, confidence });
    }
    if (!found.tail) break;
    const nextName = extractLeadingName(found.tail);
    // only split a merged two-column line when the next chunk really is a name
    if (!nextName || nextName.trim().split(/\s+/).length < 2) break;
    rest = found.tail;
    first = false;
  }
  return out;
}

/** section headings and address lines are not dishes */
const SECTION_WORDS = /\b(?:menu|mains?|makanan|drinks?|minuman|beverages?|desserts?|starters?|appetis\w*|sides?|soups?|rice|noodles?|specials?|promotions?|sets?|ala\s*carte|snacks?|breakfast|lunch|dinner)\b/i;

function looksLikeHeadingOrAddress(line) {
  const words = line.split(/\s+/);
  const allCaps = line === line.toUpperCase() && /[A-Z]/.test(line) && !/\d/.test(line);
  // "MAINS", "DRINKS", "FOODLE CAFE" — shouty, price-less banner lines
  if (allCaps && words.length <= 4) return true;
  // "Drinks / Beverages", "Our Menu"
  if (words.length <= 4 && !/\d/.test(line) && SECTION_WORDS.test(line)) return true;
  // street addresses: "Lot 12, Jalan Ampang, Kuala Lumpur"
  if (/,/.test(line) && words.length >= 4) return true;
  return false;
}

/** name / price / remainder for the first price that closes the line */
function findNamePrice(line) {
  const tokens = [];
  PRICE_TOKEN.lastIndex = 0;
  let m;
  while ((m = PRICE_TOKEN.exec(line)) !== null) {
    tokens.push({ start: m.index, end: m.index + m[0].length, raw: m[1] });
  }
  if (!tokens.length) return null;

  // 1) the last price that actually closes the line (annotations like
  //    "(large)" are allowed after it)
  let closing = null;
  for (const t of tokens) {
    const tail = line.slice(t.end);
    if (tailIsPriceJunk(tail) || tailIsAnnotation(tail)) closing = t;
  }
  if (!closing) return null;

  // 2) prefer the first price sitting between a usable name and that closing
  //    price, so "Teh Tarik 4.50 5.00" yields 4.50
  let chosen = closing;
  for (const t of tokens) {
    if (t === closing) break;
    const name = cleanName(line.slice(0, t.start));
    if (name && nameIsUsable(name) && priceToSen(t.raw) != null) {
      chosen = t;
      break;
    }
  }

  const sen = priceToSen(chosen.raw);
  if (sen == null) return null;
  const name = cleanName(line.slice(0, chosen.start));
  if (!name || !nameIsUsable(name)) return null;
  return { name, priceSen: sen, tail: normaliseSpace(line.slice(chosen.end)) };
}

/** name candidate from the beginning of a leftover line chunk */
function extractLeadingName(chunk) {
  PRICE_TOKEN.lastIndex = 0;
  const m = PRICE_TOKEN.exec(chunk);
  if (!m) return null;
  return cleanName(chunk.slice(0, m.index));
}

function cleanName(raw) {
  let s = raw
    .replace(/\b(?:RM|MYR)\s*$/i, '')
    .replace(/[\s.:;|\u2026\-–—]+$/, '');
  s = s.replace(/\.{2,}\s*$/g, '');
  s = normaliseSpace(s);
  return s;
}

/** drop a trailing price token whose value was rejected (too big / zero) */
function stripTrailingPrice(line) {
  return normaliseSpace(
    line
      .replace(/[\s.:;|\u2026\-–—]*(?:\bRM|\bMYR)?\s?\d{1,4}(?:[.,]\d{1,2})?\s*$/i, '')
      .replace(/[\s.:;|\u2026\-–—]+$/, ''),
  );
}

/* ------------------------------------------------------- text-layer reader */

/** group pdf.js text items into visual lines, top to bottom */
function itemsToLines(items) {
  const glyphs = items.filter((it) => typeof it.str === 'string' && it.str.trim() !== '');
  if (!glyphs.length) return [];
  const groups = [];
  for (const it of glyphs) {
    const y = it.transform[5];
    const h = it.height || 10;
    const tol = Math.max(2.5, h * 0.45);
    let g = groups.find((gr) => Math.abs(gr.y - y) <= tol);
    if (!g) {
      g = { y, parts: [] };
      groups.push(g);
    }
    g.parts.push({ x: it.transform[4], w: it.width || 0, str: it.str });
  }
  groups.sort((a, b) => b.y - a.y);
  return groups.map((g) => {
    g.parts.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd = null;
    for (const p of g.parts) {
      if (line) {
        const gap = prevEnd == null ? 1 : p.x - prevEnd;
        line += gap > 8 ? '   ' : ' ';
      }
      line += p.str;
      prevEnd = p.x + p.w;
    }
    return normaliseSpace(line);
  }).filter(Boolean);
}

/* ------------------------------------------------------------------ module */

let pdfjsPromise = null;
let tessPromise = null;

function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(PDF_MODULE_URL).then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
      return mod;
    });
  }
  return pdfjsPromise;
}

function loadTesseract() {
  if (!tessPromise) {
    tessPromise = import(TESS_MODULE_URL).then((mod) => mod.default || mod);
  }
  return tessPromise;
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(width));
  canvas.height = Math.max(1, Math.floor(height));
  return canvas;
}

async function renderPageToCanvas(page, scale) {
  const viewport = page.getViewport({ scale });
  // keep canvases inside browser limits
  const maxDim = 6000;
  const shrink = Math.min(1, maxDim / Math.max(viewport.width, viewport.height));
  const vp = shrink < 1 ? page.getViewport({ scale: scale * shrink }) : viewport;
  const canvas = makeCanvas(vp.width, vp.height);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // `print` intent skips pdf.js's requestAnimationFrame scheduler, so rendering
  // still completes when the tab is backgrounded (and is a bit faster).
  await page.render({ canvasContext: ctx, canvas, viewport: vp, intent: 'print' }).promise;
  return canvas;
}

/** per-line text + confidence out of a tesseract result */
function linesFromRecognition(result) {
  const lines = [];
  const blocks = result?.blocks || [];
  for (const block of blocks) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        const text = normaliseSpace(repairLostDecimals(line.text || ''));
        if (!text) continue;
        const conf = Number.isFinite(line.confidence) ? line.confidence : 0;
        lines.push({ text, confidence: clamp(conf / 100, 0, 1) });
      }
    }
  }
  if (lines.length) return lines;
  return String(result?.text || '')
    .split(/\r?\n/)
    .map((t) => normaliseSpace(repairLostDecimals(t)))
    .filter(Boolean)
    .map((text) => ({ text, confidence: clamp((result?.confidence || 0) / 100, 0, 1) }));
}

/**
 * Read a PDF menu.
 * @param {File} file
 * @param {{ onProgress?: (p: {stage:'read'|'ocr'|'parse', page:number, pages:number, pct:number}) => void,
 *           ocrScale?: number, psm?: string, maxPages?: number }} [options]
 */
export async function extractMenuFromPdf(file, options = {}) {
  const { onProgress, ocrScale = DEFAULT_OCR_SCALE, psm = '6', maxPages = MAX_PAGES } = options || {};
  const emit = (stage, page, pages, pct) => {
    if (typeof onProgress === 'function') {
      try {
        onProgress({ stage, page, pages, pct: clamp(Math.round(pct), 0, 100) });
      } catch { /* a broken progress callback must not kill the parse */ }
    }
  };

  /* ---- validate ------------------------------------------------------- */
  if (!file || typeof file !== 'object' || typeof file.arrayBuffer !== 'function') {
    throw new Error('extractMenuFromPdf: expected a File (PDF) — got ' + Object.prototype.toString.call(file));
  }
  const fileName = String(file.name || '');
  const isPdfType = !file.type || file.type === 'application/pdf' || file.type === 'application/x-pdf';
  if (!/\.pdf$/i.test(fileName) || !isPdfType) {
    throw new Error(`"${fileName || 'file'}" is not a PDF. Please choose a .pdf menu.`);
  }
  if (file.size > MAX_BYTES) {
    throw new Error(`PDF is ${(file.size / 1048576).toFixed(1)} MB — the limit is 20 MB.`);
  }

  const buffer = await file.arrayBuffer();
  const head = new Uint8Array(buffer.slice(0, 5));
  const magic = String.fromCharCode(...head);
  if (magic !== '%PDF-') {
    throw new Error('This file is not a valid PDF (missing %PDF header).');
  }

  const warnings = [];
  let pdf = null;
  let worker = null;
  let ocrUsed = false;
  const pageTexts = [];
  const items = [];
  let pageCount = 0;
  let pagesToRead = 0;

  try {
    /* ---- open ---------------------------------------------------------- */
    const pdfjs = await loadPdfjs();
    emit('read', 0, 0, 2);
    pdf = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useSystemFonts: true,
      standardFontDataUrl: STANDARD_FONTS_URL,
      wasmUrl: PDF_WASM_URL,
      cMapUrl: undefined,
      verbosity: 0,
    }).promise;

    pageCount = pdf.numPages || 0;
    if (!pageCount) throw new Error('The PDF has no pages.');
    pagesToRead = pageCount;
    if (pageCount > maxPages) {
      pagesToRead = maxPages;
      warnings.push(`PDF has ${pageCount} pages; only the first ${maxPages} were read.`);
    }
    emit('read', 0, pagesToRead, 4);

    /* ---- pass 1: embedded text layer, OCR only where it is missing ----- */
    const parsed = []; // { text, confidence } per line, per page
    for (let n = 1; n <= pagesToRead; n += 1) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const lines = itemsToLines(content.items || []);
      const joined = lines.join('\n');
      const chars = joined.replace(/\s/g, '').length;

      if (chars > TEXT_LAYER_MIN_CHARS) {
        pageTexts[n - 1] = joined;
        parsed[n - 1] = lines.map((text) => ({ text, confidence: 1 }));
        emit('read', n, pagesToRead, 4 + (n / pagesToRead) * 40);
      } else {
        parsed[n - 1] = null; // needs OCR
        emit('read', n, pagesToRead, 4 + (n / pagesToRead) * 30);
      }
      page.cleanup();
    }

    /* ---- pass 2: OCR the pages that had no text ----------------------- */
    const needsOcr = parsed.some((p) => p === null);
    if (needsOcr) {
      ocrUsed = true;
      const Tesseract = await loadTesseract();
      let currentPage = 0;
      worker = await Tesseract.createWorker('eng', 1, {
        workerPath: TESS_WORKER_URL,
        corePath: TESS_CORE_DIR,
        langPath: TESS_LANG_DIR,
        gzip: true,
        workerBlobURL: true,
        logger: (m) => {
          if (m && m.status === 'recognizing text') {
            const pct = 45 + ((currentPage - 1 + (m.progress || 0)) / pagesToRead) * 45;
            emit('ocr', currentPage, pagesToRead, pct);
          }
        },
      });

      for (let n = 1; n <= pagesToRead; n += 1) {
        if (parsed[n - 1] !== null) continue;
        currentPage = n;
        emit('ocr', n, pagesToRead, 45 + ((n - 1) / pagesToRead) * 45);
        const page = await pdf.getPage(n);
        const canvas = await renderPageToCanvas(page, ocrScale);
        page.cleanup();
        let result;
        try {
          result = (await worker.recognize(canvas, { tessedit_pageseg_mode: psm }, { text: true, blocks: true })).data;
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
        const ocrLines = linesFromRecognition(result);
        pageTexts[n - 1] = ocrLines.map((l) => l.text).join('\n');
        parsed[n - 1] = ocrLines;
        emit('ocr', n, pagesToRead, 45 + (n / pagesToRead) * 45);
      }
    }

    /* ---- parse -------------------------------------------------------- */
    emit('parse', 0, pagesToRead, 92);
    const byName = new Map(); // lowercased name -> item, keeps document order
    for (let n = 0; n < pagesToRead; n += 1) {
      const lines = parsed[n] || [];
      for (const { text, confidence } of lines) {
        const cleaned = stripDecorations(text);
        if (!cleaned || looksLikeHeader(cleaned)) continue;
        for (const item of parseLine(cleaned, confidence)) {
          const key = item.name.toLowerCase();
          const seen = byName.get(key);
          if (!seen) {
            byName.set(key, item);
            items.push(item);
            continue;
          }
          // duplicate: keep the highest confidence, prefer a known price
          if (item.priceSen != null && seen.priceSen == null) seen.priceSen = item.priceSen;
          if (item.confidence > seen.confidence) {
            seen.confidence = item.confidence;
            if (item.priceSen != null) seen.priceSen = item.priceSen;
          }
        }
      }
    }
    if (!items.length) {
      warnings.push('No menu lines were recognised. Check that the PDF is a menu with prices.');
    }
    emit('parse', pagesToRead, pagesToRead, 100);

    return {
      pages: pageCount,
      text: pageTexts.filter((t) => typeof t === 'string').join('\n\f\n'),
      items,
      usedOcr: ocrUsed,
      warnings,
    };
  } finally {
    if (worker) {
      try { await worker.terminate(); } catch { /* ignore */ }
    }
    if (pdf) {
      try { await pdf.destroy(); } catch { /* ignore */ }
    }
  }
}

// The page loads this file with a plain <script type="module"> so that the
// relative vendor paths resolve against import.meta.url. A bundler cannot do
// that, so the module also publishes itself here for the React dialog to pick up.
if (typeof window !== 'undefined') {
  window.__foodleOcr = { extractMenuFromPdf };
}

export default { extractMenuFromPdf };
