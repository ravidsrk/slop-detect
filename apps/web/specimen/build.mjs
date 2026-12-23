#!/usr/bin/env node
/* global document, Image */
// Builds the marked-up example on the home page.
//
// before.html and after.html are the same made-up product, designed twice. This
// script scans both with the real engine, photographs them at desktop and phone
// width, and records where each habit was found. Nothing on the home page's example
// is typed by hand: labels, points, positions and both scores come from this run.
//
//   bun run specimen:build      (from the repo root; builds the engine first)
//
// Output:
//   apps/web/public/specimen/{before,after}-{desktop,phone}.webp
//   apps/web/specimen/specimen.json   (read by specimen/example.tsx)
//   apps/web/public/og.png and brand/og-card.png   (drawn by specimen/card.tsx)
//   apps/web/public/media/*.png   (for the READMEs, drawn by specimen/pictures.tsx)
//
// It stops if the "after" page is not a clean zero, or if a scored habit on the
// "before" page has no mark, so the example can't quietly drift from the engine.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const OUT = resolve(HERE, '../public/specimen');

const { scanUrl } = await import(pathToFileURL(resolve(ROOT, 'packages/cli/dist/index.js')).href);
const { DEFINITIONS_VERSION } = await import(
  pathToFileURL(resolve(ROOT, 'packages/core/dist/index.js')).href
);
const { mapPage } = await import(pathToFileURL(resolve(HERE, '../functions/_pagemap.ts')).href);
const { chromium } = createRequire(resolve(ROOT, 'packages/cli/package.json'))('playwright');

const page = (name) => pathToFileURL(resolve(HERE, `${name}.html`)).href;

// One region per place on the page. `habits` are pattern ids; `at` picks which of the
// engine's own selectors to frame (default: all of them). `tag` says which side of the
// frame the label sits on, for the desktop and the phone picture.
const REGIONS = [
  {
    habits: ['slop_fonts'],
    at: { desktop: 'nav', phone: 'div.brand' },
    tag: ['below-end', 'after'],
  },
  { habits: ['hero_eyebrow_pill', 'ai_sparkle_badges'], tag: ['after', 'after'] },
  { habits: ['gradient_text'], tag: ['after', 'below-start'] },
  { habits: ['gradient_backgrounds'], at: 'section.hero', tag: ['inside-start', 'inside-start'] },
  { habits: ['purple_accent', 'colored_glows'], tag: ['before', 'below-start'] },
  { habits: ['icon_card_grid'], tag: ['above-start', 'above-start'] },
  { habits: ['stat_banner'], tag: ['above-start', 'above-start'] },
];
// Short names for the labels on the picture. The result page uses the full ones.
const LABELS = {
  slop_fonts: 'Default font',
  hero_eyebrow_pill: 'Beta pill',
  ai_sparkle_badges: 'Sparkle',
  gradient_text: 'Gradient headline',
  gradient_backgrounds: 'Gradient background',
  purple_accent: 'Purple button',
  colored_glows: 'Glow',
  icon_card_grid: 'Icon cards',
  stat_banner: 'Stat row',
};
const VIEWS = {
  desktop: { width: 1280, height: 1118, scale: 1.25 },
  phone: { width: 390, height: 640, scale: 2 },
};

const summary = (r) => ({ score: r.score, tier: r.tier, grade: r.grade });
const counted = (r) =>
  new Map(r.evidence.filter((e) => e.weight > 0).map((e) => [e.id, e.scoreDelta]));

