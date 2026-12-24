// Everything the docs say. functions/docs.tsx draws the page from it and pages/docs.md.ts
// writes docs.md, so the two can't disagree. The home page takes the names of the checks
// and the rule sets from here too.
//
// Sentences may hold `code` and [links](/path), and nothing else.
//
// Rule names, points, counts, grades, presets and version numbers are read from the
// engine. Don't repeat one of those by hand.

import {
  AEO_CHECKS,
  COPY_PATTERNS,
  CRAFT_CHECKS,
  DEFINITIONS_VERSION,
  GRADE_BANDS,
  MCP_TOOLS,
  PATTERNS,
  PRESETS,
  SLOP_DETECT_VERSION,
  SYSTEM_CHECKS,
  applyPreset,
  discountText,
  heaviestFirst,
  plainFix,
  plainName,
  plainWhy,
} from '@slop-detect/core';
import specimen from '../specimen/specimen.json' with { type: 'json' };
import { slimResult } from './_data.js';
import type { Lang } from './_highlight.js';

export const GITHUB = 'https://github.com/ravidsrk/slop-detect';
export const CALIBRATION = `${GITHUB}/blob/main/CALIBRATION.md`;

export const sum = (list: { weight: number }[]) => list.reduce((n, x) => n + x.weight, 0);

// ── contents ─────────────────────────────────────────────────────────────────
export const CONTENTS: { group: string; items: [string, string][] }[] = [
  {
    group: 'How scoring works',
    items: [
      ['axes', 'The five checks'],
      ['tiers', 'Points and grades'],
      ['rules', 'Every rule'],
      ['presets', 'Rule sets'],
      ['system', 'Your own design rules'],
      ['aeo', 'AI readability'],
    ],
  },
  {
    group: 'Run it yourself',
    items: [
      ['cli', 'Terminal'],
      ['ci', 'Pull requests'],
      ['agents', 'Coding agents'],
      ['api', 'HTTP API'],
      ['continuity', 'Watch a domain'],
    ],
  },
];

export const VERSION_LINE =
  `Rules version ${DEFINITIONS_VERSION}: ${PATTERNS.length} design, ${COPY_PATTERNS.length} writing, ` +
  `${CRAFT_CHECKS.length} usability, ${SYSTEM_CHECKS.length} design system and ${AEO_CHECKS.length} AI readability rules.`;

// ── the five checks ──────────────────────────────────────────────────────────
export type Check = {
  name: string;
  /** What the command line and the API call it. */
  key: string;
  what: string;
  rules: number;
  better: 'lower' | 'higher';
  /** Widths of the bands on its 0 to 100 scale, from left to right. */
  bands: number[];
  /** The end of the scale to aim for. */
  goal: string;
  runs: string;
};

export const CHECKS: Check[] = [
  {
    name: 'Design',
    key: 'design',
    what: 'The fonts, colors, effects and layouts that page builders pick by default. This is the score on results, badges and the leaderboard.',
    rules: PATTERNS.length,
    better: 'lower',
    bands: [10, 18, 72],
    goal: 'Clean, 0 to 9',
    runs: 'In every scan',
  },
  {
    name: 'Writing',
    key: 'copy',
    what: 'Buzzwords, stock phrases, leftover placeholder text and anything pasted straight from a chatbot.',
    rules: COPY_PATTERNS.length,
    better: 'lower',
    bands: [8, 12, 80],
    goal: 'Clean, 0 to 7',
    runs: 'In every scan',
  },
  {
    name: 'Usability basics',
    key: 'craft',
    what: 'Text you can read, focus you can see, buttons that do something, a layout that fits a phone.',
    rules: CRAFT_CHECKS.length,
    better: 'higher',
    bands: [100],
    goal: '100, nothing wrong',
    runs: 'In every scan',
  },
  {
    name: 'Your own design rules',
    key: 'system',
    what: 'Publish a DESIGN.md and we compare the page with the fonts, colors, corners and spacing you declared.',
    rules: SYSTEM_CHECKS.length,
    better: 'higher',
    bands: [50, 30, 20],
    goal: 'Aligned, 80 to 100',
    runs: 'When you ask for it',
  },
  {
    name: 'AI readability',
    key: 'aeo',
    what: 'Whether ChatGPT, Claude, Perplexity and search engines can fetch and read the page without running its scripts.',
    rules: AEO_CHECKS.length,
    better: 'higher',
    bands: [50, 30, 20],
    goal: 'Eligible, 80 to 100',
    runs: 'When you ask for it',
  },
];

