const express = require("express");
const router = express.Router();
const { counts } = require("../controllers/pending");
const { auth } = require("../middlewares/auth");

// What's waiting for the signed-in person; the app checks this every 30 seconds while it's open
router.get("/counts", auth, counts);

module.exports = router;
