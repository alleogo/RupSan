const mongoose = require("mongoose");
const ExpenseRequest = require("../models/ExpenseRequest");
const Expense = require("../models/Expense");
const Yatra = require("../models/Yatra");
const User = require("../models/User");
const YatraRegistration = require("../models/YatraRegistration");
const mailSender = require("../utils/mailSender");
const { pushToUsers } = require("../utils/push");
const { escapeHtml, getSiteUrl } = require("../utils/notify");
const { canSeeYatra, canManageYatra } = require("../utils/yatraAccess");
const { readExpenseFields, uploadExpenseProof } = require("./expense");

// Expense requests: participants approved for a yatra record expenses they paid for.
// The yatra's managers (and its centre's admins) review them:
//   Under review — managers can accept, or send it back to the participant with a comment;
//                  a sent-back request is edited by the participant and resubmitted
//   Accepted     — managers mark it settled once the participant has been paid back
//   Settled      — the expense is added to the yatra's expenses

const PERSON = "firstName lastName";
const COMMENT_MAX = 1000;

const fail = (res, status, message) => res.status(status).json({ success: false, message });

const loadYatra = async (req, res, yatraId) => {
    if (!mongoose.Types.ObjectId.isValid(yatraId)) { fail(res, 404, "Yatra not found"); return null; }
    const yatra = await Yatra.findById(yatraId);
    if (!yatra || !canSeeYatra(req.user, yatra)) { fail(res, 404, "Yatra not found"); return null; }
    return yatra;
};

const isApprovedParticipant = (userId, yatraId) =>
    YatraRegistration.exists({ yatra: yatraId, user: userId, status: "Approved" }).then(Boolean);

// A request and its yatra, if the user can see the yatra
const loadRequest = async (req, res) => {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) { fail(res, 404, "Request not found"); return {}; }
    const request = await ExpenseRequest.findById(id);
    if (!request) { fail(res, 404, "Request not found"); return {}; }
    const yatra = await Yatra.findById(request.yatra);
    if (!yatra || !canSeeYatra(req.user, yatra)) { fail(res, 404, "Request not found"); return {}; }
    return { request, yatra };
};

const populate = (doc) => doc.populate([
    { path: "requestedBy", select: PERSON },
    { path: "history.by", select: PERSON }
]);

const readComment = (body, required) => {
    const comment = String((body && body.comment) || "").trim();
    if (required && !comment) throw Object.assign(new Error("Add a comment so the participant knows what to change"), { status: 400 });
    if (comment.length > COMMENT_MAX) throw Object.assign(new Error(`Keep the comment under ${COMMENT_MAX} characters`), { status: 400 });
    return comment;
};

const inr = (n) => `₹${(Number(n) || 0).toLocaleString("en-IN")}`;

