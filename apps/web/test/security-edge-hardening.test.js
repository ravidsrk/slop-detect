// Security & reliability regression tests for issues #370, #372, #379, #381,
// #382, #384, #386, and #389.

import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateScanUrl, isSameSiteRedirect } from '../functions/_ssrf.ts';
import { onRequestPost as fixPromptPost } from '../functions/api/fix-prompt.ts';
import { onRequestPost as mcpPost } from '../functions/mcp.ts';
import { onRequestPost as watchPost } from '../functions/api/watch.ts';
import { onRequestGet as scoreGet } from '../functions/score/[domain].tsx';
import { signSession, verifySession, revokeSessionsForEmail } from '../functions/_session.ts';
import { saveResult, recordScan, putWatch } from '../functions/_shared.ts';
import {
  evaluateNetlifyGate,
  onPostBuild,
} from '../../../packages/netlify-plugin-slop-detect/index.js';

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

describe('#372 SSRF & redirect hardening', () => {
  test('blocks Teredo 2001::/32, userinfo credentials, and single-label internal hosts', () => {
    for (const bad of [
      'http://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/',
      'https://user:pass@example.com/',
      'http://metadata/',
      'http://[::ffff:0:169.254.169.254]/',
      'http://[64:ff9b::169.254.169.254]/',
      'http://[2002:a9fe:a9fe::1]/',
      'http://[ff02::1]/',
      'http://198.18.0.1/',
    ]) {
      const r = validateScanUrl(bad);
      expect(r.error, `expected ${bad} to be blocked`).toBeTruthy();
      expect(r.status).toBe(400);
    }
  });

  test('isSameSiteRedirect rejects cross-tenant public-suffix siblings', () => {
    expect(isSameSiteRedirect('https://a.co.uk/', 'https://b.co.uk/')).toBe(false);
    expect(isSameSiteRedirect('https://a.pages.dev/', 'https://b.pages.dev/')).toBe(false);
    expect(isSameSiteRedirect('https://a.github.io/', 'https://b.github.io/')).toBe(false);
    expect(isSameSiteRedirect('https://stripe.com/', 'https://docs.stripe.com/')).toBe(true);
  });
});

describe('#370 kill-switch & MCP admission guards', () => {
  test('fix-prompt {url} enforces SCAN_DISABLED and rejects un-admitted header directly', async () => {
    const req = new Request('https://slop-detect.com/api/fix-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com' }),
    });
    const resDisabled = await fixPromptPost({ request: req.clone(), env: { SCAN_DISABLED: '1' } });
    expect(resDisabled.status).toBe(503);

    const reqMismatch = new Request('https://slop-detect.com/api/fix-prompt', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slop-FixPrompt-Mode': 'result',
      },
      body: JSON.stringify({ url: 'https://example.com' }),
    });
    const resRejected = await fixPromptPost({ request: reqMismatch, env: {} });
    expect(resRejected.status).toBe(413);
  });

  test('POST /mcp rejects foreign browser Origin without API key and caps oversized bodies', async () => {
    const foreign = new Request('https://slop-detect.com/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const rForeign = await mcpPost({ request: foreign, env: {} });
    expect(rForeign.status).toBe(403);

    const huge = new Request('https://slop-detect.com/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'lint_design_md', arguments: { content: 'x'.repeat(300_000) } },
      }),
    });
    const rHuge = await mcpPost({ request: huge, env: {} });
    expect(rHuge.status).toBe(413);
  });
});

