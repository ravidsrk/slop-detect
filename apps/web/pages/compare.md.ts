// The Markdown version of /compare (public/compare/index.md), for readers without a
// browser. Same facts, same table as compare.tsx.

import { KREBS, MENG_TO, OTHERS, ROWS } from './compare.js';

const row = (cells: string[]) => `| ${cells.join(' | ')} |`;

export function compareMarkdown(site: string): string {
  const head = ['', 'Slop Detector', ...OTHERS];
  return `# Compare two pages

> Give Slop Detector two addresses. It opens both pages in a real browser, marks the
> template habits each one repeats, and puts them on one scale from 0 to 100. Lower is
> better. The form is at ${site}/compare

A finished comparison has its own link, ${site}/compare/<scan>/<scan>, made from the ids of
two scan results (the last part of ${site}/r/<scan>). Like those results it is kept for 90
days. Two scans of the same page show what changed between them.

From a terminal, scan each page and read the two scores:

\`\`\`bash
npx slop-detect https://your-site.com
npx slop-detect https://competitor.com
\`\`\`

## How it differs from other tools

People often take Slop Detector for an AI detector. It answers a different question.

${[row(head), row(head.map(() => '---')), ...ROWS.map(row)].join('\n')}

### What fixed rules are good for

You can fail a build on the score (\`--fail-on heavy\`) and know the bar stays where it is.
You can compare this year's page with last year's. And you can argue with any point,
because it names the rule that put it there.

A high score says that a page repeats many habits of ready-made templates. Who or what made
it stays an open question.

### Where the rules come from

The first ones come from [Adrian Krebs](${KREBS}), who checked
1,590 Show HN pages for 16 such patterns in April 2026, and from
[Meng To's notes](${MENG_TO}) on template
design. We have added to them since. The points are our own judgment and still an
[uncalibrated beta](https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md).
Every rule, with its weight: ${site}/api/patterns

## Try it

- Web: ${site}/compare
- Terminal: \`npx slop-detect <url>\`
- Coding agents: \`slop-detect-mcp\`
- API: ${site}/openapi.json
- Source: https://github.com/ravidsrk/slop-detect
`;
}
