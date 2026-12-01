const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeEvaluation, tierForPoints, validateStudentArgument } = require("./arena-core");

test("evaluation clamps each AI score to the rubric and totals on the server", () => {
    const result = normalizeEvaluation({
        criteria: { clarity: 99, evidence: 18.4, reasoning: -8, rebuttal: 12, respect: 50, total: 9999 },
        strengths: ["Clear claim"], improvements: ["Add a source"], summary: "Good effort"
    });
    assert.deepEqual(result.criteria, { clarity: 25, evidence: 18, reasoning: 0, rebuttal: 12, respect: 10 });
    assert.equal(result.score, 65);
    assert.equal(Object.hasOwn(result, "total"), false);
});

test("rank thresholds select configured Arena tier", () => {
    assert.equal(tierForPoints(0).name, "Novice");
    assert.equal(tierForPoints(250).name, "Challenger");
    assert.equal(tierForPoints(750).name, "Strategist");
    assert.equal(tierForPoints(1600).name, "Scholar");
    assert.equal(tierForPoints(3000).name, "Master Debater");
});

test("argument checks reject missing, too short, too long, and repetitive submissions", () => {
    assert.equal(validateStudentArgument("").ok, false);
    assert.equal(validateStudentArgument("too short").ok, false);
    assert.equal(validateStudentArgument("x".repeat(2501)).ok, false);
    assert.equal(validateStudentArgument("same ".repeat(30)).ok, false);
    assert.equal(validateStudentArgument("Students should learn coding because it helps them solve problems and understand the digital tools they already use.").ok, true);
});
