# DECISIONS

Append-only engineering decisions log. Each release or review cycle records its
durable policy decisions without machine-local paths or unrelated workspace
metadata.

## 2026-06-19 — Adversarial fresh review-and-fix run

- **Product scope**: Slop Detector monorepo (`packages/{core,cli,mcp,action}`,
  `apps/web`, `crates/`). Deterministic, weighted 0–100 landing-page fingerprint
  with design, copy, craft, `DESIGN.md`, and AEO axes.
- **Maintainer authorship**: `Ravindra Kumar <ravidsrk@gmail.com>`, clean commit
  history with merge commits (`--no-ff`), never squash merges, no agent
  co-author trailers.
- **Release safety**: Production Cloudflare Pages deploys (`deploy.yml`) and
  npm publishes (`publish.yml`) are CI/tag-gated and never triggered from
  unreviewed PR branches.
- **Verification**: Acceptance demonstrated via unit/integration tests,
  real-Chromium golden fixtures, packed tarball `npx` smoke tests, and native
  Rust/WASM parity checks. Secrets never touch git.
