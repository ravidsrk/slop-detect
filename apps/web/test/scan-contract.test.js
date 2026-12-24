// Contract-shape tests for POST /api/scan (parity-spec Optional task 17).
//
// /api/scan is the one engine seam the floor flags as untested (old-product-
// inventory "Direct-test gaps"): it hard-requires a Cloudflare BROWSER binding,
// so it never ran under vitest. We don't need a real Chromium to lock the
// response CONTRACT, though — the handler funnels all browser I/O through
// `puppeteer.launch(env.BROWSER)` → `page.evaluate(pageScript)`, which returns a
// plain `data` object the Worker then scores. So we mock `@cloudflare/puppeteer`,
// inject the page-eval result, and assert:
//   - the success contract: score/tier/grade/verdict + per-pattern triggered/
//     clean breakdown with weights and evidence, plus the multi-axis shape (MNR-1)
//   - the error contract: 400 (bad JSON / bad URL / blocked redirect),
//     422 (a page that doesn't open, blocks us or is dead, with a hint), 500 (our own
//     failure) (MNR-3)

import { readFileSync, readdirSync } from 'node:fs';
import { test, expect, vi, beforeEach } from 'vitest';
import { explainFailure, onRequestPost } from '../functions/api/scan.ts';
import * as shared from '../functions/_shared.ts';

// Shared, mutable mock state. vi.hoisted runs before the vi.mock factory and the
// scan.ts import, so the factory can close over it and each test can drive the
// fake browser by mutating these fields in beforeEach / inline.
const mock = vi.hoisted(() => ({
  pageData: null, // resolved value of page.evaluate(pageScript)
  gotoResponseUrl: 'https://acme.example.com/', // navigation response URL (SSRF boundary)
  launchError: null, // if set, puppeteer.launch throws (binding/runtime failure)
  gotoError: null, // if set, page.goto throws (navigation failure)
  gotoNullish: false, // if set, page.goto rejects with undefined (binding-level failure)
  outline: null, // what the page map script returns; every other script gets pageData
  evalError: null, // if set, page.evaluate throws (page crashed)
  frozen: null, // if set, page.evaluate never answers; closing the browser rejects it
  screenshotError: null, // if set, page.screenshot throws (handled, non-fatal)
  idleSessionId: null, // when set, acquireBrowser should connect instead of launch
  pageCloseCount: 0, // page.close() calls — tabs must not leak into reused sessions
  launchCount: 0, // browser launches — the result cache must skip repeat scans
}));

function makeMockBrowser() {
  return {
    version: async () => 'HeadlessChrome/131.0.0.0',
    newPage: async () => ({
      setViewport: async () => {},
      setUserAgent: async () => {},
      goto: async () => {
        if (mock.gotoNullish) throw undefined;
        if (mock.gotoError) throw mock.gotoError;
        return { url: () => mock.gotoResponseUrl };
      },
      waitForNetworkIdle: async () => {},
      evaluate: async (script) => {
        if (mock.evalError) throw mock.evalError;
        if (mock.frozen) return new Promise((_, reject) => (mock.frozen.end = reject));
        if (mock.outline && String(script).startsWith('(async function (spots')) {
          return mock.outline;
        }
        return mock.pageData;
      },
      screenshot: async () => {
        if (mock.screenshotError) throw mock.screenshotError;
        return Buffer.from('fake-jpeg-bytes');
      },
      close: async () => {
        mock.pageCloseCount++;
      },
    }),
    disconnect: async () => {},
    close: async () => {
      mock.frozen?.end?.(new Error('Protocol error (Runtime.callFunctionOn): Target closed'));
    },
  };
}

vi.mock('@cloudflare/puppeteer', () => ({
  default: {
    sessions: async () => {
      if (!mock.idleSessionId) return [];
      return [{ sessionId: mock.idleSessionId, startTime: Date.now() }];
    },
    connect: async () => makeMockBrowser(),
    launch: async () => {
      mock.launchCount++;
      if (mock.launchError) throw mock.launchError;
      return makeMockBrowser();
    },
  },
}));

// vi.mock is hoisted above the imports, so scan.ts binds to the fake module, never
// the real @cloudflare/puppeteer (which can't load off the Workers runtime).

// In-memory KV that matches the binding surface the handler touches
// (get/put/delete/list), mirroring test/score.test.js.
function makeKv(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    async get(k) {
      return store.has(k) ? store.get(k) : null;
    },
    async put(k, v) {
      store.set(k, v);
    },
    async delete(k) {
      store.delete(k);
    },
    async list({ prefix = '', limit = 1000 } = {}) {
      const keys = [...store.keys()]
        .filter((k) => k.startsWith(prefix))
        .slice(0, limit)
        .map((name) => ({ name }));
      return { keys, list_complete: true };
    },
  };
}

