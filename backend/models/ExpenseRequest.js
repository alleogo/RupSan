const mongoose = require("mongoose");

// An expense a yatra participant paid for and asks the yatra's managers to accept and settle.
// Under review -> (sent back to the participant with comments, then resubmitted) -> Accepted -> Settled.
// Settling adds the expense to the yatra's expenses.

const historySchema = new mongoose.Schema({
    action: { type: String, enum: ["submitted", "sentBack", "resubmitted", "accepted", "settled"], required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    comment: { type: String, maxlength: 1000, default: "" },
    at: { type: Date, default: Date.now }
}, { _id: false });

const expenseRequestSchema = new mongoose.Schema({
    yatra: { type: mongoose.Schema.Types.ObjectId, ref: "Yatra", required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true, maxlength: 120 },
    amount: { type: Number, required: true, min: 0 },
    category: { type: String, required: true, maxlength: 40 },
    description: { type: String, maxlength: 500, default: "" },
    remark: { type: String, maxlength: 500, default: "" },
    paymentProof: { type: String, default: null },
    status: { type: String, enum: ["Under review", "Accepted", "Settled"], default: "Under review" },
    // While under review: true when a manager has sent it back and the participant needs to act
    withRequester: { type: Boolean, default: false },
    history: [historySchema],
    // The expense created when it was settled
    expense: { type: mongoose.Schema.Types.ObjectId, ref: "Expense", default: null }
}, { timestamps: true });

expenseRequestSchema.index({ yatra: 1, createdAt: -1 });
expenseRequestSchema.index({ requestedBy: 1, yatra: 1 });

module.exports = mongoose.model("ExpenseRequest", expenseRequestSchema);