// ── tiers and grades ─────────────────────────────────────────────────────────
type Grade = { grade: string; min: number; max: number };
export type Tier = { tier: string; min: number; max: number; says: string; grades: Grade[] };

const GRADES: Grade[] = GRADE_BANDS.map((b, i) => ({
  grade: b.grade,
  min: i ? GRADE_BANDS[i - 1].max + 1 : 0,
  max: b.max,
}));
const tier = (name: string, says: string, min: number, max: number): Tier => ({
  tier: name,
  says,
  min,
  max,
  grades: GRADES.filter((g) => g.min >= min && g.max <= max),
});
export const TIERS: Tier[] = [
  tier('Clean', 'Few template habits, or none.', 0, 9),
  tier('Mild', 'A handful of them.', 10, 27),
  tier('Heavy', 'It looks like many other pages.', 28, 100),
];

// ── every rule ───────────────────────────────────────────────────────────────
export type Rule = {
  id: string;
  name: string;
  why: string;
  fix: string;
  points: number;
  retired: boolean;
};
const rule = (p: any): Rule => ({
  id: p.id,
  name: plainName(p),
  why: plainWhy(p.id),
  fix: plainFix(p.id),
  points: p.weight,
  retired: p.status === 'retired',
});
const group = (key: string, name: string, intro: string, list: any[]) => {
  const rules = list.map(rule);
  return {
    key,
    name,
    intro,
    scored: rules.filter((r) => r.points > 0).sort((a, b) => b.points - a.points),
    trial: rules.filter((r) => !r.points).sort((a, b) => Number(a.retired) - Number(b.retired)),
  };
};
export const RULE_GROUPS = [
  group(
    'design',
    'Design',
    'These make up the main score. A rule adds its points once, however often it finds the habit.',
    PATTERNS as any[]
  ),
  group(
    'writing',
    'Writing',
    'Rules about style need at least 150 words of English to go on, and count half below 300 words.',
    COPY_PATTERNS as any[]
  ),
  group(
    'usability',
    'Usability basics',
    'The result starts at 100 and drops by the share of each rule the page fails. Rules that have nothing to look at are left out.',
    CRAFT_CHECKS as any[]
  ),
];
export const RULE_COUNT = RULE_GROUPS.reduce((n, g) => n + g.scored.length + g.trial.length, 0);

// ── rule sets ────────────────────────────────────────────────────────────────
const SETS: Record<string, [string, string]> = {
  full: ['Every rule', 'The default, and the score on results, badges and the leaderboard.'],
  strict: [
    'Only the heaviest rules',
    `Rules worth ${(PRESETS as any).strict.minWeight} points or more. A good limit for a build.`,
  ],
  marketing: ['What a marketer can change', 'Fonts, colors, pictures and the top of the page.'],
  minimal: ['Only fonts, purple and gradient text', 'The three best-known habits.'],
  editorial: ['A magazine or publication', 'Allows a cream background.'],
  devtool: ['A developer tool or its docs', 'Allows dark pages and monospace headings.'],
};
export const RULE_SETS = Object.values(PRESETS as Record<string, any>).map((p) => ({
  id: p.id as string,
  name: SETS[p.id]?.[0] || p.label,
  what: SETS[p.id]?.[1] || p.description,
  rules: (applyPreset(PATTERNS, p.id) as any[]).filter((r) => r.weight > 0).length,
}));