// A realistic "page rendered fine" eval payload. Five signals carry evidence
// (>= 4 keeps detectBlocked from flagging it as a dead page) and three trip
// triggered:true so we exercise the scored path. Pattern ids are real
// (@slop-detect/core PATTERNS) so applyPreset/scorePatterns score them.
function healthyPageData(over = {}) {
  return {
    title: 'Acme — the AI-native platform',
    url: 'https://acme.example.com/',
    viewport: { w: 1280, h: 800 },
    docHeight: 4200,
    h1Text: 'Build faster with Acme',
    h1Font: 'Inter, sans-serif',
    visibleCount: 140,
    signals: {
      slop_fonts: {
        triggered: true,
        heroIsSlop: true,
        slopCount: 30,
        total: 42,
        ratio: 0.714,
        heroFam: 'Inter, sans-serif',
      },
      purple_accent: { triggered: true, hits: 11, sampled: 42 },
      gradient_text: { triggered: false, count: 0 },
      centered_hero: { triggered: false, centered: false, wide: false },
      all_caps_labels: { triggered: true, count: 6, total: 20 },
    },
    textContext: {
      text: 'Acme is the AI-native platform built for modern teams. '.repeat(18),
      headings: ['Build faster with Acme', 'Why teams choose Acme', 'Pricing'],
      paragraphs: ['Acme is the AI-native platform built for modern teams.'],
      wordCount: 162,
      proseWordCount: 162,
    },
    systemContext: null,
    ...over,
  };
}

const TIERS = ['Clean', 'Mild', 'Heavy'];

function postReq(body, { url = 'https://slop-detect.com/api/scan', headers = {} } = {}) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    url,
    headers: { get: (k) => (h.has(k.toLowerCase()) ? h.get(k.toLowerCase()) : null) },
    json: async () => body,
  };
}

beforeEach(() => {
  mock.pageData = healthyPageData();
  mock.gotoResponseUrl = 'https://acme.example.com/';
  mock.launchError = null;
  mock.gotoError = null;
  mock.gotoNullish = false;
  mock.outline = null;
  mock.evalError = null;
  mock.frozen = null;
  mock.screenshotError = null;
  mock.idleSessionId = null;
  mock.pageCloseCount = 0;
  mock.launchCount = 0;
});

// ── Success contract (MNR-1) ────────────────────────────────────────────────

test('a healthy scan returns the design-axis scoring contract', async () => {
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} }, // no RESULTS → persistence skipped; pure scoring shape
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Type')).toBe('application/json');
  const r = await res.json();

  // Echoed request + page identity (normalized parsed.href from validateScanUrl, #372).
  expect(r.url).toBe('https://acme.example.com/');
  expect(r.finalUrl).toBe('https://acme.example.com/');
  expect(r.title).toBe('Acme — the AI-native platform');
  expect(r.h1).toBe('Build faster with Acme');
  expect(r.h1Font).toBe('Inter, sans-serif');

  // The scoring headline (MNR-1: 0-100 score, tier, letter grade, verdict line).
  expect(typeof r.score).toBe('number');
  expect(r.score).toBeGreaterThanOrEqual(8); // slop_fonts alone weighs 8
  expect(r.score).toBeLessThanOrEqual(100);
  expect(TIERS).toContain(r.tier);
  expect(typeof r.grade).toBe('string');
  expect(r.grade.length).toBeGreaterThan(0);
  expect(typeof r.verdict).toBe('string');
  expect(r.verdict.length).toBeGreaterThan(0);
  expect(r.definitionsVersion).toBeTruthy();
  expect(r.browserVersion).toBe('HeadlessChrome/131.0.0.0');
  expect(r.patternsErrored).toBe(0);

  // Preset defaults to "full"; navMs is reported; no screenshot unless requested.
  expect(r.preset).toBe('full');
  expect(typeof r.navMs).toBe('number');
  expect(r.screenshot).toBeNull();

  // Per-pattern triggered/clean breakdown with weights + evidence (MNR-1).
  expect(Array.isArray(r.patterns)).toBe(true);
  expect(r.patterns.length).toBe(r.patternsTotal);
  for (const p of r.patterns) {
    expect(typeof p.id).toBe('string');
    expect(typeof p.label).toBe('string');
    expect(typeof p.weight).toBe('number');
    expect(typeof p.triggered).toBe('boolean');
    expect(p.evidence).toBeTypeOf('object');
  }
  // patternsFlagged matches the count of triggered rows we injected (3).
  const flagged = r.patterns.filter((p) => p.triggered);
  expect(r.patternsFlagged).toBe(flagged.length);
  expect(r.patternsFlagged).toBe(3);
  const fonts = r.patterns.find((p) => p.id === 'slop_fonts');
  expect(fonts.triggered).toBe(true);
  expect(fonts.evidence.heroIsSlop).toBe(true);
});

