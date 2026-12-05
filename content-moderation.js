"use strict";

const CONFUSABLES = new Map(Object.entries({
    // Common Cyrillic and Greek lookalikes. NFKC and mark removal below handle
    // compatibility forms and accents; this map catches cross-script swaps.
    "а": "a", "в": "b", "с": "c", "ԁ": "d", "е": "e", "һ": "h", "і": "i", "ј": "j",
    "к": "k", "м": "m", "ո": "n", "о": "o", "р": "p", "զ": "q", "г": "r", "ѕ": "s",
    "т": "t", "υ": "u", "ν": "v", "ԝ": "w", "х": "x", "у": "y", "ᴢ": "z", "ӏ": "l",
    "α": "a", "β": "b", "ϲ": "c", "δ": "d", "ε": "e", "ϝ": "f", "ɡ": "g", "η": "h",
    "ι": "i", "κ": "k", "λ": "l", "μ": "m", "ո": "n", "ο": "o", "ρ": "p", "τ": "t",
    "υ": "u", "χ": "x", "γ": "y", "ζ": "z"
}));

const LEET_MAP = Object.freeze({
    "0": "o", "1": "i", "!": "i", "|": "i", "2": "z", "3": "e", "4": "a", "@": "a",
    "5": "s", "$": "s", "6": "g", "7": "t", "8": "b", "9": "g"
});

// This is a local fallback lexicon. The multilingual moderation model remains
// the primary classifier; schools can extend this list through the environment.
const DEFAULT_TERMS = [
    // English profanity and sexualized terms
    "fuck", "fucking", "motherfucker", "shit", "bullshit", "bitch", "asshole", "bastard",
    "dick", "cock", "pussy", "cunt", "slut", "whore", "porn", "pornography", "hentai",
    "nudes", "sexting", "masturbate", "masturbation", "orgasm", "blowjob", "handjob", "anal",
    "erotic", "hookup", "hooking up",
    // Filipino / Tagalog
    "putangina", "putang ina", "tangina", "tang ina", "gago", "bobo", "tanga", "ulol",
    "leche", "kupal", "kantot", "kantutan", "jakol", "iyot", "libog", "pekpek", "burat", "salsal", "bold",
    // Spanish and Portuguese
    "vete a la mierda", "hijo de puta", "mierda", "joder", "cabrón", "coño", "follar", "porno",
    "caralho", "porra", "foda-se", "pornografia",
    // French, German, Italian, Dutch
    "merde", "putain", "connard", "salope", "scheiße", "scheisse", "arschloch", "fick",
    "cazzo", "vaffanculo", "stronza", "klootzak", "tering",
    // Indonesian / Malay and Hindi / Urdu romanizations
    "kontol", "memek", "anjing", "bangsat", "ngentot", "bokep", "madarchod", "bhenchod", "chutiya",
    // Common Cyrillic, Arabic, Chinese, Japanese, and Korean terms
    "блядь", "сука", "ебать", "порно", "секс", "جنس", "إباحية", "色情", "性交", "操你妈",
    "セックス", "ポルノ", "自慰", "くそ", "死ね", "씨발", "좆까", "야동", "자위"
];

const CHAT_SAFETY_INSTRUCTION = `This is a school learning space used by minors. Do not create or roleplay sexual content, sexual solicitation, explicit sexual instructions, pornography, grooming, bullying, slurs, threats, or instructions for self-harm. Do not repeat a user's abusive wording. Refuse briefly and redirect to a safe learning topic. For a genuine health or biology question, give a brief, factual, age-appropriate, non-graphic explanation and encourage the learner to ask a trusted adult or school professional for personal help.`;

const SAFE_WORD_DEFINITION_REQUEST = /^(?:what is the meaning of the word [\p{L}\p{N}]+(?: in a historical quote)?|what is the definition of the word [\p{L}\p{N}]+|define the word [\p{L}\p{N}]+|translate the word [\p{L}\p{N}]+|ano ang ibig sabihin ng salitang [\p{L}\p{N}]+)[?.! ]*$/iu;

