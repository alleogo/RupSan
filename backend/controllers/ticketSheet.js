const crypto = require("crypto");
const mongoose = require("mongoose");
const TicketSheet = require("../models/TicketSheet");
const Yatra = require("../models/Yatra");
const User = require("../models/User");
const YatraRegistration = require("../models/YatraRegistration");
const { idOf, canSeeYatra, canManageYatra, isYatraManager } = require("../utils/yatraAccess");

// Seat allotment sheet for a yatra.
// Edit: the yatra's managers, its centre's admins, and the editors they choose.
// View: also managers/admins who can see the yatra, participants approved for it, and the Super Admin.
// Anyone with the share link can view it without signing in.

const LIMITS = { columns: 30, rows: 500, columnName: 60, cell: 300 };
const DEFAULT_COLUMNS = ["Name", "Train / Bus", "Coach", "Seat", "PNR"];
const PERSON = "firstName lastName email role";

const newKey = () => crypto.randomBytes(6).toString("hex");
const defaultSheet = () => ({ columns: DEFAULT_COLUMNS.map(name => ({ key: newKey(), name })), rows: [], editors: [], shareToken: null, version: 0, updatedAt: null, updatedBy: null });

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

// Sheet as sent to the browser
const present = (sheet, access) => {
    const out = {
        columns: sheet.columns.map(c => ({ key: c.key, name: c.name })),
        rows: sheet.rows.map(r => ({ key: r.key, cells: Object.fromEntries(r.cells instanceof Map ? r.cells : Object.entries(r.cells || {})) })),
        version: sheet.version || 0,
        updatedAt: sheet.updatedAt || null,
        updatedBy: sheet.updatedBy && sheet.updatedBy.firstName ? `${sheet.updatedBy.firstName} ${sheet.updatedBy.lastName}`.trim() : null
    };
    if (access && access.manage) {
        out.shareToken = sheet.shareToken || null;
        out.editors = (sheet.editors || []).filter(e => e && e.firstName);
    }
    return out;
};

// GET /ticket-sheet/:yatraId
exports.getSheet = async (req, res) => {
    try {
        const yatra = await loadYatra(req, res);
        if (!yatra) return;
        const sheet = await TicketSheet.findOne({ yatra: yatra._id }).populate("updatedBy", "firstName lastName").populate("editors", PERSON);
        const access = await accessFor(req.user, yatra, sheet);
        if (!access.view) return res.status(403).json({ success: false, message: "The seat allotment sheet is for participants approved for this yatra" });
        return res.status(200).json({ success: true, sheet: present(sheet || defaultSheet(), access), can: access, exists: Boolean(sheet) });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Check and clean the columns and rows sent by an editor
const readSheet = (body) => {
    const bad = (message) => Object.assign(new Error(message), { status: 400 });
    const columns = Array.isArray(body.columns) ? body.columns : null;
    const rows = Array.isArray(body.rows) ? body.rows : null;
    if (!columns || !rows) throw bad("Send the sheet's columns and rows");
    if (!columns.length) throw bad("Keep at least one column");
    if (columns.length > LIMITS.columns) throw bad(`A sheet can have up to ${LIMITS.columns} columns`);
    if (rows.length > LIMITS.rows) throw bad(`A sheet can have up to ${LIMITS.rows} rows`);

    const keyOk = (k) => typeof k === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(k);
    const seen = new Set();
    const cleanColumns = columns.map((c, i) => {
        const key = keyOk(c && c.key) ? c.key : newKey();
        if (seen.has(key)) throw bad("Two columns have the same id");
        seen.add(key);
        const name = String((c && c.name) || "").trim().slice(0, LIMITS.columnName);
        if (!name) throw bad(`Column ${i + 1} needs a name`);
        return { key, name };
    });
    const rowKeys = new Set();
    const cleanRows = rows.map(r => {
        let key = keyOk(r && r.key) ? r.key : newKey();
        if (rowKeys.has(key)) key = newKey();
        rowKeys.add(key);
        const cells = {};
        for (const c of cleanColumns) {
            const value = String(((r && r.cells) || {})[c.key] ?? "").slice(0, LIMITS.cell);
            if (value.trim()) cells[c.key] = value;
        }
        return { key, cells };
    });
    return { columns: cleanColumns, rows: cleanRows };
};

// PUT /ticket-sheet/:yatraId { columns, rows, version }
exports.saveSheet = async (req, res) => {
    try {
        const yatra = await loadYatra(req, res);
        if (!yatra) return;
        let sheet = await TicketSheet.findOne({ yatra: yatra._id });
        const access = await accessFor(req.user, yatra, sheet);
        if (!access.edit) return res.status(403).json({ success: false, message: "You can view this sheet but not edit it" });

        const { columns, rows } = readSheet(req.body);
        const version = Number(req.body.version) || 0;
        const update = { columns, rows, updatedBy: req.user.id };

        if (!sheet) {
            try {
                sheet = await TicketSheet.create({ yatra: yatra._id, ...update, version: 1 });
            } catch (err) {
                if (err.code === 11000) return res.status(409).json({ success: false, message: "Someone else saved the sheet first. Reload to see their changes." });
                throw err;
            }
        } else {
            // Only save over the version this editor started from
            sheet = await TicketSheet.findOneAndUpdate(
                { _id: sheet._id, version },
                { $set: update, $inc: { version: 1 } },
                { new: true }
            );
            if (!sheet) return res.status(409).json({ success: false, message: "Someone else saved the sheet while you were editing. Reload to see their changes." });
        }
        await sheet.populate([{ path: "updatedBy", select: "firstName lastName" }, { path: "editors", select: PERSON }]);
        return res.status(200).json({ success: true, message: "Sheet saved", sheet: present(sheet, access) });
    } catch (error) {
        return res.status(error.status || 500).json({ success: false, message: error.message });
    }
};

// The sheet, created empty if needed (for sharing and editor changes before the first save)
const sheetFor = async (yatra) => {
    const existing = await TicketSheet.findOne({ yatra: yatra._id });
    if (existing) return existing;
    try {
        const { columns } = defaultSheet();
        return await TicketSheet.create({ yatra: yatra._id, columns, rows: [] });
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
        return res.status(200).json({
            success: true,
            yatra: { title: yatra.title, destination: yatra.destination, startDate: yatra.startDate, endDate: yatra.endDate },
            sheet: present(sheet, null)
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

