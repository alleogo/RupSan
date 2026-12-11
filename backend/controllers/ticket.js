const mongoose = require("mongoose");
const cloudinary = require("cloudinary").v2;
const Ticket = require("../models/Ticket");
const TicketSheet = require("../models/TicketSheet");
const { loadManageableYatra } = require("../utils/yatraAccess");
const uploadImageToCloudinary = require("../utils/cloudinaryUploader");
const { readTickets, readTicketsFile, toDate } = require("../utils/ticketReader");

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const fail = (res, error) => res.status(error.status || 500).json({ success: false, message: error.message });

// Keep the "Allotted to" names (and seats marked cancelled) when a ticket is read again: same passenger name, or else same place in the list
const keepAllotments = (oldDetails, details) => {
    const old = (oldDetails && oldDetails.passengers) || [];
    if (!old.length || !details || !details.passengers) return details;
    const used = new Set();
    details.passengers = details.passengers.map((p, i) => {
        const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
        let k = old.findIndex((o, j) => !used.has(j) && norm(o.name) && norm(o.name) === norm(p.name));
        if (k < 0 && old[i] && !used.has(i)) k = i;
        if (k < 0) return p;
        used.add(k);
        return { ...p, _id: old[k]._id, allottedTo: old[k].allottedTo || "", cancelled: Boolean(old[k].cancelled) };
    });
    return details;
};

// The ticket's details for saving
const storable = (d) => d || undefined;

// --- PDFs with several tickets ---
// One PDF can hold many tickets (one PNR after another, sometimes as pictures). Each becomes its own
// ticket in the yatra, sharing the file, so each has its own journey sheet rows and details.

// Which of the tickets read from a file is this ticket: same PNR, else same page, else `fallback`
// (the first, or -1 for "none of them")
const pickFor = (old, tickets, fallback = 0) => {
    if (!old || (!old.pnr && !(old.pages && old.pages.length))) return 0;
    let i = old.pnr ? tickets.findIndex(t => t.pnr === old.pnr) : -1;
    if (i < 0 && old.pages && old.pages.length) i = tickets.findIndex(t => t.pages && old.pages.includes(t.pages[0]));
    return i < 0 ? fallback : i;
};

// Pictures are read one ticket at a time (each in its own request, as reading one takes a few seconds):
// a ticket that is a picture reads its own page(s); others don't read pictures
const PENDING = "…";   // From/To of a picture ticket until it has been read
const isPicture = (d) => Boolean(d && (d.status === "picture" || d.fromPicture) && d.pages && d.pages.length);
const ocrFor = (ticket) => (isPicture(ticket.details) ? ticket.details.pages : false);

// A picture page that couldn't be read: listed so a manager can type its details in
const pictureTicket = (page) => ({ status: "picture", passengers: [], pages: [page], readAt: new Date() });

// Add the other tickets found in the same file (skipping PNRs and pages the yatra already has)
const addSiblings = async (ticket, reading, used) => {
    const others = await Ticket.find({ yatra: ticket.yatra, _id: { $ne: ticket._id } }).select("ticketFile details.pnr details.pages");
    const havePnr = new Set(others.map(t => t.details && t.details.pnr).filter(Boolean));
    if (ticket.details && ticket.details.pnr) havePnr.add(ticket.details.pnr);
    const havePage = new Set(others.filter(t => t.ticketFile === ticket.ticketFile && t.details && t.details.pages && t.details.pages.length).map(t => t.details.pages[0]));
    ((ticket.details && ticket.details.pages) || []).forEach(p => havePage.add(p));

    const add = [];
    reading.tickets.forEach((d, i) => {
        if (i === used || ["notPdf", "unread"].includes(d.status)) return;
        if (d.pnr ? havePnr.has(d.pnr) : havePage.has(d.pages && d.pages[0])) return;
        if (d.pnr) havePnr.add(d.pnr);
        if (d.pages && d.pages.length) havePage.add(d.pages[0]);
        add.push(d);
    });
    reading.pictures.forEach(page => { if (!havePage.has(page)) { havePage.add(page); add.push(pictureTicket(page)); } });
    if (!add.length) return [];
    return Ticket.insertMany(add.map(d => ({
        yatra: ticket.yatra,
        name: ticket.name,
        paymentBy: ticket.paymentBy,
        from: (d.from && d.from.name) || ticket.from,
        to: (d.to && d.to.name) || ticket.to,
        ticketFile: ticket.ticketFile,
        details: d
    })));
};

