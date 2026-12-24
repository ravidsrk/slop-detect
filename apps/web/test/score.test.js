// Tests for the per-domain score hub (GET /score/:domain). Renders the handler
// against an in-memory KV mock and asserts on the produced HTML, no browser.

import { test, expect, vi } from 'vitest';
import { slimResult, saveResult, recordScan, setListing, putWatch } from '../functions/_shared.ts';
import { onRequestGet as resultGet } from '../functions/r/[id].tsx';
import { onRequestGet as reportGet } from '../functions/report/[domain].tsx';
import { onRequestGet } from '../functions/score/[domain].tsx';
import { assembleFixPrompt, buildResultView } from '../functions/_result.tsx';
import specimen from '../specimen/specimen.json' with { type: 'json' };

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

test('an address that is not a domain gets a page with a scan box, on /score and /report', async () => {
  const typed = 'not%20a<script>';
  const report = await reportGet({
    params: { domain: typed },
    request: { url: 'https://slop-detect.com/report/x' },
    env: {},
  });
  expect(report.status).toBe(400);
  for (const html of [(await render(makeKv(), typed)).html, await report.text()]) {
    expect(html).toContain('That isn&#39;t a web address');
    expect(html).toContain('not a&lt;script&gt;');
    expect(html).toContain('role="search"');
    expect(html).toContain('noindex');
  }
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

test('the page reads in order: score, findings, fix prompt, comparison, other checks', async () => {
  const kv = makeKv();
  const s = slim();
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  // the big numeral (120px token)
  expect(styleOf(html)).toMatch(/--fs-score:\s*120px/);
  expect(html).toMatch(/class="bs-num"/);
  expect(html).toMatch(/class="cbar-fill"/);
  expect(html).toMatch(/lower is better/i);
  const order = [
    'class="bs-num"',
    'What the scan found',
    'id="f-slop_fonts"',
    'id="fixes"',
    'Other checks on this page',
    'id="claimForm"',
    'id="monitor"',
  ].map((mark) => [mark, html.indexOf(mark)]);
  for (const [mark, at] of order) expect(at, mark).toBeGreaterThan(-1);
  expect(order.map(([, at]) => at)).toEqual([...order.map(([, at]) => at)].sort((x, y) => x - y));
});

test('every finding shows its reason and its fix without a click', async () => {
  const kv = makeKv();
  const s = slim(); // slop_fonts triggered
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  const item = html.match(/<li class="f" id="f-slop_fonts"[^>]*>[\s\S]*?<\/li>/);
  expect(item, 'the finding is in the list').toBeTruthy();
  expect(item[0]).toMatch(/Fix:/);
  // The rule id is there for people who look it up, and leads to its entry in the docs.
  expect(item[0]).toMatch(/<a href="\/docs#rule-slop_fonts"><code>slop_fonts<\/code><\/a>/);
  expect(item[0]).not.toMatch(/<li[^>]*\shidden/);
  expect(item[0]).not.toMatch(/aria-expanded/);
});

test('a rule the catalogue no longer has is named, but not linked to nowhere', async () => {
  const kv = makeKv();
  const s = slim({
    triggered: [{ id: 'gone_rule', label: 'A rule from long ago', short: 'Long ago', weight: 3 }],
  });
  await saveResult(kv, s);
  await recordScan(kv, s);
  const { html } = await render(kv, 'ex.com');
  expect(html).toContain('<code>gone_rule</code>');
  expect(html).not.toContain('#rule-gone_rule');
});

test('a withheld page gives away nothing that was measured, and the scan itself shows it', async () => {
  const kv = makeKv();
  const s = slim({
    triggered: [
      {
        id: 'nested_cards',
        label: 'Nested cards',
        short: 'Nested',
        weight: 4,
        points: 4,
        found: '7 cards sit inside another card.',
        where: [{ s: 'div.their-card', r: [111, 222, 333, 144] }],
      },
    ],
    page: { width: 1280, height: 2000, base: 9, blocks: [[97, 203, 611, 59, 'h', 1]] },
    path: [26],
  });
  await saveResult(kv, s);
  await recordScan(kv, s);
  const env = { RESULTS: kv };
  const pageOf = async (get, path, params) => {
    const res = await get({ params, env, request: { url: `https://slop-detect.com${path}` } });
    return res.text();
  };
  const measured = ['7 cards sit', 'their-card', '4 points', '<svg viewBox="0 0 1280'];
  const shared = await pageOf(resultGet, '/r/sc0re001', { id: 'sc0re001' });
  for (const fact of measured) expect(shared, fact).toContain(fact);
  for (const [get, path] of [
    [onRequestGet, '/score/ex.com'],
    [reportGet, '/report/ex.com'],
  ]) {
    const html = await pageOf(get, path, { domain: 'ex.com' });
    for (const fact of measured) expect(html, `${path}: ${fact}`).not.toContain(fact);
  }
});

test('what was hidden during the scan is named, by the name it has in the code', async () => {
  const kv = makeKv();
  const s = slim({
    triggered: [
      {
        id: 'gradient_text',
        label: 'Gradient text',
        short: 'Gradient',
        weight: 6,
        points: 6,
        where: [{ s: 'span.w-\\[10px\\].\\32 xl\\:flex' }],
      },
    ],
    page: { width: 1280, height: 2000, base: 9, blocks: [[97, 203, 611, 59, 'h', 1]] },
  });
  await saveResult(kv, s);
  const res = await resultGet({
    params: { id: s.id },
    env: { RESULTS: kv },
    request: { url: `https://slop-detect.com/r/${s.id}` },
  });
  const html = await res.text();
  expect(html).toContain('This was hidden when we scanned the page');
  expect(html).toContain('<li>span.w-[10px].2xl:flex</li>');
  expect(html).toContain('Where: `span.w-[10px].2xl:flex`');
  expect(html).not.toContain('This is about the whole page');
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

test('comparison keeps the numbers private when withheld and shows the average + neighbors when verified (#384)', async () => {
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
      expect(withheld.html).not.toMatch(/class="cv-avg"/);
      expect(withheld.html).not.toMatch(/class="cv-fill"/);
      expect(withheld.html).not.toMatch(/class="hist-bars"/);
      expect(withheld.html).toMatch(/SaaS &amp; dev tools neighbors/);

      await putWatch(kv, { domain: 'ex.com', listed: true, verified: true, email: 'owner@ex.com' });
      const { html } = await render(kv, 'ex.com');
      expect(html).toMatch(/class="cv-avg"/);
      expect(html).toMatch(/average of 6 sites/);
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

test('comparison omits the average and the neighbors when data is insufficient', async () => {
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
      expect(html).not.toMatch(/class="cv-avg"/);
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

// A page with one habit that costs points, found three times, and one rule on trial.
const TWO_RULES = slim({
  url: 'https://ex.com/pricing',
  finalUrl: 'https://ex.com/pricing',
  score: 14,
  tier: 'Mild',
  patternsFlagged: 2,
  patternsTotal: 45,
  triggered: [
    {
      id: 'icon_card_grid',
      label: 'Identical feature cards with icon on top',
      weight: 4,
      points: 4,
      found: '3 matching cards, each with an icon.',
      where: [{ s: 'article.card' }, { s: 'article.card' }, { s: 'article.card' }],
    },
    { id: 'hero_accent_word', label: 'Accent word inside H1', weight: 0, where: [{ s: 'h1' }] },
  ],
});

test('the fix prompt says what to change, where, and where to check the result', () => {
  const s = {
    ...TWO_RULES,
    system: { score: 70, tier: 'Drifting', drift: [{ id: 'colors', message: '#7c3aed is new' }] },
  };
  const prompt = assembleFixPrompt(s, buildResultView(s));
  expect(prompt).toContain('https://ex.com/pricing');
  expect(prompt).toMatch(/### 1\. Identical feature cards with icon on top \(\+4\)/);
  expect(prompt).toContain('3 matching cards, each with an icon.');
  expect(prompt, 'the same place is named once').toContain('Where: `article.card` (3 times)');
  expect(prompt).toMatch(/## Design-system drift \(70\/100, Drifting\)[\s\S]*#7c3aed is new/);

  // A rule on trial is no order: it stays out of the list, and says that it costs nothing.
  const [orders, noticed] = prompt.split('## Also noticed');
  expect(orders).not.toContain('Accent word inside H1');
  expect(noticed).toMatch(/cost no points[\s\S]*- Accent word inside H1\. [A-Z]/);
  // Scanning the live page right after an edit would show the old score.
  expect(prompt).toMatch(/scan the page again where your changes run.*localhost/);

  // The same page after its owner kept the numbers private.
  const hidden = { ...s, withheld: true };
  const withheld = assembleFixPrompt(hidden, buildResultView(hidden));
  expect(withheld).toContain('Identical feature cards with icon on top');
  for (const secret of ['14/100', '(+4)', '3 matching', 'article.card', '70/100', 'Drifting']) {
    expect(withheld, secret).not.toContain(secret);
  }
});

test('a page that only trips rules on trial is done: no prompt, and a next step instead', async () => {
  const [, onTrial] = TWO_RULES.triggered;
  const s = { ...TWO_RULES, score: 0, tier: 'Clean', grade: 'A+', triggered: [onTrial] };
  const kv = makeKv();
  await saveResult(kv, s);
  const res = await resultGet({
    params: { id: s.id },
    env: { RESULTS: kv },
    request: { url: `https://slop-detect.com/r/${s.id}` },
  });
  const html = await res.text();
  expect(html).toContain('Also noticed, but not counted:');
  expect(html).not.toContain('id="copyFix"');
  expect(html).not.toContain('Fix it with your coding tool');
  expect(assembleFixPrompt(s, buildResultView(s))).toMatch(/2 of 45 patterns, none of which cost/);
});

test('/r/:id has the live AI-readability check and the DESIGN.md comparison on shared permalinks', async () => {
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
  expect(html).toMatch(/Your own design rules/);
  expect(html).toMatch(/data-scan-with="refresh system"/); // compares with the site's DESIGN.md
});

test('the result says why a page was not compared with a DESIGN.md', async () => {
  const kv = makeKv();
  const row = async (noDesignMd) => {
    await saveResult(kv, slim({ id: 'perm0002', noDesignMd }));
    const res = await resultGet({
      params: { id: 'perm0002' },
      request: { url: 'https://slop-detect.com/r/perm0002' },
      env: { RESULTS: kv },
    });
    const html = await res.text();
    return html.slice(html.indexOf('Your own design rules'), html.indexOf('AI readability'));
  };
  const missing = await row('missing');
  expect(missing).toMatch(/None found[\s\S]*didn&#39;t find one/);
  expect(missing).toContain('id="starter"');
  const empty = await row('empty');
  expect(empty).toMatch(/Not compared[\s\S]*The site has a DESIGN\.md, but we couldn&#39;t read/);
  expect(empty).toContain('id="starter"');
  // The site may have a good file, so we don't offer a draft of a new one.
  const unreachable = await row('unreachable');
  expect(unreachable).toMatch(/Not compared[\s\S]*didn&#39;t load[\s\S]*Scan again/);
  expect(unreachable).not.toMatch(/id="starter"|None found/);
});

test('a rule that the site’s DESIGN.md allows is named on the result, not counted or fixed', async () => {
  const { applyDeclaredDesignWaivers, parseDesignMd } = await import('@slop-detect/core');
  const inter = '---\ntypography:\n  body:\n    fontFamily: Inter\n---\n';
  const scan = { ...specimen.scan, url: 'https://ex.com/', finalUrl: 'https://ex.com/' };
  const allowed = slimResult(applyDeclaredDesignWaivers(scan, parseDesignMd(inter)), 'perm0003');
  expect(allowed.triggered.map((t) => t.id)).not.toContain('slop_fonts');
  expect(allowed.path.at(-1)).toBe(0);
  expect(assembleFixPrompt(allowed, buildResultView(allowed))).not.toContain('Default font');

  const kv = makeKv();
  await saveResult(kv, allowed);
  const res = await resultGet({
    params: { id: 'perm0003' },
    request: { url: 'https://slop-detect.com/r/perm0003' },
    env: { RESULTS: kv },
  });
  const html = await res.text();
  expect(html).toContain('<b>Allowed by the site&#39;s DESIGN.md:</b> default font.');
  expect(html).toContain(`Without that, the score would be ${specimen.scan.score}.`);
  expect(html, 'the points add up without a correction').not.toContain('Overlaps, counted once');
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

test('GET /bot publishes both scanner user agents and claims nothing the code does not do', async () => {
  const { onRequestGet } = await import('../functions/bot.tsx');
  const { AEO_SCANNER_USER_AGENT, SCANNER_USER_AGENT } = await import('@slop-detect/core');
  const res = await onRequestGet();
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain(AEO_SCANNER_USER_AGENT);
  expect(html).toContain(SCANNER_USER_AGENT);
  expect(html).toContain('does not pretend to be Googlebot');
  // No scan reads robots.txt before it visits, so the page must not say a rule there helps.
  expect(html).toMatch(/robots\.txt<\/code> does not stop it/);
});

test('the AI readability check sends the user agent /bot publishes', async () => {
  const { AEO_SCANNER_USER_AGENT } = await import('@slop-detect/core');
  const { onRequestPost } = await import('../functions/api/aeo.ts');
  const sent = new Set();
  vi.stubGlobal('fetch', async (_url, init) => {
    sent.add(new Headers(init?.headers).get('user-agent').replace(/ SearchProbe\/1\.0$/, ''));
    return new Response('<html><body><h1>Hi</h1></body></html>', {
      headers: { 'content-type': 'text/html' },
    });
  });
  try {
    await onRequestPost({
      request: new Request('https://slop-detect.com/api/aeo', {
        method: 'POST',
        body: JSON.stringify({ url: 'https://ex.com/' }),
      }),
    });
  } finally {
    vi.unstubAllGlobals();
  }
  expect([...sent]).toEqual([AEO_SCANNER_USER_AGENT]);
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
