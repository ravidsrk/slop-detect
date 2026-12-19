# Production launch checklist

Tracks the deep-review findings and what's done vs. what needs a human (secrets,
data, decisions). Reviewed at code level on 2026-06-05; this file is the source
of truth for "are we launch-ready?".

Legend: ✅ done in-repo · 🔧 needs you (secret/decision/data) · ⏳ follow-up

## 🔴 Blockers

- ✅ **CI runs the unit tests.** Added a `test` job (`bun install && bun run test`);
  was lint + smoke only. Make it a required check in branch protection → 🔧.
- ✅ **CLI works without a browser.** Playwright is lazy-loaded; `--help`/flags/
  errors no longer crash. Added `--remote` (scan via API, zero install).
- ✅ **SSRF redirect bypass closed.** `scan` re-validates the final URL; `aeo`
  re-validates every redirect hop.
- ✅ **Email feature made honest + lawful.** Consent recorded; `/privacy.md`
  added; response no longer implies alerts it can't send.
- ✅ **Alert pipeline built** (was the open follow-up): double-opt-in
  verification (`/api/watch/confirm` + single-use tokens; no email to an
  unverified address), a provider-agnostic sender (`_email.js`, Resend),
  pure alert/verification copy builders, a tested monitoring sweep
  (`_sweep.js`), the `/api/cron/sweep` endpoint, and a daily `monitor-sweep`
  workflow. **Safe-off by default** — no keys ⇒ no-ops.
  - 🔧 **To turn alerts ON:** set Pages env `RESEND_API_KEY` + `ALERT_FROM`,
    `CRON_SECRET`, and `INTERNAL_API_KEY` (an `unlimited`-tier key for the
    internal re-scans); set the matching repo secret `CRON_SECRET`; verify a
    sending domain in Resend. The flow then runs itself.

## 🟠 High

- ✅ **Cost ceiling.** `SCAN_DAILY_CAP` (default 10000/day) + `SCAN_DISABLED`
  kill switch on the browser path.
  - 🔧 Set `SCAN_DAILY_CAP` in Pages env to match your billing comfort.
- ✅ **Observability shim.** Structured logs + optional `ERROR_WEBHOOK`.
  - 🔧 Set `ERROR_WEBHOOK` (Slack/Discord/Sentry ingest) and turn on **Logpush**.
  - 🔧 Add an external **uptime check** (e.g. on `/api/patterns`).
- ✅ **Deploy + publish workflows**, test-gated: `deploy.yml` (Cloudflare Pages)
  and `publish.yml` (npm), both triggered on a `v*` tag.
  - 🔧 Set `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` and `NPM_TOKEN` repo
    secrets.
  - 🔴 **npm release:** the core workspace is named `@slop-detect/core`, but
    core's `prepack` publishes it as the unscoped **`slop-detect-core`** (the
    scoped name does not exist on npm). Cut a `vX.Y.Z` tag to fire
    `publish.yml` — it publishes `slop-detect-core`, the CLI, and the MCP
    server. Consumers keep `npm install slop-detect-core`; no migration needed.
- ✅ **Engine + DOM golden tests** (scoring/grades/presets/combine + catalogue
  integrity + DOM-level golden fixtures in `packages/cli/test/golden.test.js` across the full design pattern catalogue).

## 🟡 Medium / follow-up

- ✅ Version alignment synced across core, CLI, MCP, and `definitions@2026.11`.
- ✅ Security headers + CSP (scoped to Google Fonts + Turnstile). ⏳ Graduate CSP
  from `'unsafe-inline'` to nonces once index.html inline scripts are audited.
- 🟡 **Calibrate detection — harness shipped, data pending.** Added deterministic
  golden fixtures (`packages/cli/test/golden.test.js`, run in CI with Chromium), a
  seed labeled corpus (`packages/cli/calibration/corpus.json`), and a runner
  (`bun run calibrate`) that reports accuracy + a confusion matrix. 🔧 Grow the
  corpus to 50–100 human-labeled URLs and tune the single-occurrence thresholds
  (glassmorphism/glows/gradient-text) before quoting an accuracy number. See
  `CALIBRATION.md`.
- ⏳ Dev-dep advisory: `ws`←`miniflare`←`wrangler` (build-time only). Refresh
  `bun.lock` (`bun install`) when convenient.
- ⏳ Directory `listAllSites` is unbounded — cap/paginate before the catalogue
  grows large.
- ⏳ "Definitions versioning" is a constant string; add a changelog + a
  comparability guarantee if you lean on it publicly.

## Required env / secrets summary

| Where | Name | Purpose |
| --- | --- | --- |
| Pages env | `SCAN_DAILY_CAP` | daily browser-scan budget (cost guard) |
| Pages env | `SCAN_DISABLED` | emergency kill switch (`1` to pause) |
| Pages env | `ERROR_WEBHOOK` | error alerts (optional) |
| Pages env | `TURNSTILE_SECRET` | captcha (already external) |
| Pages env | `RESEND_API_KEY` / `ALERT_FROM` / `MAIL_POSTAL_ADDRESS` | send monitoring emails + CAN-SPAM postal address (optional; alerts fail closed without `MAIL_POSTAL_ADDRESS`) |
| Pages env | `RESEND_WEBHOOK_SECRET` | Svix HMAC-SHA256 verification secret for `POST /api/email/webhook` bounce/complaint suppression |
| Pages env | `CRON_SECRET` | auth for `/api/cron/sweep` |
| Pages env | `INTERNAL_API_KEY` | unlimited-tier key for sweep re-scans |
| Pages env | `SWEEP_MAX` | domains re-scanned per sweep (default 10, capped 50) |
| Pages env | `SESSION_SECRET` | HMAC secret for `__Host-sd_session` dashboard sessions & unsubscribe tokens |
| Pages env | `BROWSER_WARM_REUSE` | optional (`1`) to keep Chromium warm on paid Browser Rendering plans; default `0` closes after each scan |
| Repo var | `MONITORING_ENABLED` | set to `true` to enable scheduled `monitor-sweep.yml` runs |
| Repo secret | `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` | production deploy (`deploy.yml`) |
| Repo secret | `CLOUDFLARE_PREVIEW_API_TOKEN` | preview-only token for `preview.yml` (optional; falls back to `CLOUDFLARE_API_TOKEN`) |
| Repo secret | `NPM_TOKEN` | publish core/cli/mcp to npm (`publish.yml`) |
| Repo secret | `CRON_SECRET` | the `monitor-sweep` workflow auth (matches Pages) |
| Repo setting | branch protection → require `test` + `lint` + `typecheck` | merge gate |
