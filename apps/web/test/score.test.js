// Tests for the per-domain score hub (GET /score/:domain). Renders the handler
// against an in-memory KV mock and asserts on the produced HTML, no browser.

import { test, expect } from 'vitest';
import { saveResult, recordScan, setListing, putWatch } from '../functions/_shared.ts';
import { onRequestGet } from '../functions/score/[domain].tsx';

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
  };
}

function slim(over = {}) {
  return {
    id: 'sc0re001',
    url: 'https://ex.com',
    finalUrl: 'https://ex.com/',
    domain: 'ex.com',
    title: 'Ex',
    score: 30,
    tier: 'Heavy',
    grade: 'D',
    verdict: 'Heavy slop. Wears the starter kit head to toe.',
    patternsFlagged: 7,
    patternsTotal: 27,
    definitionsVersion: '2026.09',
    triggered: [
      { id: 'slop_fonts', label: 'AI-default font stack', short: 'Slop fonts', weight: 8 },
    ],
    createdAt: '2026-06-10T12:00:00.000Z',
    ...over,
  };
}

async function render(kv, domainParam, opts = {}) {
  const query = opts.query || '';
  const env = 'env' in opts ? opts.env : { RESULTS: kv };
  const res = await onRequestGet({
    params: { domain: domainParam },
    request: { url: `https://slop-detect.com/score/${domainParam}${query}` },
    env,
  });
  return { status: res.status, html: await res.text(), res };
}

// The page's OWN CSS must stay dogfood-clean, but the Fixes panel legitimately
// QUOTES slop tells in its remediation copy ("replace Inter…", "no background-clip:
// text on H1"). So the anti-slop guardrail is checked against the <style> block, not
// the body prose.
function styleOf(html) {
  const m = html.match(/<style>([\s\S]*?)<\/style>/);
  return m ? m[1] : '';
}

test('invalid domain returns 400', async () => {
  const { status } = await render(makeKv(), 'not a domain');
  expect(status).toBe(400);
});

test('unknown domain renders the empty state with a scan CTA', async () => {
  const { status, html } = await render(makeKv(), 'never-scanned.com');
  expect(status).toBe(404);
  expect(html).toMatch(/No scan recorded/);
  expect(html).toMatch(/\/\?url=never-scanned\.com/);
});

test('a scanned domain renders score, grade, verdict, JSON-LD, canonical', async () => {
  const kv = makeKv();
  const s = slim();
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { status, html } = await render(kv, 'ex.com');
  expect(status).toBe(200);
  expect(html).toMatch(/withheld until the domain owner opts in/i);
  expect(html).toMatch(/class="bs-num"[^>]*>—</);
  expect(html).not.toMatch(/30<small>\/100<\/small>/);
  expect(html).not.toMatch(/class="bs-grade"/);
  expect(html).not.toMatch(/class="stb-tier"/);
  expect(html).toMatch(/application\/ld\+json/); // AEO structured data
  expect(html).toMatch(/rel="canonical" href="https:\/\/slop-detect\.com\/score\/ex\.com"/);
  expect(html).toMatch(/property="og:image" content="https:\/\/slop-detect\.com\/og\.png"/);
  expect(html).not.toMatch(/\/og\/sc0re001\.png/);
});

test('a scanned domain with a listed and verified watch renders score, grade, and verdict', async () => {
  const kv = makeKv();
  const s = slim();
  await saveResult(kv, s);
  await recordScan(kv, s);
  await putWatch(kv, { domain: 'ex.com', listed: true, verified: true, email: 'owner@ex.com' });
  const { status, html } = await render(kv, 'ex.com');
  expect(status).toBe(200);
  expect(html).toMatch(/class="bs-grade"[^>]*>D</);
  expect(html).toMatch(/30<small>\/100<\/small>/);
  expect(html).toMatch(/Heavy slop/);
  expect(html).toMatch(
    /property="og:image" content="https:\/\/slop-detect\.com\/og\/sc0re001\.png"/
  );
});

test('an UNCLAIMED domain shows the claim form, no directory backlink', async () => {
  const kv = makeKv();
  const s = slim();
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  expect(html).toMatch(/id="claimForm"/);
  expect(html).toMatch(/Claim this page/);
  expect(html).not.toMatch(/Listed in the directory/);
});