// Emails are best effort: a mail problem never undoes the change
const mail = async (people, subject, html) => {
    for (const p of people) {
        try { await mailSender(p.email, subject, html(p)); } catch (err) { console.error("[expenseRequest] mail failed:", err.message); }
    }
};
const managersOf = (yatra) => User.find({ _id: { $in: [yatra.createdBy, ...(yatra.managers || [])] } }).select("email firstName");
// HTML to plain text, for push notifications
const plain = (html) => String(html || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const tellManagers = async (req, yatra, request, intro) => {
    const link = `${getSiteUrl(req)}/yatra/${yatra._id}`;
    const managers = await managersOf(yatra);
    await pushToUsers(managers, { title: `Expense request: ${yatra.title}`, body: `${plain(intro)} ${request.name} · ${inr(request.amount)}`, url: `/yatra/${yatra._id}?tab=expenseRequests` });
    await mail(managers, `Expense request: ${yatra.title}`, (m) =>
        `<p>Dear ${escapeHtml(m.firstName)},</p>
         <p>${intro}</p>
         <p><b>${escapeHtml(request.name)}</b> · ${escapeHtml(request.category)} · ${inr(request.amount)}</p>
         <p><a href="${link}">Open the yatra</a> and go to <b>Expense Requests</b> to review it.</p>`);
};
const tellRequester = async (req, yatra, request, intro, comment) => {
    const person = await User.findById(request.requestedBy).select("email firstName");
    if (!person) return;
    const link = `${getSiteUrl(req)}/yatra/${yatra._id}`;
    await pushToUsers(person, { title: `Your expense request: ${yatra.title}`, body: `${plain(intro)}${comment ? ` Comment: ${comment}` : ""}`, url: `/yatra/${yatra._id}?tab=expenseRequests` });
    await mail([person], `Your expense request: ${yatra.title}`, (p) =>
        `<p>Dear ${escapeHtml(p.firstName)},</p>
         <p>${intro}</p>
         <p><b>${escapeHtml(request.name)}</b> · ${escapeHtml(request.category)} · ${inr(request.amount)}</p>
         ${comment ? `<p>Comment: <i>${escapeHtml(comment)}</i></p>` : ""}
         <p><a href="${link}">Open the yatra</a> and go to <b>Expense Requests</b> to see it.</p>`);
};

// GET /expense-requests/:yatraId — managers see every request; participants see their own
exports.list = async (req, res) => {
    try {
        const yatra = await loadYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        const manage = canManageYatra(req.user, yatra);
        const canRequest = await isApprovedParticipant(req.user.id, yatra._id);
        const filter = { yatra: yatra._id };
        if (!manage) filter.requestedBy = req.user.id;
        const requests = await ExpenseRequest.find(filter).sort({ createdAt: -1 })
            .populate("requestedBy", PERSON).populate("history.by", PERSON);
        if (!manage && !canRequest && !requests.length) return fail(res, 403, "Expense requests are for participants approved for this yatra");
        return res.status(200).json({ success: true, requests, can: { manage, request: canRequest } });
    } catch (error) {
        return fail(res, 500, error.message);
    }
};

// POST /expense-requests/:yatraId (form data, optional paymentProof file)
exports.create = async (req, res) => {
    try {
        const yatra = await loadYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        if (!(await isApprovedParticipant(req.user.id, yatra._id))) return fail(res, 403, "Only participants approved for this yatra can request an expense");
        // Completed yatras still take requests: expenses are often claimed after the trip

        const fields = readExpenseFields(req.body, false);
        const paymentProof = await uploadExpenseProof(req);
        const request = await ExpenseRequest.create({
            yatra: yatra._id,
            requestedBy: req.user.id,
            ...fields,
            paymentProof: paymentProof || null,
            history: [{ action: "submitted", by: req.user.id, comment: readComment(req.body, false) }]
        });
        await populate(request);
        await tellManagers(req, yatra, request, `<b>${escapeHtml(request.requestedBy.firstName)} ${escapeHtml(request.requestedBy.lastName)}</b> asked for an expense to be recorded for <b>${escapeHtml(yatra.title)}</b>.`);
        return res.status(201).json({ success: true, message: "Request sent to the yatra's managers", request });
    } catch (error) {
        return fail(res, error.status || 500, error.message);
    }
};

// PUT /expense-requests/item/:id — the participant edits a request that was sent back, and resubmits it
exports.resubmit = async (req, res) => {
    try {
        const { request, yatra } = await loadRequest(req, res);
        if (!request) return;
        if (String(request.requestedBy) !== String(req.user.id)) return fail(res, 403, "Only the person who made this request can change it");
        if (request.status !== "Under review" || !request.withRequester) return fail(res, 409, "You can change a request only after a manager sends it back to you");

        const fields = readExpenseFields(req.body, true);
        const comment = readComment(req.body, false);
        const paymentProof = await uploadExpenseProof(req);
        if (paymentProof) fields.paymentProof = paymentProof;
        else if (req.body.removeProof === "true" || req.body.removeProof === true) fields.paymentProof = null;

        const updated = await ExpenseRequest.findOneAndUpdate(
            { _id: request._id, status: "Under review", withRequester: true },
            { $set: { ...fields, withRequester: false }, $push: { history: { action: "resubmitted", by: req.user.id, comment, at: new Date() } } },
            { new: true, runValidators: true }
        );
        if (!updated) return fail(res, 409, "This request changed meanwhile. Reload to see it.");
        await populate(updated);
        await tellManagers(req, yatra, updated, `<b>${escapeHtml(updated.requestedBy.firstName)} ${escapeHtml(updated.requestedBy.lastName)}</b> updated an expense request you sent back${comment ? ` and replied: <i>${escapeHtml(comment)}</i>` : ""}.`);
        return res.status(200).json({ success: true, message: "Request resubmitted", request: updated });
    } catch (error) {
        return fail(res, error.status || 500, error.message);
    }
};

// DELETE /expense-requests/item/:id — the participant withdraws a request still under review
exports.withdraw = async (req, res) => {
    try {
        const { request } = await loadRequest(req, res);
        if (!request) return;
        if (String(request.requestedBy) !== String(req.user.id)) return fail(res, 403, "Only the person who made this request can withdraw it");
        const removed = await ExpenseRequest.findOneAndDelete({ _id: request._id, status: "Under review" });
        if (!removed) return fail(res, 409, "This request has already been accepted and can't be withdrawn");
        return res.status(200).json({ success: true, message: "Request withdrawn" });
    } catch (error) {
        return fail(res, 500, error.message);
    }
};

// Manager actions: move a request on if it is still in the expected state
const managerAction = ({ from, withRequester, to, action, needsComment, done, notify }) => async (req, res) => {
    try {
        const { request, yatra } = await loadRequest(req, res);
        if (!request) return;
        if (!canManageYatra(req.user, yatra)) return fail(res, 403, "Only the yatra's managers or its centre's admins can do that");
        const comment = readComment(req.body, needsComment);
        const match = { _id: request._id, status: from };
        if (withRequester !== undefined) match.withRequester = withRequester;
        const updated = await ExpenseRequest.findOneAndUpdate(
            match,
            { $set: to, $push: { history: { action, by: req.user.id, comment, at: new Date() } } },
            { new: true }
        );
        if (!updated) return fail(res, 409, "This request changed meanwhile. Reload to see it.");
        const result = done ? await done(req, updated) : null;
        await populate(updated);
        await notify(req, yatra, updated, comment);
        return res.status(200).json({ success: true, message: result?.message || "Done", request: updated, expense: result?.expense });
    } catch (error) {
        return fail(res, error.status || 500, error.message);
    }
};

// POST /expense-requests/item/:id/send-back { comment }
exports.sendBack = managerAction({
    from: "Under review", withRequester: false, to: { withRequester: true }, action: "sentBack", needsComment: true,
    done: async () => ({ message: "Sent back to the participant" }),
    notify: (req, yatra, r, comment) => tellRequester(req, yatra, r, `A manager of <b>${escapeHtml(yatra.title)}</b> sent your expense request back to you. Please update it and resubmit.`, comment)
});

// POST /expense-requests/item/:id/accept { comment? }
exports.accept = managerAction({
    from: "Under review", withRequester: false, to: { status: "Accepted" }, action: "accepted",
    done: async () => ({ message: "Request accepted" }),
    notify: (req, yatra, r, comment) => tellRequester(req, yatra, r, `Your expense request for <b>${escapeHtml(yatra.title)}</b> was accepted. It will be marked settled once you've been paid back.`, comment)
});

// POST /expense-requests/item/:id/settle { comment? } — also adds it to the yatra's expenses
exports.settle = managerAction({
    from: "Accepted", to: { status: "Settled" }, action: "settled",
    done: async (req, request) => {
        try {
            const expense = await Expense.create({
                yatra: request.yatra,
                name: request.name,
                amount: request.amount,
                category: request.category,
                description: request.description,
                remark: request.remark,
                paymentProof: request.paymentProof,
                recordedBy: request.requestedBy,
                request: request._id,
                settledBy: req.user.id
            });
            request.expense = expense._id;
            await ExpenseRequest.updateOne({ _id: request._id }, { $set: { expense: expense._id } });
            return { message: "Settled and added to the expenses", expense };
        } catch (err) {
            // Put the request back so it can be settled again
            await ExpenseRequest.updateOne({ _id: request._id }, { $set: { status: "Accepted" }, $pop: { history: 1 } });
            throw err;
        }
    },
    notify: (req, yatra, r, comment) => tellRequester(req, yatra, r, `Your expense request for <b>${escapeHtml(yatra.title)}</b> has been settled and added to the yatra's expenses.`, comment)
});
