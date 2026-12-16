import { createHash } from "node:crypto";
import path from "node:path";

export const MAX_INDEX_FILE_BYTES = 512 * 1024;
export const MAX_INDEX_FILES = 500;

export type AstLanguage = "typescript" | "tsx" | "javascript" | "python";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".output",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".svelte-kit",
  ".vercel",
  "coverage",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".venv",
  "venv",
  ".tox",
  ".eggs",
]);

const IGNORED_FILENAMES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "npm-shrinkwrap.json",
  "cargo.lock",
  "poetry.lock",
  "pipfile.lock",
  "uv.lock",
  "gemfile.lock",
  "composer.lock",
  "go.sum",
  "flake.lock",
  "pdm.lock",
  "mix.lock",
  "podfile.lock",
  "pubspec.lock",
  ".ds_store",
  "thumbs.db",
]);

const IGNORED_SUFFIXES = [
  ".min.js",
  ".min.mjs",
  ".min.cjs",
  ".min.css",
  ".d.ts.map",
  ".js.map",
  ".mjs.map",
  ".css.map",
];

const IGNORED_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".tiff",
  ".tif",
  ".avif",
  ".heic",
  ".psd",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".pdf",
  ".mp3",
  ".mp4",
  ".mov",
  ".avi",
  ".mkv",
  ".webm",
  ".wav",
  ".ogg",
  ".flac",
  ".aac",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
  ".7z",
  ".rar",
  ".zst",
  ".wasm",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".a",
  ".o",
  ".obj",
  ".bin",
  ".dat",
  ".class",
  ".jar",
  ".war",
  ".pyc",
  ".pyo",
  ".pyd",
  ".sqlite",
  ".sqlite3",
  ".db",
  ".parquet",
  ".arrow",
  ".feather",
  ".onnx",
  ".pt",
  ".pth",
  ".safetensors",
  ".h5",
  ".p12",
  ".pfx",
  ".der",
  ".map",
]);

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".py": "python",
  ".pyw": "python",
  ".md": "markdown",
  ".mdx": "markdown",
  ".json": "json",
  ".jsonc": "json",
  ".yml": "yaml",
  ".yaml": "yaml",
  ".toml": "toml",
  ".sql": "sql",
  ".css": "css",
  ".scss": "css",
  ".html": "html",
  ".htm": "html",
  ".xml": "xml",
  ".svg": "svg",
  ".sh": "shell",
  ".bash": "shell",
  ".zsh": "shell",
  ".rs": "rust",
  ".go": "go",
  ".java": "java",
  ".rb": "ruby",
  ".php": "php",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".hpp": "cpp",
};

/** Normalizes a repository-relative path to POSIX forward slashes. */
export function normalizeRepoPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.?\//, "");
}

/**
 * Returns true if a repository file path belongs to ignored directories
 * (node_modules, dist, .git, build caches), lockfiles, or binary/asset types.
 */
export function shouldIgnoreFilePath(filePath: string): boolean {
  const normalized = normalizeRepoPath(filePath);
  if (!normalized) {
    return true;
  }

  const segments = normalized.split("/");
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (IGNORED_DIRS.has(segments[i]!.toLowerCase())) {
      return true;
    }
  }

  const fileName = segments[segments.length - 1] ?? "";
  const lowerName = fileName.toLowerCase();
  if (!lowerName || IGNORED_DIRS.has(lowerName) || IGNORED_FILENAMES.has(lowerName)) {
    return true;
  }

  for (const suffix of IGNORED_SUFFIXES) {
    if (lowerName.endsWith(suffix)) {
      return true;
    }
  }

  const ext = path.posix.extname(lowerName);
  return ext ? IGNORED_EXTENSIONS.has(ext) : false;
}

/** Checks the leading 8 KB of a buffer for NUL bytes, matching git's binary heuristic. */
export function isBinaryBuffer(buffer: Uint8Array): boolean {
  const limit = Math.min(buffer.length, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (buffer[i] === 0) {
      return true;
    }
  }
  return false;
}

/** Computes a lowercase hex SHA-256 digest for incremental file hashing. */
export function computeSha256(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Maps a repository file path to a normalized language identifier. */
export function detectLanguage(filePath: string): string {
  const base = path.posix.basename(normalizeRepoPath(filePath)).toLowerCase();
  if (base === "dockerfile" || base.startsWith("dockerfile.")) {
    return "dockerfile";
  }
  if (base === "makefile") {
    return "makefile";
  }

  const ext = path.posix.extname(base);
  return EXTENSION_LANGUAGE_MAP[ext] ?? "text";
}

/** Narrows language names that are parsed via web-tree-sitter. */
export function isAstSupportedLanguage(language: string): language is AstLanguage {
  return (
    language === "typescript" ||
    language === "tsx" ||
    language === "javascript" ||
    language === "python"
  );
}
