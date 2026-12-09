const mongoose = require("mongoose");
const YatraService = require("../models/YatraService");
const YatraRegistration = require("../models/YatraRegistration");
const { canManageYatra, loadVisibleYatra } = require("../utils/yatraAccess");

// Services allotment for a yatra: each service (added by hand, with a description) is a sheet
// listing the people allotted to it. Any number of people can be allotted to a service.
// Edit: the yatra's managers and its centre's admins.
// View: also managers/admins who can see the yatra, participants approved for it, and the Super Admin.

const MAX_SERVICES = 100;
const MAX_PEOPLE = 1000;
const MAX_NAME = 80, MAX_DESCRIPTION = 2000, MAX_PERSON = 120, MAX_NOTE = 300;

const oneLine = (v) => String(v).replace(/\s+/g, " ").trim();
const fullName = (u) => `${u.firstName || ""} ${u.lastName || ""}`.trim();

const accessFor = async (user, yatra) => {
    if (canManageYatra(user, yatra)) return { view: true, edit: true };
    const staff = user.role === "SuperAdmin" || user.role === "Admin" || (user.role === "Manager" && user.status === "Approved");
    if (staff) return { view: true, edit: false };
    const approved = await YatraRegistration.exists({ yatra: yatra._id, user: user.id, status: "Approved" });
    return { view: Boolean(approved), edit: false };
};

// Load the yatra and check access: "view" or "edit". Sends the error and returns null when not allowed.
const load = async (req, res, need) => {
    const yatra = await loadVisibleYatra(req, res, req.params.yatraId);
    if (!yatra) return null;
    const can = await accessFor(req.user, yatra);
    if (!can[need]) {
        res.status(403).json({ success: false, message: need === "edit" ? "Only this yatra's managers can change its services" : "Services are for participants approved for this yatra" });
        return null;
    }
    return { yatra, can };
};

const loadService = async (req, res, yatra) => {
    const { serviceId } = req.params;
    const service = mongoose.Types.ObjectId.isValid(serviceId) ? await YatraService.findOne({ _id: serviceId, yatra: yatra._id }) : null;
    if (!service) res.status(404).json({ success: false, message: "This service was removed. Reload the page." });
    return service;
};

// What's sent to the browser: the current name of each enrolled person, the typed name otherwise
const shape = (service) => ({
    _id: service._id,
    name: service.name,
    description: service.description,
    updatedAt: service.updatedAt,
    updatedBy: service.updatedBy && service.updatedBy.firstName ? fullName(service.updatedBy) : null,
    people: service.people.map(p => ({
        _id: p._id,
        user: p.user && p.user._id ? p.user._id : p.user || null,
        name: p.user && p.user.firstName ? fullName(p.user) : p.name,
        centre: p.user && p.user.centreId && p.user.centreId.name ? p.user.centreId.name : "",
        note: p.note || ""
    }))
});
const populate = (query) => query
    .populate({ path: "people.user", select: "firstName lastName centreId", populate: { path: "centreId", select: "name" } })
    .populate("updatedBy", "firstName lastName");
const reply = async (res, serviceId, status = 200, message) => {
    const service = await populate(YatraService.findById(serviceId));
    return res.status(status).json({ success: true, message, service: service ? shape(service) : null });
};

const readText = (value, max, label, required) => {
    if (value === undefined && !required) return { value: undefined };
    if (typeof value !== "string") return { error: `${label} must be text` };
    const text = label === "Description" ? value.trim() : oneLine(value);
    if (required && !text) return { error: `Give the service a ${label.toLowerCase()}` };
    if (text.length > max) return { error: `${label} can be up to ${max} characters` };
    return { value: text };
};

