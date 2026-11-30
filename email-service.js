const RESEND_ENDPOINT = "https://api.resend.com/emails";
const REQUEST_TIMEOUT_MS = 10_000;

class EmailDeliveryError extends Error {
    constructor(message, statusCode = null) {
        super(message);
        this.name = "EmailDeliveryError";
        this.statusCode = statusCode;
    }
}

function validateSendRequest({ to, subject, text, html, idempotencyKey }) {
    if (typeof to !== "string" || !to.trim() || to.length > 254) {
        throw new TypeError("A single valid recipient email is required.");
    }
    if (typeof subject !== "string" || !subject.trim() || subject.length > 200) {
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

async function sendTransactionalEmail(
    { to, subject, text, html, idempotencyKey },
    { env = process.env, fetchImpl = globalThis.fetch } = {}
) {
    validateSendRequest({ to, subject, text, html, idempotencyKey });

    const apiKey = String(env.RESEND_API_KEY || "").trim();
    const from = String(env.RESEND_FROM || "").trim();

    if (!apiKey || !from) {
        throw new EmailDeliveryError("Transactional email is not configured.");
    }
    if (typeof fetchImpl !== "function") {
        throw new EmailDeliveryError("Transactional email is unavailable in this server runtime.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const headers = {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
    };
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    try {
        const response = await fetchImpl(RESEND_ENDPOINT, {
            method: "POST",
            headers,
            signal: controller.signal,
            body: JSON.stringify({
                from,
                to: [to.trim()],
                subject: subject.trim(),
                ...(text ? { text } : {}),
                ...(html ? { html } : {})
            })
        });

        if (!response.ok) {
            throw new EmailDeliveryError(
                `Transactional email provider returned HTTP ${response.status}.`,
                response.status
            );
        }

        let result;
        try {
            result = await response.json();
        } catch {
            throw new EmailDeliveryError("Transactional email provider returned an unreadable response.");
        }

        if (!result || typeof result.id !== "string" || !result.id) {
            throw new EmailDeliveryError("Transactional email provider returned no message ID.");
        }

        return { id: result.id };
    } catch (error) {
        if (error instanceof EmailDeliveryError) throw error;
        if (error?.name === "AbortError") {
            throw new EmailDeliveryError("Transactional email request timed out.");
        }
        throw new EmailDeliveryError("Transactional email request failed.");
    } finally {
        clearTimeout(timeout);
    }
}

module.exports = {
    EmailDeliveryError,
    sendTransactionalEmail
};
