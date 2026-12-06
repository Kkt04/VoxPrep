ALTER TABLE "interview_turns" ADD COLUMN "evaluation_status" varchar(20) DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_turns" ADD COLUMN "evaluation_error" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_turns" ADD COLUMN "evaluation_details" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_turns" ADD COLUMN "evaluated_at" timestamp with time zone;--> statement-breakpoint
-- Backfill: answers that have a real answer and a score are "evaluated".
UPDATE "interview_turns" SET "evaluation_status" = 'evaluated', "evaluated_at" = "answered_at"
WHERE "answered_at" IS NOT NULL AND "overall_score" IS NOT NULL AND btrim("answer_text") <> '';--> statement-breakpoint
-- Data fix: turns submitted as audio with no transcript were scored from the placeholder text
-- "(Audio submitted without transcript)" (always 28.9). Those numbers were not about the candidate's answer:
-- clear them and mark the turn as needing an answer. Audio files and all other columns are kept.
UPDATE "interview_turns" SET
  "evaluation_status" = 'needs_answer',
  "evaluation_error" = 'No transcript was captured for this answer, so the earlier score was not based on what you said. Answer again to get a real evaluation.',
  "technical_score" = NULL, "communication_score" = NULL, "overall_score" = NULL
WHERE "answered_at" IS NOT NULL AND btrim("answer_text") = '';--> statement-breakpoint
-- In unfinished sessions, reopen those turns so the candidate can answer them again.
UPDATE "interview_turns" t SET "answered_at" = NULL
FROM "interview_sessions" s
WHERE t."session_id" = s."id" AND s."status" <> 'completed' AND t."evaluation_status" = 'needs_answer';
