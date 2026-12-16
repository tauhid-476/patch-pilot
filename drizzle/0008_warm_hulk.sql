ALTER TABLE "pr_reviews" ADD COLUMN "delivery_id" text;--> statement-breakpoint
ALTER TABLE "pr_reviews" ADD COLUMN "base_branch" text;--> statement-breakpoint
ALTER TABLE "pr_reviews" ADD COLUMN "head_branch" text;--> statement-breakpoint
ALTER TABLE "pr_reviews" ADD COLUMN "pr_url" text;--> statement-breakpoint
ALTER TABLE "pr_reviews" ADD COLUMN "changed_files" jsonb DEFAULT '[]'::jsonb NOT NULL;