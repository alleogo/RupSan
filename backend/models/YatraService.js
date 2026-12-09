const mongoose = require('mongoose');

// YatraService Model - One service of a yatra (e.g. "Kitchen seva", "Luggage") and the people allotted to it.
// Each service is its own sheet on the yatra's Services tab.

const personSchema = new mongoose.Schema({
    // Someone enrolled in the yatra, or null for a name typed in by hand
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // The name as added (shown when there's no account, or the account is gone)
    name: { type: String, required: true, trim: true, maxlength: 120 },
    note: { type: String, default: "", trim: true, maxlength: 300 },
    addedAt: { type: Date, default: Date.now }
});

const yatraServiceSchema = new mongoose.Schema({
    yatra: { type: mongoose.Schema.Types.ObjectId, ref: "Yatra", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: "", trim: true, maxlength: 2000 },
    people: [personSchema],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
}, { timestamps: true });

module.exports = mongoose.model("YatraService", yatraServiceSchema);
