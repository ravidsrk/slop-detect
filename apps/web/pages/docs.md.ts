// The Markdown version of /docs (public/docs.md), for coding agents and readers without a
// browser. Same sentences, tables and snippets as docs.tsx: both read functions/_docs.ts.

import { MCP_TOOL_NAMES } from '@slop-detect/core';
import {
  ACTION_INPUTS,
  AEO_GROUPS,
  AGENT_TOOLS,
  CHECKS,
  COMMANDS,
  ENDPOINTS,
  ERRORS,
  EXAMPLE,
  EXIT_CODES,
  LEAD,
  LIMITS,
  OPTIONS,
  PROSE,
  RULE_GROUPS,
  RULE_SETS,
  SNIPPETS,
  SYSTEM_RULES,
  TIERS,
  VERSION_LINE,
  WATCH_ENDPOINTS,
} from '../functions/_docs.js';
import { aeoName } from '../functions/_findings.js';

type Cell = string | number;
const cell = (v: Cell) => String(v).replace(/\|/g, '\\|');
const table = (head: string[], rows: Cell[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
const code = (s: string) => `\`${s}\``;
const terms = (head: [string, string], rows: [string, string][]) =>
  table(
    head,
    rows.map(([a, b]) => [code(a), b])
  );
const snippet = (k: keyof typeof SNIPPETS) =>
  `\`\`\`${SNIPPETS[k].lang}\n${SNIPPETS[k].code}\n\`\`\``;

export function docsMarkdown(site: string): string {
  const rules = RULE_GROUPS.map(
    (g) => `### ${g.name}

${g.intro}

${table(
  ['Rule', 'Id', 'Points', 'Why it counts', 'What to do instead'],
  g.scored.map((r) => [r.name, code(r.id), r.points, r.why, r.fix])
)}

On trial. ${PROSE.rules.trial}

${table(
  ['Rule', 'Id', 'Why it counts', 'What to do instead'],
  g.trial.map((r) => [r.name + (r.retired ? ' (retired)' : ''), code(r.id), r.why, r.fix])
)}`
  );
  const aeo = AEO_GROUPS.flatMap((g) =>
    g.checks.map((c) => [`${aeoName(c)}. ${c.label}`, code(c.id), g.name, c.weight])
  );
  const md = `# How the scan works

> ${LEAD}

This is the Markdown version of ${site}/docs. The rules are also available as JSON:
${site}/api/patterns

${VERSION_LINE}

## The five checks

${PROSE.axes.intro}

${table(
  ['Check', 'Short name', 'What it looks at', 'Better', 'Aim for', 'Runs'],
  CHECKS.map((c) => [c.name, code(c.key), c.what, `${c.better} is better`, c.goal, c.runs])
)}

## Points and grades

${PROSE.tiers.intro}

${table(
  ['Habit', 'What the scan measured', 'Points'],
  EXAMPLE.habits.map((h) => [h.name, h.found, h.points])
)}

That makes ${EXAMPLE.score}: ${EXAMPLE.tier}, grade ${EXAMPLE.grade}.

${PROSE.tiers.pairs}

${TIERS.map(
  (t) =>
    `- ${t.tier} (${t.min} to ${t.max}). ${t.says} ` +
    t.grades.map((g) => `\`${g.grade}\` (\`${g.min}–${g.max}\`)`).join(', ')
).join('\n')}

${PROSE.tiers.limits}

## Every rule

${PROSE.rules.intro}

${rules.join('\n\n')}

## Rule sets

${PROSE.presets.intro}

${table(
  ['Set', 'Id', 'What it does', 'Rules with points'],
  RULE_SETS.map((s) => [s.name, code(s.id), s.what, s.rules])
)}

${PROSE.presets.waiver}

${snippet('waiver')}

## Your own design rules

${PROSE.system.what}

${PROSE.system.effect}

${snippet('designMd')}

${table(
  ['What we compare', 'Id', 'Points'],
  SYSTEM_RULES.map((r) => [r.text, code(r.id), r.weight || 'Reported only'])
)}

${PROSE.system.result}

## AI readability

${PROSE.aeo.intro}

${PROSE.aeo.points}

${table(['What should be true', 'Id', 'Kind', 'Points'], aeo)}

${PROSE.aeo.own}

## Terminal

${PROSE.cli.intro}

${snippet('install')}

${terms(['Command', 'What it does'], COMMANDS)}

${terms(['Add', 'To'], OPTIONS)}

### When it runs in a script

${PROSE.cli.scripts}

${terms(['Exit code', 'Meaning'], EXIT_CODES)}

## Pull requests

${PROSE.ci.intro}

${snippet('action')}

${terms(['Input', 'What it does'], ACTION_INPUTS)}

${PROSE.ci.safety}

## Coding agents

${PROSE.agents.intro}

${snippet('mcp')}

It has ${MCP_TOOL_NAMES.length} tools:

${terms(['Tool', 'What your agent can do'], AGENT_TOOLS)}

${PROSE.agents.hosted}

## HTTP API

${PROSE.api.intro}

${snippet('scan')}

${snippet('response')}

${terms(['Address', 'What it does'], ENDPOINTS)}

${PROSE.api.fields}

${table(['Who is asking', 'Scans'], LIMITS)}

${terms(['Status', 'What went wrong'], ERRORS)}

${PROSE.api.key}

### The engine on its own

${PROSE.api.engine}

${snippet('engine')}

## Watch a domain

${PROSE.continuity.intro}

${PROSE.continuity.list}

${terms(['Address', 'What it does'], WATCH_ENDPOINTS)}
`;
  return md.replace(/\]\(\//g, `](${site}/`);
}
