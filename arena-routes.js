const crypto = require("node:crypto");
const { rateLimit } = require("express-rate-limit");
const { normalizeEvaluation, tierForPoints, validateStudentArgument } = require("./arena-core");

const CATEGORIES = new Set(["Technology", "Education", "Science", "Society", "Environment", "Ethics", "History", "Artificial Intelligence", "Critical Thinking"]);
const PHASES = ["opening", "rebuttal", "final"];
const MAX_TURNS = 3;

function safeJson(value, fallback = null) {
    if (value && typeof value === "object") return value;
    try { return JSON.parse(value); } catch { return fallback; }
}

function registerArenaRoutes({ app, db, authenticateToken, requireRole, generateOpponent, evaluateDebate, moderateContent, uploadArenaAttachments, extractArenaAttachments }) {
    // Arena responses are account-specific; never let a browser or intermediary
    // reuse them after a different student signs in on the same device.
    app.use("/api/arena", (_req, res, next) => {
        res.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
        res.set("Vary", "Authorization");
        next();
    });

    const writingLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 30,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { success: false, message: "Too many Arena requests. Please take a short break and try again." }
    });

    app.get("/api/arena/home", authenticateToken, requireRole("student"), async (req, res) => {
        try {
            const studentId = req.auth.userId;
            const [[statsRows], [pointRows], [topicRows], [recentRows], [rankRows], [feedRows]] = await Promise.all([
                db.query(`SELECT COUNT(*) AS debates, SUM(status = 'completed') AS completed,
                    SUM(status = 'completed' AND score_total >= 60) AS strong_debates
                    FROM arena_debates WHERE student_id = ?`, [studentId]),
                db.query(`SELECT COALESCE(SUM(points_awarded), 0) AS points FROM arena_debates
                    WHERE student_id = ? AND status = 'completed'`, [studentId]),
                db.query(`SELECT id, title, category, prompt, (challenge_date = UTC_DATE()) AS is_daily
                    FROM arena_topics WHERE is_active = 1 ORDER BY (challenge_date = UTC_DATE()) DESC, category, id LIMIT 16`),
                db.query(`SELECT d.id, d.mode, d.difficulty, d.student_position, d.status, d.score_total,
                    d.points_awarded, d.created_at, t.title AS topic
                    FROM arena_debates d JOIN arena_topics t ON t.id = d.topic_id
                    WHERE d.student_id = ? ORDER BY d.created_at DESC LIMIT 6`, [studentId]),
                db.query(`SELECT d.student_id, SUM(d.points_awarded) AS points
                    FROM arena_debates d JOIN users u ON u.id = d.student_id
                    WHERE d.status = 'completed' AND u.account_status = 'active'
                    GROUP BY d.student_id HAVING SUM(d.points_awarded) > 0
                    ORDER BY points DESC, d.student_id ASC LIMIT 10`),
                db.query(`SELECT s.id, s.student_id, s.selected_highlight, s.created_at,
                    t.title AS topic, d.student_position, d.score_total, d.points_awarded,
                    COUNT(r.student_id) AS reactions
                    FROM arena_showcases s JOIN arena_debates d ON d.id = s.debate_id
                    JOIN arena_topics t ON t.id = d.topic_id
                    LEFT JOIN arena_reactions r ON r.showcase_id = s.id
                    WHERE s.status = 'visible' GROUP BY s.id ORDER BY s.created_at DESC LIMIT 10`)
            ]);
            const points = Number(pointRows[0]?.points) || 0;
            const daily = topicRows.find(topic => Number(topic.is_daily) === 1) || null;
            let streak = 0;
            if (Number(statsRows[0]?.completed) > 0) {
                const [days] = await db.query(`SELECT DISTINCT DATE(completed_at) AS completed_day
                    FROM arena_debates WHERE student_id = ? AND status = 'completed'
                    ORDER BY completed_day DESC LIMIT 90`, [studentId]);
                const completed = new Set(days.map(row => new Date(row.completed_day).toISOString().slice(0, 10)));
                const today = new Date();
                const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
                const todayKey = day.toISOString().slice(0, 10);
                if (!completed.has(todayKey)) day.setUTCDate(day.getUTCDate() - 1);
                while (completed.has(day.toISOString().slice(0, 10))) {
                    streak++;
                    day.setUTCDate(day.getUTCDate() - 1);
                }
            }
            const ranked = rankRows.map((row, index) => ({
                rank: index + 1,
                name: Number(row.student_id) === studentId ? "You" : `Arena learner ${index + 1}`,
                points: Number(row.points) || 0,
                tier: tierForPoints(row.points).name,
                is_you: Number(row.student_id) === studentId
            }));
            if (!ranked.some(row => row.is_you) && points > 0) {
                const [[position]] = await db.query(`SELECT COUNT(*) + 1 AS rank_position FROM (
                    SELECT d.student_id, SUM(d.points_awarded) AS total_points
                    FROM arena_debates d JOIN users u ON u.id = d.student_id
                    WHERE d.status = 'completed' AND u.account_status = 'active'
                    GROUP BY d.student_id HAVING total_points > ?
                ) ranked_students`, [points]);
                ranked.push({ rank: Number(position.rank_position), name: "You", points, tier: tierForPoints(points).name, is_you: true });
            }
            res.json({
                success: true,
                stats: {
                    points,
                    tier: tierForPoints(points),
                    debates: Number(statsRows[0]?.debates) || 0,
                    completed: Number(statsRows[0]?.completed) || 0,
                    strong_debates: Number(statsRows[0]?.strong_debates) || 0,
                    streak
                },
                topics: topicRows.map(row => ({ ...row, is_daily: Boolean(row.is_daily) })),
                daily_challenge: daily ? { ...daily, is_daily: true } : null,
                recent: recentRows,
                leaderboard: ranked,
                community: feedRows.map(row => ({ ...row, student_id: undefined }))
            });
        } catch (error) {
            console.error("Arena home error:", error.message);
            res.status(503).json({ success: false, message: "Arena data is unavailable right now. Check that migration 002 has been applied." });
        }
    });

    app.get("/api/arena/debates/:id", authenticateToken, requireRole("student"), async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: "Invalid debate." });
        try {
            const [[debates], [turns]] = await Promise.all([
                db.query(`SELECT d.id, d.topic_id, d.mode, d.difficulty, d.student_position, d.status,
                    d.evaluation_json, d.score_total, d.points_awarded, d.created_at, d.completed_at, t.title AS topic, t.prompt
                    FROM arena_debates d JOIN arena_topics t ON t.id = d.topic_id
                    WHERE d.id = ? AND d.student_id = ? LIMIT 1`, [id, req.auth.userId]),
                db.query(`SELECT turn_number, speaker, phase, content, created_at FROM arena_turns
                    WHERE debate_id = ? AND student_id = ? ORDER BY turn_number`, [id, req.auth.userId])
            ]);
            if (!debates.length) return res.status(404).json({ success: false, message: "Debate not found." });
            const debate = debates[0];
            res.json({ success: true, debate: { ...debate, evaluation: safeJson(debate.evaluation_json) }, turns });
        } catch (error) {
            console.error("Arena debate load error:", error.message);
            res.status(503).json({ success: false, message: "Could not load this debate." });
        }
    });

    app.post("/api/arena/debates", authenticateToken, requireRole("student"), writingLimiter, async (req, res) => {
        const topicId = Number(req.body?.topic_id);
        const mode = ["standard", "quick", "daily"].includes(req.body?.mode) ? req.body.mode : null;
        const difficulty = ["beginner", "intermediate", "advanced"].includes(req.body?.difficulty) ? req.body.difficulty : null;
        const position = ["affirmative", "negative"].includes(req.body?.position) ? req.body.position : null;
        if (!Number.isSafeInteger(topicId) || !mode || !difficulty || !position) {
            return res.status(400).json({ success: false, message: "Choose a valid topic, mode, difficulty, and debate position." });
        }
        try {
            const [[topics]] = await Promise.all([db.query(`SELECT id, title, category, prompt, challenge_date
                FROM arena_topics WHERE id = ? AND is_active = 1 LIMIT 1`, [topicId])]);
            if (!topics.length) return res.status(404).json({ success: false, message: "That topic is no longer available." });
            const topic = topics[0];
            const isDaily = topic.challenge_date && new Date(topic.challenge_date).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10);
            if (mode === "daily" && !isDaily) return res.status(409).json({ success: false, message: "The daily challenge has changed. Refresh Arena and choose today's topic." });
            const challengeDate = mode === "daily" ? new Date().toISOString().slice(0, 10) : null;
            const [result] = await db.query(`INSERT INTO arena_debates
                (student_id, topic_id, mode, difficulty, student_position, challenge_date)
                VALUES (?, ?, ?, ?, ?, ?)`, [req.auth.userId, topicId, mode, difficulty, position, challengeDate]);
            res.status(201).json({ success: true, debate_id: Number(result.insertId), topic: topic.title });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "You have already started today's challenge. Open your recent debate to continue." });
            console.error("Arena debate start error:", error.message);
            res.status(503).json({ success: false, message: "Could not start the debate." });
        }
    });

    app.post("/api/arena/debates/:id/turns", authenticateToken, requireRole("student"), writingLimiter, uploadArenaAttachments || ((_req, _res, next) => next()), async (req, res) => {
        const debateId = Number(req.params.id);
        const checked = validateStudentArgument(req.body?.content, 30);
        if (!Number.isSafeInteger(debateId) || debateId < 1 || !checked.ok) {
            return res.status(400).json({ success: false, message: checked.reason || "Invalid debate." });
        }
        let attachments = [];
        try {
            if (Array.isArray(req.files) && req.files.length && extractArenaAttachments) attachments = await extractArenaAttachments(req.files);
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message || "AIcee could not read one of those files." });
        }
        const imageAttachments = attachments.filter(item => item.type === "image");
        const evidenceContext = attachments.filter(item => item.type === "document")
            .map(item => `--- ${item.name} ---\n${item.text}`)
            .join("\n\n")
            .slice(0, 20000);
        const imageDataUrls = attachments.map((item, index) => item.type === "image"
            ? `data:${item.mimeType};base64,${req.files[index].buffer.toString("base64")}`
            : null).filter(Boolean);
        if (attachments.length && moderateContent) {
            try {
                const safety = await moderateContent({ userId: req.auth.userId, source: "arena_debate_attachment", text: `${checked.text}\n\n${evidenceContext.slice(0, 12000)}`, imageDataUrls });
                if (!safety.allowed) return res.status(422).json({ success: false, code: "CONTENT_NOT_ALLOWED", warning: safety.warning, message: safety.warning });
            } catch (error) {
                return res.status(503).json({ success: false, code: error.code || "MODERATION_UNAVAILABLE", message: error.message || "Content safety checks are temporarily unavailable." });
            }
        }
        const reservationToken = crypto.randomUUID();
        let reservation = null;
        let roundNumber = 0;
        let turnNumber = 0;
        let studentPhase = "opening";
        let contentHash = null;
        try {
            const reservationConnection = await db.getConnection();
            try {
                await reservationConnection.beginTransaction();
                const [rows] = await reservationConnection.query(`SELECT d.*, t.title AS topic, t.category, t.prompt
                    FROM arena_debates d JOIN arena_topics t ON t.id = d.topic_id
                    WHERE d.id = ? AND d.student_id = ? FOR UPDATE`, [debateId, req.auth.userId]);
                if (!rows.length) { await reservationConnection.rollback(); return res.status(404).json({ success: false, message: "Debate not found." }); }
                const debate = rows[0];
                if (debate.status !== "in_progress") { await reservationConnection.rollback(); return res.status(409).json({ success: false, message: "This debate is already closed." }); }
                if (debate.mode === "quick" && checked.text.length > 800) {
                    await reservationConnection.rollback();
                    return res.status(400).json({ success: false, message: "Quick Debate arguments must be 800 characters or less." });
                }
                const [studentTurns] = await reservationConnection.query(`SELECT turn_number FROM arena_turns
                    WHERE debate_id = ? AND speaker = 'student' ORDER BY turn_number`, [debateId]);
                if (studentTurns.length >= MAX_TURNS) { await reservationConnection.rollback(); return res.status(409).json({ success: false, message: "All debate rounds have been submitted. Finish the debate to see your evaluation." }); }
                contentHash = crypto.createHash("sha256").update(checked.normalized).digest();
                const [duplicates] = await reservationConnection.query(`SELECT id FROM arena_turns WHERE student_id = ? AND content_hash = ? LIMIT 1`, [req.auth.userId, contentHash]);
                if (duplicates.length) { await reservationConnection.rollback(); return res.status(409).json({ success: false, message: "That argument was already used in another Arena turn. Add a new point or example." }); }
                const [reservationResult] = await reservationConnection.query(`UPDATE arena_debates
                    SET turn_lock_token = ?, turn_lock_until = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE)
                    WHERE id = ? AND student_id = ? AND status = 'in_progress'
                    AND (turn_lock_token IS NULL OR turn_lock_until < UTC_TIMESTAMP())`, [reservationToken, debateId, req.auth.userId]);
                if (!reservationResult.affectedRows) {
                    await reservationConnection.rollback();
                    return res.status(409).json({ success: false, message: "AIcee is still responding to your last argument. Give it a moment, then try again." });
                }
                await reservationConnection.commit();
                roundNumber = studentTurns.length + 1;
                turnNumber = (roundNumber * 2) - 1;
                studentPhase = PHASES[roundNumber - 1];
                reservation = { debate, turns: [] };
                const [previousTurns] = await reservationConnection.query(`SELECT speaker, phase, content FROM arena_turns WHERE debate_id = ? ORDER BY turn_number`, [debateId]);
                reservation.turns = previousTurns;
            } catch (error) {
                await reservationConnection.rollback().catch(() => {});
                throw error;
            } finally { reservationConnection.release(); }

            // Do the model request after releasing the pool connection. The short-lived
            // database reservation prevents duplicate turns while keeping the pool free.
            let aiReply = await generateOpponent({ debate: reservation.debate, position: reservation.debate.student_position, difficulty: reservation.debate.difficulty, turns: [...reservation.turns, { speaker: "student", phase: studentPhase, content: checked.text }], round: roundNumber, evidenceContext, imageDataUrls });
            if (!aiReply || typeof aiReply !== "string") throw new Error("AIcee opponent returned no reply");
            if (moderateContent) {
                const outputCheck = await moderateContent({ userId: req.auth.userId, source: "arena_debate", direction: "output", text: aiReply });
                if (!outputCheck.allowed) aiReply = "Let's keep this debate respectful and focused on the topic. What evidence or example supports your point?";
            }

            const saveConnection = await db.getConnection();
            try {
                await saveConnection.beginTransaction();
                const [locks] = await saveConnection.query(`SELECT status, turn_lock_token FROM arena_debates
                    WHERE id = ? AND student_id = ? FOR UPDATE`, [debateId, req.auth.userId]);
                if (!locks.length || locks[0].status !== "in_progress" || locks[0].turn_lock_token !== reservationToken) {
                    await saveConnection.rollback();
                    return res.status(409).json({ success: false, message: "This debate turn expired. Refresh the debate before continuing." });
                }
                await saveConnection.query(`INSERT INTO arena_turns (debate_id, student_id, turn_number, speaker, phase, content, content_hash)
                    VALUES (?, ?, ?, 'student', ?, ?, ?)`, [debateId, req.auth.userId, turnNumber, studentPhase, checked.text, contentHash]);
                await saveConnection.query(`INSERT INTO arena_turns (debate_id, student_id, turn_number, speaker, phase, content)
                    VALUES (?, ?, ?, 'aicee', ?, ?)`, [debateId, req.auth.userId, turnNumber + 1, roundNumber === MAX_TURNS ? "closing" : roundNumber === 1 ? "counter" : "response", aiReply.slice(0, 5000)]);
                await saveConnection.query(`UPDATE arena_debates SET turn_lock_token = NULL, turn_lock_until = NULL WHERE id = ? AND student_id = ?`, [debateId, req.auth.userId]);
                await saveConnection.commit();
            } catch (error) {
                await saveConnection.rollback().catch(() => {});
                throw error;
            } finally { saveConnection.release(); }
            res.json({ success: true, turn: { turn_number: roundNumber, phase: studentPhase, content: checked.text }, aicee: { content: aiReply.slice(0, 5000) }, turns_completed: roundNumber, can_finish: roundNumber === MAX_TURNS });
        } catch (error) {
            if (reservation) {
                await db.query(`UPDATE arena_debates SET turn_lock_token = NULL, turn_lock_until = NULL
                    WHERE id = ? AND student_id = ? AND turn_lock_token = ?`, [debateId, req.auth.userId, reservationToken]).catch(() => {});
            }
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "That argument was already submitted. Try a different one." });
            console.error("Arena turn error:", error.message);
            res.status(503).json({ success: false, message: "AIcee could not respond right now. Your turn was not saved; please try again." });
        }
    });

    app.post("/api/arena/debates/:id/finish", authenticateToken, requireRole("student"), writingLimiter, async (req, res) => {
        const debateId = Number(req.params.id);
        if (!Number.isSafeInteger(debateId) || debateId < 1) return res.status(400).json({ success: false, message: "Invalid debate." });
        const connection = await db.getConnection();
        try {
            await connection.beginTransaction();
            const [rows] = await connection.query(`SELECT d.*, t.title AS topic, t.category, t.prompt FROM arena_debates d
                JOIN arena_topics t ON t.id = d.topic_id WHERE d.id = ? AND d.student_id = ? FOR UPDATE`, [debateId, req.auth.userId]);
            if (!rows.length) { await connection.rollback(); return res.status(404).json({ success: false, message: "Debate not found." }); }
            const debate = rows[0];
            if (debate.status === "completed") {
                await connection.rollback();
                return res.json({ success: true, already_completed: true, evaluation: safeJson(debate.evaluation_json), score: Number(debate.score_total), points: Number(debate.points_awarded) });
            }
            const [turns] = await connection.query(`SELECT speaker, phase, content FROM arena_turns WHERE debate_id = ? ORDER BY turn_number`, [debateId]);
            const studentCount = turns.filter(turn => turn.speaker === "student").length;
            if (debate.status !== "in_progress" || studentCount < MAX_TURNS) {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "Complete all three argument rounds before asking for the final evaluation." });
            }
            let rawEvaluation = await evaluateDebate({ debate, turns });
            if (moderateContent) {
                const outputCheck = await moderateContent({ userId: req.auth.userId, source: "arena_evaluation", direction: "output", text: JSON.stringify(rawEvaluation || {}) });
                if (!outputCheck.allowed) rawEvaluation = { criteria: {}, strengths: [], improvements: ["Keep supporting your ideas with clear reasons and relevant evidence."], summary: "You completed the debate and practiced explaining your position." };
            }
            const evaluation = normalizeEvaluation(rawEvaluation);
            const dailyBonus = debate.mode === "daily" && evaluation.score >= 50 ? 5 : 0;
            const participationBonus = 5;
            const points = evaluation.score + participationBonus + dailyBonus;
            await connection.query(`UPDATE arena_debates SET status = 'completed', evaluation_json = ?, score_total = ?, points_awarded = ?, completed_at = UTC_TIMESTAMP()
                WHERE id = ? AND student_id = ? AND status = 'in_progress'`, [JSON.stringify(evaluation), evaluation.score, points, debateId, req.auth.userId]);
            await connection.commit();
            res.json({ success: true, evaluation, score: evaluation.score, points, participation_bonus: participationBonus, daily_bonus: dailyBonus });
        } catch (error) {
            await connection.rollback().catch(() => {});
            console.error("Arena evaluation error:", error.message);
            res.status(503).json({ success: false, message: "AIcee could not evaluate this debate right now. Your completed turns are saved; you can try again." });
        } finally { connection.release(); }
    });

    app.get("/api/arena/community", authenticateToken, requireRole("student"), async (_req, res) => {
        try {
            const [posts] = await db.query(`SELECT s.id, s.selected_highlight, s.created_at,
                t.title AS topic, d.student_position, d.score_total, d.points_awarded,
                COUNT(DISTINCT r.student_id) AS reactions
                FROM arena_showcases s JOIN arena_debates d ON d.id = s.debate_id JOIN arena_topics t ON t.id = d.topic_id
                JOIN users u ON u.id = s.student_id LEFT JOIN arena_reactions r ON r.showcase_id = s.id
                WHERE s.status = 'visible' AND u.account_status = 'active'
                GROUP BY s.id, t.title, d.student_position, d.score_total, d.points_awarded
                ORDER BY s.created_at DESC LIMIT 30`);
            res.json({ success: true, posts: posts.map(post => ({ ...post, display_name: "Arena student" })) });
        } catch (error) {
            console.error("Arena community error:", error.message);
            res.status(503).json({ success: false, message: "Community feed is unavailable." });
        }
    });

    app.post("/api/arena/debates/:id/showcase", authenticateToken, requireRole("student"), writingLimiter, async (req, res) => {
        const debateId = Number(req.params.id);
        const highlight = typeof req.body?.highlight === "string" ? req.body.highlight.trim().slice(0, 500) : "";
        if (!Number.isSafeInteger(debateId) || debateId < 1) return res.status(400).json({ success: false, message: "Invalid debate." });
        if (/(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:\+?\d[\d\s().-]{7,}\d))/i.test(highlight)) {
            return res.status(400).json({ success: false, message: "Remove email addresses or phone numbers before sharing a highlight." });
        }
        try {
            const [result] = await db.query(`INSERT INTO arena_showcases (debate_id, student_id, selected_highlight, status)
                SELECT id, student_id, ?, 'pending' FROM arena_debates WHERE id = ? AND student_id = ? AND status = 'completed'`, [highlight || null, debateId, req.auth.userId]);
            if (!result.affectedRows) return res.status(404).json({ success: false, message: "Completed debate not found." });
            res.status(201).json({ success: true, message: "Your showcase is queued for a quick safety review before it appears to other students." });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "This debate has already been submitted for sharing." });
            console.error("Arena showcase error:", error.message);
            res.status(503).json({ success: false, message: "Could not submit the showcase." });
        }
    });

    app.post("/api/arena/community/:postId/react", authenticateToken, requireRole("student"), async (req, res) => {
        const postId = Number(req.params.postId);
        if (!Number.isSafeInteger(postId) || postId < 1) return res.status(400).json({ success: false, message: "Invalid showcase." });
        try {
            const [[posts]] = await Promise.all([db.query(`SELECT id FROM arena_showcases WHERE id = ? AND status = 'visible'`, [postId])]);
            if (!posts.length) return res.status(404).json({ success: false, message: "Showcase not found." });
            await db.query(`INSERT IGNORE INTO arena_reactions (showcase_id, student_id) VALUES (?, ?)`, [postId, req.auth.userId]);
            res.json({ success: true });
        } catch (error) {
            console.error("Arena reaction error:", error.message);
            res.status(503).json({ success: false, message: "Could not save reaction." });
        }
    });

    app.post("/api/arena/community/:postId/report", authenticateToken, requireRole("student"), writingLimiter, async (req, res) => {
        const postId = Number(req.params.postId);
        const reason = ["bullying", "personal_information", "harmful_content", "other"].includes(req.body?.reason) ? req.body.reason : null;
        const details = typeof req.body?.details === "string" ? req.body.details.trim().slice(0, 500) : null;
        if (!Number.isSafeInteger(postId) || postId < 1 || !reason) return res.status(400).json({ success: false, message: "Choose a report reason." });
        try {
            const [result] = await db.query(`INSERT INTO arena_reports (showcase_id, reporter_id, reason, details)
                SELECT id, ?, ?, ? FROM arena_showcases WHERE id = ? AND status = 'visible'`, [req.auth.userId, reason, details, postId]);
            if (!result.affectedRows) return res.status(404).json({ success: false, message: "Showcase not found." });
            res.status(201).json({ success: true, message: "Report sent to the AICEE moderation queue." });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "You already reported this showcase." });
            console.error("Arena report error:", error.message);
            res.status(503).json({ success: false, message: "Could not submit the report." });
        }
    });

    app.get("/api/arena/admin/overview", authenticateToken, requireRole("admin"), async (_req, res) => {
        try {
            const [[statsRows], [reportRows], [pendingRows], [topicRows]] = await Promise.all([
                db.query(`SELECT COUNT(*) AS debates, COUNT(DISTINCT student_id) AS students,
                    COALESCE(SUM(points_awarded), 0) AS points, SUM(status = 'completed') AS completed FROM arena_debates`),
                db.query(`SELECT COUNT(*) AS open_reports FROM arena_reports WHERE status = 'open'`),
                db.query(`SELECT COUNT(*) AS pending_showcases FROM arena_showcases WHERE status = 'pending'`),
                db.query(`SELECT COUNT(*) AS active_topics FROM arena_topics WHERE is_active = 1`)
            ]);
            const stats = statsRows[0] || {};
            const reports = reportRows[0] || {};
            const pending = pendingRows[0] || {};
            const topics = topicRows[0] || {};
            res.json({ success: true, stats: { ...stats, ...reports, ...pending, ...topics } });
        } catch (error) {
            console.error("Arena admin overview error:", error.message);
            res.status(503).json({ success: false, message: "Arena administration data is unavailable." });
        }
    });

    app.get("/api/arena/teacher/overview", authenticateToken, requireRole("teacher"), async (req, res) => {
        try {
            const [[summaryRows]] = await Promise.all([db.query(`SELECT COUNT(DISTINCT u.id) AS students,
                COUNT(d.id) AS debates, SUM(d.status = 'completed') AS completed,
                ROUND(AVG(CASE WHEN d.status = 'completed' THEN d.score_total END), 1) AS average_score
                FROM sections s JOIN users u ON u.section_id = s.id AND LOWER(TRIM(u.role)) = 'student' AND u.account_status = 'active'
                LEFT JOIN arena_debates d ON d.student_id = u.id WHERE s.teacher_id = ?`, [req.auth.userId])]);
            const summary = summaryRows[0] || {};
            const [[topics], [recent]] = await Promise.all([
                db.query(`SELECT t.category, COUNT(d.id) AS debates, ROUND(AVG(d.score_total), 1) AS average_score
                    FROM sections s JOIN users u ON u.section_id = s.id AND LOWER(TRIM(u.role)) = 'student' AND u.account_status = 'active'
                    JOIN arena_debates d ON d.student_id = u.id AND d.status = 'completed'
                    JOIN arena_topics t ON t.id = d.topic_id WHERE s.teacher_id = ?
                    GROUP BY t.category ORDER BY debates DESC, t.category LIMIT 8`, [req.auth.userId]),
                db.query(`SELECT d.id, d.status, d.score_total, d.created_at, t.category
                    FROM sections s JOIN users u ON u.section_id = s.id AND LOWER(TRIM(u.role)) = 'student' AND u.account_status = 'active'
                    JOIN arena_debates d ON d.student_id = u.id JOIN arena_topics t ON t.id = d.topic_id
                    WHERE s.teacher_id = ? ORDER BY d.created_at DESC LIMIT 8`, [req.auth.userId])
            ]);
            res.json({ success: true, summary, topic_patterns: topics, recent });
        } catch (error) {
            console.error("Arena teacher overview error:", error.message);
            res.status(503).json({ success: false, message: "Class Arena overview is unavailable." });
        }
    });

    app.get("/api/arena/admin/topics", authenticateToken, requireRole("admin"), async (_req, res) => {
        try {
            const [topics] = await db.query(`SELECT id, title, category, prompt, is_active, challenge_date, created_at
                FROM arena_topics ORDER BY challenge_date DESC, updated_at DESC LIMIT 200`);
            res.json({ success: true, topics });
        } catch (error) {
            console.error("Arena admin topics error:", error.message);
            res.status(503).json({ success: false, message: "Could not load debate topics." });
        }
    });

    app.post("/api/arena/admin/topics", authenticateToken, requireRole("admin"), async (req, res) => {
        const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 220) : "";
        const category = CATEGORIES.has(req.body?.category) ? req.body.category : null;
        const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim().slice(0, 2000) : "";
        if (title.length < 8 || !category || prompt.length < 20) return res.status(400).json({ success: false, message: "Add a clear title, category, and student-safe topic context." });
        try {
            const [result] = await db.query(`INSERT INTO arena_topics (title, category, prompt, created_by) VALUES (?, ?, ?, ?)`, [title, category, prompt, req.auth.userId]);
            await db.query(`INSERT INTO arena_admin_audit (actor_id, action, target_type, target_id) VALUES (?, 'topic_created', 'topic', ?)`, [req.auth.userId, result.insertId]);
            res.status(201).json({ success: true, topic_id: Number(result.insertId) });
        } catch (error) {
            console.error("Arena topic create error:", error.message);
            res.status(503).json({ success: false, message: "Could not add the topic." });
        }
    });

    app.patch("/api/arena/admin/topics/:id", authenticateToken, requireRole("admin"), async (req, res) => {
        const topicId = Number(req.params.id);
        const active = typeof req.body?.is_active === "boolean" ? Number(req.body.is_active) : null;
        const challengeDate = req.body?.challenge_date === null || req.body?.challenge_date === "" ? null
            : typeof req.body?.challenge_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.challenge_date) ? req.body.challenge_date : undefined;
        if (!Number.isSafeInteger(topicId) || topicId < 1 || (active === null && challengeDate === undefined)) return res.status(400).json({ success: false, message: "Set an active state or valid daily challenge date." });
        try {
            if (active !== null) await db.query(`UPDATE arena_topics SET is_active = ? WHERE id = ?`, [active, topicId]);
            if (challengeDate !== undefined) {
                if (challengeDate) await db.query(`UPDATE arena_topics SET challenge_date = NULL WHERE challenge_date = ? AND id <> ?`, [challengeDate, topicId]);
                await db.query(`UPDATE arena_topics SET challenge_date = ? WHERE id = ?`, [challengeDate, topicId]);
            }
            await db.query(`INSERT INTO arena_admin_audit (actor_id, action, target_type, target_id) VALUES (?, 'topic_updated', 'topic', ?)`, [req.auth.userId, topicId]);
            res.json({ success: true });
        } catch (error) {
            console.error("Arena topic update error:", error.message);
            res.status(503).json({ success: false, message: "Could not update the topic." });
        }
    });

    app.get("/api/arena/admin/moderation", authenticateToken, requireRole("admin"), async (_req, res) => {
        try {
            const [[showcases], [reports]] = await Promise.all([
                db.query(`SELECT s.id, s.selected_highlight, s.status, s.created_at, u.name AS student_name,
                    t.title AS topic, d.student_position, d.score_total FROM arena_showcases s
                    JOIN users u ON u.id = s.student_id JOIN arena_debates d ON d.id = s.debate_id
                    JOIN arena_topics t ON t.id = d.topic_id WHERE s.status = 'pending' ORDER BY s.created_at LIMIT 100`),
                db.query(`SELECT r.id, r.showcase_id, r.reporter_id, r.reason, r.details, r.status, r.created_at,
                    s.selected_highlight, u.name AS student_name, t.title AS topic
                    FROM arena_reports r JOIN arena_showcases s ON s.id = r.showcase_id
                    JOIN users u ON u.id = s.student_id JOIN arena_debates d ON d.id = s.debate_id
                    JOIN arena_topics t ON t.id = d.topic_id WHERE r.status = 'open' ORDER BY r.created_at LIMIT 100`)
            ]);
            res.json({ success: true, showcases, reports });
        } catch (error) {
            console.error("Arena moderation list error:", error.message);
            res.status(503).json({ success: false, message: "Could not load moderation items." });
        }
    });

    app.patch("/api/arena/admin/showcases/:id", authenticateToken, requireRole("admin"), async (req, res) => {
        const showcaseId = Number(req.params.id);
        const status = ["visible", "hidden", "rejected"].includes(req.body?.status) ? req.body.status : null;
        if (!Number.isSafeInteger(showcaseId) || showcaseId < 1 || !status) return res.status(400).json({ success: false, message: "Choose a moderation action." });
        try {
            const [result] = await db.query(`UPDATE arena_showcases SET status = ?, moderated_by = ?, moderated_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'pending'`, [status, req.auth.userId, showcaseId]);
            if (!result.affectedRows) return res.status(404).json({ success: false, message: "Pending showcase not found." });
            await db.query(`INSERT INTO arena_admin_audit (actor_id, action, target_type, target_id) VALUES (?, ?, 'showcase', ?)`, [req.auth.userId, `showcase_${status}`, showcaseId]);
            res.json({ success: true });
        } catch (error) {
            console.error("Arena showcase moderation error:", error.message);
            res.status(503).json({ success: false, message: "Could not update the showcase." });
        }
    });

    app.patch("/api/arena/admin/reports/:id", authenticateToken, requireRole("admin"), async (req, res) => {
        const reportId = Number(req.params.id);
        const status = ["reviewed", "dismissed"].includes(req.body?.status) ? req.body.status : null;
        if (!Number.isSafeInteger(reportId) || reportId < 1 || !status) return res.status(400).json({ success: false, message: "Choose a report review outcome." });
        try {
            const [result] = await db.query(`UPDATE arena_reports SET status = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'open'`, [status, req.auth.userId, reportId]);
            if (!result.affectedRows) return res.status(404).json({ success: false, message: "Open report not found." });
            if (status === "reviewed") {
                await db.query(`UPDATE arena_showcases s JOIN arena_reports r ON r.showcase_id = s.id
                    SET s.status = 'hidden', s.moderated_by = ?, s.moderated_at = UTC_TIMESTAMP()
                    WHERE r.id = ? AND s.status = 'visible'`, [req.auth.userId, reportId]);
            }
            await db.query(`INSERT INTO arena_admin_audit (actor_id, action, target_type, target_id) VALUES (?, ?, 'report', ?)`, [req.auth.userId, `report_${status}`, reportId]);
            res.json({ success: true });
        } catch (error) {
            console.error("Arena report moderation error:", error.message);
            res.status(503).json({ success: false, message: "Could not update the report." });
        }
    });
}

module.exports = { registerArenaRoutes };
