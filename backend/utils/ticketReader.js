const fs = require("fs");

// Reads train e-tickets (IRCTC ERS PDFs, old and new layouts) and picks out the journey and the
// passengers' coach / seat / berth. Returns whatever it could find; anything missing stays empty,
// and the managers can fill it in by hand.

let pdfjs = null;
const loadPdfjs = () => {
    if (!pdfjs) {
        // pdf.js loads its worker with eval("require"), which hosting bundlers (Vercel) can't see,
        // so the worker file would be left out. Load it here and hand it over instead.
        if (!globalThis.pdfjsWorker) globalThis.pdfjsWorker = require("pdfjs-dist/legacy/build/pdf.worker.js");
        pdfjs = require("pdfjs-dist/legacy/build/pdf.js");
    }
    return pdfjs;
};

// A PDF can hold many tickets (one PNR after another); read up to this many pages
const MAX_PAGES = 40;

// Text items -> lines of cells, top of the page first (y grows upwards, as in PDFs)
const toLines = (page, items) => {
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const pageLines = [];
    for (const it of items) {
        const line = pageLines.find(l => Math.abs(l.y - it.y) <= Math.max(2, it.h * 0.3));
        if (line) line.items.push(it); else pageLines.push({ y: it.y, items: [it] });
    }
    pageLines.sort((a, b) => b.y - a.y);
    return pageLines.map(l => {
        l.items.sort((a, b) => a.x - b.x);
        // Pieces closer than a word space form one cell; a wider gap starts a new cell
        const cells = [];
        for (const it of l.items) {
            const last = cells[cells.length - 1];
            const gap = last ? it.x - last.end : Infinity;
            if (last && gap < it.h * 0.34) {
                last.text += (gap > it.h * 0.12 ? " " : "") + it.str;
                last.end = Math.max(last.end, it.end);
                last.items.push(it);
            } else {
                cells.push({ x: it.x, end: it.end, text: it.str, items: [it] });
            }
        }
        return { page, y: l.y, h: Math.max(...l.items.map(it => it.h)), cells };
    });
};

// The PDF's text as lines of cells, plus which pages are only a picture (a scan or screenshot):
// { lines: [{ page, y, h, cells: [{ x, end, text, items: [{ x, end, y, str }] }] }], pictures: [{ page, images }] }
const readPdf = async (data, { withImages = false } = {}) => {
    const lib = loadPdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(data), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
    const lines = [];
    const pictures = [];
    try {
        const pages = Math.min(doc.numPages, MAX_PAGES);
        for (let p = 1; p <= pages; p++) {
            const page = await doc.getPage(p);
            const content = await page.getTextContent();
            const items = content.items
                .filter(it => it.str && it.str.trim())
                .map(it => ({ x: it.transform[4], y: it.transform[5], end: it.transform[4] + it.width, h: Math.abs(it.transform[3]) || 10, str: it.str.replace(/\s+/g, " ").trim() }));
            if (items.length >= 5) {
                lines.push(...toLines(p, items));
            } else {
                // Little or no text: a picture of a ticket?
                const images = withImages ? await pageImages(lib, page) : [];
                if (!withImages || images.length) pictures.push({ page: p, images });
            }
            page.cleanup();
        }
    } finally {
        await doc.destroy();
    }
    return { lines, pictures, pageCount: doc.numPages };
};

// The images drawn on a page, largest first: [{ width, height, kind, data }]
const pageImages = async (lib, page) => {
    const ops = await page.getOperatorList();
    const names = [];
    ops.fnArray.forEach((fn, i) => {
        if (fn === lib.OPS.paintImageXObject || fn === lib.OPS.paintJpegXObject) names.push(ops.argsArray[i][0]);
    });
    const images = [];
    for (const name of new Set(names)) {
        const get = (store) => new Promise(resolve => {
            try { if (store.has(name)) resolve(store.get(name)); else store.get(name, resolve); } catch { resolve(null); }
        });
        const img = await Promise.race([get(name.startsWith("g_") ? page.commonObjs : page.objs), new Promise(r => setTimeout(() => r(null), 5000))]);
        if (img && img.data && img.width >= 200 && img.height >= 200) images.push({ width: img.width, height: img.height, kind: img.kind, data: img.data });
    }
    return images.sort((a, b) => b.width * b.height - a.width * a.height);
};

