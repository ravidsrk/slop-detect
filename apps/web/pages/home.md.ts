// The Markdown version of the home page (public/index.md), for readers without a browser:
// AI crawlers, agents and people in a terminal. Same facts, same sources as home.tsx.

import { MCP_TOOL_NAMES } from '@slop-detect/core';
import { CHECKS, ON_TRIAL, PRICES, TOOLS } from './home.js';

const table = (head: string[], rows: (string | number)[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

export function homeMarkdown(site: string): string {
  const prices = PRICES.flatMap((g) => g.habits.map((h) => [h.name, g.group, h.points]));
  const checks = CHECKS.map((c) => [c.name, c.what, c.rules, c.better, c.runs]);
  const tools = TOOLS.map((t) => {
    const code = `\`\`\`${t.lang}\n${t.code}\n\`\`\``;
    return `### ${t.tab}\n\n${t.text} [${t.more[1]}](${site}${t.more[0]}).\n\n${code}`;
  });
  return `# Slop Detector

> Does your landing page look like everyone else's? Paste a URL. Slop Detector opens
> the page in a real browser, marks the design habits that page builders repeat, and
> tells you how to fix each one.

Free, no sign-up, open source under the MIT license. A scan takes about 10 seconds.
Scan a page at ${site}, or from a terminal with \`npx slop-detect <url>\`.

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

${table(['Habit', 'Group', 'Points'], prices)}

${ON_TRIAL} more rules are on trial. They show up in a result but cost nothing until we have
measured them. Every rule, with its weight: ${site}/api/patterns

## Four more checks, kept apart from the score

${table(['Check', 'What it looks for', 'Rules', 'Result, 0 to 100', 'Runs'], checks)}

## Run it before you publish

${tools.join('\n\n')}

## Use it over HTTP

No key needed for a scan. \`"share": false\` keeps the result private.

\`\`\`bash
curl -X POST ${site}/api/scan \\
  -H 'content-type: application/json' -d '{"url":"https://example.com","share":false}'
\`\`\`

The hosted MCP server at ${site}/mcp has the same ${MCP_TOOL_NAMES.length} tools as the local one.

## Get an email when a page gets worse

Join the waitlist at ${site}/#monitor, or \`POST /api/watch\` with a domain and an
email address. When monitoring launches, a daily re-scan compares the page with its
baseline and emails you when the score gets worse or, with \`"system": true\`, when the page
drifts from its own DESIGN.md. Double opt-in: nothing is sent until you confirm.

## Links

- [Documentation](${site}/docs.md)
- [Leaderboard: how well-known sites are spread over the scale](${site}/leaderboard)
- [Compare two pages](${site}/compare)
- [Directory of sites whose owners opted in](${site}/directory)
- [OpenAPI description](${site}/openapi.json)
- [Source code](https://github.com/ravidsrk/slop-detect)
- [Pricing](${site}/pricing.md), [privacy](${site}/privacy.md), [terms](${site}/terms.md)
`;
}
