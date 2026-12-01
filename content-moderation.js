"use strict";

const CONFUSABLES = new Map(Object.entries({
    "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "х": "x", "у": "y", "і": "i",
    "α": "a", "β": "b", "ε": "e", "ι": "i", "κ": "k", "μ": "m", "ν": "n", "ο": "o", "ρ": "p", "τ": "t", "χ": "x"
}));

const DEFAULT_TERMS = [
    "fuck", "fucking", "motherfucker", "shit", "bitch", "asshole", "bastard",
    "putangina", "putang ina", "tangina", "tang ina", "gago", "bobo", "tanga",
    "vete a la mierda", "hijo de puta", "mierda", "씨발", "좆까", "死ね", "くそ"
];

const ACADEMIC_CONTEXT = /\b(meaning|definition|define|quoted?|historical|linguistic|academic|research|vocabulary|word|term|translation|translate|explain|study)\b/i;
const SAFE_WARNING = "Please keep your language respectful. AICEE is a learning environment where everyone should feel safe. Kindly revise your message before continuing.";
const ARENA_WARNING = "Debate the idea, not the person. Please revise your argument and maintain respectful communication.";

class ModerationUnavailableError extends Error {
    constructor() {
        super("Content safety checks are temporarily unavailable. Please try again shortly.");
        this.name = "ModerationUnavailableError";
        this.code = "MODERATION_UNAVAILABLE";
    }
}

function normalizeText(value) {
    return String(value || "")
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
        .replace(/[а-ео-рсхуіαβεικμνορτχ]/gu, character => CONFUSABLES.get(character) || character)
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .replace(/([\p{L}])\1{2,}/gu, "$1$1");
}

function findLocalTerms(text, extraTerms = []) {
    const normalized = normalizeText(text).replace(/[013@$!]/g, character => ({ "0": "o", "1": "i", "3": "e", "@": "a", "$": "s", "!": "i" })[character]);
    if (ACADEMIC_CONTEXT.test(normalized)) return [];
    const compact = normalized.replace(/([\p{L}])\1+/gu, "$1").replace(/[^\p{L}\p{N}]/gu, "");
    const words = new Set((normalized.match(/[\p{L}\p{N}]+/gu) || []).map(word => word.replace(/([\p{L}])\1+/gu, "$1")));
    const terms = [...DEFAULT_TERMS, ...extraTerms].map(term => normalizeText(term).replace(/([\p{L}])\1+/gu, "$1")).filter(Boolean);
    return [...new Set(terms.filter(term => {
        const termWords = term.match(/[\p{L}\p{N}]+/gu) || [];
        if (termWords.length === 1) return words.has(termWords[0]) || compact.includes(termWords[0]);
        const compactTerm = term.replace(/[^\p{L}\p{N}]/gu, "");
        return compactTerm.length >= 5 && compact.includes(compactTerm);
    }))];
}

function moderationCategories(result) {
    const categories = result?.categories || {};
    const scores = result?.category_scores || {};
    const flagged = Object.keys(categories).filter(name => categories[name] === true);
    const scored = Object.keys(scores).filter(name => Number(scores[name]) >= 0.85);
    return [...new Set([...flagged, ...scored])];
}

function makeWarning(source) {
    return String(source || "").startsWith("arena") ? ARENA_WARNING : SAFE_WARNING;
}

async function recordEvent(db, entry) {
    if (!db?.query) return;
    const excerpt = entry.flagged && entry.reviewable
        ? String(entry.text || "").replace(/[\u0000-\u001F\u007F]/g, " ").slice(0, 240)
        : null;
    try {
        await db.query(`INSERT INTO content_moderation_events
            (user_id, source, direction, categories_json, action, content_excerpt, target_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)`, [
            Number.isSafeInteger(Number(entry.userId)) ? Number(entry.userId) : null,
            String(entry.source || "platform").slice(0, 64),
            entry.direction === "output" ? "output" : "input",
            JSON.stringify(entry.categories || []),
            entry.action,
            excerpt,
            Number.isSafeInteger(Number(entry.targetId)) ? Number(entry.targetId) : null
        ]);
    } catch {
        // Moderation remains enforced if the optional audit migration has not yet been applied.
    }
}

async function moderateText({ client, db, text, imageDataUrls = [], source, userId, direction = "input", reviewable = false, targetId = null, extraTerms = [] }) {
    const original = String(text || "").trim();
    if (!original) return { allowed: true, categories: [], flagged: false };

    const localTerms = findLocalTerms(original, extraTerms);
    let providerResult;
    try {
        if (!client?.moderations?.create) throw new ModerationUnavailableError();
        const input = [
            { type: "text", text: original },
            ...imageDataUrls.filter(url => typeof url === "string" && /^data:image\/(png|jpeg|webp);base64,/i.test(url))
                .slice(0, 4)
                .map(url => ({ type: "image_url", image_url: { url } }))
        ];
        const response = await client.moderations.create({ model: "omni-moderation-latest", input: input.length === 1 ? original : input });
        providerResult = response?.results?.[0];
        if (!providerResult) throw new Error("The moderation provider returned no result.");
    } catch (error) {
        await recordEvent(db, { userId, source, direction, action: "unavailable", text: original, flagged: false, targetId });
        if (localTerms.length) {
            await recordEvent(db, { userId, source, direction, action: "blocked", text: original, flagged: true, categories: ["profanity"], reviewable, targetId });
            return { allowed: false, flagged: true, categories: ["profanity"], warning: makeWarning(source) };
        }
        throw error instanceof ModerationUnavailableError ? error : new ModerationUnavailableError();
    }

    const categories = moderationCategories(providerResult);
    const providerFlagged = providerResult.flagged === true && categories.length > 0;
    const flagged = providerFlagged || localTerms.length > 0;
    const combinedCategories = [...new Set([...categories, ...(localTerms.length ? ["profanity"] : [])])];
    await recordEvent(db, {
        userId, source, direction, action: flagged ? "blocked" : "allowed", text: original,
        flagged, categories: combinedCategories, reviewable, targetId
    });
    return {
        allowed: !flagged,
        flagged,
        categories: combinedCategories,
        warning: flagged ? makeWarning(source) : undefined
    };
}

function collectModeratedFields(value, key = "", found = []) {
    const eligible = /^(message|content|text|body|description|bio|prompt|instructions|highlight|details|comment|title|name|question|choice|label)$/i;
    if (typeof value === "string") {
        if (eligible.test(key) && value.trim()) found.push({ key, text: value });
        return found;
    }
    if (Array.isArray(value)) {
        for (const item of value) collectModeratedFields(item, key, found);
        return found;
    }
    if (value && typeof value === "object") {
        for (const [childKey, childValue] of Object.entries(value)) collectModeratedFields(childValue, childKey, found);
    }
    return found;
}

module.exports = {
    ARENA_WARNING,
    SAFE_WARNING,
    ModerationUnavailableError,
    collectModeratedFields,
    findLocalTerms,
    makeWarning,
    moderateText,
    normalizeText
};
