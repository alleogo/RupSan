const Expense = require("../models/Expense");
const uploadImageToCloudinary = require("../utils/cloudinaryUploader");
const { loadManageableYatra, loadVisibleYatra } = require("../utils/yatraAccess");

// Expense Controller - a yatra's expenses, with category, remark, payment proof and who recorded each one

const PROOF_MAX_BYTES = 5 * 1024 * 1024;
const RECORDER = "firstName lastName";

const bad = (message) => Object.assign(new Error(message), { status: 400 });

// Read and check the editable fields; `partial` allows leaving fields out (for updates)
const readFields = (body, partial) => {
    const out = {};
    if (body.name !== undefined || !partial) {
        const name = String(body.name ?? "").trim();
        if (!name) throw bad("Enter what the expense was for");
        if (name.length > 120) throw bad("Keep the expense name under 120 characters");
        out.name = name;
    }
    if (body.amount !== undefined || !partial) {
        const amount = Number(body.amount);
        if (body.amount === "" || body.amount === undefined || !Number.isFinite(amount) || amount < 0) throw bad("Enter a valid amount");
        out.amount = Math.round(amount * 100) / 100;
    }
    if (body.category !== undefined || !partial) {
        const category = String(body.category ?? "").trim().replace(/\s+/g, " ");
        if (!category) throw bad("Choose a category");
        if (category.length > 40) throw bad("Keep the category under 40 characters");
        out.category = category;
    }
    if (body.description !== undefined) out.description = String(body.description).trim().slice(0, 500);
    if (body.remark !== undefined) {
        const remark = String(body.remark).trim();
        if (remark.length > 500) throw bad("Keep the remark under 500 characters");
        out.remark = remark;
    }
    return out;
};

// Upload a payment proof (image or PDF) if one was attached; returns the URL or undefined
const uploadProof = async (req) => {
    const file = req.files && req.files.paymentProof;
    if (!file) return undefined;
    if (Array.isArray(file)) throw bad("Attach one payment proof");
    if (!(file.mimetype.startsWith("image/") || file.mimetype === "application/pdf")) throw bad("Payment proof must be an image or a PDF");
    if (file.size > PROOF_MAX_BYTES) throw bad("Payment proof must be smaller than 5MB");
    const result = await uploadImageToCloudinary(file, `${process.env.FOLDER_NAME}/expenses`);
    return result.secure_url;
};

exports.addExpense = async (req, res) => {
    try {
        const { yatraId } = req.body;
        if (!yatraId) return res.status(400).json({ success: false, message: "Required fields are missing" });
        if (!(await loadManageableYatra(req, res, yatraId))) return;

        const fields = readFields(req.body, false);
        const paymentProof = await uploadProof(req);
        const expense = await Expense.create({
            yatra: yatraId,
            ...fields,
            paymentProof: paymentProof || null,
            recordedBy: req.user.id
        });
        await expense.populate([{ path: "recordedBy", select: RECORDER }, { path: "settledBy", select: RECORDER }]);

        return res.status(201).json({ success: true, message: "Expense added successfully", expense });
    } catch (error) {
        return res.status(error.status || 500).json({ success: false, message: error.message });
    }
};

exports.getYatraExpenses = async (req, res) => {
    try {
        const { yatraId } = req.params;
        if (!(await loadVisibleYatra(req, res, yatraId))) return;
        const expenses = await Expense.find({ yatra: yatraId }).sort({ createdAt: 1 }).populate([{ path: "recordedBy", select: RECORDER }, { path: "settledBy", select: RECORDER }]);
        return res.status(200).json({ success: true, expenses });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.updateExpense = async (req, res) => {
    try {
        const { id } = req.params;
        const expense = await Expense.findById(id).catch(() => null);
        if (!expense) return res.status(404).json({ success: false, message: "Expense not found" });
        if (!(await loadManageableYatra(req, res, expense.yatra))) return;

        const fields = readFields(req.body, true);
        const paymentProof = await uploadProof(req);
        if (paymentProof) fields.paymentProof = paymentProof;
        else if (req.body.removeProof === "true" || req.body.removeProof === true) fields.paymentProof = null;

        Object.assign(expense, fields);
        await expense.save();
        await expense.populate([{ path: "recordedBy", select: RECORDER }, { path: "settledBy", select: RECORDER }]);

        return res.status(200).json({ success: true, message: "Expense updated successfully", expense });
    } catch (error) {
        return res.status(error.status || 500).json({ success: false, message: error.message });
    }
};

exports.deleteExpense = async (req, res) => {
    try {
        const { id } = req.params;
        const expense = await Expense.findById(id).catch(() => null);
        if (!expense) return res.status(404).json({ success: false, message: "Expense not found" });
        if (!(await loadManageableYatra(req, res, expense.yatra))) return;
        await expense.deleteOne();
        return res.status(200).json({ success: true, message: "Expense deleted successfully" });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// Shared with expense requests
exports.readExpenseFields = readFields;
exports.uploadExpenseProof = uploadProof;
