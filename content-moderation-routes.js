"use strict";

function registerContentModerationRoutes({ app, db, authenticateToken, requireRole }) {
    app.get("/api/content-safety/overview", authenticateToken, requireRole("admin"), async (_req, res) => {
        try {
            const [[summaryRows], [recentRows]] = await Promise.all([
                db.query(`SELECT COUNT(*) AS total,
                    SUM(action = 'blocked') AS blocked,
                    SUM(action = 'allowed') AS allowed,
                    SUM(action = 'unavailable') AS unavailable,
                    SUM(direction = 'input') AS input_checks,
                    SUM(direction = 'output') AS output_checks
                    FROM content_moderation_events
                    WHERE created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)`),
                db.query(`SELECT id, user_id, source, direction, categories_json, action,
                    content_excerpt, target_id, review_status, created_at
                    FROM content_moderation_events
                    WHERE action IN ('blocked', 'unavailable')
                    ORDER BY created_at DESC LIMIT 100`)
            ]);
            res.set("Cache-Control", "private, no-store");
            res.json({ success: true, summary: summaryRows[0] || {}, events: recentRows });
        } catch (error) {
            console.error("Content safety dashboard error:", error.message);
            res.status(503).json({ success: false, code: "MODERATION_MIGRATION_REQUIRED", message: "Content safety records are unavailable. Apply migration 003_content_moderation.sql, then retry." });
        }
    });

    app.patch("/api/content-safety/events/:id", authenticateToken, requireRole("admin"), async (req, res) => {
        const eventId = Number(req.params.id);
        const status = ["reviewed", "dismissed"].includes(req.body?.status) ? req.body.status : null;
        if (!Number.isSafeInteger(eventId) || eventId < 1 || !status) {
            return res.status(400).json({ success: false, message: "Choose a valid review action." });
        }
        try {
            const [result] = await db.query(`UPDATE content_moderation_events
                SET review_status = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP()
                WHERE id = ? AND action IN ('blocked', 'unavailable')`, [status, req.auth.userId, eventId]);
            if (!result.affectedRows) return res.status(404).json({ success: false, message: "Moderation event not found." });
            res.json({ success: true, review_status: status });
        } catch (error) {
            console.error("Content safety review error:", error.message);
            res.status(503).json({ success: false, message: "Could not save the moderation review." });
        }
    });
}

module.exports = { registerContentModerationRoutes };
