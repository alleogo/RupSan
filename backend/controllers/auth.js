const User = require("../models/User");
const bcrypt = require("bcrypt");
const mailSender = require("../utils/mailSender");
const { escapeHtml, getSiteUrl, notifyCentreAdmins } = require("../utils/notify");
const mongoose = require("mongoose");
const Centre = require("../models/Centre");

const { PUBLIC_USER_FIELDS: SELF_FIELDS } = require("../utils/userFields");
const { syncTemporaryRole, signToken } = require("../utils/tempManager");
const { getAccountPermissions } = require("../utils/accountAccess");
const { EMAIL_PATTERN, normEmail, issueCode, checkCode } = require("../utils/emailCode");

// The user as sent to the browser, with their access level to their centre's account
const withAccountLevel = async (user) => {
    const permissions = await getAccountPermissions(user, user.role === "SuperAdmin" ? "any" : user.centreId && (user.centreId._id || user.centreId));
    return { ...user.toObject(), accountLevel: permissions.level };
};
const { invalidateRoleCache } = require("../middlewares/auth");
require("dotenv").config();

// Auth Controller - Handles user authentication and registration

// Send OTP
exports.sendOTP = async (req, res) => {
    try {
        const email = normEmail(req.body && req.body.email);
        if (!email) {
            return res.status(400).json({ success: false, message: "Email is required" });
        }
        if (!EMAIL_PATTERN.test(email)) return res.status(400).json({ success: false, message: "Enter a valid email" });

        const checkUserPresent = await User.findOne({ email });
        if (checkUserPresent) {
            return res.status(401).json({ success: false, message: "User is already registered" });
        }

        // One code a minute per email, so the form can't be used to flood someone's inbox
        const otp = await issueCode(email, "signup");
        if (!otp) return res.status(429).json({ success: false, message: "A code was sent less than a minute ago. Check your inbox, or try again shortly." });

        await mailSender(
            email,
            "Verification Email from Accounts Management",
            `<p>Your OTP is: <b>${otp}</b></p><p>This OTP is valid for 5 minutes.</p>`
        );

        return res.status(200).json({
            success: true,
            message: "OTP sent successfully",
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// --- Forgot password ---
const MIN_PASSWORD = 8;
const MAX_FAILED_LOGINS = 10;
const LOCK_MINUTES = 15;

// POST /auth/forgot-password { email } — emails a 6-digit reset code.
// The answer is the same whether or not the email has an account, so it can't be used to find accounts.
exports.forgotPassword = async (req, res) => {
    try {
        const email = normEmail(req.body && req.body.email);
        if (!email) return res.status(400).json({ success: false, message: "Enter your email address" });
        const sent = { success: true, message: "If an account uses this email, we've sent it a reset code. It works for 5 minutes." };

        const user = await User.findOne({ email }).select("firstName email");
        if (!user) return res.status(200).json(sent);
        // At most one code a minute
        const otp = await issueCode(email, "reset");
        if (!otp) return res.status(200).json(sent);
        await mailSender(
            email,
            "Your password reset code",
            `<p>Dear ${escapeHtml(user.firstName)},</p>
             <p>Your code to reset your password is: <b style="font-size:1.3em;letter-spacing:2px">${otp}</b></p>
             <p>It works for 5 minutes. If you didn't ask to reset your password, you can ignore this email; your password stays the same.</p>`
        );
        return res.status(200).json(sent);
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// POST /auth/reset-password { email, otp, password }
exports.resetPassword = async (req, res) => {
    try {
        const email = normEmail(req.body && req.body.email);
        const otp = String((req.body && req.body.otp) || "").trim();
        const password = typeof (req.body && req.body.password) === "string" ? req.body.password : "";
        if (!email || !otp || !password) return res.status(400).json({ success: false, message: "Enter the code and a new password" });
        if (password.length < MIN_PASSWORD) return res.status(400).json({ success: false, message: `Use at least ${MIN_PASSWORD} characters for the new password` });
        if (password.length > 128) return res.status(400).json({ success: false, message: "The password is too long" });

        // Every try counts, atomically, so many guesses at once can't get past the limit
        const codeProblem = await checkCode(email, "reset", otp);
        if (codeProblem) return res.status(400).json({ success: false, message: codeProblem });

        const user = await User.findOne({ email }).select("firstName email");
        if (!user) return res.status(400).json({ success: false, message: "This code has expired. Ask for a new one." });

        await User.updateOne({ _id: user._id }, { $set: { password: await bcrypt.hash(password, 10), passwordChangedAt: new Date(), failedLogins: 0, lockedUntil: null } });
        invalidateRoleCache(user._id);
        mailSender(
            user.email,
            "Your password was changed",
            `<p>Dear ${escapeHtml(user.firstName)},</p>
             <p>The password for your account was just changed. You've been signed out on your other devices.</p>
             <p>If this wasn't you, contact your centre's admin straight away.</p>`
        ).catch(() => {});
        return res.status(200).json({ success: true, message: "Password changed. You can log in with your new password." });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Register User
exports.register = async (req, res) => {
    try {
        const body = req.body || {};
        const { password, role, centreId } = body;
        const email = normEmail(body.email);
        const firstName = typeof body.firstName === "string" ? body.firstName.trim().slice(0, 50) : "";
        const lastName = typeof body.lastName === "string" ? body.lastName.trim().slice(0, 50) : "";
        const otp = typeof body.otp === "string" || typeof body.otp === "number" ? String(body.otp).trim() : "";

        if (!firstName || !lastName || !email || !password || !role || !otp) {
            return res.status(400).json({ success: false, message: "All fields including OTP are required" });
        }
        // Admins are appointed by the Super Admin, not self-registered
        if (!["Participant", "Manager"].includes(role)) {
            return res.status(400).json({ success: false, message: "You can sign up as a participant or a manager" });
        }
        if (!centreId || !mongoose.Types.ObjectId.isValid(centreId) || !(await Centre.exists({ _id: centreId }))) {
            return res.status(400).json({ success: false, message: "Choose your centre" });
        }

        if (typeof password !== "string" || password.length < MIN_PASSWORD) {
            return res.status(400).json({ success: false, message: `Use at least ${MIN_PASSWORD} characters for your password` });
        }
        if (password.length > 128) return res.status(400).json({ success: false, message: "The password is too long" });

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ success: false, message: "User already exists" });
        }

        // Verify the code (limited tries)
        const codeProblem = await checkCode(email, "signup", otp);
        if (codeProblem) return res.status(400).json({ success: false, message: codeProblem });

        const hashedPassword = await bcrypt.hash(password, 10);

        const user = await User.create({
            firstName,
            lastName,
            email,
            password: hashedPassword,
            role,
            centreId
        });

        // Notify the centre's admins that a new manager account is waiting for approval
        if (user.role === "Manager") {
            const siteUrl = getSiteUrl(req);
            const adminCount = await notifyCentreAdmins(
                user.centreId,
                `Manager Approval Request: ${user.firstName} ${user.lastName}`,
                (admin) => `<p>Dear ${escapeHtml(admin.firstName)},</p>
                 <p><b>${escapeHtml(user.firstName)} ${escapeHtml(user.lastName)}</b> (${escapeHtml(user.email)}) has signed up as a Manager and is waiting for your approval.</p>
                 <p>Please <a href="${siteUrl}/">log in to the dashboard</a> to approve or reject this request.</p>
                 <p>Thank you!</p>`,
                { title: "Manager waiting for approval", body: `${user.firstName} ${user.lastName} signed up as a manager.`, url: "/" }
            );
            console.log(`[register] Sent manager approval request for ${user.email} to ${adminCount} admin(s)`);
        }

        // Don't send password in response
        user.password = undefined;

        return res.status(201).json({
            success: true,
            message: "User registered successfully",
            user
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Login User
exports.login = async (req, res) => {
    try {
        const email = normEmail(req.body && req.body.email);
        const password = typeof (req.body && req.body.password) === "string" ? req.body.password : "";
        if (!email || !password) {
            return res.status(400).json({ success: false, message: "All fields are required" });
        }

        const user = await User.findOne({ email });
        if (!user) {
            return res.status(401).json({ success: false, message: "User is not registered, please sign up first" });
        }
        // Too many wrong passwords in a row lock the account for a while (stored in the database,
        // so it holds across all server instances)
        if (user.lockedUntil && user.lockedUntil > new Date()) {
            const minutes = Math.ceil((user.lockedUntil - Date.now()) / 60000);
            return res.status(429).json({ success: false, message: `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or use "Forgot password?".` });
        }

        if (await bcrypt.compare(password, user.password)) {
            if (user.failedLogins || user.lockedUntil) await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: null } });
            await syncTemporaryRole(user);
            const token = signToken(user);

            const publicUser = await User.findById(user._id).select(SELF_FIELDS).populate("centreId", "name");
            return res.status(200).json({
                success: true,
                message: "Logged in successfully",
                token,
                user: await withAccountLevel(publicUser)
            });
        }
        const after = await User.findOneAndUpdate({ _id: user._id }, { $inc: { failedLogins: 1 } }, { new: true, projection: { failedLogins: 1 } });
        if (after && after.failedLogins >= MAX_FAILED_LOGINS) {
            await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } });
            return res.status(429).json({ success: false, message: `Too many wrong passwords. Your account is locked for ${LOCK_MINUTES} minutes, or use "Forgot password?".` });
        }
        return res.status(401).json({ success: false, message: "Incorrect password" });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Approve Manager
exports.approveManager = async (req, res) => {
    try {
        const { managerId, action } = req.body; // action: 'Approve' or 'Reject'

        if (!managerId || !["Approve", "Reject"].includes(action)) {
            return res.status(400).json({ success: false, message: "Manager ID and an action (Approve or Reject) are required" });
        }
        if (!mongoose.Types.ObjectId.isValid(managerId)) return res.status(404).json({ success: false, message: "Manager not found in your centre" });

        const manager = await User.findById(managerId);
        if (!manager || manager.role !== "Manager" || String(manager.centreId) !== req.user.centreId) {
            return res.status(404).json({ success: false, message: "Manager not found in your centre" });
        }

        manager.status = action === "Approve" ? "Approved" : "Rejected";
        manager.managerApprovedBy = req.user.id;
        await manager.save();
        invalidateRoleCache(manager._id);

        return res.status(200).json({
            success: true,
            message: `Manager account ${action.toLowerCase()}d successfully`,
            // Never send the password hash
            manager: await User.findById(manager._id).select(SELF_FIELDS)
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Get Pending Managers of the admin's centre
exports.getPendingManagers = async (req, res) => {
    try {
        const managers = await User.find({ role: "Manager", status: "Pending", centreId: req.user.centreId }).select(SELF_FIELDS).populate("centreId", "name");
        return res.status(200).json({ success: true, managers });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Get Current User (used by the frontend to validate a stored session)
exports.getMe = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select(SELF_FIELDS).populate("centreId", "name");
        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }
        await syncTemporaryRole(user);

        // Hand out a fresh token when the role or approval changed since this one was issued
        // (e.g. temporary manager access started, ended or was revoked, or a manager was approved)
        const claims = req.tokenClaims || req.user;
        const stale = claims.role !== user.role || claims.status !== user.status || Boolean(claims.tempManager) !== Boolean(user.tempManagerFrom);
        return res.status(200).json({ success: true, user: await withAccountLevel(user), ...(stale ? { token: signToken(user) } : {}) });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