test('a CLAIMED (listed) domain shows a ugc-nofollow backlink, not the claim form', async () => {
  const kv = makeKv();
  const s = slim();
  await saveResult(kv, s);
  await recordScan(kv, s);
  await setListing(kv, s); // owner claimed + listed
  await putWatch(kv, { domain: 'ex.com', listed: true, verified: true, email: 'owner@ex.com' });
  const { html } = await render(kv, 'ex.com');
  expect(html).toMatch(/rel="ugc nofollow noopener"/);
  expect(html).toMatch(/Listed in the/);
  expect(html).not.toMatch(/id="claimForm"/);
});

test('peer percentile appears only once enough sites are scanned', async () => {
  const kv = makeKv();
  const target = slim({ id: 't', domain: 'ex.com', score: 5, tier: 'Clean', grade: 'A' });
  await saveResult(kv, target);
  await recordScan(kv, target);
  await putWatch(kv, { domain: 'ex.com', listed: true, verified: true, email: 'owner@ex.com' });
  // only 1 site so far -> no peer line
  let r = await render(kv, 'ex.com');
  expect(r.html).not.toMatch(/Cleaner than/);
  // seed four more scans + verified watches so the corpus crosses the >=5 threshold
  for (let i = 0; i < 4; i++) {
    await recordScan(kv, slim({ id: 'x' + i, domain: `d${i}.com`, score: 40 + i, tier: 'Heavy' }));
    await putWatch(kv, {
      domain: `d${i}.com`,
      listed: true,
      verified: true,
      email: `owner@d${i}.com`,
    });
  }
  r = await render(kv, 'ex.com');
  expect(r.html).toMatch(/Cleaner than <strong>/);
});

test('the page links to the printable report and a re-scan; /r/:id is gated on verified opt-in (#384)', async () => {
  const kv = makeKv();
  const s = slim();
  await saveResult(kv, s);
  await recordScan(kv, s);
  const withheldRes = await render(kv, 'ex.com');
  expect(withheldRes.html).not.toMatch(/href="https:\/\/slop-detect\.com\/r\/sc0re001"/);
  expect(withheldRes.html).toMatch(/href="https:\/\/slop-detect\.com\/report\/ex\.com"/);
  expect(withheldRes.html).toMatch(/\/\?url=ex\.com/);

  await putWatch(kv, { domain: 'ex.com', listed: true, verified: true, email: 'owner@ex.com' });
  const verifiedRes = await render(kv, 'ex.com');
  expect(verifiedRes.html).toMatch(/href="https:\/\/slop-detect\.com\/r\/sc0re001"/);
});

test('the densest sections render: 120px numeral, category bars, breakdown, axes', async () => {
  const kv = makeKv();
  const s = slim();
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  // the big serif numeral (120px token) and the score/100 readout
  expect(styleOf(html)).toMatch(/--fs-score:\s*120px/);
  expect(html).toMatch(/class="bs-num"/);
  // five-up category bars, the expandable breakdown (keyboard-operable), the strip
  expect(html).toMatch(/class="cbar-fill"/);
  expect(html).toMatch(/data-toggle/);
  expect(html).toMatch(/aria-expanded/);
  expect(html).toMatch(/lower is better/); // four-axis polarity note
  expect(html).toMatch(/competitive analytics/);
  expect(html).toMatch(/Copy the full fix prompt/);
});

test('the first dirty breakdown category is open by default', async () => {
  const kv = makeKv();
  const s = slim(); // slop_fonts triggered → the Type category is dirty
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  expect(html).toMatch(/data-open="1"/); // at least one category opens
  expect(html).toMatch(/aria-expanded="true"/);
});

test('loading placeholder renders a scanning skeleton (?preview=loading)', async () => {
  const { status, html } = await render(makeKv(), 'ex.com', { query: '?preview=loading' });
  expect(status).toBe(200);
  expect(html).toMatch(/scanning…/);
  expect(html).toMatch(/aria-busy="true"/);
  expect(html).toMatch(/name="robots" content="noindex"/);
});

