const mongoose = require("mongoose");
const cloudinary = require("cloudinary").v2;
const Ticket = require("../models/Ticket");
const { loadManageableYatra } = require("../utils/yatraAccess");
const uploadImageToCloudinary = require("../utils/cloudinaryUploader");
const { readTicket, readTicketFile, toDate } = require("../utils/ticketReader");

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const fail = (res, error) => res.status(error.status || 500).json({ success: false, message: error.message });

// Keep the "Allotted to" names when a ticket is read again: same passenger name, or else same place in the list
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
        return { ...p, _id: old[k]._id, allottedTo: old[k].allottedTo || "" };
    });
    return details;
};

// The ticket's details for saving
const storable = (d) => d || undefined;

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

        // Read the journey and seats from the PDF; From/To can come from it
        const details = await readTicketFile(req.files.ticketFile);
        from = String(from || "").trim() || (details && details.from ? details.from.name : "");
        to = String(to || "").trim() || (details && details.to ? details.to.name : "");
        if (!from || !to) {
            return res.status(400).json({ success: false, message: "Couldn't read From and To from the ticket. Please type them in." });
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

        return res.status(201).json({ success: true, message: "Ticket added successfully", ticket });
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
        const tickets = await Ticket.find({ yatra: yatraId });
        return res.status(200).json({ success: true, tickets });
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

        if (req.files && req.files.ticketFile) {
            const details = await readTicketFile(req.files.ticketFile);
            const result = await uploadImageToCloudinary(req.files.ticketFile, `${process.env.FOLDER_NAME}/tickets`);
            ticket.ticketFile = result.secure_url;
            ticket.details = storable(keepAllotments(ticket.details, details));
        }

        if (req.files && req.files.ticketCancellationFile) {
            const result = await uploadImageToCloudinary(req.files.ticketCancellationFile, `${process.env.FOLDER_NAME}/tickets`);
            ticket.ticketCancellationFile = result.secure_url;
        }

        await ticket.save();
        return res.status(200).json({ success: true, message: "Ticket updated successfully", ticket });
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

const readStoredTicket = async (ticket) => {
    const data = await fetchTicketFile(ticket.ticketFile);
    const details = await readTicket(data);
    ticket.details = storable(keepAllotments(ticket.details, details));
    await ticket.save();
    return ticket;
};

// POST /ticket/:id/read — read the ticket's PDF again
exports.readAgain = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: "Ticket not found" });
        const ticket = await Ticket.findById(req.params.id);
        if (!ticket) return res.status(404).json({ success: false, message: "Ticket not found" });
        if (!(await loadManageableYatra(req, res, ticket.yatra))) return;
        await readStoredTicket(ticket);
        const s = ticket.details.status;
        const message = s === "read" ? "Ticket read" : s === "partial" ? "Read part of the ticket; please fill in the rest" : s === "notPdf" ? "This file isn't a PDF, so it can't be read" : "Couldn't read this ticket; please enter its details";
        return res.status(200).json({ success: true, message, ticket });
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
        for (const ticket of tickets) {
            try {
                await readStoredTicket(ticket);
            } catch (err) {
                // Mark it so it isn't retried forever; it shows up as "couldn't read"
                ticket.details = { status: "unread", passengers: [], readAt: new Date() };
                await ticket.save();
                failed.push({ id: ticket._id, name: ticket.name, reason: err.message });
            }
        }
        const remaining = await Ticket.countDocuments({ yatra: yatraId, details: { $exists: false } });
        return res.status(200).json({ success: true, read: tickets.length - failed.length, failed, remaining });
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
                ...(before ? { _id: before._id, age: before.age, gender: before.gender, bookingStatus: before.bookingStatus, currentStatus: before.currentStatus, allottedTo: before.allottedTo } : {}),
                name,
                position: text(p.position, 80)
            };
        });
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
            readAt: prev.readAt,
            editedBy: req.user.id,
            editedAt: new Date()
        };
        await ticket.save();
        return res.status(200).json({ success: true, message: "Ticket details saved", ticket });
    } catch (error) {
        return fail(res, error);
    }
};
