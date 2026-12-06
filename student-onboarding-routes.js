const crypto = require("node:crypto");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const { parseStudentRosterCsv, MAX_ROSTER_CSV_BYTES } = require("./roster-csv");
const { generateActivationCode, hashActivationCode, activationCodeMatches } = require("./activation-codes");
const { generateOneTimeToken, hashOneTimeToken } = require("./one-time-tokens");
const { sendTransactionalEmail } = require("./email-service");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENERIC_ACTIVATION_ERROR = "Student Number or activation code is invalid, expired, or already used. Check the card or contact your class adviser.";
const RECOVERY_MESSAGE = "If an active account with a verified email matches, a recovery link has been sent.";
const MAX_PAGE_SIZE = 100;
const ACTIVATION_CODE_DAYS = 30;
const RESET_TOKEN_MINUTES = 30;
const EMAIL_TOKEN_MINUTES = 30;

function normalizeEmail(value) {
    if (typeof value !== "string") return null;
    const email = value.trim().toLowerCase();
    return email && email.length <= 254 && EMAIL_PATTERN.test(email) ? email : null;
}

function normalizeStudentNumber(value) {
    if (typeof value !== "string") return null;
    const studentNumber = value.trim();
    return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(studentNumber)
        ? studentNumber
        : null;
}

function hashIp(value) {
    const address = String(value || "").trim();
    return address ? crypto.createHash("sha256").update(address).digest() : null;
}

function htmlEscape(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
}

function buildAppUrl(parameter, value, school) {
    const configured = String(school?.origin || process.env.APP_BASE_URL || "").trim();
    if (!configured) throw new Error("APP_BASE_URL is not configured.");
    const url = new URL(configured);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
        throw new Error("APP_BASE_URL is invalid.");
    }
    url.searchParams.set(parameter, value);
    return url.toString();
}

function safeLimit(value, fallback = 50) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0
        ? Math.min(parsed, MAX_PAGE_SIZE)
        : fallback;
}

function parseRosterDecisions(value) {
    if (value == null || value === "") return {};
    if (typeof value !== "string" || value.length > 1024 * 1024) {
        throw new TypeError("Roster account decisions are invalid or too large.");
    }
    let parsed;
    try { parsed = JSON.parse(value); }
    catch { throw new TypeError("Roster account decisions are not valid JSON."); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new TypeError("Roster account decisions must be an object.");
    }
    return parsed;
}

function dateAfterMinutes(minutes) {
    return new Date(Date.now() + minutes * 60 * 1000);
}

function dateAfterDays(days) {
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

async function inTransaction(db, callback) {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const result = await callback(connection);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback().catch(() => {});
        throw error;
    } finally {
        connection.release();
    }
}

function activationError(res) {
    return res.status(400).json({ success: false, message: GENERIC_ACTIVATION_ERROR });
}

function makeLimiter(db, bucketType, limit, message, windowMs = 15 * 60 * 1000, keySelector = null) {
    const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
    return async (req, res, next) => {
        const clientIp = String(req.ip || req.socket?.remoteAddress || "unknown");
        const selectedKey = typeof keySelector === "function" ? String(keySelector(req) || "").trim() : "";
        const bucketKey = selectedKey || clientIp;
        const bucketHash = crypto.createHash("sha256").update(`${bucketType}\0${bucketKey}`).digest();
        try {
            await db.query(`
                INSERT INTO auth_rate_limit_buckets (
                    bucket_type, bucket_hash, window_started_at, request_count, expires_at
                ) VALUES (?, ?, UTC_TIMESTAMP(), 1, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${windowSeconds} SECOND))
                ON DUPLICATE KEY UPDATE
                    request_count = IF(
                        window_started_at <= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${windowSeconds} SECOND),
                        1, request_count + 1
                    ),
                    window_started_at = IF(
                        window_started_at <= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${windowSeconds} SECOND),
                        UTC_TIMESTAMP(), window_started_at
                    ),
                    expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${windowSeconds} SECOND)
            `, [bucketType, bucketHash]);
            const [rows] = await db.query(`
                SELECT request_count FROM auth_rate_limit_buckets
                WHERE bucket_type = ? AND bucket_hash = ? LIMIT 1
            `, [bucketType, bucketHash]);
            if (Number(rows[0]?.request_count || 0) > limit) {
                return res.status(429).json({ success: false, message });
            }
            if (Math.random() < 0.002) {
                db.query(`DELETE FROM auth_rate_limit_buckets WHERE expires_at < UTC_TIMESTAMP() LIMIT 500`).catch(() => {});
            }
            return next();
        } catch (error) {
            console.error("Shared rate limiter unavailable.", { bucket: bucketType, code: error.code || "UNKNOWN" });
            return res.status(503).json({ success: false, message: "This security check is temporarily unavailable. Try again soon." });
        }
    };
}

let googleOAuthClient = null;

async function verifyGoogleCredential(credential, school) {
    const idToken = typeof credential === "string" ? credential.trim() : "";
    const audience = String(school ? school.googleClientId : (process.env.GOOGLE_CLIENT_ID || "")).trim();
    if (!audience) throw new Error("Google sign-in is not configured.");
    if (!idToken || idToken.length > 8192) throw new Error("Google credential is invalid.");

    let OAuth2Client;
    try {
        ({ OAuth2Client } = require("google-auth-library"));
    } catch {
        throw new Error("Google sign-in dependency is not installed.");
    }
    googleOAuthClient ||= new OAuth2Client(audience);

    const ticket = await googleOAuthClient.verifyIdToken({ idToken, audience });
    const payload = ticket.getPayload();
    const issuer = String(payload?.iss || "");
    const exp = Number(payload?.exp || 0);
    const verified = payload?.email_verified === true || String(payload?.email_verified).toLowerCase() === "true";
    const email = normalizeEmail(payload?.email);
    const aud = Array.isArray(payload?.aud) ? payload.aud : [payload?.aud];

    if (
        !payload ||
        !payload.sub ||
        String(payload.sub).length > 255 ||
        !aud.includes(audience) ||
        !["accounts.google.com", "https://accounts.google.com"].includes(issuer) ||
        !Number.isFinite(exp) || exp * 1000 <= Date.now() ||
        !verified || !email
    ) {
        throw new Error("Google credential is invalid.");
    }

    return { sub: String(payload.sub), email };
}

async function findGoogleEmailConflict(connection, identity, userId = 0) {
    const [rows] = await connection.query(`
        SELECT id FROM users
        WHERE id <> ? AND (
            google_sub = ? OR
            LOWER(TRIM(email)) = ? OR
            LOWER(TRIM(google_email)) = ?
        )
        LIMIT 1
    `, [userId, identity.sub, identity.email, identity.email]);
    return rows.length > 0;
}

