const express = require("express");
const router = express.Router();
const { list, create, resubmit, withdraw, sendBack, accept, settle } = require("../controllers/expenseRequest");
const { auth } = require("../middlewares/auth");

// Who may do what is checked per yatra in the controller (participants and managers both use these)
router.put("/item/:id", auth, resubmit);
router.delete("/item/:id", auth, withdraw);
router.post("/item/:id/send-back", auth, sendBack);
router.post("/item/:id/accept", auth, accept);
router.post("/item/:id/settle", auth, settle);
router.get("/:yatraId", auth, list);
router.post("/:yatraId", auth, create);

module.exports = router;
