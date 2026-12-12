const YatraRegistration = require("../models/YatraRegistration");
const Yatra = require("../models/Yatra");
const User = require("../models/User");
const uploadImageToCloudinary = require("../utils/cloudinaryUploader");
const mailSender = require("../utils/mailSender");
const { pushToUsers } = require("../utils/push");

// Never send password hashes or private Aadhaar details with a registration
const USER_FIELDS = "firstName lastName email phoneNumber centreId role verificationStatus aadharCard.uploadedAt";
const { escapeHtml, getSiteUrl } = require("../utils/notify");

// Registration Controller - Manages Yatra registration and participant approval

// Only the manager who created a yatra (or an admin) may handle its enrollment requests
const mongoose = require("mongoose");
const { canSeeYatra, canManageYatra, loadManageableYatra } = require("../utils/yatraAccess");
const { escapeRegex } = require("../utils/notify");

// Amounts are whole or decimal rupees, never negative. Returns { amounts } or { error }.
const readAmounts = (body) => {
    const amounts = {};
    for (const key of ["amountToBePaid", "paidOnline", "paidCash"]) {
        const value = body[key];
        if (value === undefined || value === null || value === "") continue;
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0 || n > 10000000) return { error: "Amounts must be numbers of 0 or more" };
        amounts[key] = Math.round(n * 100) / 100;
    }
    return { amounts };
};

// A remark: text up to 500 characters. undefined = not sent.
const MAX_REMARK = 500;
const readRemark = (value) => {
    if (value === undefined || value === null) return { remark: undefined };
    if (typeof value !== "string") return { error: "The remark must be text" };
    const remark = value.trim();
    if (remark.length > MAX_REMARK) return { error: `The remark can be up to ${MAX_REMARK} characters` };
    return { remark };
};

// Users with an account who can see this yatra: its centre, centres it's shared with, or everyone
const usersWhoCanSee = (yatra) => {
    const filter = { status: { $ne: "Rejected" } };
    if (yatra.centre && !(yatra.visibility && yatra.visibility.allCentres)) {
        filter.centreId = { $in: [yatra.centre, ...((yatra.visibility && yatra.visibility.centres) || [])] };
    }
    return filter;
};

