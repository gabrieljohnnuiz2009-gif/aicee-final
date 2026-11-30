const crypto = require("node:crypto");

const ACTIVATION_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const ACTIVATION_CODE_LENGTH = 16;
const MAX_UNBIASED_BYTE = 256 - (256 % ACTIVATION_CODE_ALPHABET.length);

function generateActivationCode() {
    let rawCode = "";

    while (rawCode.length < ACTIVATION_CODE_LENGTH) {
        const bytes = crypto.randomBytes(32);
        for (const byte of bytes) {
            if (byte >= MAX_UNBIASED_BYTE) continue;
            rawCode += ACTIVATION_CODE_ALPHABET[byte % ACTIVATION_CODE_ALPHABET.length];
            if (rawCode.length === ACTIVATION_CODE_LENGTH) break;
        }
    }

    return rawCode.match(/.{4}/g).join("-");
}

function normalizeActivationCode(value) {
    if (typeof value !== "string") return null;
    const normalized = value.replace(/[\s-]/g, "").toUpperCase();
    if (normalized.length !== ACTIVATION_CODE_LENGTH) return null;
    return [...normalized].every(character => ACTIVATION_CODE_ALPHABET.includes(character))
        ? normalized
        : null;
}

function hashActivationCode(value) {
    const normalized = normalizeActivationCode(value);
    if (!normalized) throw new TypeError("Activation code format is invalid.");
    return crypto.createHash("sha256").update(normalized, "ascii").digest();
}

function activationCodeMatches(value, storedHash) {
    const normalized = normalizeActivationCode(value);
    if (!normalized || !Buffer.isBuffer(storedHash) || storedHash.length !== 32) return false;
    const candidateHash = crypto.createHash("sha256").update(normalized, "ascii").digest();
    return crypto.timingSafeEqual(candidateHash, storedHash);
}

module.exports = {
    ACTIVATION_CODE_LENGTH,
    generateActivationCode,
    normalizeActivationCode,
    hashActivationCode,
    activationCodeMatches
};
