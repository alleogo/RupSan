const express = require("express");
const router = express.Router();
const { getManagers, createRequest, assign, removeCoManager, incoming, respond } = require("../controllers/yatraManager");
const { auth } = require("../middlewares/auth");

// Requests waiting for me, and answering them
router.get("/requests/incoming", auth, incoming);
router.post("/requests/:requestId/:action", auth, respond); // accept | decline | cancel

// A yatra's managers
router.get("/:yatraId", auth, getManagers);
router.post("/:yatraId/requests", auth, createRequest);
router.post("/:yatraId/assign", auth, assign);
router.delete("/:yatraId/co-managers/:userId", auth, removeCoManager);

module.exports = router;
