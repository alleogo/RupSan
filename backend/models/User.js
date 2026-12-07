const mongoose = require('mongoose');

// User Model - Stores user account information and credentials

const userSchema = new mongoose.Schema({
    firstName: {
        type: String,
        required: true,
        trim: true,
    },
    lastName: {
        type: String,
        required: true,
        trim: true,
    },
    email: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        lowercase: true
    },
    // Wrong passwords in a row, and when a lock after too many ends
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    // When the password was last changed; sign-ins from before then stop working
    passwordChangedAt: {
        type: Date,
        default: null
    },
    password: {
        type: String,
        required: true,
    },
    role: {
        type: String,
        required: true,
        // SuperAdmin: one per platform. Admin: the admin or a co-admin of their centre (see Centre)
        enum: ["SuperAdmin", "Admin", "Manager", "Participant"]
    },
    status: {
        type: String,
        enum: ["Pending", "Approved", "Rejected"],
        default: function () {
            // Managers are pending by default. Participants and Admins are approved.
            if (this.role === "Manager") {
                return "Pending";
            }
            return "Approved";
        }
    },
    // Private Cloudinary image of the Aadhaar card; only viewable through signed links for admins
    aadharCard: {
        publicId: { type: String, default: null },
        format: { type: String, default: null },
        uploadedAt: { type: Date, default: null }
    },
    phoneNumber: {
        type: String,
        trim: true,
        default: null
    },
    centreId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Centre",
        default: null
    },
    verificationStatus: {
        type: String,
        enum: ["Unverified", "Pending", "Verified"],
        default: function () {
            if (this.role === "Participant") return "Unverified";
            return "Verified"; // Admins and Managers are verified by default
        }
    },
    managerApprovedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    // Temporary manager access granted from a RoleRequest. While set, the user is a Manager
    // between tempManagerFrom and tempManagerUntil (null = no end date) and a Participant otherwise.
    tempManagerFrom: {
        type: Date,
        default: null
    },
    tempManagerUntil: {
        type: Date,
        default: null
    },
    tempManagerRequest: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "RoleRequest",
        default: null
    }
}, { timestamps: true });

module.exports = mongoose.model("User", userSchema);
