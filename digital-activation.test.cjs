const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { registerStudentOnboardingRoutes } = require("./student-onboarding-routes");
const { hashOneTimeToken } = require("./one-time-tokens");

test("roster activation emails only the approved address and stores only a token hash", async () => {
    let storedHash;
    const delivered = [];
    const roster = { status: "pending", student_number: "2025-42", school_email: "student@school.example" };
    const connection = {
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
        async query(sql, inputs) {
            if (sql.includes("SELECT student_number")) return [[roster]];
            if (sql.includes("INSERT INTO student_activation_links")) {
                assert.match(sql, /INTERVAL 30 MINUTE/);
                storedHash = inputs[2];
                return [{ affectedRows: 1 }];
            }
            throw new Error("Unexpected transaction query");
        }
    };
    const db = {
        school: () => ({ origin: "https://school.example", emailDomains: "school.example" }),
        getConnection: async () => connection,
        async query(sql) {
            if (sql.includes("INSERT INTO auth_rate_limit_buckets")) return [{ affectedRows: 1 }];
            if (sql.includes("SELECT") && sql.includes("auth_rate_limit_buckets")) return [[{ request_count: 1 }]];
            throw new Error("Unexpected database query");
        }
    };
    const app = express();
    registerStudentOnboardingRoutes({
        app, db,
        authenticateToken(req, _res, next) { req.auth = { userId: 1, role: "admin" }; next(); },
        requireRole: () => (_req, _res, next) => next(),
        sendEmail: async message => { delivered.push(message); }
    });
    const server = await new Promise(resolve => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    try {
        const endpoint = "http://127.0.0.1:" + server.address().port + "/admin/student-roster/9/activation-link";
        const response = await fetch(endpoint, { method: "POST" });
        assert.equal(response.status, 200, await response.text());
        assert.equal(delivered[0].to, roster.school_email);
        const link = new URL(delivered[0].text.match(/https:\/\/[^\s]+/)[0]);
        assert.equal(link.origin, "https://school.example");
        assert.equal(link.search, "");
        const token = new URLSearchParams(link.hash.slice(1)).get("student-activation");
        assert.deepEqual(storedHash, hashOneTimeToken(token));
        roster.school_email = "other@external.example";
        const denied = await fetch(endpoint, { method: "POST" });
        assert.equal(denied.status, 422);
        assert.equal(delivered.length, 1);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});