// "Read 3 tickets from this PDF (PNRs …). Page 5 is a picture that couldn't be read: enter its details."
const readingSummary = (tickets, { picturesPending = false } = {}) => {
    const read = tickets.filter(t => t.details && t.details.pnr && t.details.status !== "picture");
    const pictures = tickets.filter(t => t.details && t.details.status === "picture");
    const fromPictures = tickets.filter(t => t.details && t.details.fromPicture);
    const parts = [];
    if (tickets.length > 1) parts.push(`This PDF has ${tickets.length} tickets${read.length ? ` (PNR ${read.map(t => t.details.pnr).join(", ")})` : ""}; each was added separately.`);
    if (fromPictures.length) parts.push(`${fromPictures.length === 1 ? "One ticket was" : `${fromPictures.length} tickets were`} read from a picture, so check the names and seats.`);
    const pageOf = (t) => (t.details.pages && t.details.pages.length ? t.details.pages[0] : null);
    const pages = pictures.map(pageOf).filter(Boolean);
    if (pictures.length && !picturesPending) {
        const what = pages.length !== pictures.length ? (pictures.length === 1 ? "This ticket is a picture that" : `${pictures.length} tickets are pictures that`)
            : pages.length === 1 ? `Page ${pages[0]} is a picture that` : `Pages ${pages.join(", ")} are pictures that`;
        parts.push(`${what} couldn't be read: enter ${pictures.length === 1 ? "its" : "their"} details on the Seat Allotment tab.`);
    }
    return parts.join(" ");
};

exports.addTicket = async (req, res) => {
    try {
        const { yatraId, name, paymentBy } = req.body || {};
        let { from, to } = req.body || {};

        if (!yatraId || !name || !paymentBy) {
            return res.status(400).json({ success: false, message: "Required fields are missing" });
        }
        if (!req.files || !req.files.ticketFile) {
            return res.status(400).json({ success: false, message: "Ticket file is required" });
        }
        if (!(await loadManageableYatra(req, res, yatraId))) return;

        // Read the journey and seats from the PDF (every ticket in it); From/To can come from it
        // Text tickets are read now; pictures afterwards, one by one (POST /ticket/:id/read)
        const reading = await readTicketsFile(req.files.ticketFile, { ocr: false });
        // Tickets already in the yatra (the same PDF uploaded again) aren't added twice
        const have = new Set((await Ticket.find({ yatra: yatraId, "details.pnr": { $in: reading.tickets.map(t => t.pnr).filter(Boolean) } }).select("details.pnr")).map(t => t.details.pnr));
        if (have.size) {
            const fresh = reading.tickets.filter(t => !t.pnr || !have.has(t.pnr));
            if (!fresh.length) return res.status(400).json({ success: false, message: `${have.size === 1 ? "This ticket is" : "These tickets are"} already added (PNR ${[...have].join(", ")}).` });
            reading.tickets = fresh;
        }
        const details = reading.tickets[0];
        from = String(from || "").trim() || (details && details.from ? details.from.name : "");
        to = String(to || "").trim() || (details && details.to ? details.to.name : "");
        // A picture is read right after the upload; its From/To are filled in then
        if (details && details.status === "picture" && details.pages && details.pages.length) {
            from = from || PENDING;
            to = to || PENDING;
        }
        if (!from || !to) {
            const why = details && details.status === "picture" ? "This ticket is a picture, so From and To can't be read before it's uploaded." : "Couldn't read From and To from the ticket.";
            return res.status(400).json({ success: false, message: `${why} Please type From and To in.` });
        }

        const result = await uploadImageToCloudinary(req.files.ticketFile, `${process.env.FOLDER_NAME}/tickets`);
        let ticketCancellationFilePath = null;
        if (req.files.ticketCancellationFile) {
            const cancelled = await uploadImageToCloudinary(req.files.ticketCancellationFile, `${process.env.FOLDER_NAME}/tickets`);
            ticketCancellationFilePath = cancelled.secure_url;
        }

        const ticket = await Ticket.create({
            yatra: yatraId,
            name,
            from,
            to,
            paymentBy,
            ticketFile: result.secure_url,
            ticketCancellationFile: ticketCancellationFilePath,
            details: storable(details)
        });

        const added = await addSiblings(ticket, reading, 0);
        const tickets = [ticket, ...added];
        return res.status(201).json({ success: true, message: readingSummary(tickets, { picturesPending: true }) || "Ticket added successfully", ticket, tickets });
    } catch (error) {
        return fail(res, error);
    }
};

