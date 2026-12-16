import { randomBytes } from "node:crypto";
import { computeSha256 } from "@/lib/indexing/filter";

export type DemoSeedFile = {
  path: string;
  content: string;
  sha256: string;
  size: number;
};

export type DemoRepoConfig = {
  owner: string;
  name: string;
  githubRepoId: number;
  defaultBranch: string;
  baseBranch: string;
  headBranch: string;
  baseCommitSha: string;
  prNumber: number;
  prTitle: string;
  prUrl: string | null;
  useRemoteGithubClone: boolean;
};

export const DEFAULT_DEMO_OWNER = "patchpilot-demo";
export const DEFAULT_DEMO_NAME = "checkout-guard";
export const DEFAULT_DEMO_GITHUB_REPO_ID = 990_000_001;
export const DEFAULT_DEMO_BASE_COMMIT_SHA =
  "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";

export function getDemoRepoConfig(
  env: Record<string, string | undefined> = process.env,
): DemoRepoConfig {
  const owner = env.DEMO_REPO_OWNER?.trim() || DEFAULT_DEMO_OWNER;
  const name = env.DEMO_REPO_NAME?.trim() || DEFAULT_DEMO_NAME;
  const parsedPr = Number.parseInt(env.DEMO_REPO_PR_NUMBER ?? "1", 10);
  const prNumber = Number.isSafeInteger(parsedPr) && parsedPr > 0 ? parsedPr : 1;

  return {
    owner,
    name,
    githubRepoId: DEFAULT_DEMO_GITHUB_REPO_ID,
    defaultBranch: env.DEMO_REPO_BASE_BRANCH?.trim() || "main",
    baseBranch: env.DEMO_REPO_BASE_BRANCH?.trim() || "main",
    headBranch: env.DEMO_REPO_HEAD_BRANCH?.trim() || "feat/promo-discount",
    baseCommitSha: DEFAULT_DEMO_BASE_COMMIT_SHA,
    prNumber,
    prTitle:
      env.DEMO_REPO_PR_TITLE?.trim() ||
      "feat(pricing): add promotional percentage discount calculator",
    prUrl: env.DEMO_REPO_PR_URL?.trim() || null,
    useRemoteGithubClone: env.DEMO_REPO_USE_GITHUB_CLONE === "true",
  };
}

const RAW_DEMO_FILES: ReadonlyArray<{ path: string; content: string }> = [
  {
    path: "package.json",
    content: [
      "{",
      '  "name": "checkout-guard-demo",',
      '  "version": "1.0.0",',
      '  "private": true,',
      '  "type": "module",',
      '  "scripts": {',
      '    "test": "vitest run"',
      "  },",
      '  "devDependencies": {',
      '    "vitest": "^2.1.8"',
      "  }",
      "}",
      "",
    ].join("\n"),
  },
  {
    path: "tsconfig.json",
    content: [
      "{",
      '  "compilerOptions": {',
      '    "target": "ES2022",',
      '    "module": "ESNext",',
      '    "moduleResolution": "Bundler",',
      '    "strict": true,',
      '    "skipLibCheck": true,',
      '    "noEmit": true',
      "  },",
      '  "include": ["src/**/*.ts"]',
      "}",
      "",
    ].join("\n"),
  },
  {
    path: "src/pricing.ts",
    content: [
      "export interface LineItem {",
      "  sku: string;",
      "  unitPriceCents: number;",
      "  quantity: number;",
      "}",
      "",
      "/**",
      " * Computes the integer subtotal in cents for a list of line items.",
      " */",
      "export function calculateSubtotal(items: readonly LineItem[]): number {",
      "  return items.reduce((sum, item) => {",
      "    if (!Number.isInteger(item.quantity) || item.quantity < 0) {",
      '      throw new RangeError("Item quantity must be a non-negative integer.");',
      "    }",
      "    if (!Number.isInteger(item.unitPriceCents) || item.unitPriceCents < 0) {",
      '      throw new RangeError("Item unitPriceCents must be a non-negative integer.");',
      "    }",
      "    return sum + item.unitPriceCents * item.quantity;",
      "  }, 0);",
      "}",
      "",
      "/**",
      " * Applies a percentage discount (0-100) to a subtotal in cents and returns",
      " * the discounted total rounded to the nearest integer cent.",
      " */",
      "export function applyDiscount(",
      "  subtotalCents: number,",
      "  discountPercent: number,",
      "): number {",
      "  if (!Number.isFinite(subtotalCents) || subtotalCents < 0) {",
      '    throw new RangeError("subtotalCents must be a non-negative number.");',
      "  }",
      "  if (",
      "    !Number.isFinite(discountPercent) ||",
      "    discountPercent < 0 ||",
      "    discountPercent > 100",
      "  ) {",
      '    throw new RangeError("discountPercent must be between 0 and 100.");',
      "  }",
      "",
      "  const discountCents = Math.round(subtotalCents * discountPercent);",
      "  return Math.max(0, subtotalCents - discountCents);",
      "}",
      "",
    ].join("\n"),
  },
  {
    path: "src/checkout.ts",
    content: [
      'import { applyDiscount, calculateSubtotal, type LineItem } from "./pricing";',
      "",
      "export interface CheckoutSummary {",
      "  subtotalCents: number;",
      "  totalCents: number;",
      "  savingsCents: number;",
      "}",
      "",
      "export function computeCheckoutTotal(",
      "  items: readonly LineItem[],",
      "  promoPercent = 0,",
      "): CheckoutSummary {",
      "  const subtotalCents = calculateSubtotal(items);",
      "  const totalCents = applyDiscount(subtotalCents, promoPercent);",
      "  return {",
      "    subtotalCents,",
      "    totalCents,",
      "    savingsCents: subtotalCents - totalCents,",
      "  };",
      "}",
      "",
    ].join("\n"),
  },
  {
    path: "src/pricing.test.ts",
    content: [
      'import { describe, expect, it } from "vitest";',
      'import { applyDiscount, calculateSubtotal } from "./pricing";',
      "",
      'describe("pricing", () => {',
      '  it("calculates subtotal in integer cents across line items", () => {',
      "    const subtotal = calculateSubtotal([",
      '      { sku: "keyboard", unitPriceCents: 12500, quantity: 1 },',
      '      { sku: "cable", unitPriceCents: 1500, quantity: 2 },',
      "    ]);",
      "",
      "    expect(subtotal).toBe(15500);",
      "  });",
      "",
      '  it("applies a percentage discount without wiping out the order total", () => {',
      "    const discounted = applyDiscount(10000, 20);",
      "",
      "    expect(discounted).toBe(8000);",
      "  });",
      "});",
      "",
    ].join("\n"),
  },
];

