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

// An itinerary entry typed in by a manager (stays, darshan, sightseeing…). Train journeys are added
// to the itinerary from the tickets automatically, so they aren't stored here.
const itineraryItemSchema = new mongoose.Schema({
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },   // YYYY-MM-DD
    time: { type: String, default: "", match: /^(|\d{2}:\d{2})$/ },         // HH:MM, or "" for all day
    endTime: { type: String, default: "", match: /^(|\d{2}:\d{2})$/ },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    place: { type: String, default: "", trim: true, maxlength: 120 },
    details: { type: String, default: "", trim: true, maxlength: 1000 }
});

// Cancelled tickets typed in by a manager for each journey on the Tickets tab.
// key = "trainNumber|FROM|TO|journeyDate", the same key the Tickets tab groups tickets by.
const cancelledSchema = new mongoose.Schema({
    key: { type: String, required: true, maxlength: 200 },
    count: { type: Number, required: true, min: 0, max: 9999 }
}, { _id: false });

// Journeys a manager has merged into one seat sheet (e.g. the same train booked from two stations).
// keys are journey keys ("trainNumber|FROM|TO|journeyDate"); a journey is in at most one merge.
const journeyMergeSchema = new mongoose.Schema({
    keys: { type: [{ type: String, maxlength: 200 }], validate: v => v.length >= 2 && v.length <= 30 },
    name: { type: String, trim: true, maxlength: 80, default: "" }
});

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
    itinerary: [itineraryItemSchema],
    cancelledTickets: [cancelledSchema],
    journeyMerges: [journeyMergeSchema],
    // Bumped on every save of the old hand-typed sheet
    version: { type: Number, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Last change to "Allotted to"
    allottedAt: { type: Date, default: null },
    allottedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
}, { timestamps: true });

module.exports = mongoose.model("TicketSheet", ticketSheetSchema);
