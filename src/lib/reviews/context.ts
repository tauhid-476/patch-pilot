import {
  EmbeddingsConfigurationError,
  EmbeddingsKeyError,
} from "@/lib/embeddings/client";
import { logEvent } from "@/lib/logging";
import type { ParsedDiffFile } from "@/lib/reviews/diff-parser";
import { redactSecrets } from "@/lib/sandbox/redact";
import {
  hybridSearchRepository,
  type HybridSearchDeps,
  type HybridSearchResult,
} from "@/lib/search/hybrid";

export const MAX_RAG_FILES = 20;
export const PER_FILE_CONTEXT_LIMIT = 5;
const MAX_FILE_QUERY_CHARS = 1_500;
const MAX_DIFF_PROMPT_CHARS = 36_000;
const MAX_CONTEXT_PROMPT_CHARS = 24_000;

export type FileRagContext = {
  filePath: string;
  query: string;
  emptyIndex: boolean;
  results: HybridSearchResult[];
  warning?: string;
};

export type HybridSearchFn = (
  deps: HybridSearchDeps,
  input: {
    userId: string;
    repoId: string;
    query: unknown;
    limit?: number;
    language?: string;
    filePath?: string;
  },
) => ReturnType<typeof hybridSearchRepository>;

function extractHunkContextHeader(header: string): string {
  const idx = header.indexOf("@@", 2);
  if (idx === -1) return "";
  return header.slice(idx + 2).trim();
}

/**
 * Constructs a focused search query for a changed file combining its path,
 * enclosing function signatures from hunk headers, and changed lines.
 */
export function buildFileSearchQuery(file: ParsedDiffFile): string {
  const parts: string[] = [file.path];
  if (file.status === "renamed" && file.oldPath !== file.newPath) {
    parts.push(file.oldPath);
  }

  for (const hunk of file.hunks) {
    const fnContext = extractHunkContextHeader(hunk.header);
    if (fnContext) {
      parts.push(fnContext);
    }

    const changedLines = hunk.content
      .split("\n")
      .filter((line) => line.startsWith("+") || line.startsWith("-"))
      .map((line) => line.slice(1).trim())
      .filter((line) => line.length > 0 && !line.startsWith("//") && !line.startsWith("#"));

    if (changedLines.length > 0) {
      parts.push(changedLines.slice(0, 12).join(" "));
    }
  }

  const combined = redactSecrets(parts.join("\n").trim());
  return combined.length > MAX_FILE_QUERY_CHARS
    ? combined.slice(0, MAX_FILE_QUERY_CHARS)
    : combined;
}

function logContextWarning(
  event: string,
  meta: Record<string, unknown>,
): void {
  logEvent("warn", event, meta);
}

/**
 * Retrieves hybrid-search (pgvector + Postgres FTS RRF) repository context for
 * each changed non-binary file. Degrades gracefully if the repo index is empty
 * or embeddings are not configured for search queries.
 */
export async function retrieveContextForChangedFiles(
  deps: HybridSearchDeps & {
    hybridSearch?: HybridSearchFn;
  },
  input: {
    userId: string;
    repoId: string;
    changedFiles: readonly ParsedDiffFile[];
    perFileLimit?: number;
  },
): Promise<FileRagContext[]> {
  const searchFn = deps.hybridSearch ?? hybridSearchRepository;
  const limit = input.perFileLimit ?? PER_FILE_CONTEXT_LIMIT;

  const targetFiles = [...input.changedFiles]
    .filter((file) => !file.isBinary && file.hunks.length > 0)
    .sort(
      (left, right) =>
        right.additions +
        right.deletions -
        (left.additions + left.deletions),
    )
    .slice(0, MAX_RAG_FILES);

  const contexts: FileRagContext[] = [];
  let embeddingsUnavailable = false;

  for (const file of targetFiles) {
    const query = buildFileSearchQuery(file);
    if (!query) {
      continue;
    }

    if (embeddingsUnavailable && deps.chunkStore.searchChunksByFts) {
      const ftsHits = await deps.chunkStore.searchChunksByFts(
        input.repoId,
        query,
        { limit },
      );
      contexts.push({
        filePath: file.path,
        query,
        emptyIndex: false,
        results: ftsHits.map((hit, idx) => ({
          chunk: hit.chunk,
          rrfScore: 1 / (60 + idx + 1),
          vectorRank: null,
          ftsRank: idx + 1,
          cosineSimilarity: null,
          ftsScore: hit.ftsScore,
        })),
        warning: "Used full-text fallback because embeddings key is unavailable.",
      });
      continue;
    }

    if (embeddingsUnavailable) {
      continue;
    }

    try {
      const response = await searchFn(deps, {
        userId: input.userId,
        repoId: input.repoId,
        query,
        limit,
      });

      contexts.push({
        filePath: file.path,
        query,
        emptyIndex: response.emptyIndex,
        results: response.results,
      });

      // Short-circuit further embedding calls when the repository has zero chunks.
      if (response.emptyIndex) {
        break;
      }
    } catch (error) {
      if (
        error instanceof EmbeddingsConfigurationError ||
        error instanceof EmbeddingsKeyError
      ) {
        embeddingsUnavailable = true;
        logContextWarning("review.rag_embeddings_unavailable", {
          repoId: input.repoId,
          filePath: file.path,
          reason: error.name,
        });

        if (deps.chunkStore.searchChunksByFts) {
          const ftsHits = await deps.chunkStore.searchChunksByFts(
            input.repoId,
            query,
            { limit },
          );
          contexts.push({
            filePath: file.path,
            query,
            emptyIndex: false,
            results: ftsHits.map((hit, idx) => ({
              chunk: hit.chunk,
              rrfScore: 1 / (60 + idx + 1),
              vectorRank: null,
              ftsRank: idx + 1,
              cosineSimilarity: null,
              ftsScore: hit.ftsScore,
            })),
            warning: error.message,
          });
        } else {
          contexts.push({
            filePath: file.path,
            query,
            emptyIndex: false,
            results: [],
            warning: error.message,
          });
        }
        continue;
      }

      throw error;
    }
  }

  return contexts;
}