// ── your own design rules ────────────────────────────────────────────────────
const SYSTEM_TEXT: Record<string, string> = {
  'fonts.declared': 'Every font on the page is one you declared',
  'colors.cta': 'Button colors come from your palette',
  'colors.surface': 'The page background comes from your palette',
  'colors.headings': 'Heading colors come from your palette',
  'radii.scale': 'Rounded corners use your sizes, give or take 2 pixels',
  'spacing.scale': 'Gaps and padding use your steps, give or take 1 pixel',
  'typography.scale': 'Text sizes come from your scale, give or take half a pixel',
  'typography.styles': 'Font, size, weight and line height together match one of your text styles',
  'contrast.componentPairs': 'Your declared text and background pairs reach a contrast of 4.5 to 1',
};
export const SYSTEM_RULES = (SYSTEM_CHECKS as any[]).map((c) => ({
  id: c.id as string,
  text: SYSTEM_TEXT[c.id] || c.label,
  weight: c.weight as number,
}));

// ── AI readability ───────────────────────────────────────────────────────────
const aeo = (severity: string) => (AEO_CHECKS as any[]).filter((c) => c.severity === severity);
export const AEO_GROUPS = [
  { severity: 'required', name: 'Required', checks: aeo('required') },
  { severity: 'recommended', name: 'Recommended', checks: aeo('recommended') },
  { severity: 'info', name: 'Reported only', checks: aeo('info') },
];

// ── the example ──────────────────────────────────────────────────────────────
// The made-up page from the home page, scanned by the real scanner (specimen/build.mjs).
// Its text has a sparkle in it, which is one of the habits we look for, so not here.
const plainText = (t: string) => t.replace(/\p{Extended_Pictographic}\uFE0F?\s*/gu, '');
const scan: any = slimResult(specimen.scan as any, 'example');
export const EXAMPLE = {
  score: scan.score as number,
  tier: scan.tier as string,
  grade: scan.grade as string,
  habits: heaviestFirst<any>(scan.triggered.filter((t: any) => t.weight > 0)).map((t) => ({
    id: t.id as string,
    name: plainName(t),
    points: t.points as number,
    found: t.points ? plainText(t.found) : discountText(t.discount) || '',
    where: t.where as { s: string; r: [number, number, number, number] }[],
  })),
};

// ── what each section says ───────────────────────────────────────────────────
const [required, recommended] = AEO_GROUPS.map((g) => sum(g.checks));

export const LEAD =
  'We open the page in a real browser and read the styles it computed. Every template habit we find costs a fixed number of points. No AI model takes part, so the same page always gets the same score.';

