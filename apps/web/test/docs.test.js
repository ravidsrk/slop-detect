// /docs (alias /methodology): how a scan works, every rule, and how to run it yourself.
//
// Two kinds of tests. The first half is about the page: contents, checks, tiers, code
// blocks, and that it follows the rules it describes. The second half checks what the docs
// say against the engine, the CLI, the Action and the routes, so a renamed flag or a
// changed limit fails here instead of misleading a reader. Both the page and docs.md are
// written from functions/_docs.ts, and static-pages.test.js keeps docs.md up to date.

import { existsSync, readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import * as core from '@slop-detect/core';
import {
  AEO_CHECKS,
  PRESETS,
  PATTERNS,
  COPY_PATTERNS,
  CRAFT_CHECKS,
  SYSTEM_CHECKS,
  DEFINITIONS_VERSION,
  GRADE_BANDS,
} from '@slop-detect/core';
import * as docs from '../functions/_docs.ts';
import { onRequestGet } from '../functions/docs.tsx';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const getReq = (url = 'https://slop-detect.com/docs') => ({ url });

async function render() {
  const res = await onRequestGet({ request: getReq() });
  return { res, html: await res.text() };
}

// The embedded stylesheet only (so anti-slop checks aren't fooled by prose that
// legitimately NAMES the tells — "gradient text", "Inter is in use", "purple CTAs").
function styleOf(html) {
  const m = html.match(/<style>([\s\S]*?)<\/style>/);
  return m ? m[1] : '';
}

// JSX escapes text children, so a label containing angle brackets (e.g. the AEO
// "Markdown twin served at <url>.md") renders escaped — match it the same way.
const htmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

test('responds 200 text/html with the canonical /docs link', async () => {
  const { res, html } = await render();
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Type')).toMatch(/text\/html/);
  expect(html.startsWith('<!doctype html>')).toBe(true);
  expect(html).toMatch(/rel="canonical" href="https:\/\/slop-detect\.com\/docs"/);
  expect(html).toMatch(/<title>How the scan works/);
});

// ── sidebar TOC: sticky nav landmark + in-page anchors ─────────────────────────
test('renders the sticky sidebar TOC as a nav landmark with 11 in-page anchors', async () => {
  const { html } = await render();
  expect(html).toMatch(/<nav class="toc" aria-label="On this page"/);
  expect(styleOf(html)).toMatch(/\.toc\{position:sticky/);
  // 11 anchored sections, each an in-page link.
  const links = html.match(/class="toc-link" href="#[a-z]+"/g) || [];
  expect(links.length).toBe(11);
  for (const id of ['axes', 'aeo', 'system', 'api', 'continuity', 'presets', 'ci', 'tiers']) {
    expect(html, `toc anchor #${id}`).toContain(`href="#${id}"`);
    expect(html, `section id ${id}`).toContain(`id="${id}"`);
  }
});

test('the sidebar meta block reflects the live engine counts + definitions version', async () => {
  const { html } = await render();
  const meta = /<p class="toc-meta">([^<]+)</.exec(html)[1];
  expect(meta).toContain(`version ${DEFINITIONS_VERSION}`);
  expect(meta.match(/\d+(?= [a-zA-Z])/g).map(Number)).toEqual(
    [PATTERNS, COPY_PATTERNS, CRAFT_CHECKS, SYSTEM_CHECKS, AEO_CHECKS].map((l) => l.length)
  );
});

// ── the five checks ────────────────────────────────────────────────────────────
test('renders the checks with their polarity', async () => {
  const { html } = await render();
  for (const axis of ['design slop', 'copy slop', 'system', 'AEO']) {
    expect(html, `axis ${axis}`).toContain(axis);
  }
  // Polarity is stated both ways (slop lower, system & AEO higher).
  expect(html).toContain('lower is better');
  expect(html).toContain('higher is better');
});

// ── the AI readability checks ──────────────────────────────────────────────────
test('renders every AEO check with weight + severity, from the engine', async () => {
  const { html } = await render();
  expect(AEO_CHECKS.length).toBeGreaterThan(0);
  for (const check of AEO_CHECKS) {
    expect(html, `aeo check ${check.id}`).toContain(htmlEsc(check.label));
  }
  // required + recommended severities both labelled.
  expect(html).toContain('required');
  expect(html).toContain('recommended');
  // the "eating our own cooking" green callout.
  expect(html).toMatch(/callout-green/);
  expect(html).toContain('eating our own cooking');
});

// ── tiers & grades reference ───────────────────────────────────────────────────
test('renders the tier reference: Clean 0-9 / Mild 10-27 / Heavy 28+ with tier-colored keys', async () => {
  const { html } = await render();
  expect(html).toMatch(/Clean[\s\S]*?score 0-9/);
  expect(html).toMatch(/Mild[\s\S]*?score 10-27/);
  expect(html).toMatch(/Heavy[\s\S]*?score 28\+/);
  // A small key in the tier's color beside its name. Not a colored top edge: that is
  // accent_stripe_2026, a habit we look for ourselves.
  for (const [tier, color] of [
    ['Clean', '#1FA85E'],
    ['Mild', '#D89A2E'],
    ['Heavy', '#C9402E'],
  ]) {
    expect(html).toMatch(new RegExp(`style="background:${color}"[^>]*></i>${tier}<`));
  }
  expect(html).not.toMatch(/border-top:2px solid #/);
  // grade letters come from the engine bands (A+ .. F all present).
  for (const g of GRADE_BANDS) expect(html, `grade ${g.grade}`).toContain(g.grade);
});

// ── code blocks ────────────────────────────────────────────────────────────────
test('renders dark code blocks with a language hint, scrollable not clipped', async () => {
  const { html } = await render();
  const blocks = html.match(/class="cb"/g) || [];
  expect(blocks.length).toBeGreaterThanOrEqual(7); // install, cli, curl, drift, js, mcp, ci
  // language hints (the a11y "language hint" the spec asks for).
  for (const lang of ['bash', 'json', 'yaml', 'javascript']) {
    expect(html, `lang hint ${lang}`).toContain(`>${lang}</span>`);
  }
  // the code surface scrolls rather than clips.
  expect(styleOf(html)).toMatch(/\.cb\{[^}]*overflow:auto/);
});

// ── presets + MCP + CI ─────────────────────────────────────────────────────────
test('reflects the live presets, the MCP config, and the CI action', async () => {
  const { html } = await render();
  for (const id of Object.keys(PRESETS)) {
    expect(html, `preset ${id}`).toContain(id);
  }
  expect(html).toContain('slop-detect-mcp');
  expect(html).toContain('scan_page');
  expect(html).toContain('ravidsrk/slop-detect/packages/action');
  expect(html).toContain('fail-under');
});

// ── the real API surface ───────────────────────────────────────────────────────
test('documents the real endpoints + the auth tiers', async () => {
  const { html } = await render();
  for (const path of ['/api/scan', '/api/aeo', '/api/patterns', '/api/watch']) {
    expect(html, `endpoint ${path}`).toContain(path);
  }
  expect(html).toContain('X-API-Key');
  expect(html).toMatch(/free.*10\/min/s);
});

// ── /compare fold + scan closer ────────────────────────────────────────────────
test('folds /compare and closes with the manifesto + a scan button', async () => {
  const { html } = await render();
  expect(html).toContain('/compare');
  expect(html).toContain('Empty is better than fake');
  expect(html).toMatch(/<form class="scan scan-hero"/); // the closer scan input
});

// ── nav active state + landmarks ───────────────────────────────────────────────
test('nav marks docs active and the page exposes semantic landmarks', async () => {
  const { html } = await render();
  expect(html).toMatch(/nav-link nav-link-active[^>]*>/);
  expect(html).toMatch(/aria-current="page"/);
  expect(html).toMatch(/<main id="main" class="doc-main">/);
  expect(html).toMatch(/<footer class="ft">/);
});

// ── responsive: the sidebar collapses at <=900px ───────────────────────────────
test('the sidebar collapses at <=900px (design "Responsive")', async () => {
  const style = styleOf(await render().then((r) => r.html));
  expect(style).toMatch(/@media\(max-width:900px\)/);
  // inside the breakpoint, the sticky sidebar goes static + full width.
  const block = style.slice(style.indexOf('@media(max-width:900px)'));
  expect(block).toMatch(/\.docs\{grid-template-columns:1fr/);
  expect(block).toMatch(/\.toc\{position:static/);
});

// ── anti-slop self-check: this page must itself score Clean ────────────────────
test('anti-slop self-check: no slop fonts, no gradient/background-clip text, no purple, flat surfaces', async () => {
  const { html } = await render();
  const style = styleOf(html);

  // No slop FONT FAMILIES used or requested (prose may name "Inter" as a tell).
  const fontDecls = style.match(/font-family:[^;}]*/g) || [];
  for (const decl of fontDecls) {
    expect(/Inter|Geist|Space Grotesk/.test(decl), `slop face in ${decl}`).toBe(false);
  }
  const fontLink = (html.match(/<link[^>]+fonts\.googleapis[^>]*>/g) || []).join(' ');
  expect(/Inter|Geist|Space\+Grotesk/.test(fontLink), 'no slop face requested').toBe(false);
  expect(html).toMatch(/Newsreader/);

  // No gradient layers, no gradient/background-clip text (solid ink only).
  expect(/gradient\(/i.test(style), 'flat surfaces, no css gradient').toBe(false);
  expect(/background-clip\s*:\s*text/i.test(style), 'no background-clip text').toBe(false);

  // No purple anywhere — not even the bounded avatar swatch (this page has none).
  expect(html.includes('#7A4D9A'), 'no purple').toBe(false);

  // Flat surfaces: the only shadow in the embedded sheet is the live-badge token.
  expect((style.match(/box-shadow/g) || []).length).toBe(1);
});

// ── what the docs say is true ──────────────────────────────────────────────────

test('every rule has its own address on the page, with its reason and its fix', async () => {
  const { html } = await render();
  const rules = [...PATTERNS, ...COPY_PATTERNS, ...CRAFT_CHECKS];
  for (const rule of rules) {
    const at = html.split(`id="rule-${rule.id}"`);
    expect(at.length, `one element for ${rule.id}`).toBe(2);
  }
  const shown = docs.RULE_GROUPS.flatMap((g) => [...g.scored, ...g.trial]);
  expect(shown.map((r) => r.id).sort()).toEqual(rules.map((r) => r.id).sort());
  for (const r of shown) {
    expect(r.points, r.id).toBe(rules.find((x) => x.id === r.id).weight);
    for (const part of ['name', 'why', 'fix']) expect(r[part], `${r.id} ${part}`).toMatch(/\w/);
    expect(r.name, `${r.id} has a plain name`).not.toBe(r.id);
  }
});

test('links inside the page, and links to it from other pages, lead somewhere', async () => {
  const { html } = await render();
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  const inside = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  expect(inside.length).toBeGreaterThan(80);
  for (const id of inside) expect(ids.has(id), `#${id}`).toBe(true);
  for (const file of [
    '../functions/_ui.tsx',
    '../functions/_result.tsx',
    '../public/index.html',
    '../public/index.md',
    '../public/compare/index.html',
  ]) {
    // `rule-${id}` is filled in later, from the catalogue the test above checks.
    for (const [, id] of read(file).matchAll(/\/docs#(?!rule-\$)([a-z][\w-]*)/g)) {
      expect(ids.has(id), `${file} links to /docs#${id}`).toBe(true);
    }
  }
});

test('the worked example adds up to the score it shows', async () => {
  const { html } = await render();
  const { habits, score, tier, grade } = docs.EXAMPLE;
  expect(habits.reduce((n, h) => n + h.points, 0)).toBe(score);
  expect(core.scoreToGrade(score)).toBe(grade);
  const band = docs.TIERS.find((t) => score >= t.min && score <= t.max);
  expect(band.tier).toBe(tier);
  for (const h of habits) expect(html).toContain(`<a href="#rule-${h.id}">${h.name}</a>`);
});

test('checks, rule sets and scales match the engine', () => {
  for (const check of docs.CHECKS) {
    expect(
      check.bands.reduce((a, b) => a + b, 0),
      check.name
    ).toBe(100);
  }
  const [design, writing] = docs.CHECKS;
  expect(docs.TIERS.map((t) => t.max - t.min + 1)).toEqual([
    design.bands[0],
    design.bands[1],
    design.bands[2] + 1, // 28 to 100, both included
  ]);
  // The writing check has its own limits: Clean below 8, Heavy from 20.
  expect(core.scoreCopy({}).tier).toBe('Clean');
  expect([writing.bands[0], writing.bands[0] + writing.bands[1]]).toEqual([8, 20]);
  expect(docs.RULE_SETS.map((s) => s.id)).toEqual(Object.values(PRESETS).map((p) => p.id));
  for (const set of docs.RULE_SETS) {
    const kept = core.applyPreset(PATTERNS, set.id).filter((p) => p.weight > 0);
    expect(set.rules, set.id).toBe(kept.length);
  }
});

test('the commands and options exist in the CLI, and the inputs in the Action', () => {
  const cli = read('../../../packages/cli/bin/slop.ts');
  for (const [option] of docs.OPTIONS) {
    expect(cli, option).toContain(`'${option.split(' ')[0]}'`);
  }
  for (const [command] of docs.COMMANDS.slice(1)) {
    expect(cli, command).toContain(`'${command.split(' ')[1]}'`);
  }
  const action = read('../../../action.yml');
  for (const [names] of docs.ACTION_INPUTS) {
    for (const name of names.split(', ')) {
      expect(action, name).toMatch(new RegExp(`^  ${name.split(':')[0]}:$`, 'm'));
    }
  }
  expect(docs.SNIPPETS.action.code).toContain(`slop-detect@v${core.SLOP_DETECT_VERSION}`);
});

test('the addresses exist, and the limits are the ones the API applies', () => {
  for (const [address] of [...docs.ENDPOINTS, ...docs.WATCH_ENDPOINTS]) {
    const [method, url] = address.split(' ');
    const path = url.split('?')[0];
    const file = ['ts', 'tsx']
      .map((ext) => `../functions${path === '/' ? '/index' : path}.${ext}`)
      .find((f) => existsSync(new URL(f, import.meta.url)));
    expect(file, address).toBeTruthy();
    const handler = method === 'POST' ? /onRequestPost/ : /onRequestGet|onRequest\b/;
    expect(read(file), address).toMatch(handler);
  }
  const middleware = read('../functions/api/_middleware.ts');
  const limit = Object.fromEntries(docs.LIMITS);
  const perMinute = Number(/SCAN_LIMIT_PER_MIN = (\d+)/.exec(middleware)[1]);
  expect(limit['No key, on this site']).toBe(`${perMinute}/min`);
  expect(limit['No key, from a script']).toBe(`${Math.max(2, Math.floor(perMinute / 2))}/min`);
  for (const plan of ['free', 'pro']) {
    const n = new RegExp(`${plan}: \\{ scanPerMin: (\\d+)`).exec(middleware);
    expect(n, `${plan} plan in the middleware`).toBeTruthy();
    expect(limit[`A ${plan} key`]).toBe(`${n[1]}/min`);
  }
});

test('the snippets can be pasted as they are', () => {
  for (const key of ['mcp', 'response', 'waiver']) {
    expect(() => JSON.parse(docs.SNIPPETS[key].code), key).not.toThrow();
  }
  const [, body] = /-d '(.+)'$/.exec(docs.SNIPPETS.scan.code);
  expect(Object.keys(JSON.parse(body))).toEqual(['url', 'axes']);
  const [, names] = /import \{([^}]+)\} from 'slop-detect-core'/.exec(docs.SNIPPETS.engine.code);
  for (const name of names.split(',')) expect(core[name.trim()], name).toBeTypeOf('function');
  const [waived] = Object.keys(JSON.parse(docs.SNIPPETS.waiver.code).waivers);
  expect(PATTERNS.some((p) => p.id === waived)).toBe(true);
});

test('docs.md has the same sections and the same sentences as the page', async () => {
  const { html } = await render();
  const md = read('../public/docs.md');
  const sections = docs.CONTENTS.flatMap((c) => c.items.map(([, label]) => label));
  expect(md.match(/^## .+$/gm).map((h) => h.slice(3))).toEqual(sections);
  expect([...html.matchAll(/<h2 class="h2" id="[a-z-]+-h">([^<]+)</g)].map((m) => m[1])).toEqual([
    ...sections,
    'See it on your own page',
  ]);
  const text = html
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
  for (const part of Object.values(docs.PROSE).flatMap((p) => Object.values(p))) {
    const plain = part.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/`/g, '');
    expect(text).toContain(plain);
  }
});

test('the page shows live drawings, not the old pictures of the pipeline', async () => {
  const { html } = await render();
  expect(html).not.toContain('/media/');
  expect(read('../public/docs.md')).not.toContain('/media/');
});
