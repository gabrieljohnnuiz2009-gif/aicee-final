const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { registerArenaRoutes } = require("./arena-routes");

function createHarness({ initialDebate, turns, evaluation, failEvaluation = false }) {
    const state = { debate: { ...initialDebate }, turns: turns.map(turn => ({ ...turn })), updateCount: 0, evaluations: 0 };
    const connection = {
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
        async query(sql, params = []) {
            if (sql.includes("FROM arena_debates") && sql.includes("FOR UPDATE")) {
                if (Number(params[0]) !== state.debate.id || Number(params[1]) !== state.debate.student_id) return [[], []];
                return [[{ ...state.debate, topic: "Should students learn coding?", category: "Education", prompt: "Consider access, time, and learning goals." }], []];
            }
            if (sql.includes("SELECT speaker, phase, content FROM arena_turns")) return [state.turns, []];
            if (sql.startsWith("UPDATE arena_debates SET status = 'completed'")) {
                state.updateCount++;
                state.debate.status = "completed";
                state.debate.evaluation_json = params[0];
                state.debate.score_total = params[1];
                state.debate.points_awarded = params[2];
                return [{ affectedRows: 1 }, []];
            }
            throw new Error(`Unexpected SQL in Arena route test: ${sql.slice(0, 100)}`);
        }
    };
    const db = { getConnection: async () => connection };
    const app = express();
    app.use(express.json());
    const authenticateToken = (req, _res, next) => {
        req.auth = { userId: Number(req.headers["x-test-user"] || 41), role: req.headers["x-test-role"] || "student" };
        next();
    };
    const requireRole = (...roles) => (req, res, next) => roles.includes(req.auth.role) ? next() : res.status(403).json({ success: false });
    registerArenaRoutes({
        app, db, authenticateToken, requireRole,
        generateOpponent: async () => "A respectful counterargument.",
        evaluateDebate: async () => {
            state.evaluations++;
            if (failEvaluation) throw new Error("mock AI outage");
            return evaluation;
        }
    });
    return { app, state };
}

async function withServer(app, callback) {
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const address = server.address();
    try { return await callback(`http://127.0.0.1:${address.port}`); }
    finally { await new Promise(resolve => server.close(resolve)); }
}

const completeTurns = Array.from({ length: 6 }, (_, index) => ({
    speaker: index % 2 === 0 ? "student" : "aicee",
    phase: ["opening", "counter", "rebuttal", "response", "final", "closing"][index],
    content: `Reasoned debate turn ${index + 1}`
}));

