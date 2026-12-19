// SSRF guard tests for validateScanUrl (functions/_shared.js).
// The scan endpoint loads arbitrary URLs in a headless browser and returns
// page content — these tests lock in that private/loopback/metadata hosts and
// non-http(s) schemes are rejected, while legitimate public URLs pass.

import { test, expect, afterEach } from 'vitest';
import { validateScanUrl, fetchAllowedUrl, isSameSiteRedirect } from '../functions/_shared.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const BLOCKED = [
  'http://169.254.169.254/latest/meta-data/', // AWS/GCP metadata
  'http://127.0.0.1',
  'http://127.1', // (parsed as hostname, not blocked by IP rule but harmless)
  'http://localhost',
  'https://localhost:3000',
  'app.localhost',
  'http://foo.internal',
  'http://db.local',
  'http://[::1]/',
  'http://10.0.0.5',
  'http://192.168.1.1',
  'http://172.16.0.1',
  'http://172.31.255.255',
  'http://0.0.0.0',
  'http://100.64.1.1', // CGNAT
  'http://[fc00::1]', // unique-local
  'http://[fe80::1]', // link-local
  'http://::ffff:127.0.0.1', // IPv4-mapped loopback
  // Regression: new URL() HEX-normalizes the embedded v4 ([::ffff:169.254.169.254]
  // → [::ffff:a9fe:a9fe]), which the old dotted-decimal-only check let through —
  // a read-SSRF to cloud metadata. These bracketed mapped/compatible forms must
  // all be blocked now.
  'http://[::ffff:169.254.169.254]/latest/meta-data/', // IPv4-mapped metadata
  'http://[::ffff:127.0.0.1]/', // IPv4-mapped loopback (bracketed)
  'http://[::169.254.169.254]/', // IPv4-compatible metadata (::/96)
  'http://[::ffff:10.0.0.5]/', // IPv4-mapped RFC-1918
  'http://[::ffff:192.168.1.1]/', // IPv4-mapped RFC-1918
  // Regression: trailing-dot FQDNs resolve identically to their dot-free form but
  // `new URL()` keeps the root dot on NAMES, so the exact-match + suffix block
  // checks used to miss these — an SSRF allow-list bypass to internal services.
  'http://localhost.', // loopback name as FQDN
  'http://app.localhost.', // *.localhost suffix as FQDN
  'http://foo.internal.', // *.internal suffix as FQDN
  'http://api.svc.cluster.local.', // k8s service FQDN
  'http://db.local.', // *.local suffix as FQDN
  'http://127.0.0.1.', // loopback IP literal with trailing dot
  'file:///etc/passwd',
  'data:text/html,<script>',
  'ftp://example.com',
];

const ALLOWED = [
  ['https://stripe.com', 'https://stripe.com/'],
  ['example.com', 'https://example.com/'], // scheme prepended + normalized
  ['http://93.184.216.34', 'http://93.184.216.34/'],
  ['https://sub.example.co.uk/path?q=1', 'https://sub.example.co.uk/path?q=1'],
  ['http://172.32.0.1', 'http://172.32.0.1/'], // just outside 172.16/12
  ['http://11.0.0.1', 'http://11.0.0.1/'], // public, adjacent to 10/8
  ['http://8.8.8.8', 'http://8.8.8.8/'],
  // A PUBLIC IPv4-mapped address must still be allowed (we decode + apply the v4
  // rule, not block the whole form) — guards against over-blocking the fix.
  ['http://[::ffff:8.8.8.8]/', 'http://[::ffff:808:808]/'],
  // A legitimate PUBLIC FQDN with a trailing dot must still pass (we only strip
  // the dot for the block decision, not from the returned URL) — guards against
  // the trailing-dot fix over-blocking real fully-qualified names.
  ['http://example.com.', 'http://example.com./'],
];

test('SSRF guard blocks private/loopback/metadata/non-http hosts', () => {
  for (const u of BLOCKED) {
    const r = validateScanUrl(u);
    expect(r.error, `expected ${u} to be rejected, got ${r.url}`).toBeTruthy();
    expect(r.status).toBe(400);
  }
});

test('SSRF guard allows legitimate public URLs (and normalizes scheme)', () => {
  for (const [input, expected] of ALLOWED) {
    const r = validateScanUrl(input);
    expect(r.error, `expected ${input} to be allowed, got error: ${r.error}`).toBeFalsy();
    expect(r.url).toBe(expected);
  }
});

test('SSRF guard rejects empty / non-string input', () => {
  for (const bad of [undefined, null, '', '   ', 42, {}]) {
    const r = validateScanUrl(bad);
    expect(r.error).toBeTruthy();
    expect(r.status).toBe(400);
  }
});

test('isSameSiteRedirect allows www/apex/subdomain hops, refuses unrelated domains', () => {
  expect(isSameSiteRedirect('apple.com', 'www.apple.com')).toBe(true);
  expect(isSameSiteRedirect('www.apple.com', 'apple.com')).toBe(true);
  expect(isSameSiteRedirect('https://example.com', 'https://app.example.com/login')).toBe(true);
  expect(isSameSiteRedirect('example.com.', 'www.example.com')).toBe(true);
  expect(isSameSiteRedirect('example.com', 'example.com')).toBe(true);
  expect(isSameSiteRedirect('example.com', 'unrelated.net')).toBe(false);
  expect(isSameSiteRedirect('example.com', 'example.com.evil.net')).toBe(false);
  expect(isSameSiteRedirect('example.com', 'notexample.com')).toBe(false);
  expect(isSameSiteRedirect('', 'example.com')).toBe(false);
  expect(isSameSiteRedirect('example.com', '')).toBe(false);
});

test('fetchAllowedUrl blocks redirect chains to private hosts', async () => {
  globalThis.fetch = async (url) => {
    if (String(url).includes('public.example.com')) {
      return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/secret' } });
    }
    return new Response('leaked', { status: 200 });
  };
  const res = await fetchAllowedUrl('https://public.example.com/DESIGN.md');
  expect(res).toBeNull();
});
