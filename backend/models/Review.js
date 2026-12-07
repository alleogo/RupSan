const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    yatra: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Yatra",
        required: true
    },
    rating: {
        type: Number,
        required: true,
        min: 1,
        max: 5
    },
    comment: {
        type: String,
        trim: true,
        maxlength: 2000,
        default: ""
    }
}, { timestamps: true });

// One review per person per yatra
reviewSchema.index({ user: 1, yatra: 1 }, { unique: true });

module.exports = mongoose.model("Review", reviewSchema);