exports.getYatraTickets = async (req, res) => {
    try {
        // Tickets carry passengers' names, ages and PNRs: only the yatra's managers see them.
        // (Participants see their seats on the Seat Allotment sheet.)
        const { yatraId } = req.params;
        if (!(await loadManageableYatra(req, res, yatraId))) return;
        const [tickets, sheet] = await Promise.all([
            Ticket.find({ yatra: yatraId }),
            TicketSheet.findOne({ yatra: yatraId }).select("cancelledTickets").lean()
        ]);
        return res.status(200).json({ success: true, tickets, cancelled: cancelledMap(sheet) });
    } catch (error) {
        return fail(res, error);
    }
};

const cancelledMap = (sheet) => Object.fromEntries(((sheet && sheet.cancelledTickets) || []).map(c => [c.key, c.count]));

// Number of cancelled tickets for one journey (a whole number, 0 clears it)
exports.setCancelled = async (req, res) => {
    try {
        const { yatraId } = req.params;
        if (!(await loadManageableYatra(req, res, yatraId))) return;
        const key = typeof req.body.key === "string" ? req.body.key.trim() : "";
        const count = Number(req.body.count);
        if (!key || key.length > 200) throw bad("Which journey is this for?");
        if (!Number.isInteger(count) || count < 0 || count > 9999) throw bad("Cancelled tickets must be a whole number from 0 to 9999");
        let sheet = await TicketSheet.findOne({ yatra: yatraId });
        if (!sheet) sheet = new TicketSheet({ yatra: yatraId });
        const list = sheet.cancelledTickets.filter(c => c.key !== key);
        if (count > 0) list.push({ key, count });
        sheet.cancelledTickets = list;
        try { await sheet.save(); }
        catch (error) {
            if (error.code !== 11000) throw error;
            // Created by someone else at the same moment: apply to theirs
            sheet = await TicketSheet.findOne({ yatra: yatraId });
            sheet.cancelledTickets = sheet.cancelledTickets.filter(c => c.key !== key).concat(count > 0 ? [{ key, count }] : []);
            await sheet.save();
        }
        return res.status(200).json({ success: true, cancelled: cancelledMap(sheet), message: "Saved" });
    } catch (error) {
        return fail(res, error);
    }
};

exports.updateTicket = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, from, to, paymentBy } = req.body || {};

        const ticket = await Ticket.findById(id);
        if (!ticket) {
            return res.status(404).json({ success: false, message: "Ticket not found" });
        }
        if (!(await loadManageableYatra(req, res, ticket.yatra))) return;

        if (name) ticket.name = name;
        if (from) ticket.from = from;
        if (to) ticket.to = to;
        if (paymentBy) ticket.paymentBy = paymentBy;

        let reading = null, used = 0;
        if (req.files && req.files.ticketFile) {
            reading = await readTicketsFile(req.files.ticketFile, { ocr: false });
            used = pickFor(ticket.details, reading.tickets);
            const result = await uploadImageToCloudinary(req.files.ticketFile, `${process.env.FOLDER_NAME}/tickets`);
            ticket.ticketFile = result.secure_url;
            ticket.details = storable(keepAllotments(ticket.details, reading.tickets[used]));
        }

        if (req.files && req.files.ticketCancellationFile) {
            const result = await uploadImageToCloudinary(req.files.ticketCancellationFile, `${process.env.FOLDER_NAME}/tickets`);
            ticket.ticketCancellationFile = result.secure_url;
        }

        await ticket.save();
        const added = reading ? await addSiblings(ticket, reading, used) : [];
        const tickets = [ticket, ...added];
        return res.status(200).json({ success: true, message: (added.length && readingSummary(tickets, { picturesPending: true })) || "Ticket updated successfully", ticket, tickets });
    } catch (error) {
        return fail(res, error);
    }
};