const readLines = async (data) => (await readPdf(data)).lines;

const DATE = "(\\d{1,2}-[A-Za-z]{3}-\\d{4})";
const TIME = "(\\d{1,2}:\\d{2})";
const STATION = /^(.*?[A-Za-z].*?)\s*\(\s*([A-Z0-9]{2,6})\s*\)$/;
const CLASS_CODES = ["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S", "FC", "EA", "EV", "VS", "VC"];
const STATUS_WORD = /^(CNF|RAC|CAN|WL|GNWL|RLWL|PQWL|RSWL|TQWL|CKWL|NPQWL|NOSB|NR|RQWL|DPWL|RLGN|REGRET)(\/|\b)/i;
const GENDER = "(M|F|T|MALE|FEMALE|TRANSGENDER)";
// "Label :" (a colon after a word, not inside a time like 06:00)
const LABEL = /[A-Za-z.)*]\s*:(\s|$)/;
const LABEL_WORDS = /^(PNR|Quota|Distance|Class|Booking|Booked|Boarding|To|From|Start|Departure|Arrival|Transaction|Passenger|Name|Age|Gender|Date)\b/i;

const station = (text) => {
    const m = String(text || "").replace(/\*+$/, "").trim().match(STATION);
    if (!m || CLASS_CODES.includes(m[2])) return null;
    return { name: m[1].replace(/^.*?:\s*/, "").trim(), code: m[2] };
};

const joinWrapped = (a, b) => (/[-/]$/.test(a) ? a + b : `${a} ${b}`);

// The cell straight under this one (same left edge), within `reach` line heights
const cellUnder = (lines, i, cell, reach, used) => {
    const h = Math.max(lines[i].h || 10, 8);
    for (let k = i + 1; k <= Math.min(i + 3, lines.length - 1); k++) {
        const l = lines[k];
        if (l.page !== lines[i].page || lines[i].y - l.y > reach * h) break;
        const c = l.cells.find(x => Math.abs(x.x - cell.x) < 3 && !(used && used.has(x)));
        if (c) return { line: k, cell: c };
    }
    return null;
};

// Put text that wrapped onto the next line back into its cell:
// - words cut at "-" or "/" ("15-" + "Jan-2027")
// - "Label : value" cells whose value continues below
const mergeWrapped = (lines) => {
    const used = new Set();
    lines.forEach((line, i) => {
        line.cells.forEach(cell => {
            if (used.has(cell)) return;
            let at = i;
            for (let n = 0; n < 2; n++) {
                const cut = /[-/]$/.test(cell.text);
                if (!cut && !LABEL.test(cell.text)) break;
                const next = cellUnder(lines, at, cell, cut ? 1.4 : 3.2, used);
                if (!next || LABEL.test(next.cell.text) || (!cut && LABEL_WORDS.test(next.cell.text))) break;
                cell.text = joinWrapped(cell.text, next.cell.text);
                cell.items = cell.items.concat(next.cell.items);
                used.add(next.cell);
                at = next.line;
            }
        });
    });
    lines.forEach(l => { l.cells = l.cells.filter(c => !used.has(c)); });
    return lines.filter(l => l.cells.length);
};

// A cell's value written on the line(s) under its label, in the same column
const valueBelow = (lines, i, cell, test) => {
    for (let k = i + 1; k <= Math.min(i + 2, lines.length - 1); k++) {
        if (lines[k].page !== lines[i].page) break;
        const near = lines[k].cells
            .filter(c => c.x < cell.end + 30 && c.end > cell.x - 30)
            .sort((a, b) => Math.abs(a.x - cell.x) - Math.abs(b.x - cell.x));
        for (const c of near) {
            if (test(c.text)) return c.text;
            const more = cellUnder(lines, k, c, 1.4);
            if (more && test(joinWrapped(c.text, more.cell.text))) return joinWrapped(c.text, more.cell.text);
        }
    }
    return null;
};

