// Every page of our own website, scanned by our own detector. A tool that marks up other
// people's template design can't wear it: no design points, no writing points, nothing
// broken on a phone, and only the colors and typefaces of DESIGN.md. Then every page on
// every width of screen: nothing sticks out, and no name on a picture is cut or covered.
//
// Serves the real pages over loopback: the built ones from apps/web/public, the others from
// their handlers, with the example scan as the data they show.
//
// Gated behind RUN_GOLDEN=1 like the other Chromium tests (see golden.test.js).

/* global document, innerWidth: readonly */
import { test, expect, describe, beforeAll, afterAll, vi } from 'vitest';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scanUrl } from '../src/index.ts';
import { CARD_FONTS } from '../../../apps/web/functions/_card-fonts.ts';
import { slimResult } from '../../../apps/web/functions/_data.ts';
import { POSTS } from '../../../apps/web/functions/_posts.ts';
import { signSession } from '../../../apps/web/functions/_session.ts';
import {
  putWatch,
  recordScan,
  recordScanForWatch,
  saveResult,
  setListing,
} from '../../../apps/web/functions/_shared.ts';

const RUN = process.env.RUN_GOLDEN === '1';
const SITE = new URL('../../../apps/web/', import.meta.url);
const read = (path) => readFileSync(new URL(path, SITE), 'utf8');
const SECRET = 'only-for-this-test-0123456789';

// [address, the built file or the handler behind it]
const PAGES = [
  ['/', 'index.html'],
  ['/compare', 'compare/index.html'],
  ['/no-such-page', '404.html'],
  ['/docs', 'docs.tsx'],
  ['/leaderboard', 'leaderboard.tsx'],
  ['/directory', 'directory.tsx'],
  ['/directory?empty', 'directory.tsx'],
  ['/brand', 'brand.tsx'],
  ['/bot', 'bot.tsx'],
  ['/blog', 'blog.tsx'],
  ...POSTS.map((post) => [`/blog/${post.slug}`, 'blog/[slug].tsx', { slug: post.slug }]),
  ['/r/before1', 'r/[id].tsx', { id: 'before1' }],
  ['/r/gone1', 'r/[id].tsx', { id: 'gone1' }],
  ['/compare/before1/after1', 'compare/[a]/[b].tsx', { a: 'before1', b: 'after1' }],
  ['/score/listed.example', 'score/[domain].tsx', { domain: 'listed.example' }],
  ['/score/private.example', 'score/[domain].tsx', { domain: 'private.example' }],
  ['/score/new.example', 'score/[domain].tsx', { domain: 'new.example' }],
  ['/report/listed.example', 'report/[domain].tsx', { domain: 'listed.example' }],
  ['/dashboard', 'dashboard.tsx'],
  ['/dashboard?signed-in', 'dashboard.tsx'],
];

function makeKv() {
  const store = new Map();
  return {
    get: async (k) => store.get(k)?.value ?? null,
    getWithMetadata: async (k) => ({
      value: store.get(k)?.value ?? null,
      metadata: store.get(k)?.metadata ?? null,
    }),
    put: async (k, value, opts = {}) => void store.set(k, { value, metadata: opts.metadata }),
    delete: async (k) => void store.delete(k),
    list: async ({ prefix = '' } = {}) => ({
      keys: [...store.keys()]
        .filter((name) => name.startsWith(prefix))
        .sort()
        .map((name) => ({ name, metadata: store.get(name).metadata })),
      list_complete: true,
    }),
  };
}

// The example scan under three names: listed by its owner, private, and after the fixes.
async function fill(kv) {
  const { scan, outlines, after } = JSON.parse(read('specimen/specimen.json'));
  const at = (data, id, host, outline) =>
    slimResult({ ...data, url: `https://${host}/`, finalUrl: `https://${host}/` }, id, { outline });
  const fixed = { ...scan, ...after, patterns: [], evidence: [], adjustments: [] };
  const owner = { email: 'owner@listed.example', verified: true, createdAt: Date.now() };
  await putWatch(kv, { ...owner, domain: 'listed.example', listed: true });
  await putWatch(kv, { ...owner, domain: 'private.example', listed: false });
  for (const slim of [
    at(fixed, 'after1', 'listed.example', outlines.after),
    at(scan, 'before1', 'listed.example', outlines.before),
    at(scan, 'before2', 'private.example', outlines.before),
  ]) {
    await saveResult(kv, slim);
    await recordScan(kv, slim);
    await recordScanForWatch(kv, slim);
    if (slim.domain === 'listed.example') await setListing(kv, slim);
  }
}

let server;
let base;

