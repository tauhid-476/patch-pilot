# 05: AST-aware chunking

**What to build:** When a repo is connected, the app fetches its files (ignoring node_modules, dist, .git, lockfiles, binaries), parses `.ts/.tsx/.js/.py` with web-tree-sitter into function/class/method/export chunks carrying filePath, symbolName, start/end line, language, and a per-file `sha256` hash, and falls back to sliding-window line chunks for other text. The Repos page shows the chunk count and a browser to inspect chunks.

**Blocked by:** 04 (Connect a repository)

**Status:** done

**TDD:** yes

- [x] Fetch filters ignored paths and binary/lock files
- [x] Tree-sitter produces symbol-level chunks with correct metadata for TS/JS/Python
- [x] Unsupported text falls back to line-window chunks
- [x] Each file's sha256 is stored for incremental re-indexing
- [x] Repo page shows chunk count and a chunk browser
- [x] Unit tests cover the TS/JS/Python chunkers and the fallback

## Comments

Implemented AST-aware repository indexing with `web-tree-sitter` and the Chunk Browser on `/dashboard/repos`:

- **Schema & Migration:** Added `code_chunks.language` (`text`, default `'text'`) in `src/db/schema.ts` and generated/applied `drizzle/0005_mixed_donald_blake.sql` on Neon Postgres.
- **File Filtering & GitHub Fetch:** Built `src/lib/indexing/filter.ts` (`shouldIgnoreFilePath`, `isBinaryBuffer`, `computeSha256`, `detectLanguage`) and added `fetchRepositoryFiles` to `src/lib/github/client.ts` (recursive Git tree filtering before bounded-concurrency blob fetches, skipping `node_modules`, `dist`, `.git`, lockfiles, assets/binaries, and empty/oversized files).
- **AST & Line-Window Chunker:** Installed `web-tree-sitter`, `tree-sitter-typescript`, `tree-sitter-javascript`, and `tree-sitter-python` (using their shipped `.wasm` grammars with `serverExternalPackages` + `outputFileTracingIncludes` in `next.config.ts`). `src/lib/indexing/chunker.ts` extracts top-level functions, arrow/function variables, classes, class methods (`ClassName.method`), interfaces/types/enums, exports (`export default`, CommonJS `module.exports`/`exports.*`), and Python decorated/async functions and class methods, falling back to overlapping line-window chunks for non-AST text or symbol-less files.
- **Chunk Store, Indexing Service & APIs:** Built `src/lib/indexing/repository.ts` and `src/lib/indexing/service.ts` with sha256-diff incremental re-indexing (skipping unchanged files, updating changed files, removing deleted files). Wired `POST /api/repos` to index on connect, and added `POST /api/repos/[id]/index` and `GET /api/repos/[id]/chunks`.
- **Repos Page & Chunk Browser:** Added `chunkCount` to `PublicRepository` and the connected repositories table, manual `Index`/`Re-index` and `Inspect` actions in `src/components/repos/repos-manager.tsx`, SSR preloading in `src/app/dashboard/repos/page.tsx`, and the `ChunkBrowser` component (`src/components/repos/chunk-browser.tsx`) with file list, sha256 badges, symbol/path search, language filter, pagination, and line-numbered `CodeBlock` inspection.
- **Verification:** `pnpm test` (34 files, 152 tests), `pnpm exec tsc --noEmit`, `pnpm lint`, and `pnpm build` all pass with zero warnings or errors.