test('error/retry state renders when the scoring store is unavailable', async () => {
  // No RESULTS binding is a misconfiguration, not "never scanned": surface an
  // honest 503 retry state, never a misleading clean/empty page.
  const { status, html } = await render(makeKv(), 'ex.com', { env: {} });
  expect(status).toBe(503);
  expect(html).toMatch(/Score unavailable/);
  expect(html).toMatch(/Retry/);
  expect(html).toMatch(/\/\?url=ex\.com/); // a rescan escape hatch
  expect(html).toMatch(/name="robots" content="noindex"/);
});

const LB_SAMPLE = {
  sites: [
    {
      domain: 'stripe.com',
      category: 'saas',
      scored: true,
      score: 4,
      grade: 'A',
      tier: 'Clean',
      title: 'Stripe',
    },
    {
      domain: 'ex.com',
      category: 'saas',
      scored: true,
      score: 30,
      grade: 'D',
      tier: 'Heavy',
      title: 'Ex',
    },
    {
      domain: 'news.ycombinator.com',
      category: 'classic',
      scored: true,
      score: 6,
      grade: 'A-',
      tier: 'Clean',
    },
  ],
};

function withFetch(impl, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = impl;
  return Promise.resolve(fn()).finally(() => {
    globalThis.fetch = orig;
  });
}

test('peer analytics omits radar when withheld and renders rank-average overlay + neighbors when verified (#384)', async () => {
  const kv = makeKv();
  const s = slim({ domain: 'ex.com' });
  await saveResult(kv, s);
  for (let i = 0; i < 5; i++) {
    await recordScan(kv, slim({ id: 'seed' + i, domain: `d${i}.com`, score: 20 + i }));
  }
  await recordScan(kv, s);
  await withFetch(
    async (url) => {
      if (String(url).endsWith('/leaderboard.json')) {
        return new Response(JSON.stringify(LB_SAMPLE), { status: 200 });
      }
      throw new Error('unexpected fetch: ' + url);
    },
    async () => {
      const withheld = await render(kv, 'ex.com');
      expect(withheld.html).not.toMatch(/--- rank avg/);
      expect(withheld.html).not.toMatch(/cleanliness radar/);
      expect(withheld.html).toMatch(/SaaS &amp; dev tools neighbors/);

      await putWatch(kv, { domain: 'ex.com', listed: true, verified: true, email: 'owner@ex.com' });
      const { html } = await render(kv, 'ex.com');
      expect(html).toMatch(/--- rank avg/);
      expect(html).toMatch(/stroke-dasharray="3 3"/);
      expect(html).toMatch(/SaaS &amp; dev tools neighbors/);
      expect(html).toMatch(/href="https:\/\/slop-detect\.com\/score\/stripe\.com"/);
      expect(html).toMatch(/nb-you/);
    }
  );
});