export const PROSE = {
  axes: {
    intro:
      'A scan can look at five things, and each gets its own result from 0 to 100. The command line and the API use the short names below, and call the first two design slop and copy slop.',
  },
  tiers: {
    intro: `Every rule that finds something adds its points once. The design score is their sum, and it stops at 100. This is how the example page from the [home page](/) gets to ${EXAMPLE.score}.`,
    pairs:
      'Some habits come as a pair, and we don’t charge for them twice. A default font or purple buttons cost nothing when they are all we find. When two rules point at mostly the same elements, only the heavier one counts.',
    limits: `The score can’t tell you who built a page, or whether it sells. How much each habit costs is our own judgment and still an [uncalibrated beta](${CALIBRATION}).`,
  },
  rules: {
    intro: `All ${RULE_COUNT} rules for design, writing and usability. The exact conditions are in the [specification](${GITHUB}/blob/main/spec/patterns.md), and the whole list is available as [JSON](/api/patterns).`,
    trial: 'These show up in a result but cost nothing until we have measured them.',
  },
  presets: {
    intro:
      'Not every page should be judged by every rule. A smaller set changes the design score only. Pick one under “Scan options” on the [home page](/), add `--preset strict` in the terminal, or send `"preset": "strict"` to the API.',
    waiver:
      'If a single rule doesn’t suit your site, tell the command line in a file called `.sloprc.json`, and say why. The rule stops costing points, and your reason is printed with every result.',
  },
  system: {
    what: 'A [DESIGN.md](https://github.com/google-labs-code/design.md) is a file that lists your fonts, colors, corners and spacing, in an open format from Google Labs. A `tokens.json` in the W3C format works too.',
    effect:
      'It changes two things. Whatever you declared stops costing points: fonts, purple, dark pages, cream backgrounds, monospace headings and corner sizes. And the page gets a second result, which shows where it strays from your own rules.',
    result:
      'The result is the share of points the page earns. 80 or more is Aligned, 50 to 79 is Drifting, and below 50 is Off-system. Anything your file doesn’t mention is left out.',
  },
  aeo: {
    intro:
      'Assistants such as ChatGPT, Claude and Perplexity can only quote a page they can fetch. This check, called AEO in the API, asks for your page the way they do, without running its scripts, and looks at what comes back.',
    points: `Required rules hold ${required} of the 100 points, recommended ones ${recommended}. A result of 80 or more is Eligible, 50 to 79 is Partially Eligible, and below 50 is Restricted.`,
    own: 'We are eating our own cooking here. This site has an [llms.txt](/llms.txt), lets AI crawlers in, and offers this page as [Markdown](/docs.md).',
  },
  cli: {
    intro:
      'The command opens the page in a browser on your own machine, so it works on localhost too. It downloads that browser the first time, about 150 MB.',
    scripts:
      'The exit code says how it went. With the writing check on, a limit looks at both scores together: the higher one, plus 6 points when neither is Clean.',
  },
  ci: {
    intro:
      'A GitHub Action scans the page, comments on the pull request and fails the check when the page is over your limit. Leave the limit out to get only the comment.',
    safety: `Take the address from your own hosting setup, never from the text of a pull request, and don’t use \`mode: local\` with \`pull_request_target\`: that would run someone else’s code with your token. [All inputs and outputs](${GITHUB}/blob/main/packages/action/README.md) are in the README of \`ravidsrk/slop-detect/packages/action\`.`,
  },
  agents: {
    intro:
      'Add this to Claude Code, Cursor or Windsurf, and your agent can check its own work before it tells you it is done. It runs on your machine and can open localhost.',
    hosted:
      'A tool that asks for a server address, such as claude.ai, ChatGPT, v0 or Lovable, can use `https://slop-detect.com/mcp`. It has the same tools but only sees public pages.',
  },
  api: {
    intro:
      'Send a URL and get the score, the grade and every finding. No key needed. With `"share": false` nothing is saved.',
    fields: 'Every field is described in the [OpenAPI file](/openapi.json).',
    key: `Send a key as \`X-API-Key\` or \`Authorization: Bearer\`. To get one, [open an issue on GitHub](${GITHUB}/issues).`,
    engine: '`slop-detect-core` holds the rules and the scoring. You bring the browser.',
  },
  continuity: {
    intro:
      'The next change can bring a habit back. [Leave a domain and an email address](/#monitor) and we keep its current score as the baseline. When monitoring launches, we scan the page every day and write to you when it gets worse. Nothing is sent until you confirm the address.',
    list: 'With `list: true` your site also appears in the public [directory](/directory), with a link to it.',
  },
};