exports.deleteTicket = async (req, res) => {
    try {
        const { id } = req.params;
        const ticket = await Ticket.findById(id);
        if (!ticket) {
            return res.status(404).json({ success: false, message: "Ticket not found" });
        }
        if (!(await loadManageableYatra(req, res, ticket.yatra))) return;
        await ticket.deleteOne();
        return res.status(200).json({ success: true, message: "Ticket deleted successfully" });
    } catch (error) {
        return fail(res, error);
    }
};

// --- Reading tickets that were uploaded earlier ---

const MAX_DOWNLOAD = 15 * 1024 * 1024;
// Stored files are only fetched from Cloudinary (plus hosts named in TICKET_FILE_HOSTS, for local testing)
const allowedHost = (url) => {
    const extra = String(process.env.TICKET_FILE_HOSTS || "").split(",").map(s => s.trim()).filter(Boolean);
    return url.hostname === "res.cloudinary.com" || extra.includes(url.host);
};

const download = async (href) => {
    const response = await fetch(href, { redirect: "error", signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw bad(`download failed (${response.status})`, 502);
    const size = Number(response.headers.get("content-length") || 0);
    if (size > MAX_DOWNLOAD) throw bad("The ticket file is too large to read", 413);
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > MAX_DOWNLOAD) throw bad("The ticket file is too large to read", 413);
    return data;
};

// Cloudinary accounts can block public delivery of PDFs; a signed API download still works then
const cloudinaryDownloadUrl = (url) => {
    const m = url.pathname.match(/^\/[^/]+\/(image|raw)\/upload\/(?:[^/]*[,_][^/]*\/)*(?:v\d+\/)?(.+?)(?:\.([a-z0-9]+))?$/i);
    if (!m) return null;
    cloudinary.config({ cloud_name: process.env.CLOUDINARY_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
    return cloudinary.utils.private_download_url(decodeURIComponent(m[2]), m[3] || "", { resource_type: m[1], type: "upload" });
};

const fetchTicketFile = async (fileUrl) => {
    let url;
    try { url = new URL(fileUrl); } catch { throw bad("This ticket's file link isn't valid. Upload the file again.", 422); }
    if (!["https:", "http:"].includes(url.protocol) || !allowedHost(url)) throw bad("This ticket's file can't be read from where it's stored. Upload the file again.", 422);
    try {
        return await download(url.href);
    } catch (err) {
        const signed = url.hostname === "res.cloudinary.com" && process.env.CLOUDINARY_API_SECRET ? cloudinaryDownloadUrl(url) : null;
        if (!signed) throw bad(`Couldn't download the ticket file: ${err.message}`, 502);
        return download(signed);
    }
};

// Read a stored ticket's file again. Other tickets found in the same file are added. Returns the added ones.
const readStoredTicket = async (ticket) => {
    const data = await fetchTicketFile(ticket.ticketFile);
    const reading = await readTickets(data, { ocr: ocrFor(ticket) });
    const used = pickFor(ticket.details, reading.tickets, -1);
    if (used < 0) {
        // This ticket's page wasn't read this time (a picture OCR couldn't make out): keep it as it is
        ticket.details = { ...(ticket.details ? ticket.details.toObject() : {}), status: (ticket.details && ticket.details.status) || "unread", readAt: new Date(), readError: "Couldn't read this page" };
    } else {
        const wasPicture = isPicture(ticket.details) || ticket.from === PENDING;
        ticket.details = storable(keepAllotments(ticket.details, reading.tickets[used]));
        // A picture ticket's From/To come from what was read on it
        const d = reading.tickets[used];
        if (wasPicture && d.from && d.from.name) ticket.from = d.from.name;
        if (wasPicture && d.to && d.to.name) ticket.to = d.to.name;
    }
    await ticket.save();
    return addSiblings(ticket, reading, used);
};

// POST /ticket/:id/read — read the ticket's PDF again
exports.readAgain = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: "Ticket not found" });
        const ticket = await Ticket.findById(req.params.id);
        if (!ticket) return res.status(404).json({ success: false, message: "Ticket not found" });
        if (!(await loadManageableYatra(req, res, ticket.yatra))) return;
        const added = await readStoredTicket(ticket);
        const s = ticket.details.status;
        let message = s === "read" ? "Ticket read" : s === "partial" ? "Read part of the ticket; please fill in the rest" : s === "notPdf" ? "This file isn't a PDF, so it can't be read" : s === "picture" ? "This ticket is a picture that couldn't be read; please enter its details" : "Couldn't read this ticket; please enter its details";
        if (s === "read" && ticket.details.fromPicture) message = "Ticket read from a picture; check the names and seats";
        if (added.length) message += `. Also added ${added.length} more ticket${added.length === 1 ? "" : "s"} found in the same PDF.`;
        return res.status(200).json({ success: true, message, ticket, added });
    } catch (error) {
        return fail(res, error);
    }
};

