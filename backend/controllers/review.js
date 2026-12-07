const mongoose = require("mongoose");
const Review = require("../models/Review");
const YatraRegistration = require("../models/YatraRegistration");
const { loadVisibleYatra } = require("../utils/yatraAccess");

const MAX_COMMENT = 2000;

// A whole number of stars from 1 to 5, or null
const readRating = (value) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};
const readComment = (value) => String(value ?? "").trim().slice(0, MAX_COMMENT);

exports.addReview = async (req, res) => {
    try {
        const { yatraId } = req.body || {};
        const rating = readRating(req.body && req.body.rating);
        if (!yatraId || !rating) {
            return res.status(400).json({ success: false, message: "Choose a rating from 1 to 5 stars" });
        }
        const yatra = await loadVisibleYatra(req, res, yatraId);
        if (!yatra) return;

        // Only people approved for the yatra review it
        const registration = await YatraRegistration.exists({ user: req.user.id, yatra: yatra._id, status: "Approved" });
        if (!registration) {
            return res.status(403).json({ success: false, message: "You must have attended this Yatra to leave a review." });
        }

        try {
            const review = await Review.create({ user: req.user.id, yatra: yatra._id, rating, comment: readComment(req.body.comment) });
            return res.status(201).json({ success: true, message: "Review added successfully", review });
        } catch (err) {
            if (err.code === 11000) return res.status(400).json({ success: false, message: "You have already reviewed this Yatra." });
            throw err;
        }
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not save the review. Please try again." });
    }
};

exports.getYatraReviews = async (req, res) => {
    try {
        const yatra = await loadVisibleYatra(req, res, req.params.yatraId);
        if (!yatra) return;
        const reviews = await Review.find({ yatra: yatra._id }).populate("user", "firstName lastName").sort({ createdAt: -1 });
        return res.status(200).json({ success: true, reviews });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not load the reviews." });
    }
};

exports.updateReview = async (req, res) => {
    try {
        const { id } = req.params;
        const rating = readRating(req.body && req.body.rating);
        if (!rating) {
            return res.status(400).json({ success: false, message: "Choose a rating from 1 to 5 stars" });
        }
        if (!mongoose.Types.ObjectId.isValid(id)) return res.status(404).json({ success: false, message: "Review not found" });

        const review = await Review.findById(id);
        if (!review) {
            return res.status(404).json({ success: false, message: "Review not found" });
        }
        if (review.user.toString() !== req.user.id) {
            return res.status(403).json({ success: false, message: "You are not authorized to update this review" });
        }

        review.rating = rating;
        review.comment = readComment(req.body.comment);
        await review.save();
        return res.status(200).json({ success: true, message: "Review updated successfully", review });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not save the review. Please try again." });
    }
};