beforeAll(async () => {
  if (!RUN) return;
  const RESULTS = makeKv();
  // The widest date there is, so that a line of text that is too long shows up on any day.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 8, 28, 20, 48) });
  await fill(RESULTS);
  vi.useRealTimers();
  const cookie = `_session=${await signSession('owner@listed.example', SECRET)}`;
  const types = { svg: 'image/svg+xml', png: 'image/png', js: 'text/javascript' };

  server = createServer(async (req, res) => {
    const url = new URL(req.url, base);
    const [, source, params = {}] = PAGES.find(([path]) => path === req.url) || [];
    const file = new URL(`public${url.pathname}`, SITE);
    if (source?.endsWith('.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(read(`public/${source}`));
    } else if (source) {
      const { onRequestGet } = await import(new URL(`functions/${source}`, SITE).href);
      const headers = url.search === '?signed-in' ? { cookie } : {};
      const env = { SESSION_SECRET: SECRET, RESULTS: url.search === '?empty' ? makeKv() : RESULTS };
      const page = await onRequestGet({ params, env, request: new Request(url, { headers }) });
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(await page.text());
    } else if (/\.\w+$/.test(url.pathname) && existsSync(file)) {
      const type = types[url.pathname.split('.').pop()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type }).end(readFileSync(file));
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => server?.close());

vi.setConfig({ maxConcurrency: 3 });

describe.concurrent('our own pages', () => {
  for (const [path] of PAGES) {
    test(`${path} has nothing to fix`, { skip: !RUN, timeout: 60_000 }, async () => {
      const r = await scanUrl(base + path, {
        axes: ['design', 'copy', 'craft'],
        designMd: read('public/DESIGN.md'),
        blockExternalNetwork: true,
      });
      const hits = (list) =>
        list.filter((p) => p.triggered && p.weight > 0).map((p) => `${p.name}: ${p.found}`);
      expect(r.blocked).toBeFalsy();
      expect(hits(r.patterns)).toEqual([]);
      expect(hits(r.axes.copy.patterns)).toEqual([]);
      expect(r.craft.checks.filter((c) => c.pass === false).map((c) => c.id)).toEqual([]);
      expect(r.system.drift).toEqual([]);
      expect([r.score, r.axes.copy.score, r.system.tier]).toEqual([0, 0, 'Aligned']);
    });
  }
});

// The narrowest and the widest screen, and both sides of every width where a layout changes.
const WIDTHS = [
  320, 390, 419, 420, 559, 640, 641, 680, 768, 900, 901, 1024, 1100, 1101, 1199, 1280, 1920,
];

// Runs in the page: what somebody would see go wrong when a layout runs out of room.
function faults() {
  const found = [];
  const box = (el) => el.getBoundingClientRect();
  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 0) {
    const out = [...document.querySelectorAll('body *')].filter(
      (el) => box(el).right > innerWidth && !el.closest('svg')
    );
    const last = out.at(-1); // the innermost one of the last group that sticks out
    found.push(`${wide}px wider than the screen: ${last?.outerHTML.slice(0, 90)}`);
  }
  for (const pic of document.querySelectorAll('.pic')) {
    const p = box(pic);
    const names = [...pic.querySelectorAll('.mk-tag')].filter((el) =>
      el.checkVisibility({ visibilityProperty: true })
    );
    names.forEach((name, i) => {
      const a = box(name);
      const out = Math.max(p.left - a.left, a.right - p.right, p.top - a.top, a.bottom - p.bottom);
      if (out > 1) found.push(`"${name.textContent}" is cut off by ${Math.round(out)}px`);
      for (const other of names.slice(i + 1)) {
        const b = box(other);
        const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (across > 1 && down > 1)
          found.push(`"${name.textContent}" lies on "${other.textContent}"`);
      }
    });
  }
  return found;
}

test('every page fits every screen', { skip: !RUN, timeout: 60_000 }, async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  // Our typefaces without the network: the copies that the share cards carry.
  await context.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) =>
      route.request().url().includes('fonts.googleapis.com/css')
        ? route.fulfill({ contentType: 'text/css', body: CARD_FONTS })
        : route.abort()
  );
  const wrong = [];
  const left = PAGES.map(([path]) => path);
  const visit = async () => {
    const page = await context.newPage();
    for (let path = left.shift(); path; path = left.shift()) {
      await page.goto(base + path);
      await page.evaluate(() => document.fonts.ready);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        for (const fault of await page.evaluate(faults))
          wrong.push(`${path} at ${width}: ${fault}`);
      }
    }
  };
  await Promise.all([visit(), visit(), visit()]);
  await browser.close();
  expect(wrong).toEqual([]);
});

test('every page there is a handler for is in the list', () => {
  const routes = import.meta.glob('../../../apps/web/functions/**/*.tsx', { query: '?raw' });
  const handlers = Object.keys(routes)
    .map((file) => file.split('/functions/')[1])
    .filter((file) => !/(^|\/)_|^api\//.test(file));
  const scanned = new Set(PAGES.map(([, source]) => source));
  expect(handlers.filter((file) => !scanned.has(file))).toEqual([]);
});
