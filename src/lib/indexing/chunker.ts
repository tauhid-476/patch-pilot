import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Language, Parser, type Node } from "web-tree-sitter";
import {
  computeSha256,
  detectLanguage,
  isAstSupportedLanguage,
  normalizeRepoPath,
  type AstLanguage,
} from "./filter";

export const DEFAULT_WINDOW_LINES = 80;
export const DEFAULT_OVERLAP_LINES = 15;

export type CodeChunkDraft = {
  filePath: string;
  fileHash: string;
  symbolName: string | null;
  startLine: number;
  endLine: number;
  language: string;
  content: string;
};

export type ChunkFileInput = {
  filePath: string;
  content: string;
  fileHash?: string;
  windowLines?: number;
  overlapLines?: number;
};

const GRAMMAR_WASM_LOCATIONS: Record<
  AstLanguage,
  { pkgJson: string; wasmFile: string }
> = {
  typescript: {
    pkgJson: "tree-sitter-typescript/package.json",
    wasmFile: "tree-sitter-typescript.wasm",
  },
  tsx: {
    pkgJson: "tree-sitter-typescript/package.json",
    wasmFile: "tree-sitter-tsx.wasm",
  },
  javascript: {
    pkgJson: "tree-sitter-javascript/package.json",
    wasmFile: "tree-sitter-javascript.wasm",
  },
  python: {
    pkgJson: "tree-sitter-python/package.json",
    wasmFile: "tree-sitter-python.wasm",
  },
};

type TreeSitterRuntime = {
  languages: Record<AstLanguage, Language>;
};

let runtimePromise: Promise<TreeSitterRuntime> | null = null;

async function initTreeSitterRuntime(): Promise<TreeSitterRuntime> {
  const require = createRequire(import.meta.url);
  const coreEntryPath = require.resolve("web-tree-sitter");
  const coreWasmPath = path.join(
    path.dirname(coreEntryPath),
    "web-tree-sitter.wasm",
  );

  await Parser.init({
    locateFile: () => coreWasmPath,
  });

  const entries = await Promise.all(
    (Object.keys(GRAMMAR_WASM_LOCATIONS) as AstLanguage[]).map(
      async (language) => {
        const spec = GRAMMAR_WASM_LOCATIONS[language];
        const pkgDir = path.dirname(require.resolve(spec.pkgJson));
        const wasmPath = path.join(/*turbopackIgnore: true*/ pkgDir, spec.wasmFile);
        const wasmBytes = await readFile(/*turbopackIgnore: true*/ wasmPath);
        const loaded = await Language.load(wasmBytes);
        return [language, loaded] as const;
      },
    ),
  );

  return {
    languages: Object.fromEntries(entries) as Record<AstLanguage, Language>,
  };
}

