const express = require("express");
const router = express.Router();
const { getSheet, saveAllotments, shareLink, editorCandidates, setEditors, publicSheet, addItineraryItem, updateItineraryItem, deleteItineraryItem, mergeJourneys, unmergeJourneys } = require("../controllers/ticketSheet");
const { auth } = require("../middlewares/auth");

// Anyone with the share link (no sign-in)
router.get("/public/:token", publicSheet);

// Signed in: access is checked per yatra in the controller
router.get("/:yatraId", auth, getSheet);
router.put("/:yatraId/allotments", auth, saveAllotments);
router.post("/:yatraId/share-link", auth, shareLink);
router.get("/:yatraId/editor-candidates", auth, editorCandidates);
router.put("/:yatraId/editors", auth, setEditors);
router.post("/:yatraId/itinerary", auth, addItineraryItem);
router.put("/:yatraId/itinerary/:itemId", auth, updateItineraryItem);
router.delete("/:yatraId/itinerary/:itemId", auth, deleteItineraryItem);
router.post("/:yatraId/merges", auth, mergeJourneys);
router.delete("/:yatraId/merges/:mergeId", auth, unmergeJourneys);

module.exports = router;
