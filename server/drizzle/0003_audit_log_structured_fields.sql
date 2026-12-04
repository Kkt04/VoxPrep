ALTER TABLE "audit_logs" ADD COLUMN "user_role" varchar(20) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "resource_type" varchar(40) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "resource_id" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "ix_audit_logs_user_role" ON "audit_logs" USING btree ("user_role");--> statement-breakpoint
CREATE INDEX "ix_audit_logs_resource_type" ON "audit_logs" USING btree ("resource_type");