test('a scan of a watched domain refreshes its watch (sweep→scan boundary, T-15)', async () => {
  // Pins the production side of the monitor-flow stub: the real scan handler
  // calls recordScanForWatch, so the sweep's internal re-scan genuinely moves
  // watch state (the stub in monitor-flow.test.js only replays this effect).
  const kv = makeKv();
  await shared.putWatch(kv, {
    domain: 'acme.example.com',
    email: 'o@x.io',
    verified: true,
    regressed: false,
    notified: false,
  });
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {}, RESULTS: kv },
  });
  expect(res.status).toBe(200);
  const r = await res.json();
  expect(r.monitoring).toBeTruthy();
  const w = await shared.getWatch(kv, 'acme.example.com');
  expect(w.lastScore).toBe(r.score);
  expect(w.baselineScore).toBe(r.score);
});

test('axes:[design,copy] adds the multi-axis shape + unified headline', async () => {
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', axes: ['design', 'copy'] }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(200);
  const r = await res.json();

  expect(r.axes).toBeTypeOf('object');
  // Design axis summary carries the same scored patterns.
  expect(r.axes.design.axis).toBe('design');
  expect(r.axes.design.score).toBe(r.score);
  expect(r.axes.design.tier).toBe(r.tier);
  expect(Array.isArray(r.axes.design.patterns)).toBe(true);
  // Copy axis ran (proseWordCount 162 meets the 150-word gate → not thin).
  expect(r.axes.copy.axis).toBe('copy');
  expect(typeof r.axes.copy.score).toBe('number');
  expect(TIERS).toContain(r.axes.copy.tier);
  expect(typeof r.axes.copy.grade).toBe('string');
  expect(typeof r.axes.copy.patternsFlagged).toBe('number');
  expect(Array.isArray(r.axes.copy.patterns)).toBe(true);
  expect(r.axes.copy.thin).toBe(false);

  // Unified roll-up (combineAxes): max of axis scores, clamped, with the list of
  // axes that were scored.
  expect(typeof r.unifiedScore).toBe('number');
  expect(r.unifiedScore).toBeLessThanOrEqual(100);
  expect(TIERS).toContain(r.unifiedTier);
  expect(typeof r.unifiedGrade).toBe('string');
  expect(r.axesScored).toEqual(['design', 'copy']);
});

test('patternsErrored surfaces extractor failures in the API response', async () => {
  mock.pageData = healthyPageData({
    signals: {
      ...healthyPageData().signals,
      purple_accent: { triggered: false, error: 'ctx.isPurple is not a function' },
    },
  });
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(200);
  const r = await res.json();
  expect(r.patternsErrored).toBe(1);
});

test('the design axis is the default when no axes are requested', async () => {
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  const r = await res.json();
  // Backward-compatible default: copy axis is NOT run, so no axes/unified keys.
  expect(r.axes).toBeUndefined();
  expect(r.unifiedScore).toBeUndefined();
});

test('share persistence mints an id + permalink and writes the KV snapshot', async () => {
  const kv = makeKv();
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {}, RESULTS: kv },
  });
  expect(res.status).toBe(200);
  const r = await res.json();

  expect(typeof r.id).toBe('string');
  expect(r.id.length).toBeGreaterThan(0);
  expect(r.resultUrl).toBe(`https://slop-detect.com/r/${r.id}`);
  // The slim snapshot landed under r:<id> and the domain pointer under d:<domain>.
  expect(kv.store.has(`r:${r.id}`)).toBe(true);
  expect(kv.store.has('d:acme.example.com')).toBe(true);
  const slim = JSON.parse(kv.store.get(`r:${r.id}`));
  expect(slim.score).toBe(r.score);
  expect(slim.tier).toBe(r.tier);
  expect(Array.isArray(slim.triggered)).toBe(true);
  expect(slim.triggered.length).toBe(r.patternsFlagged);
});

test('share:false opts out of persistence (no id, no KV writes)', async () => {
  const kv = makeKv();
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', share: false }),
    env: { BROWSER: {}, RESULTS: kv },
  });
  const r = await res.json();
  expect(r.id).toBeUndefined();
  expect(r.resultUrl).toBeUndefined();
  expect(kv.store.size).toBe(0);
});

test('screenshot:true returns a base64 jpeg data URL', async () => {
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', screenshot: true }),
    env: { BROWSER: {} },
  });
  const r = await res.json();
  expect(typeof r.screenshot).toBe('string');
  expect(r.screenshot.startsWith('data:image/jpeg;base64,')).toBe(true);
});

