const mongoose = require("mongoose");
const Yatra = require("../models/Yatra");

// Who can see and manage a yatra.
// See: its creator, members of the yatra's centre, centres it's shared with (or all centres), and the Super Admin.
// Yatras from before centres existed (no centre) stay visible to everyone.
// Manage: its main manager, its co-managers, and the admins (and co-admins) of its centre.

const idOf = (value) => (value && value._id ? String(value._id) : value ? String(value) : null);

// The yatra's own managers: the main manager or a co-manager
const isMainManager = (user, yatra) => idOf(yatra.createdBy) === String(user.id);
const isYatraManager = (user, yatra) =>
    isMainManager(user, yatra) || (yatra.managers || []).some(m => idOf(m) === String(user.id));

// An admin of the yatra's centre (any centre admin for yatras from before centres)
const isCentreAdminOf = (user, yatra) =>
    user.role === "Admin" && Boolean(user.centreId) && (!yatra.centre || idOf(yatra.centre) === user.centreId);

const canSeeYatra = (user, yatra) => {
    if (user.role === "SuperAdmin") return true;
    // Its managers keep seeing it, even after moving to another centre
    if (isYatraManager(user, yatra)) return true;
    if (!yatra.centre) return true;
    if (yatra.visibility && yatra.visibility.allCentres) return true;
    if (!user.centreId) return false;
    if (idOf(yatra.centre) === user.centreId) return true;
    return ((yatra.visibility && yatra.visibility.centres) || []).some(c => idOf(c) === user.centreId);
};

const canManageYatra = (user, yatra) => isYatraManager(user, yatra) || isCentreAdminOf(user, yatra);

// Query filter for the yatras a user can see
const visibleYatraFilter = (user) => {
    if (user.role === "SuperAdmin") return {};
    const me = new mongoose.Types.ObjectId(user.id);
    const or = [{ centre: null }, { "visibility.allCentres": true }, { createdBy: me }, { managers: me }];
    if (user.centreId) {
        const centre = new mongoose.Types.ObjectId(user.centreId);
        or.push({ centre }, { "visibility.centres": centre });
    }
    return { $or: or };
};

// Load a yatra the user may manage, or send the error response and return null
const loadManageableYatra = async (req, res, yatraId) => {
    if (!mongoose.Types.ObjectId.isValid(yatraId)) { res.status(404).json({ success: false, message: "Yatra not found" }); return null; }
    const yatra = await Yatra.findById(yatraId);
    if (!yatra || !canSeeYatra(req.user, yatra)) { res.status(404).json({ success: false, message: "Yatra not found" }); return null; }
    if (!canManageYatra(req.user, yatra)) { res.status(403).json({ success: false, message: "Only this yatra's manager or its centre's admins can do that" }); return null; }
    return yatra;
};

// Load a yatra the user may see, or send 404 and return null
const loadVisibleYatra = async (req, res, yatraId) => {
    if (!mongoose.Types.ObjectId.isValid(yatraId)) { res.status(404).json({ success: false, message: "Yatra not found" }); return null; }
    const yatra = await Yatra.findById(yatraId);
    if (!yatra || !canSeeYatra(req.user, yatra)) { res.status(404).json({ success: false, message: "Yatra not found" }); return null; }
    return yatra;
};

module.exports = { idOf, isMainManager, isYatraManager, isCentreAdminOf, canSeeYatra, canManageYatra, visibleYatraFilter, loadManageableYatra, loadVisibleYatra };
