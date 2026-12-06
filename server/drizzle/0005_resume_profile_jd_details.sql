ALTER TABLE "candidate_profiles" ADD COLUMN "resume_details" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "job_descriptions" ADD COLUMN "parsed_details" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "job_descriptions" ADD COLUMN "source_type" varchar(20) DEFAULT 'text' NOT NULL;--> statement-breakpoint
ALTER TABLE "job_descriptions" ADD COLUMN "source_filename" varchar(255) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "resume_documents" ADD COLUMN "parsed_profile" jsonb DEFAULT '{}'::jsonb NOT NULL;