// "CNF/B3/45/LOWER" -> { status: "CNF", coach: "B3", seat: "45", berth: "LOWER" }
const readStatus = (raw) => {
    const text = String(raw || "").replace(/\s*\/\s*/g, "/").trim();
    if (!text) return null;
    const parts = text.split("/").map(s => s.trim()).filter(Boolean);
    const status = (parts[0] || "").toUpperCase();
    if (/^CAN/.test(status)) return { status: "CAN", raw: text };
    if ((status === "CNF" || status === "RAC") && parts.length >= 3) {
        return { status, coach: parts[1], seat: parts[2], berth: parts.slice(3).join(" ").replace(/\bNO CHOICE\b/i, "").trim(), raw: text };
    }
    return { status, raw: text };
};

// What goes in the sheet's "Coach / Seat / Berth" column
const positionOf = (s) => {
    if (!s) return "";
    if (s.status === "CAN") return "Cancelled";
    if (s.coach) return [s.coach, s.seat, s.berth].filter(Boolean).join(" / ");
    return s.raw.replace(/\//g, " ");
};

// "CNF/B3/45/LOWER CNF/B3/45/LOWER" or "CNF/C5/23/WINDOW SIDE CNF" -> one entry per status
const splitStatuses = (text) => {
    const out = [];
    for (const word of String(text || "").split(/\s+/).filter(Boolean)) {
        if (STATUS_WORD.test(word) || !out.length) out.push(word);
        else out[out.length - 1] += ` ${word}`;
    }
    return out.filter(s => STATUS_WORD.test(s));
};

// One passenger row, with the words that wrapped above or below it, in reading order
const rowText = (lines, head, anchors, n) => {
    const a = anchors[n];
    const h = lines[a].h || 10;
    const top = n ? (lines[anchors[n - 1]].y + lines[a].y) / 2 : lines[a].y + 1.3 * h;
    const bottom = n < anchors.length - 1 ? (lines[a].y + lines[anchors[n + 1]].y) / 2 : lines[a].y - 1.3 * h;
    const words = [];
    for (let k = head + 1; k < lines.length; k++) {
        const l = lines[k];
        if (l.page === lines[a].page && l.y < top && l.y > bottom) l.cells.forEach(c => c.items.forEach(it => words.push({ ...it, y: l.y })));
    }
    // Words that sit over each other belong to one table cell that wrapped
    const columns = [];
    for (const w of words.sort((p, q) => p.x - q.x)) {
        const col = columns.find(c => w.x < c.end - 1 && w.end > c.x + 1 && !c.words.some(o => o.y === w.y));
        if (col) { col.words.push(w); col.x = Math.min(col.x, w.x); col.end = Math.max(col.end, w.end); } else columns.push({ x: w.x, end: w.end, words: [w] });
    }
    return columns
        .sort((p, q) => p.x - q.x)
        .map(c => c.words.sort((p, q) => q.y - p.y || p.x - q.x).map(w => w.str).reduce((s, w) => (s ? joinWrapped(s, w) : w), ""))
        .join(" ");
};

const PASSENGER = new RegExp(`^(\\d{1,2})\\.?\\s+(.+?)\\s+(\\d{1,3})\\s+${GENDER}\\b\\s*(.*)$`, "i");

const readPassengers = (lines) => {
    const head = lines.findIndex(l => {
        const t = l.cells.map(c => c.text.toLowerCase()).join(" | ");
        return /\bname\b/.test(t) && /\b(age|gender)\b/.test(t);
    });
    if (head < 0) return [];
    // A passenger row starts with its number
    const anchors = [];
    for (let i = head + 1; i < lines.length; i++) {
        const l = lines[i];
        const last = anchors.length ? lines[anchors[anchors.length - 1]] : lines[head];
        if (last.y - l.y > 4 * (l.h || 10) || l.page !== last.page) break;
        if (/^\d{1,2}\.?(\s|$)/.test(l.cells[0].text) && PASSENGER.test(l.cells.map(c => c.text).join(" ").replace(/^(\d{1,2}\.?)\s*/, "$1 x ")) && l.cells.length >= 2) anchors.push(i);
    }
    const passengers = [];
    anchors.forEach((_, n) => {
        const m = rowText(lines, head, anchors, n).match(PASSENGER);
        if (!m) return;
        const statuses = splitStatuses(m[5]);
        const booking = readStatus(statuses[0]);
        const current = readStatus(statuses[statuses.length - 1]);
        // The current status wins when it names a seat, says cancelled, or the booking status has no seat
        const seat = current && (current.coach || current.status === "CAN" || !(booking && booking.coach)) ? current : booking;
        passengers.push({
            name: m[2].trim(),
            age: Number(m[3]),
            gender: m[4].charAt(0).toUpperCase(),
            bookingStatus: booking ? booking.raw : "",
            currentStatus: current ? current.raw : "",
            position: positionOf(seat)
        });
    });
    return passengers.slice(0, 12);
};

// The fare box: "Ticket Fare  ₹ 1,460.00", "IRCTC Convenience Fee (Incl. of GST)  23.60",
// "Travel Insurance Premium (Incl. of GST)  ₹ 0.45", "Total Fare (all inclusive)  ₹ 1,484.05".
// The amount is in the cell after the label, in the same cell ("Total Fare : Rs. 614.50"), or just under it.
const FARE_LABELS = [
    ["total", /^Total\s+Fare\b/i],
    ["ticket", /^Ticket\s+Fare\b/i],
    ["fee", /Convenience\s+Fee\b/i],
    ["insurance", /Insurance\s+Premium\b/i]
];
const AMOUNT = /^(?:₹|Rs\.?|INR|[^\w\s(])?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*$/i;
const amountIn = (text) => {
    const m = String(text || "").replace(/\s*\/-$/, "").trim().match(AMOUNT);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ""));
    return Number.isFinite(n) && n < 10000000 ? n : null;
};
const readFare = (lines) => {
    const fare = {};
    lines.forEach((line, i) => {
        line.cells.forEach((cell, c) => {
            const hit = FARE_LABELS.find(([key, re]) => fare[key] === undefined && re.test(cell.text));
            if (!hit) return;
            // An amount after the label in the same cell, e.g. "Total Fare (all inclusive): ₹ 614.50"
            const rest = cell.text.replace(/^[^\d₹]*?(?=₹|Rs\.?\s*\d|INR|\d)/i, "");
            let n = rest !== cell.text ? amountIn(rest) : null;
            if (n === null && line.cells[c + 1]) n = amountIn(line.cells[c + 1].text);
            if (n === null) {
                const under = valueBelow(lines, i, cell, (x) => amountIn(x) !== null);
                if (under !== null) n = amountIn(under);
            }
            if (n !== null) fare[hit[0]] = n;
        });
    });
    if (fare.total === undefined && fare.ticket === undefined) return undefined;
    return fare;
};

