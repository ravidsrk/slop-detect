// What a person sees in the terminal after a scan. It has the same order and the same
// words as a result page on the site: the score on its scale, what adds points (heaviest
// first, with one measured fact each), the other checks, and what to do next.
//
// Titles, selectors and measured facts come from the scanned page, so they are sanitized
// before they reach the terminal.

import {
  aeoProblem,
  allowedBy,
  discountText,
  heaviestFirst,
  nameInSentence,
  plainFix,
  plainName,
  sanitizeUntrustedScalar,
  shellQuoteArg,
  slimFindings,
  type SlimFinding,
} from '@slop-detect/core';
import { failedGates, gatedScore, gatedTier, type ScanExitFlags } from './exit-code.js';

export type Look = {
  color: boolean;
  width: number;
  verbose?: boolean;
  // What the person typed, when it isn't the address that was opened (a folder on disk).
  typed?: string;
  // Suggest the next command. Off after a scan of several pages.
  next?: boolean;
};

const CODES = { bold: 1, dim: 2, red: 31, green: 32, yellow: 33 } as const;
type Style = keyof typeof CODES;

export const paint = (look: Look, style: Style | null, text: string): string =>
  look.color && style ? `\x1b[${CODES[style]}m${text}\x1b[0m` : text;

const TIERS: Record<string, Style> = {
  Clean: 'green',
  Mild: 'yellow',
  Heavy: 'red',
  Aligned: 'green',
  Drifting: 'yellow',
  'Off-system': 'red',
  Eligible: 'green',
  'Partially Eligible': 'yellow',
  Restricted: 'red',
};
const tierText = (look: Look, tier: unknown): string =>
  paint(look, TIERS[String(tier)] || null, String(tier));

const safe = (v: unknown, max = 300): string => sanitizeUntrustedScalar(v, max);