// ── Error contract (MNR-3 + the documented 400/422/500/503 states) ───────────

// ── The picture for the person who scanned ──────────────────────────────────

const PAGE_MAP = {
  width: 1280,
  height: 4200,
  base: 9,
  blocks: [[100, 100, 600, 60, 'h', 1]],
};

test('picture: true returns the outline and the picture, and stores only the outline', async () => {
  mock.outline = PAGE_MAP;
  const kv = makeKv();
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', picture: true }),
    env: { BROWSER: {}, RESULTS: kv },
  });
  const r = await res.json();
  expect(r.outline.blocks).toHaveLength(1);
  expect(r.picture.length).toBeGreaterThan(0);
  for (const part of r.picture) expect(part.src).toMatch(/^data:image\/jpeg;base64,/);
  expect(r.unsaved, 'it was saved, so there is a page to open').toBeUndefined();

  const stored = [...kv.store.values()].map(String);
  expect(JSON.parse(kv.store.get(`r:${r.id}`)).page.blocks).toHaveLength(1);
  expect(stored.filter((v) => /data:image|"picture"|"unsaved"/.test(v))).toEqual([]);

  // The next person gets the saved result, and nothing of the picture.
  const again = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', picture: true }),
    env: { BROWSER: {}, RESULTS: kv },
  });
  const cached = await again.json();
  expect([cached.cached, cached.id]).toEqual([true, r.id]);
  expect(cached.picture).toBeUndefined();
});

test('a private scan comes back finished, because it has no page of its own', async () => {
  mock.outline = PAGE_MAP;
  const kv = makeKv();
  const ask = async (body) => {
    const request = postReq({ url: 'https://acme.example.com', share: false, ...body });
    return (await onRequestPost({ request, env: { BROWSER: {}, RESULTS: kv } })).json();
  };
  const r = await ask({ picture: true });
  expect(r.id).toBeUndefined();
  expect(r.unsaved.html).toContain('acme.example.com');
  expect(r.unsaved.html).toContain(`>${r.score}<small>/100</small>`);
  expect(() => new Function(r.unsaved.script)).not.toThrow();
  expect(r.picture.length).toBeGreaterThan(0);
  expect(
    [...kv.store.keys()].filter((k) => /^(r|d|h|scancache):/.test(k)),
    'nothing is kept'
  ).toEqual([]);

  const plain = await ask({});
  for (const extra of ['outline', 'picture', 'unsaved'])
    expect(plain[extra], extra).toBeUndefined();
});

test('a result that could not be saved is shown in place, and never handed to the next person', async () => {
  mock.outline = PAGE_MAP;
  const kv = makeKv();
  const { put } = kv;
  const ask = async () => {
    const request = postReq({ url: 'https://acme.example.com', picture: true });
    return (await onRequestPost({ request, env: { BROWSER: {}, RESULTS: kv } })).json();
  };
  kv.put = async (k, v) => {
    if (k.startsWith('r:')) throw new Error('KV is down');
    return put(k, v);
  };
  const first = await ask();
  expect([first.id, typeof first.unsaved.html]).toEqual([undefined, 'string']);

  // The same page again, once storage works: a scan of its own, with a page to open.
  kv.put = put;
  const second = await ask();
  expect(second.cached).toBeUndefined();
  expect(kv.store.has(`r:${second.id}`)).toBe(true);
});

test('500 when the BROWSER binding is missing', async () => {
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: {}, // no BROWSER binding
  });
  expect(res.status).toBe(500);
  const r = await res.json();
  expect(r.error).toMatch(/BROWSER binding/);
});

