const crypto = require("crypto");
const DeviceToken = require("../models/DeviceToken");

// Push notifications to the RupSan Android / iOS app, through Firebase Cloud Messaging (HTTP v1 API).
// FIREBASE_SERVICE_ACCOUNT holds the Firebase service account key (the JSON file, as is or base64).
// Without it nothing is sent. Sending is best effort: it never throws and never holds a request up for long.

const TIMEOUT_MS = 8000;
let account;                                   // undefined = not read yet, null = not set up
let cachedToken = { value: null, expires: 0 };

const readAccount = () => {
    if (account !== undefined) return account;
    const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || "").trim();
    account = null;
    if (!raw) return account;
    try {
        const parsed = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
        if (!parsed.client_email || !parsed.private_key || !parsed.project_id) throw new Error("client_email, private_key or project_id missing");
        account = { ...parsed, private_key: parsed.private_key.replace(/\\n/g, "\n") };
    } catch (err) {
        console.error(`[push] FIREBASE_SERVICE_ACCOUNT can't be read: ${err.message}`);
    }
    return account;
};

const withTimeout = (promise, ms = TIMEOUT_MS) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), ms))]);

// A Google access token for sending, made from the service account key (cached for its hour)
const accessToken = async (a) => {
    if (cachedToken.value && Date.now() < cachedToken.expires - 60 * 1000) return cachedToken.value;
    const now = Math.floor(Date.now() / 1000);
    const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
        iss: a.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600
    })}`;
    const signature = crypto.sign("RSA-SHA256", Buffer.from(unsigned), a.private_key).toString("base64url");
    const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) throw new Error(`Google sign-in failed (${res.status} ${body.error || ""})`);
    cachedToken = { value: body.access_token, expires: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
    return cachedToken.value;
};

const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// The message for one phone. `url` is a page of the site (e.g. "/yatra/123?tab=requests"), opened on tap.
const messageFor = (token, { title, body, url }) => ({
    message: {
        token,
        notification: { title: clip(title, 100), body: clip(body, 240) },
        data: { url: String(url || "/") },
        android: { priority: "high", notification: { channel_id: "updates", icon: "ic_stat_notify", color: "#B8860B" } },
        apns: { payload: { aps: { sound: "default" } } }
    }
});

// "ok", "gone" (the app was uninstalled or signed out: forget the phone) or "failed"
const sendOne = async (a, bearer, token, note) => {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        body: JSON.stringify(messageFor(token, note))
    });
    if (res.ok) return "ok";
    const body = await res.json().catch(() => ({}));
    const code = ((body.error && body.error.details) || []).map(d => d.errorCode).find(Boolean) || (body.error && body.error.status);
    if (res.status === 404 || code === "UNREGISTERED") return "gone";
    console.error(`[push] Firebase refused a message: ${res.status} ${code || ""} ${(body.error && body.error.message) || ""}`.trim());
    return "failed";
};

const ids = (people) => [...new Set((Array.isArray(people) ? people : [people])
    .map(p => (p && p._id ? p._id : p)).filter(Boolean).map(String))];

// Send a notification to these people's phones. `people`: user ids or user documents.
// Returns how many phones it reached.
const pushToUsers = async (people, note) => {
    try {
        const a = readAccount();
        const users = ids(people);
        if (!a || !users.length) return 0;
        const devices = await DeviceToken.find({ user: { $in: users } }).select("token").lean();
        if (!devices.length) return 0;
        return await withTimeout((async () => {
            const bearer = await accessToken(a);
            const results = await Promise.all(devices.map(d => sendOne(a, bearer, d.token, note).catch(() => "failed")));
            const gone = devices.filter((_, i) => results[i] === "gone").map(d => d.token);
            if (gone.length) await DeviceToken.deleteMany({ token: { $in: gone } });
            return results.filter(r => r === "ok").length;
        })());
    } catch (err) {
        console.error(`[push] Not sent: ${err.message}`);
        return 0;
    }
};

const isConfigured = () => Boolean(readAccount());

module.exports = { pushToUsers, isConfigured, messageFor };
