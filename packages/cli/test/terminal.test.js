// What a person reads in the terminal after a scan (src/terminal.ts). The page is the
// example from the home page: 41 points, scanned by the real engine.

import { test, expect } from 'vitest';
import { PATTERNS } from '@slop-detect/core';
import { renderScan, renderSummary, whyFailed } from '../src/terminal.ts';
import specimen from '../../../apps/web/specimen/specimen.json' with { type: 'json' };

const scan = { ...specimen.scan, url: 'https://loafbook.example/' };
const plain = { color: false, width: 100 };
const page = (over = {}, look = plain) => renderScan({ ...scan, ...over }, look);

test('the score comes first, then the scale, then what adds points, heaviest first', () => {
  const lines = page().split('\n');
  const at = (text) => lines.findIndex((l) => l.includes(text));
  expect(at('41 of 100, Heavy')).toBeGreaterThan(at('https://loafbook.example/'));
  expect(at('▼')).toBeGreaterThan(at('41 of 100'));
  expect(at('Default font')).toBeGreaterThan(at('▼'));
  const points = lines.map((l) => /^ {2}\s*(\d+) {2}[A-Z"]/.exec(l)?.[1]).filter(Boolean);
  expect(points.map(Number)).toEqual([...points].map(Number).sort((a, b) => b - a));
  expect(points.reduce((n, p) => n + Number(p), 0)).toBe(41);
});

test('people read plain names and facts, not the names rules have in the code', () => {
  const text = page();
  expect(text).toContain('The headline is set in Inter');
  for (const p of PATTERNS) expect(text).not.toContain(p.id);
  // The rule ID, the place and the fix are one option away.
  const more = page({}, { ...plain, verbose: true });
  expect(more).toContain('Rule slop_fonts');
  expect(more).toContain('At a.go');
  expect(more).toMatch(/Fix: Choose a typeface/);
});

test('the marker stands inside the tier it names, at both ends of each tier', () => {
  for (const [score, tier] of [
    [0, 'Clean'],
    [9, 'Clean'],
    [10, 'Mild'],
    [27, 'Mild'],
    [28, 'Heavy'],
    [100, 'Heavy'],
  ]) {
    const lines = page({ score, tier }).split('\n');
    const row = lines.findIndex((l) => l.includes('▼'));
    const names = lines[row + 2];
    const start = names.indexOf(tier);
    const next = { Clean: names.indexOf('Mild'), Mild: names.indexOf('Heavy'), Heavy: 999 }[tier];
    const marker = lines[row].indexOf('▼');
    expect(marker, `${score}`).toBeGreaterThanOrEqual(start);
    expect(marker, `${score}`).toBeLessThan(next);
    expect(lines[row + 1][marker], `${score}`).toBe('━');
  }
});

test('no color codes unless color is on, and then every one is closed', () => {
  // eslint-disable-next-line no-control-regex
  const codes = (text) => text.match(/\x1b\[\d+m/g) || [];
  expect(codes(page())).toEqual([]);
  const colored = codes(page({}, { ...plain, color: true }));
  expect(colored.length).toBeGreaterThan(10);
  expect(colored.filter((c) => c === '\x1b[0m').length).toBe(colored.length / 2);
});

const everyCheck = {
  axes: { copy: { score: 0, tier: 'Clean', patterns: [], evidence: [] } },
  unifiedScore: 41,
  craft: { score: 73, failed: [{ id: 'focus_indicator_missing', label: 'x' }] },
  system: { declared: true, score: 47, tier: 'Off-system', drift: [{ message: 'Fonts: inter' }] },
  aeo: { score: 90, maxScore: 100, tier: 'Eligible', failed: [{ id: 'md.twin', label: 'x' }] },
};

test('nothing is wider than the terminal, except an address', () => {
  for (const width of [60, 80, 110]) {
    for (const line of page(everyCheck, { ...plain, width, verbose: true }).split('\n')) {
      if (line.includes('://')) continue;
      expect(line.length, line).toBeLessThanOrEqual(width);
    }
  }
});

test('text from the scanned page can’t move the cursor or start a new line', () => {
  const text = page({ title: 'Loaf\x1b[2Jbook\nFAKE 0 of 100' });
  expect(text).not.toContain('\x1b');
  expect(text).not.toMatch(/^\s*FAKE/m);
});

test('the other checks say their result, which end is best, and what to fix', () => {
  const text = page(everyCheck);
  expect(text).toMatch(/Writing +0 of 100, Clean +0 is best/);
  expect(text).toMatch(/Usability basics +73 of 100 +100 is best\n +No visible keyboard focus/);
  expect(text).toMatch(/Your own design rules +47 of 100, Off-system +100 is best\n +Fonts: inter/);
  expect(text).toMatch(/AI readability +90 of 100, Eligible +100 is best\n +No Markdown version/);
  expect(text).not.toContain('writing together');
});

test('two checks that both need work say which number a limit looks at', () => {
  const copy = { score: 12, tier: 'Mild', patterns: [], evidence: [] };
  const text = page({ axes: { copy }, unifiedScore: 47, unifiedTier: 'Heavy' });
  expect(text).toMatch(/Design and writing together: 47 of 100, Heavy\./);
});

test('a page without a score says why, and never looks clean', () => {
  const text = page({
    blocked: true,
    score: null,
    tier: null,
    code: 'cloudflare_challenge',
    error: 'The site asked for a human check.',
    hint: 'Try another page.',
  });
  expect(text).toContain('No score. The site asked for a human check.');
  expect(text).toContain('Try another page.');
  expect(text).not.toMatch(/Clean|0 of 100|▼/);
});

test('next steps repeat what was typed, quoted only when a shell needs it', () => {
  const next = { ...plain, next: true };
  expect(page({}, next)).toContain('npx slop-detect https://loafbook.example/ --fix-prompt');
  expect(page({ url: 'https://a.example/?x=1&y=2' }, next)).toContain(
    "npx slop-detect 'https://a.example/?x=1&y=2' --verbose"
  );
  expect(page({ url: 'http://127.0.0.1:5000/' }, { ...next, typed: './dist' })).toContain(
    'npx slop-detect ./dist --fix-prompt'
  );
  expect(page()).not.toContain('npx');
  const clean = { patterns: scan.patterns.map((p) => ({ ...p, triggered: false })), evidence: [] };
  expect(page({ ...clean, score: 0, tier: 'Clean' }, next)).not.toContain('npx');
});

test('several pages end with one line each', () => {
  const text = renderSummary(
    [
      scan,
      { url: 'https://b.example/', score: 0, tier: 'Clean' },
      { url: 'https://c.example/', blocked: true, code: 'empty_page' },
    ],
    plain
  );
  expect(
    text
      .trim()
      .split('\n')
      .map((l) => l.trim())
  ).toEqual([
    'All 3 pages',
    '41  Heavy     https://loafbook.example/',
    '0  Clean     https://b.example/',
    '–  no score  https://c.example/  empty_page',
  ]);
});

test('a failed run says which limit was broken', () => {
  const mild = { score: 12, tier: 'Mild' };
  const heavy = { score: 40, tier: 'Heavy' };
  expect(whyFailed([heavy], { failOn: 'Mild' })).toEqual(['The page is Heavy (--fail-on mild).']);
  expect(whyFailed([mild, heavy, { score: 0, tier: 'Clean' }], { failOn: 'Mild' })).toEqual([
    'At least one page is Mild or Heavy (--fail-on mild).',
  ]);
  expect(whyFailed([mild], { failUnderScore: 5, failUnderLabel: '5/100' })).toEqual([
    'The page scored more than 5 (--fail-under 5).',
  ]);
  expect(whyFailed([mild], { failUnderScore: 5, failUnderLabel: 'A' })).toEqual([
    'The page scored worse than A (--fail-under A).',
  ]);
  const system = { tier: 'Aligned', drift: [{ id: 'fonts.declared' }] };
  expect(whyFailed([{ ...mild, system }], { failOn: 'Drift' })).toEqual([
    'The page differs from its DESIGN.md (--fail-on drift).',
  ]);
  // Limits from a config file need no flag.
  const failures = [
    { key: 'purple_accent', message: 'Pattern "purple_accent" triggered (error)' },
    { key: 'categories:design', message: 'categories:design score 12 exceeds maxScore 5' },
  ];
  expect(whyFailed([{ ...mild, configAssertions: { passed: false, failures } }], {})).toEqual([
    'The page breaks .sloprc.json: purple buttons (purple_accent), design score 12 exceeds maxScore 5.',
  ]);
  expect(whyFailed([mild], { failOn: 'Heavy' })).toEqual([]);
});

test('a rule that your own files allow is named, with what it would have cost', () => {
  const allow = (over) =>
    scan.patterns.map((p) => (p.id === 'slop_fonts' ? { ...p, waived: true, ...over } : p));
  const flat = (over) => page(over).replace(/\s+/g, ' ');
  expect(flat({ score: 37, rawScore: 41, patterns: allow({}) })).toContain(
    'Allowed by your DESIGN.md: default font. Without that, the score would be 41.'
  );
  const byConfig = flat({ patterns: allow({ triggered: false, waiverSource: 'config' }) });
  expect(byConfig).toContain('Allowed by your .sloprc.json: default font.');
  expect(byConfig).not.toContain('Without that');
});
