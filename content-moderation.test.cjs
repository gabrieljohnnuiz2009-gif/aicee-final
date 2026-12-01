const test = require("node:test");
const assert = require("node:assert/strict");
const { collectModeratedFields, findLocalTerms, moderateText, ModerationUnavailableError } = require("./content-moderation");

test("normalization detects separated, repeated, and confusable abusive phrases", () => {
    assert.ok(findLocalTerms("f.u.c.k y.o.u").length);
    assert.ok(findLocalTerms("putaaaang iiiiina").length);
    assert.ok(findLocalTerms("bоbо ka").length); // Cyrillic o in a mixed-script bypass attempt.
});

test("academic context can discuss a sensitive term without the local lexicon blocking it", () => {
    assert.deepEqual(findLocalTerms("What is the meaning of the word fuck in a historical quote?"), []);
});

test("moderation allows neutral text and logs no private text", async () => {
    const inserts = [];
    const result = await moderateText({
        client: { moderations: { create: async () => ({ results: [{ flagged: false, categories: {}, category_scores: {} }] }) } },
        db: { query: async (_sql, params) => inserts.push(params) },
        userId: 13, source: "ai_chat", text: "Can you explain photosynthesis?"
    });
    assert.equal(result.allowed, true);
    assert.equal(inserts[0][5], null);
});

test("moderation blocks a model-flagged message and stores only public review excerpts", async () => {
    const inserts = [];
    const result = await moderateText({
        client: { moderations: { create: async () => ({ results: [{ flagged: true, categories: { harassment: true }, category_scores: { harassment: 0.99 } }] }) } },
        db: { query: async (_sql, params) => inserts.push(params) },
        userId: 13, source: "arena_showcase", text: "A flagged public excerpt", reviewable: true
    });
    assert.equal(result.allowed, false);
    assert.equal(inserts[0][5], "A flagged public excerpt");
    assert.deepEqual(JSON.parse(inserts[0][3]), ["harassment"]);
});

test("moderation fails closed if the provider is unavailable and no local rule can decide", async () => {
    await assert.rejects(
        moderateText({ client: null, text: "Please explain this concept.", source: "ai_chat" }),
        ModerationUnavailableError
    );
});

test("request scanner selects only user-facing text fields", () => {
    assert.deepEqual(collectModeratedFields({ email: "student@example.org", password: "secret", content: "answer", nested: { description: "notes" } }).map(row => row.text), ["answer", "notes"]);
});