test('400 on an unparseable JSON body', async () => {
  const res = await onRequestPost({
    request: {
      url: 'https://slop-detect.com/api/scan',
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    },
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(400);
  const r = await res.json();
  expect(r.error).toBe('Invalid JSON body');
});

test('400 on a missing url', async () => {
  const res = await onRequestPost({
    request: postReq({}),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(400);
  const r = await res.json();
  expect(r.error).toMatch(/url is required/);
});

// ── Request IDs in error bodies (G-04 / T-22) ────────────────────────────────

test('error bodies carry the forwarded x-request-id', async () => {
  const res = await onRequestPost({
    request: postReq({}, { headers: { 'x-request-id': 'trace-me-1' } }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(400);
  const r = await res.json();
  expect(r.requestId).toBe('trace-me-1');
});

test('error bodies carry a generated requestId when none was forwarded', async () => {
  const res = await onRequestPost({
    request: postReq({}),
    env: { BROWSER: {} },
  });
  const r = await res.json();
  expect(typeof r.requestId).toBe('string');
  expect(r.requestId.length).toBeGreaterThan(0);
});

test('a failed scan carries the forwarded x-request-id', async () => {
  mock.gotoError = new Error('Navigation timeout of 25000 ms exceeded');
  const res = await onRequestPost({
    request: postReq(
      { url: 'https://acme.example.com' },
      { headers: { 'x-request-id': 'trace-failed' } }
    ),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(422);
  const r = await res.json();
  expect(r.requestId).toBe('trace-failed');
});

test('a successful scan bumps status + tier + navMs in one write (single-writer)', async () => {
  const store = new Map();
  const opsKv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => {
      store.set(k, v);
    },
    delete: async (k) => {
      store.delete(k);
    },
    list: async () => ({ keys: [] }),
  };
  const pending = [];
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {}, RESULTS: opsKv },
    waitUntil: (p) => pending.push(p),
  });
  expect(res.status).toBe(200);
  const r = await res.json();
  await Promise.all(pending);
  const key = `stats:ops:${new Date().toISOString().slice(0, 10)}`;
  const blob = JSON.parse(store.get(key));
  // Single write carries req + status + detail (middleware skips scan routes).
  expect(blob.routes.scan.req).toBe(1);
  expect(blob.routes.scan.byStatus).toEqual({ 200: 1 });
  expect(blob.routes.scan.tiers[r.tier]).toBe(1);
  expect(Object.values(blob.routes.scan.navMs).reduce((a, b) => a + b, 0)).toBe(1);
});

test('BROWSER-missing 500 bumps status, but not for share:false', async () => {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => {
      store.set(k, v);
    },
  };
  const pending = [];
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { RESULTS: kv },
    waitUntil: (p) => pending.push(p),
  });
  expect(res.status).toBe(500);
  const res2 = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', share: false }),
    env: { RESULTS: kv },
    waitUntil: (p) => pending.push(p),
  });
  expect(res2.status).toBe(500);
  await Promise.all(pending);
  const blob = JSON.parse(store.get(`stats:ops:${new Date().toISOString().slice(0, 10)}`));
  expect(blob.routes.scan.req).toBe(1);
  expect(blob.routes.scan.byStatus).toEqual({ 500: 1 });
});

test('early scan errors bump status (single-writer covers every return path)', async () => {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => {
      store.set(k, v);
    },
  };
  const pending = [];
  const res = await onRequestPost({
    request: postReq({}),
    env: { BROWSER: {}, RESULTS: kv },
    waitUntil: (p) => pending.push(p),
  });
  expect(res.status).toBe(400);
  await Promise.all(pending);
  const blob = JSON.parse(store.get(`stats:ops:${new Date().toISOString().slice(0, 10)}`));
  expect(blob.routes.scan.req).toBe(1);
  expect(blob.routes.scan.byStatus).toEqual({ 400: 1 });
});

test('the report log line of a failed scan carries the requestId', async () => {
  mock.gotoError = new Error('boom');
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  let lines;
  try {
    await onRequestPost({
      request: postReq(
        { url: 'https://acme.example.com' },
        { headers: { 'x-request-id': 'trace-log-1' } }
      ),
      env: { BROWSER: {} },
    });
    // Capture before restore: mockRestore clears call history.
    lines = spy.mock.calls.map((c) => c.join(' '));
  } finally {
    spy.mockRestore();
  }
  expect(lines.some((l) => l.includes('trace-log-1'))).toBe(true);
});

