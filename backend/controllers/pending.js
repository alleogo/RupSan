const mongoose = require("mongoose");
const User = require("../models/User");
const Yatra = require("../models/Yatra");
const YatraRegistration = require("../models/YatraRegistration");

// GET /pending/counts
// A small summary the app checks every 30 seconds (and when the browser tab is shown again), so new
// requests appear without reloading the page:
//   verifications  participants of my centre waiting to be verified   (centre admins)
//   managers       managers of my centre waiting for approval          (centre admins)
//   enrolments     enrolment requests waiting, per yatra I can manage (so open pages refresh). The total
//                  (the Yatra Management badge) only counts active yatras I'm a manager or co-manager of, the
//                  ones listed under my yatras there: not finished yatras, and not other managers' yatras that
//                  I can also handle as a centre admin.
//   registrations  per yatra I can manage, a stamp of all its registrations (added, edited, approved,
//                  removed), so an open Registrations Log shows another manager's changes
//   me             my own role and statuses, and my enrolments, so my page updates when someone acts on them
// Each count comes with a "stamp" (count and latest change), so lists also refresh when one request is
// handled and another arrives between two checks.

const stampOf = (count, last) => `${count}:${last ? new Date(last).getTime() : 0}`;

const summary = async (Model, filter) => {
    const [row] = await Model.aggregate([{ $match: filter }, { $group: { _id: null, n: { $sum: 1 }, last: { $max: "$updatedAt" } } }]);
    return { count: row ? row.n : 0, stamp: stampOf(row ? row.n : 0, row && row.last) };
};

// The yatras this person manages: as main manager or co-manager, or as an admin of the yatra's centre
// (admins also manage yatras from before centres existed). Same rule as canManageYatra.
const managedYatraFilter = (user) => {
    const me = new mongoose.Types.ObjectId(user.id);
    const or = [{ createdBy: me }, { managers: me }];
    if (user.role === "Admin" && user.centreId) or.push({ centre: new mongoose.Types.ObjectId(user.centreId) }, { centre: null });
    return { $or: or };
};

exports.counts = async (req, res) => {
    try {
        const user = req.user;
        const isAdmin = user.role === "Admin" && Boolean(user.centreId);
        const centre = isAdmin ? new mongoose.Types.ObjectId(user.centreId) : null;
        const staff = user.role === "Admin" || user.role === "Manager";

        const [me, verifications, managers, yatraIds, mine] = await Promise.all([
            User.findById(user.id).select("role status verificationStatus updatedAt").lean(),
            isAdmin ? summary(User, { role: "Participant", verificationStatus: "Pending", centreId: centre }) : null,
            isAdmin ? summary(User, { role: "Manager", status: "Pending", centreId: centre }) : null,
            staff ? Yatra.find(managedYatraFilter(user)).select("createdBy managers status").lean() : [],
            YatraRegistration.find({ user: user.id }).select("yatra status updatedAt").lean()
        ]);
        if (!me) return res.status(401).json({ success: false, message: "Please log in again" });

        let enrolments = { count: 0, byYatra: {} };
        let registrations = {};
        if (yatraIds.length) {
            const [rows, all] = await Promise.all([
                YatraRegistration.aggregate([
                    { $match: { yatra: { $in: yatraIds.map(y => y._id) }, status: "Pending" } },
                    { $group: { _id: "$yatra", n: { $sum: 1 }, last: { $max: "$updatedAt" } } }
                ]),
                YatraRegistration.aggregate([
                    { $match: { yatra: { $in: yatraIds.map(y => y._id) } } },
                    { $group: { _id: "$yatra", n: { $sum: 1 }, last: { $max: "$updatedAt" } } }
                ])
            ]);
            registrations = Object.fromEntries(all.map(r => [String(r._id), stampOf(r.n, r.last)]));
            const mine = new Set(yatraIds
                .filter(y => ["Upcoming", "Ongoing"].includes(y.status) &&
                    (String(y.createdBy) === String(user.id) || (y.managers || []).some(m => String(m) === String(user.id))))
                .map(y => String(y._id)));
            const byYatra = Object.fromEntries(rows.map(r => [String(r._id), { count: r.n, stamp: stampOf(r.n, r.last), mine: mine.has(String(r._id)) }]));
            enrolments = {
                count: Object.values(byYatra).reduce((t, v) => t + (v.mine ? v.count : 0), 0),
                byYatra
            };
        }

        return res.status(200).json({
            success: true,
            verifications, managers, enrolments, registrations,
            me: {
                role: me.role, status: me.status, verificationStatus: me.verificationStatus,
                // Status and when it last changed (approval, or a manager revising the amounts), so my open pages
                // fetch it again whenever a manager changes anything on my enrolment
                enrolments: Object.fromEntries(mine.filter(r => r.yatra).map(r => [String(r.yatra), `${r.status}:${r.updatedAt ? new Date(r.updatedAt).getTime() : 0}`]))
            }
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not check for new requests" });
    }
};
