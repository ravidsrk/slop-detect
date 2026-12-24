# slop-detect-web (`apps/web`)

> Cloudflare Pages application, Hono/JSX routes, REST API (`/api/*`), and stateless Streamable HTTP MCP server (`/mcp`) powering [**slop-detect.com**](https://slop-detect.com).

---

## Surface Overview

### Web Pages & Interactive Routes
- `GET /` (`pages/home.tsx` + `functions/index.ts`): scan a page, with a marked-up example of the result. `?mode=agent` answers with a machine-readable summary.
- `GET /docs` (`functions/docs.tsx`, alias `/methodology`) — How a scan works, every rule with its reason and fix (`/docs#rule-<id>`), and how to run it yourself. The text lives in `functions/_docs.ts`, which also writes `/docs.md`: run `bun run pages:build` after changing it.
- `GET /compare` (`pages/compare.tsx`, markdown twin `/compare/index.md`): scan two pages at once, and how the tool differs from AI detectors and Lighthouse.
- `GET /compare/:a/:b` (`functions/compare/[a]/[b].tsx`): two saved scans side by side. Two scans of one page show what changed.
- `GET /leaderboard` (`functions/leaderboard.tsx`): how well-known sites are spread over the scale, and the habits they share.
- `GET /directory` (`functions/directory.tsx`) — Opt-in owner-verified directory of scored domains.
- `GET /r/:id` (`functions/r/[id].tsx`): the result of one scan (marked-up page, findings, fix prompt) with a `GET /og/:id.png` social card. Kept for 90 days.
- `GET /score/:domain` (`functions/score/[domain].tsx`) — The score page of a domain. Shows the score only when its owner opted in.
- `GET /report/:domain` (`functions/report/[domain].tsx`) — Print-friendly (`@media print`) agency audit report.
- `GET /badge/:domain.svg` (`functions/badge/[domain].ts`) — Live tier-colored shields-style SVG badge.
- `GET /dashboard` (`functions/dashboard.tsx`) — Passwordless magic-link dashboard for monitored domains, with GDPR/DPDP self-serve export (`/api/me/export`) and erasure (`/api/me/erase`).

`pages/` holds the sources of the pages that are plain files in production. After changing one of them, a shared component in `functions/` or a rule in the engine, run `bun run pages:build` from the repo root and commit what it writes to `public/`. The example on the home page comes from `specimen/`; `bun run specimen:build` scans and photographs it again.

### Public API & Agent Protocol Endpoints
- `POST /api/scan` — Headless Chromium scan across Design, Copy, Craft Floor, and `DESIGN.md` System compliance.
- `POST /api/aeo` — 16-check Answer Engine Optimization (AEO) audit.
- `POST /api/fix-prompt` — Paste-ready remediation prompt generator.
- `GET /api/patterns` — Live rule catalogue (`PATTERNS`, `COPY_PATTERNS`, `AEO_CHECKS`, `SYSTEM_CHECKS`, `CRAFT_CHECKS`, `DEFINITIONS_VERSION`).
- `POST /mcp` & `GET /mcp/server-card` — Stateless Streamable HTTP MCP server (`2025-11-25` / `2026-07-28`) and MCP App scorecard resource (`ui://slop-detect/scorecard.html`).
- `GET /api/health` — Live readiness probe.

See [**`API.md`**](./API.md) for full request/response schemas, authentication headers, and rate-limit tiers.

---

## Local Development

```bash
# From the repository root:
bun install
bun run build              # Builds @slop-detect/core
bun run web:dev            # Starts wrangler pages dev at http://localhost:8788
```

Local `wrangler pages dev` executes real scans: Wrangler provisions a local Chromium instance for the `BROWSER` binding (downloaded on first scan) and local simulator KV namespaces (`RESULTS`, `RATE_LIMIT`).

Copy `.env.example` from the repo root to `apps/web/.dev.vars` (gitignored) for local secrets. For end-to-end verification and production operations, see [**`../../docs/operations/ README.md`**](../../docs/operations/README.md) and [**`../../docs/operations/REHEARSAL.md`**](../../docs/operations/REHEARSAL.md).

## License

MIT
