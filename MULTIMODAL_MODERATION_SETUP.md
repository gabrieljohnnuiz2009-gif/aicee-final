# Multimodal AI and Content Safety Setup

## Deployment prerequisites

- Use Node.js 24.22.1. The Office document parser requires Node.js 22.13 or later.
- Keep the existing `OPENAI_API_KEY` configured on the Render backend. Do not expose it in frontend HTML or JavaScript.
- `OPENAI_VISION_MODEL` is optional; the default is `gpt-4.1-mini` for image questions.
- `OPENAI_TRANSCRIPTION_MODEL` is optional; the default is `gpt-transcribe`.
- `AICEE_MAX_ATTACHMENT_MB` is optional; it defaults to 10 MB per file and is capped at 20 MB.
- Browser voice input requires HTTPS and microphone permission.

## Database

After taking a current Aiven backup, apply `migrations/003_content_moderation.sql` once. It only adds the moderation audit table; it does not alter or delete existing school records. The admin Content Safety page will show its migration-required message until the table exists.

## What the feature does

- AIcee chat and Arena accept up to four PDF, DOC/DOCX, PPT/PPTX, XLSX, CSV, TXT, PNG, JPG/JPEG, or WEBP files per turn.
- Office/PDF text and image content are checked before reaching the AI. Scanned PDFs without selectable text are rejected with a prompt to use a searchable PDF or upload a page image.
- Push-to-talk voice is transcribed on the server; the student can edit the transcript before submitting. Optional spoken replies use the browser's built-in speech synthesis.
- Raw uploads and audio recordings are not saved by AICEE. Files may be sent to the configured OpenAI API for the requested processing; chat text and debate arguments continue to follow existing AICEE history storage.
- A centralized server-side moderation check covers JSON text submissions, multimodal chat/Arena turns, voice transcripts, AIcee replies, Arena evaluations, and text in multipart module/assignment forms. It fails closed when the moderation service cannot be reached.
- Admins can review moderation categories and timestamps. Only flagged public-content submissions may retain a short excerpt; private chat contents are not copied to the moderation log.

## Current scope limits

- Voice is turn-based push-to-talk, not a full-duplex live call. This keeps moderation between the transcript and AI response. Full-duplex Realtime voice needs a separate server-mediated moderation design before it is safe to enable.
- Scanned PDF OCR is not enabled. Upload a page image or a searchable PDF instead.
- The profanity lexicon is a small fallback alongside the OpenAI moderation model, not a complete language dictionary. The system should be reviewed and tuned with the school's moderation policy before broad rollout.
- This setup does not claim support for thousands of simultaneous users. Run production-like load tests and use shared rate-limit storage before scaling Render to multiple instances.