async function applyGoogleIdentity(connection, user, identity) {
    if (user.google_sub && user.google_sub !== identity.sub) {
        const error = new Error("A different Google account is already linked.");
        error.code = "GOOGLE_LINK_CONFLICT";
        throw error;
    }
    if (await findGoogleEmailConflict(connection, identity, Number(user.id))) {
        const error = new Error("This Google account is already connected to another AICEE account.");
        error.code = "GOOGLE_LINK_CONFLICT";
        throw error;
    }

    const normalizedExistingEmail = normalizeEmail(user.email);
    const writesPrimaryEmail = !normalizedExistingEmail || normalizedExistingEmail === identity.email;
    if (writesPrimaryEmail) {
        await connection.query(`
            UPDATE users
            SET google_sub = ?, email = ?, email_verified_at = UTC_TIMESTAMP(),
                google_email = ?, google_email_verified_at = UTC_TIMESTAMP()
            WHERE id = ?
        `, [identity.sub, identity.email, identity.email, user.id]);
    } else {
        const [emailCollision] = await connection.query(`
            SELECT id FROM users
            WHERE id <> ? AND LOWER(TRIM(email)) = ?
            LIMIT 1
        `, [user.id, identity.email]);
        if (emailCollision.length) {
            const error = new Error("This Google email is already used by another AICEE account.");
            error.code = "GOOGLE_LINK_CONFLICT";
            throw error;
        }
        await connection.query(`
            UPDATE users
            SET google_sub = ?, google_email = ?, google_email_verified_at = UTC_TIMESTAMP()
            WHERE id = ?
        `, [identity.sub, identity.email, user.id]);
    }
}

async function loadRosterValidation(connection, parsed, decisions = {}) {
    const records = parsed.records.map(record => ({
        ...record,
        errors: [...record.errors],
        section_id: null,
        matched_user_id: null,
        match_type: null,
        possible_matches: [],
        requires_identity_review: false
    }));
    if (!records.length) return { records, can_import: false };

    const [sectionRows] = await connection.query(`
        SELECT id, section_name FROM sections ORDER BY id
    `);
    const sectionsByName = new Map();
    for (const section of sectionRows) {
        const key = String(section.section_name || "").trim().toLowerCase();
        if (!sectionsByName.has(key)) sectionsByName.set(key, []);
        sectionsByName.get(key).push(section);
    }

    const existingRosters = new Map();
    const existingStudents = new Map();
    const accountMatches = new Map();
    const usernames = new Map();
    const nameMatches = new Map();
    const chunks = [];
    for (let index = 0; index < records.length; index += 250) chunks.push(records.slice(index, index + 250));

    for (const chunk of chunks) {
        const numbers = [...new Set(chunk.map(row => row.studentNumber.toLowerCase()))];
        const emails = [...new Set(chunk.map(row => row.schoolEmail).filter(Boolean))];
        const names = [...new Set(chunk.map(row => row.completeName.trim().toLowerCase()).filter(Boolean))];
        const numberMarks = numbers.map(() => "?").join(",");
        const emailMarks = emails.map(() => "?").join(",");
        const nameMarks = names.map(() => "?").join(",");

        if (numbers.length) {
            const [rosters] = await connection.query(`
                SELECT student_number, status FROM student_roster
                WHERE student_number IN (${numberMarks})
            `, numbers);
            for (const row of rosters) existingRosters.set(String(row.student_number).toLowerCase(), row);

            const [students] = await connection.query(`
                SELECT id, student_number FROM users
                WHERE student_number IN (${numberMarks})
            `, numbers);
            for (const row of students) existingStudents.set(String(row.student_number).toLowerCase(), row);

            const [nameCollisions] = await connection.query(`
                SELECT id, username, role, account_status FROM users
                WHERE username IN (${numberMarks})
            `, numbers.map(number => number.toLowerCase()));
            for (const row of nameCollisions) usernames.set(String(row.username).toLowerCase(), row);
        }

        if (emails.length) {
            const [matches] = await connection.query(`
                SELECT id, role, account_status, student_number,
                    LOWER(TRIM(email)) AS primary_email,
                    LOWER(TRIM(google_email)) AS linked_email
                FROM users
                WHERE LOWER(TRIM(email)) IN (${emailMarks})
                    OR LOWER(TRIM(google_email)) IN (${emailMarks})
            `, [...emails, ...emails]);
            for (const row of matches) {
                for (const email of [row.primary_email, row.linked_email].filter(Boolean)) {
                    if (!accountMatches.has(email)) accountMatches.set(email, []);
                    accountMatches.get(email).push(row);
                }
            }
        }

        if (names.length) {
            const [matches] = await connection.query(`
                SELECT u.id, u.name, u.email, u.account_status, sections.section_name
                FROM users AS u
                LEFT JOIN sections ON sections.id = u.section_id
                LEFT JOIN student_roster AS linked ON linked.matched_user_id = u.id
                WHERE LOWER(TRIM(u.role)) = 'student' AND u.student_number IS NULL
                    AND linked.id IS NULL
                    AND LOWER(TRIM(u.name)) IN (${nameMarks})
                ORDER BY u.name, u.id
            `, names);
            for (const row of matches) {
                const key = String(row.name || "").trim().toLowerCase();
                if (!nameMatches.has(key)) nameMatches.set(key, []);
                nameMatches.get(key).push({
                    id: Number(row.id),
                    name: row.name || "",
                    email: row.email || "",
                    section_name: row.section_name || "No section",
                    account_status: row.account_status || "active"
                });
            }
        }
    }

    for (const row of records) {
        const sectionMatches = sectionsByName.get(row.section.trim().toLowerCase()) || [];
        if (sectionMatches.length === 0) row.errors.push("Section does not exist yet. Create it in Section Management before importing this roster.");
        else if (sectionMatches.length > 1) row.errors.push("Section name is ambiguous in the database. An administrator must resolve duplicate section names first.");
        else row.section_id = Number(sectionMatches[0].id);

        const key = row.studentNumber.toLowerCase();
        if (existingRosters.has(key)) row.errors.push("This Student Number already exists in the imported roster.");
        if (existingStudents.has(key)) row.errors.push("This Student Number is already assigned to an AICEE account.");

        if (row.schoolEmail) {
            const matches = accountMatches.get(row.schoolEmail) || [];
            const distinct = [...new Map(matches.map(account => [Number(account.id), account])).values()];
            if (distinct.length > 1) {
                row.errors.push("School Email matches more than one existing account field. An administrator must review the records.");
            } else if (distinct.length === 1) {
                const match = distinct[0];
                if (String(match.role || "").toLowerCase() !== "student") {
                    row.errors.push("School Email is already used by a non-student account.");
                } else if (String(match.account_status || "active") !== "active") {
                    row.errors.push("School Email belongs to an inactive student account. Restore or review that account before import.");
                } else if (match.student_number) {
                    row.errors.push("School Email belongs to a student who already has a Student Number assigned.");
                } else {
                    row.matched_user_id = Number(match.id);
                    row.match_type = "exact_verified_email_match_candidate";
                }
            }
        }

        if (!row.matched_user_id) {
            const possibleMatches = nameMatches.get(row.completeName.trim().toLowerCase()) || [];
            if (possibleMatches.length) {
                row.possible_matches = possibleMatches;
                const decision = decisions[String(row.rowNumber)];
                if (decision === "new") {
                    row.match_type = "administrator_confirmed_new_account";
                } else if (decision !== undefined && decision !== null && decision !== "") {
                    const selected = possibleMatches.find(candidate => candidate.id === Number(decision));
                    if (!selected) {
                        row.errors.push("Selected legacy account is not a valid match for this roster row.");
                    } else if (selected.account_status !== "active") {
                        row.errors.push("The selected legacy account is inactive. Restore it before matching this roster row.");
                    } else {
                        row.matched_user_id = selected.id;
                        row.match_type = "administrator_matched_legacy_account";
                    }
                } else {
                    row.requires_identity_review = true;
                }
            }
        }

        const usernameMatch = usernames.get(key);
        if (usernameMatch && Number(usernameMatch.id) !== Number(row.matched_user_id || 0)) {
            row.errors.push("This Student Number conflicts with another account username. An administrator must review that account first.");
        }
    }

    return {
        records,
        can_import: records.length > 0 && records.every(row => row.errors.length === 0 && !row.requires_identity_review)
    };
}