// ── snippets ─────────────────────────────────────────────────────────────────
type Snippet = { lang: Lang; label: string; code: string };
export const MCP_CONFIG = `{
  "mcpServers": {
    "slop-detect": {
      "command": "npx",
      "args": ["-y", "-p", "slop-detect", "-p", "slop-detect-mcp", "slop-detect-mcp", "--local"]
    }
  }
}`;
export const SNIPPETS = {
  install: {
    lang: 'bash',
    label: 'First scan',
    code: `# Nothing to install
npx slop-detect https://your-site.com

# Or keep it around
npm install --global slop-detect`,
  },
  waiver: {
    lang: 'json',
    label: '.sloprc.json',
    code: `{
  "waivers": {
    "faq_accordion": "Our support team asked for it"
  }
}`,
  },
  designMd: {
    lang: 'bash',
    label: 'DESIGN.md commands',
    code: `# Draft one from a page you like, then edit it
npx slop-detect https://your-site.com --init-design-md > DESIGN.md

# Compare the page with it, and fail when they drift apart
npx slop-detect https://your-site.com --design-md ./DESIGN.md --fail-on drift`,
  },
  action: {
    lang: 'yaml',
    label: 'GitHub workflow',
    code: `# .github/workflows/slop.yml
name: Slop check
on: pull_request
permissions:
  pull-requests: write # to post the comment
jobs:
  slop:
    runs-on: ubuntu-latest
    steps:
      - uses: ravidsrk/slop-detect@v${SLOP_DETECT_VERSION}
        with:
          url: https://preview.your-site.com
          fail-on: heavy`,
  },
  mcp: { lang: 'json', label: 'MCP server config', code: MCP_CONFIG },
  scan: {
    lang: 'bash',
    label: 'Scan request',
    code: `curl -X POST https://slop-detect.com/api/scan \\
  -H 'content-type: application/json' \\
  -d '{"url": "https://your-site.com", "axes": ["design", "copy"]}'`,
  },
  response: {
    lang: 'json',
    label: 'Scan response, shortened',
    code: `{
  "score": 41,
  "tier": "Heavy",
  "grade": "F",
  "patterns": [
    {
      "id": "gradient_text",
      "name": "Gradient text",
      "found": "One piece of text is filled with a gradient.",
      "weight": 6,
      "triggered": true,
      "locations": [{ "selector": "span.grad" }]
    }
  ],
  "definitionsVersion": "${DEFINITIONS_VERSION}",
  "resultUrl": "https://slop-detect.com/r/ab12cd34"
}`,
  },
  engine: {
    lang: 'javascript',
    label: 'Engine example',
    code: `import { chromium } from 'playwright';
import { assembleScanResult, buildPageEvaluateScript } from 'slop-detect-core';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('https://your-site.com');

const raw = await page.evaluate(buildPageEvaluateScript());
const result = assembleScanResult(raw, { url: page.url() });
console.log(result.score, result.grade);
await browser.close();`,
  },
} satisfies Record<string, Snippet>;

// ── reference tables ─────────────────────────────────────────────────────────
// [what you type, what it does]. Code inside the sentences is in backticks.
type Rows = [string, string][];

export const COMMANDS: Rows = [
  ['slop-detect <url>', 'Scan one page, or several'],
  [
    'slop-detect verify <url or folder>',
    'Check the site you are working on, and compare it with `.slop/baseline.json` when there is one',
  ],
  ['slop-detect init', 'Set up the agent tools, hooks and CI in a project'],
  ['slop-detect doctor', 'Find out why a scan won’t start'],
  ['slop-detect rules', 'List every rule with its ID and points'],
  ['slop-detect diff <a> <b>', 'Compare two saved scans'],
];
export const OPTIONS: Rows = [
  ['--verbose', 'Show where each finding is and how to fix it'],
  ['--fix', 'Print a prompt for your coding tool'],
  ['--axes all', 'Check the writing and the usability basics too'],
  ['--aeo', 'Check AI readability too'],
  [
    '--design-md <file or url>',
    'Compare the page with a DESIGN.md. `auto` finds the one on the site',
  ],
  ['--preset <name>', 'Use a smaller set of rules'],
  ['--skip <ids>', 'Leave out rules by their id'],
  ['--format <name>', 'Write `json`, `agent`, `github`, `gitlab`, `junit` or `sarif`'],
  ['--fail-on <tier>', 'Fail at `mild`, `heavy` or `drift`'],
  ['--fail-under <grade or number>', 'Fail when the page does worse than this'],
  ['--save-baseline <file>', 'Keep this scan to compare the next one with'],
  [
    '--compare-to <file>',
    'Compare with a saved scan. Add `--fail-on-regression` to fail when it got worse',
  ],
  ['--remote', 'Scan from our server, without a browser on your machine'],
];
export const EXIT_CODES: Rows = [
  ['0', 'The scan ran, and the page is within the limits you set'],
  ['1', 'The page is over a limit'],
  ['2', 'The scan could not run. This is not a clean result'],
];
export const ACTION_INPUTS: Rows = [
  ['url', 'The page to scan, usually the preview of the pull request'],
  ['mode: local', 'Scan the files your build made, with `static-dir: ./dist` instead of `url`'],
  ['fail-on', 'Fail at `mild`, `heavy` or `drift`'],
  [
    'fail-under',
    'Fail when the page does worse than a grade such as `B`, or a number such as `15`',
  ],
  ['baseline-url', 'The live page. With `fail-on-regression: true`, only getting worse fails'],
  ['axes, aeo, design-md', 'Run the other checks too: set them to `all`, `true` and `auto`'],
  ['share, comment', 'Set to `false` for no public result page, or no comment'],
  ['upload-sarif', 'Show the findings under code scanning'],
];

