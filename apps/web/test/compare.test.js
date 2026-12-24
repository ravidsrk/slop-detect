// /compare/:a/:b: two saved scans next to each other. The form that leads here is covered
// in a real browser by packages/cli/test/home-flow.test.js, and what the form may say about
// other people's sites by review-194-ui.test.js.

import { test, expect } from 'vitest';
import { onRequestGet } from '../functions/compare/[a]/[b].tsx';
import { compareUrl, habitRows, pairOf, whoHasWhat } from '../functions/_compare.tsx';
import { saveResult } from '../functions/_shared.ts';

function makeKv() {
  const store = new Map();
  return {
    async get(k) {
      return store.has(k) ? store.get(k) : null;
    },
    async put(k, v) {
      store.set(k, v);
    },
  };
}

const HABITS = {
  gradient_text: { id: 'gradient_text', label: 'Gradient text', weight: 6, points: 6 },
  glassmorphism: { id: 'glassmorphism', label: 'Glassmorphism', weight: 4, points: 4 },
  nested_cards: { id: 'nested_cards', label: 'Nested cards', weight: 4, points: 4 },
  bento_grid: { id: 'bento_grid', label: 'Bento grid', weight: 4, points: 4 },
};
const page = {
  width: 1280,
  height: 2000,
  base: 9,
  blocks: [[100, 100, 600, 60, 'h', 1]],
};
const record = (id, domain, ids, extra = {}) => ({
  id,
  url: `https://${domain}/`,
  finalUrl: `https://${domain}/`,
  domain,
  title: domain,
  score: ids.reduce((n, h) => n + HABITS[h].points, 0),
  tier: 'Mild',
  grade: 'C',
  verdict: 'Some slop.',
  patternsFlagged: ids.length,
  patternsTotal: 45,
  definitionsVersion: '2026.11',
  triggered: ids.map((h) => ({ ...HABITS[h], where: [{ s: 'h1', r: [100, 100, 600, 60] }] })),
  page,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...extra,
});

async function open(a, b, ...records) {
  const RESULTS = makeKv();
  for (const r of records) await saveResult(RESULTS, r);
  const res = await onRequestGet({
    params: { a, b },
    env: { RESULTS },
    request: { url: `https://slop-detect.com/compare/${a}/${b}` },
  });
  return { status: res.status, html: await res.text() };
}

const one = record('aaaa1111', 'one.com', ['gradient_text', 'glassmorphism', 'nested_cards']);
const two = record('bbbb2222', 'two.com', ['glassmorphism', 'bento_grid']);

test('shows both scores, the points behind them and a link to each result', async () => {
  const { status, html } = await open('aaaa1111', 'bbbb2222', one, two);
  expect(status).toBe(200);
  expect(html).toMatch(/<h1[^>]*>one\.com and two\.com<\/h1>/);
  expect(html).toContain('two.com comes out cleaner, with 8 points against 14.');
  expect(html).toContain('one.com: 14 out of 100, Mild. two.com: 8 out of 100, Mild.');
  expect(html).toContain('href="/r/aaaa1111"');
  expect(html).toContain('href="/r/bbbb2222"');
  expect(html).toContain('href="/docs#rule-gradient_text"');
  expect(html).toContain('uncalibrated beta');
  // Two outlines, each used by its own figure.
  expect(html).toContain('<g id="pg-a">');
  expect(html).toContain('<use href="#pg-b"');
});

test('stays out of search indexes, like the results it is made of', async () => {
  const { html } = await open('aaaa1111', 'bbbb2222', one, two);
  expect(html).toContain('<meta name="robots" content="noindex"');
});

test('two scans of one page read as before and after, whatever the order in the link', async () => {
  const before = record('aaaa1111', 'one.com', ['gradient_text', 'glassmorphism']);
  const after = record('bbbb2222', 'one.com', ['glassmorphism'], {
    createdAt: '2026-12-02T10:00:00.000Z',
  });
  for (const ids of [
    ['aaaa1111', 'bbbb2222'],
    ['bbbb2222', 'aaaa1111'],
  ]) {
    const { html } = await open(...ids, before, after);
    expect(html).toContain('What changed on one.com');
    expect(html).toContain('The score went down from 10 to 4. That is better.');
    expect(html).toContain('1 habit went away and 1 stayed.');
    expect(html).toContain('data-scan="one.com"'); // one page, so one scan
  }
});

test('a missing or expired side is a 404 that keeps the one that is left', async () => {
  const { status, html } = await open('aaaa1111', 'zzzz9999', one);
  expect(status).toBe(404);
  expect(html).toContain('kept for 90 days');
  expect(html).toContain('noindex');
  expect(html).toContain('/compare?a=one.com&amp;scan=aaaa1111');
  expect((await open('zzzz9999', 'zzzz9999')).status).toBe(404);
});

test('scans saved before outlines existed still compare', async () => {
  const old = record('cccc3333', 'old.com', ['bento_grid'], { page: undefined });
  const { status, html } = await open('aaaa1111', 'cccc3333', one, old);
  expect(status).toBe(200);
  expect(html).toContain('There is no outline of this page');
});

test('what a scanned page put into its record cannot break out of ours', async () => {
  const evil = record('dddd4444', 'evil.com', ['bento_grid'], {
    finalUrl: 'https://evil.com/</script><img src=x onerror=alert(1)>',
    title: '</title><script>alert(1)</script>',
  });
  const { html } = await open('dddd4444', 'bbbb2222', evil, two);
  expect(html).not.toContain('<img src=x');
  expect(html).not.toContain('<script>alert(1)');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  expect(scripts.length).toBeGreaterThan(0);
  for (const body of scripts) expect(() => new Function(body)).not.toThrow();
  expect(html.match(/<script\b/g).length).toBe(html.match(/<\/script>/g).length);
});

test('the rows add up to the scores, and put what separates the pages first', () => {
  const pair = pairOf(one, two);
  const rows = habitRows(pair.a, pair.b);
  expect(rows.map((r) => [r.id, r.a, r.b])).toEqual([
    ['gradient_text', 6, 0],
    ['bento_grid', 0, 4],
    ['nested_cards', 4, 0],
    ['glassmorphism', 4, 4],
  ]);
  expect(rows.reduce((n, r) => n + r.a, 0)).toBe(one.score);
  expect(rows.reduce((n, r) => n + r.b, 0)).toBe(two.score);
  expect(whoHasWhat(pair, rows)).toBe(
    "one.com has 2 habits that two.com doesn't. two.com has 1 habit that one.com doesn't. They share 1."
  );
});

test('a habit that overlaps another one and costs nothing is left out', () => {
  const both = record('eeee5555', 'both.com', ['gradient_text', 'bento_grid']);
  both.triggered[1].points = 0;
  both.score = 6;
  const pair = pairOf(both, two);
  expect(pair.a.findings.map((f) => f.id)).toEqual(['gradient_text']);
});

test('a tie is called a tie', () => {
  expect(pairOf(two, record('ffff6666', 'tie.com', ['glassmorphism', 'bento_grid'])).verdict).toBe(
    'A tie: both score 8.'
  );
});

test('a result links to the form with its own scan, so it is not scanned twice', () => {
  expect(compareUrl({ ...one, finalUrl: 'https://one.com/pricing/' })).toBe(
    '/compare?a=one.com%2Fpricing&scan=aaaa1111'
  );
});