// POST /ticket/read-new/:yatraId — read tickets uploaded before PDFs were read (a few at a time)
exports.readUnread = async (req, res) => {
    try {
        const { yatraId } = req.params;
        if (!(await loadManageableYatra(req, res, yatraId))) return;
        const BATCH = 8;
        const tickets = await Ticket.find({ yatra: yatraId, details: { $exists: false } }).sort({ createdAt: 1 }).limit(BATCH);
        const failed = [];
        let added = 0;
        for (const ticket of tickets) {
            try {
                added += (await readStoredTicket(ticket)).length;
            } catch (err) {
                // Mark it so it isn't retried forever; it shows up as "couldn't read"
                ticket.details = { status: "unread", passengers: [], readAt: new Date() };
                await ticket.save();
                failed.push({ id: ticket._id, name: ticket.name, reason: err.message });
            }
        }
        const remaining = await Ticket.countDocuments({ yatra: yatraId, details: { $exists: false } });
        return res.status(200).json({ success: true, read: tickets.length - failed.length + added, failed, remaining });
    } catch (error) {
        return fail(res, error);
    }
};

// POST /ticket/read-fares/:yatraId — look for the fare on tickets read before fares were read
// (a few at a time). Only the fare is filled in; nothing else on the ticket changes.
const needsFare = (yatraId) => ({
    yatra: yatraId,
    "details.status": { $in: ["read", "partial"] },
    "details.fromPicture": { $ne: true },
    "details.fareReadAt": { $exists: false },
    "details.fare.total": { $exists: false }
});
exports.readFares = async (req, res) => {
    try {
        const { yatraId } = req.params;
        if (!(await loadManageableYatra(req, res, yatraId))) return;
        const BATCH = 10;
        const tickets = await Ticket.find(needsFare(yatraId)).sort({ createdAt: 1 }).limit(BATCH);
        const files = new Map();        // several tickets can share one PDF: read it once
        let found = 0;
        const failed = [];
        for (const ticket of tickets) {
            try {
                if (!files.has(ticket.ticketFile)) files.set(ticket.ticketFile, readTickets(await fetchTicketFile(ticket.ticketFile), { ocr: false }));
                const reading = await files.get(ticket.ticketFile);
                const i = pickFor(ticket.details, reading.tickets, reading.tickets.length === 1 ? 0 : -1);
                const fare = i >= 0 ? reading.tickets[i].fare : undefined;
                if (fare) { ticket.details.fare = fare; found++; }
            } catch (err) {
                failed.push({ id: ticket._id, name: ticket.name, reason: err.message });
            }
            // Looked at (even if no fare was found or the file couldn't be fetched), so it isn't tried again
            ticket.details.fareReadAt = new Date();
            await ticket.save();
        }
        const remaining = await Ticket.countDocuments(needsFare(yatraId));
        return res.status(200).json({ success: true, checked: tickets.length, found, failed, remaining });
    } catch (error) {
        return fail(res, error);
    }
};

