require("dotenv").config();
const express = require("express");
const cors = require("cors");
const fileUpload = require("express-fileupload");
const app = express();
const { sanitizeBody, hideServerErrors, securityHeaders } = require("./middlewares/security");
app.disable("x-powered-by");

if (!process.env.JWT_SECRET) {
    // Without it nobody can sign in, and a guessable fallback would let anyone forge a sign-in
    throw new Error("JWT_SECRET is not set");
}
if (process.env.JWT_SECRET.length < 32) {
    console.error("[Security] JWT_SECRET is shorter than 32 characters. Set a long random value (e.g. `openssl rand -base64 48`).");
}
const { connect, ensureConnected } = require("./config/database");

// Middleware
app.use(cors((req, callback) => {
    const origin = req.headers.origin;
    // Allow any localhost / 127.0.0.1 origin (any port), the app's own domain (frontend and API share it on Vercel),
    // origins listed in FRONTEND_URL (comma-separated), and requests with no origin (e.g. curl, Postman)
    const allowedOrigins = (process.env.FRONTEND_URL || "").split(",").map(o => o.trim().replace(/\/$/, "")).filter(Boolean);
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    let sameOrigin = false;
    try { sameOrigin = !!origin && new URL(origin).host === host; } catch (e) {}
    const allowed = !origin || sameOrigin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || allowedOrigins.includes(origin);
    if (!allowed) {
        return callback(new Error(`CORS blocked for origin: ${origin}`));
    }
    callback(null, {
        origin: true,
        credentials: true,
        methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
        exposedHeaders: ["X-Total-Count", "X-Export-Truncated"]
    });
}));
app.use(securityHeaders);
app.use(hideServerErrors);
// Requests carry form fields and small lists; files come through fileUpload below
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));
app.use(fileUpload({
    useTempFiles: true,
    tempFileDir: "/tmp/",
    limits: { fileSize: 20 * 1024 * 1024, files: 5, fields: 100 },
    // Refuse a file over the limit instead of quietly cutting it short
    abortOnLimit: true,
    responseOnLimit: JSON.stringify({ success: false, message: "That file is too large. Files can be up to 20MB." })
}));
app.use(sanitizeBody);

// Connect DB
connect();

// On Vercel, make sure the database is connected before handling API requests (reconnects after a failure)
if (process.env.VERCEL) {
    app.use("/api", async (req, res, next) => {
        try {
            await ensureConnected();
            next();
        } catch (error) {
            // Details (e.g. Atlas "IP isn't whitelisted") go to the logs, not to the client
            console.error(`[DB] Unavailable for ${req.method} ${req.path}:`, error.message);
            res.status(503).json({ success: false, message: "The database is unavailable right now. Please try again in a moment." });
        }
    });
}

// Routes
app.use("/api/v1/auth", require("./routes/auth"));
app.use("/api/v1/user", require("./routes/user"));
app.use("/api/v1/yatra", require("./routes/yatra"));
app.use("/api/v1/yatra-managers", require("./routes/yatraManager"));
app.use("/api/v1/registration", require("./routes/registration"));
app.use("/api/v1/ticket", require("./routes/ticket"));
app.use("/api/v1/ticket-sheet", require("./routes/ticketSheet"));
app.use("/api/v1/services", require("./routes/service"));
app.use("/api/v1/expense", require("./routes/expense"));
app.use("/api/v1/expense-requests", require("./routes/expenseRequest"));
app.use("/api/v1/transaction", require("./routes/transaction"));
app.use("/api/v1/review", require("./routes/review"));
app.use("/api/v1/settings", require("./routes/settings"));
app.use("/api/v1/role-request", require("./routes/roleRequest"));
app.use("/api/v1/centres", require("./routes/centre"));
app.use("/api/v1/account-access", require("./routes/accountAccess"));
app.use("/api/v1/pending", require("./routes/pending"));
app.use("/api/v1/devices", require("./routes/device"));

// Start Cron Jobs
const { runYatraReviewJob } = require("./utils/cron");
const { sweepTemporaryManagers } = require("./utils/tempManager");

// Endpoint hit by Vercel Cron; Vercel sends "Authorization: Bearer <CRON_SECRET>"
app.get("/api/v1/cron/yatra-review", async (req, res) => {
    if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    await runYatraReviewJob();
    await sweepTemporaryManagers();
    res.json({ success: true });
});

// Default route
app.get("/", (req, res) => {
    res.send("<h1>Accounts Management API is running...</h1>");
});

// On Vercel the app is exported as a serverless function instead of listening on a port
if (!process.env.VERCEL) {
    const PORT = process.env.PORT || 4000;
    app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
}

module.exports = app;