function registerStudentOnboardingRoutes({ app, db, authenticateToken, requireRole, issueAuthToken, safeUserRecord, bcryptRounds, sendEmail = sendTransactionalEmail }) {
    const csvUpload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: MAX_ROSTER_CSV_BYTES, files: 1, fields: 2 }
    });
    const activationLimiter = makeLimiter(db, "student-activation", 1000, "Too many activation attempts from this network. Wait 15 minutes and try again.");
    const activationStudentLimiter = makeLimiter(db, "student-activation-number", 20, "Too many activation attempts for this Student Number. Wait 15 minutes and try again.", 15 * 60 * 1000, req => normalizeStudentNumber(req.body?.student_number)?.toLowerCase());
    const googleLimiter = makeLimiter(db, "google-sign-in", 1000, "Too many Google sign-in attempts from this network. Wait 15 minutes and try again.");
    const resetLimiter = makeLimiter(db, "password-recovery", 100, "Too many recovery requests from this network. Wait 15 minutes and try again.");
    const recoveryIdentifierLimiter = makeLimiter(db, "password-recovery-id", 3, "Too many recovery requests for this identifier. Wait an hour and try again.", 60 * 60 * 1000, req => String(req.body?.identifier ?? req.body?.username ?? req.body?.email ?? "").trim().toLowerCase());
    const emailLimiter = makeLimiter(db, "email-verification-user", 5, "Too many email verification requests for this account. Wait 15 minutes and try again.", 15 * 60 * 1000, req => req.auth?.userId ? `student:${Number(req.auth.userId)}` : "");
    const rosterImportLimiter = makeLimiter(db, "roster-import", 20, "Too many roster upload requests. Wait before trying again.", 60 * 60 * 1000);
    const activationDeliveryLimiter = makeLimiter(db, "activation-delivery", 3, "Too many links requested for this student. Try again in an hour.", 60 * 60 * 1000, req => String(req.params.rosterId));

    app.post("/admin/student-roster/:rosterId/activation-link", authenticateToken, requireRole("admin"), activationDeliveryLimiter, async (req, res) => {
        const rosterId = Number(req.params.rosterId);
        if (!Number.isSafeInteger(rosterId) || rosterId < 1) return res.sendStatus(400);
        const school = db.school?.();
        const domains = String(school ? school.emailDomains : (process.env.AICEE_SCHOOL_EMAIL_DOMAINS || "")).toLowerCase().split(",").map(value => value.trim()).filter(Boolean);
        if (!domains.length) return res.status(503).json({ success: false, message: "Set AICEE_SCHOOL_EMAIL_DOMAINS before sending links." });
        const token = generateOneTimeToken();
        const hash = hashOneTimeToken(token);
        try {
            const url = new URL(school?.origin || process.env.APP_BASE_URL);
            if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) ||
                url.username || url.password) return res.status(503).json({ success: false, message: "Configure the school's HTTPS address." });
            const roster = await inTransaction(db, async connection => {
                const [[row]] = await connection.query(
                    "SELECT student_number, school_email, status FROM student_roster WHERE id = ? FOR UPDATE", [rosterId]);
                const email = normalizeEmail(row?.school_email);
                if (row?.status !== "pending" || !email || !domains.includes(email.split("@").pop())) return null;
                await connection.query(
                    `INSERT INTO student_activation_links (roster_id, school_email, token_hash, expires_at)
                     VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 MINUTE))
                     ON DUPLICATE KEY UPDATE school_email = VALUES(school_email), token_hash = VALUES(token_hash), expires_at = VALUES(expires_at)`,
                    [rosterId, email, hash]);
                return { studentNumber: row.student_number, email };
            });
            if (!roster) return res.status(422).json({ success: false, message: "A pending student with an approved school email is required. Use an adviser card otherwise." });
            url.hash = new URLSearchParams({ "student-activation": token, student: roster.studentNumber }).toString();
            try {
                await sendEmail({
                    to: roster.email,
                    subject: "Activate your AIcee account",
                    text: "Use this link to activate your AIcee account within 30 minutes: " + url + "\n\nIf you were not expecting this, contact your class adviser.",
                    html: '<p>Use this link to activate your AIcee account within 30 minutes.</p><p><a href="' + htmlEscape(url.toString()) + '">Activate AIcee account</a></p><p>If you were not expecting this, contact your class adviser.</p>'
                });
            } catch {
                await db.query("DELETE FROM student_activation_links WHERE roster_id = ? AND token_hash = ?", [rosterId, hash]);
                return res.status(503).json({ success: false, message: "Email delivery failed. Check the sender configuration or use an activation card." });
            }
            res.set("Cache-Control", "private, no-store");
            return res.json({ success: true, message: "Activation link sent to the roster school email. It expires in 30 minutes." });
        } catch (error) {
            console.error("Digital activation delivery failed", error.code || error.name);
            return res.status(503).json({ success: false, message: "The activation link could not be sent." });
        }
    });

    // Preview performs the same database checks as commit but never stores records or returns activation codes.
    app.post("/admin/student-roster/preview", authenticateToken, requireRole("admin"), rosterImportLimiter, csvUpload.single("roster"), async (req, res) => {
        try {
            if (!req.file) return res.status(400).json({ success: false, message: "Choose a CSV roster file first." });
            const parsed = parseStudentRosterCsv(req.file.buffer.toString("utf8"));
            const validation = await loadRosterValidation(db, parsed);
            res.setHeader("Cache-Control", "no-store");
            return res.json({
                success: true,
                row_count: parsed.rowCount,
                valid_count: validation.records.filter(row => row.errors.length === 0 && !row.requires_identity_review).length,
                invalid_count: validation.records.filter(row => row.errors.length > 0).length,
                identity_review_count: validation.records.filter(row => row.requires_identity_review).length,
                can_import: parsed.invalidCount === 0 && validation.can_import,
                rows: validation.records.map(({ rowNumber, studentNumber, completeName, gradeLevel, section, schoolEmail, match_type, errors, possible_matches, requires_identity_review }) => ({
                    row_number: rowNumber,
                    student_number: studentNumber,
                    name: completeName,
                    grade_level: gradeLevel,
                    section,
                    school_email: schoolEmail,
                    match_type,
                    possible_matches,
                    requires_identity_review,
                    errors
                }))
            });
        } catch (error) {
            const status = error instanceof TypeError || error instanceof RangeError ? 400 : 500;
            if (status === 500) console.error("Student roster preview failed.", { code: error.code || "UNKNOWN" });
            return res.status(status).json({ success: false, message: status === 400 ? error.message : "Could not preview this roster." });
        }
    });

    app.post("/admin/student-roster/import", authenticateToken, requireRole("admin"), rosterImportLimiter, csvUpload.single("roster"), async (req, res) => {
        try {
            if (!req.file) return res.status(400).json({ success: false, message: "Choose a CSV roster file first." });
            const parsed = parseStudentRosterCsv(req.file.buffer.toString("utf8"));
            if (parsed.invalidCount > 0) return res.status(422).json({ success: false, message: "Fix the CSV validation errors before importing.", rows: parsed.records.filter(row => row.errors.length).map(row => ({ row_number: row.rowNumber, errors: row.errors })) });
            const decisions = parseRosterDecisions(req.body?.decisions);

            const result = await inTransaction(db, async connection => {
                const validation = await loadRosterValidation(connection, parsed, decisions);
                if (!validation.can_import) {
                    const error = new Error("Roster changed or has unresolved existing-account matches. Review every flagged row before importing.");
                    error.code = "ROSTER_CONFLICT";
                    error.rows = validation.records.filter(row => row.errors.length || row.requires_identity_review).map(row => ({
                        row_number: row.rowNumber,
                        name: row.completeName,
                        student_number: row.studentNumber,
                        grade_level: row.gradeLevel,
                        section: row.section,
                        school_email: row.schoolEmail,
                        match_type: row.match_type,
                        possible_matches: row.possible_matches,
                        requires_identity_review: row.requires_identity_review,
                        errors: row.errors
                    }));
                    throw error;
                }

                const matchedCount = validation.records.filter(row => row.matched_user_id).length;
                const newAccountCount = validation.records.length - matchedCount;
                if (newAccountCount > 0 && req.body?.confirm_new_accounts !== "true") {
                    const error = new Error("Confirm that every unmatched roster row represents a new student before creating new student records.");
                    error.code = "ROSTER_CONFIRMATION_REQUIRED";
                    error.newAccountCount = newAccountCount;
                    throw error;
                }
                const [batchResult] = await connection.query(`
                    INSERT INTO roster_import_batches (imported_by, row_count, matched_existing_count, created_count)
                    VALUES (?, ?, ?, ?)
                `, [req.auth.userId, validation.records.length, matchedCount, validation.records.length - matchedCount]);

                const cards = [];
                const cardRows = [];
                for (const row of validation.records) {
                    const code = generateActivationCode();
                    cardRows.push([
                        row.studentNumber,
                        row.completeName,
                        row.gradeLevel,
                        row.section_id,
                        row.schoolEmail,
                        row.matched_user_id,
                        hashActivationCode(code),
                        dateAfterDays(ACTIVATION_CODE_DAYS),
                        req.auth.userId
                    ]);
                    cards.push({
                        student_number: row.studentNumber,
                        name: row.completeName,
                        grade_level: row.gradeLevel,
                        section: row.section,
                        activation_code: code
                    });
                }

                for (let offset = 0; offset < cardRows.length; offset += 250) {
                    const chunk = cardRows.slice(offset, offset + 250);
                    const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?)").join(",");
                    await connection.query(`
                        INSERT INTO student_roster (
                            student_number, complete_name, grade_level, section_id, school_email,
                            matched_user_id, activation_code_hash, activation_expires_at, imported_by
                        ) VALUES ${placeholders}
                    `, chunk.flat());
                }

                await connection.query(`
                    INSERT INTO registration_audit_logs (actor_user_id, event_type, ip_hash)
                    VALUES (?, 'roster_imported', ?)
                `, [req.auth.userId, hashIp(req.ip)]);

                return { batch_id: Number(batchResult.insertId), cards, matchedCount };
            });

            res.setHeader("Cache-Control", "no-store, private");
            return res.status(201).json({
                success: true,
                batch_id: result.batch_id,
                imported_count: result.cards.length,
                matched_existing_count: result.matchedCount,
                activation_cards: result.cards,
                message: "Roster imported. Save or print the activation cards now; the plaintext codes will not be shown again."
            });
        } catch (error) {
            if (error.code === "ROSTER_CONFLICT") {
                return res.status(409).json({ success: false, message: error.message, rows: error.rows });
            }
            if (error.code === "ROSTER_CONFIRMATION_REQUIRED") {
                return res.status(409).json({ success: false, code: error.code, new_account_count: error.newAccountCount, message: error.message });
            }
            if (error.code === "ER_DUP_ENTRY") {
                return res.status(409).json({ success: false, message: "A Student Number or matched account already exists. Refresh the preview and resolve the conflict." });
            }
            const status = error instanceof TypeError || error instanceof RangeError ? 400 : 500;
            if (status === 500) console.error("Student roster import failed.", { code: error.code || "UNKNOWN" });
            return res.status(status).json({ success: false, message: status === 400 ? error.message : "Could not import this roster." });
        }
    });

    app.get("/admin/student-roster/summary", authenticateToken, requireRole("admin"), async (_req, res) => {
        try {
            const [[counts]] = await db.query(`
                SELECT
                    SUM(CASE WHEN r.status = 'pending' THEN 1 ELSE 0 END) AS pending,
                    SUM(CASE WHEN r.status = 'activated' AND u.account_status = 'active' THEN 1 ELSE 0 END) AS active,
                    SUM(CASE WHEN r.status = 'activated' AND u.account_status <> 'active' THEN 1 ELSE 0 END) AS archived
                FROM student_roster AS r
                LEFT JOIN users AS u ON u.id = r.activated_user_id
            `);
            const [[batches]] = await db.query(`SELECT COUNT(*) AS total FROM roster_import_batches`);
            return res.json({ success: true, summary: { pending: Number(counts?.pending) || 0, active: Number(counts?.active) || 0, archived: Number(counts?.archived) || 0, import_batches: Number(batches?.total) || 0 } });
        } catch (error) {
            console.error("Roster summary failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not load roster summary." });
        }
    });

    app.get("/admin/student-roster", authenticateToken, requireRole("admin"), async (req, res) => {
        const status = String(req.query.status || "pending").toLowerCase();
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const limit = safeLimit(req.query.limit);
        if (!["pending", "active", "archived"].includes(status)) return res.status(400).json({ success: false, message: "Roster status must be pending, active, or archived." });
        try {
            const statusClause = status === "pending"
                ? "r.status = 'pending'"
                : status === "active"
                    ? "r.status = 'activated' AND u.account_status = 'active'"
                    : "r.status = 'activated' AND u.account_status <> 'active'";
            const [[countRow]] = await db.query(`
                SELECT COUNT(*) AS total FROM student_roster AS r
                LEFT JOIN users AS u ON u.id = r.activated_user_id
                WHERE ${statusClause}
            `);
            const offset = (page - 1) * limit;
            const [rows] = await db.query(`
                SELECT r.id, r.student_number, r.complete_name, r.grade_level,
                    s.section_name, r.school_email, r.status, r.created_at,
                    r.activation_expires_at, r.activation_attempts,
                    r.matched_user_id, r.activated_user_id, u.account_status
                FROM student_roster AS r
                LEFT JOIN sections AS s ON s.id = r.section_id
                LEFT JOIN users AS u ON u.id = r.activated_user_id
                WHERE ${statusClause}
                ORDER BY r.created_at DESC, r.id DESC
                LIMIT ? OFFSET ?
            `, [limit, offset]);
            return res.json({ success: true, status, page, limit, total: Number(countRow?.total) || 0, rows });
        } catch (error) {
            console.error("Roster list failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not load roster records." });
        }
    });

    app.get("/admin/student-roster/unmatched-accounts", authenticateToken, requireRole("admin"), async (_req, res) => {
        try {
            const [rows] = await db.query(`
                SELECT u.id, u.name, u.email, s.section_name
                FROM users AS u
                LEFT JOIN sections AS s ON s.id = u.section_id
                LEFT JOIN student_roster AS r ON r.matched_user_id = u.id
                WHERE LOWER(TRIM(u.role)) = 'student' AND u.account_status = 'active'
                    AND u.student_number IS NULL AND r.id IS NULL
                ORDER BY u.name LIMIT 500
            `);
            return res.json({ success: true, accounts: rows });
        } catch (error) {
            console.error("Unmatched account lookup failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not load unmatched student accounts." });
        }
    });

    app.post("/admin/student-roster/:rosterId/match", authenticateToken, requireRole("admin"), async (req, res) => {
        const rosterId = Number(req.params.rosterId);
        const userId = Number(req.body?.user_id);
        if (!Number.isSafeInteger(rosterId) || rosterId < 1 || !Number.isSafeInteger(userId) || userId < 1) return res.status(400).json({ success: false, message: "Select a valid roster row and existing student account." });
        try {
            await inTransaction(db, async connection => {
                const [rosters] = await connection.query(`SELECT id, status, matched_user_id FROM student_roster WHERE id = ? FOR UPDATE`, [rosterId]);
                if (!rosters.length || rosters[0].status !== "pending") {
                    const error = new Error("Pending roster record not found."); error.code = "NOT_PENDING"; throw error;
                }
                if (rosters[0].matched_user_id && Number(rosters[0].matched_user_id) !== userId) {
                    const error = new Error("A different existing account is already matched."); error.code = "MATCH_CONFLICT"; throw error;
                }
                const [users] = await connection.query(`
                    SELECT id FROM users WHERE id = ? AND LOWER(TRIM(role)) = 'student'
                        AND account_status = 'active' AND student_number IS NULL FOR UPDATE
                `, [userId]);
                if (!users.length) { const error = new Error("Choose an active legacy student without a Student Number."); error.code = "MATCH_CONFLICT"; throw error; }
                const [prior] = await connection.query(`SELECT id FROM student_roster WHERE matched_user_id = ? AND id <> ? LIMIT 1`, [userId, rosterId]);
                if (prior.length) { const error = new Error("This existing account is already matched to another roster row."); error.code = "MATCH_CONFLICT"; throw error; }
                await connection.query(`UPDATE student_roster SET matched_user_id = ? WHERE id = ?`, [userId, rosterId]);
                await connection.query(`
                    INSERT INTO registration_audit_logs (actor_user_id, student_roster_id, affected_user_id, event_type, ip_hash)
                    VALUES (?, ?, ?, 'legacy_account_matched', ?)
                `, [req.auth.userId, rosterId, userId, hashIp(req.ip)]);
            });
            return res.json({ success: true, message: "Existing student account matched. The account and its saved records will be preserved when the student activates." });
        } catch (error) {
            if (["NOT_PENDING", "MATCH_CONFLICT"].includes(error.code)) return res.status(error.code === "NOT_PENDING" ? 404 : 409).json({ success: false, message: error.message });
            console.error("Legacy account match failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not match this student account." });
        }
    });

    app.post("/admin/student-roster/:rosterId/activation-code", authenticateToken, requireRole("admin"), async (req, res) => {
        const rosterId = Number(req.params.rosterId);
        if (!Number.isSafeInteger(rosterId) || rosterId < 1) return res.status(400).json({ success: false, message: "Valid roster record is required." });
        try {
            const code = generateActivationCode();
            const result = await inTransaction(db, async connection => {
                const [rows] = await connection.query(`SELECT id, student_number, complete_name, grade_level, section_id, status FROM student_roster WHERE id = ? FOR UPDATE`, [rosterId]);
                if (!rows.length || rows[0].status !== "pending") { const error = new Error("Only pending roster records can receive a new code."); error.code = "NOT_PENDING"; throw error; }
                await connection.query(`
                    UPDATE student_roster SET activation_code_hash = ?, activation_expires_at = ?,
                        activation_attempts = 0, activation_locked_until = NULL WHERE id = ?
                `, [hashActivationCode(code), dateAfterDays(ACTIVATION_CODE_DAYS), rosterId]);
                const [sections] = await connection.query(`SELECT section_name FROM sections WHERE id = ? LIMIT 1`, [rows[0].section_id]);
                await connection.query(`
                    INSERT INTO registration_audit_logs (actor_user_id, student_roster_id, event_type, ip_hash)
                    VALUES (?, ?, 'activation_code_rotated', ?)
                `, [req.auth.userId, rosterId, hashIp(req.ip)]);
                return { ...rows[0], section_name: sections[0]?.section_name || "" };
            });
            res.setHeader("Cache-Control", "no-store, private");
            return res.json({ success: true, activation_card: { student_number: result.student_number, name: result.complete_name, grade_level: result.grade_level, section: result.section_name, activation_code: code }, message: "This code is shown once. Save or print it before closing." });
        } catch (error) {
            if (error.code === "NOT_PENDING") return res.status(409).json({ success: false, message: error.message });
            console.error("Activation code rotation failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not create a new activation code." });
        }
    });

    app.post("/admin/student-roster/:rosterId/cancel", authenticateToken, requireRole("admin"), async (req, res) => {
        const rosterId = Number(req.params.rosterId);
        if (!Number.isSafeInteger(rosterId) || rosterId < 1) return res.status(400).json({ success: false, message: "Valid roster record is required." });
        try {
            const result = await inTransaction(db, async connection => {
                const [rows] = await connection.query(`SELECT id, status FROM student_roster WHERE id = ? FOR UPDATE`, [rosterId]);
                if (!rows.length || rows[0].status !== "pending") { const error = new Error("Only a pending roster record can be cancelled."); error.code = "NOT_PENDING"; throw error; }
                await connection.query(`UPDATE student_roster SET status = 'cancelled', activation_code_hash = NULL WHERE id = ?`, [rosterId]);
                await connection.query(`INSERT INTO registration_audit_logs (actor_user_id, student_roster_id, event_type, ip_hash) VALUES (?, ?, 'roster_cancelled', ?)`, [req.auth.userId, rosterId, hashIp(req.ip)]);
                return true;
            });
            return res.json({ success: result, message: "Pending roster entry cancelled. No student account was deleted." });
        } catch (error) {
            if (error.code === "NOT_PENDING") return res.status(409).json({ success: false, message: error.message });
            console.error("Roster cancellation failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not cancel this pending roster entry." });
        }
    });

    app.get("/admin/student-roster/audit", authenticateToken, requireRole("admin"), async (req, res) => {
        const limit = safeLimit(req.query.limit, 50);
        try {
            const [rows] = await db.query(`
                SELECT l.id, l.event_type, l.created_at, actor.name AS actor_name,
                    r.student_number, affected.name AS affected_name
                FROM registration_audit_logs AS l
                LEFT JOIN users AS actor ON actor.id = l.actor_user_id
                LEFT JOIN student_roster AS r ON r.id = l.student_roster_id
                LEFT JOIN users AS affected ON affected.id = l.affected_user_id
                ORDER BY l.id DESC LIMIT ?
            `, [limit]);
            return res.json({ success: true, logs: rows });
        } catch (error) {
            console.error("Registration audit lookup failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not load registration logs." });
        }
    });

    app.post("/auth/student/activate", activationLimiter, activationStudentLimiter, async (req, res) => {
        const studentNumber = normalizeStudentNumber(req.body?.student_number);
        const activationCode = req.body?.activation_code;
        const password = typeof req.body?.password === "string" ? req.body.password : "";
        const credential = typeof req.body?.google_credential === "string" ? req.body.google_credential : "";
        const digitalToken = req.body?.activation_token;
        let digitalHash = null;
        if (digitalToken !== undefined) {
            try { digitalHash = hashOneTimeToken(digitalToken); }
            catch { return activationError(res); }
        }
        if (!studentNumber || (!digitalHash && typeof activationCode !== "string") || (!password && !credential)) return activationError(res);
        if (password && (password.length < 8 || Buffer.byteLength(password, "utf8") > 72)) {
            return res.status(400).json({ success: false, message: "Password must be at least 8 characters and no more than 72 bytes." });
        }

        let identity = null;
        if (credential) {
            try { identity = await verifyGoogleCredential(credential, db.school?.()); }
            catch { return res.status(400).json({ success: false, message: "Google could not verify that account. Try again or choose a local password." }); }
        }

        let hashedPassword;
        try {
            hashedPassword = await bcrypt.hash(password || crypto.randomBytes(32).toString("base64url"), bcryptRounds);
        } catch {
            return res.status(500).json({ success: false, message: "Could not finish account activation." });
        }

        try {
            const activated = await inTransaction(db, async connection => {
                const [rows] = await connection.query(`
                    SELECT * FROM student_roster WHERE student_number = ? FOR UPDATE
                `, [studentNumber]);
                if (!rows.length) return null;
                const roster = rows[0];
                if (roster.status !== "pending") return null;
                if (roster.activation_locked_until && new Date(roster.activation_locked_until).getTime() > Date.now()) return null;

                let codeMatches;
                if (digitalHash) {
                    const [[link]] = await connection.query(
                        `SELECT 1 FROM student_activation_links
                         WHERE roster_id = ? AND school_email = ? AND token_hash = ? AND expires_at > UTC_TIMESTAMP() FOR UPDATE`,
                        [roster.id, normalizeEmail(roster.school_email), digitalHash]);
                    codeMatches = Boolean(link);
                } else {
                    if (!roster.activation_code_hash || !roster.activation_expires_at ||
                        new Date(roster.activation_expires_at).getTime() <= Date.now()) return null;
                    codeMatches = activationCodeMatches(activationCode, roster.activation_code_hash);
                }
                if (!codeMatches) {
                    const attempts = Number(roster.activation_attempts || 0) + 1;
                    await connection.query(`
                        UPDATE student_roster SET activation_attempts = ?,
                            activation_locked_until = IF(? >= 8, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE), activation_locked_until)
                        WHERE id = ?
                    `, [Math.min(attempts, 255), attempts, roster.id]);
                    return null;
                }

                let user = null;
                if (roster.matched_user_id) {
                    const [users] = await connection.query(`
                        SELECT id, name, email, google_sub, role, section_id, diagnostic_completed,
                            must_change_password, token_version, created_at, account_status
                        FROM users WHERE id = ? AND LOWER(TRIM(role)) = 'student'
                            AND account_status = 'active' FOR UPDATE
                    `, [roster.matched_user_id]);
                    if (!users.length) return null;
                    user = users[0];
                }

                if (identity && user && user.google_sub && user.google_sub !== identity.sub) {
                    const error = new Error("Existing account already has a different Google identity."); error.code = "GOOGLE_LINK_CONFLICT"; throw error;
                }
                if (identity && await findGoogleEmailConflict(connection, identity, Number(user?.id || 0))) {
                    const error = new Error("Google account is already linked elsewhere."); error.code = "GOOGLE_LINK_CONFLICT"; throw error;
                }

                if (user) {
                    await connection.query(`
                        UPDATE users SET name = ?, section_id = ?, grade_level = ?, student_number = ?,
                            password = ?, password_login_enabled = ?, must_change_password = 0,
                            token_version = token_version + 1
                        WHERE id = ?
                    `, [roster.complete_name, roster.section_id, roster.grade_level, roster.student_number,
                        hashedPassword, password ? 1 : 0, user.id]);
                    user = { ...user, name: roster.complete_name, section_id: roster.section_id, grade_level: roster.grade_level, student_number: roster.student_number,
                        password_login_enabled: password ? 1 : 0, must_change_password: 0, token_version: Number(user.token_version || 0) + 1 };
                } else {
                    const [inserted] = await connection.query(`
                        INSERT INTO users (
                            name, email, username, password, role, bio, section_id,
                            diagnostic_completed, must_change_password, token_version,
                            account_status, student_number, grade_level, password_login_enabled
                        ) VALUES (?, NULL, NULL, ?, 'student', '', ?, 0, 0, 0, 'active', ?, ?, ?)
                    `, [roster.complete_name, hashedPassword, roster.section_id, roster.student_number, roster.grade_level, password ? 1 : 0]);
                    const [newUsers] = await connection.query(`
                        SELECT id, name, email, google_sub, role, section_id, diagnostic_completed,
                            must_change_password, token_version, created_at, account_status,
                            student_number, grade_level, password_login_enabled
                        FROM users WHERE id = ? LIMIT 1
                    `, [inserted.insertId]);
                    user = newUsers[0];
                }

                if (identity) await applyGoogleIdentity(connection, user, identity);
                if (digitalHash) await connection.query("DELETE FROM student_activation_links WHERE roster_id = ?", [roster.id]);

                await connection.query(`
                    UPDATE student_roster SET status = 'activated', activated_user_id = ?,
                        activation_code_hash = NULL, activation_expires_at = NULL,
                        activation_attempts = 0, activation_locked_until = NULL,
                        activated_at = UTC_TIMESTAMP()
                    WHERE id = ? AND status = 'pending'
                `, [user.id, roster.id]);
                await connection.query(`
                    INSERT INTO registration_audit_logs (student_roster_id, affected_user_id, event_type, ip_hash)
                    VALUES (?, ?, 'student_activated', ?)
                `, [roster.id, user.id, hashIp(req.ip)]);

                const [refreshed] = await connection.query(`
                    SELECT id, name, email, role, bio, section_id, diagnostic_completed,
                        email_verified_at, must_change_password, created_at, token_version, student_number,
                        grade_level, password_login_enabled, google_sub
                    FROM users WHERE id = ? LIMIT 1
                `, [user.id]);
                return refreshed[0];
            });

            if (!activated) return activationError(res);
            const token = issueAuthToken(activated);
            return res.status(201).json({ success: true, token, user: safeUserRecord(activated), message: "Your AICEE student account is ready." });
        } catch (error) {
            if (error.code === "GOOGLE_LINK_CONFLICT") return res.status(409).json({ success: false, message: "That Google account is already linked to another AICEE account. Contact your adviser if you think this is a mistake." });
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "This Student Number or Google account is already connected. Contact your adviser." });
            console.error("Student activation failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not finish account activation." });
        }
    });

    app.post("/auth/google/login", googleLimiter, async (req, res) => {
        try {
            const identity = await verifyGoogleCredential(req.body?.credential, db.school?.());
            const [users] = await db.query(`
                SELECT id, name, email, email_verified_at, google_sub, role, bio, section_id, diagnostic_completed,
                    must_change_password, created_at, token_version, student_number,
                    grade_level, password_login_enabled
                FROM users
                WHERE google_sub = ? AND LOWER(TRIM(role)) = 'student' AND account_status = 'active'
                LIMIT 1
            `, [identity.sub]);
            if (!users.length) return res.status(401).json({ success: false, message: "This Google account is not linked to an activated AICEE student account. Activate with your roster card first." });
            const token = issueAuthToken(users[0]);
            return res.json({ success: true, token, user: safeUserRecord(users[0]) });
        } catch (error) {
            if (error.message?.includes("not configured") || error.message?.includes("dependency is not installed")) {
                console.error("Google sign-in configuration is incomplete.");
                return res.status(503).json({ success: false, message: "Google sign-in is not available right now." });
            }
            return res.status(401).json({ success: false, message: "Google sign-in could not be verified." });
        }
    });

    app.post("/auth/google/link", authenticateToken, requireRole("student"), googleLimiter, async (req, res) => {
        try {
            const identity = await verifyGoogleCredential(req.body?.credential, db.school?.());
            await inTransaction(db, async connection => {
                const [users] = await connection.query(`
                    SELECT id, email, google_sub FROM users
                    WHERE id = ? AND LOWER(TRIM(role)) = 'student' AND account_status = 'active'
                    FOR UPDATE
                `, [req.auth.userId]);
                if (!users.length) { const error = new Error("Account unavailable."); error.code = "ACCOUNT_NOT_FOUND"; throw error; }
                await applyGoogleIdentity(connection, users[0], identity);
                await connection.query(`INSERT INTO registration_audit_logs (affected_user_id, event_type, ip_hash) VALUES (?, 'google_account_linked', ?)`, [req.auth.userId, hashIp(req.ip)]);
            });
            return res.json({ success: true, message: "Google account linked. You can use it to sign in and recover access." });
        } catch (error) {
            if (error.code === "GOOGLE_LINK_CONFLICT" || error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "That Google account or email is already connected to another AICEE account." });
            if (error.code === "ACCOUNT_NOT_FOUND") return res.status(404).json({ success: false, message: "Student account not found." });
            if (error.message?.includes("not configured") || error.message?.includes("dependency is not installed")) return res.status(503).json({ success: false, message: "Google linking is not available right now." });
            console.error("Google linking failed.", { code: error.code || "TOKEN_INVALID" });
            return res.status(401).json({ success: false, message: "Google account could not be verified." });
        }
    });

    app.post("/auth/email/verification/request", authenticateToken, requireRole("student"), emailLimiter, async (req, res) => {
        const email = normalizeEmail(req.body?.email);
        if (!email) return res.status(400).json({ success: false, message: "Enter a valid email address." });
        const token = generateOneTimeToken();
        try {
            const [conflicts] = await db.query(`
                SELECT id FROM users WHERE id <> ? AND (
                    LOWER(TRIM(email)) = ? OR LOWER(TRIM(google_email)) = ?
                ) LIMIT 1
            `, [req.auth.userId, email, email]);
            if (conflicts.length) return res.status(409).json({ success: false, message: "That email is already connected to another AICEE account." });

            await inTransaction(db, async connection => {
                await connection.query(`UPDATE email_verification_tokens SET consumed_at = UTC_TIMESTAMP() WHERE user_id = ? AND consumed_at IS NULL`, [req.auth.userId]);
                await connection.query(`
                    INSERT INTO email_verification_tokens (user_id, email, token_hash, expires_at)
                    VALUES (?, ?, ?, ?)
                `, [req.auth.userId, email, hashOneTimeToken(token), dateAfterMinutes(EMAIL_TOKEN_MINUTES)]);
            });
            const link = buildAppUrl("verify-email", token, db.school?.());
            try {
                await sendTransactionalEmail({
                    to: email,
                    subject: "Verify your email for AICEE",
                    text: `Open this link within 30 minutes to verify your AICEE email: ${link}\n\nIf you did not request this, you can ignore this message.`,
                    html: `<p>Open the link below within 30 minutes to verify your AICEE email:</p><p><a href="${htmlEscape(link)}">Verify email</a></p><p>If you did not request this, you can ignore this message.</p>`,
                    idempotencyKey: `email-verify-${crypto.createHash("sha256").update(token).digest("hex")}`
                });
            } catch (deliveryError) {
                await db.query(`UPDATE email_verification_tokens SET consumed_at = UTC_TIMESTAMP() WHERE token_hash = ?`, [hashOneTimeToken(token)]).catch(() => {});
                console.error("Email verification delivery failed.", { statusCode: deliveryError.statusCode || null });
                return res.status(503).json({ success: false, message: "Email could not be sent. Check the email service configuration or try again later." });
            }
            return res.json({ success: true, message: "Verification link sent. Check your email; the link expires in 30 minutes." });
        } catch (error) {
            console.error("Email verification request failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not send the verification email." });
        }
    });

    app.post("/auth/email/verification/confirm", resetLimiter, async (req, res) => {
        const rawToken = req.body?.token;
        let tokenHash;
        try { tokenHash = hashOneTimeToken(rawToken); }
        catch { return res.status(400).json({ success: false, message: "This verification link is invalid or expired." }); }
        try {
            const verifiedEmail = await inTransaction(db, async connection => {
                const [tokens] = await connection.query(`
                    SELECT id, user_id, email, expires_at, consumed_at
                    FROM email_verification_tokens WHERE token_hash = ? FOR UPDATE
                `, [tokenHash]);
                const record = tokens[0];
                if (!record || record.consumed_at || new Date(record.expires_at).getTime() <= Date.now()) {
                    const error = new Error("Invalid or expired verification link."); error.code = "TOKEN_INVALID"; throw error;
                }
                const [conflicts] = await connection.query(`
                    SELECT id FROM users WHERE id <> ? AND (
                        LOWER(TRIM(email)) = ? OR LOWER(TRIM(google_email)) = ?
                    ) LIMIT 1
                `, [record.user_id, record.email.toLowerCase(), record.email.toLowerCase()]);
                if (conflicts.length) { const error = new Error("Email already used."); error.code = "EMAIL_CONFLICT"; throw error; }
                const [updated] = await connection.query(`
                    UPDATE users SET email = ?, email_verified_at = UTC_TIMESTAMP()
                    WHERE id = ? AND account_status = 'active' AND LOWER(TRIM(role)) = 'student'
                `, [record.email, record.user_id]);
                if (!updated.affectedRows) { const error = new Error("Account unavailable."); error.code = "ACCOUNT_NOT_FOUND"; throw error; }
                await connection.query(`UPDATE email_verification_tokens SET consumed_at = UTC_TIMESTAMP() WHERE id = ?`, [record.id]);
                await connection.query(`INSERT INTO registration_audit_logs (affected_user_id, event_type) VALUES (?, 'email_verified')`, [record.user_id]);
                return record.email;
            });
            return res.json({ success: true, email: verifiedEmail, message: "Email verified. You can now use it for password recovery." });
        } catch (error) {
            if (error.code === "TOKEN_INVALID") return res.status(400).json({ success: false, message: "This verification link is invalid or expired." });
            if (error.code === "EMAIL_CONFLICT" || error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "That email is already connected to another AICEE account." });
            console.error("Email verification confirmation failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not verify this email." });
        }
    });

    app.post("/forgot-password", resetLimiter, recoveryIdentifierLimiter, async (req, res) => {
        const identifier = String(req.body?.identifier ?? req.body?.username ?? req.body?.email ?? "").trim();
        if (!identifier || identifier.length > 254) return res.status(400).json({ success: false, message: "Enter your username, Student Number, or email." });
        const email = normalizeEmail(identifier);
        const studentNumber = email ? null : normalizeStudentNumber(identifier);
        if (!email && !studentNumber) return res.status(400).json({ success: false, message: "Enter a valid username, Student Number, or email." });

        try {
            const [users] = await db.query(`
                SELECT id, email, email_verified_at, google_email, google_email_verified_at,
                    password_login_enabled, username, student_number
                FROM users
                WHERE account_status = 'active' AND LOWER(TRIM(role)) = 'student'
                    AND (
                        LOWER(TRIM(email)) = ? OR
                        LOWER(TRIM(google_email)) = ? OR
                        (? IS NOT NULL AND (username = ? OR student_number = ?))
                    )
                LIMIT 2
            `, [email || "", email || "", studentNumber, studentNumber, studentNumber]);

            if (users.length === 1) {
                const user = users[0];
                const verifiedEmail = user.email_verified_at && normalizeEmail(user.email)
                    ? normalizeEmail(user.email)
                    : user.google_email_verified_at ? normalizeEmail(user.google_email) : null;
                if (user.password_login_enabled !== 0 && Number(user.password_login_enabled) !== 0 && verifiedEmail) {
                    const token = generateOneTimeToken();
                    const tokenHash = hashOneTimeToken(token);
                    await inTransaction(db, async connection => {
                        await connection.query(`UPDATE password_reset_tokens SET consumed_at = UTC_TIMESTAMP() WHERE user_id = ? AND consumed_at IS NULL`, [user.id]);
                        await connection.query(`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)`, [user.id, tokenHash, dateAfterMinutes(RESET_TOKEN_MINUTES)]);
                    });
                    try {
                        const link = buildAppUrl("password-reset", token, db.school?.());
                        await sendTransactionalEmail({
                            to: verifiedEmail,
                            subject: "Reset your AICEE password",
                            text: `Open this link within 30 minutes to reset your AICEE password: ${link}\n\nIf you did not request this, you can ignore this message.`,
                            html: `<p>Open the link below within 30 minutes to reset your AICEE password:</p><p><a href="${htmlEscape(link)}">Reset password</a></p><p>If you did not request this, you can ignore this message.</p>`,
                            idempotencyKey: `password-reset-${crypto.createHash("sha256").update(token).digest("hex")}`
                        });
                    } catch (deliveryError) {
                        await db.query(`UPDATE password_reset_tokens SET consumed_at = UTC_TIMESTAMP() WHERE token_hash = ?`, [tokenHash]).catch(() => {});
                        console.error("Password recovery email delivery failed.", { statusCode: deliveryError.statusCode || null });
                    }
                }
            }

            return res.status(202).json({ success: true, message: RECOVERY_MESSAGE });
        } catch (error) {
            console.error("Password recovery request failed.", { code: error.code || "UNKNOWN" });
            // Keep the account-existence response generic even if recovery storage is temporarily unavailable.
            return res.status(202).json({ success: true, message: RECOVERY_MESSAGE });
        }
    });

    app.post("/reset-password", resetLimiter, async (req, res) => {
        let tokenHash;
        const newPassword = typeof req.body?.new_password === "string" ? req.body.new_password : "";
        try { tokenHash = hashOneTimeToken(req.body?.token); }
        catch { return res.status(400).json({ success: false, message: "This reset link is invalid or expired." }); }
        if (newPassword.length < 8 || Buffer.byteLength(newPassword, "utf8") > 72) return res.status(400).json({ success: false, message: "Password must be at least 8 characters and no more than 72 bytes." });

        try {
            const passwordHash = await bcrypt.hash(newPassword, bcryptRounds);
            await inTransaction(db, async connection => {
                const [tokens] = await connection.query(`
                    SELECT id, user_id, expires_at, consumed_at
                    FROM password_reset_tokens WHERE token_hash = ? FOR UPDATE
                `, [tokenHash]);
                const record = tokens[0];
                if (!record || record.consumed_at || new Date(record.expires_at).getTime() <= Date.now()) {
                    const error = new Error("Invalid reset link."); error.code = "TOKEN_INVALID"; throw error;
                }
                const [updated] = await connection.query(`
                    UPDATE users SET password = ?, password_login_enabled = 1,
                        must_change_password = 0, token_version = token_version + 1
                    WHERE id = ? AND account_status = 'active' AND LOWER(TRIM(role)) = 'student'
                `, [passwordHash, record.user_id]);
                if (!updated.affectedRows) { const error = new Error("Account unavailable."); error.code = "ACCOUNT_NOT_FOUND"; throw error; }
                await connection.query(`UPDATE password_reset_tokens SET consumed_at = UTC_TIMESTAMP() WHERE id = ?`, [record.id]);
                await connection.query(`INSERT INTO registration_audit_logs (affected_user_id, event_type) VALUES (?, 'password_reset_completed')`, [record.user_id]);
            });
            return res.json({ success: true, message: "Password updated. Sign in with your new password." });
        } catch (error) {
            if (error.code === "TOKEN_INVALID" || error.code === "ACCOUNT_NOT_FOUND") return res.status(400).json({ success: false, message: "This reset link is invalid or expired." });
            console.error("Password reset failed.", { code: error.code || "UNKNOWN" });
            return res.status(500).json({ success: false, message: "Could not reset the password." });
        }
    });
}

module.exports = {
    registerStudentOnboardingRoutes,
    makeSharedRateLimiter: makeLimiter,
    normalizeEmail,
    normalizeStudentNumber
};
