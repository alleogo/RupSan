const crypto = require("crypto");
const OTP = require("../models/OTP");

// Emails are stored trimmed and in lower case. Reading them as text also means a request can't
// slip a database operator (like {"$ne": null}) into a lookup.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normEmail = (value) => (typeof value === "string" || typeof value === "number" ? String(value).trim().toLowerCase().slice(0, 254) : "");

const CODE_TRIES = 5;
const sixDigits = () => String(crypto.randomInt(0, 1000000)).padStart(6, "0");

// A new 6-digit code for this email and purpose (replacing older ones); null if one was made in the last minute
const issueCode = async (email, purpose) => {
    if (await OTP.exists({ email, purpose, createdAt: { $gt: new Date(Date.now() - 60 * 1000) } })) return null;
    await OTP.deleteMany({ email, purpose });
    const otp = sixDigits();
    await OTP.create({ email, otp, purpose });
    return otp;
};

// Check a code. Every try counts (atomically); after too many wrong ones the code is thrown away.
// Returns null when it matches (and uses it up), or a message saying what's wrong.
const checkCode = async (email, purpose, code) => {
    const entered = String(code ?? "").trim();
    const found = await OTP.findOneAndUpdate({ email, purpose }, { $inc: { attempts: 1 } }, { sort: { createdAt: -1 }, new: true });
    if (!found) return "This code has expired. Ask for a new one.";
    if (found.attempts > CODE_TRIES) {
        await OTP.deleteMany({ email, purpose });
        return "Too many wrong tries. Ask for a new code.";
    }
    if (found.otp !== entered) {
        const left = CODE_TRIES - found.attempts;
        if (left <= 0) await OTP.deleteMany({ email, purpose });
        return left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong tries. Ask for a new code.";
    }
    await OTP.deleteMany({ email, purpose });
    return null;
};

module.exports = { EMAIL_PATTERN, normEmail, issueCode, checkCode, sixDigits };