test('400 on a non-http(s) scheme (SSRF surface)', async () => {
  const res = await onRequestPost({
    request: postReq({ url: 'file:///etc/passwd' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(400);
  const r = await res.json();
  expect(r.error).toMatch(/http\(s\)/);
});

test('400 blocked_redirect when navigation response lands on a private host', async () => {
  // Pre-flight passes (public host requested), but the navigation response URL
  // is cloud metadata — refuse before handing back title/h1/text/screenshot.
  mock.gotoResponseUrl = 'http://169.254.169.254/';
  mock.pageData = healthyPageData({ url: 'https://acme.example.com/' });
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(400);
  const r = await res.json();
  expect(r.code).toBe('blocked_redirect');
  expect(r.finalUrl).toBe('http://169.254.169.254/');
});

test('apex→www redirect scans normally (same site, not "private/internal")', async () => {
  mock.gotoResponseUrl = 'https://www.acme.example.com/';
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(200);
  const r = await res.json();
  expect(r.finalUrl).toBe('https://www.acme.example.com/');
  expect(typeof r.score).toBe('number');
  expect(mock.pageCloseCount).toBe(1); // tab closed before session release
});

test("a same-site redirect still updates the REQUESTED domain's watch (finalUrl preserved)", async () => {
  // Watch lives under the requested apex; the page lands on app.<apex>.
  const kv = makeKv({
    'w:acme.example.com': JSON.stringify({
      domain: 'acme.example.com',
      email: 'o@acme.example.com',
      verified: true,
      baselineScore: 0,
      baselineGrade: 'A',
      baselineTier: 'Clean',
      lastScore: 0,
      lastTier: 'Clean',
      regressed: false,
      notified: false,
    }),
  });
  mock.gotoResponseUrl = 'https://app.acme.example.com/';
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', refresh: true }),
    env: { BROWSER: {}, RESULTS: kv },
  });
  expect(res.status).toBe(200);
  const r = await res.json();
  expect(r.finalUrl).toBe('https://app.acme.example.com/');
  expect(r.monitoring && r.monitoring.watched).toBe(true);
  const w = JSON.parse(kv.store.get('w:acme.example.com'));
  expect(w.lastId).toBe(r.id);
  expect(w.lastScore).toBe(r.score);
  expect(kv.store.has('h:acme.example.com'), 'history appended to the watched domain').toBe(true);
  // The persisted result itself still records the final host.
  const saved = JSON.parse(kv.store.get(`r:${r.id}`));
  expect(saved.finalUrl).toBe('https://app.acme.example.com/');
  expect(saved.domain).toBe('app.acme.example.com');
});

test('400 blocked_redirect with a cross-site (not private) message for an unrelated domain', async () => {
  mock.gotoResponseUrl = 'https://unrelated.other-example.net/';
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(400);
  const r = await res.json();
  expect(r.code).toBe('blocked_redirect');
  expect(r.error).toMatch(/different site/);
  expect(r.error).not.toMatch(/private\/internal/);
});

test('a repeat scan of the same URL is served from the 10-minute cache', async () => {
  const kv = makeKv();
  const env = { BROWSER: {}, RESULTS: kv };
  const first = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env,
  });
  expect(first.status).toBe(200);
  const second = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env,
  });
  expect(second.status).toBe(200);
  const r2 = await second.json();
  expect(r2.cached).toBe(true);
  expect(mock.launchCount).toBe(1); // no second browser session
  // { refresh:true } bypasses the cache (monitoring sweep relies on this).
  const third = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', refresh: true }),
    env,
  });
  const r3 = await third.json();
  expect(r3.cached).toBeUndefined();
  expect(mock.launchCount).toBe(2);
});

test('browser-capacity failures return a friendly retryable 503', async () => {
  mock.launchError = new Error('Too many concurrent browser sessions');
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(503);
  const r = await res.json();
  expect(r.code).toBe('scanner_busy');
  expect(r.retryAfter).toBe(60);
});

test('the browser is closed before the result is saved, because its time is counted', async () => {
  mock.pageData = healthyPageData();
  const kv = makeKv();
  const open = [];
  const put = kv.put;
  kv.put = async (...args) => {
    open.push(mock.pageCloseCount === 0);
    return put(...args);
  };
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com', picture: true }),
    env: { BROWSER: {}, RESULTS: kv },
  });
  expect(res.status).toBe(200);
  expect(open.length).toBeGreaterThan(2);
  expect(open.filter(Boolean)).toEqual([]);
  expect(mock.pageCloseCount).toBe(1); // and only once
});

test('a full scanner and a used-up day are told apart, and neither is blamed on the page', async () => {
  const scan = async () => {
    const res = await onRequestPost({
      request: postReq({ url: 'https://acme.example.com' }),
      env: { BROWSER: {} },
    });
    const { code, retryAfter } = await res.json();
    return [res.status, code, retryAfter];
  };
  const refused = 'Unable to create new browser: code: 429: message: ';
  mock.launchError = new Error(refused + 'Rate limit exceeded');
  expect(await scan()).toEqual([503, 'scanner_busy', 60]);

  mock.launchError = new Error(refused + 'Browser time limit exceeded for today');
  const [status, code, seconds] = await scan();
  expect([status, code]).toEqual([503, 'browser_quota_exhausted']);
  expect(seconds).toBeGreaterThan(0);
  expect(seconds).toBeLessThanOrEqual(24 * 3600);

  // The browser runs, but the address doesn't open. What it is called doesn't matter.
  mock.launchError = null;
  mock.gotoError = new Error('net::ERR_NAME_NOT_RESOLVED at https://daily-quota-429.example.com/');
  expect((await scan()).slice(0, 2)).toEqual([422, 'address_not_found']);
});

