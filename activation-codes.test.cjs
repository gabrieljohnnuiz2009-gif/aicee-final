const assert = require("node:assert/strict");
const test = require("node:test");
const {
    ACTIVATION_CODE_LENGTH,
    activationCodeMatches,
    generateActivationCode,
    hashActivationCode,
    normalizeActivationCode
} = require("./activation-codes");

test("generates printable codes with the expected grouping and length", () => {
    const code = generateActivationCode();
    const raw = code.replace(/-/g, "");
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/);
    assert.equal(raw.length, ACTIVATION_CODE_LENGTH);
});

test("normalizes case and separators for class-card entry", () => {
    const code = generateActivationCode();
    assert.equal(normalizeActivationCode(`  ${code.toLowerCase()}  `), code.replace(/-/g, ""));
});

test("stores only a digest and compares it in constant time", () => {
    const code = generateActivationCode();
    const digest = hashActivationCode(code);
    assert.equal(Buffer.isBuffer(digest), true);
    assert.equal(digest.length, 32);
    assert.equal(activationCodeMatches(code.toLowerCase(), digest), true);
    assert.equal(activationCodeMatches(generateActivationCode(), digest), false);
    assert.equal(activationCodeMatches("BAD-CODE", digest), false);
});

test("rejects unsupported or malformed characters", () => {
    assert.equal(normalizeActivationCode("0OIL-0000-0000-0000"), null);
    assert.throws(() => hashActivationCode("short"), TypeError);
});
