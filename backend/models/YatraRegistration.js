const mongoose = require('mongoose');

const yatraRegistrationSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    yatra: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Yatra",
        required: true
    },
    amountToBePaid: {
        type: Number,
        default: 0
    },
    paidOnline: {
        type: Number,
        default: 0
    },
    paidCash: {
        type: Number,
        default: 0
    },
    paymentScreenshot: {
        type: String,
        default: null
    },
    paymentRefId: {
        type: String,
        default: null
    },
    status: {
        type: String,
        enum: ["Pending", "Approved", "Rejected"],
        default: "Pending" // Starts as Pending until Manager approves the screenshot
    },
    // Managers' note about this person (only the yatra's managers and staff see it)
    remark: {
        type: String,
        default: "",
        trim: true,
        maxlength: 500
    },
    // Set when a manager added the person to the log by hand (no enrolment request)
    addedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    // When the post-yatra review request was emailed (so the daily job never sends it twice)
    reviewEmailSentAt: {
        type: Date,
        default: null
    }
}, { timestamps: true });

// One enrolment per person per yatra (two quick clicks can't make two)
yatraRegistrationSchema.index({ user: 1, yatra: 1 }, { unique: true });
// Pending requests per yatra (checked every 30 seconds for the managers' request counts)
yatraRegistrationSchema.index({ yatra: 1, status: 1 });

module.exports = mongoose.model("YatraRegistration", yatraRegistrationSchema);