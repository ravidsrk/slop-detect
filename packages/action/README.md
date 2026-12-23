# Slop Detect Action

> Score a landing page against the versioned **AI-design-slop fingerprint** and gate your PRs.

A [composite GitHub Action](https://docs.github.com/actions/creating-actions/creating-a-composite-action)
that scans a URL (typically a **deploy-preview**), puts the result in **one comment on the
pull request**, writes a job summary, and can **fail the check** when a page is too sloppy.

The slop **score is 0–100 where _lower is better_** (Clean `0–9`, Mild `10–27`,
Heavy `28+`), surfaced as a letter grade (`A+ … F`).

<p align="center">
  <img src="https://raw.githubusercontent.com/ravidsrk/slop-detect/main/apps/web/public/media/docs-ci-mcp-loop.png" alt="Three places to catch it: in your coding assistant while you build, in a check on the pull request, and in an email after it ships" width="100%" />
</p>

---

## What reviewers see

The comment says whether the page passed, what adds points and where, and what the other
checks found. It is updated after each push, so there is only ever one. This is the comment
for a made-up page with a limit of 10:

> ### slop-detect failed: 41 of 100, Heavy
>
> Score 41 exceeds the limit of 10. Lower is better. Clean is 0 to 9, Mild is 10 to 27, Heavy is 28 and up.
>
> | Points | Found on the page | Where |
> | ---: | :--- | :--- |
> | 8 | **Default font**<br>The headline is set in Inter, and so is all of the text. | `h1`<br>`header` |
> | 6 | **Gradient text**<br>One piece of text is filled with a gradient. | `span.grad` |
> | 5 | **Pill above the headline**<br>It says "✨ Now in beta". | `span.pill` |
> | 4 | **Purple buttons**<br>1 button is purple. | `a.go` |
> | 4 | **Gradient backgrounds**<br>3 gradients across 2 sections. | `section.hero`<br>`section#features` |
> | 4 | **Colored glow**<br>1 element has a colored shadow. | `a.go` |
> | 4 | **Row of icon cards**<br>3 matching cards, each with an icon. | `article.card` |
> | 3 | **Row of big numbers**<br>3 oversized numbers side by side. | `b` |
> | 3 | **Sparkle icons**<br>1 sparkle on the page. | `span.pill` |
> | 0 | **Centered hero in a default font**<br>A centered 68px headline in Inter. Already counted with another finding. | `h1` |
>
> Seen, but worth no points yet: one styled word in the headline.
>
> | Other checks | Result | Goal | To fix |
> | :--- | :--- | ---: | :--- |
> | Writing | Too little text to judge |  |  |
> | Your own design rules | 47 of 100, Off-system | 100 | Fonts that DESIGN.md doesn’t list: inter<br>1 of 2 buttons use a color that isn’t in the palette |
> | Usability basics | 100 of 100 | 100 |  |
> | AI readability | 90 of 100, Eligible | 100 | No Markdown version<br>The page doesn’t link to a Markdown version |
>
> **See each finding marked on the page**, with a prompt your coding agent can use to fix them.
>
> <sub>[slop-detect](https://slop-detect.com), rules 2026.11. A match with common template habits, not a verdict on who made the page.</sub>

The names and the sentences come from the scan, so they are the same ones you see on
slop-detect.com and in the terminal. Each finding is also a warning on the check itself.

---

## Security (`pull_request_target`, `mode: local`, and `url`)

This action works on `pull_request` and `pull_request_target`.

- **Default `mode: api`:** Does **not** check out or run PR code — it forwards
  `url` to the slop-detect API via `fetch` and may post a sticky PR comment.
- **`mode: local`:** Launches local headless Chromium via the pinned
  `slop-detect` CLI and evaluates page scripts against `url` or `static-dir`.
  **NEVER use `mode: local` on `pull_request_target`** — run `mode: local` only
  on `pull_request` (unprivileged fork token) or trusted push workflows.

`pull_request_target` supplies a **write-scoped token even for fork PRs**. That
is safe with `mode: api` only when `url` is a **trusted, workflow-derived
deploy-preview URL** (resolved from your Vercel/Netlify/Cloudflare API or a
deployment status your workflow controls). **Never** pass a URL taken from PR
body, title, branch name, or other PR-controlled fields — especially on fork PRs.

Treat the `url` input and all step outputs (`verdict`, `result-url`, etc.) as
**untrusted** — pass outputs to shell steps via `env:`, never direct `${{ }}`
interpolation in `run:`.

Grant **least privilege** in your workflow:

```yaml
permissions:
  contents: read          # omit if you do not checkout
  pull-requests: write    # required for the sticky comment
```

Prefer `pull_request` when your preview URL does not require `pull_request_target`.

---

## Usage

```yaml
# .github/workflows/slop-check.yml
name: Slop check
on:
  pull_request:

permissions:
  pull-requests: write   # needed to post the sticky comment

jobs:
  slop:
    runs-on: ubuntu-latest
    steps:
      - name: Slop Detect
        uses: ravidsrk/slop-detect@v0.9.2
        with:
          # Replace with your deploy-preview URL (see note below).
          url: https://your-site.com
          fail-under: '10'   # fail if slop score > 10
```

### Wiring up a deploy-preview URL

You usually want to scan the **preview** for the current PR, not production.
Capture the preview URL from your host and pass it to `url`:

```yaml
jobs:
  slop:
    runs-on: ubuntu-latest
    steps:
      # --- Vercel: grab the latest preview for this commit ---
      - id: preview
        run: |
          URL=$(vercel inspect --token=$VERCEL_TOKEN ... )   # your lookup
          echo "url=$URL" >> "$GITHUB_OUTPUT"

      - uses: ravidsrk/slop-detect@v0.9.2
        with:
          url: ${{ steps.preview.outputs.url }}
          fail-under: 'B'   # fail if the page grades worse than B
```

> **Netlify / Vercel tip:** both expose the preview URL through their own
> actions (`nwtgck/actions-netlify` outputs `deploy-url`; the Vercel for GitHub
> app sets a deployment status). Feed whatever you get into `url`.

---

## Inputs

| Input                | Required | Default                   | Description                                                                                                                                      |
| -------------------- | :------: | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `url`                |  cond.   | `''`                      | The page URL to scan (required unless `mode: local` with `static-dir`).                                                                          |
| `mode`               |    no    | `'api'`                   | `'api'` (hosted scanner) or `'local'` (headless Chromium via pinned CLI; never use with `pull_request_target`).                                  |
| `static-dir`         |    no    | `''`                      | Local build directory (e.g. `./dist`) to serve and scan when `mode: local`.                                                                      |
| `baseline-url`       |    no    | `''`                      | Production/baseline URL for regression ratcheting with `fail-on-regression`.                                                                     |
| `fail-on-regression` |    no    | `'false'`                 | Fail if unified score increases or a new scored pattern appears vs `baseline-url`.                                                               |
| `fail-on`            |    no    | `''`                      | Fail on tier (`mild`, `heavy`) or `DESIGN.md` drift (`drift`).                                                                                   |
| `fail-under`         |    no    | `''`                      | Gate the check. Empty = report-only. A **number** fails when slop score exceeds it. A **letter grade** fails when the page grades worse than it. |
| `api-base`           |    no    | `https://slop-detect.com` | Base URL of the slop-detect API.                                                                                                                 |
| `axes`               |    no    | `'design'`                | Axes to score: `design`, `design,copy`, `design,craft`, or `all`.                                                                                |
| `preset`             |    no    | `'full'`                  | Scoring preset: `full`, `strict`, `marketing`, `minimal`, `editorial`, `devtool`.                                                                |
| `design-md`          |    no    | `''`                      | Check `DESIGN.md` compliance (`auto` for `<origin>/DESIGN.md` or an `http(s)` URL).                                                              |
| `aeo`                |    no    | `'false'`                 | Run AEO technical crawler eligibility checks (`'true'`/`'false'`).                                                                               |
| `api-key`            |    no    | `''`                      | Optional `SLOP_API_KEY` for higher API rate limits.                                                                                              |
| `share`              |    no    | `'true'`                  | Mint a public shareable permalink (`'false'` keeps results private).                                                                             |
| `comment`            |    no    | `'true'`                  | Post/update a sticky PR comment.                                                                                                                 |
| `github-token`       |    no    | `${{ github.token }}`     | Token used to post the comment.                                                                                                                  |
| `sarif`              |    no    | `''`                      | Write a SARIF 2.1.0 report to this file path.                                                                                                    |
| `upload-sarif`       |    no    | `'false'`                 | Upload SARIF to GitHub Code Scanning (requires `security-events: write`).                                                                        |

## Outputs

| Output          | Description                                                             |
| --------------- | ----------------------------------------------------------------------- |
| `score`         | Slop score `0–100` (lower is better).                                   |
| `grade`         | Letter grade `A+ … F`.                                                  |
| `tier`          | `Clean` / `Mild` / `Heavy`.                                             |
| `verdict`       | One-line human-readable verdict.                                        |
| `copy-score`    | Copy axis score `0–100` (lower is better), when copy axis is enabled.   |
| `unified-score` | Unified multi-axis score `0–100` (lower is better).                     |
| `system-score`  | `DESIGN.md` compliance score `0–100` (higher is better), when enabled.  |
| `aeo-score`     | AEO readiness score `0–100` (higher is better), when enabled.           |
| `result-url`    | Shareable result page URL.                                              |
| `sarif-file`    | Path of the generated SARIF file, when `sarif` or `upload-sarif` set.   |

Use them safely in later steps via `env:` (never interpolate untrusted outputs directly into `run:`):

```yaml
      - id: slop
        uses: ravidsrk/slop-detect@v0.9.2
        with:
          url: https://your-site.com
      - env:
          SLOP_GRADE: ${{ steps.slop.outputs.grade }}
          SLOP_SCORE: ${{ steps.slop.outputs.score }}
        run: printf 'Graded %s (%s/100)\n' "$SLOP_GRADE" "$SLOP_SCORE"
```

---

## Threshold (`fail-under`) examples

Remember: **lower score = less slop**. `fail-under` means _"fail if it's worse than this"_.

| `fail-under` | Behaviour                                                            |
| ------------ | ------------------------------------------------------------------- |
| `''` (empty) | **Report only.** Never fails the check — just comments + summary.   |
| `0`          | Fail on _any_ slop (score must be exactly `0`).                     |
| `9`          | Fail if the page leaves the **Clean** tier (score `> 9`).           |
| `27`         | Fail only on **Heavy** slop (score `> 27`).                         |
| `A-`         | Fail if the page grades **worse than `A-`** (i.e. `B+` or below).   |
| `B`          | Fail if the page grades **worse than `B`** (i.e. `B-` or below).    |

On failure the step emits a `::error::` annotation and exits non-zero, turning
the check red. On success it emits a `::notice::` and exits `0`.

---

## How it works

- It's a **composite** action: a single zero-dependency Node 20 script
  (`scan.mjs`) runs on the runner's built-in Node. Nothing to bundle, no
  `node_modules` committed.
- It `POST`s `{ url }` to `<api-base>/api/scan`, writes the step outputs and a
  job summary, then upserts a sticky PR comment (matched by a hidden
  `<!-- slop-detect-action -->` marker so re-runs update in place).
- Server-side callers skip the browser Turnstile check, so it works from CI.

## License

MIT — part of the [slop-detect](https://github.com/ravidsrk/slop-detect) monorepo.
