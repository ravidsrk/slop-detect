// Email sender + alert-copy builders + monitoring sweep + confirm flow.

import { test, expect } from 'vitest';
import { sendEmail, emailConfigured } from '../functions/_email.ts';
import { buildVerificationEmail, buildRegressionAlert, mailFooter } from '../functions/_alerts.ts';
import { monitorSweep } from '../functions/_sweep.ts';
import { issueWatchToken, consumeWatchToken, getWatch } from '../functions/_shared.ts';
import {
  onRequestGet as confirmGet,
  onRequestPost as confirmPost,
} from '../functions/api/watch/confirm.tsx';

function makeKv(seed = {}) {
  const store = new Map(
    Object.entries(seed).map(([k, v]) => [k, typeof v === 'string' ? { value: v } : v])
  );
  return {
    store,
    async get(k) {
      return store.has(k) ? store.get(k).value : null;
    },
    async put(k, v, opts = {}) {
      store.set(k, { value: v, metadata: opts.metadata });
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

// ── email sender ─────────────────────────────────────────────────────────────
test('emailConfigured reflects RESEND_API_KEY + ALERT_FROM', () => {
  expect(emailConfigured({})).toBe(false);
  expect(emailConfigured({ RESEND_API_KEY: 'x' })).toBe(false);
  expect(emailConfigured({ RESEND_API_KEY: 'x', ALERT_FROM: 'a@b.com' })).toBe(true);
});

test('sendEmail no-ops (does not throw) when no provider is configured', async () => {
  let called = false;
  const r = await sendEmail({}, { to: 'a@b.com', subject: 's', text: 't' }, async () => {
    called = true;
    return new Response('', { status: 200 });
  });
  expect(r.sent).toBe(false);
  expect(r.reason).toBe('no_provider');
  expect(called, 'must not hit the network without a provider').toBe(false);
});

test('sendEmail posts to Resend when configured', async () => {
  const env = { RESEND_API_KEY: 'k', ALERT_FROM: 'Slop <a@slop-detect.com>' };
  let seen = null;
  const fetchImpl = async (url, init) => {
    seen = { url, body: JSON.parse(init.body), auth: init.headers.Authorization };
    return new Response(JSON.stringify({ id: 'em_1' }), { status: 200 });
  };
  const r = await sendEmail(env, { to: 'dev@x.io', subject: 'Hi', text: 'Body' }, fetchImpl);
  expect(r.sent).toBe(true);
  expect(r.id).toBe('em_1');
  expect(seen.url).toMatch(/api\.resend\.com/);
  expect(seen.body.to[0]).toBe('dev@x.io');
  expect(seen.auth).toBe('Bearer k');
});

test('sendEmail reports failure but does not throw on a non-2xx', async () => {
  const env = { RESEND_API_KEY: 'k', ALERT_FROM: 'a@b.com' };
  const r = await sendEmail(
    env,
    { to: 'd@x.io', subject: 's', text: 't' },
    async () => new Response('nope', { status: 422 })
  );
  expect(r.sent).toBe(false);
  expect(r.reason).toBe('http_422');
});

// ── copy builders ────────────────────────────────────────────────────────────
test('verification email carries the confirm link and a privacy line', () => {
  const m = buildVerificationEmail(
    'example.com',
    'https://slop-detect.com/api/watch/confirm?token=abc'
  );
  expect(m.subject).toMatch(/example\.com/);
  expect(m.text).toMatch(/confirm\?token=abc/);
  expect(m.text).toMatch(/privacy/i);
});

test('regression alert shows baseline vs now, tier drop, and unsubscribe', () => {
  // T-31: unsubscribe copy is caller-provided footer (a real one-click URL),
  // not the old hardcoded "reply, or POST" line that promised a path which
  // never existed (no inbound handler).
  const footer = mailFooter({
    postal: '123 Example St',
    unsubUrl: 'https://slop-detect.com/api/watch/unsubscribe?token=t',
  });
  const m = buildRegressionAlert(
    'example.com',
    { score: 8, grade: 'A-', tier: 'Clean' },
    { score: 30, grade: 'C', tier: 'Heavy' },
    { resultUrl: 'https://slop-detect.com/r/abc', footer }
  );
  expect(m.subject).toMatch(/example\.com/);
  expect(m.text).toMatch(/A-/);
  expect(m.text).toMatch(/Heavy/);
  expect(m.text).toMatch(/Clean → Heavy/);
  expect(m.text).toMatch(/\/r\/abc/);
  expect(m.text).toMatch(/unsubscribe/i);
  expect(m.text).toContain('/api/watch/unsubscribe?token=t');
  expect(m.text).toContain('123 Example St');
});

test('emails speak the language of the site, and say which way is worse', () => {
  const at = (score, tier, grade) => ({ score, tier, grade });
  const slipped = buildRegressionAlert('example.com', at(8, 'Clean', 'A-'), at(30, 'Heavy', 'D+'));
  expect(slipped.subject).toBe('example.com slipped from Clean to Heavy');
  expect(slipped.text).toContain('22 points worse');
  // Same band, more points: the subject must not claim a band changed.
  const more = buildRegressionAlert('example.com', at(12, 'Mild', 'B+'), at(20, 'Mild', 'B-'));
  expect(more.subject).toBe('example.com is 8 points worse');
  expect(more.text).not.toContain('→');
  for (const m of [slipped, more, buildVerificationEmail('example.com', 'https://x/c')])
    expect(`${m.subject} ${m.text}`).not.toMatch(/regress|fingerprint|baseline|opt-in|·|—/i);
});

// ── sweep logic ──────────────────────────────────────────────────────────────
function sweepHarness(watches) {
  const store = new Map(watches.map((w) => [w.domain, { ...w }]));
  const sent = [];
  return {
    store,
    sent,
    run: (opts = {}) =>
      monitorSweep({
        watches: [...store.values()],
        scanDomain: async () => {}, // scan is a no-op; we pre-set state
        getWatch: async (d) => store.get(d) || null,
        putWatch: async (w) => store.set(w.domain, w),
        sendAlert: async (w) => {
          sent.push(w.domain);
          return { sent: true };
        },
        ...opts,
      }),
  };
}

test('sweep alerts a verified, regressed, not-yet-notified domain exactly once', async () => {
  const h = sweepHarness([{ domain: 'a.com', verified: true, regressed: true, notified: false }]);
  const s1 = await h.run();
  expect(s1.alerted).toBe(1);
  expect(h.sent).toEqual(['a.com']);
  expect(h.store.get('a.com').notified).toBe(true);
  // Second sweep: already notified → no duplicate alert.
  const s2 = await h.run();
  expect(s2.alerted).toBe(0);
  expect(h.sent).toEqual(['a.com']);
});

test('sweep skips unverified domains (consent gate)', async () => {
  const h = sweepHarness([{ domain: 'a.com', verified: false, regressed: true, notified: false }]);
  const s = await h.run();
  expect(s.skippedUnverified).toBe(1);
  expect(s.alerted).toBe(0);
  expect(h.sent).toEqual([]);
});

test('sweep does not alert a verified domain that is not regressed', async () => {
  const h = sweepHarness([{ domain: 'a.com', verified: true, regressed: false, notified: false }]);
  const s = await h.run();
  expect(s.alerted).toBe(0);
});

test('sweep respects max and records errors without aborting', async () => {
  const watches = [
    { domain: 'a.com', verified: true, regressed: true, notified: false },
    { domain: 'b.com', verified: true, regressed: true, notified: false },
  ];
  const store = new Map(watches.map((w) => [w.domain, { ...w }]));
  const s = await monitorSweep({
    watches: [...store.values()],
    scanDomain: async (w) => {
      if (w.domain === 'a.com') throw new Error('scan failed');
    },
    getWatch: async (d) => store.get(d) || null,
    putWatch: async (w) => store.set(w.domain, w),
    sendAlert: async () => ({ sent: true }),
    max: 5,
  });
  expect(s.errors).toBe(1); // a.com threw
  expect(s.alerted).toBe(1); // b.com still alerted
});

// ── token + confirm flow ─────────────────────────────────────────────────────
test('issue/consume token is single-use', async () => {
  const kv = makeKv();
  const token = await issueWatchToken(kv, 'example.com', 'O@x.io');
  expect(token && token.length >= 16).toBeTruthy();
  expect(await consumeWatchToken(kv, token)).toEqual({ domain: 'example.com', email: 'o@x.io' });
  expect(await consumeWatchToken(kv, token), 'second use is rejected').toBe(null);
});

test('GET /api/watch/confirm renders POST confirmation form; POST flips the watch to verified', async () => {
  const kv = makeKv({
    'w:example.com': JSON.stringify({ domain: 'example.com', email: 'o@x.io', verified: false }),
  });
  const token = await issueWatchToken(kv, 'example.com', 'o@x.io');
  const getRes = await confirmGet({
    request: { url: `https://slop-detect.com/api/watch/confirm?token=${token}` },
    env: { RESULTS: kv },
  });
  expect(getRes.status).toBe(200);
  expect(getRes.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(await getRes.text()).toMatch(/Confirm monitoring/i);
  expect((await getWatch(kv, 'example.com')).verified).toBe(false);

  const res = await confirmPost({
    request: new Request(`https://slop-detect.com/api/watch/confirm?token=${token}`, {
      method: 'POST',
      headers: { Origin: 'https://slop-detect.com' },
    }),
    env: { RESULTS: kv },
  });
  expect(res.status).toBe(200);
  expect(await res.text()).toMatch(/all set/i);
  expect((await getWatch(kv, 'example.com')).verified).toBe(true);
});

// The page behind the link says what a press will do. Reading it must not use the link up,
// and a dead link says so at once instead of offering a button that fails.
test('GET /api/watch/confirm names the site, and what goes public, without using the link up', async () => {
  const kv = makeKv({
    'w:example.com': JSON.stringify({
      domain: 'example.com',
      email: 'o@x.io',
      verified: false,
      listed: true,
      lastScore: 31,
      lastTier: 'Heavy',
    }),
  });
  const token = await issueWatchToken(kv, 'example.com', 'o@x.io');
  const open = () =>
    confirmGet({
      request: { url: `https://slop-detect.com/api/watch/confirm?token=${token}` },
      env: { RESULTS: kv },
    });
  for (let i = 0; i < 2; i++) {
    const html = (await (await open()).text()).match(/<main[\s\S]*<\/main>/)[0];
    expect(html).toContain('Switch on alerts for example.com?');
    expect(html).toContain('public directory');
    expect(html).toContain('method="post"');
    expect(html, 'no score before the address is confirmed').not.toMatch(/\b31\b/);
    expect(html).not.toContain('o@x.io');
  }
  expect((await getWatch(kv, 'example.com')).verified).toBe(false);

  await consumeWatchToken(kv, token);
  const used = await open();
  expect(used.status).toBe(410);
  expect(await used.text()).not.toContain('method="post"');
});

test('a token issued to a replaced unverified claim cannot verify the new email', async () => {
  // Attacker claims the domain with their own address and receives a token…
  const kv = makeKv({
    'w:example.com': JSON.stringify({
      domain: 'example.com',
      email: 'attacker@evil.io',
      verified: false,
      listed: true,
    }),
  });
  const token = await issueWatchToken(kv, 'example.com', 'attacker@evil.io');
  // …then replaces the unverified claim with the victim's address.
  await kv.put(
    'w:example.com',
    JSON.stringify({ domain: 'example.com', email: 'victim@x.io', verified: false, listed: true })
  );
  const res = await confirmPost({
    request: new Request(`https://slop-detect.com/api/watch/confirm?token=${token}`, {
      method: 'POST',
      headers: { Origin: 'https://slop-detect.com' },
    }),
    env: { RESULTS: kv },
  });
  expect(res.status).toBe(410);
  const w = await getWatch(kv, 'example.com');
  expect(w.verified).toBe(false);
  expect(kv.store.has('l:example.com'), 'no public listing published').toBe(false);
});

test('a legacy domain-only token no longer verifies a watch', async () => {
  const kv = makeKv({
    'w:example.com': JSON.stringify({ domain: 'example.com', email: 'o@x.io', verified: false }),
    'wv:legacytoken': 'example.com',
  });
  const res = await confirmPost({
    request: new Request('https://slop-detect.com/api/watch/confirm?token=legacytoken', {
      method: 'POST',
      headers: { Origin: 'https://slop-detect.com' },
    }),
    env: { RESULTS: kv },
  });
  expect(res.status).toBe(410);
  expect((await getWatch(kv, 'example.com')).verified).toBe(false);
});

test('POST /api/watch/confirm rejects a bad/expired token with 410', async () => {
  const kv = makeKv();
  const res = await confirmPost({
    request: new Request('https://slop-detect.com/api/watch/confirm?token=nope', {
      method: 'POST',
      headers: { Origin: 'https://slop-detect.com' },
    }),
    env: { RESULTS: kv },
  });
  expect(res.status).toBe(410);
});

test('prefetch GET /api/watch/confirm preserves token; POST confirms the watch', async () => {
  const kv = makeKv({
    'w:prefetch.example.com': JSON.stringify({
      domain: 'prefetch.example.com',
      email: 'o@x.io',
      verified: false,
    }),
  });
  const token = await issueWatchToken(kv, 'prefetch.example.com', 'o@x.io');
  const preRes = await confirmGet({
    request: new Request(`https://slop-detect.com/api/watch/confirm?token=${token}`, {
      headers: { 'Sec-Purpose': 'prefetch' },
    }),
    env: { RESULTS: kv },
  });
  expect(preRes.status).toBe(200);
  expect((await getWatch(kv, 'prefetch.example.com')).verified).toBe(false);

  const postRes = await confirmPost({
    request: new Request(`https://slop-detect.com/api/watch/confirm?token=${token}`, {
      method: 'POST',
    }),
    env: { RESULTS: kv },
  });
  expect(postRes.status).toBe(200);
  expect((await getWatch(kv, 'prefetch.example.com')).verified).toBe(true);
});
