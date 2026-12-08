const YatraRegistration = require("../models/YatraRegistration");
const Yatra = require("../models/Yatra");
const User = require("../models/User");
const uploadImageToCloudinary = require("../utils/cloudinaryUploader");
const mailSender = require("../utils/mailSender");

// Never send password hashes or private Aadhaar details with a registration
const USER_FIELDS = "firstName lastName email phoneNumber centreId role verificationStatus aadharCard.uploadedAt";
const { escapeHtml, getSiteUrl } = require("../utils/notify");

// Registration Controller - Manages Yatra registration and participant approval

// Only the manager who created a yatra (or an admin) may handle its enrollment requests
const mongoose = require("mongoose");
const { canSeeYatra, canManageYatra } = require("../utils/yatraAccess");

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
        // Amounts are whole or decimal rupees, never negative
        const amounts = {};
        for (const [key, value] of Object.entries({ amountToBePaid, paidOnline, paidCash })) {
            if (value === undefined || value === null || value === "") continue;
            const n = Number(value);
            if (!Number.isFinite(n) || n < 0 || n > 10000000) return res.status(400).json({ success: false, message: "Amounts must be numbers of 0 or more" });
            amounts[key] = Math.round(n * 100) / 100;
        }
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
        const registration = await YatraRegistration.findOne({ user: req.user.id, yatra: yatraId });
        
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
        const wasApproved = registration.status === "Approved";
        registration.status = action === "Approve" ? "Approved" : "Rejected";
        // Newly approved people owe the yatra's fee; approving again keeps an amount a manager set by hand
        if (action === "Approve" && !wasApproved) {
            registration.amountToBePaid = registration.yatra.registrationFee;
        }
        await registration.save();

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

exports.getMyRegistrations = async (req, res) => {
    try {
        const registrations = await YatraRegistration.find({ user: req.user.id })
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
