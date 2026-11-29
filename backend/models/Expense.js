const mongoose = require('mongoose');

// Expense Model - Stores yatra-related expenses

const expenseSchema = new mongoose.Schema({
    yatra: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Yatra",
        required: true
    },
    // Shown as "Expense" in the app
    name: {
        type: String,
        required: true
    },
    amount: {
        type: Number,
        required: true
    },
    category: {
        type: String,
        trim: true,
        maxlength: 40
    },
    description: {
        type: String
    },
    remark: {
        type: String,
        maxlength: 500
    },
    // Receipt, bill or payment screenshot (image or PDF)
    paymentProof: {
        type: String,
        default: null
    },
    // Who added the expense (older expenses don't have this)
    recordedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    },
    // Set when the expense came from a participant's settled expense request
    request: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "ExpenseRequest",
        default: null
    },
    settledBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    }
}, { timestamps: true });

expenseSchema.index({ yatra: 1, createdAt: 1 });

module.exports = mongoose.model("Expense", expenseSchema);
