# PatchPilot Design System — "Verification Grid"

PatchPilot is an engineering instrument, not a toy. The visual language borrows
the precision of a lab notebook and the density of a code review cockpit:

- **Editorial paper** for the public story (landing, marketing, docs).
- **Graphite cockpit** for the product (auth, dashboard, review detail, settings).
- One signal color, **Signal Lime**, reserved for action and verification.
- Mono type for metadata, labels, code and telemetry. Sans type for reading.
- Thin lines, blueprint grids, registration marks and bracket labels instead of
  heavy shadows and rounded bubbles.

The goal is a product that looks like it could *prove* what it claims.

---

## 1. Principles

1. **Evidence over decoration.** Every visual element should communicate state:
   a diff line, a test tick, a sandbox status, an indexed chunk. No generic
   abstract blobs.
2. **One signal, many neutrals.** Lime means "act" or "verified". Nothing else
   is lime. Color on the rest of the page is quiet.
3. **Blueprint over card soup.** Structure comes from rules, grids, frames and
   alignment — not from stacking rounded shadows.
4. **Dense where engineers work, generous where they decide.** Review, diff,
   table and settings surfaces are compact. Landing and auth surfaces breathe.
5. **Progressive disclosure.** Show the headline state first (VERIFIED_PASS,
   finding title, PR summary), details second (diffs, logs, metrics, raw JSON).
6. **Motion is telemetry.** Animation should suggest a live pipeline — scanning,
   pulsing, travelling signal — never bounce or spin for its own sake. All
   motion must respect `prefers-reduced-motion`.

---

## 2. Color

Canonical tokens live in [`src/app/globals.css`](./src/app/globals.css).

### Brand ramp

| Token           | Hex       | Use                                                        |
| --------------- | --------- | ---------------------------------------------------------- |
| `--signal-300`  | `#E8FA9A` | Large display headlines on dark, soft highlight             |
| `--signal-400`  | `#D4F24E` | **Primary accent** — CTAs, verified states, active markers  |
| `--signal-500`  | `#B9D92F` | Accent hover / pressed                                      |
| `--signal-600`  | `#8CA318` | Accent text that must pass contrast on paper                |

### Surfaces & ink

| Token           | Hex       | Use                                          |
| --------------- | --------- | -------------------------------------------- |
| `--ink-950`     | `#090B0D` | Product/page canvas (dark)                    |
| `--ink-900`     | `#0F1215` | Panels, cards, sidebars                       |
| `--ink-850`     | `#14181C` | Nested panels, hover fills                    |
| `--ink-800`     | `#1B2026` | Raised controls, active nav                   |
| `--ink-700`     | `#2A313A` | Strong rules on dark                          |
| `--ink-400`     | `#7E8895` | Muted text on dark                            |
| `--ink-300`     | `#A6B0BB` | Secondary text on dark                        |
| `--paper-50`    | `#F5F4EE` | Editorial canvas (light)                      |
| `--paper-100`   | `#ECEAE1` | Paper panels, inset zones                     |
| `--paper-200`   | `#DFDCD0` | Paper borders / rail                          |
| `--paper-500`   | `#6B675B` | Muted text on paper                           |
| `--paper-ink`   | `#1B1E21` | Primary text on paper                         |

### Semantic signal colors

| Token       | Hex       | Meaning                                         |
| ----------- | --------- | ----------------------------------------------- |
| `--signal-400` | `#D4F24E` | Verified pass, success, primary action          |
| `--agent`   | `#8FB8FF` | Retrieval / RAG context / information           |
| `--sandbox` | `#BFA7FF` | Sandbox execution / agent reasoning             |
| `--amber`   | `#F2BC57` | Warnings, medium severity, in-progress timing   |
| `--coral`   | `#FF7B6B` | Critical/high severity, destructive, diff `-`   |

**Rules**

- On paper, never use lime as text. Use `--ink-950` text with a lime block,
  underline or button fill.
- On dark, lime text is allowed for headlines, eyebrows and verified badges.
- Severity mapping: `critical`/`high` → coral, `medium` → amber, `low` → ink-300/paper-500,
  `verified_pass` → lime, `verification_failed` → coral, `pending/running` → agent/sandbox.
- Diff colors: additions use lime tint with lime line numbers; deletions use coral
  tint with coral line numbers. Do not rely on color alone — keep `+` / `-` markers.

### Themes

The app is **dark by default** (`<html class="dark">`). Marketing sections wrap
in `.theme-paper` to switch semantic tokens to paper. Both themes are available
to shadcn primitives through CSS variables, so any component placed inside a
`.theme-paper` section automatically adapts.

---

