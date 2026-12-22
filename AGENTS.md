<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Data

`data/` is the single source of truth. `src/data/` and `public/explorer/` are
derived and must never be hand-edited.

After changing anything under `data/`, run `npm run data` and commit the
regenerated files alongside the source change. `npm run data:check` reports
staleness without writing.

Full architecture, and why the build can fail on a shallow clone, is in
`data/README.md`. Read it before adding a data source or touching
`scripts/build-dataset.mjs` - the per-country dates it derives from git history
become the sitemap's `lastModified`, and getting them wrong in bulk has already
cost this site 97.7% of its search impressions once.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