test('the site says how long to wait: a minute, or until tomorrow', () => {
  const source = readFileSync(new URL('../pages/scan.client.js', import.meta.url), 'utf8');
  const { explain } = new Function(source + '; return slopScan;')();
  const error = 'Daily hosted browser rendering quota has been reached.';
  const busy = explain(503, { code: 'scanner_busy', error, retryAfter: 60 }).join(' ');
  expect(busy).toBe('Too many people are scanning right now. Wait a minute, then try again.');
  const over = explain(503, { code: 'browser_quota_exhausted', error, retryAfter: 7200 });
  expect(over[0]).toBe("We're out of scans for today.");
  expect(over[1]).toMatch(/^New ones start at \d\d?:\d\d.* your time\. .*npx slop-detect\.$/);
  expect(over.join(' ')).not.toContain('minute');
});

test('pushState-spoofed location.href does not affect the SSRF boundary', async () => {
  // Navigation stayed on the allowed host; in-page location.href was spoofed to
  // a private address via history.pushState — must still score normally.
  mock.gotoResponseUrl = 'https://acme.example.com/';
  mock.pageData = healthyPageData({ url: 'http://169.254.169.254/' });
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(200);
  const r = await res.json();
  expect(r.finalUrl).toBe('https://acme.example.com/');
  expect(typeof r.score).toBe('number');
});

test('422 cloudflare_challenge carries a code + hint, not a fake Clean 0', async () => {
  mock.pageData = healthyPageData({ title: 'Just a moment...', h1Text: null });
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(422);
  const r = await res.json();
  expect(r.code).toBe('cloudflare_challenge');
  expect(typeof r.hint).toBe('string');
  expect(r.hint.length).toBeGreaterThan(0);
  // Critically: an anti-bot wall must NOT be scored as a clean page.
  expect(r.score).toBeUndefined();
});

test('422 empty_page for a dead/sparse render', async () => {
  mock.pageData = healthyPageData({
    title: '',
    h1Text: null,
    visibleCount: 0,
    signals: {},
  });
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(422);
  const r = await res.json();
  expect(r.code).toBe('empty_page');
  expect(typeof r.hint).toBe('string');
});

test('422 access_blocked for an anti-bot title with sparse DOM', async () => {
  mock.pageData = healthyPageData({ title: 'Access Denied', h1Text: null, visibleCount: 5 });
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(422);
  const r = await res.json();
  expect(r.code).toBe('access_blocked');
  expect(typeof r.hint).toBe('string');
});

test('422 when the page does not load in time', async () => {
  mock.gotoError = new Error('Navigation timeout of 25000 ms exceeded');
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(422);
  const r = await res.json();
  expect(r.error).toMatch(/Navigation timeout/);
});

test('a failure is explained in words, not with what the browser said', async () => {
  const cases = {
    address_not_found: 'net::ERR_NAME_NOT_RESOLVED at https://acme.example.com/',
    bad_certificate: 'net::ERR_CERT_DATE_INVALID at https://acme.example.com/',
    site_unreachable: 'net::ERR_CONNECTION_REFUSED at https://acme.example.com/',
    page_timeout: 'Navigation timeout of 30000 ms exceeded',
    scan_failed: 'Execution context was destroyed',
  };
  for (const [code, raw] of Object.entries(cases)) {
    const { message, hint, ...rest } = explainFailure(raw);
    expect(rest).toEqual({ code });
    for (const line of [message, hint]) {
      expect(line, code).toMatch(/^[A-Z].*[.]$/);
      expect(line, code).not.toMatch(/net::|ERR_|https?:|context|\bms\b/i);
    }
  }

  mock.gotoError = new Error(cases.address_not_found);
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  const r = await res.json();
  expect(res.status).toBe(422);
  expect(r).toMatchObject({ error: cases.address_not_found, code: 'address_not_found' });
  expect(r.message).toContain("couldn't find a site");
});

// Cloudflare's browsers say the same about a wrong address, a bad certificate and a site that
// is down (seen live, 2026-12). So the words have to fit a typo, the usual reason, too.
test('a connection that is cut off could be a typo, and the hint says so', () => {
  for (const error of ['CONNECTION_RESET', 'HTTP2_PROTOCOL_ERROR', 'TOO_MANY_REDIRECTS']) {
    const { code, hint } = explainFailure(`net::ERR_${error} at https://certificate.example/`);
    expect(code).toBe('site_unreachable');
    expect(hint).toMatch(/^Check the spelling/);
  }
});

// Cloudflare puts a page of its own in place of every 502 and 504 that leaves slop-detect.com:
// visitors and programs got "error code: 502" and none of our explanation. Previews on
// pages.dev don't do that, and nor does a local server.
test('nothing answers with 502 or 504, because our text would never arrive', () => {
  const root = new URL('../functions/', import.meta.url);
  const hits = readdirSync(root, { recursive: true })
    .filter((file) => /\.tsx?$/.test(file))
    .flatMap((file) =>
      readFileSync(new URL(file, root), 'utf8')
        .split('\n')
        .filter((line) => /\b50[24]\b/.test(line.replace(/\/\/.*/, '')))
        .map((line) => `${file}: ${line.trim()}`)
    );
  expect(hits).toEqual([]);
});

