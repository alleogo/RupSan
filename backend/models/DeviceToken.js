const mongoose = require("mongoose");

// A phone with the RupSan app that receives push notifications for the person signed in on it.
// The token comes from Firebase Cloud Messaging; it changes now and then, and is removed when the person
// signs out or the app is uninstalled (Firebase then reports it as no longer registered).
const deviceTokenSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    token: { type: String, required: true, unique: true, maxlength: 4096 },
    platform: { type: String, enum: ["android", "ios"], required: true },
    lastSeen: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model("DeviceToken", deviceTokenSchema);