exports.registerForYatra = async (req, res) => {
    try {
        const { yatraId, paymentRefId } = req.body;
        console.log(`[registerForYatra] User ${req.user.id} attempting to register for Yatra: ${yatraId}`);

        if (!yatraId) {
            return res.status(400).json({ success: false, message: "Yatra ID is required" });
        }
        if (!mongoose.Types.ObjectId.isValid(yatraId)) {
            return res.status(404).json({ success: false, message: "Yatra not found" });
        }

        const user = await User.findById(req.user.id);
        if (user.role === "Participant" && user.verificationStatus !== "Verified") {
            return res.status(403).json({ success: false, message: "You must be verified by an Admin to register." });
        }

        const yatra = await Yatra.findById(yatraId);
        if (!yatra || !canSeeYatra(req.user, yatra)) {
            return res.status(404).json({ success: false, message: "Yatra not found" });
        }

        if (yatra.status === "Completed") {
            return res.status(400).json({ success: false, message: "Cannot register for a completed Yatra." });
        }

        // Check if already registered
        const existingRegistration = await YatraRegistration.findOne({ user: req.user.id, yatra: yatraId });
        if (existingRegistration) {
            return res.status(400).json({ success: false, message: "You are already registered for this Yatra" });
        }

        let paymentScreenshot = null;
        if (req.files && req.files.paymentScreenshot) {
            const result = await uploadImageToCloudinary(req.files.paymentScreenshot, `${process.env.FOLDER_NAME}/registrations`);
            paymentScreenshot = result.secure_url;
        }

        let registration;
        try {
            registration = await YatraRegistration.create({
                user: req.user.id,
                yatra: yatraId,
                paymentRefId: typeof paymentRefId === "string" ? paymentRefId.trim().slice(0, 100) : undefined,
                paymentScreenshot,
                status: "Pending"
            });
        } catch (err) {
            if (err.code === 11000) return res.status(400).json({ success: false, message: "You are already registered for this Yatra" });
            throw err;
        }

        // Notify the yatra's managers (main manager and co-managers) of the new enrollment request
        const managers = await User.find({ _id: { $in: [yatra.createdBy, ...(yatra.managers || [])] } }).select("email firstName");
        const siteUrl = getSiteUrl(req);
        for (const manager of managers) {
            await mailSender(
                manager.email,
                `Yatra Enrollment Request: ${yatra.title}`,
                `<p>Dear ${escapeHtml(manager.firstName)},</p>
                 <p><b>${escapeHtml(user.firstName)} ${escapeHtml(user.lastName)}</b> (${escapeHtml(user.email)}) has enrolled in <b>${escapeHtml(yatra.title)}</b> and is awaiting approval.</p>
                 ${paymentRefId ? `<p>Payment Reference: ${escapeHtml(paymentRefId)}</p>` : ""}
                 <p>Please <a href="${siteUrl}/yatra/${yatra._id}">open the Yatra page</a> to approve or reject this enrollment.</p>
                 <p>Thank you!</p>`
            );
            console.log(`[registerForYatra] Sent enrollment request for ${user.email} to manager ${manager.email}`);
        }
        await pushToUsers(managers, { title: `New enrolment: ${yatra.title}`, body: `${user.firstName} ${user.lastName} enrolled and is waiting for approval.`, url: `/yatra/${yatra._id}?tab=requests` });

        return res.status(201).json({
            success: true,
            message: "Successfully registered for Yatra. Awaiting Manager approval.",
            registration
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.updateRegistrationDetails = async (req, res) => {
    try {
        const { registrationId } = req.params;
        const { amountToBePaid, paidOnline, paidCash, firstName, lastName } = req.body || {};
        const { amounts, error } = readAmounts(req.body || {});
        if (error) return res.status(400).json({ success: false, message: error });
        const remarkIn = readRemark((req.body || {}).remark);
        if (remarkIn.error) return res.status(400).json({ success: false, message: remarkIn.error });
        if (remarkIn.remark !== undefined) amounts.remark = remarkIn.remark;
        const nameOf = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 50) : "");
        console.log(`[updateRegistrationDetails] Updating registration: ${registrationId}, Amount: ${amountToBePaid}`);

        if (!mongoose.Types.ObjectId.isValid(registrationId)) return res.status(404).json({ success: false, message: "Registration not found" });
        const existing = await YatraRegistration.findById(registrationId).populate("yatra", "createdBy managers centre visibility");
        if (!existing) {
            return res.status(404).json({ success: false, message: "Registration not found" });
        }
        if (!existing.yatra || !canManageYatra(req.user, existing.yatra)) {
            return res.status(403).json({ success: false, message: "Only this Yatra's manager can update its registrations" });
        }

        const before = { amountToBePaid: existing.amountToBePaid || 0, paid: (existing.paidOnline || 0) + (existing.paidCash || 0) };
        const registration = await YatraRegistration.findByIdAndUpdate(
            registrationId, 
            { $set: amounts }, 
            { new: true }
        ).populate({ path: "user", select: USER_FIELDS, populate: { path: "centreId", select: "name" } }).populate("yatra");

        if (!registration) {
            return res.status(404).json({ success: false, message: "Registration not found" });
        }

        if (nameOf(firstName) || nameOf(lastName)) {
            const updates = {};
            if (nameOf(firstName)) updates.firstName = nameOf(firstName);
            if (nameOf(lastName)) updates.lastName = nameOf(lastName);
            await User.findByIdAndUpdate(registration.user._id, updates);
            
            // Re-populate user to return updated name
            await registration.populate({ path: "user", select: USER_FIELDS, populate: { path: "centreId", select: "name" } });
        }

        // Tell the person when what they owe or have paid changed (not for remarks or name fixes)
        const after = { amountToBePaid: registration.amountToBePaid || 0, paid: (registration.paidOnline || 0) + (registration.paidCash || 0) };
        if (registration.status === "Approved" && (after.amountToBePaid !== before.amountToBePaid || after.paid !== before.paid)) {
            const rupees = (n) => `₹${Number(n).toLocaleString("en-IN")}`;
            const left = Math.max(0, after.amountToBePaid - after.paid);
            await pushToUsers(registration.user, {
                title: `Payment update: ${registration.yatra.title}`,
                body: after.paid !== before.paid
                    ? `Paid so far: ${rupees(after.paid)}. ${left ? `Left to pay: ${rupees(left)}.` : "Nothing left to pay."}`
                    : `Your amount is now ${rupees(after.amountToBePaid)}. ${left ? `Left to pay: ${rupees(left)}.` : "Nothing left to pay."}`,
                url: `/yatra/${registration.yatra._id}`
            });
        }

        return res.status(200).json({
            success: true,
            message: "Registration details updated successfully",
            registration
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.getYatraRegistrations = async (req, res) => {
    try {
        const { yatraId } = req.params;
        const { status } = req.query; // 'Pending' or 'Approved'
        console.log(`[getYatraRegistrations] Fetching registrations for Yatra: ${yatraId}, Status filter: ${status || 'All'}`);

        const yatra = await Yatra.findById(yatraId).select("createdBy managers centre visibility");
        if (!yatra || !canSeeYatra(req.user, yatra)) {
            return res.status(404).json({ success: false, message: "Yatra not found" });
        }
        // Other managers may see the approved registrations log, but not enrollment requests
        if (status !== "Approved" && !canManageYatra(req.user, yatra)) {
            return res.status(403).json({ success: false, message: "Only this Yatra's manager can view its enrollment requests" });
        }
        
        let query = { yatra: yatraId };
        if (status) {
            query.status = status;
        }

        const registrations = await YatraRegistration.find(query).populate({ path: "user", select: USER_FIELDS, populate: { path: "centreId", select: "name" } });
        
        return res.status(200).json({
            success: true,
            registrations
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.getMyRegistrationStatus = async (req, res) => {
    try {
        const { yatraId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(yatraId)) return res.status(200).json({ success: true, registration: null });
        // The managers' remark is not shown to the person
        const registration = await YatraRegistration.findOne({ user: req.user.id, yatra: yatraId }).select("-remark -addedBy");
        
        if (!registration) {
            return res.status(200).json({ success: true, registration: null });
        }

        return res.status(200).json({
            success: true,
            registration
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.approveRegistration = async (req, res) => {
    try {
        const { registrationId } = req.params;
        const { action } = req.body; // 'Approve' or 'Reject'
        console.log(`[approveRegistration] Manager action: ${action} for registration: ${registrationId}`);

        if (!mongoose.Types.ObjectId.isValid(registrationId)) return res.status(404).json({ success: false, message: "Registration not found" });
        const registration = await YatraRegistration.findById(registrationId).populate({ path: "user", select: USER_FIELDS, populate: { path: "centreId", select: "name" } }).populate("yatra");
        if (!registration) {
            return res.status(404).json({ success: false, message: "Registration not found" });
        }
        if (!registration.yatra || !canManageYatra(req.user, registration.yatra)) {
            return res.status(403).json({ success: false, message: "Only this Yatra's manager can approve or reject its enrollments" });
        }

        if (!["Approve", "Reject"].includes(action)) {
            return res.status(400).json({ success: false, message: "Action must be Approve or Reject" });
        }
        const previousStatus = registration.status;
        const wasApproved = previousStatus === "Approved";
        registration.status = action === "Approve" ? "Approved" : "Rejected";
        // Newly approved people owe the yatra's fee; approving again keeps an amount a manager set by hand
        if (action === "Approve" && !wasApproved) {
            registration.amountToBePaid = registration.yatra.registrationFee;
        }
        await registration.save();
        if (registration.status !== previousStatus) {
            await pushToUsers(registration.user, registration.status === "Approved"
                ? { title: `You're in: ${registration.yatra.title}`, body: "Your enrolment was approved. Open the yatra to see the details and what's left to pay.", url: `/yatra/${registration.yatra._id}` }
                : { title: `Enrolment not approved: ${registration.yatra.title}`, body: "Your enrolment wasn't approved. Contact the yatra's manager if you have questions.", url: `/yatra/${registration.yatra._id}` });
        }

        return res.status(200).json({
            success: true,
            message: `Registration ${action.toLowerCase()}d successfully`,
            registration
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Remove an enrolment (for example someone who dropped out). Only the yatra's managers or an admin
// of its centre may do this. The person can enrol again afterwards.
exports.deleteRegistration = async (req, res) => {
    try {
        const { registrationId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(registrationId)) return res.status(404).json({ success: false, message: "Registration not found" });
        const registration = await YatraRegistration.findById(registrationId).populate("yatra", "createdBy managers centre visibility");
        if (!registration) {
            return res.status(404).json({ success: false, message: "Registration not found" });
        }
        if (!registration.yatra || !canManageYatra(req.user, registration.yatra)) {
            return res.status(403).json({ success: false, message: "Only this Yatra's manager can delete its registrations" });
        }
        await YatraRegistration.deleteOne({ _id: registration._id });
        console.log(`[deleteRegistration] ${req.user.id} deleted registration ${registrationId} (user ${registration.user}, yatra ${registration.yatra._id})`);
        return res.status(200).json({ success: true, message: "Registration deleted" });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// People a manager can add to the Registrations Log by hand: accounts that can see the yatra and
// aren't in the log yet. Searched by name, email or phone.
exports.findPeopleToAdd = async (req, res) => {
    try {
        const yatra = await loadManageableYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 60) : "";
        const inLog = await YatraRegistration.find({ yatra: yatra._id, status: "Approved" }).distinct("user");
        const filter = { ...usersWhoCanSee(yatra), _id: { $nin: inLog } };
        if (search) {
            const escaped = escapeRegex(search);
            const regex = new RegExp(escaped, "i");
            filter.$or = [
                { firstName: regex }, { lastName: regex }, { email: regex }, { phoneNumber: regex },
                { $expr: { $regexMatch: { input: { $concat: ["$firstName", " ", "$lastName"] }, regex: escaped, options: "i" } } }
            ];
        }
        const people = await User.find(filter)
            .select("firstName lastName email phoneNumber role centreId")
            .populate("centreId", "name")
            .sort({ firstName: 1, lastName: 1 })
            .limit(20)
            .lean();
        // Say who already asked to join or was turned down, so the manager knows what adding them does
        const others = await YatraRegistration.find({ yatra: yatra._id, user: { $in: people.map(p => p._id) } }).select("user status").lean();
        const statusOf = new Map(others.map(r => [String(r.user), r.status]));
        return res.status(200).json({
            success: true,
            people: people.map(p => ({ ...p, registrationStatus: statusOf.get(String(p._id)) || null }))
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Add someone to the Registrations Log by hand (for example someone who paid in person). They're
// approved straight away. A pending or rejected enrolment of theirs is approved instead of adding a second one.
exports.addRegistrationManually = async (req, res) => {
    try {
        const yatra = await loadManageableYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        const body = req.body || {};
        if (typeof body.userId !== "string" || !mongoose.Types.ObjectId.isValid(body.userId)) {
            return res.status(400).json({ success: false, message: "Choose the person to add" });
        }
        const { amounts, error } = readAmounts(body);
        if (error) return res.status(400).json({ success: false, message: error });
        const remarkIn = readRemark(body.remark);
        if (remarkIn.error) return res.status(400).json({ success: false, message: remarkIn.error });

        const person = await User.findOne({ _id: body.userId, ...usersWhoCanSee(yatra) }).select("firstName email");
        if (!person) {
            return res.status(404).json({ success: false, message: "That person can't be found, or this yatra isn't shared with their centre" });
        }

        let registration = await YatraRegistration.findOne({ user: person._id, yatra: yatra._id });
        if (registration && registration.status === "Approved") {
            return res.status(400).json({ success: false, message: "This person is already in the Registrations Log" });
        }
        const fields = {
            status: "Approved",
            amountToBePaid: yatra.registrationFee || 0,
            ...amounts,
            ...(remarkIn.remark !== undefined ? { remark: remarkIn.remark } : {}),
            addedBy: req.user.id
        };
        if (registration) {
            registration.set(fields);
            await registration.save();
        } else {
            try {
                registration = await YatraRegistration.create({ user: person._id, yatra: yatra._id, ...fields });
            } catch (err) {
                if (err.code === 11000) return res.status(400).json({ success: false, message: "This person is already in the Registrations Log" });
                throw err;
            }
        }
        await registration.populate({ path: "user", select: USER_FIELDS, populate: { path: "centreId", select: "name" } });
        console.log(`[addRegistrationManually] ${req.user.id} added user ${person._id} to yatra ${yatra._id}`);

        // Let them know (mailSender never throws; the entry is saved even if the email fails)
        await mailSender(
            person.email,
            `You've been added to ${yatra.title}`,
            `<p>Dear ${escapeHtml(person.firstName)},</p>
             <p>You have been added to <b>${escapeHtml(yatra.title)}</b> by its manager.</p>
             <p><a href="${getSiteUrl(req)}/yatra/${yatra._id}">Open the Yatra page</a> to see the details and what is left to pay.</p>
             <p>Thank you!</p>`
        );
        await pushToUsers(person, { title: `You've been added to ${yatra.title}`, body: "Open the yatra to see the details and what's left to pay.", url: `/yatra/${yatra._id}` });

        return res.status(201).json({ success: true, message: "Added to the Registrations Log", registration });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.getMyRegistrations = async (req, res) => {
    try {
        const registrations = await YatraRegistration.find({ user: req.user.id })
            .select("-remark -addedBy")
            .populate("yatra", "title destination startDate endDate registrationFee status thumbnail")
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            registrations
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