const before = await scanUrl(page('before'), { axes: ['design'] });
const after = await scanUrl(page('after'), { axes: ['design'] });
if (after.score !== 0) {
  const why = after.patterns.filter((p) => p.triggered && p.weight > 0).map((p) => p.id);
  throw new Error(`after.html must score 0, got ${after.score}: ${why.join(', ')}`);
}
const points = counted(before);
const marked = new Set(REGIONS.flatMap((r) => r.habits));
for (const [id, pts] of points) {
  if (pts > 0 && !marked.has(id)) throw new Error(`before.html trips ${id} (${pts}) with no mark`);
}
const total = [...marked].reduce((sum, id) => sum + (points.get(id) ?? NaN), 0);
if (total !== before.score) throw new Error(`marks add up to ${total}, score is ${before.score}`);

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const views = {};
const outlines = {};
for (const [view, { width, height, scale }] of Object.entries(VIEWS)) {
  for (const name of ['before', 'after']) {
    const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    await tab.goto(page(name), { waitUntil: 'networkidle' });
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    const png = await tab.screenshot({ clip: { x: 0, y: 0, width, height } });
    // Chromium encodes the WebP itself, so this needs no image library.
    const webp = await tab.evaluate(
      async ([src]) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        return c.toDataURL('image/webp', 0.86);
      },
      [`data:image/png;base64,${png.toString('base64')}`]
    );
    writeFileSync(resolve(OUT, `${name}-${view}.webp`), Buffer.from(webp.split(',')[1], 'base64'));

    // Where the words are, so the labels on /compare can keep off them.
    if (view === 'desktop') {
      const map = await mapPage((script) => tab.evaluate(script), null);
      const blocks = map.blocks.filter((b) => 'ht'.includes(b[4]) && b[1] < height);
      outlines[name] = { width, height, base: map.base, blocks };
    }

    if (name === 'before') {
      const found = new Map(before.patterns.map((p) => [p.id, p.locations || []]));
      const wanted = REGIONS.map((r) => {
        const at = typeof r.at === 'string' ? r.at : r.at?.[view];
        const all = found.get(r.habits[0]).map((l) => l.selector);
        if (at && !all.includes(at)) throw new Error(`${r.habits[0]} was not found at ${at}`);
        return at ? [at] : [...new Set(all)];
      });
      // The engine measures at desktop width. Its selectors are re-measured at each
      // width here, and a group (three cards, three figures) gets one frame.
      const boxes = await tab.evaluate(
        (list) =>
          list.map((selectors) => {
            const els = selectors.flatMap((s) => [...document.querySelectorAll(s)]);
            const rects = els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
            if (!rects.length) return null;
            const x = Math.min(...rects.map((r) => r.left));
            const y = Math.min(...rects.map((r) => r.top));
            const right = Math.max(...rects.map((r) => r.right));
            const bottom = Math.max(...rects.map((r) => r.bottom));
            return { x, y, w: right - x, h: bottom - y };
          }),
        wanted
      );
      const pct = (n, of) => Number(((n / of) * 100).toFixed(2));
      views[view] = {
        width,
        height,
        marks: REGIONS.flatMap((r, i) => {
          const b = boxes[i];
          // Below the phone picture's crop: listed in the total, not drawn.
          if (!b || b.y > height - 40) return [];
          return [
            {
              habits: r.habits.map((id) => ({ id, label: LABELS[id], points: points.get(id) })),
              tag: r.tag[view === 'desktop' ? 0 : 1],
              left: pct(b.x, width),
              top: pct(b.y, height),
              width: pct(b.w, width),
              height: pct(Math.min(b.h, height - b.y), height),
            },
          ];
        }),
      };
    }
    await tab.close();
  }
}

// The part of the scan result a result page is made from, so the home page can show one
// finding and the fix prompt exactly as a visitor will see them.
const scan = {
  url: 'https://loafbook.example/',
  finalUrl: 'https://loafbook.example/',
  title: before.title,
  h1: before.h1,
  ...summary(before),
  verdict: before.verdict,
  patternsFlagged: before.patternsFlagged,
  patternsTotal: before.patternsTotal,
  definitionsVersion: DEFINITIONS_VERSION,
  patterns: before.patterns
    .filter((p) => p.triggered)
    .map(({ id, label, short, weight, triggered, evidence, locations }) => ({
      id,
      label,
      short,
      weight,
      triggered,
      evidence,
      locations: (locations || []).slice(0, 5),
    })),
  // With the zeros: a habit that overlaps another one is found but costs nothing.
  evidence: before.evidence
    .filter((e) => before.patterns.some((p) => p.triggered && p.id === e.id))
    .map(({ id, weight, scoreDelta }) => ({ id, weight, scoreDelta })),
  adjustments: before.adjustments || [],
};

const spec = {
  generatedBy: 'apps/web/specimen/build.mjs',
  definitionsVersion: DEFINITIONS_VERSION,
  before: { ...summary(before), habits: marked.size },
  after: summary(after),
  views,
  outlines,
  scan,
};
writeFileSync(resolve(HERE, 'specimen.json'), JSON.stringify(spec, null, 2) + '\n');

// The link preview and the README pictures show the same example, so they are drawn last,
// from the new files. They are components, which bun can run and node can't.
const drawn = (script) =>
  execFileSync('bun', [resolve(HERE, script)], { encoding: 'utf8', maxBuffer: 1 << 28 });
async function photograph(html, options, target) {
  const tab = await browser.newPage(options);
  await tab.setContent(html);
  await tab.evaluate(() => document.fonts.ready.then(() => undefined));
  const png = await target(tab);
  await tab.close();
  return png;
}

const preview = await photograph(
  drawn('card.tsx'),
  { viewport: { width: 1200, height: 630 } },
  (tab) => tab.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } })
);
for (const name of ['og.png', 'brand/og-card.png']) {
  writeFileSync(resolve(OUT, '..', name), preview);
}
for (const { file, html } of JSON.parse(drawn('pictures.tsx'))) {
  const png = await photograph(
    html,
    { viewport: { width: 1000, height: 600 }, deviceScaleFactor: 2 },
    (tab) => tab.locator('body').screenshot()
  );
  writeFileSync(resolve(OUT, '../media', file), png);
}
await browser.close();

console.log(
  `before ${before.score} ${before.tier}, after ${after.score} ${after.tier}; ` +
    `${views.desktop.marks.length} desktop marks, ${views.phone.marks.length} phone marks`
);
process.exit(0);
