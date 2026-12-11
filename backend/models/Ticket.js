const mongoose = require('mongoose');

// What was read from the ticket PDF (or typed in by a manager): the journey and each passenger's seat.
// "allottedTo" is filled in on the Seat Allotment sheet.
const stationSchema = new mongoose.Schema({
    name: { type: String, trim: true, maxlength: 80 },
    code: { type: String, trim: true, maxlength: 8 }
}, { _id: false });

const passengerSchema = new mongoose.Schema({
    name: { type: String, trim: true, maxlength: 120 },
    age: Number,
    gender: { type: String, maxlength: 1 },
    bookingStatus: { type: String, maxlength: 80 },
    currentStatus: { type: String, maxlength: 80 },
    position: { type: String, trim: true, maxlength: 80 },       // "B3 / 45 / LOWER", "WL 5", "Cancelled"
    allottedTo: { type: String, trim: true, maxlength: 120, default: "" },
    // Marked cancelled on the Seat Allotment sheet (e.g. the person dropped out and the seat was cancelled)
    cancelled: { type: Boolean, default: false }
});

// The fare box on the ticket (₹): ticket fare, IRCTC convenience fee, travel insurance and the total paid.
// "typed": a manager entered the total by hand.
const fareSchema = new mongoose.Schema({
    ticket: Number,
    fee: Number,
    insurance: Number,
    total: Number,
    typed: { type: Boolean, default: undefined }
}, { _id: false });

const detailsSchema = new mongoose.Schema({
    status: { type: String, enum: ["read", "partial", "unread", "notPdf", "picture"], default: "unread" },
    pnr: { type: String, trim: true, maxlength: 20 },
    trainNumber: { type: String, trim: true, maxlength: 10 },
    trainName: { type: String, trim: true, maxlength: 80 },
    from: stationSchema,
    boarding: stationSchema,
    to: stationSchema,
    journeyDate: { type: String, maxlength: 20 },               // as printed, e.g. "15-Jan-2027"
    journeyOn: Date,
    departure: { type: String, maxlength: 30 },
    arrival: { type: String, maxlength: 30 },
    travelClass: { type: String, maxlength: 60 },
    passengers: [passengerSchema],
    fare: { type: fareSchema, default: undefined },
    fareReadAt: Date,                                          // when the PDF was last looked at for the fare
    readAt: Date,
    readError: { type: String, maxlength: 300 },              // why reading failed, if it did
    // Pages of the PDF this ticket is on (a PDF can hold several tickets), and whether it was read
    // from a picture (scan / screenshot) with OCR, so names may need checking
    pages: { type: [Number], default: undefined },
    fromPicture: { type: Boolean, default: undefined },
    editedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    editedAt: Date
}, { _id: false });

const ticketSchema = new mongoose.Schema({
    yatra: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Yatra",
        required: true,
        index: true
    },
    name: {
        type: String,
        required: true,
        description: "Name of the person who booked"
    },
    from: {
        type: String,
        required: true
    },
    to: {
        type: String,
        required: true
    },
    paymentBy: {
        type: String,
        required: true,
        description: "Name of the person who paid"
    },
    ticketFile: {
        type: String,
        required: true,
        description: "File path/URL to the ticket"
    },
    ticketCancellationFile: {
        type: String,
        description: "File path/URL to the ticket cancellation if applicable"
    },
    details: { type: detailsSchema, default: undefined }
}, { timestamps: true });

module.exports = mongoose.model("Ticket", ticketSchema);
