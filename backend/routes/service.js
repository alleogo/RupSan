const express = require("express");
const router = express.Router();
const { getServices, addService, updateService, deleteService, addPeople, setNotes, removePeople } = require("../controllers/service");
const { auth } = require("../middlewares/auth");

// Access is checked per yatra in the controller
router.get("/:yatraId", auth, getServices);
router.post("/:yatraId", auth, addService);
router.put("/:yatraId/:serviceId", auth, updateService);
router.delete("/:yatraId/:serviceId", auth, deleteService);
router.post("/:yatraId/:serviceId/people", auth, addPeople);
router.put("/:yatraId/:serviceId/people", auth, setNotes);
router.post("/:yatraId/:serviceId/people/remove", auth, removePeople);

module.exports = router;
