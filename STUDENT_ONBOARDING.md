# AICEE student onboarding implementation

This implementation is integrated into the `aicee-final` repository on the `codex/student-onboarding` branch. It has not connected to Aiven, changed production data, or applied its SQL migration.

## Included

- Admin CSV preview, duplicate/conflict checks, batch import, printable one-time activation cards, pending/active/archived views, legacy-account matching, code rotation/cancellation, and registration audit history.
- Roster-verified student activation using the Student Number and one-time card code. Name, grade, role, and section come from the imported roster.
- Optional verified Google linking and Google sign-in after activation. A verified personal Gmail or school Workspace account is accepted; Google sign-in by itself never creates a student.
- Local-password recovery through a verified email using single-use, expiring, hashed tokens and Resend.
- Shared MySQL-backed rate limits across backend instances, keyed by Student Number/account for onboarding actions so a school-wide shared IP does not stop a whole class; activation cards also lock after repeated incorrect codes.
- An environment-based MySQL pool with a bounded queue and certificate validation enabled.

## Database change

`migrations/001_student_onboarding.sql` is a one-time migration for MySQL 8.4. It preserves existing user IDs and academic/chat records. It adds roster, activation, Google identity, email verification, reset-token, audit, and shared rate-limit storage; it also makes `users.email` optional so students without email can activate.

Before running it:

1. Take a database backup and restore it to a staging database.
2. Review the staged schema, duplicate section names, and current email/index definitions.
3. Apply the SQL file to staging once, then run the onboarding flow against that copy.
4. Schedule a separate production migration after the staged run is approved. Do not rerun this file; it intentionally uses ordinary `ALTER TABLE`/`CREATE TABLE` statements without destructive drops.

The project review found 114 active student accounts, of which 113 have no username. During roster preview, exact school-email matches to active legacy students are offered as account matches. Other legacy students can be manually matched by an administrator after checking the official roster. Names alone are never used to merge accounts. Archived email matches are blocked until the administrator reviews/restores that account. Before importing any unmatched rows as new students, the administrator must check a batch confirmation; the server enforces this even if the browser is bypassed.

## Backend configuration

The updated `database.js` accepts either the current `DB_*` variables or Railway's `MYSQL*` variables:

- Database: `DB_HOST` / `MYSQLHOST`, `DB_USER` / `MYSQLUSER`, `DB_PASSWORD` / `MYSQLPASSWORD`, `DB_NAME` / `MYSQLDATABASE`
- Optional: `DB_PORT` / `MYSQLPORT` (3306), `DB_SSL` (`true` by default), `DB_CA_CERT` (PEM text; `\n` becomes newlines), `DB_CONNECTION_LIMIT` (5 per backend instance), `DB_QUEUE_LIMIT` (50), `DB_CONNECT_TIMEOUT_MS` (10000), `TRUST_PROXY_HOPS` (1 in production by default)
- Authentication/email: `JWT_SECRET` (at least 32 random characters), `GOOGLE_CLIENT_ID`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER`, `APP_BASE_URL`

Keep values in the selected host's environment settings or a local `.env` file. Never commit or send secrets in chat. The pool limit is per backend instance; keep the total below the Aiven connection cap. The pool defaults to 5 connections and a queue of 50 per instance. The shared limiter needs the migration table and uses the trusted client IP; confirm `TRUST_PROXY_HOPS` matches the actual host's proxy path.

Database TLS verifies the server certificate. If Aiven requires its CA bundle, set `DB_CA_CERT` to that PEM. For local non-TLS MySQL only, set `DB_SSL=false`.

The backend dependency `google-auth-library` is included in `package.json` and `package-lock.json`.

Use the same web client ID in `GOOGLE_CLIENT_ID` and the `aicee-google-client-id` meta tag in `index.html`. Configure the Vercel site origin in Google Identity Services. The server checks the token signature, audience, issuer, expiration, and verified email before using the stable Google `sub` identifier.

For demo email delivery, AICEE uses the Gmail API with the `gmail.send` scope and one dedicated sender Gmail account. This sender account is separate from the Google accounts students link to AICEE. The mail sender's OAuth credentials are kept on the backend in Render and must never be placed in frontend files or committed to GitHub.

To configure a demo sender:

1. Create a separate Google Cloud project for the mail sender so its Gmail permission does not get mixed into the student Google sign-in project.
2. Enable the Gmail API in the mail project. Configure the OAuth consent screen as External and Testing, then add only the dedicated sender Gmail account as a test user.
3. Create a Web application OAuth client and add this exact redirect URI: `http://127.0.0.1:53682/oauth2callback`.
4. On a trusted local computer, set `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET` for the new mail OAuth client, then run `npm run gmail:authorize`. Sign in as the dedicated sender account and approve the Gmail send permission. The helper prints a refresh token once; add it directly to Render as `GMAIL_REFRESH_TOKEN`. Never paste it in chat or commit it.
5. Set the same sender mailbox in Render as `GMAIL_SENDER`, set `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET` there, and set `APP_BASE_URL` to the public AICEE frontend origin. Save and redeploy the backend.

An External OAuth app in Testing mode can issue refresh tokens that expire after seven days when requesting Gmail access. That is acceptable for a short demo but requires authorizing again when the token expires. A production launch may require Google OAuth verification for the Gmail scope. Standard Gmail also has per-account sending limits, so this demo setup must not be described as a bulk mail system for thousands of activation messages. A missing or rejected Gmail configuration disables email recovery safely; it does not reveal whether an account exists.

## New routes

- `POST /admin/student-roster/preview`
- `POST /admin/student-roster/import`
- `GET /admin/student-roster/summary`
- `GET /admin/student-roster?status=pending|active|archived&page=1&limit=50`
- `GET /admin/student-roster/unmatched-accounts`
- `POST /admin/student-roster/:rosterId/match`
- `POST /admin/student-roster/:rosterId/activation-code`
- `POST /admin/student-roster/:rosterId/cancel`
- `GET /admin/student-roster/audit`
- `POST /auth/student/activate`
- `POST /auth/google/login` and authenticated student-only `POST /auth/google/link`
- Authenticated student-only `POST /auth/email/verification/request`, then `POST /auth/email/verification/confirm`
- `POST /forgot-password` and `POST /reset-password`

All teacher/admin account creation stays on the existing admin-only paths. Student self-registration remains roster-gated.

## Review and later tests

The helper files have offline tests under `*.test.cjs`. Apply the migration to a disposable staging database before deploying this branch there; the shared login limiter requires the new table. Run authentication, activation, recovery, duplicate prevention, role-security, and concurrent-registration checks in staging, never against live production data. Do not claim support for thousands of simultaneous requests until a concurrent load test has completed and the database/host limits have been measured.
