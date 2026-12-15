# 06: Embeddings + hybrid search

**What to build:** Chunks are embedded using the user's embeddings key and stored with a `vector(1536)` column (HNSW) and a `tsvector` column (GIN). A hybrid search fuses pgvector cosine similarity and Postgres full-text ranking via Reciprocal Rank Fusion. A codebase search panel on the repo page returns fused, ranked chunks for a query.

**Blocked by:** 03 (BYOK credentials vault), 05 (AST-aware chunking)

**Status:** ready-for-agent

**TDD:** yes

- [ ] Embeddings are generated with the user's BYOK embeddings key (1536-dim)
- [ ] `vector(1536)` + HNSW and `tsvector` + GIN indexes exist
- [ ] Hybrid search combines cosine and `ts_rank` with RRF and returns ranked chunks
- [ ] Search panel on the repo page returns results with file/symbol/line context
- [ ] Tests cover RRF fusion ordering and an empty-index case
- [ ] Missing/invalid embeddings key surfaces a clear, non-crashing error
