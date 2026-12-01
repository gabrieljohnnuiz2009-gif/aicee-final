# AIcee Arena deployment notes

AIcee Arena is integrated into the existing AICEE app. It uses the existing Node/Express server, MySQL pool, session authentication, and OpenAI configuration. Arena's prompts are separate from the Study Assistant prompt.

## Files added or changed

- `arena-routes.js` — authenticated Arena API, debate workflow, scoring, showcase, moderation, and teacher/admin summaries.
- `arena-core.js` — server-side rubric normalization, argument validation, and rank thresholds.
- `arena-core.test.cjs` — scoring, rank, and argument-validation tests.
- `migrations/002_aicee_arena.sql` — additive Arena tables and starter debate topics.
- `server.js` — registers Arena endpoints and the separate Arena prompts.
- `public/index.html`, `public/app.js`, `public/aicee-upgrade.css` — responsive Arena, teacher summary, and admin controls.

## Database setup

The migration creates new Arena tables only; it does not change or delete existing user, grade, module, diagnostic, or chat data. Before applying it to the live MySQL database, take a current backup and confirm the earlier onboarding migration and `users.account_status` column are already installed. Then run `migrations/002_aicee_arena.sql` once against the AICEE database. Do not rerun the file after its tables have been created.

Starter topics are included. The admin can choose one active topic as today's daily challenge from **Arena Management**.

## Server configuration

The feature uses existing `OPENAI_API_KEY`. Optionally set `OPENAI_ARENA_MODEL` to a model available to the existing OpenAI account; if unset, Arena uses the current app's configured model name (`gpt-6.1-sol`). No new provider or credential is required.

## Deploy and verify

1. Commit and deploy the code changes to the existing backend/frontend deployment.
2. Apply the additive migration to MySQL after backup.
3. Sign in as a student and start a standard debate. Submit three distinct arguments, review the rubric, refresh, and reopen it from Recent Debates.
4. Confirm points and rank persist, and that repeating a completed challenge or reusing the same argument is rejected.
5. Submit a selected highlight. It should stay out of the community until an admin approves it.
6. Sign in as admin to set the daily challenge, approve/reject pending highlights, and review reports.
7. Sign in as a teacher and confirm the Arena summary includes only learners in sections assigned to that teacher.
8. Run `npm test` and confirm existing login, onboarding, assessment, and AIcee chat behavior.

This code has not been deployed and no live database has been changed from this workspace.