// Picks the ticket's details out of extracted lines. Exported for tests.
const readFromLines = (rawLines) => {
    const out = { pnr: "", trainNumber: "", trainName: "", from: null, boarding: null, to: null, journeyDate: "", departure: "", arrival: "", travelClass: "", passengers: [] };
    const lines = mergeWrapped(rawLines.map(l => ({ ...l, cells: l.cells.map(c => ({ ...c })) })));
    const allText = lines.map(l => l.cells.map(c => c.text).join("  ")).join("\n");
    const setStation = (label, st) => {
        if (!st) return;
        if (/^boarding/i.test(label)) out.boarding = out.boarding || st;
        else if (/from/i.test(label)) out.from = out.from || st;
        else out.to = out.to || st;
    };

    lines.forEach((line, i) => {
        line.cells.forEach(cell => {
            const t = cell.text;
            // PNR
            if (!out.pnr) {
                const m = t.match(/PNR\s*(?:No\.?|Number)?\s*:?\s*(\d{10})\b/i);
                if (m) out.pnr = m[1];
                else if (/^PNR(\s*(No\.?|Number))?\s*:?$/i.test(t)) out.pnr = valueBelow(lines, i, cell, x => /^\d{10}$/.test(x)) || "";
            }
            // Train number and name: "12952/MMCT TEJAS RAJ"
            if (!out.trainNumber) {
                const m = t.match(/^(?:Train[^:]*:\s*)?(\d{5})\s*\/\s*(.+)$/i);
                if (m) {
                    out.trainNumber = m[1];
                    out.trainName = m[2].trim();
                    const more = cellUnder(lines, i, cell, 1.3);
                    if (more && /^[A-Z0-9 .()'&-]+$/.test(more.cell.text) && !LABEL_WORDS.test(more.cell.text) && !station(more.cell.text)) out.trainName += ` ${more.cell.text}`;
                }
            }
            // Stations written inline: "From : VARANASI JN (BSB)"
            const inline = t.match(/^(Booked From|From|Boarding At|To|Reservation Up\s*to)\s*:\s*(.+)$/i);
            if (inline) setStation(inline[1], station(inline[2]));
            // Stations under their labels
            if (/^(Booked From|Boarding At|To)$/i.test(t)) setStation(t, station(valueBelow(lines, i, cell, x => Boolean(station(x)))));
            // Class
            if (!out.travelClass && !/quota/i.test(t)) {
                const m = t.match(/(?:Class\s*:\s*)?([A-Z][A-Z .]*?)\s*\((1A|2A|3A|3E|SL|CC|EC|2S|FC|EA|EV|VS|VC)\)/);
                if (m) out.travelClass = `${m[1].trim()} (${m[2]})`;
            }
        });
    });

    const find = (re) => allText.match(re);
    let m = find(new RegExp(`(?:Start Date|Date of Journey)\\s*\\*?\\s*:?\\s*${DATE}`, "i"));
    if (m) out.journeyDate = m[1];
    const timeAndDate = (label) => {
        const r = find(new RegExp(`${label}\\s*\\*?\\s*:?\\s*(?:${TIME}\\s+${DATE}|${DATE}\\s+${TIME})`, "i"));
        if (!r) return "";
        return r[1] ? `${r[1]} ${r[2]}` : `${r[4]} ${r[3]}`;
    };
    out.departure = timeAndDate("(?:Scheduled\\s+)?Departure");
    out.arrival = timeAndDate("(?:Scheduled\\s+)?Arrival");
    if (!out.journeyDate && out.departure) out.journeyDate = out.departure.split(" ")[1];
    if (!out.pnr) {
        m = find(/PNR[\s\S]{0,120}?\b(\d{10})\b/i);
        if (m) out.pnr = m[1];
    }
    if (!out.boarding && out.from) out.boarding = out.from;
    out.passengers = readPassengers(lines);
    const fare = readFare(lines);
    if (fare) out.fare = fare;
    return out;
};

// How complete the reading is: "read" (journey and passengers), "partial", or "unread"
const statusOf = (d) => {
    const journey = d.trainNumber && d.from && d.to;
    if (journey && d.passengers.length && d.pnr) return "read";
    if (journey || d.passengers.length || d.pnr) return "partial";
    return "unread";
};

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
// "15-Jan-2027" (and optional "16:55") -> Date, read as Indian time
const toDate = (date, time) => {
    const m = String(date || "").match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
    if (!m || MONTHS[m[2].toLowerCase()] === undefined) return null;
    const [h, min] = String(time || "00:00").split(":").map(Number);
    return new Date(Date.UTC(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]), h || 0, min || 0) - 330 * 60000);
};