// PUT /ticket/:id/details — a manager types in or corrects what was read from the ticket
const text = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const stationIn = (v) => {
    const name = text(v && v.name, 80);
    const code = text(v && v.code, 8).toUpperCase();
    return name || code ? { name: name || code, code } : undefined;
};

exports.updateDetails = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: "Ticket not found" });
        const ticket = await Ticket.findById(req.params.id);
        if (!ticket) return res.status(404).json({ success: false, message: "Ticket not found" });
        if (!(await loadManageableYatra(req, res, ticket.yatra))) return;

        const body = req.body || {};
        const trainNumber = text(body.trainNumber, 10);
        if (trainNumber && !/^\d{4,6}$/.test(trainNumber)) throw bad("Train number should be 4 to 6 digits");
        const pnr = text(body.pnr, 20);
        const from = stationIn(body.from);
        const to = stationIn(body.to);
        if (!trainNumber || !from || !to) throw bad("Train number, From and To are needed to place the ticket on a sheet");
        if (!Array.isArray(body.passengers) || !body.passengers.length) throw bad("Add at least one passenger");
        if (body.passengers.length > 12) throw bad("A ticket can have up to 12 passengers");

        const old = (ticket.details && ticket.details.passengers) || [];
        const passengers = body.passengers.map((p, i) => {
            const name = text(p && p.name, 120);
            if (!name) throw bad(`Passenger ${i + 1} needs a name`);
            const before = old.find(o => p && p._id && String(o._id) === String(p._id));
            return {
                ...(before ? { _id: before._id, age: before.age, gender: before.gender, bookingStatus: before.bookingStatus, currentStatus: before.currentStatus, allottedTo: before.allottedTo, cancelled: Boolean(before.cancelled) } : {}),
                name,
                position: text(p.position, 80)
            };
        });
        // The total fare (₹), typed in; left out = keep what was read, empty = none
        let fare = ticket.details && ticket.details.fare ? ticket.details.fare.toObject() : undefined;
        if (body.fare !== undefined) {
            const given = body.fare && typeof body.fare === "object" ? body.fare.total ?? body.fare.ticket : body.fare;
            const raw = String(given ?? "").replace(/[₹,\s]/g, "");
            if (!raw) fare = undefined;
            else {
                if (!/^\d{1,7}(\.\d{1,2})?$/.test(raw)) throw bad("Enter the fare in rupees, like 1484.05");
                const total = Number(raw);
                fare = fare && fare.total === total ? fare : { total, typed: true };
            }
        }
        const journeyDate = text(body.journeyDate, 20);
        if (journeyDate && !/^\d{1,2}-[A-Za-z]{3}-\d{4}$/.test(journeyDate)) throw bad("Write the journey date like 15-Jan-2027");
        const prev = ticket.details || {};

        ticket.details = {
            status: "read",
            pnr,
            trainNumber,
            trainName: text(body.trainName, 80),
            from,
            boarding: stationIn(body.boarding) || from,
            to,
            journeyDate,
            journeyOn: toDate(journeyDate) || null,
            departure: text(body.departure, 30),
            arrival: text(body.arrival, 30),
            travelClass: text(body.travelClass, 60),
            passengers,
            fare,
            fareReadAt: prev.fareReadAt,
            readAt: prev.readAt,
            pages: prev.pages,
            editedBy: req.user.id,
            editedAt: new Date()
        };
        await ticket.save();
        return res.status(200).json({ success: true, message: "Ticket details saved", ticket });
    } catch (error) {
        return fail(res, error);
    }
};
