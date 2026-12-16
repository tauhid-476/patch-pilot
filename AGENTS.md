<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## UI & Design System Rules

- **Use shadcn/ui components by default.** All primitives live in `src/components/ui/` (configured via `components.json` with `base-nova` / `@base-ui/react` and `lucide-react` icons). Always reach for an existing `@/components/ui/*` component before building custom UI controls, inputs, dialogs, cards, tables, tabs, sheets, tooltips, or alerts.
- **Tweak to match PatchPilot's theme.** When customizing or styling shadcn components, follow `DESIGN.md` and `src/app/globals.css` (`Verification Grid` tokens: Graphite `--ink-*` dark cockpit for app surfaces, `.theme-paper` `--paper-*` for editorial marketing sections, `--signal-400` Signal Lime reserved for primary actions and verified states, sharp `1px` borders, mono metadata labels, and hexagonal/chevron button variants in `src/components/ui/button.tsx`).
- **Adding components.** If any registry item is missing or needs updating, use `shadcn` (`./node_modules/.bin/shadcn add <component>`), taking care not to overwrite customized files like `src/components/ui/button.tsx`.

##
