const assert = require("node:assert/strict");
const test = require("node:test");
const {
    generateOneTimeToken,
    hashOneTimeToken,
    oneTimeTokenMatches
} = require("./one-time-tokens");

test("generates high-entropy URL-safe one-time tokens", () => {
    const token = generateOneTimeToken();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(token, generateOneTimeToken());
});

test("hashes tokens and compares candidates without storing plaintext", () => {
    const token = generateOneTimeToken();
    const digest = hashOneTimeToken(token);
    assert.equal(Buffer.isBuffer(digest), true);
    assert.equal(digest.length, 32);
    assert.equal(oneTimeTokenMatches(token, digest), true);
    assert.equal(oneTimeTokenMatches(generateOneTimeToken(), digest), false);
    assert.equal(oneTimeTokenMatches("invalid", digest), false);
});

test("rejects malformed tokens when making a stored hash", () => {
    assert.throws(() => hashOneTimeToken("short"), TypeError);
});
