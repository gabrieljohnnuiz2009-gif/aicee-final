const assert = require("node:assert/strict");
const test = require("node:test");
const { EmailDeliveryError, sendTransactionalEmail } = require("./email-service");

const env = {
    RESEND_API_KEY: "test-only-resend-key",
    RESEND_FROM: "AIcee <noreply@example.test>"
};

test("requires Resend configuration without exposing secret values", async () => {
    await assert.rejects(
        sendTransactionalEmail({ to: "student@example.test", subject: "Reset", text: "Link" }, {
            env: {},
            fetchImpl: async () => { throw new Error("fetch must not run"); }
        }),
        error => error instanceof EmailDeliveryError
            && error.message === "Transactional email is not configured."
            && !error.message.includes(env.RESEND_API_KEY)
    );
});

test("sends through Resend with server-only credentials and an idempotency key", async () => {
    let captured;
    const result = await sendTransactionalEmail({
        to: "student@example.test",
        subject: "Password reset",
        text: "Use the one-time link.",
        html: "<p>Use the one-time link.</p>",
        idempotencyKey: "password-reset/123"
    }, {
        env,
        fetchImpl: async (url, options) => {
            captured = { url, options };
            return new Response(JSON.stringify({ id: "email_test_1" }), { status: 200 });
        }
    });

    assert.deepEqual(result, { id: "email_test_1" });
    assert.equal(captured.url, "https://api.resend.com/emails");
    assert.equal(captured.options.method, "POST");
    assert.equal(captured.options.headers.Authorization, `Bearer ${env.RESEND_API_KEY}`);
    assert.equal(captured.options.headers["Idempotency-Key"], "password-reset/123");
    assert.deepEqual(JSON.parse(captured.options.body), {
        from: env.RESEND_FROM,
        to: ["student@example.test"],
        subject: "Password reset",
        text: "Use the one-time link.",
        html: "<p>Use the one-time link.</p>"
    });
});

test("does not surface provider response bodies on errors", async () => {
    await assert.rejects(
        sendTransactionalEmail({ to: "student@example.test", subject: "Reset", text: "Link" }, {
            env,
            fetchImpl: async () => new Response(
                JSON.stringify({ message: `bad key ${env.RESEND_API_KEY}` }),
                { status: 401 }
            )
        }),
        error => error instanceof EmailDeliveryError
            && error.statusCode === 401
            && !error.message.includes(env.RESEND_API_KEY)
    );
});

test("rejects missing email content", async () => {
    await assert.rejects(
        sendTransactionalEmail({ to: "student@example.test", subject: "Reset" }, { env }),
        TypeError
    );
});