function getTreeSitterRuntime(): Promise<TreeSitterRuntime> {
  if (!runtimePromise) {
    runtimePromise = initTreeSitterRuntime().catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

function normalizeNewlines(content: string): string {
  return content.replace(/\r\n?/g, "\n");
}

function sliceLines(lines: string[], startLine: number, endLine: number): string {
  return lines.slice(startLine - 1, endLine).join("\n");
}

/**
 * Splits a text file into overlapping line-window chunks (1-based inclusive lines).
 * Used for non-AST text files and as a fallback when AST extraction yields no symbols.
 */
export function chunkLineWindow(input: {
  filePath: string;
  fileHash: string;
  language: string;
  content: string;
  windowLines?: number;
  overlapLines?: number;
}): CodeChunkDraft[] {
  const normalized = normalizeNewlines(input.content);
  if (normalized.trim().length === 0) {
    return [];
  }

  const lines = normalized.split("\n");
  // Drop a single trailing empty line produced by a terminal newline.
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const windowSize = Math.max(1, input.windowLines ?? DEFAULT_WINDOW_LINES);
  const overlap = Math.min(
    Math.max(0, input.overlapLines ?? DEFAULT_OVERLAP_LINES),
    windowSize - 1,
  );
  const step = Math.max(1, windowSize - overlap);

  const chunks: CodeChunkDraft[] = [];
  for (let startIdx = 0; startIdx < lines.length; startIdx += step) {
    const endIdx = Math.min(lines.length, startIdx + windowSize);
    const startLine = startIdx + 1;
    const endLine = endIdx;
    const chunkContent = sliceLines(lines, startLine, endLine);

    if (chunkContent.trim().length > 0) {
      chunks.push({
        filePath: normalizeRepoPath(input.filePath),
        fileHash: input.fileHash,
        symbolName: null,
        startLine,
        endLine,
        language: input.language,
        content: chunkContent,
      });
    }

    if (endIdx >= lines.length) {
      break;
    }
  }

  return chunks;
}

type ChunkBuildContext = {
  filePath: string;
  fileHash: string;
  language: AstLanguage;
  lines: string[];
};

function makeNodeChunk(
  ctx: ChunkBuildContext,
  node: Node,
  symbolName: string | null,
): CodeChunkDraft | null {
  const startLine = node.startPosition.row + 1;
  const endLine = node.endPosition.row + 1;
  const content = sliceLines(ctx.lines, startLine, endLine);

  if (content.trim().length === 0) {
    return null;
  }

  return {
    filePath: ctx.filePath,
    fileHash: ctx.fileHash,
    symbolName,
    startLine,
    endLine,
    language: ctx.language,
    content,
  };
}

function pushClassMethodsJsTs(
  ctx: ChunkBuildContext,
  classNode: Node,
  className: string | null,
  chunks: CodeChunkDraft[],
) {
  const body = classNode.childForFieldName("body");
  if (!body) return;

  for (const member of body.namedChildren) {
    if (member.type === "method_definition") {
      const methodName = member.childForFieldName("name")?.text ?? null;
      const symbolName =
        className && methodName
          ? `${className}.${methodName}`
          : methodName ?? className;
      const chunk = makeNodeChunk(ctx, member, symbolName);
      if (chunk) chunks.push(chunk);
    }
  }
}

function isFunctionLikeValue(node: Node | null): boolean {
  if (!node) return false;
  return (
    node.type === "arrow_function" ||
    node.type === "function_expression" ||
    node.type === "generator_function" ||
    node.type === "class"
  );
}

function extractVariableSymbolName(declNode: Node): string | null {
  const names: string[] = [];
  for (const child of declNode.namedChildren) {
    if (child.type === "variable_declarator") {
      const name = child.childForFieldName("name")?.text;
      if (name) names.push(name);
    }
  }
  return names.length > 0 ? names.join(", ") : null;
}

function hasFunctionLikeDeclarator(declNode: Node): boolean {
  for (const child of declNode.namedChildren) {
    if (child.type === "variable_declarator") {
      if (isFunctionLikeValue(child.childForFieldName("value"))) {
        return true;
      }
    }
  }
  return false;
}

function extractCommonJsExportSymbol(exprStmt: Node): string | null {
  const expr = exprStmt.firstNamedChild;
  if (!expr || expr.type !== "assignment_expression") {
    return null;
  }
  const left = expr.childForFieldName("left");
  if (!left || left.type !== "member_expression") {
    return null;
  }
  const text = left.text.trim();
  if (text === "module.exports" || text.startsWith("module.exports.")) {
    return text;
  }
  if (text.startsWith("exports.")) {
    return text;
  }
  return null;
}

function extractJsTsChunks(rootNode: Node, ctx: ChunkBuildContext): CodeChunkDraft[] {
  const chunks: CodeChunkDraft[] = [];

  for (const node of rootNode.namedChildren) {
    if (node.type === "export_statement") {
      const decl =
        node.childForFieldName("declaration") ??
        node.namedChildren.find((child) => child.type !== "decorator") ??
        null;

      if (
        decl &&
        (decl.type === "class_declaration" ||
          decl.type === "abstract_class_declaration")
      ) {
        const className = decl.childForFieldName("name")?.text ?? "default";
        const classChunk = makeNodeChunk(ctx, node, className);
        if (classChunk) chunks.push(classChunk);
        pushClassMethodsJsTs(ctx, decl, className, chunks);
        continue;
      }

      if (
        decl &&
        (decl.type === "function_declaration" ||
          decl.type === "generator_function_declaration" ||
          decl.type === "interface_declaration" ||
          decl.type === "type_alias_declaration" ||
          decl.type === "enum_declaration")
      ) {
        const symbolName = decl.childForFieldName("name")?.text ?? "default";
        const chunk = makeNodeChunk(ctx, node, symbolName);
        if (chunk) chunks.push(chunk);
        continue;
      }

      if (
        decl &&
        (decl.type === "lexical_declaration" ||
          decl.type === "variable_declaration")
      ) {
        const symbolName = extractVariableSymbolName(decl) ?? "export";
        const chunk = makeNodeChunk(ctx, node, symbolName);
        if (chunk) chunks.push(chunk);
        continue;
      }

      const isDefault = node.children.some((child) => child.type === "default");
      const chunk = makeNodeChunk(ctx, node, isDefault ? "default" : "export");
      if (chunk) chunks.push(chunk);
      continue;
    }

    if (
      node.type === "class_declaration" ||
      node.type === "abstract_class_declaration"
    ) {
      const className = node.childForFieldName("name")?.text ?? null;
      const classChunk = makeNodeChunk(ctx, node, className);
      if (classChunk) chunks.push(classChunk);
      pushClassMethodsJsTs(ctx, node, className, chunks);
      continue;
    }

    if (
      node.type === "function_declaration" ||
      node.type === "generator_function_declaration" ||
      node.type === "interface_declaration" ||
      node.type === "type_alias_declaration" ||
      node.type === "enum_declaration"
    ) {
      const symbolName = node.childForFieldName("name")?.text ?? null;
      const chunk = makeNodeChunk(ctx, node, symbolName);
      if (chunk) chunks.push(chunk);
      continue;
    }

    if (
      (node.type === "lexical_declaration" ||
        node.type === "variable_declaration") &&
      hasFunctionLikeDeclarator(node)
    ) {
      const symbolName = extractVariableSymbolName(node);
      const chunk = makeNodeChunk(ctx, node, symbolName);
      if (chunk) chunks.push(chunk);
      continue;
    }

    if (node.type === "expression_statement") {
      const cjsSymbol = extractCommonJsExportSymbol(node);
      if (cjsSymbol) {
        const chunk = makeNodeChunk(ctx, node, cjsSymbol);
        if (chunk) chunks.push(chunk);
      }
    }
  }

  return chunks;
}

function pushPythonClassMethods(
  ctx: ChunkBuildContext,
  classNode: Node,
  className: string | null,
  chunks: CodeChunkDraft[],
) {
  const body = classNode.childForFieldName("body");
  if (!body) return;

  for (const member of body.namedChildren) {
    if (member.type === "function_definition") {
      const methodName = member.childForFieldName("name")?.text ?? null;
      const symbolName =
        className && methodName
          ? `${className}.${methodName}`
          : methodName ?? className;
      const chunk = makeNodeChunk(ctx, member, symbolName);
      if (chunk) chunks.push(chunk);
      continue;
    }

    if (member.type === "decorated_definition") {
      const inner =
        member.childForFieldName("definition") ??
        member.namedChildren.find((c) => c.type === "function_definition") ??
        null;
      if (inner?.type === "function_definition") {
        const methodName = inner.childForFieldName("name")?.text ?? null;
        const symbolName =
          className && methodName
            ? `${className}.${methodName}`
            : methodName ?? className;
        const chunk = makeNodeChunk(ctx, member, symbolName);
        if (chunk) chunks.push(chunk);
      }
    }
  }
}

function extractPythonChunks(rootNode: Node, ctx: ChunkBuildContext): CodeChunkDraft[] {
  const chunks: CodeChunkDraft[] = [];

  for (const node of rootNode.namedChildren) {
    if (node.type === "function_definition") {
      const symbolName = node.childForFieldName("name")?.text ?? null;
      const chunk = makeNodeChunk(ctx, node, symbolName);
      if (chunk) chunks.push(chunk);
      continue;
    }

    if (node.type === "class_definition") {
      const className = node.childForFieldName("name")?.text ?? null;
      const classChunk = makeNodeChunk(ctx, node, className);
      if (classChunk) chunks.push(classChunk);
      pushPythonClassMethods(ctx, node, className, chunks);
      continue;
    }

    if (node.type === "decorated_definition") {
      const inner =
        node.childForFieldName("definition") ??
        node.namedChildren.find(
          (c) =>
            c.type === "function_definition" || c.type === "class_definition",
        ) ??
        null;

      if (inner?.type === "function_definition") {
        const symbolName = inner.childForFieldName("name")?.text ?? null;
        const chunk = makeNodeChunk(ctx, node, symbolName);
        if (chunk) chunks.push(chunk);
      } else if (inner?.type === "class_definition") {
        const className = inner.childForFieldName("name")?.text ?? null;
        const classChunk = makeNodeChunk(ctx, node, className);
        if (classChunk) chunks.push(classChunk);
        pushPythonClassMethods(ctx, inner, className, chunks);
      }
    }
  }

  return chunks;
}

/**
 * Parses `.ts/.tsx/.js/.py` files with web-tree-sitter into symbol-level chunks
 * (functions, classes, methods, exports) and falls back to sliding-window line
 * chunks for unsupported text files or files without extractable symbols.
 */
export async function chunkFile(input: ChunkFileInput): Promise<CodeChunkDraft[]> {
  const filePath = normalizeRepoPath(input.filePath);
  const normalized = normalizeNewlines(input.content);
  if (normalized.trim().length === 0) {
    return [];
  }

  const fileHash = input.fileHash ?? computeSha256(input.content);
  const language = detectLanguage(filePath);

  if (!isAstSupportedLanguage(language)) {
    return chunkLineWindow({
      filePath,
      fileHash,
      language,
      content: normalized,
      windowLines: input.windowLines,
      overlapLines: input.overlapLines,
    });
  }

  const runtime = await getTreeSitterRuntime();
  const parser = new Parser();
  let tree: ReturnType<Parser["parse"]> = null;

  try {
    parser.setLanguage(runtime.languages[language]);
    tree = parser.parse(normalized);

    if (!tree) {
      return chunkLineWindow({
        filePath,
        fileHash,
        language,
        content: normalized,
        windowLines: input.windowLines,
        overlapLines: input.overlapLines,
      });
    }

    const lines = normalized.split("\n");
    const ctx: ChunkBuildContext = {
      filePath,
      fileHash,
      language,
      lines,
    };

    const astChunks =
      language === "python"
        ? extractPythonChunks(tree.rootNode, ctx)
        : extractJsTsChunks(tree.rootNode, ctx);

    if (astChunks.length > 0) {
      return astChunks;
    }
  } finally {
    tree?.delete();
    parser.delete();
  }

  return chunkLineWindow({
    filePath,
    fileHash,
    language,
    content: normalized,
    windowLines: input.windowLines,
    overlapLines: input.overlapLines,
  });
}
