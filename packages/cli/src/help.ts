// The command's own words: a short usage note, the full option list, and the rules.

import {
  AEO_CHECKS,
  COPY_PATTERNS,
  CRAFT_CHECKS,
  DEFINITIONS_VERSION,
  PATTERNS,
  PRESETS,
  SLOP_DETECT_VERSION,
  aeoName,
  plainName,
} from '@slop-detect/core';

const TITLE = `slop-detect ${SLOP_DETECT_VERSION}: does your landing page look like everyone else's?`;

const EXAMPLES = `  slop-detect https://example.com                        score a page
  slop-detect https://example.com --fix-prompt           get a prompt for your coding agent
  slop-detect https://example.com --copy --craft --aeo   run the other checks too
  slop-detect ./dist                                     score a built site from disk
  slop-detect https://example.com --fail-under B         fail a build below grade B`;

// Shown when there is nothing to scan.
export function usageText(): string {
  return `
${TITLE}

Usage: slop-detect <url or folder> [options]

${EXAMPLES}

slop-detect --help lists every option.
`;
}

export function helpText(): string {
  return `
${TITLE}

Usage: slop-detect <url or folder> [more] [options]

Commands:
  verify [url or folder]  Pass or fail for a build: design, writing, usability, your
                          DESIGN.md and the saved baseline
  init                    Set up the agent skill, MCP, hooks and CI in this project
  doctor                  Check Node, Chromium, DESIGN.md, .sloprc.json, MCP and hooks
  rules                   List every rule with its ID and points
  diff <a> <b>            Compare two saved scans (the same as --diff-scan)
  bench <manifest>        Evaluate a benchmark manifest and print TSV, or JSON with --json

What to check (design is always scored):
  --copy                  The writing
  --craft                 Usability basics. Never changes the design score
  --aeo                   Whether AI crawlers can fetch and read the page. Network
                          requests only, no browser
  --design-md <source>    The page against your DESIGN.md: a file, a URL, or "auto" for
                          <origin>/DESIGN.md. Higher is better
  --tokens <source>       The same, from a DTCG tokens.json or a DESIGN.md
  --ref <source>          A reference DESIGN.md or tokens file to check against
  --axes <list>           design, copy and craft, separated by commas, or "all"
  --preset, -p <name>     ${Object.keys(PRESETS).slice(0, 4).join(', ')},
                          ${Object.keys(PRESETS).slice(4).join(', ')}. Filters the design rules only
  --only <ids>            Only these rules or checks, separated by commas
  --skip <ids>            Everything except these rules or checks
  --config <file>         A .sloprc.json with your own limits and exceptions
  --allow-inline-ignores  Respect data-slop-ignore marks on the page. Off by default, so a
                          page can't excuse itself. --no-inline-ignores keeps it off
  --experimental          Include rules that are still being tried out
  --a11y                  Add an axe-core report. Needs the axe-core package and a local
                          browser. Never changes a score

Output:
  --verbose, -v           Where each finding is, how to fix it, and its rule ID
  --fix-prompt, --fix     A prompt for your coding agent
  --brief [file]          A list of what to avoid, 120 words at most. With a saved scan
                          it needs no browser
  --json, -j              The full result as JSON
  --format <name>         agent, github, sarif, junit, gitlab or json
  --sarif                 SARIF 2.1.0, for GitHub Code Scanning
  --pretty                The readable output, also inside a coding agent
  --screenshot            Add a picture of the top of the page to the JSON
  --annotate-screenshot <png>
                          Save a picture with every finding marked on it

Fail a build:
  --fail-on <tier>        Exit 1 when a page is mild or worse, or heavy
  --fail-under <g|n>      Exit 1 when a page is worse than a grade (B) or a score (15)
  --budget <n>            The same as --fail-under with a score. So is --min-score
  --save-baseline <file>  Save this scan to compare with later. One URL
  --compare-to <baseline> [current]
                          Compare with a saved scan. With two files it needs no browser.
                          Scans from different rule versions can't be compared (exit 2)
  --fail-on-regression [n]
                          With --compare-to: exit 1 when the score rises by more than n
                          (default 0) or a new pattern appears
  --runs <n>              Scan 1 to 5 times. The page score is the last run, and the
                          median is printed beside it
  --aggregate <how>       median (default) or pessimistic, for --runs

Whole sites:
  --site <n>              Open up to n pages of the same site (1 to 15). Something in a
                          shared template counts once
  --sitemap, --crawl      The same as --site 5. --max-pages <n> changes the number
  --site-copy <n>         Score only the writing, on up to n pages, without a browser
  --copy-dir <folder>     Score only the writing in HTML files, without a browser

DESIGN.md and tokens:
  --init-design-md        Write a first DESIGN.md from what the page uses
  --init-tokens           The same as a DTCG tokens.json
  --extract-tokens [file] Print those tokens, or save them to a file
  --lint-design-md <file> Check a DESIGN.md for mistakes. Exits 1 when it has errors
  --diff-design-md <base> <head>
                          Compare two DESIGN.md files. Exits 1 when a token was removed
                          or changed
  --emit-aeo-fixes <dir>  Write a first robots.txt, llms.txt, ard.json and link headers.
                          --origin <url> and --site-name <name> fill in the blanks

Where it runs:
  --remote                Scan on slop-detect.com, without a local browser. The result
                          stays private. SLOP_API_KEY raises the limit
  --share                 With --remote: make a public link to the result
  --api <url>             Use another API address (or set SLOP_API). Implies --remote
  --timeout <ms>          How long to wait for a page to open (default 30000)

Options of init:
  --dir <folder>, --providers <list>, --scope=project, --no-hooks, --ci github,
  --local-url <url> (read from package.json when you leave it out)

Other:
  --version, -V           Print the version of the command and of the rules
  --help, -h              Show this help

Scores:
  Lower is better for design and writing. Design is Clean from 0 to 9, Mild from 10 to
  27 and Heavy from 28.

Exit codes:
  0  Every page got a score.
  1  A page is over a limit you set.
  2  A scan could not run, or the command was wrong. A scan that could not run exits 2
     even without a limit. It is not a Clean score.

Examples:
${EXAMPLES}
`;
}

// Every rule this version knows, from the engine, so the list can't fall behind.
export function rulesText(): string {
  const group = (
    title: string,
    list: any[],
    name: (r: any) => string,
    points: (r: any) => string
  ) => {
    const wide = Math.max(...list.map((r) => String(r.id).length));
    return [
      title,
      ...list.map((r) => `  ${points(r).padStart(3)}  ${String(r.id).padEnd(wide)}  ${name(r)}`),
    ].join('\n');
  };
  const weight = (r: any) => String(r.weight || 0);
  return `
slop-detect rules, version ${DEFINITIONS_VERSION}. The number is what a rule adds, or costs, in points.
Use the IDs with --only, --skip and .sloprc.json.

${group(`Design, ${PATTERNS.length} rules. 0 means it is shown but adds nothing yet.`, PATTERNS as any[], plainName, weight)}

${group(`Writing (--copy), ${COPY_PATTERNS.length} rules`, COPY_PATTERNS as any[], plainName, weight)}

${group(`Usability basics (--craft), ${CRAFT_CHECKS.length} checks`, CRAFT_CHECKS as any[], plainName, weight)}

${group(`AI readability (--aeo), ${AEO_CHECKS.length} checks`, AEO_CHECKS as any[], aeoName, weight)}
`;
}
