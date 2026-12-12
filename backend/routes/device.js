const express = require("express");
const router = express.Router();
const { register, unregister, test } = require("../controllers/device");
const { auth } = require("../middlewares/auth");

// Phones with the RupSan app, for push notifications
router.post("/", auth, register);
router.delete("/", auth, unregister);
router.post("/test", auth, test);

module.exports = router;