## 3. Typography

Fonts: **Geist** (sans) and **Geist Mono** (meta, labels, code, telemetry),
wired in [`src/app/layout.tsx`](./src/app/layout.tsx).

| Role            | Classes                                                      | Notes                                      |
| --------------- | ------------------------------------------------------------ | ------------------------------------------ |
| Display         | `.text-display`                                               | Landing H1 only, clamp `3rem → 7.25rem`, tracking `-0.055em` |
| Display small   | `.text-display-sm`                                            | Section headlines, clamp `2.5rem → 4.75rem` |
| Heading         | `text-2xl`–`text-4xl font-semibold tracking-[-0.03em]`        | Page and card titles                       |
| Body            | `text-base leading-relaxed text-muted-foreground`             | Max width ~65ch                            |
| Eyebrow / label | `font-mono text-[11px] uppercase tracking-[0.18em]`           | Bracket format `[ 01 — PIPELINE ]`         |
| Metadata        | `font-mono text-xs text-muted-foreground`                     | Paths, timestamps, line numbers, counts    |
| Code / diffs    | `font-mono text-[13px] leading-6`                             | Monospace everywhere                       |

Avoid weights below 400 for body and avoid pure black/white. Use `font-semibold`
(600) for headings; display weight is 620 via `.text-display`.

---

## 4. Layout, Space & Shape

- **Max width:** `1320px` page frame; content column `max-w-6xl`; prose `max-w-2xl`.
- **Gutters:** `16px` mobile, `24px` sm, `32px` lg.
- **Vertical rhythm:** landing sections `py-24` mobile → `py-32` desktop;
  app pages `p-6` / `p-8`; card padding `p-4`–`p-6`.
- **Radii:** `--radius: 0.375rem` (6px). Cards `rounded-lg`, controls `rounded-md`,
  badges `rounded-sm` or pill only for status dots. No `rounded-3xl` blobs.
- **Borders:** 1px everywhere. Dark: `rgb(245 244 238 / 10%)`; paper:
  `rgb(27 30 33 / 14%)`. Dashed rules separate editorial lists and FAQs.
- **Elevation:** mostly flat. One optional offset-paper shadow on hero artifacts:
  `shadow-[8px_8px_0_rgb(27_30_33_/_0.08)]`.
- **Frames / motifs:** blueprint grid (`bg-blueprint-paper`, `bg-blueprint-dark`),
  dotted paper (`bg-dot-paper`), hatch strips (`bg-hatch-paper`, `bg-hatch-dark`),
  corner registration marks (`CornerMarks`), and bracket labels (`SectionLabel`).

---

## 5. Components

### Buttons

- Shape: sharp hexagonal bevel (`btn-hex`) for standalone CTAs; interlocked
  chevron pair (`btn-hex` + `btn-chevron-right` with `-space-x-[5px]`) when two
  actions sit side by side.
- Primary: Signal Lime fill, ink text, height `40–44px` for page CTAs, arrow
  icon that nudges on hover. Use sparingly — one primary action per view.
- Secondary on paper: solid graphite (`bg-ink-850`, `text-paper-50`) when paired
  beside primary, or outlined in editorial lists. On dark: `bg-ink-800` with
  `text-paper-50`.
- Ghost: text-only, muted → foreground on hover.
- Focus state: 2px ring using `--ring` + 2px offset.
- Never use lime for destructive actions; use coral-tinted outline/ghost.

### Badges & status chips

- Uppercase mono `10–11px`, compact padding, square-ish corners, 1px border.
- Verified: lime text/border on dark or ink on lime fill; include a check icon.
- Severity: `CRITICAL` / `HIGH` coral, `MEDIUM` amber, `LOW` neutral.
- Category: `BUG`, `SECURITY`, `PERFORMANCE`, `ARCHITECTURE` neutral outline.

### Panels & cards

- Dark product card: `bg-ink-900 border border-paper/10 rounded-lg`, optional
  header with mono index and bottom dashed divider.
- Paper artifact/card: `bg-paper-50 border border-ink/15`, offset hard shadow
  only for hero/CTA moments.
- Avoid nested card borders more than two levels deep; use dividers instead.

### Inputs (for settings, search, credentials)

- Dark: `bg-ink-950 border border-paper/15 text-paper-50 rounded-md h-10 px-3`,
  mono for secrets, `focus-visible:ring-2 ring-signal-400/60`.
- Labels: mono uppercase `11px tracking-[0.14em] text-ink-400`, placed above.
- Error text: coral, 13px, with icon. Never rely on red border alone.
- Secret fields always show masked state (`••••••••••••`) and reveal/test buttons.

