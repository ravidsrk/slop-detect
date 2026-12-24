// Landing page (public/index.html) + brand-unification regression tests.
// The deep review found the page frozen at v0.5.1 with no conversion path —
// these assertions stop that class of drift from recurring.

import { test, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import {
  AEO_CHECKS,
  COPY_PATTERNS,
  CRAFT_CHECKS,
  PATTERNS,
  PRESETS,
  SYSTEM_CHECKS,
} from '@slop-detect/core';
import { onRequestGet as directoryGet } from '../functions/directory.tsx';
import { onRequestGet as leaderboardGet } from '../functions/leaderboard.tsx';
import { onRequestGet as reportGet } from '../functions/report/[domain].tsx';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

// ── staleness guards ─────────────────────────────────────────────────────────
test('landing page carries no stale version or definitions strings', () => {
  expect(html.includes('0.5.1'), 'JSON-LD softwareVersion must track releases').toBeFalsy();
  expect(html.includes('2026.08'), 'defs label must not lag DEFINITIONS_VERSION').toBeFalsy();
});

test('JSON-LD softwareVersion matches the released package version', () => {
  // Kills the drift class for good: the landing page can never again claim an
  // old version once package.json moves.
  const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
  expect(html, `landing must advertise v${pkg.version}`).toMatch(
    new RegExp(`"softwareVersion":\\s*"${pkg.version.replace(/\./g, '\\.')}"`)
  );
});

test('the dashboard is reachable from nav and footer', () => {
  expect(
    (html.match(/href="\/dashboard"/g) || []).length >= 2,
    'topbar + footer dashboard links'
  ).toBeTruthy();
});

test('landing page mentions the full current tool surface', () => {
  expect(
    html.includes('check_design_system'),
    'MCP tool list must include the system-axis tool'
  ).toBeTruthy();
  expect(html, 'the system axis must be presented').toMatch(/DESIGN\.md/);
});

// ── conversion bridge (§04) ──────────────────────────────────────────────────
test('the monitoring conversion section exists and posts to /api/watch', () => {
  expect(html, 'the #monitor section anchor').toMatch(/id="monitor"/);
  expect(html).toMatch(/id="watchForm"/);
  expect(html).toMatch(/id="watchDomain"/);
  expect(html).toMatch(/id="watchEmail"/);
  expect(html, 'system-axis opt-in checkbox').toMatch(/id="watchSystem"/);
  expect(html, 'directory opt-in checkbox').toMatch(/id="watchList"/);
  expect(html, 'form submits to the watch API').toMatch(/\/api\/watch/);
  expect(html, 'post-scan nudge into the funnel').toMatch(/monitorNudgeLink/);
});

test('the section is honest: double opt-in, privacy, free engine', () => {
  expect(html).toMatch(/[Dd]ouble opt-in/);
  expect(html, 'privacy policy linked').toMatch(/href="\/privacy\.md"/);
  expect(html, 'free-engine promise stated').toMatch(/MIT/);
});

test('monitor opt-ins are additive — an unchecked box never delists on resubmit', () => {
  // Regression (Bugbot #12): sending list:false/system:false on every submit
  // would delist a domain the owner had listed. Flags must only be SENT when checked.
  expect(
    /list:\s*\$\('watchList'\)\.checked/.test(html),
    'list must not be sent unconditionally'
  ).toBeFalsy();
  expect(
    /system:\s*\$\('watchSystem'\)\.checked/.test(html),
    'system must not be sent unconditionally'
  ).toBeFalsy();
  expect(html, 'list opt-in only when checked').toMatch(
    /watchList'\)\.checked \? \{ list: true \}/
  );
  expect(html, 'system opt-in only when checked').toMatch(
    /watchSystem'\)\.checked \? \{ system: true \}/
  );
});

test('exactly one domainOf helper (no shadowed duplicate)', () => {
  expect((html.match(/function domainOf/g) || []).length).toBe(1);
});

test('a result with no address of its own is shown in the page, and focus goes to it (T-20)', () => {
  // Presence pin for the browser-free unit job. The behavior itself is proven in a real
  // browser by cli/test/home-flow.test.js (RUN_GOLDEN). It replaced a fix-prompt dialog:
  // the prompt is part of the result now, so there is no focus trap to get wrong.
  expect(html).toMatch(/<div id="result"/);
  expect(html).not.toMatch(/role="dialog"/);
  expect(html, 'keyboard and screen-reader users land on the result').toMatch(
    /h1\.focus\(\{ preventScroll: true \}\)/
  );
  expect(html, 'the way back to the form').toMatch(/\$\('newScan'\)/);
});

test('the retired /landing stub stays cut: tombstone redirect, no shipped files (T-16)', () => {
  const redirects = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8');
  expect(redirects).toMatch(/^\/landing\/\* \/ 301$/m);
  expect(existsSync(new URL('../public/landing', import.meta.url))).toBe(false);
});

// ── agent-discovery files list the full tool surface ─────────────────────────
test('every agent-discovery surface advertises check_design_system', () => {
  const files = [
    '../public/.well-known/agent-card.json',
    '../public/.well-known/agent.json',
    '../public/.well-known/mcp/server-card.json',
    '../public/index.md',
  ];
  for (const f of files) {
    const txt = readFileSync(new URL(f, import.meta.url), 'utf8');
    expect(
      txt.includes('scan_page') && txt.includes('check_aeo'),
      `${f}: base tools present`
    ).toBeTruthy();
    expect(
      txt.includes('check_design_system'),
      `${f}: must list the system-axis tool`
    ).toBeTruthy();
  }
});

// ── navigation to the product surfaces ───────────────────────────────────────
test('nav/footer link the directory, leaderboard, monitor, and privacy', () => {
  expect(html).toMatch(/href="\/directory"/);
  expect(html).toMatch(/href="\/leaderboard"/);
  expect(html).toMatch(/href="#monitor"/);
  expect(html).toMatch(/href="\/privacy\.md"/);
});

// ── anti-slop: fonts stay system-distinct ────────────────────────────────────
test('the Google Fonts request loads only the brand faces (no Inter/Geist)', () => {
  const fontsUrl = (html.match(/https:\/\/fonts\.googleapis\.com\/css2[^"]+/) || [''])[0];
  expect(fontsUrl.includes('Newsreader'), 'serif display face present').toBeTruthy();
  expect(fontsUrl.includes('Libre+Franklin'), 'brand prose face present').toBeTruthy();
  expect(fontsUrl.includes('JetBrains+Mono'), 'brand mono face present').toBeTruthy();
  expect(/Inter|Geist|Space\+Grotesk/.test(fontsUrl), 'no slop faces requested').toBeFalsy();
});

// ── the page itself: scan first, then what you get, the score and the other checks ──────
test('the home page leads with the scan box and a marked-up example', () => {
  expect((html.match(/<h1\b/g) || []).length, 'one h1').toBe(1);
  expect(html, 'serif hero headline').toMatch(/class="display-hero"/);
  expect(html).toMatch(/Does your landing page look like everyone else’s\?/);
  expect(html, 'no impeccable-disable self-waiver').not.toMatch(/impeccable-disable/);
  expect(html, 'errors are announced under the field').toMatch(/id="status" role="alert"/);
  expect(html, 'the field points at them').toMatch(/id="url"[^>]*aria-describedby="status"/);
  // The example carries its content as text; only the drawing over it is hidden.
  const example = html.slice(html.indexOf('id="example"'), html.indexOf('id="result"'));
  expect(example).toMatch(/alt="An example landing page with \d+ habits marked: [^"]+"/);
  expect(example).toMatch(/class="ex-marks is-wide" aria-hidden="true"/);
  expect(example, 'and says that it is made up').toMatch(/We made this page up/);
});

test('every habit that costs points is listed with its price, read from the engine', () => {
  const rows = [
    ...html.matchAll(/<tr>\s*<th scope="row">([^<]+)<\/th>\s*<td>(\d+)<\/td>\s*<\/tr>/g),
  ];
  const scored = PATTERNS.filter((p) => p.weight > 0);
  expect(rows.length).toBe(scored.length);
  expect(rows.reduce((sum, r) => sum + Number(r[2]), 0)).toBe(
    scored.reduce((sum, p) => sum + p.weight, 0)
  );
  expect(html).toContain(`${PATTERNS.length - scored.length} more rules are on trial`);
  expect(html, 'the scale is honest about itself').toMatch(/uncalibrated beta/);
});

test('the four checks beside the score show their size and which way is better', () => {
  const table = html.slice(html.indexOf('<table class="checks">'));
  const cells = [...table.matchAll(/<td>(\d+)<\/td>\s*<td>(Lower|Higher) is better<\/td>/g)].map(
    (m) => [Number(m[1]), m[2]]
  );
  expect(cells).toEqual([
    [COPY_PATTERNS.length, 'Lower'],
    [CRAFT_CHECKS.length, 'Higher'],
    [SYSTEM_CHECKS.length, 'Higher'],
    [AEO_CHECKS.length, 'Higher'],
  ]);
});

test('the rebuilt landing dogfoods its own detector (no slop tells)', () => {
  // the font *tokens* resolve only to the brand faces — no slop face is ever set
  // as a font-family (prose mentions of the rejected reflex picks are fine).
  const fontDecls = (html.match(/--(?:serif|sans|mono):[^;]+/g) || []).join(' ');
  expect(fontDecls).toMatch(/Newsreader/);
  expect(fontDecls).toMatch(/Libre Franklin/);
  expect(fontDecls).toMatch(/JetBrains Mono/);
  expect(
    /Inter|Geist|Space Grotesk|Hanken|Martian/.test(fontDecls),
    'no slop face set as a font-family'
  ).toBeFalsy();
  // no gradient text or gradient surfaces, no background-clip text. Only styles count: the
  // page explains these very habits, so its text names them.
  const css = [
    ...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g),
    ...html.matchAll(/\sstyle="([^"]*)"/g),
  ]
    .map((m) => m[1])
    .join('\n');
  expect(css.length).toBeGreaterThan(1000);
  expect(
    /background-clip:\s*text|-webkit-background-clip/.test(css),
    'no gradient text'
  ).toBeFalsy();
  expect(/linear-gradient|radial-gradient/.test(css), 'flat surfaces only').toBeFalsy();
  // no VibeCode purple anywhere: #7A4D9A is a data-avatar swatch on other pages only.
  expect(/#7A4D9A/.test(html), 'no purple').toBeFalsy();
});

// ── brand unification: sub-pages share the landing identity ─────────────────
function makeKv(seed = {}) {
  const store = new Map(
    Object.entries(seed).map(([k, v]) => [k, typeof v === 'string' ? { value: v } : v])
  );
  return {
    async get(k) {
      return store.has(k) ? store.get(k).value : null;
    },
    async put(k, v, o = {}) {
      store.set(k, { value: v, metadata: o.metadata });
    },
    async delete(k) {
      store.delete(k);
    },
    async list({ prefix = '', limit = 1000 } = {}) {
      const keys = [...store.keys()]
        .filter((n) => n.startsWith(prefix))
        .slice(0, limit)
        .map((n) => ({ name: n, metadata: store.get(n).metadata }));
      return { keys, list_complete: true };
    },
  };
}

// The shared light editorial-instrument identity: the three new faces (loaded by
// BRAND_FONTS_HEAD), the green verdict accent token, and the signature 1.5px ink
// section-ledger rule (both in BRAND_CSS). Every server-rendered page embeds these,
// so /directory, /leaderboard, /report must all carry them.
const BRAND_MARKS = [
  /Newsreader/,
  /Libre\+Franklin/,
  /JetBrains\+Mono/,
  /--clean:\s*#1FA85E/,
  /border-top:1\.5px solid #181815/,
];

test('/directory wears the landing brand (fonts, accent, registration mark)', async () => {
  const res = await directoryGet({
    request: { url: 'https://slop-detect.com/directory' },
    env: { RESULTS: makeKv() },
  });
  const out = await res.text();
  for (const re of BRAND_MARKS) expect(out).toMatch(re);
});

test('/leaderboard wears the landing brand', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => new Response('nope', { status: 404 });
  try {
    const res = await leaderboardGet({ request: { url: 'https://slop-detect.com/leaderboard' } });
    const out = await res.text();
    for (const re of BRAND_MARKS) expect(out).toMatch(re);
    expect(out, 'leaderboard CTA routes into the monitoring funnel').toMatch(/#monitor/);
  } finally {
    globalThis.fetch = orig;
  }
});

test('/report wears the landing brand and keeps its print stylesheet', async () => {
  const res = await reportGet({
    params: { domain: 'example.com' },
    request: { url: 'https://slop-detect.com/report/example.com' },
    env: { RESULTS: makeKv() },
  });
  const out = await res.text();
  for (const re of BRAND_MARKS) expect(out).toMatch(re);
  expect(out).toMatch(/@media print/);
});

// ── scan field never doubles the static "https://" prefix ──────────────────────
// The hero field renders a decorative "https://" prefix, so any value placed into
// it must be a bare host. Regression for the chip + ?url= prefill double-scheme bug
// ("https:// https://news.ycombinator.com"). The API re-adds https:// for bare hosts.
test('programmatic scan-field values are stripped of their scheme', () => {
  expect(/function stripScheme\(/.test(html), 'stripScheme helper present').toBeTruthy();
  // Every programmatic set routes through stripScheme...
  expect(
    /urlInput\.value = stripScheme\(b\.dataset\.url\)/.test(html),
    'chip click strips the scheme'
  ).toBeTruthy();
  expect(
    /urlInput\.value = stripScheme\(q\)/.test(html),
    'deep-link prefill strips the scheme'
  ).toBeTruthy();
  // ...and no raw scheme-bearing assignment survives.
  expect(
    /urlInput\.value\s*=\s*b\.dataset\.url\b/.test(html),
    'no raw chip URL assignment'
  ).toBeFalsy();
  expect(/urlInput\.value\s*=\s*q\b/.test(html), 'no raw query-param assignment').toBeFalsy();
  // The helper strips only a leading scheme (anchored, case-insensitive), nothing else.
  expect(/replace\(\/\^https\?:\\\/\\\/\/i, ''\)/.test(html), 'anchored scheme strip').toBeTruthy();
});

// ── scan lands on the full Result page (design flow: Landing -> Result) ───────
// A completed scan navigates to its permalink /r/<id> (the rich Result page),
// rather than only rendering a compact card inline on the landing page.
test('a completed scan navigates to the full /r/<id> result page', () => {
  expect(
    /window\.location\.href = '\/r\/' \+ encodeURIComponent\(data\.id\)/.test(html),
    'scan success navigates to the permalink result page'
  ).toBeTruthy();
  // the inline render stays as the fallback when there is no shareable id or private mode
  expect(
    /render\(data, Date\.now\(\) - t0, aeoData\)/.test(html),
    'inline render fallback kept'
  ).toBeTruthy();
});

// ── scan options ──────────────────────────────────────────────────────────────
test('the scan options cover every check, private mode and the rule sets', () => {
  expect(html, 'writing').toMatch(/id="optCopy"/);
  expect(html, 'usability basics').toMatch(/id="optCraft"/);
  expect(html, 'DESIGN.md').toMatch(/id="optSystem"/);
  expect(html, 'AI readability').toMatch(/id="optAeo"/);
  expect(html, 'private scan').toMatch(/id="optPrivate"/);
  const sets = [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  expect(sets).toEqual(['full', ...Object.keys(PRESETS).filter((id) => id !== 'full')]);
});
