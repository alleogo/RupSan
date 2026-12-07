const mongoose = require('mongoose');

const otpSchema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
    },
    otp: {
        type: String,
        required: true,
    },
    // "signup" codes create an account; "reset" codes set a new password; "email" codes confirm a new email
    purpose: {
        type: String,
        enum: ["signup", "reset", "email"],
        default: "signup"
    },
    // Tries at a reset code; it is thrown away after too many wrong ones
    attempts: {
        type: Number,
        default: 0
    },
    createdAt: {
        type: Date,
        default: Date.now,
        expires: 60 * 5, // The document will be automatically deleted after 5 minutes
    }
});

module.exports = mongoose.model("OTP", otpSchema);