describe('#382 session revocation & verified watch mutation auth', () => {
  test('revokeSessionsForEmail invalidates previously minted tokens while allowing new ones', async () => {
    const kv = makeKv();
    const secret = 'revocation-secret-test-key';
    const oldTok = await signSession('owner@example.com', secret, { now: Date.now() - 5000 });
    expect(await verifySession(oldTok, secret, { kv })).toBe('owner@example.com');
    await revokeSessionsForEmail(kv, 'owner@example.com', Date.now() - 1000);
    expect(await verifySession(oldTok, secret, { kv })).toBeNull();
    const freshTok = await signSession('owner@example.com', secret, { now: Date.now() + 1000 });
    expect(await verifySession(freshTok, secret, { kv })).toBe('owner@example.com');
  });

  test('verified watch mutation/unsubscribe requires dashboard session when SESSION_SECRET is set', async () => {
    const kv = makeKv();
    const secret = 'watch-auth-secret-test-key';
    await putWatch(kv, {
      domain: 'verified.example.com',
      email: 'owner@example.com',
      verified: true,
      listed: true,
    });
    const unauth = await watchPost({
      request: new Request('https://slop-detect.com/api/watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain: 'verified.example.com',
          email: 'owner@example.com',
          unsubscribe: true,
        }),
      }),
      env: { RESULTS: kv, SESSION_SECRET: secret },
    });
    expect(unauth.status).toBe(403);
    expect(kv.store.has('w:verified.example.com')).toBe(true);

    const tok = await signSession('owner@example.com', secret);
    const authed = await watchPost({
      request: new Request('https://slop-detect.com/api/watch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-sd_session=${tok}`,
        },
        body: JSON.stringify({
          domain: 'verified.example.com',
          email: 'owner@example.com',
          unsubscribe: true,
        }),
      }),
      env: { RESULTS: kv, SESSION_SECRET: secret },
    });
    expect(authed.status).toBe(200);
    expect(kv.store.has('w:verified.example.com')).toBe(false);
  });
});

describe('#384 withheld score page leaks no weights, cleanPct, /r/:id, or system score', () => {
  test('unclaimed /score/:domain omits +weight, cleanPct, radar, /r/:id, and system score', async () => {
    const kv = makeKv();
    const slim = {
      id: 'sec384id',
      url: 'https://target.example.com/',
      finalUrl: 'https://target.example.com/',
      domain: 'target.example.com',
      title: 'Target',
      score: 36,
      tier: 'Heavy',
      grade: 'D',
      verdict: 'Heavy',
      patternsFlagged: 2,
      patternsTotal: 45,
      definitionsVersion: '2026.11',
      triggered: [
        { id: 'slop_fonts', label: 'AI-default font stack', short: 'Slop fonts', weight: 8 },
        { id: 'purple_accent', label: 'Purple CTA accent', short: 'Purple CTA', weight: 7 },
      ],
      system: {
        score: 42,
        tier: 'Off-system',
        drift: [{ id: 'colors.cta', message: 'off-palette', weight: 25 }],
      },
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    await saveResult(kv, slim);
    await recordScan(kv, slim);
    const res = await scoreGet({
      params: { domain: 'target.example.com' },
      request: { url: 'https://slop-detect.com/score/target.example.com' },
      env: { RESULTS: kv },
    });
    const html = await res.text();
    expect(html).not.toContain('/r/sec384id');
    expect(html).not.toContain('class="fix-w"');
    expect(html).not.toContain('class="bd-w"');
    expect(html).not.toContain('cleanliness radar');
    expect(html).not.toContain('42/100');
    expect(html).not.toContain('Off-system');
    expect(html).not.toMatch(/% clean/);
  });
});

describe('#389 landing prefill & Netlify plugin hardening', () => {
  test('public/index.html prefills /?url= without auto-submitting form.requestSubmit()', () => {
    const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
    const fnIdx = html.indexOf('function prefillFromQuery()');
    expect(fnIdx).toBeGreaterThan(-1);
    const block = html.slice(fnIdx, fnIdx + 600);
    expect(block).not.toContain('requestSubmit');
    expect(html).not.toContain("targetKey === 'cursor'");
  });

  test('netlify plugin fails closed on invalid failUnderScore / failOn and rejects non-http remote target', async () => {
    expect(
      evaluateNetlifyGate({ score: 5, tier: 'Clean' }, { failUnderScore: 'not-a-num' }).passed
    ).toBe(false);
    expect(evaluateNetlifyGate({ score: 5, tier: 'Clean' }, { failOn: 'bogus' }).passed).toBe(
      false
    );
    expect(evaluateNetlifyGate({ score: 5, tier: 'Clean' }, { failOn: 'heavy' }).passed).toBe(true);

    const failed = [];
    const out = await onPostBuild({
      constants: { PUBLISH_DIR: '/tmp/dist' },
      utils: { build: { failBuild: (m) => failed.push(m) } },
    });
    expect(out.passed).toBe(false);
    expect(failed.length).toBe(1);
  });
});
