const mongoose = require('mongoose');

// TicketSheet Model - A yatra's seat allotment settings: who else may edit it and its share link.
// The sheet itself is built from the yatra's tickets (see controllers/ticketSheet.js).
// "columns" and "rows" hold the older hand-typed sheet, kept view-only so nothing is lost.

const columnSchema = new mongoose.Schema({
    key: { type: String, required: true },          // stable id; cells refer to it, so renaming keeps data
    name: { type: String, required: true, trim: true, maxlength: 60 }
}, { _id: false });

const rowSchema = new mongoose.Schema({
    key: { type: String, required: true },
    cells: { type: Map, of: String, default: {} }   // column key -> text
}, { _id: false });

const ticketSheetSchema = new mongoose.Schema({
    yatra: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Yatra",
        required: true,
        unique: true
    },
    columns: [columnSchema],
    rows: [rowSchema],
    // People (other than the yatra's managers and centre admins) allowed to edit it
    editors: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    // View-only public link; null = no link
    shareToken: {
        type: String,
        default: null,
        index: { unique: true, partialFilterExpression: { shareToken: { $type: "string" } } }
    },
    // Bumped on every save of the old hand-typed sheet
    version: { type: Number, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Last change to "Allotted to"
    allottedAt: { type: Date, default: null },
    allottedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
}, { timestamps: true });

module.exports = mongoose.model("TicketSheet", ticketSheetSchema);
