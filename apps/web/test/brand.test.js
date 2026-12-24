// GET /brand: the logo, colors, type, voice and badge, and the files to download.
//
// The page says it scores 0/100, A+, Clean on our own scan, so these tests check what it
// shows and that it keeps to the rules it states: no default fonts, no gradients, no
// purple, and the live badge as the one element with a shadow.

import { existsSync } from 'node:fs';
import { test, expect } from 'vitest';
import { onRequestGet } from '../functions/brand.tsx';

async function render() {
  const res = await onRequestGet({ request: { url: 'https://slop-detect.com/brand' } });
  const html = await res.text();
  return { res, html };
}

// ── the route renders an HTML document ───────────────────────────────────────
test('GET /brand renders an HTML document with the brand title', async () => {
  const { res, html } = await render();
  expect(res.status ?? 200).toBe(200);
  expect(res.headers.get('content-type')).toMatch(/text\/html/);
  expect(html.startsWith('<!doctype html>')).toBe(true);
  expect(html).toContain('<title>Brand · slop-detect</title>');
});

// ── hero: the thesis + the live "this page scores Clean" proof ───────────────
test('the hero states the thesis and that this page scores 0/100 A+ Clean', async () => {
  const { html } = await render();
  expect(html).toContain('A detector that refuses to look like the thing it detects.');
  expect(html).toContain('This page scores 0/100: A+, Clean.');
});

// ── the sections, each with a heading that says what is in it ────────────────
test('the page has its eight sections in order', async () => {
  const { html } = await render();
  const headings = [...html.matchAll(/<h2 class="h2" id="s\d\d">([^<]+)<\/h2>/g)].map((m) => m[1]);
  expect(headings).toEqual([
    'The mark',
    'The name',
    'Color',
    'Type',
    'Voice',
    'The badge',
    'Do and don’t',
    'Downloads',
  ]);
});

// ── 01 the mark: the committed reticle assets, light + dark ──────────────────
// Served from /brand/ — NOT /landing/design/, which the _redirects `/landing/* /`
// rule 301-redirects (it broke the mark images before this fix).
test('section 01 references the committed reticle marks (light + dark)', async () => {
  const { html } = await render();
  expect(html).toContain('/brand/mark.svg');
  expect(html).toContain('/brand/mark-dark.svg');
});

// ── 03 color: the five core swatches, hexes exposed as text (not color-only) ──
test('section 03 renders the five core swatches with their hexes as text', async () => {
  const { html } = await render();
  const cores = [
    ['paper', '#F4F5F2'],
    ['ink', '#181815'],
    ['clean', '#1FA85E'],
    ['mild', '#D89A2E'],
    ['heavy', '#C9402E'],
  ];
  for (const [name, hex] of cores) {
    expect(html, `${name} swatch name`).toContain(`sw-name">${name}<`);
    expect(html, `${name} hex shown as text`).toContain(`sw-hex">${hex}<`);
  }
  expect((html.match(/class="sw"/g) || []).length, 'exactly five swatch cards').toBe(5);
});

// ── 04 typography: three specimens, one per family ───────────────────────────
test('section 04 shows three type specimens, one per family', async () => {
  const { html } = await render();
  expect((html.match(/class="spec"/g) || []).length, 'three specimen cards').toBe(3);
  expect(html).toContain('Newsreader');
  expect(html).toContain('Libre Franklin');
  expect(html).toContain('JetBrains Mono');
});

// ── 05 voice: three tier voice samples, each in its tier text hue ────────────
test('section 05 shows three tier voice samples in their tier text colors', async () => {
  const { html } = await render();
  expect((html.match(/class="voice-s"/g) || []).length, 'three voice samples').toBe(3);
  expect(html).toContain('voice-tier" style="color:#0E6B3A">Clean<');
  expect(html).toContain('voice-tier" style="color:#78520A">Mild<');
  expect(html).toContain('voice-tier" style="color:#A83223">Heavy<');
});

// ── 06 the badge: three live badge examples + the markdown embed ─────────────
test('section 06 shows three live badge examples and the markdown embed', async () => {
  const { html } = await render();
  expect((html.match(/class="live-badge"/g) || []).length, 'three live badges').toBe(3);
  expect(html).toContain('A+ · 0'); // Clean
  expect(html).toContain('C · 24'); // Mild
  expect(html).toContain('D · 41'); // Heavy
  expect(html, 'badge image url').toMatch(/slop-detect\.com\/badge\/yourdomain\.com/);
  expect(html, 'score link url').toMatch(/slop-detect\.com\/score\/yourdomain\.com/);
});

// ── 07: do and don't ─────────────────────────────────────────────────────────
test('section 07 lists what to do and what not to', async () => {
  const { html } = await render();
  expect(html).toMatch(/<h3>Do<\/h3><ul class="b-list card-do">/);
  expect(html).toMatch(/<h3>Don’t<\/h3><ul class="b-list card-dont">/);
  // a line from each list
  expect(html).toContain('Show the product. Screenshot the real thing.');
  expect(html).toContain('Reach for the default font stack.');
});

// ════════════════════════════════════════════════════════════════════════════
// THE DOGFOOD SELF-CHECK — strictest of any surface. This page must score Clean.
// ════════════════════════════════════════════════════════════════════════════