test('a page that freezes the browser: an answer after a minute, not never', async () => {
  vi.useFakeTimers();
  try {
    mock.frozen = {};
    let res;
    const env = { BROWSER: {} };
    const scan = onRequestPost({ request: postReq({ url: 'https://acme.example.com' }), env });
    void scan.then((r) => (res = r));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(res, 'slow pages get their minute').toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(res?.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'page_timeout',
      message: 'The page took too long to load.',
    });
  } finally {
    vi.useRealTimers();
  }
});

test('500 when no browser starts, and the page is not blamed for it', async () => {
  for (const error of ['Browser binding unavailable', 'Timed out after 30000 ms: no browser']) {
    mock.launchError = new Error(error);
    const res = await onRequestPost({
      request: postReq({ url: 'https://acme.example.com' }),
      env: { BROWSER: {} },
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error, code: 'scan_failed' });
  }
});

test('JSON even when navigation rejects with no error value', async () => {
  // The catch block once read err.message on a nullish rejection and threw a
  // TypeError that escaped the handler.
  mock.gotoNullish = true;
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(500);
  const r = await res.json();
  expect(typeof r.error).toBe('string');
  expect(r.error.length).toBeGreaterThan(0);
});

test('a string rejection keeps its detail (no .message, non-null)', async () => {
  mock.gotoError = 'plain string failure from the binding';
  const res = await onRequestPost({
    request: postReq({ url: 'https://acme.example.com' }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(500);
  const r = await res.json();
  expect(r.error).toBe('plain string failure from the binding');
});

test('a DESIGN.md that is missing, unreadable or did not load are three different answers', async () => {
  const at = 'https://acme.example.com/DESIGN.md';
  const reply = (body, status = 200) => new Response(body, { status });
  for (const [what, answer, source, stored] of [
    ['no such file', reply('Not found', 404), null, 'missing'],
    ['an app that answers with its own page', reply('\n<!DOCTYPE html><p>Hi'), null, 'missing'],
    ['a file without rules', reply('# Our design\n\nWe like green.'), at, 'empty'],
    ['a firewall', reply('Forbidden', 403), null, 'unreachable'],
    ['a timeout', null, null, 'unreachable'],
  ]) {
    const spy = vi.spyOn(shared, 'fetchAllowedUrl').mockResolvedValue(answer);
    const kv = makeKv();
    const res = await onRequestPost({
      request: postReq({ url: 'https://acme.example.com', designMd: true }),
      env: { BROWSER: {}, RESULTS: kv },
    });
    const r = await res.json();
    spy.mockRestore();
    expect(r.system.source, what).toBe(source);
    expect(r.system.unreachable, what).toBe(stored === 'unreachable' ? true : undefined);
    if (r.system.unreachable) expect(r.system.message, what).toContain(`${at} did not load`);
    expect(JSON.parse(kv.store.get(`r:${r.id}`)).noDesignMd, what).toBe(stored);
  }
});

test('DESIGN.md fetch stream-caps oversized bodies without buffering past 200KB', async () => {
  const DESIGN_MD_CAP = 200_000;
  const oversized = DESIGN_MD_CAP + 400_000;
  let sent = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (sent >= oversized) {
        controller.close();
        return;
      }
      const chunk = new Uint8Array(64 * 1024).fill(97);
      controller.enqueue(chunk);
      sent += chunk.byteLength;
    },
  });
  const fetchSpy = vi.spyOn(shared, 'fetchAllowedUrl').mockResolvedValue(
    new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/markdown; charset=utf-8' },
    })
  );

  mock.pageData = healthyPageData({
    systemContext: {
      fontFamilies: ['Inter'],
      colors: ['#111111'],
      borderRadius: ['8px'],
    },
  });

  const res = await onRequestPost({
    request: postReq({
      url: 'https://acme.example.com',
      designMd: 'https://acme.example.com/DESIGN.md',
    }),
    env: { BROWSER: {} },
  });
  expect(res.status).toBe(200);
  const r = await res.json();
  expect(r.system).toBeTruthy();
  expect(r.system.source).toBe('https://acme.example.com/DESIGN.md');
  // The observed tokens come back too: MCP extract_design_system needs them.
  expect(r.systemContext).toEqual({
    fontFamilies: ['Inter'],
    colors: ['#111111'],
    borderRadius: ['8px'],
  });
  expect(sent).toBeLessThan(oversized);

  fetchSpy.mockRestore();
});