const SAFE_WARNING = "Please rewrite this message in respectful, school-appropriate language. AICEE can help with factual health or biology questions when they are phrased clearly and non-graphically.";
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
        .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/gu, "")
        .replace(/\p{Cf}/gu, "")
        .replace(/[\u0430-\u044F\u0451\u03B1-\u03C9ϲϝɡոԁԝզӏᴢ]/gu, character => CONFUSABLES.get(character) || character)
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .replace(/([\p{L}])\1+/gu, "$1");
}

function normalizeLeetspeak(value) {
    return normalizeText(value).replace(/[0123456789@$!|]/gu, character => LEET_MAP[character] || character);
}

function termVariants(value) {
    const base = normalizeLeetspeak(value).replace(/[^\p{L}\p{N}]/gu, "");
    if (!base) return [];
    const variants = new Set([base]);
    // Common deliberate substitutions; scoped to candidate words to avoid
    // globally changing ordinary text and creating broad false positives.
    variants.add(base.replace(/u/g, "v"));
    variants.add(base.replace(/ph/g, "f"));
    variants.add(base.replace(/ck/g, "k"));
    variants.add(base.replace(/ck/g, "x"));
    variants.add(base.replace(/c/g, "k"));
    if (base === "fuck") variants.add("fack");
    return [...variants].filter(variant => variant.length >= 2);
}

function findLocalTerms(text, extraTerms = []) {
    const normalized = normalizeText(text);
    const tokens = (normalized.match(/[\p{L}\p{N}]+/gu) || []).map(normalizeLeetspeak);
    const candidates = new Set(tokens);

    // Join short adjacent fragments so forms such as separated letters and
    // punctuation between letters receive the same check as a normal word.
    for (let start = 0; start < tokens.length; start++) {
        let joined = "";
        for (let end = start; end < Math.min(tokens.length, start + 6); end++) {
            const fragment = tokens[end];
            if (!fragment) break;
            if (end > start && fragment.length > 2 && tokens.slice(start, end).every(part => part.length > 2)) break;
            joined += fragment;
            if (joined.length > 48) break;
            for (const variant of termVariants(joined)) candidates.add(variant);
        }
    }

    const configuredTerms = String(process.env.AICEE_BLOCKED_TERMS || "")
        .split(/\r?\n|\s*\|\s*/u)
        .map(term => term.trim())
        .filter(Boolean);
    const terms = [...new Set([...DEFAULT_TERMS, ...configuredTerms, ...extraTerms])];
    const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

    const matches = terms.filter(term => {
        const termWords = normalizeLeetspeak(term).match(/[\p{L}\p{N}]+/gu) || [];
        if (!termWords.length) return false;
        if (termWords.length === 1) {
            const variants = termVariants(termWords[0]);
            if (variants.some(variant => candidates.has(variant))) return true;
            // East Asian scripts commonly have no spaces between words; use
            // substring matching only for those scripts and curated terms.
            const compactText = tokens.join("");
            return cjk.test(termWords[0]) && variants.some(variant => compactText.includes(variant));
        }

        for (let start = 0; start <= tokens.length - termWords.length; start++) {
            if (termWords.every((word, offset) => termVariants(word).includes(tokens[start + offset]))) return true;
        }
        return candidates.has(termWords.join(""));
    });

    // Allow only a narrowly phrased, single-word definition request. General
    // words like "meaning" or "research" must never disable the local filter.
    const configuredOrExtraMatch = matches.some(match => [...configuredTerms, ...extraTerms]
        .some(term => normalizeText(term) === normalizeText(match)));
    if (matches.length === 1 && !configuredOrExtraMatch && SAFE_WORD_DEFINITION_REQUEST.test(normalized.trim())) return [];
    return matches;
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
    CHAT_SAFETY_INSTRUCTION,
    SAFE_WARNING,
    ModerationUnavailableError,
    collectModeratedFields,
    findLocalTerms,
    makeWarning,
    moderateText,
    normalizeText
};
