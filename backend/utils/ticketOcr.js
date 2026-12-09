const path = require("path");

// Reads the text of a ticket that is a picture inside a PDF (a scan or a phone screenshot pasted in),
// so the ticket reader can pick the details out of it like any other ticket.
// Uses Tesseract (tesseract.js). Its English language data is downloaded on first use and cached.

const TARGET_WIDTH = 1900;      // small screenshots are enlarged to about this width: OCR is far better on bigger text
const MAX_PIXELS = 7e6;         // keeps one picture to a few seconds
const PAGE_WIDTH = 595;         // text positions are scaled to a PDF page's width, as the reader expects
const IDLE_MS = 60000;

// The OCR engine loads its WebAssembly file from disk, which hosting bundlers (Vercel) can't see;
// naming the files here makes sure they're shipped. (SIMD build, and the fallback without SIMD.)
const ENGINE_FILES = [
    path.join(__dirname, "../node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm"),
    path.join(__dirname, "../node_modules/tesseract.js-core/tesseract-core-lstm.wasm")
];
// English language data, shipped with the app (no download at run time)
const LANG_DIR = path.join(__dirname, "../node_modules/@tesseract.js-data/eng/4.0.0_best_int");
const LANG_FILE = path.join(__dirname, "../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz");
const exists = (f) => { try { return require("fs").statSync(f).isFile(); } catch { return false; } };
const engineShipped = () => ENGINE_FILES.some(exists) && exists(LANG_FILE);

let workerPromise = null;
let idleTimer = null;
const getWorker = () => {
    if (!workerPromise) {
        if (!engineShipped()) console.warn("[ticketOcr] OCR engine files not found next to the code; reading pictures may fail");
        const { createWorker } = require("tesseract.js");
        workerPromise = createWorker("eng", 1, {
            langPath: LANG_DIR,
            cacheMethod: "none",
            gzip: true,
            errorHandler: (err) => console.error("[ticketOcr]", err)
        }).catch(err => { workerPromise = null; throw err; });
    }
    clearTimeout(idleTimer);
    return workerPromise;
};
// Stop the OCR worker when it's not been used for a while
const releaseLater = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
        const p = workerPromise;
        workerPromise = null;
        if (p) p.then(w => w.terminate()).catch(() => {});
    }, IDLE_MS);
    if (idleTimer.unref) idleTimer.unref();
};

// A pdf.js image ({ width, height, kind, data }) -> grey levels, enlarged, as a PGM file Tesseract can read
// kind: 1 = 1 bit per pixel, 2 = RGB, 3 = RGBA
const toPgm = (img, heightRatio = Infinity) => {
    const { width, height, kind, data } = img;
    const grey = new Uint8Array(width * height);
    if (kind === 1) {
        const rowBytes = (width + 7) >> 3;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) grey[y * width + x] = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
    } else {
        const ch = kind === 3 ? 4 : 3;
        for (let i = 0; i < width * height; i++) grey[i] = (0.299 * data[i * ch] + 0.587 * data[i * ch + 1] + 0.114 * data[i * ch + 2]) | 0;
    }
    const scale = Math.min(4, Math.max(1, TARGET_WIDTH / width));
    const W = Math.round(width * scale);
    // Tickets start at the top: read a band of the given height (relative to the width), within the pixel limit
    const H = Math.min(Math.round(height * scale), Math.floor(MAX_PIXELS / W), Math.round(W * heightRatio));
    const out = Buffer.alloc(W * H);
    for (let y = 0; y < H; y++) {
        const sy = Math.min(height - 1, y / scale), y0 = Math.floor(sy), y1 = Math.min(height - 1, y0 + 1), fy = sy - y0;
        for (let x = 0; x < W; x++) {
            const sx = Math.min(width - 1, x / scale), x0 = Math.floor(sx), x1 = Math.min(width - 1, x0 + 1), fx = sx - x0;
            out[y * W + x] = (grey[y0 * width + x0] * (1 - fx) * (1 - fy) + grey[y0 * width + x1] * fx * (1 - fy)
                + grey[y1 * width + x0] * (1 - fx) * fy + grey[y1 * width + x1] * fx * fy) | 0;
        }
    }
    return { file: Buffer.concat([Buffer.from(`P5\n${W} ${H}\n255\n`), out]), width: W, height: H };
};

// Common OCR slips on IRCTC tickets
const fixText = (t) => t
    .replace(/[®©]/g, "*")
    .replace(/\bIN\.(?=\s*\()/g, "JN.")                       // "KALYAN IN. (KYN)"
    .replace(/\((?:25|2\$|Z5|ZS)\)/g, "(2S)")
    .replace(/\((?:5L|S1|SI)\)/g, "(SL)")
    .replace(/\((?:IA|lA)\)/g, "(1A)")
    .replace(/\b[O0GC]N[FEP]\s*\/\s*/g, "CNF/")              // "ONF/D2/29", "CNE/D2/34"
    .replace(/\b(CNF|RAC)\s*\/\s*/g, "$1/")
    .replace(/([A-Z])[!|]+(?=\s|$)/g, "$1")                  // "INDRAYANI! EXP"
    .replace(/^(\d{1,2})[S§$]?\.$/, "$1.")                  // row number "5S."
    .replace(/^([MF])[mMfF]?$/, "$1")                        // gender "Mm"
    .replace(/^(\d{1,2})[S§$]\.(?=\s)/, "$1.");

// OCR result -> the reader's lines: [{ page, y, h, cells: [{ x, end, text, items }] }]
const toLines = (page, ocrLines, width) => {
    const f = PAGE_WIDTH / width;
    const out = [];
    for (const line of ocrLines) {
        const words = (line.words || []).filter(w => w.text && w.text.trim() && w.confidence > 20);
        if (!words.length) continue;
        const items = words.map(w => ({ x: w.bbox.x0 * f, end: w.bbox.x1 * f, y: -line.bbox.y1 * f, h: Math.max(1, (w.bbox.y1 - w.bbox.y0) * f), str: fixText(w.text.trim()) }));
        const h = items.map(i => i.h).sort((a, b) => a - b)[Math.floor(items.length / 2)];
        // Words further apart than about a letter's height are in different columns
        const cells = [];
        for (const it of items.sort((a, b) => a.x - b.x)) {
            const last = cells[cells.length - 1];
            if (last && it.x - last.end < h * 1.1) {
                last.text += " " + it.str;
                last.end = it.end;
                last.items.push(it);
            } else {
                cells.push({ x: it.x, end: it.end, text: it.str, items: [it] });
            }
        }
        cells.forEach(c => { c.text = fixText(c.text); });
        out.push({ page, y: -line.bbox.y1 * f, h: h * 1.25, cells });
    }
    return out;
};

// Read the text of one picture. Returns the reader's lines.
// part "top": only a band at the top (where an e-ticket's journey and passengers are), which is quick;
// part "all": as much of the picture as the pixel limit allows.
const readPicture = async (img, page, part = "top") => {
    const started = Date.now();
    const pgm = toPgm(img, part === "top" ? 0.9 : Infinity);
    const worker = await getWorker();
    try {
        const { data } = await worker.recognize(pgm.file);
        console.log(`[ticketOcr] page ${page} (${part}, ${pgm.width}x${pgm.height}) read in ${Date.now() - started} ms`);
        return toLines(page, data.lines || [], pgm.width);
    } finally {
        releaseLater();
    }
};

module.exports = { readPicture, fixText };