test('neighbors tile always includes the you row at true rank when domain ranks below top 6', async () => {
  const kv = makeKv();
  const s = slim({ domain: 'slow.com', score: 90, tier: 'Heavy', grade: 'F' });
  await saveResult(kv, s);
  await recordScan(kv, s);
  const lbLarge = {
    sites: [
      { domain: 'a.com', category: 'saas', scored: true, score: 1, grade: 'A+', tier: 'Clean' },
      { domain: 'b.com', category: 'saas', scored: true, score: 2, grade: 'A', tier: 'Clean' },
      { domain: 'c.com', category: 'saas', scored: true, score: 3, grade: 'A', tier: 'Clean' },
      { domain: 'd.com', category: 'saas', scored: true, score: 4, grade: 'A-', tier: 'Clean' },
      { domain: 'e.com', category: 'saas', scored: true, score: 5, grade: 'B+', tier: 'Clean' },
      { domain: 'f.com', category: 'saas', scored: true, score: 6, grade: 'B', tier: 'Clean' },
      { domain: 'g.com', category: 'saas', scored: true, score: 7, grade: 'B-', tier: 'Clean' },
      {
        domain: 'slow.com',
        category: 'saas',
        scored: true,
        score: 90,
        grade: 'F',
        tier: 'Heavy',
        title: 'Slow',
      },
    ],
  };
  await withFetch(
    async (url) => {
      if (String(url).endsWith('/leaderboard.json')) {
        return new Response(JSON.stringify(lbLarge), { status: 200 });
      }
      throw new Error('unexpected fetch: ' + url);
    },
    async () => {
      // Unverified slow.com: neighbor grades and self rank are withheld
      const unverified = await render(kv, 'slow.com');
      expect(unverified.html).toMatch(/SaaS &amp; dev tools neighbors/);
      expect(unverified.html).not.toMatch(/class="nb-row nb-you"/);
      expect(unverified.html).not.toMatch(/#8/);
      expect(unverified.html).not.toMatch(/class="nb-grade"/);

      // Once slow.com has a listed and verified watch, the you row renders at #8 while unverified peers remain withheld
      await putWatch(kv, {
        domain: 'slow.com',
        listed: true,
        verified: true,
        email: 'owner@slow.com',
      });
      const { html } = await render(kv, 'slow.com');
      expect(html).toMatch(/SaaS &amp; dev tools neighbors/);
      expect(html).toMatch(/class="nb-row nb-you"/);
      expect(html).toMatch(/#8/);
      expect(html).toMatch(/href="https:\/\/slop-detect\.com\/score\/slow\.com"/);
      const peerRows = [...html.matchAll(/<a class="nb-row"[\s\S]*?<\/a>/g)].map((m) => m[0]);
      expect(peerRows.length).toBe(5);
      for (const peerRow of peerRows) {
        expect(peerRow).toMatch(/opt-in required/i);
        expect(peerRow).not.toMatch(/class="nb-grade"/);
      }
    }
  );
});

test('peer analytics omits overlay and neighbors when data is insufficient', async () => {
  const kv = makeKv();
  const s = slim({ domain: 'orphan.com' });
  await saveResult(kv, s);
  await recordScan(kv, s);
  await withFetch(
    async (url) => {
      if (String(url).endsWith('/leaderboard.json')) {
        return new Response(JSON.stringify(LB_SAMPLE), { status: 200 });
      }
      throw new Error('unexpected fetch: ' + url);
    },
    async () => {
      const { html } = await render(kv, 'orphan.com');
      expect(html).not.toMatch(/--- rank avg/);
      expect(html).not.toMatch(/class="nb-row/);
    }
  );
});

test('the page is dogfood-clean: its own CSS uses no slop fonts, gradients, or clip-text', async () => {
  const kv = makeKv();
  const s = slim(); // slop_fonts triggered → fix copy QUOTES "Inter" in the body
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  const css = styleOf(html);
  expect(css, 'no slop font-family').not.toMatch(/font-family:[^;}]*(Inter|Geist|Space Grotesk)/i);
  expect(css, 'no gradient text').not.toMatch(/background-clip:\s*text/i);
  expect(css, 'no gradient surfaces').not.toMatch(/(linear|radial)-gradient/i);
  // the light editorial-instrument families are the ones actually loaded
  expect(css).toMatch(/Newsreader/);
  expect(css).toMatch(/JetBrains Mono/);
  // the remediation copy legitimately names the banned font — proof we scoped right
  expect(html).toMatch(/Inter/);
});

test('result page wires Live AEO Evaluator, AI Fix Studio handoffs, and clickable category bars', async () => {
  const kv = makeKv();
  const s = slim();
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  expect(html, 'live AEO check button').toMatch(/id="runAeoBtn"/);
  expect(html, 'AEO check rows carry data-aeo-id').toMatch(/data-aeo-id="html\.reachable"/);
  expect(html, 'AI Fix Studio ChatGPT handoff').toMatch(/id="fixChatGPT"/);
  expect(html, 'AI Fix Studio Claude handoff').toMatch(/id="fixClaude"/);
  expect(html, 'AI Fix Studio Cursor handoff').toMatch(/id="fixCursor"/);
  expect(html, 'clickable category bars').toMatch(/data-cat-jump="fonts"/);
  expect(html, 'compare link').toMatch(/\/compare\?a=ex\.com/);
});

test('GET /score?domain= redirects 302 to /score/:domain', async () => {
  const { onRequestGet: scoreRedirect } = await import('../functions/score.ts');
  const res = await scoreRedirect({
    request: new Request('https://slop-detect.com/score?domain=https%3A%2F%2FStripe.com%2Fpricing'),
  });
  expect(res.status).toBe(302);
  expect(res.headers.get('Location')).toBe('https://slop-detect.com/score/stripe.com');

  const empty = await scoreRedirect({
    request: new Request('https://slop-detect.com/score'),
  });
  expect(empty.status).toBe(302);
  expect(empty.headers.get('Location')).toBe('https://slop-detect.com/');
});

test('copy-axis triggered tells appear in FixesPanel and assembleFixPrompt', async () => {
  const kv = makeKv();
  const s = slim({
    axes: {
      copy: {
        score: 18,
        tier: 'Mild',
        grade: 'B-',
        triggered: [
          {
            id: 'buzzword_density',
            label: 'AI buzzword density',
            short: 'Buzzwords',
            weight: 7,
          },
        ],
      },
    },
  });
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  expect(html).toContain('AI buzzword density');
});

test('/r/:id renders SystemAeoCards so Live AEO check and DESIGN.md drift work on shared permalinks', async () => {
  const { onRequestGet: rGet } = await import('../functions/r/[id].tsx');
  const kv = makeKv();
  const s = slim({ id: 'perm0001' });
  await saveResult(kv, s);
  const res = await rGet({
    params: { id: 'perm0001' },
    request: { url: 'https://slop-detect.com/r/perm0001' },
    env: { RESULTS: kv },
  });
  const html = await res.text();
  expect(html).toMatch(/id="runAeoBtn"/);
  expect(html).toMatch(/data-aeo-id="html\.reachable"/);
  expect(html).toMatch(/system · DESIGN\.md drift/);
});

test('GET /api/patterns exposes design, copy, aeo, system, craft, and presets', async () => {
  const { onRequestGet: patternsGet } = await import('../functions/api/patterns.ts');
  const { PATTERNS, COPY_PATTERNS, AEO_CHECKS, SYSTEM_CHECKS, CRAFT_CHECKS } =
    await import('@slop-detect/core');
  const res = await patternsGet();
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.count).toBe(PATTERNS.length);
  expect(data.copyCount).toBe(COPY_PATTERNS.length);
  expect(data.aeoCount).toBe(AEO_CHECKS.length);
  expect(data.systemCount).toBe(SYSTEM_CHECKS.length);
  expect(data.craftCount).toBe(CRAFT_CHECKS.length);
  expect(data.patterns[0].status).toBeTruthy();
  expect(data.patterns[0]).toHaveProperty('likelihoodRatio');
  expect(Array.isArray(data.presets)).toBe(true);
});

test('GET /bot publishes the scanner user agent', async () => {
  const { onRequestGet } = await import('../functions/bot.tsx');
  const { AEO_SCANNER_USER_AGENT } = await import('@slop-detect/core');
  const res = await onRequestGet();
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain(AEO_SCANNER_USER_AGENT);
  expect(html).toContain('does not pretend to be Googlebot');
});

test('apps/web/public/DESIGN.md parses and scores 100/100 Aligned against slop-detect tokens', async () => {
  const fs = await import('node:fs');
  const { parseDesignMd, scoreSystemCompliance } = await import('@slop-detect/core');
  const md = fs.readFileSync(new URL('../public/DESIGN.md', import.meta.url), 'utf8');
  const spec = parseDesignMd(md);
  expect(spec).toBeTruthy();
  const scored = scoreSystemCompliance(spec, {
    fonts: {
      Newsreader: 14,
      'Libre Franklin': 48,
      'JetBrains Mono': 36,
    },
    ctas: [
      { bg: '#1fa85e', text: '#ffffff' },
      { bg: '#181815', text: '#f4f5f2' },
    ],
    surface: '#f4f5f2',
    headings: [
      { tag: 'H1', color: '#181815' },
      { tag: 'H2', color: '#181815' },
    ],
    radii: [4, 6, 8],
  });
  expect(scored.score).toBe(100);
  expect(scored.tier).toBe('Aligned');
  expect(scored.drift).toEqual([]);
});