test('dogfood: requests only the brand faces — no Inter / Geist / Space Grotesk', async () => {
  const { html } = await render();
  const fontsUrl = (html.match(/https:\/\/fonts\.googleapis\.com\/css2[^"]+/) || [''])[0];
  expect(fontsUrl).toContain('Newsreader');
  expect(fontsUrl).toContain('Libre+Franklin');
  expect(fontsUrl).toContain('JetBrains+Mono');
  expect(/Inter|Geist|Space\+Grotesk/.test(fontsUrl), 'no slop faces requested').toBe(false);
  // and no font-family declaration anywhere names a slop face
  expect(
    /font-family:[^;{}]*(Inter|Geist|Space Grotesk)/i.test(html),
    'no slop face in any font-family'
  ).toBe(false);
});

test('dogfood: no gradient text and no gradient surfaces (solid ink, flat fills)', async () => {
  const { html } = await render();
  expect(/background-clip:\s*text/i.test(html), 'no gradient text').toBe(false);
  expect(/-webkit-background-clip:\s*text/i.test(html), 'no gradient text').toBe(false);
  expect(/gradient\(/i.test(html), 'flat surfaces, no gradient layers').toBe(false);
});

test('dogfood: the page says there is no purple, and there is none', async () => {
  const { html } = await render();
  expect(html).toContain('There is no purple.');
  // every hex on the page, styles included: none is a purple
  const purple = [...html.matchAll(/#([0-9a-f]{6})\b/gi)].filter(([, hex]) => {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return b > g + 40 && r > g + 20;
  });
  // the code colour for keywords is the one exception, on the dark code block
  expect(new Set(purple.map((m) => m[0].toUpperCase()))).toEqual(new Set(['#C77DBB']));
  // the page's actual CTA (the scan submit) is ink going to green
  expect(html).toMatch(/\.scan-go:hover\{background:var\(--clean-text\)\}/);
});

test('dogfood: the live badge is the only element that carries a shadow', async () => {
  const { html } = await render();
  expect((html.match(/box-shadow/g) || []).length, 'exactly one shadow on the page').toBe(1);
  expect(html).toMatch(/\.live-badge\{[^}]*box-shadow:var\(--shadow-badge\)/);
});

test('the page wears the shared light editorial-instrument identity', async () => {
  const { html } = await render();
  const marks = [
    /Newsreader/,
    /Libre\+Franklin/,
    /JetBrains\+Mono/,
    /--clean:\s*#1FA85E/,
    /border-top:1\.5px solid #181815/,
    /color-scheme:\s*light/,
  ];
  for (const re of marks) expect(html).toMatch(re);
});

// ── functional parity: links /docs + the scan flow, keeps framing + manifesto ─
test('it links to /docs and the scan flow, and keeps the framing + manifesto', async () => {
  const { html } = await render();
  expect(html, 'docs link').toMatch(/href="https:\/\/slop-detect\.com\/docs"/);
  expect(html, 'scan flow GETs to /score').toMatch(/action="\/score"/);
  expect(html, 'the scan is a search landmark').toMatch(/role="search"/);
  expect(html, 'the manifesto').toContain('Empty is better than fake.');
  expect(html, 'the MNR-27 framing in the footer').toContain('A fingerprint, not a verdict.');
});

// ── a11y: landmarks, one h1, labelled sections ───────────────────────────────
test('a11y: a single h1, semantic landmarks, and labelled sections', async () => {
  const { html } = await render();
  expect((html.match(/<h1/g) || []).length, 'exactly one h1').toBe(1);
  expect(html).toContain('<main');
  expect(html).toMatch(/<nav[^>]*aria-label="Primary"/);
  for (const id of ['s01', 's02', 's03', 's04', 's05', 's06', 's07', 's08']) {
    expect(html, `${id} labelled`).toContain(`aria-labelledby="${id}"`);
    expect(html, `${id} heading`).toContain(`id="${id}"`);
  }
});

// ── copy axis 0: dry register, no buzzwords, no em-dash, no AI sparkle ────────
test('copy axis stays 0: no buzzwords, no em dash, no sparkle glyph (prose only)', async () => {
  const { html } = await render();
  // test prose, not the embedded stylesheet (CSS comments use box-drawing rules)
  const prose = html.replace(/<style>[\s\S]*?<\/style>/g, '');
  expect(
    /\b(seamless|leverage|comprehensive|cutting-edge|revolutionary|supercharge|unleash|game-?changing)\b/i.test(
      prose
    ),
    'no marketing buzzwords'
  ).toBe(false);
  expect(prose.includes('—'), 'no em dashes in copy').toBe(false);
  expect(prose.includes('✨'), 'no AI sparkle glyph').toBe(false);
});

// ── section 08: the downloadable asset kit (design parity) ───────────────────
test('the downloads section ships the asset kit + drop-in head snippet', async () => {
  const { html } = await render();
  expect(html, 'section 08 downloads present').toContain('id="downloads"');
  // every asset-kit file the section advertises is referenced
  for (const a of [
    '/brand/favicon.svg',
    '/brand/favicon-16.png',
    '/brand/favicon-32.png',
    '/brand/apple-touch-icon.png',
    '/brand/icon-192.png',
    '/brand/icon-512.png',
    '/brand/og-card.png',
    '/brand/mark.svg',
    '/brand/mark-dark.svg',
  ]) {
    expect(html, `${a} can be downloaded`).toContain(`href="${a}" download`);
    expect(existsSync(new URL(`../public${a}`, import.meta.url)), `${a} exists`).toBe(true);
  }
  // the drop-in <head> snippet wires the manifest
  expect(html, 'manifest in head snippet').toContain('/brand/site.webmanifest');
});

// ── regression: the mark must not use the redirected /landing/* path ──────────
test('brand marks load from /brand/, not the redirected /landing/design path', async () => {
  const { html } = await render();
  expect(html, 'no stale /landing/design mark path').not.toContain('/landing/design/mark');
  expect(html, 'mark served from /brand/').toContain('/brand/mark.svg');
});
