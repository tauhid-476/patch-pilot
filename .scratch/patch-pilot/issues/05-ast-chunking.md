# 05: AST-aware chunking

**What to build:** When a repo is connected, the app fetches its files (ignoring node_modules, dist, .git, lockfiles, binaries), parses `.ts/.tsx/.js/.py` with web-tree-sitter into function/class/method/export chunks carrying filePath, symbolName, start/end line, language, and a per-file `sha256` hash, and falls back to sliding-window line chunks for other text. The Repos page shows the chunk count and a browser to inspect chunks.

**Blocked by:** 04 (Connect a repository)

**Status:** ready-for-agent

**TDD:** yes

- [ ] Fetch filters ignored paths and binary/lock files
- [ ] Tree-sitter produces symbol-level chunks with correct metadata for TS/JS/Python
- [ ] Unsupported text falls back to line-window chunks
- [ ] Each file's sha256 is stored for incremental re-indexing
- [ ] Repo page shows chunk count and a chunk browser
- [ ] Unit tests cover the TS/JS/Python chunkers and the fallback
