const assert = require("node:assert/strict");
const test = require("node:test");
const { EmailDeliveryError, sendTransactionalEmail } = require("./email-service");

const env = {
    GMAIL_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
    GMAIL_CLIENT_SECRET: "test-only-client-secret",
    GMAIL_REFRESH_TOKEN: "test-only-refresh-token",
    GMAIL_SENDER: "aicee-sender@gmail.com"
};

function oauthClientFactory() {
    return { getAccessToken: async () => ({ token: "test-access-token" }) };
}

test("requires Gmail sender and OAuth configuration without exposing secrets", async () => {
    await assert.rejects(
        sendTransactionalEmail({ to: "student@example.test", subject: "Reset", text: "Link" }, {
            env: {},
            oauthClientFactory: () => { throw new Error("OAuth should not run"); },
            fetchImpl: async () => { throw new Error("fetch should not run"); }
        }),
        error => error instanceof EmailDeliveryError
            && error.message === "Gmail API email is not configured."
            && !error.message.includes(env.GMAIL_REFRESH_TOKEN)
    );
});

test("sends a text-and-HTML message with a server-side Gmail access token", async () => {
    let captured;
    const result = await sendTransactionalEmail({
        to: "student@example.test",
        subject: "Password reset",
        text: "Use the one-time link.",
        html: "<p>Use the one-time link.</p>",
        idempotencyKey: "password-reset/123"
    }, {
        env,
        oauthClientFactory,
        fetchImpl: async (url, options) => {
            captured = { url, options };
            return new Response(JSON.stringify({ id: "gmail_message_1" }), { status: 200 });
        }
    });

    assert.deepEqual(result, { id: "gmail_message_1" });
    assert.equal(captured.url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    assert.equal(captured.options.method, "POST");
    assert.equal(captured.options.headers.Authorization, "Bearer test-access-token");
    assert.equal(captured.options.headers["Idempotency-Key"], undefined);

    const { raw } = JSON.parse(captured.options.body);
    const mime = Buffer.from(raw, "base64url").toString("utf8");
    assert.match(mime, /From: AIcee <aicee-sender@gmail\.com>/);
    assert.match(mime, /To: student@example\.test/);
    assert.match(mime, /Subject: Password reset/);
    assert.match(mime, /multipart\/alternative/);
    const encodedParts = [...mime.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)(?=\r\n--)/g)];
    assert.equal(encodedParts.length, 2);
    assert.equal(Buffer.from(encodedParts[0][1].replace(/\s/g, ""), "base64").toString("utf8"), "Use the one-time link.");
    assert.equal(Buffer.from(encodedParts[1][1].replace(/\s/g, ""), "base64").toString("utf8"), "<p>Use the one-time link.</p>");
});

test("does not surface Google API response bodies or credentials on errors", async () => {
    await assert.rejects(
        sendTransactionalEmail({ to: "student@example.test", subject: "Reset", text: "Link" }, {
            env,
            oauthClientFactory,
            fetchImpl: async () => new Response(
                JSON.stringify({ error: `bad token ${env.GMAIL_REFRESH_TOKEN}` }),
                { status: 401 }
            )
        }),
        error => error instanceof EmailDeliveryError
            && error.statusCode === 401
            && !error.message.includes(env.GMAIL_REFRESH_TOKEN)
            && !error.message.includes(env.GMAIL_CLIENT_SECRET)
    );
});

test("rejects missing email content and header injection", async () => {
    await assert.rejects(
        sendTransactionalEmail({ to: "student@example.test", subject: "Reset" }, { env }),
        TypeError
    );
    await assert.rejects(
        sendTransactionalEmail({ to: "student@example.test\r\nBcc: attacker@example.test", subject: "Reset", text: "Link" }, { env }),
        TypeError
    );
});
