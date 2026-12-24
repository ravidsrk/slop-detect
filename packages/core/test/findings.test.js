// What people read about a finding, on the site, in the terminal and in the pull request
// comment: its name, what was measured, where, what it costs, and what the page would
// score after each fix.

import { test, expect } from 'vitest';
import {
  AEO_CHECKS,
  COPY_PATTERNS,
  CRAFT_CHECKS,
  PATTERNS,
  aeoName,
  allowedBy,
  applyConfigAndInlineWaivers,
  applyDeclaredDesignWaivers,
  discountText,
  fixPath,
  foundText,
  heaviestFirst,
  nameInSentence,
  parseDesignMd,
  plainFix,
  plainName,
  plainWhy,
  scoreCopy,
  scorePatterns,
  slimFindings,
  whereFound,
} from '@slop-detect/core';
import specimen from '../../../apps/web/specimen/specimen.json' with { type: 'json' };

const scan = specimen.scan;

test('every rule has a plain name, a reason and a fix of its own', () => {
  const rules = [...PATTERNS, ...COPY_PATTERNS, ...CRAFT_CHECKS];
  const names = rules.map((r) => plainName(r));
  expect(new Set(names).size, 'no two rules share a name').toBe(names.length);
  for (const r of rules) {
    expect(plainName(r), r.id).not.toMatch(/_/);
    expect(plainWhy(r.id), `${r.id}: why`).toMatch(/^[A-Z"“].{15,120}[.!?]$/s);
    expect(plainFix(r.id), `${r.id}: fix`).toMatch(/^[A-Z"“].{5,160}[.!?]$/s);
  }
});

test('every AI readability check has a plain name', () => {
  for (const c of AEO_CHECKS) {
    expect(aeoName(c), c.id).not.toBe(c.label);
    expect(aeoName(c), c.id).not.toMatch(/HTTP|WAF|JSON-LD|RFC|negotiat/);
  }
  // A check added to the engine later still shows something.
  expect(aeoName({ id: 'new.check', label: 'Something new' })).toBe('Something new');
});

test('the points of the findings add up to the score', () => {
  const found = slimFindings(scan);
  expect(found.length).toBe(scan.patterns.filter((p) => p.triggered).length);
  expect(found.reduce((n, f) => n + (f.points || 0), 0)).toBe(scan.score);
  // A finding that counts for less than its weight says why.
  const reduced = found.filter((f) => f.weight > 0 && f.points < f.weight);
  expect(reduced.length).toBeGreaterThan(0);
  for (const f of reduced) expect(discountText(f.discount), f.id).toMatch(/\w/);
});

test('a rule that the site allows costs nothing, so it is not a finding', () => {
  const inter = '---\ntypography:\n  body:\n    fontFamily: Inter\n---\n';
  const byDesignMd = applyDeclaredDesignWaivers(scan, parseDesignMd(inter));
  const byConfig = applyConfigAndInlineWaivers(scan, {
    config: { waivers: { slop_fonts: 'our typeface' } },
  });
  for (const [result, file] of [
    [byDesignMd, 'your DESIGN.md'],
    [byConfig, 'your .sloprc.json'],
  ]) {
    expect(result.score, file).toBeLessThan(scan.score);
    expect(result.rawScore, file).toBe(scan.score);
    const found = slimFindings(result);
    expect(found.map((f) => f.id)).not.toContain('slop_fonts');
    // The points still add up: nothing is discounted for overlapping the allowed rule.
    expect(
      found.reduce((n, f) => n + (f.points || 0), 0),
      file
    ).toBe(result.score);
    const path = fixPath(result);
    expect(path[0], file).toBeLessThan(result.score);
    expect(path.at(-1), file).toBe(0);
    expect(allowedBy(result)).toEqual([{ file, names: 'default font' }]);
  }
  expect(allowedBy(scan)).toEqual([]);
});

test('in the middle of a sentence only acronyms keep their capitals', () => {
  expect(nameInSentence({ id: 'purple_accent' })).toBe('purple buttons');
  expect(nameInSentence({ id: 'faq_accordion' })).toBe('FAQ accordion');
});

test('writing rules say what they measured, like design rules', () => {
  const text = 'Unlock seamless, robust and scalable workflows. Elevate and streamline it all. ';
  const { patterns } = scoreCopy({ text: text.repeat(30), headings: [], buttons: [] });
  const hits = patterns.filter((p) => p.triggered);
  expect(hits.length).toBeGreaterThan(0);
  expect(hits.some((p) => p.found)).toBe(true);
  for (const p of hits) expect(p.found ?? null, p.id).toBe(foundText(p));
  for (const p of patterns.filter((c) => !c.triggered)) expect(p.found, p.id).toBeUndefined();
});

test('fixing the findings one by one ends at zero, scored by the engine', () => {
  const path = fixPath(scan);
  const order = heaviestFirst(slimFindings(scan)).filter((f) => f.weight > 0);
  expect(path.length).toBe(order.length);
  expect(path.at(-1)).toBe(0);
  const withoutFirst = scan.patterns.map((p) =>
    p.id === order[0].id ? { ...p, triggered: false } : p
  );
  expect(path[0]).toBe(scorePatterns(withoutFirst).score);
});

test('heaviest first, and ties keep the order of the catalogue', () => {
  const list = [
    { id: 'a', points: 4, weight: 4 },
    { id: 'b', points: 6, weight: 6 },
    { id: 'c', points: 4, weight: 4 },
    { id: 'd', points: 0, weight: 8 },
    { id: 'e', points: 0, weight: 0 },
  ];
  expect(heaviestFirst(list).map((x) => x.id)).toEqual(['b', 'a', 'c', 'd', 'e']);
});

test('evidence comes from someone else’s page: it is cut short and never breaks the result', () => {
  const long = 'x'.repeat(5000);
  for (const p of [
    { id: 'hero_eyebrow_pill', evidence: { text: long } },
    { id: 'slop_fonts', evidence: { heroIsSlop: true, heroFam: `"${long}", serif`, ratio: 1e9 } },
    { id: 'cream_default_bg', evidence: { surface: long } },
    { id: 'buzzword_density', evidence: { topWords: [{ word: long }, null, { word: 7 }] } },
  ]) {
    expect(foundText(p).length, p.id).toBeLessThanOrEqual(163);
  }
  for (const evidence of [
    null,
    7,
    'text',
    [],
    { ratio: {} },
    { count: 'many' },
    { topWords: [0] },
  ]) {
    for (const { id } of [...PATTERNS, ...COPY_PATTERNS]) {
      expect(() => foundText({ id, evidence }), id).not.toThrow();
    }
  }
  expect(foundText({ id: 'hero_eyebrow_pill', evidence: { text: 'a\u0000b\nc' } })).not.toMatch(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f]/
  );
});

test('words quoted from a page come without its emoji, and nothing is left to quote of one', () => {
  const pill = (text) => foundText({ id: 'hero_eyebrow_pill', evidence: { text } });
  expect(pill('✨ Now in beta 🚀')).toBe('It says "Now in beta".');
  expect(pill('✨')).toBe(null);
  expect(
    foundText({ id: 'buzzword_density', evidence: { samples: ['⚡️', 'supercharge 🔥'] } })
  ).toBe('For example "supercharge".');
});

test('sparkles are counted as icons, never as half a hit', () => {
  const sparkles = (evidence) => foundText({ id: 'ai_sparkle_badges', evidence });
  expect(sparkles({ emojiHits: 1, svgHits: 0.5, count: 2 })).toBe('2 sparkles on the page.');
  expect(sparkles({ emojiHits: 1, svgHits: 0.5 }), 'a scan from before').toBe(
    '2 sparkles on the page.'
  );
  expect(sparkles({ emojiHits: 1, svgHits: 0, count: 1 })).toBe('1 sparkle on the page.');
});

test('places on the page: five at most, whole numbers, and only real rectangles', () => {
  const at = (selector, rect) => ({ selector, rect });
  const spots = whereFound({
    locations: [
      at('h1', { x: 10.4, y: 20.6, width: 300, height: 40 }),
      at('p', { x: -5, y: 1e9, width: 1e9, height: 12 }),
      at('em', { x: 0, y: 0, width: 0, height: 0 }),
      at('', { x: 0, y: 0, width: 5, height: 5 }),
      'a.link',
      null,
      at(7),
      at('b'),
      at('i'),
      at('u'),
    ],
  });
  expect(spots).toEqual([
    { s: 'h1', r: [10, 21, 300, 40] },
    { s: 'p', r: [0, 200000, 20000, 12] },
    { s: 'em' },
    { s: 'a.link' },
    { s: 'b' },
  ]);
  expect(whereFound(null)).toEqual([]);
  expect(whereFound({ locations: 'h1' })).toEqual([]);
});

test('a place that starts outside the page is cut off at its edge, not pushed inward', () => {
  const blob = (x, y) => ({ selector: 'div.blob', rect: { x, y, width: 520, height: 420 } });
  const where = (x, y) => whereFound({ locations: [blob(x, y)] })[0].r;
  expect(where(-140, -120)).toEqual([0, 0, 380, 300]);
  expect(where(880, 540)).toEqual([880, 540, 520, 420]);
  expect(where(-600, 40), 'nothing of it is on the page').toBeUndefined();
});
