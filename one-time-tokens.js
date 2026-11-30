const crypto = require("node:crypto");

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function generateOneTimeToken() {
    return crypto.randomBytes(TOKEN_BYTES).toString("base64url");
}

function hashOneTimeToken(token) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
        throw new TypeError("One-time token format is invalid.");
    }
    return crypto.createHash("sha256").update(token, "ascii").digest();
}

function oneTimeTokenMatches(token, storedHash) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return false;
    if (!Buffer.isBuffer(storedHash) || storedHash.length !== 32) return false;
    const candidateHash = crypto.createHash("sha256").update(token, "ascii").digest();
    return crypto.timingSafeEqual(candidateHash, storedHash);
}

module.exports = {
    generateOneTimeToken,
    hashOneTimeToken,
    oneTimeTokenMatches
};