function wrapWords(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// The scale from the site. One character is two points; the marker stands on the score.
function scale(look: Look, score: number, tier: string): string[] {
  const zones: [string, number][] = [
    ['Clean', 5],
    ['Mild', 9],
    ['Heavy', 36],
  ];
  const at = Math.max(0, Math.min(49, Math.floor(score / 2)));
  const gaps = at >= 14 ? 2 : at >= 5 ? 1 : 0;
  const here = (name: string): Style => (name === tier ? TIERS[name] : 'dim');
  return [
    `  ${' '.repeat(at + gaps)}▼`,
    `  ${zones.map(([name, n]) => paint(look, here(name), '━'.repeat(n))).join(' ')}`,
    `  ${zones.map(([name, n]) => paint(look, here(name), name.padEnd(name === 'Heavy' ? 0 : n))).join(' ')}`,
  ];
}

// One row per finding: points, name, and the measured fact beside it. In a narrow terminal
// the fact goes under the name.
function findingRows(look: Look, list: SlimFinding[]): string[] {
  const named = Math.max(...list.map((f) => plainName(f).length));
  const beside = look.width - (7 + named + 2) >= 32;
  const indent = beside ? 7 + named + 2 : 7;
  const room = look.width - indent;
  const rows: string[] = [];
  for (const f of list) {
    const says = [f.found, discountText(f.discount)].filter(Boolean).join(' ');
    const facts = wrapWords(says, room);
    const points = paint(look, 'bold', String(f.points ?? f.weight).padStart(3));
    const under = (text: string) => rows.push(' '.repeat(indent) + paint(look, 'dim', text));
    if (beside && facts.length) {
      const name = plainName(f).padEnd(named);
      rows.push(`  ${points}  ${name}  ${paint(look, 'dim', String(facts.shift()))}`);
    } else {
      rows.push(`  ${points}  ${plainName(f)}`);
    }
    facts.forEach(under);
    if (look.verbose) {
      wrapWords(`Fix: ${plainFix(f.id)}`, room).forEach(under);
      const places = new Set((f.where || []).map((spot) => safe(spot.s, 120)));
      for (const place of [...places].slice(0, 3)) under(`At ${place}`);
      under(`Rule ${f.id}`);
      rows.push('');
    }
  }
  if (rows[rows.length - 1] === '') rows.pop();
  return rows;
}

const nameList = (list: SlimFinding[]): string => list.map((f) => nameInSentence(f)).join(', ');

const para = (look: Look, text: string, style: Style | null = null): string[] =>
  wrapWords(text, look.width - 4).map((line) => `  ${paint(look, style, line)}`);

// "Writing                  12 of 100, Mild    0 is best"
function checkHead(look: Look, name: string, result: string, tier: unknown, best: 0 | 100): string {
  const plain = tier ? `${result}, ${tier}` : result;
  const shown = tier ? `${result}, ${tierText(look, tier)}` : result;
  const pad = ' '.repeat(Math.max(2, Math.min(32, look.width - 38) - plain.length));
  return `  ${paint(look, 'bold', name.padEnd(24))}${shown}${pad}${paint(look, 'dim', `${best} is best`)}`;
}

function otherChecks(look: Look, result: any): string[] {
  const out: string[] = [];
  const points = (list: string[]) =>
    list.forEach((text) =>
      wrapWords(text, look.width - 28).forEach((line, i) =>
        out.push(`${' '.repeat(i ? 28 : 26)}${line}`)
      )
    );
  const copy = result.axes?.copy;
  if (copy?.thin) {
    out.push(
      `  ${paint(look, 'bold', 'Writing'.padEnd(24))}${
        copy.isEnglish === false ? 'only judged in English' : 'too little text to judge'
      }`
    );
  } else if (copy) {
    out.push(checkHead(look, 'Writing', `${copy.score} of 100`, copy.tier, 0));
    const found = heaviestFirst(slimFindings(copy));
    points(found.map((f) => [`${plainName(f)}.`, f.found].filter(Boolean).join(' ')));
  }
  const craft = result.craft;
  if (craft && typeof craft.score === 'number') {
    out.push(checkHead(look, 'Usability basics', `${craft.score} of 100`, null, 100));
    points((craft.failed || []).map((c: any) => plainName(c)));
  }
  const system = result.system;
  if (system && !system.declared) {
    out.push(
      `  ${paint(look, 'bold', 'Your own design rules'.padEnd(24))}${system.unreachable ? "the site's DESIGN.md didn't load" : 'no DESIGN.md with rules to check'}`
    );
  } else if (system) {
    out.push(checkHead(look, 'Your own design rules', `${system.score} of 100`, system.tier, 100));
    points((system.drift || []).map((d: any) => safe(d.message)));
  }
  const aeo = result.aeo;
  if (aeo?.error) {
    out.push(
      `  ${paint(look, 'bold', 'AI readability'.padEnd(24))}could not run: ${safe(aeo.error)}`
    );
  } else if (aeo) {
    out.push(
      checkHead(look, 'AI readability', `${aeo.score} of ${aeo.maxScore || 100}`, aeo.tier, 100)
    );
    points((aeo.failed || []).map((c: any) => aeoProblem(c)));
  }
  return out;
}

// axe-core is optional and never changes the score.
function axeReport(look: Look, axe: any): string[] {
  const count = typeof axe.violationCount === 'number' ? axe.violationCount : 0;
  const out = [
    `  ${paint(look, 'bold', 'axe-core'.padEnd(24))}${count} ${count === 1 ? 'problem' : 'problems'}`,
  ];
  if (axe.error) out.push(`${' '.repeat(26)}${safe(axe.error)}`);
  const rules = Array.isArray(axe.rules) ? axe.rules : [];
  for (const rule of rules.slice(0, 15)) {
    out.push(
      `${' '.repeat(26)}${rule.ruleId} (${rule.impact}, ${rule.nodeCount} ${rule.nodeCount === 1 ? 'place' : 'places'})`
    );
  }
  if (rules.length > 15) out.push(`${' '.repeat(26)}and ${rules.length - 15} more in --json`);
  return out;
}

export function renderScan(result: any, look: Look): string {
  const target = look.typed || String(result.url);
  const out: string[] = ['', `  ${paint(look, 'bold', safe(target))}`];
  if (result.title) out.push(`  ${paint(look, 'dim', safe(result.title, look.width - 4))}`);
  out.push('');

  if (result.blocked) {
    out.push(...para(look, `No score. ${safe(result.error)}`));
    if (result.hint) out.push(...para(look, safe(result.hint), 'dim'));
    if (result.code) out.push(...para(look, safe(result.code), 'dim'));
    return [...out, ''].join('\n');
  }

  const score = paint(look, 'bold', `${result.score} of 100`);
  const grade = result.grade ? paint(look, 'dim', `  grade ${result.grade}`) : '';
  out.push(
    `  ${score}, ${tierText(look, result.tier)}${grade}`,
    '',
    ...scale(look, result.score, result.tier),
    ''
  );

  const patterns = (result.patterns || []).filter((p: any) => !p.waived);
  const found = heaviestFirst(slimFindings({ ...result, patterns }));
  const scored = found.filter((f) => f.weight > 0);
  const watched = found.filter((f) => !(f.weight > 0));
  if (scored.length) {
    out.push(...findingRows(look, scored), '');
  }
  if (watched.length) {
    out.push(...para(look, `Seen, but worth no points yet: ${nameList(watched)}.`));
  }
  const quiet = patterns.length - found.length;
  if (quiet > 0) {
    const says = found.length
      ? `The other ${quiet} design rules found nothing.`
      : `None of the ${quiet} design rules found anything.`;
    out.push(...para(look, says, 'dim'));
  }
  const allowed = allowedBy(result).map((a) => `Allowed by ${a.file}: ${a.names}.`);
  if (allowed.length) {
    if (typeof result.rawScore === 'number' && result.rawScore !== result.score) {
      allowed.push(`Without that, the score would be ${result.rawScore}.`);
    }
    out.push(...para(look, allowed.join(' ')));
  }

  const others = otherChecks(look, result);
  const axe = result.a11y?.axe;
  if (axe?.enabled) others.push(...axeReport(look, axe));
  if (others.length) out.push('', ...others);
  if (typeof result.unifiedScore === 'number' && result.unifiedScore !== result.score) {
    out.push(
      '',
      ...para(
        look,
        `Design and writing together: ${result.unifiedScore} of 100, ${result.unifiedTier}. --fail-on and --fail-under look at this number.`
      )
    );
  }

  if (look.next && scored.length) {
    const plain = /^[\w./:@%+~-]+$/.test(target);
    const command = `npx slop-detect ${plain ? target : shellQuoteArg(target)}`;
    out.push('', `  Get a prompt for your coding agent   ${command} --fix-prompt`);
    if (!look.verbose) out.push(`  See where each one is, and the fix   ${command} --verbose`);
  }
  return [...out, ''].join('\n');
}

// One line per page, after a scan of several.
export function renderSummary(
  results: any[],
  look: Look,
  typedAs = new Map<string, string>()
): string {
  const out = [`  ${paint(look, 'bold', `All ${results.length} pages`)}`];
  for (const r of results) {
    const page = safe(typedAs.get(r.url) || r.url);
    if (r.blocked || r.error) {
      out.push(`    –  no score  ${page}${r.code ? paint(look, 'dim', `  ${safe(r.code)}`) : ''}`);
      continue;
    }
    const tier = gatedTier(r);
    const score = String(gatedScore(r)).padStart(5);
    out.push(
      `${paint(look, 'bold', score)}  ${tierText(look, tier)}${' '.repeat(10 - String(tier).length)}${page}`
    );
  }
  return [...out, ''].join('\n');
}

// Why the run failed: one sentence for each limit that was broken.
export function whyFailed(
  results: any[],
  flags: ScanExitFlags & { failUnderLabel?: string | null; configFile?: string | null }
): string[] {
  const over = (gate: string) =>
    results.filter((r) => failedGates(r, flags).some((g) => g === gate));
  const who = results.length === 1 ? 'The page' : 'At least one page';
  const out: string[] = [];
  const tiers = over('tier').map(gatedTier);
  if (tiers.length) {
    const which = ['Mild', 'Heavy'].filter((t) => tiers.includes(t)).join(' or ');
    out.push(`${who} is ${which} (--fail-on ${String(flags.failOn).toLowerCase()}).`);
  }
  if (over('drift').length) out.push(`${who} differs from its DESIGN.md (--fail-on drift).`);
  if (over('score').length) {
    const [, points] = /^(.+)\/100$/.exec(String(flags.failUnderLabel)) || [];
    const limit = points || flags.failUnderLabel || flags.failUnderScore;
    out.push(`${who} scored ${points ? 'more' : 'worse'} than ${limit} (--fail-under ${limit}).`);
  }
  const broken = over('config').flatMap((r) => r.configAssertions.failures || []);
  if (over('config').length) {
    const says = broken.map((f: any) =>
      String(f.key).startsWith('categories:')
        ? safe(f.message).replace('categories:', '')
        : `${nameInSentence({ id: f.key })} (${safe(f.key)})`
    );
    const file = safe(flags.configFile || '.sloprc.json');
    out.push(`${who} breaks ${file}: ${[...new Set(says)].join(', ')}.`);
  }
  return out;
}
