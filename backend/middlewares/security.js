// Protections applied to every API request.

// Drop object keys that MongoDB would read as operators ("$ne", "$gt"…) or paths ("a.b"), so a request
// body like { "email": { "$ne": null } } can't change what a database query matches.
const stripOperators = (value, depth = 0) => {
    if (depth > 20 || value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
        value.forEach(v => stripOperators(v, depth + 1));
        return value;
    }
    for (const key of Object.keys(value)) {
        if (key.startsWith("$") || key.includes(".")) delete value[key];
        else stripOperators(value[key], depth + 1);
    }
    return value;
};

exports.sanitizeBody = (req, res, next) => {
    if (req.body && typeof req.body === "object") stripOperators(req.body);
    next();
};

const { FILE_TYPE_MESSAGE } = require("../utils/cloudinaryUploader");
// Messages that are meant for the person even when a controller sends them with 500
const SAFE_MESSAGES = new Set([FILE_TYPE_MESSAGE]);

// Unexpected errors (500) are logged in full, but the person only sees a plain message, so database
// or library details never reach the browser. Messages sent on purpose with 502/503 are kept.
exports.hideServerErrors = (req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
        if (res.statusCode === 500 && body && typeof body === "object" && body.message && !SAFE_MESSAGES.has(body.message)) {
            console.error(`[API] ${req.method} ${req.originalUrl} -> 500: ${body.message}`);
            body = { ...body, message: "Something went wrong on our side. Please try again." };
        }
        return json(body);
    };
    next();
};

exports.securityHeaders = (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.removeHeader("X-Powered-By");
    // API answers are personal and change often (amounts paid, statuses): never keep a cached copy
    if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
    next();
};