### App shell (Tickets 02, 04–15)

- Left sidebar `w-56`–`w-60`, `bg-ink-900`, 1px right border, logo top, mono
  section labels, icon + label nav, active item `bg-ink-800 text-paper-50` with
  a 2px lime left indicator. User block pinned to bottom.
- Top bar: breadcrumb `mono text-xs text-ink-400`, page title, right-aligned
  filters/actions. Height `56px`, 1px bottom border.
- Content area `bg-ink-950`, `px-6 py-6`, max width none for data views.
- Tables: 40–48px rows, dashed or 1px row rules, mono metadata columns,
  hover `bg-ink-850`, no zebra striping.

### Review surfaces (Ticket 13)

- Timeline: vertical rail with node dots; completed = lime, active = agent/sandbox
  with pulse, failed = coral, pending = ink-500. Each step shows mono duration.
- Diff viewer: two-column or unified; line-number gutter mono `text-ink-500`;
  add rows `bg-signal-400/10 text-paper-50`, del rows `bg-coral/12`; `+`/`-`
  markers always visible; file header sticky with path in mono.
- Sandbox logs: `bg-ink-950 border border-paper/10 font-mono text-xs leading-5`,
  header bar with status dot and "E2B SANDBOX" label; redaction markers.
- Metrics bar: 4 cells separated by 1px rules, values in `font-mono text-2xl`,
  labels in mono uppercase, no chart junk unless data supports it.

### GitHub PR comment (Ticket 12)

- Mirror the same status vocabulary: `VERIFIED_PASS`, `VERIFICATION_FAILED`,
  severity labels. Keep the "Verified in E2B Sandbox" badge compact and textual
  first, icon second. Use a table for checks with lime check icons.

---

## 6. Page Recipes

| Page | Theme | Key layout |
| --- | --- | --- |
| Landing `/` | Paper + dark sections | Detached non-sticky header, framed hero with artifact + marquee, dark 3-step pipeline, dark findings cards, paper FAQ, dark CTA, paper footer |
| Sign in `/login` | Dark | Split screen: left form panel (approx 44%), right animated verification lattice (approx 56%); mobile collapses to form with blueprint background |
| Dashboard shell | Dark | Sidebar + top bar + content; overview cards use metrics language |
| Repos list | Dark | Table/list rows with repo, status chip, chunk count, last indexed; empty state uses blueprint frame + CTA |
| Repo detail | Dark | Header with repo path + re-index action; split panes: chunk browser (file tree, mono metadata) and hybrid search results with rank/fusion scores |
| Reviews list | Dark | Dense table: PR number/title, repo, status chip, findings count, duration |
| Review detail | Dark | Metrics bar → timeline rail → finding cards + side-by-side diff → sandbox logs |
| Settings | Dark | Two-column: settings sub-nav rail + content forms; credential cards with masked key, status dot and Test connection |
| Demo mode | Dark | Single lime CTA on dashboard/landing empty state; running state uses pipeline timeline; result reuses review detail |

---

## 7. Motion

- Duration `150–250ms` for controls, `400–700ms` for content entrances,
  `1.2–6s` for ambient pipeline loops.
- Easing: `cubic-bezier(0.16, 1, 0.3, 1)` for entrances; `ease-in-out` for
  looping telemetry; linear for continuous travel.
- Keyframes are defined in `globals.css`: `pp-pulse`, `pp-scan`, `pp-float`,
  `pp-travel`, `pp-dash`, `pp-marquee`, `pp-rise`, `pp-lattice-step`.
- Hover: buttons nudge arrow `translate-x-0.5`; cards lift border contrast, not
  position.
- Never animate layout properties for large lists; prefer opacity/transform.
- `prefers-reduced-motion: reduce` disables all decorative motion.

---

## 8. Voice & Copy

- Short, declarative, evidence-led. "Catch the bug. Prove the fix."
- Use exact system vocabulary: *index, hybrid retrieval, finding, patch, sandbox,
  verified pass, self-correction*.
- Errors say what happened, what state is preserved, and the next action.
- Mono labels are terse; sentence case body copy; avoid exclamation marks.

---

## 9. Do / Don't

- **Do** use paper for narrative and dark for work.
- **Do** keep lime for the primary action and verified state.
- **Do** pair every color-coded status with text/icon.
- **Do** show monospace metadata (paths, line ranges, timings, tokens).
- **Don't** add gradients as decoration (only subtle vignettes/glows on dark).
- **Don't** introduce new accent colors outside the semantic set.
- **Don't** use rounded pills for everything; badges and buttons stay squared.
- **Don't** hide evidence behind animation; animation must pause or simplify
  under reduced motion.
