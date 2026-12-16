ALTER TABLE "repositories" ADD COLUMN "embedding_provider" text;--> statement-breakpoint
ALTER TABLE "repositories" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "user_ai_preferences" ADD COLUMN "embedding_provider" text DEFAULT 'openai' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_ai_preferences" ADD COLUMN "embedding_model" text DEFAULT 'text-embedding-3-small' NOT NULL;--> statement-breakpoint
CREATE INDEX "code_chunks_embedding_hnsw_idx" ON "code_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "code_chunks_fts_gin_idx" ON "code_chunks" USING gin ("fts");