const TOOL_TEXT: Record<string, string> = {
  scan_page: 'Scan a page: the score, what was found and where',
  check_aeo: 'Find out whether search engines and AI assistants can read a page',
  check_design_system: 'Compare a page with its DESIGN.md',
  fix_prompt: 'Get the fix for every finding, as one prompt',
  lint_design_md: 'Check a DESIGN.md for broken references and unreadable color pairs',
  diff_design_md: 'List what changed between two versions of a DESIGN.md',
  extract_design_system: 'Draft a DESIGN.md from a live page',
};
export const AGENT_TOOLS: Rows = MCP_TOOLS.map((t) => [
  t.name,
  TOOL_TEXT[t.name] || t.title || t.name,
]);

export const ENDPOINTS: Rows = [
  ['POST /api/scan', 'Scan a page. It also takes `axes`, `preset`, `designMd` and `share`'],
  ['POST /api/aeo', 'Check whether search engines and AI assistants can read a page'],
  ['POST /api/fix-prompt', 'Turn a result, or a URL, into a prompt for a coding tool'],
  ['GET /api/patterns', 'Every rule with its points and status'],
  ['GET /api/health', 'Whether the service is up'],
  ['GET /?mode=agent', 'What the service can do, for programs'],
];
export const LIMITS: Rows = [
  ['No key, on this site', '6/min'],
  ['No key, from a script', '3/min'],
  ['A free key', '10/min'],
  ['A pro key', '60/min'],
  ['An unlimited key', 'No limit'],
];
export const ERRORS: Rows = [
  ['400', 'The address is missing or not valid'],
  ['422', 'The page did not open, blocked us or was almost empty. `hint` says what to try'],
  ['429', 'Too many scans. Wait a minute, or use a key'],
  ['500', 'Something broke on our side. Try again in a minute'],
  ['503', 'Scanning is paused or at capacity. Try again later'],
];
export const WATCH_ENDPOINTS: Rows = [
  [
    'POST /api/watch',
    'Watch a domain. Send `domain` and `email`, and `system: true` to include its DESIGN.md',
  ],
  ['GET /api/watch?domain=', 'Its baseline, its latest score and its history'],
  ['GET /api/watch/confirm', 'The link in the confirmation email'],
  ['GET /api/watch/unsubscribe', 'The link that stops the emails'],
  ['POST /api/dashboard/link', 'Email a sign-in link for the dashboard'],
  ['GET /api/sites', 'The sites whose owners listed them in the directory'],
  ['GET /api/stats', 'Totals over all scans'],
  ['GET /api/me/export', 'Everything we keep about you, as JSON'],
  ['POST /api/me/erase', 'Delete it'],
];