// A PDF can hold several tickets, one after another (each PNR on its own page or pages).
// Split the lines into one group per ticket: a page with a PNR and a train or passengers starts a ticket;
// pages without one (instructions, a second page) belong to the ticket before them.
const splitTickets = (lines) => {
    const pages = new Map();
    lines.forEach(l => { if (!pages.has(l.page)) pages.set(l.page, []); pages.get(l.page).push(l); });
    const groups = [];
    let current = null;
    for (const [page, pageLines] of pages) {
        const d = readFromLines(pageLines);
        const starts = d.pnr && (d.trainNumber || d.passengers.length);
        if (starts && !(current && current.pnr === d.pnr)) {
            current = { pnr: d.pnr, pages: [page], lines: [...pageLines] };
            groups.push(current);
        } else if (current) {
            current.pages.push(page);
            current.lines.push(...pageLines);
        } else {
            current = { pnr: "", pages: [page], lines: [...pageLines] };
            groups.push(current);
        }
    }
    // Pages before the first PNR (a cover page) go with the first ticket
    if (groups.length > 1 && !groups[0].pnr) {
        groups[1].pages.unshift(...groups[0].pages);
        groups[1].lines.unshift(...groups[0].lines);
        groups.shift();
    }
    return groups;
};

const finish = (d, pages, extra = {}) => {
    const [depTime, depDate] = d.departure ? d.departure.split(" ") : [];
    return { ...d, journeyOn: toDate(d.journeyDate, depDate === d.journeyDate ? depTime : null), status: statusOf(d), readAt: new Date(), fareReadAt: new Date(), pages, ...extra };
};

