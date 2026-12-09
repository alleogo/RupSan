const express = require("express");
const router = express.Router();
const { registerForYatra, updateRegistrationDetails, getYatraRegistrations, approveRegistration, getMyRegistrationStatus, getMyRegistrations, deleteRegistration, findPeopleToAdd, addRegistrationManually } = require("../controllers/registration");
const { auth, isManager } = require("../middlewares/auth");

router.post("/register", auth, registerForYatra);
router.put("/:registrationId/details", auth, isManager, updateRegistrationDetails);
router.get("/my-registrations", auth, getMyRegistrations);
router.get("/my-status/:yatraId", auth, getMyRegistrationStatus);
router.get("/:yatraId/people-to-add", auth, isManager, findPeopleToAdd);
router.post("/:yatraId/manual", auth, isManager, addRegistrationManually);
router.get("/:yatraId", auth, isManager, getYatraRegistrations);
router.put("/approve/:registrationId", auth, isManager, approveRegistration);
router.delete("/:registrationId", auth, isManager, deleteRegistration);

module.exports = router;

