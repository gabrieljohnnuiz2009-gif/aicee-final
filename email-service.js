const crypto = require("node:crypto");

const GMAIL_SEND_ENDPOINT = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const REQUEST_TIMEOUT_MS = 10_000;
const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

class EmailDeliveryError extends Error {
    constructor(message, statusCode = null) {
        super(message);
        this.name = "EmailDeliveryError";
        this.statusCode = statusCode;
    }
}

function validateSendRequest({ to, subject, text, html, idempotencyKey }) {
    if (typeof to !== "string" || !to.trim() || to.length > 254 || /[\r\n]/.test(to)) {
        throw new TypeError("A single valid recipient email is required.");
    }
    if (typeof subject !== "string" || !subject.trim() || subject.length > 200 || /[\r\n]/.test(subject)) {
        throw new TypeError("A valid email subject is required.");
    }
    if ((!text || typeof text !== "string") && (!html || typeof html !== "string")) {
        throw new TypeError("An email text or HTML body is required.");
    }
    if (idempotencyKey !== undefined &&
        (typeof idempotencyKey !== "string" || !idempotencyKey || idempotencyKey.length > 256)) {
        throw new TypeError("The email idempotency key must be 1 to 256 characters.");
    }
}

function wrapBase64(value) {
    return Buffer.from(value, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trim();
}

function encodeHeader(value) {
    if (/^[\x20-\x7e]*$/.test(value)) return value;
    return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function createRawGmailMessage({ to, subject, text, html, sender, fromName = "AIcee" }) {
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(sender) || /[\r\n]/.test(sender)) {
        throw new TypeError("GMAIL_SENDER must be a valid email address.");
    }
    if (typeof fromName !== "string" || !fromName.trim() || /[\r\n]/.test(fromName)) {
        throw new TypeError("GMAIL_FROM_NAME must be a valid display name.");
    }

    const headers = [
        `From: ${encodeHeader(fromName.trim())} <${sender.trim()}>`,
        `To: ${to.trim()}`,
        `Subject: ${encodeHeader(subject.trim())}`,
        `Date: ${new Date().toUTCString()}`,
        "MIME-Version: 1.0"
    ];
    let mime;

    if (text && html) {
        const boundary = `aicee_${crypto.randomBytes(18).toString("hex")}`;
        headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
        mime = [
            headers.join("\r\n"),
            "",
            `--${boundary}`,
            'Content-Type: text/plain; charset="UTF-8"',
            "Content-Transfer-Encoding: base64",
            "",
            wrapBase64(text),
            `--${boundary}`,
            'Content-Type: text/html; charset="UTF-8"',
            "Content-Transfer-Encoding: base64",
            "",
            wrapBase64(html),
            `--${boundary}--`,
            ""
        ].join("\r\n");
    } else if (html) {
        headers.push('Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: base64");
        mime = `${headers.join("\r\n")}\r\n\r\n${wrapBase64(html)}\r\n`;
    } else {
        headers.push('Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64");
        mime = `${headers.join("\r\n")}\r\n\r\n${wrapBase64(text)}\r\n`;
    }

    return Buffer.from(mime, "utf8").toString("base64url");
}

function createOAuthClient(env) {
    const clientId = String(env.GMAIL_CLIENT_ID || "").trim();
    const clientSecret = String(env.GMAIL_CLIENT_SECRET || "").trim();
    const refreshToken = String(env.GMAIL_REFRESH_TOKEN || "").trim();
    if (!clientId || !clientSecret || !refreshToken) {
        throw new EmailDeliveryError("Gmail API email is not configured.");
    }

    let OAuth2Client;
    try {
        ({ OAuth2Client } = require("google-auth-library"));
    } catch {
        throw new EmailDeliveryError("Gmail API authentication is unavailable in this server runtime.");
    }

    const oauthClient = new OAuth2Client(clientId, clientSecret);
    oauthClient.setCredentials({ refresh_token: refreshToken });
    return oauthClient;
}

async function sendTransactionalEmail(
    { to, subject, text, html, idempotencyKey },
    { env = process.env, fetchImpl = globalThis.fetch, oauthClientFactory = createOAuthClient } = {}
) {
    validateSendRequest({ to, subject, text, html, idempotencyKey });

    const sender = String(env.GMAIL_SENDER || "").trim();
    if (!sender) throw new EmailDeliveryError("Gmail API email is not configured.");
    if (typeof fetchImpl !== "function") {
        throw new EmailDeliveryError("Gmail API email is unavailable in this server runtime.");
    }

    const oauthClient = oauthClientFactory(env);
    let accessToken;
    try {
        const tokenResponse = await oauthClient.getAccessToken();
        accessToken = typeof tokenResponse === "string" ? tokenResponse : tokenResponse?.token;
    } catch {
        throw new EmailDeliveryError("Gmail API authorization failed.");
    }
    if (!accessToken) throw new EmailDeliveryError("Gmail API authorization failed.");

    const raw = createRawGmailMessage({
        to,
        subject,
        text,
        html,
        sender,
        fromName: String(env.GMAIL_FROM_NAME || "AIcee")
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
        const response = await fetchImpl(GMAIL_SEND_ENDPOINT, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json"
            },
            signal: controller.signal,
            body: JSON.stringify({ raw })
        });

        if (!response.ok) {
            throw new EmailDeliveryError(`Gmail API returned HTTP ${response.status}.`, response.status);
        }

        let result;
        try {
            result = await response.json();
        } catch {
            throw new EmailDeliveryError("Gmail API returned an unreadable response.");
        }
        if (!result || typeof result.id !== "string" || !result.id) {
            throw new EmailDeliveryError("Gmail API returned no message ID.");
        }
        return { id: result.id };
    } catch (error) {
        if (error instanceof EmailDeliveryError) throw error;
        if (error?.name === "AbortError") throw new EmailDeliveryError("Gmail API request timed out.");
        throw new EmailDeliveryError("Gmail API request failed.");
    } finally {
        clearTimeout(timeout);
    }
}

async function checkEmailAuthorization(env = process.env) {
    if (!String(env.GMAIL_SENDER || "").trim() || !env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET || !env.GMAIL_REFRESH_TOKEN) {
        return "Not configured";
    }
    try {
        const client = createOAuthClient(env);
        const result = await client.getAccessToken();
        return (typeof result === "string" ? result : result?.token) ? "OAuth authorized" : "OAuth unavailable";
    } catch {
        return "OAuth unavailable";
    }
}

module.exports = {
    EmailDeliveryError,
    GMAIL_SEND_SCOPE,
    createRawGmailMessage,
    sendTransactionalEmail,
    checkEmailAuthorization
};
