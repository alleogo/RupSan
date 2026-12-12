const DeviceToken = require("../models/DeviceToken");
const { pushToUsers, isConfigured } = require("../utils/push");

// The RupSan app on a phone signs up for push notifications for the person signed in on it.
const MAX_DEVICES = 10;   // per person; the oldest are dropped
const readToken = (v) => (typeof v === "string" && v.trim().length >= 20 && v.trim().length <= 4096 ? v.trim() : null);

// POST /devices { token, platform }
exports.register = async (req, res) => {
    try {
        const token = readToken(req.body && req.body.token);
        const platform = req.body && req.body.platform;
        if (!token) return res.status(400).json({ success: false, message: "A device token is needed" });
        if (!["android", "ios"].includes(platform)) return res.status(400).json({ success: false, message: "Platform must be android or ios" });
        // The same phone signing in as someone else now notifies them instead
        await DeviceToken.findOneAndUpdate(
            { token },
            { $set: { user: req.user.id, platform, lastSeen: new Date() } },
            { upsert: true, setDefaultsOnInsert: true }
        );
        const mine = await DeviceToken.find({ user: req.user.id }).sort({ lastSeen: -1 }).select("_id").lean();
        if (mine.length > MAX_DEVICES) await DeviceToken.deleteMany({ _id: { $in: mine.slice(MAX_DEVICES).map(d => d._id) } });
        return res.status(200).json({ success: true, enabled: isConfigured() });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not turn on notifications" });
    }
};

// DELETE /devices { token } — signing out on the phone
exports.unregister = async (req, res) => {
    try {
        const token = readToken(req.body && req.body.token);
        if (token) await DeviceToken.deleteOne({ token, user: req.user.id });
        return res.status(200).json({ success: true });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not turn off notifications" });
    }
};

// POST /devices/test — send myself a test notification
exports.test = async (req, res) => {
    try {
        if (!isConfigured()) return res.status(503).json({ success: false, message: "Notifications aren't set up on the server yet" });
        const count = await DeviceToken.countDocuments({ user: req.user.id });
        if (!count) return res.status(400).json({ success: false, message: "This phone isn't signed up for notifications yet. Allow notifications for RupSan and try again." });
        const sent = await pushToUsers(req.user.id, { title: "RupSan notifications are on", body: "You'll be told here when something needs you or changes for you.", url: "/profile" });
        if (!sent) return res.status(502).json({ success: false, message: "The notification couldn't be sent. Try again in a minute." });
        return res.status(200).json({ success: true, message: `Test notification sent to ${sent} phone${sent === 1 ? "" : "s"}` });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not send the test notification" });
    }
};
