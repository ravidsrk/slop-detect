// The share cards: the picture people see when somebody posts a link. cardHtml() draws the
// one for a result, siteCard() the one for the site itself. Both are photographed without a
// network, so everything they need has to be inside them.

import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { cardHtml } from '../functions/_card.tsx';
import { slimResult } from '../functions/_data.ts';
import { siteCard } from '../specimen/card.tsx';

const spec = JSON.parse(readFileSync(new URL('../specimen/specimen.json', import.meta.url)));

const slim = (over = {}) => ({
  id: 'abc123',
  domain: 'bolt.new',
  score: 33,
  tier: 'Heavy',
  grade: 'D+',
  verdict: 'Dense concentration of default-template patterns.',
  patternsFlagged: 12,
  patternsTotal: 27,
  definitionsVersion: '2026.09',
  triggered: [
    { id: 'centered_hero', label: 'Centered hero', weight: 2, points: 2 },
    { id: 'slop_fonts', label: 'AI-default font stack', weight: 8, points: 8 },
    { id: 'glassmorphism', label: 'Glassmorphism cards', weight: 4, points: 4 },
  ],
  ...over,
});
// A result as it is stored today, with the outline of the page.
const drawn = (over = {}) => ({
  ...slimResult(spec.scan, 'example'),
  domain: 'loafbook.example',
  page: spec.outlines.before,
  ...over,
});
// The part of the document a person sees.
const body = (html) => html.slice(html.indexOf('<body'));

test('the card brings its own typefaces and asks the network for nothing (#381)', () => {
  for (const html of [cardHtml(slim()), cardHtml(drawn()), siteCard()]) {
    for (const face of ['Newsreader', 'Libre Franklin', 'JetBrains Mono']) {
      expect(html).toMatch(
        new RegExp(`@font-face\\{font-family:'${face}'[^}]*url\\(data:font/woff2;base64,`)
      );
    }
    expect(html).not.toMatch(/fonts\.googleapis\.com|<link|<script/);
    expect(html).not.toMatch(/(?:src|href)="(?:https?:|\/)/);
    expect(html).not.toMatch(/url\((?!data:)/);
  }
});

test('the card is flat paper: no gradients, no default fonts, no purple', () => {
  const html = cardHtml(slim());
  expect(html).not.toMatch(/(?:radial|linear|conic)-gradient/i);
  expect(html).not.toMatch(/background-clip:\s*text/i);
  expect(html).toMatch(/body\{min-height:0;background:var\(--bg\)/);
  expect(html).not.toMatch(/font-family:[^;}]*(?:Inter|Geist|Space\s*Grotesk)/i);
  expect(html).not.toMatch(/7A4D9A/i);
});

test('the card is a 1200x630 document', () => {
  for (const html of [cardHtml(slim()), siteCard()]) {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toMatch(/width:1200px;height:630px/);
  }
});

test('the reading is on the card: domain, score, tier, grade and count', () => {
  const html = body(cardHtml(slim()));
  expect(html).toMatch(/>bolt\.new</);
  expect(html).toMatch(/>33<small>\/100</);
  expect(html).toContain('Heavy, grade D+');
  expect(html).toContain('12 of 27 habits found');
  expect(html).toContain('slop-detect.com, rules 2026.09');
});

test('the tier is a word and a place on the scale, not only a color', () => {
  for (const [score, tier] of [
    [4, 'Clean'],
    [16, 'Mild'],
    [61, 'Heavy'],
  ]) {
    const html = body(cardHtml(slim({ score, tier })));
    expect(html).toContain(`${tier}, grade`);
    expect(html).toContain(`scale-${tier.toLowerCase()}`);
    expect(html).toContain(`--at:${score}`);
  }
});

test('the only version token on the card names the rules it was scored with (T-12)', () => {
  const html = cardHtml(slim());
  expect(html.match(/20\d{2}\.\d{2}/g)).toEqual(['2026.09']);
  expect(html).not.toMatch(/\d+\.\d+\.\d+/);
});

test('with an outline, the card shows the page and names what is marked on it', () => {
  const html = body(cardHtml(drawn()));
  expect(html).toContain('<g id="pg">');
  expect(html).toContain('class="mk-line"');
  expect(html).toContain('Gradient text');
  expect(html).not.toContain('class="c-list"');
});

test('without an outline, it lists what cost the most points, heaviest first', () => {
  const html = body(cardHtml(slim()));
  const rows = [...html.matchAll(/<tr><th>([^<]+)<\/th><td>(\d+)<\/td><\/tr>/g)];
  expect(rows.map((r) => Number(r[2]))).toEqual([8, 4, 2]);
  expect(html).not.toContain('class="mk-line"');
});

test('a page with nothing to mark gets a sentence of its own', () => {
  const clean = { score: 0, tier: 'Clean', grade: 'A+', triggered: [], patternsFlagged: 0 };
  for (const card of [slim(clean), drawn(clean)]) {
    const html = body(cardHtml(card));
    expect(html).toContain('This page doesn’t look like everyone else’s.');
    expect(html).not.toContain('class="mk-line"');
  }
  // A record that only says how many were flagged can't claim that nothing was.
  const lost = body(cardHtml(slim({ triggered: [] })));
  expect(lost).not.toContain('doesn’t look like everyone else’s');
  expect(lost).toContain('Scan it again');
});

test('a long address gets smaller letters, down to a size that still reads', () => {
  const size = (domain) =>
    Number(/class="c-domain" style="font-size:(\d+)px"/.exec(cardHtml(slim({ domain })))[1]);
  expect(size('cal.com')).toBe(44);
  expect(size('a-longer-name.example.com')).toBeLessThan(30);
  expect(size('a-rather-long-subdomain.of-some-company.example.com')).toBe(24);
});

test('missing fields leave no gaps, and text is escaped', () => {
  const html = body(
    cardHtml(slim({ verdict: null, triggered: undefined, definitionsVersion: null }))
  );
  expect(html).toContain('bolt.new');
  expect(html).not.toMatch(/undefined|null|NaN/);
  expect(cardHtml(slim({ domain: '<b>x</b>.com' }))).not.toContain('<b>x</b>');
});

test('the site card repeats the headline of the home page over the marked example', () => {
  const home = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const headline = /<h1[^>]*>([^<]+)<\/h1>/.exec(home)[1];
  const html = body(siteCard());
  expect(html).toContain(headline);
  expect(html).toContain('class="mk-line"');
  expect(html).toContain('data:image/webp;base64,');
});

test('the committed previews are 1200x630 and the same picture', () => {
  const read = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url));
  const og = read('og.png');
  expect([og.readUInt32BE(16), og.readUInt32BE(20)]).toEqual([1200, 630]);
  expect(read('brand/og-card.png').equals(og)).toBe(true);
});
