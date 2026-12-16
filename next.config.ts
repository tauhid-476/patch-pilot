import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "web-tree-sitter",
    "tree-sitter-typescript",
    "tree-sitter-javascript",
    "tree-sitter-python",
  ],
  outputFileTracingIncludes: {
    "/api/repos/**": [
      "./node_modules/web-tree-sitter/web-tree-sitter.wasm",
      "./node_modules/tree-sitter-typescript/*.wasm",
      "./node_modules/tree-sitter-javascript/*.wasm",
      "./node_modules/tree-sitter-python/*.wasm",
    ],
    "/api/inngest/**": [
      "./node_modules/web-tree-sitter/web-tree-sitter.wasm",
      "./node_modules/tree-sitter-typescript/*.wasm",
      "./node_modules/tree-sitter-javascript/*.wasm",
      "./node_modules/tree-sitter-python/*.wasm",
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