// GET /services/:yatraId
exports.getServices = async (req, res) => {
    try {
        const ok = await load(req, res, "view");
        if (!ok) return;
        const services = await populate(YatraService.find({ yatra: ok.yatra._id }).sort({ createdAt: 1 }));
        const out = { success: true, can: ok.can, services: services.map(shape) };
        if (ok.can.edit) {
            // The people who can be allotted from the list: everyone approved for the yatra
            const regs = await YatraRegistration.find({ yatra: ok.yatra._id, status: "Approved" })
                .populate({ path: "user", select: "firstName lastName centreId", populate: { path: "centreId", select: "name" } });
            out.enrolled = regs.filter(r => r.user)
                .map(r => ({ _id: r.user._id, name: fullName(r.user), centre: r.user.centreId && r.user.centreId.name ? r.user.centreId.name : "" }))
                .sort((a, b) => a.name.localeCompare(b.name));
        }
        return res.status(200).json(out);
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// POST /services/:yatraId { name, description }
exports.addService = async (req, res) => {
    try {
        const ok = await load(req, res, "edit");
        if (!ok) return;
        const body = req.body || {};
        const name = readText(body.name, MAX_NAME, "Name", true);
        const description = readText(body.description ?? "", MAX_DESCRIPTION, "Description");
        const error = name.error || description.error;
        if (error) return res.status(400).json({ success: false, message: error });
        if (await YatraService.countDocuments({ yatra: ok.yatra._id }) >= MAX_SERVICES) {
            return res.status(400).json({ success: false, message: `A yatra can have up to ${MAX_SERVICES} services` });
        }
        const service = await YatraService.create({ yatra: ok.yatra._id, name: name.value, description: description.value, createdBy: req.user.id, updatedBy: req.user.id });
        return reply(res, service._id, 201, "Service added");
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /services/:yatraId/:serviceId { name?, description? }
exports.updateService = async (req, res) => {
    try {
        const ok = await load(req, res, "edit");
        if (!ok) return;
        const service = await loadService(req, res, ok.yatra);
        if (!service) return;
        const body = req.body || {};
        const name = readText(body.name, MAX_NAME, "Name", body.name !== undefined);
        const description = readText(body.description, MAX_DESCRIPTION, "Description");
        const error = name.error || description.error;
        if (error) return res.status(400).json({ success: false, message: error });
        const set = { updatedBy: req.user.id };
        if (name.value !== undefined) set.name = name.value;
        if (description.value !== undefined) set.description = description.value;
        await YatraService.updateOne({ _id: service._id }, { $set: set });
        return reply(res, service._id, 200, "Service saved");
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// DELETE /services/:yatraId/:serviceId
exports.deleteService = async (req, res) => {
    try {
        const ok = await load(req, res, "edit");
        if (!ok) return;
        const service = await loadService(req, res, ok.yatra);
        if (!service) return;
        await YatraService.deleteOne({ _id: service._id });
        return res.status(200).json({ success: true, message: "Service deleted" });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// POST /services/:yatraId/:serviceId/people { users: [userId], names: [text] }
// Enrolled people are added by account; anyone else by name. People already on the sheet are skipped.
exports.addPeople = async (req, res) => {
    try {
        const ok = await load(req, res, "edit");
        if (!ok) return;
        const service = await loadService(req, res, ok.yatra);
        if (!service) return;
        const body = req.body || {};
        const users = Array.isArray(body.users) ? body.users : [];
        const names = Array.isArray(body.names) ? body.names : [];
        if (!users.length && !names.length) return res.status(400).json({ success: false, message: "Choose who to add" });
        if (users.length + names.length > MAX_PEOPLE) return res.status(400).json({ success: false, message: `Up to ${MAX_PEOPLE} people at a time` });
        if (users.some(u => typeof u !== "string" || !mongoose.Types.ObjectId.isValid(u))) return res.status(400).json({ success: false, message: "One of the people isn't enrolled in this yatra" });
        if (names.some(n => typeof n !== "string")) return res.status(400).json({ success: false, message: "Names must be text" });

        const regs = await YatraRegistration.find({ yatra: ok.yatra._id, status: "Approved", user: { $in: users } })
            .populate("user", "firstName lastName");
        if (regs.length !== new Set(users).size) return res.status(400).json({ success: false, message: "One of the people isn't enrolled in this yatra (any more). Reload the page." });

        const haveUsers = new Set(service.people.filter(p => p.user).map(p => String(p.user)));
        const haveNames = new Set(service.people.filter(p => !p.user).map(p => p.name.toLowerCase()));
        const toAdd = [];
        for (const r of regs) {
            if (!r.user || haveUsers.has(String(r.user._id))) continue;
            haveUsers.add(String(r.user._id));
            toAdd.push({ user: r.user._id, name: fullName(r.user) || "—" });
        }
        for (const raw of names) {
            const name = oneLine(raw);
            if (!name) continue;
            if (name.length > MAX_PERSON) return res.status(400).json({ success: false, message: `Names can be up to ${MAX_PERSON} characters` });
            if (haveNames.has(name.toLowerCase())) continue;
            haveNames.add(name.toLowerCase());
            toAdd.push({ user: null, name });
        }
        if (service.people.length + toAdd.length > MAX_PEOPLE) return res.status(400).json({ success: false, message: `A service can have up to ${MAX_PEOPLE} people` });
        if (toAdd.length) {
            await YatraService.updateOne({ _id: service._id }, { $push: { people: { $each: toAdd } }, $set: { updatedBy: req.user.id } });
        }
        const skipped = users.length + names.filter(n => oneLine(n)).length - toAdd.length;
        const message = `Added ${toAdd.length}${skipped ? `; ${skipped} already on this service` : ""}`;
        return reply(res, service._id, 200, message);
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /services/:yatraId/:serviceId/people { notes: [{ id, note }] } — notes for one or more people
exports.setNotes = async (req, res) => {
    try {
        const ok = await load(req, res, "edit");
        if (!ok) return;
        const service = await loadService(req, res, ok.yatra);
        if (!service) return;
        const notes = Array.isArray((req.body || {}).notes) ? req.body.notes : null;
        if (!notes || !notes.length) return res.status(400).json({ success: false, message: "Nothing to save" });
        if (notes.length > MAX_PEOPLE) return res.status(400).json({ success: false, message: `Up to ${MAX_PEOPLE} at a time` });
        const ops = [];
        for (const n of notes) {
            if (!n || !mongoose.Types.ObjectId.isValid(n.id) || (n.note !== undefined && typeof n.note !== "string")) {
                return res.status(400).json({ success: false, message: "One of the rows isn't on this service any more. Reload the page." });
            }
            const note = oneLine(n.note || "");
            if (note.length > MAX_NOTE) return res.status(400).json({ success: false, message: `Notes can be up to ${MAX_NOTE} characters` });
            ops.push({ updateOne: { filter: { _id: service._id, "people._id": n.id }, update: { $set: { "people.$.note": note, updatedBy: req.user.id } } } });
        }
        await YatraService.bulkWrite(ops, { ordered: false });
        return reply(res, service._id, 200, "Saved");
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// POST /services/:yatraId/:serviceId/people/remove { ids: [personRowId] }
exports.removePeople = async (req, res) => {
    try {
        const ok = await load(req, res, "edit");
        if (!ok) return;
        const service = await loadService(req, res, ok.yatra);
        if (!service) return;
        const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.filter(id => typeof id === "string" && mongoose.Types.ObjectId.isValid(id)) : [];
        if (!ids.length) return res.status(400).json({ success: false, message: "Choose who to remove" });
        await YatraService.updateOne({ _id: service._id }, { $pull: { people: { _id: { $in: ids } } }, $set: { updatedBy: req.user.id } });
        return reply(res, service._id, 200, `Removed ${ids.length}`);
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
