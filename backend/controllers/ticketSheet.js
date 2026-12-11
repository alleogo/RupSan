const crypto = require("crypto");
const mongoose = require("mongoose");
const TicketSheet = require("../models/TicketSheet");
const Yatra = require("../models/Yatra");
const User = require("../models/User");
const YatraRegistration = require("../models/YatraRegistration");
const Ticket = require("../models/Ticket");
const { idOf, canSeeYatra, canManageYatra, isYatraManager } = require("../utils/yatraAccess");

// Seat allotment for a yatra: one sheet per train journey, built from the uploaded tickets.
// "Name on ticket", "Coach / Seat / Berth", "Train No." and "PNR" come from the ticket PDFs;
// "Allotted to" is typed in on the sheet.
// Edit (Allotted to): the yatra's managers, its centre's admins, and the editors they choose.
// View: also managers/admins who can see the yatra, participants approved for it, and the Super Admin.
// Anyone with the share link can view it without signing in.

const PERSON = "firstName lastName email role";
const MAX_CHANGES = 500;
const MAX_ALLOTTED = 120;

const loadYatra = async (req, res) => {
    const { yatraId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(yatraId)) { res.status(404).json({ success: false, message: "Yatra not found" }); return null; }
    const yatra = await Yatra.findById(yatraId);
    if (!yatra || !canSeeYatra(req.user, yatra)) { res.status(404).json({ success: false, message: "Yatra not found" }); return null; }
    return yatra;
};

const isEditor = (sheet, user) => Boolean(sheet && (sheet.editors || []).some(e => idOf(e) === String(user.id)));

// What the user may do with this yatra's sheet
const accessFor = async (user, yatra, sheet) => {
    const manage = canManageYatra(user, yatra);
    const edit = manage || isEditor(sheet, user);
    if (edit) return { view: true, edit, manage };
    // Other managers and admins who can see the yatra (managers once approved), and the Super Admin
    const staff = user.role === "SuperAdmin" || user.role === "Admin" || (user.role === "Manager" && user.status === "Approved");
    if (staff) return { view: true, edit: false, manage: false };
    const approved = await YatraRegistration.exists({ yatra: yatra._id, user: user.id, status: "Approved" });
    return { view: Boolean(approved), edit: false, manage: false };
};

// Old sheets were typed in by hand (any columns). Kept so nothing is lost; shown view-only.
const legacyOf = (sheet) => {
    if (!sheet || !sheet.rows || !sheet.rows.some(r => r.cells && (r.cells.size || Object.keys(r.cells).length))) return null;
    return {
        columns: sheet.columns.map(c => ({ key: c.key, name: c.name })),
        rows: sheet.rows.map(r => ({ key: r.key, cells: Object.fromEntries(r.cells instanceof Map ? r.cells : Object.entries(r.cells || {})) }))
    };
};

const shortDay = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : "");
const stationKey = (st) => (st ? (st.code || st.name || "").toUpperCase() : "");
const placeOf = (st) => (st ? (st.code ? `${st.name} (${st.code})` : st.name) : "");

