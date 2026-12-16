CREATE TABLE "demo_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"review_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "repositories_owner_name_unique";--> statement-breakpoint
ALTER TABLE "repositories" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_runs" ADD CONSTRAINT "demo_runs_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_runs_user_created_idx" ON "demo_runs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "demo_runs_created_idx" ON "demo_runs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "repositories_user_owner_name_unique" ON "repositories" USING btree ("user_id","owner","name");--> statement-breakpoint
CREATE UNIQUE INDEX "repositories_github_owner_name_unique" ON "repositories" USING btree ("owner","name") WHERE "repositories"."is_demo" = false;