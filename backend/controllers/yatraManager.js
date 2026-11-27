const mongoose = require("mongoose");
const Yatra = require("../models/Yatra");
const User = require("../models/User");
const YatraManagerRequest = require("../models/YatraManagerRequest");
const mailSender = require("../utils/mailSender");
const { escapeHtml, getSiteUrl } = require("../utils/notify");
const { idOf, isMainManager, isYatraManager, isCentreAdminOf, canManageYatra, loadManageableYatra } = require("../utils/yatraAccess");

// Yatra managers: a yatra's manager can ask another manager in the same centre to take it over
// ("handover") or to manage it with them ("share"); the other manager accepts or declines.
// Admins of the yatra's centre can assign it to another manager directly.

const MODES = ["handover", "share"];
const PERSON = "firstName lastName email";
const name = (u) => (u ? `${u.firstName} ${u.lastName}`.trim() : "");

// The centre whose managers can take the yatra on: its own centre, or for yatras from before
// centres, the main manager's centre (else the person asking)
const homeCentreOf = async (yatra, user) => {
    if (yatra.centre) return idOf(yatra.centre);
    const main = await User.findById(yatra.createdBy).select("centreId");
    return idOf(main && main.centreId) || user.centreId || null;
};

const currentManagerIds = (yatra) => [idOf(yatra.createdBy), ...(yatra.managers || []).map(idOf)];

// Approved managers of the centre other than the main manager (co-managers can still be handed the yatra)
const findCandidates = async (yatra, centreId) => {
    if (!centreId) return [];
    return User.find({ role: "Manager", status: "Approved", centreId, _id: { $ne: yatra.createdBy } })
        .select(PERSON).sort({ firstName: 1, lastName: 1 });
};

// Check that `targetId` can take this yatra on; returns the user or throws a 400
const checkTarget = async (yatra, targetId, centreId, mode) => {
    const bad = (message) => Object.assign(new Error(message), { status: 400 });
    if (!mongoose.Types.ObjectId.isValid(targetId)) throw bad("Choose a manager.");
    // A co-manager can still be handed the yatra; nobody can be added twice
    const taken = mode === "handover" ? [idOf(yatra.createdBy)] : currentManagerIds(yatra);
    if (taken.includes(String(targetId))) throw bad(mode === "handover" ? "They are already its main manager." : "They already manage this yatra.");
    const target = await User.findById(targetId).select(`${PERSON} role status centreId`);
    if (!target || target.role !== "Manager" || target.status !== "Approved") throw bad("They are not an approved manager.");
    if (!centreId || idOf(target.centreId) !== String(centreId)) throw bad("Only managers of this yatra's centre can manage it.");
    return target;
};

// Apply a handover or share to the yatra (not saved)
const applyChange = (yatra, target, mode, centreId) => {
    // Yatras from before centres join the centre they're now managed in, still visible to every centre
    if (!yatra.centre && centreId) {
        yatra.centre = centreId;
        yatra.visibility = { allCentres: true, centres: [] };
    }
    const targetId = String(target._id);
    if (mode === "handover") {
        // The new main manager takes over; the previous one stops managing it
        yatra.createdBy = target._id;
        yatra.managers = (yatra.managers || []).filter(m => idOf(m) !== targetId);
    } else if (!yatra.managers.some(m => idOf(m) === targetId)) {
        yatra.managers.push(target._id);
    }
};

// Pending requests that no longer make sense after the yatra's managers changed
const cancelStaleRequests = async (yatra) => {
    const managers = currentManagerIds(yatra);
    const pending = await YatraManagerRequest.find({ yatra: yatra._id, status: "Pending" });
    await Promise.all(pending.filter(r =>
        !managers.includes(idOf(r.from)) ||                          // sender no longer manages it
        idOf(r.to) === idOf(yatra.createdBy) ||                      // receiver is now the main manager
        (r.mode === "share" && managers.includes(idOf(r.to))) ||     // receiver already co-manages it
        (r.mode === "handover" && idOf(r.from) !== idOf(yatra.createdBy)) // only the main manager can hand over
    ).map(r => { r.status = "Cancelled"; r.respondedAt = new Date(); return r.save(); }));
};

const send = (to, subject, html) => (to && to.email ? mailSender(to.email, subject, html) : null);
const yatraLink = (req, yatra) => `<a href="${getSiteUrl(req)}/yatra/${yatra._id}">${escapeHtml(yatra.title)}</a>`;

