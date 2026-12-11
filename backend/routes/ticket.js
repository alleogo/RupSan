const express = require("express");
const router = express.Router();
const { addTicket, getYatraTickets, updateTicket, deleteTicket, readAgain, readUnread, readFares, updateDetails, setCancelled } = require("../controllers/ticket");
const { auth, isManager } = require("../middlewares/auth");

router.post("/add", auth, isManager, addTicket);
router.post("/read-new/:yatraId", auth, isManager, readUnread);
router.post("/read-fares/:yatraId", auth, isManager, readFares);
router.post("/:id/read", auth, isManager, readAgain);
router.put("/:id/details", auth, isManager, updateDetails);

router.get("/:yatraId", auth, isManager, getYatraTickets);
router.put("/cancelled/:yatraId", auth, isManager, setCancelled);
router.put("/:id", auth, isManager, updateTicket);
router.delete("/:id", auth, isManager, deleteTicket);

module.exports = router;