// Order seats by coach, then seat number; waitlisted after, cancelled last
const seatOrder = (row) => {
    const p = String(row.position || "");
    const m = p.match(/^([A-Z]+)(\d*)\s*\/\s*(\d+)/i);
    if (m) return [0, m[1].toUpperCase(), Number(m[2] || 0), Number(m[3])];
    if (/^cancel/i.test(p)) return [3, "", 0, 0];
    if (!p) return [2, "", 0, 0];
    return [1, p, 0, 0];
};
const compareSeats = (a, b) => {
    const x = seatOrder(a), y = seatOrder(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
};

// Tickets -> sheets, one per journey (train, from, to, date), plus tickets that couldn't be placed
const buildJourneys = (tickets) => {
    const groups = new Map();
    const needsDetails = [];
    for (const t of tickets) {
        const d = t.details;
        if (!d || !d.trainNumber || !d.from || !d.to || !(d.passengers || []).length) {
            needsDetails.push(t);
            continue;
        }
        const key = [d.trainNumber, stationKey(d.from), stationKey(d.to), d.journeyDate || ""].join("|");
        if (!groups.has(key)) {
            groups.set(key, {
                key,
                label: `${d.trainNumber}.${stationKey(d.from)}->${stationKey(d.to)}`,
                train: { number: d.trainNumber, name: d.trainName || "" },
                from: placeOf(d.from),
                to: placeOf(d.to),
                boarding: new Set(),
                classes: new Set(),
                journeyDate: d.journeyDate || "",
                journeyOn: d.journeyOn || null,
                departure: d.departure || "",
                arrival: d.arrival || "",
                pnrs: new Set(),
                rows: []
            });
        }
        const g = groups.get(key);
        if (d.trainName && !g.train.name) g.train.name = d.trainName;
        if (!g.departure && d.departure) g.departure = d.departure;
        if (!g.arrival && d.arrival) g.arrival = d.arrival;
        if (d.boarding) g.boarding.add(placeOf(d.boarding));
        if (d.travelClass) g.classes.add(d.travelClass);
        if (d.pnr) g.pnrs.add(d.pnr);
        d.passengers.forEach(p => g.rows.push({
            ticket: String(t._id),
            passenger: String(p._id),
            allottedTo: p.allottedTo || "",
            cancelled: Boolean(p.cancelled),
            name: p.name || "",
            position: p.position || "",
            trainNumber: d.trainNumber,
            pnr: d.pnr || ""
        }));
    }
    const journeys = [...groups.values()].map(g => ({
        ...g,
        boarding: [...g.boarding],
        classes: [...g.classes],
        pnrs: g.pnrs.size,
        rows: g.rows.sort(compareSeats)
    }));
    journeys.sort((a, b) => (a.journeyOn ? new Date(a.journeyOn).getTime() : Infinity) - (b.journeyOn ? new Date(b.journeyOn).getTime() : Infinity) || a.label.localeCompare(b.label));
    // Same train and stations on different days: tell them apart by the date
    const counts = journeys.reduce((m, j) => m.set(j.label, (m.get(j.label) || 0) + 1), new Map());
    journeys.forEach(j => { if (counts.get(j.label) > 1 && j.journeyOn) j.label += ` (${shortDay(j.journeyOn)})`; });
    return { journeys, needsDetails };
};

const itineraryOf = (sheet) => ((sheet && sheet.itinerary) || [])
    .map(i => ({ _id: i._id, date: i.date, time: i.time || "", endTime: i.endTime || "", title: i.title, place: i.place || "", details: i.details || "" }))
    .sort((a, b) => (a.date + (a.time || "00:00")).localeCompare(b.date + (b.time || "00:00")));

const mergesOf = (sheet) => ((sheet && sheet.journeyMerges) || []).map(m => ({ _id: m._id, keys: [...m.keys], name: m.name || "" }));

const updatedInfo = (sheet) => ({
    updatedAt: (sheet && sheet.allottedAt) || null,
    updatedBy: sheet && sheet.allottedBy && sheet.allottedBy.firstName ? `${sheet.allottedBy.firstName} ${sheet.allottedBy.lastName || ""}`.trim() : null
});

// GET /ticket-sheet/:yatraId
exports.getSheet = async (req, res) => {
    try {
        const yatra = await loadYatra(req, res);
        if (!yatra) return;
        // Independent lookups run together; the suggestions are fetched up front for the yatra's managers
        // (who can always edit) and afterwards only for the sheet's other editors.
        const approvedRegs = () => YatraRegistration.find({ yatra: yatra._id, status: "Approved" }).populate("user", "firstName lastName");
        const manages = canManageYatra(req.user, yatra);
        const [sheet, tickets, managerRegs] = await Promise.all([
            TicketSheet.findOne({ yatra: yatra._id }).populate("allottedBy", "firstName lastName").populate("editors", PERSON),
            Ticket.find({ yatra: yatra._id }).select("name from to ticketFile details createdAt").sort({ createdAt: 1 }),
            manages ? approvedRegs() : null
        ]);
        const access = await accessFor(req.user, yatra, sheet);
        if (!access.view) return res.status(403).json({ success: false, message: "The seat allotment sheet is for participants approved for this yatra" });

        const { journeys, needsDetails } = buildJourneys(tickets);
        const out = {
            success: true, journeys, legacy: legacyOf(sheet), can: access, ...updatedInfo(sheet),
            itinerary: itineraryOf(sheet),
            merges: mergesOf(sheet),
            yatra: { startDate: yatra.startDate, endDate: yatra.endDate }
        };

        if (access.manage) {
            out.shareToken = (sheet && sheet.shareToken) || null;
            out.editors = ((sheet && sheet.editors) || []).filter(e => e && e.firstName);
            // Tickets that aren't on a sheet yet, so the managers can read or fill them in
            out.needsDetails = needsDetails.map(t => ({
                _id: t._id,
                name: t.name,
                from: t.from,
                to: t.to,
                ticketFile: t.ticketFile,
                status: t.details ? t.details.status : "notRead",
                details: t.details || null
            }));
            out.ticketCount = tickets.length;
        }
        if (access.edit) {
            // Names to suggest in "Allotted to": the yatra's approved participants
            const regs = managerRegs || await approvedRegs();
            out.suggestions = [...new Set(regs.map(r => r.user && `${r.user.firstName} ${r.user.lastName || ""}`.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
        }
        return res.status(200).json(out);
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /ticket-sheet/:yatraId/allotments { changes: [{ ticket, passenger, allottedTo?, cancelled? }] }
// Each change sets "Allotted to", marks the seat cancelled (or not), or both. Each cell is saved on its
// own, so two editors working on different seats don't overwrite each other.
exports.saveAllotments = async (req, res) => {
    try {
        const yatra = await loadYatra(req, res);
        if (!yatra) return;
        const sheet = await TicketSheet.findOne({ yatra: yatra._id });
        const access = await accessFor(req.user, yatra, sheet);
        if (!access.edit) return res.status(403).json({ success: false, message: "You can view this sheet but not edit it" });

        const changes = Array.isArray(req.body && req.body.changes) ? req.body.changes : null;
        if (!changes || !changes.length) return res.status(400).json({ success: false, message: "Nothing to save" });
        if (changes.length > MAX_CHANGES) return res.status(400).json({ success: false, message: `Up to ${MAX_CHANGES} cells at a time` });
        const ops = [];
        for (const c of changes) {
            if (!c || !mongoose.Types.ObjectId.isValid(c.ticket) || !mongoose.Types.ObjectId.isValid(c.passenger)) {
                return res.status(400).json({ success: false, message: "One of the rows isn't on this sheet any more. Reload the sheet." });
            }
            const set = {};
            if (c.allottedTo !== undefined) {
                const value = String(c.allottedTo ?? "").replace(/\s+/g, " ").trim();
                if (value.length > MAX_ALLOTTED) return res.status(400).json({ success: false, message: `"Allotted to" can be up to ${MAX_ALLOTTED} characters` });
                set["details.passengers.$.allottedTo"] = value;
            }
            if (c.cancelled !== undefined) {
                if (typeof c.cancelled !== "boolean") return res.status(400).json({ success: false, message: "Cancelled must be yes or no" });
                set["details.passengers.$.cancelled"] = c.cancelled;
            }
            if (!Object.keys(set).length) return res.status(400).json({ success: false, message: "Nothing to save" });
            ops.push({
                updateOne: {
                    filter: { _id: c.ticket, yatra: yatra._id, "details.passengers._id": c.passenger },
                    update: { $set: set }
                }
            });
        }
        const result = await Ticket.bulkWrite(ops, { ordered: false });
        const missing = ops.length - result.matchedCount;
        await TicketSheet.updateOne({ yatra: yatra._id }, { $set: { allottedAt: new Date(), allottedBy: req.user.id } }, { upsert: true });
        return res.status(200).json({
            success: true,
            message: missing ? `Saved ${result.matchedCount}; ${missing} row(s) were removed meanwhile. Reload the sheet.` : "Saved",
            saved: result.matchedCount,
            missing
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// The sheet, created empty if needed (for sharing and editor changes before the first save)
const sheetFor = async (yatra) => {
    const existing = await TicketSheet.findOne({ yatra: yatra._id });
    if (existing) return existing;
    try {
        return await TicketSheet.create({ yatra: yatra._id, columns: [], rows: [] });
    } catch (err) {
        if (err.code === 11000) return TicketSheet.findOne({ yatra: yatra._id });
        throw err;
    }
};

const loadManaged = async (req, res) => {
    const yatra = await loadYatra(req, res);
    if (!yatra) return null;
    if (!canManageYatra(req.user, yatra)) { res.status(403).json({ success: false, message: "Only the yatra's managers or its centre's admins can do that" }); return null; }
    return yatra;
};

// POST /ticket-sheet/:yatraId/share-link { action: "create" | "replace" | "off" }
exports.shareLink = async (req, res) => {
    try {
        const yatra = await loadManaged(req, res);
        if (!yatra) return;
        const { action } = req.body;
        if (!["create", "replace", "off"].includes(action)) return res.status(400).json({ success: false, message: "Unknown action" });
        const sheet = await sheetFor(yatra);
        if (action === "off") sheet.shareToken = null;
        else if (action === "replace" || !sheet.shareToken) sheet.shareToken = crypto.randomBytes(18).toString("base64url");
        await sheet.save();
        const message = action === "off" ? "Share link turned off" : action === "replace" ? "New link made; the old one no longer works" : "Share link ready";
        return res.status(200).json({ success: true, message, shareToken: sheet.shareToken });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// GET /ticket-sheet/:yatraId/editor-candidates — participants approved for the yatra and the centre's managers
exports.editorCandidates = async (req, res) => {
    try {
        const yatra = await loadManaged(req, res);
        if (!yatra) return;
        const registrations = await YatraRegistration.find({ yatra: yatra._id, status: "Approved" }).select("user");
        const ids = registrations.map(r => r.user);
        const orFilter = [{ _id: { $in: ids } }];
        if (yatra.centre) orFilter.push({ role: "Manager", status: "Approved", centreId: yatra.centre });
        const people = await User.find({ $or: orFilter }).select(PERSON).sort({ firstName: 1, lastName: 1 });
        // The yatra's own managers can already edit
        const candidates = people.filter(p => !isYatraManager({ id: String(p._id) }, yatra));
        return res.status(200).json({ success: true, candidates });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /ticket-sheet/:yatraId/editors { userIds }
exports.setEditors = async (req, res) => {
    try {
        const yatra = await loadManaged(req, res);
        if (!yatra) return;
        const userIds = Array.isArray(req.body.userIds) ? req.body.userIds.filter(id => mongoose.Types.ObjectId.isValid(id)) : null;
        if (!userIds) return res.status(400).json({ success: false, message: "Send the list of editors" });
        if (userIds.length > 50) return res.status(400).json({ success: false, message: "Up to 50 editors" });

        // Only people who could be offered as editors
        const registrations = await YatraRegistration.find({ yatra: yatra._id, status: "Approved", user: { $in: userIds } }).select("user");
        const allowed = new Set(registrations.map(r => String(r.user)));
        if (yatra.centre) {
            const managers = await User.find({ _id: { $in: userIds }, role: "Manager", status: "Approved", centreId: yatra.centre }).select("_id");
            managers.forEach(m => allowed.add(String(m._id)));
        }
        const rejected = userIds.filter(id => !allowed.has(String(id)));
        if (rejected.length) return res.status(400).json({ success: false, message: "Editors must be participants approved for this yatra or managers of its centre" });

        const sheet = await sheetFor(yatra);
        sheet.editors = [...allowed];
        await sheet.save();
        await sheet.populate("editors", PERSON);
        return res.status(200).json({ success: true, message: "Editors saved", editors: sheet.editors });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// GET /ticket-sheet/public/:token — no sign-in; view only
exports.publicSheet = async (req, res) => {
    try {
        const { token } = req.params;
        if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(token))) return res.status(404).json({ success: false, message: "This link doesn't work. Ask the yatra's manager for a new one." });
        const sheet = await TicketSheet.findOne({ shareToken: token });
        if (!sheet) return res.status(404).json({ success: false, message: "This link doesn't work. Ask the yatra's manager for a new one." });
        const yatra = await Yatra.findById(sheet.yatra).select("title destination startDate endDate");
        if (!yatra) return res.status(404).json({ success: false, message: "This yatra no longer exists." });
        const tickets = await Ticket.find({ yatra: yatra._id }).select("details createdAt").sort({ createdAt: 1 });
        return res.status(200).json({
            success: true,
            yatra: { title: yatra.title, destination: yatra.destination, startDate: yatra.startDate, endDate: yatra.endDate },
            journeys: buildJourneys(tickets).journeys,
            itinerary: itineraryOf(sheet),
            merges: mergesOf(sheet),
            legacy: legacyOf(sheet),
            updatedAt: sheet.allottedAt || null
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};


// ----- Itinerary entries typed in by managers (train journeys come from the tickets) -----
const MAX_ITINERARY = 200;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const readItem = (body) => {
    const b = body || {};
    const text = (v, max, label, multiline) => {
        if (v === undefined || v === null) return "";
        if (typeof v !== "string") throw new Error(`${label} must be text`);
        const t = multiline ? v.trim() : v.replace(/\s+/g, " ").trim();
        if (t.length > max) throw new Error(`${label} can be up to ${max} characters`);
        return t;
    };
    const date = typeof b.date === "string" ? b.date : "";
    if (!DATE_RE.test(date) || Number.isNaN(new Date(date + "T00:00:00Z").getTime())) throw new Error("Choose the date");
    const time = text(b.time, 5, "Time"), endTime = text(b.endTime, 5, "End time");
    if (time && !TIME_RE.test(time)) throw new Error("The time should look like 09:30");
    if (endTime && !TIME_RE.test(endTime)) throw new Error("The end time should look like 18:00");
    if (endTime && !time) throw new Error("Give a start time too, or leave the end time empty");
    const title = text(b.title, 120, "What");
    if (!title) throw new Error("Say what happens (e.g. Check in at the dharamshala)");
    return { date, time, endTime, title, place: text(b.place, 120, "Place"), details: text(b.details, 1000, "Details", true) };
};
const itineraryReply = async (res, yatra, status, message) => {
    const sheet = await TicketSheet.findOne({ yatra: yatra._id });
    return res.status(status).json({ success: true, message, itinerary: itineraryOf(sheet) });
};

// POST /ticket-sheet/:yatraId/itinerary
exports.addItineraryItem = async (req, res) => {
    try {
        const yatra = await loadManaged(req, res);
        if (!yatra) return;
        let item;
        try { item = readItem(req.body); } catch (e) { return res.status(400).json({ success: false, message: e.message }); }
        const sheet = await sheetFor(yatra);
        if ((sheet.itinerary || []).length >= MAX_ITINERARY) return res.status(400).json({ success: false, message: `Up to ${MAX_ITINERARY} itinerary entries` });
        await TicketSheet.updateOne({ _id: sheet._id }, { $push: { itinerary: item } });
        return itineraryReply(res, yatra, 201, "Added to the itinerary");
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /ticket-sheet/:yatraId/itinerary/:itemId
exports.updateItineraryItem = async (req, res) => {
    try {
        const yatra = await loadManaged(req, res);
        if (!yatra) return;
        if (!mongoose.Types.ObjectId.isValid(req.params.itemId)) return res.status(404).json({ success: false, message: "This entry was removed. Reload the page." });
        let item;
        try { item = readItem(req.body); } catch (e) { return res.status(400).json({ success: false, message: e.message }); }
        const set = Object.fromEntries(Object.entries(item).map(([k, v]) => [`itinerary.$.${k}`, v]));
        const result = await TicketSheet.updateOne({ yatra: yatra._id, "itinerary._id": req.params.itemId }, { $set: set });
        if (!result.matchedCount) return res.status(404).json({ success: false, message: "This entry was removed. Reload the page." });
        return itineraryReply(res, yatra, 200, "Itinerary saved");
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// DELETE /ticket-sheet/:yatraId/itinerary/:itemId
exports.deleteItineraryItem = async (req, res) => {
    try {
        const yatra = await loadManaged(req, res);
        if (!yatra) return;
        if (!mongoose.Types.ObjectId.isValid(req.params.itemId)) return res.status(404).json({ success: false, message: "This entry was removed. Reload the page." });
        await TicketSheet.updateOne({ yatra: yatra._id }, { $pull: { itinerary: { _id: req.params.itemId } } });
        return itineraryReply(res, yatra, 200, "Removed from the itinerary");
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};


// ----- Merging journeys into one seat sheet (managers) -----
// The journeys stay as they are (the itinerary and Tickets tab still list them separately); only the seat
// sheet shows them together.

// POST /ticket-sheet/:yatraId/merges { keys: [journey key, …], name? }
// Journeys already in another merge move into this one (so a merged sheet can be merged with more).
exports.mergeJourneys = async (req, res) => {
    try {
        const yatra = await loadManaged(req, res);
        if (!yatra) return;
        const body = req.body || {};
        if (!Array.isArray(body.keys) || body.keys.some(k => typeof k !== "string" || !k || k.length > 200)) {
            return res.status(400).json({ success: false, message: "Choose the journeys to merge" });
        }
        const keys = [...new Set(body.keys)];
        if (keys.length < 2) return res.status(400).json({ success: false, message: "Choose at least two journeys to merge" });
        if (keys.length > 30) return res.status(400).json({ success: false, message: "Up to 30 journeys in one sheet" });
        if (body.name !== undefined && typeof body.name !== "string") return res.status(400).json({ success: false, message: "The name must be text" });
        const name = String(body.name || "").replace(/\s+/g, " ").trim();
        if (name.length > 80) return res.status(400).json({ success: false, message: "The name can be up to 80 characters" });

        const tickets = await Ticket.find({ yatra: yatra._id }).select("details");
        const known = new Set(buildJourneys(tickets).journeys.map(j => j.key));
        if (keys.some(k => !known.has(k))) return res.status(400).json({ success: false, message: "One of these journeys isn't on the sheet any more. Reload the page." });

        const sheet = await sheetFor(yatra);
        const rest = (sheet.journeyMerges || []).filter(m => !m.keys.some(k => keys.includes(k)));
        sheet.journeyMerges = [...rest, { keys, name }];
        await sheet.save();
        const added = sheet.journeyMerges[sheet.journeyMerges.length - 1];
        return res.status(201).json({ success: true, message: `${keys.length} journeys merged into one sheet`, merges: mergesOf(sheet), mergeId: added._id });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// DELETE /ticket-sheet/:yatraId/merges/:mergeId — the journeys get their own sheets again
exports.unmergeJourneys = async (req, res) => {
    try {
        const yatra = await loadManaged(req, res);
        if (!yatra) return;
        if (!mongoose.Types.ObjectId.isValid(req.params.mergeId)) return res.status(404).json({ success: false, message: "Already unmerged. Reload the page." });
        await TicketSheet.updateOne({ yatra: yatra._id }, { $pull: { journeyMerges: { _id: req.params.mergeId } } });
        const sheet = await TicketSheet.findOne({ yatra: yatra._id });
        return res.status(200).json({ success: true, message: "Journeys unmerged", merges: mergesOf(sheet) });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