// GET /yatra-managers/:yatraId — managers, pending requests, who can be asked, and what the viewer may do
exports.getManagers = async (req, res) => {
    try {
        const yatra = await loadManageableYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        await yatra.populate([{ path: "createdBy", select: PERSON }, { path: "managers", select: PERSON }]);
        const centreId = await homeCentreOf(yatra, req.user);
        const isAdmin = isCentreAdminOf(req.user, yatra);
        const isManager = isYatraManager(req.user, yatra);
        const [candidates, requests] = await Promise.all([
            findCandidates(yatra, centreId),
            YatraManagerRequest.find({ yatra: yatra._id, status: "Pending" })
                .populate("from", PERSON).populate("to", PERSON).sort({ createdAt: -1 })
        ]);
        return res.status(200).json({
            success: true,
            mainManager: yatra.createdBy,
            coManagers: yatra.managers,
            candidates,
            requests,
            can: {
                assign: isAdmin,                               // centre admins assign directly
                request: isManager && !isAdmin,                // the yatra's managers send requests
                handOver: isAdmin || isMainManager(req.user, yatra),
                removeCoManagers: isAdmin || isMainManager(req.user, yatra)
            }
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// POST /yatra-managers/:yatraId/requests { to, mode } — a yatra's manager asks another manager
exports.createRequest = async (req, res) => {
    try {
        const yatra = await loadManageableYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        const { to, mode } = req.body;
        if (!MODES.includes(mode)) return res.status(400).json({ success: false, message: "Choose hand over or share." });
        if (!isYatraManager(req.user, yatra)) {
            return res.status(403).json({ success: false, message: "Only the yatra's managers can send these requests." });
        }
        if (mode === "handover" && !isMainManager(req.user, yatra)) {
            return res.status(403).json({ success: false, message: "Only the yatra's main manager can hand it over." });
        }
        const centreId = await homeCentreOf(yatra, req.user);
        const target = await checkTarget(yatra, to, centreId, mode);
        if (await YatraManagerRequest.exists({ yatra: yatra._id, to: target._id, status: "Pending" })) {
            return res.status(400).json({ success: false, message: "There's already a request waiting for them." });
        }

        const request = await YatraManagerRequest.create({ yatra: yatra._id, from: req.user.id, to: target._id, mode });
        const sender = await User.findById(req.user.id).select(PERSON);
        await send(target, `Yatra ${mode === "handover" ? "handover" : "co-manager"} request: ${yatra.title}`,
            `<p>Dear ${escapeHtml(target.firstName)},</p>
             <p><b>${escapeHtml(name(sender))}</b> has asked you to ${mode === "handover"
                ? "<b>take over</b> managing"
                : "<b>manage</b>, together with them,"} the yatra ${yatraLink(req, yatra)}.</p>
             <p>Open your <a href="${getSiteUrl(req)}/">dashboard</a> to accept or decline.</p>`);
        await request.populate([{ path: "from", select: PERSON }, { path: "to", select: PERSON }]);
        return res.status(201).json({ success: true, message: `Request sent to ${name(target)}.`, request });
    } catch (error) {
        return res.status(error.status || 500).json({ success: false, message: error.message });
    }
};

// POST /yatra-managers/:yatraId/assign { to, mode } — a centre admin assigns the yatra directly
exports.assign = async (req, res) => {
    try {
        const yatra = await loadManageableYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        const { to, mode } = req.body;
        if (!MODES.includes(mode)) return res.status(400).json({ success: false, message: "Choose hand over or share." });
        if (!isCentreAdminOf(req.user, yatra)) {
            return res.status(403).json({ success: false, message: "Only the admins of the yatra's centre can assign it." });
        }
        const centreId = await homeCentreOf(yatra, req.user);
        const target = await checkTarget(yatra, to, centreId, mode);
        const previous = await User.findById(yatra.createdBy).select(PERSON);

        applyChange(yatra, target, mode, centreId);
        await yatra.save();
        await cancelStaleRequests(yatra);

        const admin = await User.findById(req.user.id).select(PERSON);
        await send(target, `You now manage the yatra: ${yatra.title}`,
            `<p>Dear ${escapeHtml(target.firstName)},</p>
             <p><b>${escapeHtml(name(admin))}</b> (centre admin) has made you ${mode === "handover" ? "the manager" : "a co-manager"} of ${yatraLink(req, yatra)}.</p>`);
        if (mode === "handover" && previous && String(previous._id) !== String(target._id)) {
            await send(previous, `Yatra handed over: ${yatra.title}`,
                `<p>Dear ${escapeHtml(previous.firstName)},</p>
                 <p><b>${escapeHtml(name(admin))}</b> (centre admin) has handed ${yatraLink(req, yatra)} over to <b>${escapeHtml(name(target))}</b>, who now manages it.</p>`);
        }
        return res.status(200).json({ success: true, message: mode === "handover" ? `${name(target)} now manages this yatra.` : `${name(target)} now co-manages this yatra.` });
    } catch (error) {
        return res.status(error.status || 500).json({ success: false, message: error.message });
    }
};

// DELETE /yatra-managers/:yatraId/co-managers/:userId — remove a co-manager (or leave as one)
exports.removeCoManager = async (req, res) => {
    try {
        const yatra = await loadManageableYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        const { userId } = req.params;
        const leaving = String(userId) === String(req.user.id);
        if (!leaving && !isMainManager(req.user, yatra) && !isCentreAdminOf(req.user, yatra)) {
            return res.status(403).json({ success: false, message: "Only the yatra's main manager or its centre's admins can remove co-managers." });
        }
        if (!(yatra.managers || []).some(m => idOf(m) === String(userId))) {
            return res.status(404).json({ success: false, message: "They are not a co-manager of this yatra." });
        }
        yatra.managers = yatra.managers.filter(m => idOf(m) !== String(userId));
        await yatra.save();
        await cancelStaleRequests(yatra);
        return res.status(200).json({ success: true, message: leaving ? "You no longer manage this yatra." : "Co-manager removed." });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// GET /yatra-managers/requests/incoming — requests waiting for my answer
exports.incoming = async (req, res) => {
    try {
        const requests = await YatraManagerRequest.find({ to: req.user.id, status: "Pending" })
            .populate("from", PERSON).populate("yatra", "title destination startDate endDate status").sort({ createdAt: -1 });
        return res.status(200).json({ success: true, requests: requests.filter(r => r.yatra) });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// POST /yatra-managers/requests/:requestId/:action — accept or decline (receiver), cancel (sender)
exports.respond = async (req, res) => {
    try {
        const { requestId, action } = req.params;
        if (!["accept", "decline", "cancel"].includes(action)) return res.status(404).json({ success: false, message: "Not found" });
        if (!mongoose.Types.ObjectId.isValid(requestId)) return res.status(404).json({ success: false, message: "Request not found" });
        const request = await YatraManagerRequest.findById(requestId);
        const mine = request && (action === "cancel" ? idOf(request.from) : idOf(request.to)) === String(req.user.id);
        if (!request || !mine) return res.status(404).json({ success: false, message: "Request not found" });
        if (request.status !== "Pending") return res.status(400).json({ success: false, message: "This request has already been answered." });

        const yatra = await Yatra.findById(request.yatra);
        const close = async (status) => { request.status = status; request.respondedAt = new Date(); await request.save(); };
        if (!yatra) { await close("Cancelled"); return res.status(400).json({ success: false, message: "That yatra no longer exists." }); }

        if (action === "cancel") { await close("Cancelled"); return res.status(200).json({ success: true, message: "Request withdrawn." }); }

        const sender = await User.findById(request.from).select(`${PERSON} centreId`);
        const me = await User.findById(req.user.id).select(PERSON);
        if (action === "decline") {
            await close("Declined");
            await send(sender, `Request declined: ${yatra.title}`,
                `<p>Dear ${escapeHtml(sender && sender.firstName)},</p>
                 <p><b>${escapeHtml(name(me))}</b> declined your request to ${request.mode === "handover" ? "take over" : "co-manage"} ${yatraLink(req, yatra)}.</p>`);
            return res.status(200).json({ success: true, message: "Request declined." });
        }

        // Accept: check it still holds, then apply
        const stillValid = isYatraManager({ id: idOf(request.from) }, yatra) &&
            (request.mode !== "handover" || isMainManager({ id: idOf(request.from) }, yatra));
        if (!stillValid) {
            await close("Cancelled");
            return res.status(400).json({ success: false, message: "This request no longer applies: the sender no longer manages the yatra." });
        }
        const centreId = await homeCentreOf(yatra, { centreId: idOf(sender && sender.centreId) });
        let target;
        try {
            target = await checkTarget(yatra, req.user.id, centreId, request.mode);
        } catch (err) {
            await close("Cancelled");
            return res.status(400).json({ success: false, message: `You can't take this on: ${err.message}` });
        }
        applyChange(yatra, target, request.mode, centreId);
        await yatra.save();
        await close("Accepted");
        await cancelStaleRequests(yatra);
        await send(sender, `Request accepted: ${yatra.title}`,
            `<p>Dear ${escapeHtml(sender && sender.firstName)},</p>
             <p><b>${escapeHtml(name(me))}</b> accepted: they ${request.mode === "handover" ? "now manage" : "now co-manage"} ${yatraLink(req, yatra)}.</p>`);
        return res.status(200).json({
            success: true,
            message: request.mode === "handover" ? "You now manage this yatra." : "You now co-manage this yatra.",
            yatraId: yatra._id,
            canManage: canManageYatra(req.user, yatra)
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
