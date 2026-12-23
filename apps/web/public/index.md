# Slop Detector

> Does your landing page look like everyone else's? Paste a URL. Slop Detector opens
> the page in a real browser, marks the design habits that page builders repeat, and
> tells you how to fix each one.

Free, no sign-up, open source under the MIT license. A scan takes about 10 seconds.
Scan a page at https://slop-detect.com, or from a terminal with `npx slop-detect <url>`.

## What a result says

Every finding shows the place on the page, the reason it counts and the fix. The result
ends with one prompt that covers all of them, to paste into a coding tool.

## The score

Every habit costs a fixed number of points. The score is their sum, up to 100, so the
same page always gets the same number. Lower is better.

- Clean: 0 to 9
- Mild: 10 to 27
- Heavy: 28 or more

It can't tell you who built a page or whether it sells. The points are our own judgment
and still an [uncalibrated beta](https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md).

### What costs points

| Habit | Group | Points |
| --- | --- | --- |
| Default font | Type | 8 |
| Squeezed headline letters | Type | 5 |
| Oversized headline | Type | 4 |
| Text sizes too close together | Type | 3 |
| Blurred color blobs | Effects | 5 |
| Frosted glass panels | Effects | 4 |
| Colored glow | Effects | 4 |
| Cream background | Color | 7 |
| Text too pale to read | Color | 7 |
| Gradient text | Color | 6 |
| Purple buttons | Color | 4 |
| Gradient backgrounds | Color | 4 |
| Dark page with grey text | Color | 4 |
| Letter avatars | Imagery | 5 |
| Sparkle icons | Imagery | 3 |
| Colored stripe on cards | Layout | 6 |
| Pill above the headline | Layout | 5 |
| Centered hero in a default font | Layout | 4 |
| Row of icon cards | Layout | 4 |
| Bento grid | Layout | 4 |
| Cards inside cards | Layout | 4 |
| Numbered steps | Layout | 3 |
| Row of big numbers | Layout | 3 |
| FAQ accordion | Layout | 2 |

21 more rules are on trial. They show up in a result but cost nothing until we have
measured them. Every rule, with its weight: https://slop-detect.com/api/patterns

## Four more checks, kept apart from the score

| Check | What it looks for | Rules | Result, 0 to 100 | Runs |
| --- | --- | --- | --- | --- |
| Writing | Buzzwords, stock phrases, leftover placeholder text and anything pasted straight from a chatbot. | 26 | Lower is better | In every scan |
| Usability basics | Text you can read, focus you can see, buttons that do something, a layout that fits a phone. | 11 | Higher is better | In every scan |
| Your own design rules | Publish a DESIGN.md and we compare the page with the fonts, colors, corners and spacing you declared. | 9 | Higher is better | When you ask for it |
| AI readability | Whether ChatGPT, Claude, Perplexity and search engines can fetch and read the page without running its scripts. | 16 | Higher is better | When you ask for it |

## Run it before you publish

### Terminal

Scan a live page, or the one you are working on. It runs a browser on your own machine and downloads one (about 150 MB) the first time. [Terminal commands](https://slop-detect.com/docs#cli).

```bash
# A live page
npx slop-detect https://your-site.com

# Your local build: every check, and a comparison with last time
npx slop-detect verify http://localhost:3000
```

### Pull requests

A GitHub Action scans the preview, comments with the result and fails the check when the page is Heavy. [Setting up the Action](https://slop-detect.com/docs#ci).

```yaml
- uses: ravidsrk/slop-detect@v0.9.2
  with:
    url: ${{ steps.preview.outputs.url }}
    fail-on: heavy
```

### Coding agents

Add this to Claude Code, Cursor or Windsurf. Your agent can then scan its own work with 7 tools: scan_page, check_aeo, check_design_system, fix_prompt, lint_design_md, diff_design_md, extract_design_system. [What each tool does](https://slop-detect.com/docs#agents).

```json
{
  "mcpServers": {
    "slop-detect": {
      "command": "npx",
      "args": [
        "-y",
        "-p",
        "slop-detect",
        "-p",
        "slop-detect-mcp",
        "slop-detect-mcp",
        "--local"
      ]
    }
  }
}
```

### DESIGN.md

Write down the fonts, colors and corners you chose on purpose. They stop costing points, and the check fails when a page drifts from them. [How the comparison works](https://slop-detect.com/docs#system).

```bash
# Draft one from a page you like
npx slop-detect https://your-site.com --init-design-md > DESIGN.md

# Fail when the page no longer matches it
npx slop-detect https://your-site.com --design-md ./DESIGN.md --fail-on drift
```

## Use it over HTTP

No key needed for a scan. `"share": false` keeps the result private.

```bash
curl -X POST https://slop-detect.com/api/scan \
  -H 'content-type: application/json' -d '{"url":"https://example.com","share":false}'
```

The hosted MCP server at https://slop-detect.com/mcp has the same 7 tools as the local one.

## Get an email when a page gets worse

Join the waitlist at https://slop-detect.com/#monitor, or `POST /api/watch` with a domain and an
email address. When monitoring launches, a daily re-scan compares the page with its
baseline and emails you when the score gets worse or, with `"system": true`, when the page
drifts from its own DESIGN.md. Double opt-in: nothing is sent until you confirm.

## Links

- [Documentation](https://slop-detect.com/docs.md)
- [Leaderboard: how well-known sites are spread over the scale](https://slop-detect.com/leaderboard)
- [Compare two pages](https://slop-detect.com/compare)
- [Directory of sites whose owners opted in](https://slop-detect.com/directory)
- [OpenAPI description](https://slop-detect.com/openapi.json)
- [Source code](https://github.com/ravidsrk/slop-detect)
- [Pricing](https://slop-detect.com/pricing.md), [privacy](https://slop-detect.com/privacy.md), [terms](https://slop-detect.com/terms.md)