export const DEMO_SEED_FILES: readonly DemoSeedFile[] = RAW_DEMO_FILES.map(
  (file) => {
    const buf = Buffer.from(file.content, "utf8");
    return {
      path: file.path,
      content: file.content,
      sha256: computeSha256(buf),
      size: buf.byteLength,
    };
  },
);

export function getDemoSeedFiles(): readonly DemoSeedFile[] {
  return DEMO_SEED_FILES;
}

export const DEMO_PR_DIFF = [
  "diff --git a/src/pricing.ts b/src/pricing.ts",
  "index 1111111..2222222 100644",
  "--- a/src/pricing.ts",
  "+++ b/src/pricing.ts",
  "@@ -18,3 +18,26 @@ export function calculateSubtotal(items: readonly LineItem[]): number {",
  "     return sum + item.unitPriceCents * item.quantity;",
  "   }, 0);",
  " }",
  "+",
  "+/**",
  "+ * Applies a percentage discount (0-100) to a subtotal in cents and returns",
  "+ * the discounted total rounded to the nearest integer cent.",
  "+ */",
  "+export function applyDiscount(",
  "+  subtotalCents: number,",
  "+  discountPercent: number,",
  "+): number {",
  "+  if (!Number.isFinite(subtotalCents) || subtotalCents < 0) {",
  '+    throw new RangeError("subtotalCents must be a non-negative number.");',
  "+  }",
  "+  if (",
  "+    !Number.isFinite(discountPercent) ||",
  "+    discountPercent < 0 ||",
  "+    discountPercent > 100",
  "+  ) {",
  '+    throw new RangeError("discountPercent must be between 0 and 100.");',
  "+  }",
  "+",
  "+  const discountCents = Math.round(subtotalCents * discountPercent);",
  "+  return Math.max(0, subtotalCents - discountCents);",
  "+}",
  "diff --git a/src/checkout.ts b/src/checkout.ts",
  "index 3333333..4444444 100644",
  "--- a/src/checkout.ts",
  "+++ b/src/checkout.ts",
  "@@ -1,16 +1,20 @@",
  '-import { calculateSubtotal, type LineItem } from "./pricing";',
  '+import { applyDiscount, calculateSubtotal, type LineItem } from "./pricing";',
  " ",
  " export interface CheckoutSummary {",
  "   subtotalCents: number;",
  "   totalCents: number;",
  "   savingsCents: number;",
  " }",
  " ",
  "-export function computeCheckoutTotal(items: readonly LineItem[]): CheckoutSummary {",
  "+export function computeCheckoutTotal(",
  "+  items: readonly LineItem[],",
  "+  promoPercent = 0,",
  "+): CheckoutSummary {",
  "   const subtotalCents = calculateSubtotal(items);",
  "+  const totalCents = applyDiscount(subtotalCents, promoPercent);",
  "   return {",
  "     subtotalCents,",
  "-    totalCents: subtotalCents,",
  "-    savingsCents: 0,",
  "+    totalCents,",
  "+    savingsCents: subtotalCents - totalCents,",
  "   };",
  " }",
  "diff --git a/src/pricing.test.ts b/src/pricing.test.ts",
  "index 5555555..6666666 100644",
  "--- a/src/pricing.test.ts",
  "+++ b/src/pricing.test.ts",
  "@@ -1,13 +1,19 @@",
  ' import { describe, expect, it } from "vitest";',
  '-import { calculateSubtotal } from "./pricing";',
  '+import { applyDiscount, calculateSubtotal } from "./pricing";',
  " ",
  ' describe("pricing", () => {',
  '   it("calculates subtotal in integer cents across line items", () => {',
  "     const subtotal = calculateSubtotal([",
  '       { sku: "keyboard", unitPriceCents: 12500, quantity: 1 },',
  '       { sku: "cable", unitPriceCents: 1500, quantity: 2 },',
  "     ]);",
  " ",
  "     expect(subtotal).toBe(15500);",
  "   });",
  "+",
  '+  it("applies a percentage discount without wiping out the order total", () => {',
  "+    const discounted = applyDiscount(10000, 20);",
  "+",
  "+    expect(discounted).toBe(8000);",
  "+  });",
  " });",
  "",
].join("\n");

export function buildDemoCommitSha(nowMs = Date.now()): string {
  const timeHex = Math.floor(nowMs).toString(16).padStart(12, "0").slice(-12);
  const randHex = randomBytes(12).toString("hex");
  return `de00${timeHex}${randHex}`.slice(0, 40);
}
