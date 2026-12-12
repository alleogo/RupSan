const mongoose = require("mongoose");
const User = require("../models/User");
const Centre = require("../models/Centre");
const RoleRequest = require("../models/RoleRequest");
const AccountAccess = require("../models/AccountAccess");
const mailSender = require("../utils/mailSender");
const { isDay, dayStart, dayEnd, syncTemporaryRole, clearTemporaryAccess } = require("../utils/tempManager");
const { invalidateRoleCache } = require("../middlewares/auth");
const { escapeHtml, escapeRegex, getSiteUrl, notifyCentreAdmins } = require("../utils/notify");
const { uploadPrivateImage, signedImageUrl, deletePrivateImage } = require("../utils/privateFiles");

const { PUBLIC_USER_FIELDS } = require("../utils/userFields");
const { normEmail, issueCode, checkCode } = require("../utils/emailCode");
const AADHAR_MAX_BYTES = 4 * 1024 * 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{6,18}[0-9]$/;

const loadPublicUser = (id) => User.findById(id).select(PUBLIC_USER_FIELDS).populate("centreId", "name");

// Update Profile (participants may also change their centre, which means verifying again)
exports.updateProfile = async (req, res) => {
    try {
        const body = req.body || {};
        const { centreId } = body;
        const bad = (message) => res.status(400).json({ success: false, message });

        const current = await User.findById(req.user.id).select("email role status centreId verificationStatus tempManagerFrom tempManagerUntil tempManagerRequest");
        if (!current) return res.status(404).json({ success: false, message: "User not found" });
        const updates = {};
        for (const [field, label] of [["firstName", "first name"], ["lastName", "last name"]]) {
            if (body[field] === undefined) continue;
            const value = typeof body[field] === "string" ? body[field].replace(/\s+/g, " ").trim() : "";
            if (!value) return bad(`Enter your ${label}`);
            if (value.length > 50) return bad(`Your ${label} can be up to 50 characters`);
            updates[field] = value;
        }
        if (body.phoneNumber !== undefined) {
            const phone = typeof body.phoneNumber === "string" ? body.phoneNumber.trim() : "";
            if (phone && !PHONE_PATTERN.test(phone)) return bad("Enter a valid phone number");
            updates.phoneNumber = phone || null;
        }
        // A new email has to be confirmed with a code sent to it (see sendEmailCode)
        if (body.email !== undefined) {
            const email = normEmail(body.email);
            if (!EMAIL_PATTERN.test(email)) return bad("Enter a valid email");
            if (email !== current.email) {
                if (await User.exists({ email, _id: { $ne: current._id } })) return bad("Email is already in use by another account");
                if (!body.emailCode) return res.status(400).json({ success: false, needsEmailCode: true, message: "Confirm your new email with the code we send to it" });
                const problem = await checkCode(email, `email`, body.emailCode);
                if (problem) return bad(problem);
                updates.email = email;
            }
        }

        let managerNeedsApproval = false;
        if (centreId !== undefined && String(centreId || "") !== String(current.centreId || "")) {
            // Participants may change centre; managers from before centres may pick one once
            const managerPickingFirstCentre = current.role === "Manager" && !current.centreId;
            if (current.role !== "Participant" && !managerPickingFirstCentre) {
                return res.status(403).json({ success: false, message: "Only participants can change their centre. Ask your centre admin." });
            }
            if (!mongoose.Types.ObjectId.isValid(centreId) || !(await Centre.exists({ _id: centreId }))) {
                return res.status(400).json({ success: false, message: "Choose a centre from the list" });
            }
            updates.centreId = centreId;
            if (managerPickingFirstCentre) {
                // The centre's admin approves them as a manager there, like a new manager signup
                updates.status = "Pending";
                managerNeedsApproval = true;
            } else if (current.verificationStatus !== "Unverified") {
                // The new centre's admin has to verify them
                updates.verificationStatus = "Unverified";
            }
        }

        await User.updateOne({ _id: req.user.id }, { $set: updates });
        if (updates.centreId) {
            // What the old centre's admins granted doesn't carry over: account access, temporary manager
            // access (approved or scheduled) and pending manager-access requests
            await AccountAccess.deleteMany({ user: req.user.id });
            if (current.tempManagerFrom) {
                const requestId = current.tempManagerRequest;
                await clearTemporaryAccess(current);
                if (requestId) await RoleRequest.updateOne({ _id: requestId, status: "Approved" }, { $set: { status: "Revoked", reviewNote: "Changed centre" } });
            }
            await RoleRequest.updateMany({ user: req.user.id, status: "Pending" }, { $set: { status: "Cancelled", reviewNote: "Changed centre" } });
        }
        invalidateRoleCache(req.user.id);
        const user = await loadPublicUser(req.user.id);
        if (managerNeedsApproval) {
            const siteUrl = getSiteUrl(req);
            await notifyCentreAdmins(
                updates.centreId,
                `Manager Approval Request: ${user.firstName} ${user.lastName}`,
                (admin) => `<p>Dear ${escapeHtml(admin.firstName)},</p>
                 <p><b>${escapeHtml(user.firstName)} ${escapeHtml(user.lastName)}</b> (${escapeHtml(user.email)}) is a manager and has chosen ${escapeHtml(user.centreId.name)} as their centre.</p>
                 <p>Please <a href="${siteUrl}/">log in to the dashboard</a> to approve or reject them as a manager of your centre.</p>
                 <p>Thank you!</p>`,
                { title: "Manager waiting for approval", body: `${user.firstName} ${user.lastName} chose ${user.centreId.name} as their centre.`, url: "/" }
            );
        }
        const message = managerNeedsApproval
            ? "Centre saved. Your centre's admin needs to approve you as a manager there."
            : updates.centreId ? "Profile updated. Request verification so your new centre's admin can verify you." : "Profile updated successfully";
        return res.status(200).json({ success: true, message, user });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// POST /user/email-code { email } — send a code to confirm a new email address
exports.sendEmailCode = async (req, res) => {
    try {
        const email = normEmail(req.body && req.body.email);
        if (!EMAIL_PATTERN.test(email)) return res.status(400).json({ success: false, message: "Enter a valid email" });
        const me = await User.findById(req.user.id).select("firstName email");
        if (!me) return res.status(404).json({ success: false, message: "User not found" });
        if (email === me.email) return res.status(400).json({ success: false, message: "That's already your email" });
        if (await User.exists({ email })) return res.status(400).json({ success: false, message: "Email is already in use by another account" });
        // Only someone who can read that inbox gets the code
        const otp = await issueCode(email, "email");
        if (!otp) return res.status(429).json({ success: false, message: "A code was sent less than a minute ago. Check that inbox, or try again shortly." });
        await mailSender(
            email,
            "Confirm your new email",
            `<p>Dear ${escapeHtml(me.firstName)},</p>
             <p>Your code to change your account's email to this address is: <b style="font-size:1.3em;letter-spacing:2px">${otp}</b></p>
             <p>It works for 5 minutes. If you didn't ask for this, ignore this email.</p>`
        );
        return res.status(200).json({ success: true, message: `We sent a code to ${email}. Enter it to confirm the change.` });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not send the code. Please try again." });
    }
};

// Upload a photo of the Aadhaar card (stored privately)
exports.uploadAadharCard = async (req, res) => {
    try {
        const file = req.files && req.files.aadharCard;
        if (!file) return res.status(400).json({ success: false, message: "Choose a photo of your Aadhaar card" });
        if (!file.mimetype.startsWith("image/")) return res.status(400).json({ success: false, message: "Upload a photo (JPG or PNG) of your Aadhaar card" });
        if (file.size > AADHAR_MAX_BYTES) return res.status(400).json({ success: false, message: "The photo must be smaller than 4MB" });

        const user = await User.findById(req.user.id).select("role verificationStatus aadharCard");
        const uploaded = await uploadPrivateImage(file, `${process.env.FOLDER_NAME}/aadhar`);
        await deletePrivateImage(user.aadharCard && user.aadharCard.publicId);

        const updates = { aadharCard: { ...uploaded, uploadedAt: new Date() } };
        // A new card has to be checked again
        if (user.role === "Participant" && user.verificationStatus !== "Unverified") updates.verificationStatus = "Unverified";
        await User.updateOne({ _id: user._id }, { $set: updates });
        invalidateRoleCache(user._id);

        return res.status(200).json({ success: true, message: "Aadhaar card uploaded", user: await loadPublicUser(user._id) });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Someone's Aadhaar card image: themselves, their centre's admins, or the Super Admin.
// The image is fetched here and sent back directly, so the (non-expiring) signed Cloudinary link
// never reaches the browser and can't be saved or forwarded.
exports.getAadharCard = async (req, res) => {
    try {
        const { userId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(404).json({ success: false, message: "User not found" });
        const target = await User.findById(userId).select("aadharCard centreId");
        if (!target) return res.status(404).json({ success: false, message: "User not found" });

        const isSelf = String(userId) === String(req.user.id);
        const isCentreAdmin = req.user.role === "Admin" && req.user.centreId && String(target.centreId) === req.user.centreId;
        if (!isSelf && !isCentreAdmin && req.user.role !== "SuperAdmin") {
            return res.status(403).json({ success: false, message: "You can't view this Aadhaar card" });
        }
        if (!target.aadharCard || !target.aadharCard.publicId) {
            return res.status(404).json({ success: false, message: "No Aadhaar card uploaded" });
        }

        const upstream = await fetch(signedImageUrl(target.aadharCard));
        if (!upstream.ok) return res.status(502).json({ success: false, message: "Could not load the Aadhaar card. Please try again." });
        res.setHeader("Content-Type", upstream.headers.get("content-type") || "image/jpeg");
        res.setHeader("Cache-Control", "private, no-store");
        return res.status(200).send(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Request Verification (Participant only) - goes to the admins of their centre
exports.requestVerification = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).populate("centreId", "name");

        if (user.role !== "Participant") {
            return res.status(403).json({ success: false, message: "Only participants need verification" });
        }
        if (!user.firstName || !user.phoneNumber || !user.centreId || !(user.aadharCard && user.aadharCard.publicId)) {
            return res.status(400).json({ success: false, message: "Add your name, phone number, centre and a photo of your Aadhaar card before requesting verification." });
        }

        const alreadyPending = user.verificationStatus === "Pending";
        if (!alreadyPending) {
            await User.updateOne({ _id: user._id }, { $set: { verificationStatus: "Pending" } });
            invalidateRoleCache(user._id);

            const siteUrl = getSiteUrl(req);
            const adminCount = await notifyCentreAdmins(
                user.centreId._id,
                `Participant Verification Request: ${user.firstName} ${user.lastName}`,
                (admin) => `<p>Dear ${escapeHtml(admin.firstName)},</p>
                 <p><b>${escapeHtml(user.firstName)} ${escapeHtml(user.lastName)}</b> (${escapeHtml(user.email)}) has requested account verification.</p>
                 <p>Phone: ${escapeHtml(user.phoneNumber)}<br/>Centre: ${escapeHtml(user.centreId.name)}</p>
                 <p>Please <a href="${siteUrl}/">log in to the dashboard</a> to check their Aadhaar card and verify or reject this request.</p>
                 <p>Thank you!</p>`,
                { title: "New verification request", body: `${user.firstName} ${user.lastName} asked to be verified.`, url: "/" }
            );
            console.log(`[requestVerification] Sent verification request for ${user.email} to ${adminCount} recipient(s)`);
        }

        return res.status(200).json({ success: true, message: "Verification requested successfully", user: await loadPublicUser(user._id) });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Pending verifications for the admin's centre
exports.getUnverifiedUsers = async (req, res) => {
    try {
        const users = await User.find({ verificationStatus: "Pending", role: "Participant", centreId: req.user.centreId })
            .select(PUBLIC_USER_FIELDS)
            .populate("centreId", "name");
        return res.status(200).json({ success: true, users });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Verify or reject a participant of the admin's centre
exports.verifyUser = async (req, res) => {
    try {
        const { userId } = req.params;
        const { action } = req.body; // 'Verify' or 'Reject'
        if (!["Verify", "Reject"].includes(action)) return res.status(400).json({ success: false, message: "Action must be 'Verify' or 'Reject'" });

        if (!mongoose.Types.ObjectId.isValid(userId)) return res.status(404).json({ success: false, message: "This person is not a member of your centre" });
        const user = await User.findById(userId).select("role centreId");
        if (!user || String(user.centreId) !== req.user.centreId) return res.status(404).json({ success: false, message: "This person is not a member of your centre" });
        if (user.role !== "Participant") return res.status(400).json({ success: false, message: "Only participants are verified" });

        await User.updateOne({ _id: user._id }, { $set: { verificationStatus: action === "Verify" ? "Verified" : "Unverified" } });
        invalidateRoleCache(user._id);

        return res.status(200).json({ success: true, message: `User ${action === "Verify" ? "verified" : "rejected"} successfully`, user: await loadPublicUser(user._id) });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Promote a participant of the admin's centre to manager (permanently or until a date), or demote a manager
exports.changeUserRole = async (req, res) => {
    try {
        const { userId } = req.params;
        const { role, until, note = "" } = req.body;

        if (!["Manager", "Participant"].includes(role)) {
            return res.status(400).json({ success: false, message: "Role must be 'Manager' or 'Participant'" });
        }
        if (String(userId) === String(req.user.id)) {
            return res.status(400).json({ success: false, message: "You can't change your own role" });
        }

        const user = await User.findById(userId).select(PUBLIC_USER_FIELDS);
        if (!user || String(user.centreId) !== req.user.centreId) {
            return res.status(404).json({ success: false, message: "This person is not a member of your centre" });
        }
        if (!["Manager", "Participant"].includes(user.role)) {
            return res.status(400).json({ success: false, message: "Admins can't be promoted or demoted here" });
        }
        await syncTemporaryRole(user);

        const adminNote = String(note).trim().slice(0, 1000);
        const previousRequest = user.tempManagerRequest;
        let untilDate = null;

        if (role === "Manager") {
            if (user.role === "Manager" && !user.tempManagerFrom) {
                return res.status(400).json({ success: false, message: "This user is already a manager" });
            }
            if (until) {
                const today = new Date().toISOString().slice(0, 10);
                if (!isDay(until) || until < today) {
                    return res.status(400).json({ success: false, message: "Choose an end date from today onwards" });
                }
                untilDate = dayEnd(until);
            }

            // Any earlier temporary access or open request is replaced by this decision
            if (user.tempManagerFrom) await clearTemporaryAccess(user);
            if (previousRequest) await RoleRequest.updateOne({ _id: previousRequest, status: "Approved" }, { $set: { status: "Revoked", reviewNote: "Replaced by an admin role change" } });
            await RoleRequest.updateMany({ user: user._id, status: "Pending" }, { $set: { status: "Cancelled", reviewNote: "Superseded by an admin role change", reviewedBy: req.user.id, reviewedAt: new Date() } });

            if (untilDate) {
                // Temporary promotion: same mechanism as an approved access request
                const request = await RoleRequest.create({
                    user: user._id,
                    startDate: dayStart(new Date().toISOString().slice(0, 10)),
                    endDate: untilDate,
                    reason: "Promoted by an admin",
                    status: "Approved",
                    reviewedBy: req.user.id,
                    reviewedAt: new Date(),
                    reviewNote: adminNote
                });
                const update = { tempManagerFrom: request.startDate, tempManagerUntil: request.endDate, tempManagerRequest: request._id };
                await User.updateOne({ _id: user._id }, { $set: update });
                Object.assign(user, update);
                await syncTemporaryRole(user);
            } else {
                const update = { role: "Manager", status: "Approved", managerApprovedBy: req.user.id };
                await User.updateOne({ _id: user._id }, { $set: update });
                Object.assign(user, update);
            }
        } else {
            if (user.role !== "Manager" && !user.tempManagerFrom) {
                return res.status(400).json({ success: false, message: "This user is already a participant" });
            }
            if (user.tempManagerFrom) {
                await clearTemporaryAccess(user);
                if (previousRequest) await RoleRequest.updateOne({ _id: previousRequest, status: "Approved" }, { $set: { status: "Revoked", reviewNote: adminNote || "Demoted by an admin" } });
            }
            const update = { role: "Participant", status: "Approved" };
            await User.updateOne({ _id: user._id }, { $set: update });
            Object.assign(user, update);
        }

        invalidateRoleCache(user._id);

        const promoted = role === "Manager";
        const untilText = untilDate ? untilDate.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : null;
        await mailSender(
            user.email,
            promoted ? "You are now a Manager" : "Your account is now a Participant account",
            `<p>Dear ${escapeHtml(user.firstName)},</p>
             <p>${promoted
                ? `An admin has given you manager access${untilText ? ` until ${untilText}` : ""}. Sign in to start using it.`
                : "An admin has changed your account to a participant account. You no longer have manager access."}</p>
             ${adminNote ? `<p><b>Note from the admin:</b> ${escapeHtml(adminNote)}</p>` : ""}
             <p>Thank you!</p>`
        );

        return res.status(200).json({
            success: true,
            message: promoted ? `${user.firstName} is now a manager${untilText ? ` until ${untilText}` : ""}` : `${user.firstName} is now a participant`,
            user
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Super Admin: change any detail of a user - name, email, phone, centre, role, manager approval and
// verification. Role and centre changes keep everything consistent: admins are linked to (or unlinked
// from) their centre, and access tied to the old role or centre (temporary manager access, open
// manager-access requests, shared account access) ends. Passwords are not changed here.
const ROLES_SET_BY_SUPER_ADMIN = ["Participant", "Manager", "Admin"];
const MANAGER_STATUSES = ["Pending", "Approved", "Rejected"];
const VERIFICATION_STATUSES = ["Unverified", "Pending", "Verified"];

exports.adminUpdateUser = async (req, res) => {
    try {
        const { makeAdmin } = require("./centre");
        const bad = (message) => res.status(400).json({ success: false, message });
        if (!mongoose.Types.ObjectId.isValid(req.params.userId)) return res.status(404).json({ success: false, message: "User not found" });
        const user = await User.findById(req.params.userId).select(PUBLIC_USER_FIELDS);
        if (!user) return res.status(404).json({ success: false, message: "User not found" });
        await syncTemporaryRole(user);

        const body = req.body || {};
        const text = (value, max) => String(value ?? "").trim().slice(0, max);
        const set = {};
        const changed = [];

        // Name, email, phone
        for (const [field, label] of [["firstName", "first name"], ["lastName", "last name"]]) {
            if (body[field] === undefined) continue;
            const value = text(body[field], 50);
            if (!value) return bad(`Enter a ${label}`);
            if (value !== user[field]) { set[field] = value; changed.push(label); }
        }
        if (body.email !== undefined) {
            const value = normEmail(body.email);
            if (!EMAIL_PATTERN.test(value)) return bad("Enter a valid email");
            if (value.toLowerCase() !== String(user.email).toLowerCase()) {
                const taken = await User.exists({ _id: { $ne: user._id }, email: new RegExp(`^${escapeRegex(value)}$`, "i") });
                if (taken) return bad("Email is already in use by another account");
            }
            if (value !== user.email) { set.email = value; changed.push("email"); }
        }
        if (body.phoneNumber !== undefined) {
            const value = text(body.phoneNumber, 20) || null;
            if (value !== (user.phoneNumber || null)) { set.phoneNumber = value; changed.push("phone number"); }
        }

        // Role and centre
        const currentCentre = user.centreId ? String(user.centreId) : null;
        const newRole = body.role === undefined ? user.role : body.role;
        const newCentre = body.centreId === undefined ? currentCentre : (body.centreId ? String(body.centreId) : null);
        const roleChanged = newRole !== user.role;
        const centreChanged = newCentre !== currentCentre;

        if (user.role === "SuperAdmin") {
            if (roleChanged || centreChanged) return bad("The Super Admin account's role and centre can't be changed");
        } else {
            if (!ROLES_SET_BY_SUPER_ADMIN.includes(newRole)) return bad("Role must be Participant, Manager or Admin");
            if (newCentre && (!mongoose.Types.ObjectId.isValid(newCentre) || !(await Centre.exists({ _id: newCentre })))) return bad("Choose a centre from the list");
            if (newRole === "Admin" && !newCentre) return bad("An admin needs a centre");
        }
        const centre = newCentre && centreChanged ? await Centre.findById(newCentre).select("name") : null;

        if (user.role !== "SuperAdmin" && (roleChanged || centreChanged)) {
            // Leaving admin duties at the old centre
            if (user.role === "Admin" && currentCentre) {
                await Centre.updateOne({ _id: currentCentre, admin: user._id }, { $set: { admin: null } });
                await Centre.updateOne({ _id: currentCentre }, { $pull: { coAdmins: user._id } });
            }

            if (newRole === "Admin") {
                // Becomes the centre's admin, or a co-admin if it already has one
                await makeAdmin(user, newCentre);
                const target = await Centre.findById(newCentre);
                if (!target.admin) target.admin = user._id;
                else if (String(target.admin) !== String(user._id) && !target.coAdmins.some(id => String(id) === String(user._id))) target.coAdmins.push(user._id);
                await target.save();
                changed.push(String(target.admin) === String(user._id) ? `now the admin of ${target.name}` : `now a co-admin of ${target.name}`);
            } else {
                // Temporary manager access and open manager-access requests don't carry over
                if (user.tempManagerFrom) {
                    const requestId = user.tempManagerRequest;
                    await clearTemporaryAccess(user);
                    if (requestId) await RoleRequest.updateOne({ _id: requestId, status: "Approved" }, { $set: { status: "Revoked", reviewNote: "Changed by the Super Admin" } });
                }
                await RoleRequest.updateMany({ user: user._id, status: "Pending" }, { $set: { status: "Cancelled", reviewNote: "Changed by the Super Admin" } });
                // The role chosen here is permanent
                set.role = newRole;
                if (roleChanged) {
                    changed.push(`role: ${newRole.toLowerCase()}`);
                    set.status = "Approved";
                    if (newRole === "Manager") set.managerApprovedBy = req.user.id;
                }
                if (centreChanged) {
                    set.centreId = newCentre;
                    // Account access shared by the old centre doesn't carry over
                    await AccountAccess.deleteMany({ user: user._id });
                    changed.push(centre ? `centre: ${centre.name}` : "no centre");
                }
            }
        }

        // Manager approval (managers only) and verification
        if (body.status !== undefined && newRole === "Manager") {
            if (!MANAGER_STATUSES.includes(body.status)) return bad("Manager status must be Pending, Approved or Rejected");
            const current = set.status || user.status;
            if (body.status !== current) {
                set.status = body.status;
                if (body.status === "Approved") set.managerApprovedBy = req.user.id;
                changed.push(`manager approval: ${body.status.toLowerCase()}`);
            }
        }
        if (body.verificationStatus !== undefined) {
            if (!VERIFICATION_STATUSES.includes(body.verificationStatus)) return bad("Verification must be Unverified, Pending or Verified");
            if (body.verificationStatus !== user.verificationStatus) {
                set.verificationStatus = body.verificationStatus;
                changed.push(`verification: ${body.verificationStatus.toLowerCase()}`);
            }
        }

        if (!changed.length) return res.status(200).json({ success: true, message: "Nothing to change", user: await loadPublicUser(user._id) });
        if (Object.keys(set).length) await User.updateOne({ _id: user._id }, { $set: set });
        invalidateRoleCache(user._id);

        // Let them know (at the old address too when the email changed)
        const updated = await loadPublicUser(user._id);
        const html = `<p>Dear ${escapeHtml(updated.firstName)},</p>
            <p>The Super Admin has updated your account: ${escapeHtml(changed.join(", "))}.</p>
            <p>If you have questions, please contact your centre's admin.</p>`;
        await mailSender(updated.email, "Your account details were updated", html);
        if (set.email) await mailSender(user.email, "Your account details were updated", html);

        return res.status(200).json({ success: true, message: `Saved: ${changed.join(", ")}`, user: updated });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Get All Users with search, filters and pagination (centre admins: their centre; Super Admin: everyone)
exports.getAllUsers = async (req, res) => {
    try {
        const { search, role, status, verificationStatus, centreId, page = 1, limit = 20 } = req.query;

        // Admins see their own centre; the Super Admin sees everyone, or one centre
        const scope = {};
        if (req.user.role === "Admin") scope.centreId = new mongoose.Types.ObjectId(req.user.centreId);
        else if (centreId === "none") scope.centreId = null;
        else if (centreId && mongoose.Types.ObjectId.isValid(centreId)) scope.centreId = new mongoose.Types.ObjectId(centreId);

        const filter = { ...scope };
        if (role) filter.role = role;
        if (status) filter.status = status;
        if (verificationStatus) filter.verificationStatus = verificationStatus;

        if (search && search.trim()) {
            const escaped = escapeRegex(search.trim());
            const regex = new RegExp(escaped, "i");
            filter.$or = [
                { firstName: regex },
                { lastName: regex },
                { email: regex },
                { phoneNumber: regex },
                // Full name, e.g. "Hari Das"
                { $expr: { $regexMatch: { input: { $concat: ["$firstName", " ", "$lastName"] }, regex: escaped, options: "i" } } }
            ];
        }

        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));

        const [users, total, roleCounts] = await Promise.all([
            User.find(filter)
                .select(PUBLIC_USER_FIELDS)
                .populate("centreId", "name")
                .sort({ createdAt: -1, _id: -1 })
                .skip((pageNum - 1) * limitNum)
                .limit(limitNum),
            User.countDocuments(filter),
            User.aggregate([{ $match: scope }, { $group: { _id: "$role", count: { $sum: 1 } } }])
        ]);

        const counts = { SuperAdmin: 0, Admin: 0, Manager: 0, Participant: 0 };
        roleCounts.forEach(r => { counts[r._id] = r.count; });

        return res.status(200).json({
            success: true,
            users,
            pagination: { total, page: pageNum, limit: limitNum, totalPages: Math.max(1, Math.ceil(total / limitNum)) },
            counts
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