export function buildReviewPrompt(input: {
  repoFullName?: string;
  prNumber: number;
  prTitle: string;
  baseBranch: string | null;
  headBranch: string | null;
  changedFiles: readonly ParsedDiffFile[];
  fileContexts: readonly FileRagContext[];
  knownSecrets?: readonly (string | null | undefined)[];
}): string {
  const lines: string[] = [
    `Pull Request #${input.prNumber}: ${input.prTitle}`,
  ];

  if (input.repoFullName) {
    lines.push(`Repository: ${input.repoFullName}`);
  }
  if (input.headBranch || input.baseBranch) {
    lines.push(
      `Branches: ${input.headBranch ?? "unknown"} -> ${input.baseBranch ?? "unknown"}`,
    );
  }

  lines.push("", "## Changed Files & Unified Diff Hunks");

  let diffChars = 0;
  for (const file of input.changedFiles) {
    if (file.isBinary) {
      lines.push(`\n### ${file.path} (${file.status}, binary — skipped)`);
      continue;
    }

    const header = `\n### ${file.path} (${file.status}, +${file.additions}/-${file.deletions})`;
    if (diffChars + header.length > MAX_DIFF_PROMPT_CHARS) {
      lines.push("\n[Additional changed files truncated for prompt budget]");
      break;
    }
    lines.push(header);
    diffChars += header.length;

    for (const hunk of file.hunks) {
      const block = `${hunk.header}\n${hunk.content}`;
      if (diffChars + block.length > MAX_DIFF_PROMPT_CHARS) {
        lines.push("[Remaining diff hunks truncated]");
        diffChars = MAX_DIFF_PROMPT_CHARS;
        break;
      }
      lines.push("```diff", block, "```");
      diffChars += block.length;
    }
  }

  lines.push("", "## Related Repository Context (Hybrid Search RAG)");

  const seenChunkIds = new Set<string>();
  let contextChars = 0;
  let addedAnyChunk = false;

  for (const ctx of input.fileContexts) {
    if (ctx.results.length === 0) {
      continue;
    }

    const relevantForFile: string[] = [];
    for (const hit of ctx.results) {
      if (seenChunkIds.has(hit.chunk.id)) {
        continue;
      }
      const symbolLabel = hit.chunk.symbolName
        ? ` symbol=${hit.chunk.symbolName}`
        : "";
      const snippet = [
        `#### ${hit.chunk.filePath} (L${hit.chunk.startLine}-L${hit.chunk.endLine}${symbolLabel})`,
        `\`\`\`${hit.chunk.language}`,
        hit.chunk.content,
        "```",
      ].join("\n");

      if (contextChars + snippet.length > MAX_CONTEXT_PROMPT_CHARS) {
        break;
      }

      seenChunkIds.add(hit.chunk.id);
      relevantForFile.push(snippet);
      contextChars += snippet.length;
      addedAnyChunk = true;
    }

    if (relevantForFile.length > 0) {
      lines.push(`\n### Context retrieved for \`${ctx.filePath}\``);
      lines.push(...relevantForFile);
    }
  }

  if (!addedAnyChunk) {
    lines.push(
      "\nNo indexed codebase context chunks were available for these changes; base your analysis strictly on the diff above.",
    );
  }

  lines.push(
    "",
    "## Instructions",
    "Analyze the diff together with the retrieved repository context. Return a concise PR summary and only high-signal, actionable findings with accurate 1-based line numbers in the new file version.",
    "For each finding, include a `confidence` score (0.0 to 1.0) and set `isNitpick` to true for purely stylistic or minor naming/formatting suggestions.",
    "Do not invent issues that are not supported by the diff or context.",
  );

  return redactSecrets(lines.join("\n"), input.knownSecrets);
}
