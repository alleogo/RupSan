const mongoose = require('mongoose');

// YatraManagerRequest Model - A yatra's manager asking another manager (in the same centre) to
// take the yatra over ("handover") or to manage it alongside them ("share")

const yatraManagerRequestSchema = new mongoose.Schema({
    yatra: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Yatra",
        required: true
    },
    from: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    to: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    mode: {
        type: String,
        enum: ["handover", "share"],
        required: true
    },
    status: {
        type: String,
        // Cancelled = withdrawn by the sender, or no longer possible (e.g. the yatra changed hands first)
        enum: ["Pending", "Accepted", "Declined", "Cancelled"],
        default: "Pending"
    },
    respondedAt: {
        type: Date,
        default: null
    }
}, { timestamps: true });

yatraManagerRequestSchema.index({ to: 1, status: 1 });
yatraManagerRequestSchema.index({ yatra: 1, status: 1 });

module.exports = mongoose.model("YatraManagerRequest", yatraManagerRequestSchema);
