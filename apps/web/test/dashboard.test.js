// Agency dashboard (P2b): HMAC sessions, magic-link tokens, the link endpoint's
// anti-enumeration guarantee, and the /dashboard page's auth + isolation.

import { test, expect, afterEach } from 'vitest';
import {
  signSession,
  verifySession,
  sessionCookie,
  clearSessionCookie,
  readSessionToken,
} from '../functions/_session.ts';
import {
  issueDashboardToken,
  consumeDashboardToken,
  listWatchesByEmail,
  emailIndexKey,
  getEmailDomains,
} from '../functions/_shared.ts';
import { buildDashboardLinkEmail } from '../functions/_alerts.ts';
import { onRequestPost as linkPost, dashLinkAllowed } from '../functions/api/dashboard/link.ts';
import { onRequestGet as dashGet, onRequestPost as dashPost } from '../functions/dashboard.tsx';

const SECRET = 'test-secret-0123456789';

function makeKv(seed = {}) {
  const store = new Map(
    Object.entries(seed).map(([k, v]) => [k, typeof v === 'string' ? { value: v } : v])
  );
  return {
    store,
    async get(k) {
      return store.has(k) ? store.get(k).value : null;
    },
    async put(k, v, o = {}) {
      store.set(k, { value: v, metadata: o.metadata, ttl: o.expirationTtl });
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

const watch = (domain, email, over = {}) =>
  JSON.stringify({
    domain,
    email,
    verified: true,
    lastScore: 8,
    lastGrade: 'A-',
    lastTier: 'Clean',
    ...over,
  });

async function seedWatches(kv, entries) {
  const byEmail = {};
  for (const { domain, email, over = {} } of entries) {
    const normalized = String(email).trim().toLowerCase();
    kv.store.set(`w:${domain}`, { value: watch(domain, normalized, over) });
    byEmail[normalized] = byEmail[normalized] || [];
    byEmail[normalized].push(domain);
  }
  for (const [email, domains] of Object.entries(byEmail)) {
    const key = await emailIndexKey(email);
    kv.store.set(key, { value: JSON.stringify(domains) });
  }
}

function getReq(url, cookie) {
  return { url, headers: { get: (k) => (k.toLowerCase() === 'cookie' ? cookie || null : null) } };
}
function postReq(body) {
  return { url: 'https://slop-detect.com/api/dashboard/link', json: async () => body };
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// ── sessions ─────────────────────────────────────────────────────────────────
test('session round-trips; tampering, expiry, and wrong secret all reject', async () => {
  const tok = await signSession('a@x.io', SECRET);
  expect(await verifySession(tok, SECRET)).toBe('a@x.io');

  // Tampered signature (flip the last nibble to a *different* value — the old
  // `slice(0, -2) + 'ff'` was a no-op 1/256 runs when the sig already ended in ff).
  const badSig = tok.slice(0, -1) + (tok.endsWith('0') ? '1' : '0');
  expect(await verifySession(badSig, SECRET)).toBe(null);
  // Tampered payload (forge a different email, keep the old signature).
  const [, sig] = [tok.slice(0, tok.lastIndexOf('.')), tok.slice(tok.lastIndexOf('.') + 1)];
  const forged =
    btoa(JSON.stringify({ e: 'evil@x.io', x: Date.now() + 9e9 })).replace(/=+$/, '') + '.' + sig;
  expect(await verifySession(forged, SECRET)).toBe(null);
  // Expired.
  const old = await signSession('a@x.io', SECRET, { ttlMs: 1000, now: Date.now() - 5000 });
  expect(await verifySession(old, SECRET)).toBe(null);
  // Wrong secret.
  expect(await verifySession(tok, 'other-secret')).toBe(null);
});

test('session cookie is HttpOnly+Secure and readable back off the request', async () => {
  const tok = await signSession('a@x.io', SECRET);
  const cookie = sessionCookie(tok);
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/Secure/);
  expect(cookie).toMatch(/SameSite=Lax/);
  expect(readSessionToken(getReq('https://x/', cookie.split(';')[0]))).toBe(tok);
  expect(clearSessionCookie()).toMatch(/Max-Age=0/);
});

// ── tokens + per-email listing ───────────────────────────────────────────────
test('dashboard tokens are single-use', async () => {
  const kv = makeKv();
  const t = await issueDashboardToken(kv, 'a@x.io');
  expect(await consumeDashboardToken(kv, t)).toBe('a@x.io');
  expect(await consumeDashboardToken(kv, t)).toBe(null);
});

test('listWatchesByEmail returns only that owner, case-normalized', async () => {
  const kv = makeKv();
  await seedWatches(kv, [
    { domain: 'a.com', email: 'agency@x.io' },
    { domain: 'b.com', email: 'agency@x.io' },
    { domain: 'c.com', email: 'other@y.io' },
  ]);
  const mine = await listWatchesByEmail(kv, '  Agency@X.io ');
  expect(mine.map((w) => w.domain).sort()).toEqual(['a.com', 'b.com']);
});

// ── /api/dashboard/link ──────────────────────────────────────────────────────
const LIVE_ENV = { RESEND_API_KEY: 'k', ALERT_FROM: 'a@slop-detect.com', SESSION_SECRET: SECRET };

test('link endpoint is configured-off without provider/secret', async () => {
  const res = await linkPost({ request: postReq({ email: 'a@x.io' }), env: { RESULTS: makeKv() } });
  expect(res.status).toBe(503);
});

test('link endpoint never reveals whether an email has watches (anti-enumeration)', async () => {
  const sent = [];
  globalThis.fetch = async (url, opts) => {
    sent.push(JSON.parse(opts.body));
    return new Response('{}', { status: 200 });
  };
  const kv = makeKv();
  await seedWatches(kv, [{ domain: 'a.com', email: 'known@x.io' }]);
  const env = { RESULTS: kv, RATE_LIMIT: makeKv(), ...LIVE_ENV };
  const deferred = [];
  const waitUntil = (task) => deferred.push(task);

  const r1 = await linkPost({
    request: postReq({ email: 'known@x.io' }),
    env,
    waitUntil,
  });
  const r2 = await linkPost({
    request: postReq({ email: 'unknown@x.io' }),
    env,
    waitUntil,
  });
  const [b1, b2] = [await r1.json(), await r2.json()];
  expect(r1.status).toBe(r2.status);
  expect(b1, 'identical bodies for known and unknown emails').toEqual(b2);

  expect(deferred.length).toBe(1);
  await deferred[0];

  // …but only the known email actually got a message, with a token link in it.
  expect(sent.length).toBe(1);
  expect(sent[0].to[0]).toBe('known@x.io');
  expect(sent[0].text).toMatch(/\/dashboard\?token=/);
});

test('dashlink rate counter carries a 1h TTL (KV_TTL.md)', async () => {
  globalThis.fetch = async () => new Response('{}', { status: 200 });
  const kv = makeKv();
  await seedWatches(kv, [{ domain: 'a.com', email: 'known@x.io' }]);
  const rate = makeKv();
  const env = { RESULTS: kv, RATE_LIMIT: rate, ...LIVE_ENV };
  const deferred = [];
  await linkPost({
    request: postReq({ email: 'known@x.io' }),
    env,
    waitUntil: (task) => deferred.push(task),
  });
  for (const d of deferred) await d;
  const hit = [...rate.store.entries()].find(([k]) => k.startsWith('rl:dashlink:'));
  expect(hit, 'expected a dashlink counter write').toBeDefined();
  expect(hit[1].ttl).toBe(3600);
});

test('link endpoint defers rate-limit work to waitUntil (latency-safe anti-enumeration)', async () => {
  const kv = makeKv();
  await seedWatches(kv, [{ domain: 'a.com', email: 'known@x.io' }]);
  let rateLimitGets = 0;
  let rateLimitGetsAtWaitUntil = -1;
  const rateLimitKv = {
    async get(k) {
      rateLimitGets += 1;
      await new Promise((r) => setTimeout(r, 80));
      return kv.get(k);
    },
    async put(k, v, o) {
      return kv.put(k, v, o);
    },
  };
  const deferred = [];
  const waitUntil = (task) => {
    rateLimitGetsAtWaitUntil = rateLimitGets;
    deferred.push(task);
  };
  const env = { RESULTS: kv, RATE_LIMIT: rateLimitKv, ...LIVE_ENV };

  const t0 = performance.now();
  await linkPost({ request: postReq({ email: 'known@x.io' }), env, waitUntil });
  const knownMs = performance.now() - t0;

  const t1 = performance.now();
  await linkPost({ request: postReq({ email: 'unknown@x.io' }), env, waitUntil });
  const unknownMs = performance.now() - t1;

  expect(rateLimitGetsAtWaitUntil, 'RATE_LIMIT not touched when waitUntil is registered').toBe(0);
  expect(Math.abs(knownMs - unknownMs), 'known vs unknown response timing').toBeLessThan(30);
  expect(deferred.length).toBe(1);

  await deferred[0];
  expect(rateLimitGets, 'RATE_LIMIT checked only inside deferred send').toBeGreaterThan(0);
});

test('link endpoint rate-limits magic-link sends per email (anti-bombing)', async () => {
  const sent = [];
  globalThis.fetch = async (_url, opts) => {
    sent.push(JSON.parse(opts.body));
    return new Response('{}', { status: 200 });
  };
  const kv = makeKv();
  // Own address: the isolate send-counter persists across tests in this file
  // (like a production isolate), so send-triggering tests can't share emails.
  await seedWatches(kv, [{ domain: 'a.com', email: 'capped@x.io' }]);
  const env = { RESULTS: kv, RATE_LIMIT: kv, ...LIVE_ENV };

  for (let i = 0; i < 4; i++) {
    const res = await linkPost({ request: postReq({ email: 'capped@x.io' }), env });
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
  }
  expect(sent.length).toBe(3);
});

test('dashLinkAllowed: a same-isolate burst cannot overshoot 3/hour (T-11)', async () => {
  // Slow the KV puts so every caller reads before any write lands — pure KV
  // get→put would allow all 10; the isolate counter must hold the line at 3.
  const kv = makeKv();
  const slowPut = kv.put.bind(kv);
  kv.put = async (...a) => {
    await new Promise((r) => setTimeout(r, 15));
    return slowPut(...a);
  };
  const results = await Promise.all(
    Array.from({ length: 10 }, () => dashLinkAllowed(kv, 'burst-dl@x.io'))
  );
  expect(results.filter(Boolean).length).toBe(3);
});

test('dashLinkAllowed: a KV deny does not leak isolate budget (T-11)', async () => {
  const { emailHash } = await import('../functions/_shared.ts');
  const key = `rl:dashlink:${await emailHash('leak-dl@x.io')}`;
  const kv = makeKv({ [key]: '3' });
  // Three KV denies (isolate counter passes, KV refuses)...
  expect(await dashLinkAllowed(kv, 'leak-dl@x.io')).toBe(false);
  expect(await dashLinkAllowed(kv, 'leak-dl@x.io')).toBe(false);
  expect(await dashLinkAllowed(kv, 'leak-dl@x.io')).toBe(false);
  // ...then the window key expires: the next send must work, proving each
  // deny returned its isolate unit instead of wedging the address.
  await kv.delete(key);
  expect(await dashLinkAllowed(kv, 'leak-dl@x.io')).toBe(true);
});

test('dashLinkAllowed: a concurrent burst against a full KV budget leaks nothing (T-11)', async () => {
  const { emailHash } = await import('../functions/_shared.ts');
  const key = `rl:dashlink:${await emailHash('race-dl@x.io')}`;
  const kv = makeKv({ [key]: '3' });
  // Six at once vs a full KV budget: 3 admitted-then-KV-denied, 3 over-cap.
  // Every unit must be released — none of the six sent anything.
  const denied = await Promise.all(
    Array.from({ length: 6 }, () => dashLinkAllowed(kv, 'race-dl@x.io'))
  );
  expect(denied.every((d) => d === false)).toBe(true);
  // Window clears: a FULL fresh budget must remain, proving no leaked units.
  await kv.delete(key);
  expect(await dashLinkAllowed(kv, 'race-dl@x.io')).toBe(true);
  expect(await dashLinkAllowed(kv, 'race-dl@x.io')).toBe(true);
  expect(await dashLinkAllowed(kv, 'race-dl@x.io')).toBe(true);
  expect(await dashLinkAllowed(kv, 'race-dl@x.io')).toBe(false);
});

test('dashboard link email copy: single-use, 15 minutes, privacy', () => {
  const m = buildDashboardLinkEmail('https://slop-detect.com/dashboard?token=abc', 3);
  expect(m.text).toMatch(/token=abc/);
  expect(m.text).toMatch(/single-use/);
  expect(m.text).toMatch(/15 minutes/);
  expect(m.text).toMatch(/privacy/i);
});

// ── /dashboard page ──────────────────────────────────────────────────────────
test('/dashboard is configured-off without SESSION_SECRET', async () => {
  const res = await dashGet({
    request: getReq('https://slop-detect.com/dashboard'),
    env: { RESULTS: makeKv() },
  });
  expect(await res.text()).toMatch(/not configured/i);
});

test('link endpoint reads exactly one RESULTS index key per lookup [COST-2]', async () => {
  const kv = makeKv();
  await seedWatches(kv, [{ domain: 'a.com', email: 'cost2@x.io' }]);
  let resultsGets = 0;
  const resultsKv = {
    ...kv,
    async get(k) {
      resultsGets += 1;
      return kv.get(k);
    },
  };
  const env = { RESULTS: resultsKv, RATE_LIMIT: makeKv(), ...LIVE_ENV };
  globalThis.fetch = async () => new Response('{}', { status: 200 });

  await linkPost({ request: postReq({ email: 'cost2@x.io' }), env });
  // O(1) point-reads (no KV list scans): 1 index lookup + 1 watch verify check
  // + 1 bounce-suppression check + 1 funnel-blob read = 4.
  expect(resultsGets, 'lookup + watch verify + suppression + funnel reads').toBe(4);
  expect(await getEmailDomains(kv, 'cost2@x.io')).toEqual(['a.com']);
});

test('/dashboard without a cookie shows the login form, no domains', async () => {
  const kv = makeKv();
  await seedWatches(kv, [{ domain: 'a.com', email: 'agency@x.io' }]);
  const res = await dashGet({
    request: getReq('https://slop-detect.com/dashboard'),
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  const html = await res.text();
  expect(html).toMatch(/Sign in to your dashboard/);
  expect(html.includes('a.com'), 'no domains before auth').toBeFalsy();
});

test('GET /dashboard?token=... renders POST confirmation without burning; POST mints __Host-sd_session and redirects clean', async () => {
  const kv = makeKv();
  await seedWatches(kv, [{ domain: 'a.com', email: 'agency@x.io' }]);
  const t = await issueDashboardToken(kv, 'agency@x.io');
  const getRes = await dashGet({
    request: getReq(`https://slop-detect.com/dashboard?token=${t}`),
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  expect(getRes.status).toBe(200);
  expect(getRes.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(await getRes.text()).toMatch(/Continue to your dashboard/i);

  const res = await dashPost({
    request: new Request(`https://slop-detect.com/dashboard?token=${t}`, {
      method: 'POST',
      headers: { Origin: 'https://slop-detect.com' },
    }),
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  expect(res.status).toBe(302);
  expect(res.headers.get('Location')).toBe('https://slop-detect.com/dashboard');
  const setCookie = res.headers.get('Set-Cookie');
  expect(setCookie).toMatch(/__Host-sd_session=/);
  // The minted cookie verifies back to the email.
  const minted = setCookie.match(/__Host-sd_session=([^;]+)/)[1];
  expect(await verifySession(minted, SECRET)).toBe('agency@x.io');
  // And the token burned.
  expect(await consumeDashboardToken(kv, t)).toBe(null);
});

test('POST with a bad/expired token falls back to login with an expiry note', async () => {
  const res = await dashPost({
    request: new Request('https://slop-detect.com/dashboard?token=nope', {
      method: 'POST',
      headers: { Origin: 'https://slop-detect.com' },
    }),
    env: { RESULTS: makeKv(), SESSION_SECRET: SECRET },
  });
  expect(await res.text()).toMatch(/expired or was already used/i);
});

test('a signed-in agency sees ONLY its own domains — never another owner’s', async () => {
  const kv = makeKv();
  await seedWatches(kv, [
    {
      domain: 'a.com',
      email: 'agency@x.io',
      over: { systemRegressed: true, lastSystemTier: 'Drifting' },
    },
    { domain: 'b.com', email: 'agency@x.io' },
    { domain: 'secret.com', email: 'other@y.io' },
  ]);
  const tok = await signSession('agency@x.io', SECRET);
  const res = await dashGet({
    request: getReq('https://slop-detect.com/dashboard', `sd_session=${tok}`),
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  const html = await res.text();
  expect(html).toMatch(/a\.com/);
  expect(html).toMatch(/b\.com/);
  expect(html, 'drift flag surfaced').toMatch(/drifted/);
  expect(html, 'per-domain report linked').toMatch(/\/report\/a\.com/);
  expect(html.includes('secret.com'), 'another owner’s domain must never render').toBeFalsy();
  expect(html.includes('other@y.io'), 'another owner’s email must never render').toBeFalsy();
});

test('POST ?logout=1 clears the cookie, revokes prior sessions, and returns to login (GET does not logout)', async () => {
  const kv = makeKv();
  const tok = await signSession('agency@x.io', SECRET, { now: Date.now() - 2000 });
  const getRes = await dashGet({
    request: getReq('https://slop-detect.com/dashboard?logout=1', `__Host-sd_session=${tok}`),
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  expect(getRes.headers.get('Set-Cookie')).toBeNull();

  const res = await dashPost({
    request: new Request('https://slop-detect.com/dashboard?logout=1', {
      method: 'POST',
      headers: {
        Origin: 'https://slop-detect.com',
        Cookie: `__Host-sd_session=${tok}`,
      },
    }),
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  expect(res.headers.get('Set-Cookie')).toMatch(/Max-Age=0/);
  expect(await res.text()).toMatch(/Sign in to your dashboard/);
  // Revocation prevents replaying the logged-out cookie (#382).
  expect(await verifySession(tok, SECRET, { kv })).toBeNull();
});

test('prefetch GET /dashboard?token=... does not burn the single-use token; POST exchanges it', async () => {
  const kv = makeKv();
  await seedWatches(kv, [{ domain: 'a.com', email: 'agency@x.io' }]);
  const t = await issueDashboardToken(kv, 'agency@x.io');
  const prefetchReq = new Request(`https://slop-detect.com/dashboard?token=${t}`, {
    headers: { 'Sec-Purpose': 'prefetch' },
  });
  const preRes = await dashGet({
    request: prefetchReq,
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  expect(preRes.status).toBe(200);
  expect(await preRes.text()).toMatch(/Continue to your dashboard/);

  // Token must still be unburned for POST exchange.
  const postRes = await dashPost({
    request: new Request(`https://slop-detect.com/dashboard?token=${t}`, {
      method: 'POST',
      headers: { Origin: 'https://slop-detect.com' },
    }),
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  expect(postRes.status).toBe(302);
  expect(postRes.headers.get('Set-Cookie')).toMatch(/sd_session=/);
});

test('POST /dashboard?logout=1 rejects foreign origins and clears cookie for same-origin', async () => {
  const bad = await dashPost({
    request: new Request('https://slop-detect.com/dashboard?logout=1', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    }),
    env: { RESULTS: makeKv(), SESSION_SECRET: SECRET },
  });
  expect(bad.status).toBe(403);

  const ok = await dashPost({
    request: new Request('https://slop-detect.com/dashboard?logout=1', {
      method: 'POST',
      headers: { Origin: 'https://slop-detect.com' },
    }),
    env: { RESULTS: makeKv(), SESSION_SECRET: SECRET },
  });
  expect(ok.status).toBe(200);
  expect(ok.headers.get('Set-Cookie')).toMatch(/Max-Age=0/);
});

// ── what the owner reads ─────────────────────────────────────────────────────
async function signedIn(entries) {
  const kv = makeKv();
  await seedWatches(kv, entries);
  const tok = await signSession('agency@x.io', SECRET);
  const res = await dashGet({
    request: getReq('https://slop-detect.com/dashboard', `sd_session=${tok}`),
    env: { RESULTS: kv, SESSION_SECRET: SECRET },
  });
  return res.text();
}
const mine = (domain, over) => ({ domain, email: 'agency@x.io', over });

test('domains that need a look come first, with the reason in words', async () => {
  const html = await signedIn([
    mine('a-fine.com', { baselineScore: 8, baselineAt: '2026-11-03T04:00:00.000Z' }),
    mine('z-worse.com', {
      baselineScore: 6,
      baselineAt: '2026-11-03T04:00:00.000Z',
      lastScore: 31,
      lastGrade: 'D+',
      lastTier: 'Heavy',
      regressed: true,
    }),
  ]);
  expect(html.indexOf('z-worse.com')).toBeLessThan(html.indexOf('a-fine.com'));
  expect(html).toContain('2 domains. 1 needs a look.');
  expect(html).toContain('Slipped from 6 to 31 since 3 November 2026');
  expect(html).toContain('No change since 3 November 2026');
});

test('a rise too small for an alert is said, not reported as no change', async () => {
  const html = await signedIn([
    mine('a.com', { baselineScore: 4, lastScore: 6, baselineAt: '2026-11-03T04:00:00.000Z' }),
  ]);
  expect(html).toContain('2 points worse than on 3 November 2026, too little for an alert');
  expect(html).toContain('1 domain. Nothing needs a look today.');
});

test('an unconfirmed domain never claims to be in the directory', async () => {
  const html = await signedIn([mine('a.com', { verified: false, listed: true })]);
  expect(html).toContain('1 domain. 1 waits for your confirmation.');
  expect(html).toContain('Joins the directory once confirmed');
  expect(html).not.toContain('Listed in the directory');
});

test('a domain nobody scanned yet offers a scan and no empty report', async () => {
  const html = await signedIn([
    mine('a.com', { lastScore: null, lastGrade: null, lastTier: null }),
  ]);
  expect(html).toContain('Not scanned yet');
  expect(html).toContain('/?url=a.com');
  expect(html).not.toContain('/report/a.com');
});

test('the signed-in script parses, and stopping asks before it deletes', async () => {
  const html = await signedIn([mine('a.com', { listed: true })]);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  expect(scripts.length).toBeGreaterThan(0);
  for (const s of scripts) expect(() => new Function(s)).not.toThrow();
  expect(html).toMatch(
    /Stop watching a\.com\? We delete its starting score\s+and take it off the directory\./
  );
  expect(html).toMatch(/<div class="d-ask" hidden=""/);
});

test('a visitor to a server without sign-in never reads its settings', async () => {
  const res = await dashGet({
    request: getReq('https://slop-detect.com/dashboard'),
    env: { RESULTS: makeKv() },
  });
  expect(res.status).toBe(503);
  expect(await res.text()).not.toMatch(/SESSION_SECRET|RESEND|MAIL_/);
  const link = await linkPost({
    request: postReq({ email: 'a@x.io' }),
    env: { RESULTS: makeKv() },
  });
  expect((await link.json()).message).not.toMatch(/SESSION_SECRET|provider/);
});
