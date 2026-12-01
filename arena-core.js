const SCORE_LIMITS = Object.freeze({
    clarity: 25,
    evidence: 25,
    reasoning: 25,
    rebuttal: 15,
    respect: 10
});

const ARENA_TIERS = Object.freeze([
    { name: "Novice", min: 0 },
    { name: "Challenger", min: 250 },
    { name: "Strategist", min: 750 },
    { name: "Scholar", min: 1600 },
    { name: "Master Debater", min: 3000 }
]);

function clampInteger(value, maximum) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0;
    return Math.min(maximum, Math.max(0, Math.round(parsed)));
}

function normalizeEvaluation(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const criteria = {};
    for (const [key, maximum] of Object.entries(SCORE_LIMITS)) {
        criteria[key] = clampInteger(source.criteria?.[key], maximum);
    }
    const score = Object.values(criteria).reduce((sum, item) => sum + item, 0);
    const list = value => Array.isArray(value)
        ? value.slice(0, 4).map(item => String(item || "").trim().slice(0, 240)).filter(Boolean)
        : [];
    return {
        criteria,
        score,
        strengths: list(source.strengths),
        improvements: list(source.improvements),
        summary: String(source.summary || "").trim().slice(0, 700)
    };
}

function tierForPoints(value) {
    const points = Math.max(0, Number(value) || 0);
    return [...ARENA_TIERS].reverse().find(tier => points >= tier.min) || ARENA_TIERS[0];
}

function validateStudentArgument(value, minimumLength = 30) {
    if (typeof value !== "string") return { ok: false, reason: "Write your argument before submitting." };
    const text = value.trim();
    if (text.length < minimumLength) return { ok: false, reason: `Add a little more reasoning (at least ${minimumLength} characters).` };
    if (text.length > 2500) return { ok: false, reason: "Keep your argument under 2,500 characters." };
    const normalized = text.toLocaleLowerCase().replace(/\s+/g, " ");
    const words = normalized.split(/\s+/).filter(Boolean);
    if (words.length >= 12 && new Set(words).size / words.length < 0.25) {
        return { ok: false, reason: "Your argument looks repetitive. Add your own reasoning and try again." };
    }
    return { ok: true, text, normalized };
}

module.exports = { SCORE_LIMITS, ARENA_TIERS, normalizeEvaluation, tierForPoints, validateStudentArgument };