// Read every ticket in a PDF. Never throws for a bad PDF; reports it instead.
// Returns { tickets: [details], pictures: [page numbers of pictures that couldn't be read], pageCount }.
// Pictures (scans, screenshots pasted into the PDF) are read with OCR: { ocr: true } all of them,
// { ocr: [page numbers] } only those, { ocr: false } none (they're returned in `pictures` to read later).
const readTickets = async (data, { ocr = true } = {}) => {
    const now = new Date();
    if (!data || data.length < 5 || data.slice(0, 5).toString() !== "%PDF-") return { tickets: [{ status: "notPdf", passengers: [], readAt: now }], pictures: [], pageCount: 0 };
    let pdf;
    try {
        pdf = await readPdf(data, { withImages: Boolean(ocr) && !(Array.isArray(ocr) && !ocr.length) });
    } catch (err) {
        console.error(`[ticketReader] Could not read the PDF: ${err.message}`);
        return { tickets: [{ status: "unread", passengers: [], readAt: now, readError: String(err.message).slice(0, 300) }], pictures: [], pageCount: 0 };
    }
    const tickets = splitTickets(pdf.lines).map(g => finish(readFromLines(g.lines), g.pages));
    const pictures = [];
    for (const pic of pdf.pictures) {
        let d = null;
        const wanted = ocr === true || (Array.isArray(ocr) && ocr.includes(pic.page));
        if (wanted && pic.images.length) {
            try {
                const { readPicture } = require("./ticketOcr");
                // The top of the picture first (quick); all of it only if the passengers weren't there
                d = readFromLines(await readPicture(pic.images[0], pic.page, "top"));
                if (!(d.pnr && d.passengers.length)) {
                    const whole = readFromLines(await readPicture(pic.images[0], pic.page, "all"));
                    if (whole.passengers.length >= d.passengers.length) d = whole;
                }
            } catch (err) {
                console.error(`[ticketReader] Could not read the picture on page ${pic.page}: ${err.message}`);
            }
        }
        if (d && d.pnr && (d.trainNumber || d.passengers.length)) tickets.push(finish(d, [pic.page], { fromPicture: true }));
        else pictures.push(pic.page);
    }
    // The same PNR twice (a ticket printed twice): keep the first
    const seen = new Set();
    const unique = tickets.filter(t => !t.pnr || (!seen.has(t.pnr) && seen.add(t.pnr)));
    // Nothing found at all: the file stays one "couldn't read" ticket (not one per page)
    const useful = unique.filter(t => t.status !== "unread");
    if (!useful.length) {
        const status = pictures.length && !pdf.lines.length ? "picture" : "unread";
        const triedPictures = status === "picture" && Boolean(ocr);
        return { tickets: [{ status, passengers: [], readAt: now, pages: pictures.length ? pictures : undefined, ...(triedPictures ? { readError: "Couldn't read the picture" } : {}) }], pictures: [], pageCount: pdf.pageCount };
    }
    return { tickets: useful, pictures, pageCount: pdf.pageCount };
};

// The first ticket in a PDF (kept for callers that expect one)
const readTicket = async (data, options) => (await readTickets(data, options)).tickets[0];

// From an express-fileupload file (temp file or in memory)
const readTicketsFile = async (file, options) => {
    if (!file) return null;
    const isPdf = file.mimetype === "application/pdf" || /\.pdf$/i.test(file.name || "");
    if (!isPdf) return { tickets: [{ status: "notPdf", passengers: [], readAt: new Date() }], pictures: [], pageCount: 0 };
    const data = file.tempFilePath ? await fs.promises.readFile(file.tempFilePath) : file.data;
    return readTickets(data, options);
};
const readTicketFile = async (file, options) => {
    const r = await readTicketsFile(file, options);
    return r ? r.tickets[0] : null;
};

module.exports = { readTicket, readTickets, readTicketFile, readTicketsFile, readFromLines, readLines, readStatus, toDate, splitTickets, amountIn };