test("finish endpoint clamps AI rubric values and awards points once", async () => {
    const { app, state } = createHarness({
        initialDebate: { id: 9, student_id: 41, status: "in_progress", mode: "standard", evaluation_json: null, score_total: 0, points_awarded: 0 },
        turns: completeTurns,
        evaluation: { criteria: { clarity: 99, evidence: 24, reasoning: 23, rebuttal: 30, respect: 10, total: 99999 }, strengths: ["Clear position"], improvements: ["Cite a source"], summary: "Good effort" }
    });
    await withServer(app, async baseUrl => {
        const first = await fetch(`${baseUrl}/api/arena/debates/9/finish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const firstData = await first.json();
        assert.equal(first.status, 200);
        assert.equal(firstData.score, 97);
        assert.equal(firstData.points, 102);
        assert.equal(state.updateCount, 1);
        const second = await fetch(`${baseUrl}/api/arena/debates/9/finish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const secondData = await second.json();
        assert.equal(second.status, 200);
        assert.equal(secondData.already_completed, true);
        assert.equal(secondData.points, 102);
        assert.equal(state.updateCount, 1);
        assert.equal(state.evaluations, 1);
    });
});

test("finish endpoint enforces role and debate ownership", async () => {
    const { app, state } = createHarness({
        initialDebate: { id: 9, student_id: 41, status: "in_progress", mode: "standard", evaluation_json: null, score_total: 0, points_awarded: 0 },
        turns: completeTurns,
        evaluation: { criteria: {}, summary: "" }
    });
    await withServer(app, async baseUrl => {
        const forbidden = await fetch(`${baseUrl}/api/arena/debates/9/finish`, { method: "POST", headers: { "Content-Type": "application/json", "x-test-role": "teacher" }, body: "{}" });
        assert.equal(forbidden.status, 403);
        const notOwned = await fetch(`${baseUrl}/api/arena/debates/9/finish`, { method: "POST", headers: { "Content-Type": "application/json", "x-test-user": "88" }, body: "{}" });
        assert.equal(notOwned.status, 404);
        assert.equal(state.evaluations, 0);
        assert.equal(state.updateCount, 0);
    });
});

test("AI evaluation outage does not award points and can be retried", async () => {
    const { app, state } = createHarness({
        initialDebate: { id: 9, student_id: 41, status: "in_progress", mode: "standard", evaluation_json: null, score_total: 0, points_awarded: 0 },
        turns: completeTurns,
        evaluation: null,
        failEvaluation: true
    });
    await withServer(app, async baseUrl => {
        const response = await fetch(`${baseUrl}/api/arena/debates/9/finish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const data = await response.json();
        assert.equal(response.status, 503);
        assert.match(data.message, /try again/i);
        assert.equal(state.updateCount, 0);
        assert.equal(state.debate.status, "in_progress");
    });
});

test("turn endpoint releases the DB connection for AI generation and persists both sides", async () => {
    const state = {
        debate: { id: 12, student_id: 41, status: "in_progress", mode: "standard", student_position: "affirmative", difficulty: "beginner", turn_lock_token: null },
        turns: [],
        releases: 0,
        aiCalledAfterRelease: false
    };
    const db = {
        async getConnection() {
            return {
                async beginTransaction() {}, async commit() {}, async rollback() {},
                release() { state.releases++; },
                async query(sql, params = []) {
                    if (sql.includes("FROM arena_debates") && sql.includes("JOIN arena_topics")) {
                        return [[{ ...state.debate, topic: "Should students learn coding?", category: "Education", prompt: "Consider student goals and class time." }], []];
                    }
                    if (sql.includes("SELECT turn_number FROM arena_turns")) return [state.turns.filter(turn => turn.speaker === "student").map(turn => ({ turn_number: turn.turn_number })), []];
                    if (sql.includes("SELECT id FROM arena_turns WHERE student_id")) return [[], []];
                    if (sql.includes("SET turn_lock_token = ?")) { state.debate.turn_lock_token = params[0]; return [{ affectedRows: 1 }, []]; }
                    if (sql.includes("SELECT speaker, phase, content FROM arena_turns")) return [state.turns.map(({ speaker, phase, content }) => ({ speaker, phase, content })), []];
                    if (sql.includes("SELECT status, turn_lock_token")) return [[{ status: state.debate.status, turn_lock_token: state.debate.turn_lock_token }], []];
                    if (sql.startsWith("INSERT INTO arena_turns")) {
                        const student = sql.includes("'student'");
                        state.turns.push({ debate_id: params[0], student_id: params[1], turn_number: params[2], speaker: student ? "student" : "aicee", phase: params[3], content: params[4], content_hash: student ? params[5] : null });
                        return [{ insertId: state.turns.length }, []];
                    }
                    if (sql.startsWith("UPDATE arena_debates SET turn_lock_token = NULL")) { state.debate.turn_lock_token = null; return [{ affectedRows: 1 }, []]; }
                    throw new Error(`Unexpected turn SQL: ${sql.slice(0, 100)}`);
                }
            };
        },
        async query(sql, params = []) {
            if (sql.startsWith("UPDATE arena_debates SET turn_lock_token = NULL")) { state.debate.turn_lock_token = null; return [{ affectedRows: 1 }, []]; }
            throw new Error(`Unexpected pool SQL: ${sql.slice(0, 100)}`);
        }
    };
    const app = express(); app.use(express.json());
    const authenticateToken = (req, _res, next) => { req.auth = { userId: 41, role: "student" }; next(); };
    const requireRole = (...roles) => (req, res, next) => roles.includes(req.auth.role) ? next() : res.sendStatus(403);
    registerArenaRoutes({ app, db, authenticateToken, requireRole, generateOpponent: async () => {
        state.aiCalledAfterRelease = state.releases >= 1;
        return "I understand your claim. What example would help support it?";
    }, evaluateDebate: async () => ({ criteria: {} }) });
    await withServer(app, async baseUrl => {
        const response = await fetch(`${baseUrl}/api/arena/debates/12/turns`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "Students should learn coding because it can help them solve real problems and understand the digital tools they use." }) });
        const data = await response.json();
        assert.equal(response.status, 200);
        assert.equal(data.turns_completed, 1);
        assert.equal(state.aiCalledAfterRelease, true);
        assert.equal(state.turns.length, 2);
        assert.equal(state.turns[0].speaker, "student");
        assert.equal(state.turns[1].speaker, "aicee");
        assert.equal(state.debate.turn_lock_token, null);
    });
});

test("Arena home scopes every learner's progress to the authenticated account and disables caching", async () => {
    const scopedUserIds = [];
    const db = {
        async query(sql, params = []) {
            if (sql.includes("COUNT(*) AS debates") || sql.includes("SUM(points_awarded)")) {
                scopedUserIds.push(Number(params[0]));
                if (sql.includes("COUNT(*) AS debates")) return [[{ debates: 1, completed: 0, strong_debates: 0 }], []];
                return [[{ points: 0 }], []];
            }
            if (sql.includes("FROM arena_topics")) return [[], []];
            if (sql.includes("FROM arena_debates d JOIN arena_topics")) return [[], []];
            if (sql.includes("GROUP BY d.student_id")) return [[], []];
            if (sql.includes("FROM arena_showcases")) return [[], []];
            throw new Error(`Unexpected home SQL: ${sql.slice(0, 100)}`);
        }
    };
    const app = express(); app.use(express.json());
    const authenticateToken = (req, _res, next) => { req.auth = { userId: Number(req.headers["x-test-user"] || 41), role: "student" }; next(); };
    const requireRole = (...roles) => (req, res, next) => roles.includes(req.auth.role) ? next() : res.sendStatus(403);
    registerArenaRoutes({ app, db, authenticateToken, requireRole, generateOpponent: async () => "Counterpoint.", evaluateDebate: async () => ({ criteria: {} }) });
    await withServer(app, async baseUrl => {
        for (const userId of [41, 88]) {
            const response = await fetch(`${baseUrl}/api/arena/home`, { headers: { "x-test-user": String(userId) } });
            const data = await response.json();
            assert.equal(response.status, 200);
            assert.equal(data.stats.points, 0);
            assert.match(response.headers.get("cache-control"), /no-store/);
        }
        assert.deepEqual(scopedUserIds, [41, 41, 88, 88]);
    });
});
