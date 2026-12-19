// Rate-limit + Turnstile middleware for /api/* endpoints.
//
// Defends against:
//   1. Abusive batch scanning (one IP firing 100 scans/min) — KV-backed counter.
//   2. Drive-by embedding from third-party sites — restrict CORS origin to
//      slop-detect.com (with localhost allowed for dev) and require a valid
//      Turnstile token on POST.
//
// Optional API-key tiers (purely additive — no key = unchanged anon behavior):
//   Clients may pass `Authorization: Bearer <key>` or `X-API-Key: <key>`.
//   A valid key buckets rate limits by the KEY (not the IP) so shared-IP CI
//   runners aren't throttled by neighbors, raises the per-minute limits per
//   tier, and counts as proof-of-human (skips Turnstile regardless of origin).
//   Keys live in the existing RATE_LIMIT KV under a `key:<apikey>` prefix —
//   see API.md for how an operator mints one with wrangler.
//
// Bindings (see wrangler.toml + pages env vars):
//   env.RATE_LIMIT        — KV namespace for per-IP counters + API-key records
//   env.TURNSTILE_SECRET  — Cloudflare Turnstile secret key
//   env.TURNSTILE_SITEKEY — public sitekey (echoed to web UI)

import { requestIdFor, forwardWithId } from '../_request-id.js';
import { report } from '../_report.js';
import { bumpOpsStats, normalizeOpsRoute } from '../_shared.js';

const PROD_ALLOWED_ORIGINS = new Set([
  'https://slop-detect.com',
  'https://www.slop-detect.com',
  'https://slop-detector.pages.dev',
  'https://slop-detector-8by.pages.dev',
]);

const DEV_LOCALHOST_ORIGINS = new Set(['http://localhost:8788', 'http://localhost:3000']);

function isOriginAllowed(origin, reqUrl?: URL, env?: any) {
  if (!origin) return false;
  if (PROD_ALLOWED_ORIGINS.has(origin)) return true;
  if (DEV_LOCALHOST_ORIGINS.has(origin)) {
    const isLocalHost =
      reqUrl && (reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1');
    return Boolean(isLocalHost || env?.ALLOW_LOCALHOST_CORS === '1');
  }
  return false;
}

// Per-IP rate limit: max N scans per 60-second window.
const SCAN_LIMIT_PER_MIN = 6;
const FIXPROMPT_LIMIT_PER_MIN = 20;

// API-key tier DEFAULTS. A key record's own scanPerMin/fixPerMin (if present)
// override these. `unlimited` means "skip the rate-limit gate entirely".
// `turnstile: false` means a valid key of this tier is proof-of-human enough,
// so we skip the Turnstile check regardless of request origin.
const TIERS = {
  free: { scanPerMin: 10, fixPerMin: 20, turnstile: false },
  pro: { scanPerMin: 60, fixPerMin: 120, turnstile: false },
  unlimited: { scanPerMin: Infinity, fixPerMin: Infinity, turnstile: false },
};

function corsHeaders(origin, reqUrl?: URL, env?: any) {
  const allow = isOriginAllowed(origin, reqUrl, env) ? origin : 'https://slop-detect.com';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    // Allow the two API-key header styles through CORS preflight too, so
    // browser clients with a key (e.g. a dashboard) aren't blocked.
    // X-Request-Id is allowed (callers may send their own trace ID) and
    // exposed (so permitted clients can read ours back).
    'Access-Control-Allow-Headers':
      'Content-Type, X-Turnstile-Token, Authorization, X-API-Key, X-Request-Id',
    'Access-Control-Expose-Headers': 'X-Request-Id',
    Vary: 'Origin',
  };
}

function jsonResponse(data, status, origin, requestId, reqUrl?: URL, env?: any) {
  const headers = { 'Content-Type': 'application/json', ...corsHeaders(origin, reqUrl, env) };
  if (requestId) headers['X-Request-Id'] = requestId;
  return new Response(JSON.stringify(data), { status, headers });
}

// Stream-capped JSON peek (max 65536 bytes) so HTTP/2 requests without
// Content-Length can neither force unbounded parsing nor bypass fix-prompt gating (#370).
const MAX_PEEK_BYTES = 65536;
async function peekJsonCapped(request) {
  const clHeader = request.headers.get('content-length');
  if (clHeader !== null) {
    const cl = Number(clHeader);
    if (!Number.isFinite(cl) || cl > MAX_PEEK_BYTES) return null;
  }
  try {
    const cloned = request.clone();
    if (!cloned.body || typeof cloned.body.getReader !== 'function') {
      if (typeof cloned.text === 'function') {
        const txt = await cloned.text();
        if (txt.length > MAX_PEEK_BYTES) return null;
        return txt ? JSON.parse(txt) : null;
      }
      if (typeof cloned.json === 'function') {
        return await cloned.json();
      }
      return null;
    }
    const reader = cloned.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_PEEK_BYTES) {
        try {
          await reader.cancel();
        } catch {}
        return null;
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      merged.set(c, off);
      off += c.byteLength;
    }
    const txt = new TextDecoder().decode(merged);
    return txt ? JSON.parse(txt) : null;
  } catch {
    return null;
  }
}

// Fire-and-forget ops-metric bump (G-05): via waitUntil when available so the
// KV write never sits on the latency path, detached otherwise (tests). The
// bump itself never throws; this wrapper is belt-and-braces.
function deferOpsBump(env, waitUntil, routeLabel, patch) {
  try {
    const p = bumpOpsStats(env ? env.RESULTS : null, routeLabel, patch);
    if (typeof waitUntil === 'function') waitUntil(p);
    else void Promise.resolve(p).catch(() => {});
  } catch {
    /* metrics must never break the request */
  }
}

// Convert a thrown handler into a traced JSON 500 (never leak the stack to
// the caller — it goes to the log line, keyed by the same request ID).
function tracedFailure(env, requestId, origin, url, routeLabel, opsOptOut, err, waitUntil) {
  if (!opsOptOut) deferOpsBump(env, waitUntil, routeLabel, { status: 500 });
  report(
    env,
    'error',
    'handler_threw',
    {
      requestId,
      route: url?.pathname || null,
      message: err && err.message ? err.message : String(err),
    },
    waitUntil
  );
  return jsonResponse(
    {
      error: 'internal_error',
      message:
        'Something went wrong handling this request. Retry, or report it with the request ID.',
      requestId,
    },
    500,
    origin,
    requestId
  );
}

// Pull an API key from either header style. Returns null if none supplied —
// reading a key is always optional.
function extractApiKey(request) {
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.match(/^Bearer\s+(.+)$/i);
  if (bearer) return bearer[1].trim();
  const x = request.headers.get('X-API-Key');
  if (x) return x.trim();
  return null;
}

// Resolve an API key against KV. `cache` is a per-request Map (passed in so the
// cache never outlives the request — a module-level cache would serve stale
// records across requests in the same Worker isolate). Returns:
//   { found: false }                       — no such key (caller → 401)
//   { found: true, record }                — valid record (may be disabled)
// KV-missing is handled by the caller (it only calls this when env.RATE_LIMIT
// exists), but a KV read error degrades gracefully to "not found".
async function resolveApiKey(kv, apiKey, cache) {
  if (cache.has(apiKey)) return cache.get(apiKey);
  let result: any = { found: false };
  try {
    const raw = await kv.get(`key:${apiKey}`);
    if (raw) {
      const record = JSON.parse(raw);
      result = { found: true, record };
    }
  } catch (_) {
    // Malformed JSON or KV hiccup — treat as not found rather than 500. The
    // worst case is the keyed client falls back to anonymous limits.
    result = { found: false };
  }
  cache.set(apiKey, result);
  return result;
}

// Merge a key record onto its tier defaults. A key may override the tier's
// per-minute limits; it inherits turnstile-bypass from the tier.
function effectiveTier(record) {
  const hasTier = record && typeof record.tier === 'string' && Object.hasOwn(TIERS, record.tier);
  const base = hasTier ? TIERS[record.tier] : TIERS.free;
  return {
    tier: hasTier ? record.tier : 'free',
    scanPerMin: Number.isFinite(record.scanPerMin) ? record.scanPerMin : base.scanPerMin,
    fixPerMin: Number.isFinite(record.fixPerMin) ? record.fixPerMin : base.fixPerMin,
    turnstile: base.turnstile,
    label: record.label,
  };
}

async function verifyTurnstile(token, secret, ip) {
  if (!token || !secret) return { ok: false, reason: 'missing_token' };
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
    });
    const data = await r.json();
    return data.success
      ? { ok: true }
      : { ok: false, reason: 'turnstile_failed', codes: data['error-codes'] };
  } catch (err) {
    return { ok: false, reason: 'turnstile_unreachable', detail: String(err) };
  }
}

// In-memory, per-isolate counter. Ticks on every scan-route gate (happy path and
// KV-degraded) so a single isolate cannot burst past the per-IP limit or daily
// cap even when KV reads are stale — KV remains the eventually-consistent
// cross-isolate backstop. A true hard cross-isolate cap needs a Durable Object
// (future OPS; see functions/_data.ts). Entries self-expire after windowMs.
const memCounters = new Map(); // key -> { count, resetAt }

// Hard ceiling for the scan route when KV is down. Deliberately tighter than the
// normal per-IP limit: a degraded mode should be conservative, not generous.
const SCAN_FALLBACK_CEILING = 3;

function memIncrement(key, windowMs = 60000, inc = 1) {
  const now = Date.now();
  // Opportunistic sweep of expired entries so the map can't grow unbounded in a
  // long-lived isolate (it's only touched during KV-degraded mode, so this is
  // cheap). Bounded work: only sweeps when the map is non-trivially sized.
  if (memCounters.size > 256) {
    for (const [k, v] of memCounters) if (now >= v.resetAt) memCounters.delete(k);
  }
  const cur = memCounters.get(key);
  if (!cur || now >= cur.resetAt) {
    const fresh = { count: inc, resetAt: now + windowMs };
    memCounters.set(key, fresh);
    return fresh.count;
  }
  cur.count += inc;
  return cur.count;
}

// Daily-cap cost weight per route. A browser scan is one unit. /api/aeo does NOT
// drive the browser but fans out to ~30 outbound fetches per call (5 fetch
// families × up to 6 redirect hops), so against the shared global daily budget
// one aeo call is worth several scan-equivalents of outbound work. Charging it a
// heavier weight bounds the total daily fan-out a distributed flood can inflict.
const AEO_COST_UNITS = 3;
function dailyCostUnits(route) {
  return route === 'aeo' ? AEO_COST_UNITS : 1;
}

// Rate-limit gate. Returns { ok, used, limit, degraded }.
//
// Failure modes are route-aware:
//   - KV read/write succeeds → normal KV-backed rolling 60s window.
//   - KV unavailable + scan route → FAIL CLOSED: fall back to a tight in-memory
//     per-isolate ceiling so a KV outage can't unlock unlimited browser scans.
//   - KV unavailable + cheap routes (fix-prompt assemble) → fail open: these
//     don't touch the browser, so blocking everyone on a KV hiccup is worse than
//     letting them through.
//
// `bucket` is the IP for anonymous callers or `key:<apikey>` for keyed callers
// (so a keyed CI runner gets its own window, not the shared NAT IP's).
async function checkRateLimit(kv, bucket, route, limit) {
  const key = `rl:${route}:${bucket}`;
  const isScan = route === 'scan';

  let n = 0;
  let kvReadOk = false;
  try {
    const v = await kv.get(key);
    n = v ? parseInt(v, 10) : 0;
    kvReadOk = true;
  } catch (_) {
    /* handled below */
  }

  if (!kvReadOk) {
    // KV read failed. For the expensive scan route, enforce a conservative
    // in-memory ceiling (fail-closed). For everything else, fail open.
    if (!isScan) return { ok: true, used: 0, limit, degraded: true };
    const memN = memIncrement(key);
    const ceiling = Math.min(SCAN_FALLBACK_CEILING, limit);
    if (memN > ceiling) return { ok: false, used: memN, limit: ceiling, degraded: true };
    return { ok: true, used: memN, limit: ceiling, degraded: true };
  }

  if (n >= limit) return { ok: false, used: n, limit, degraded: false };

  // Per-isolate ceiling on the happy path: KV get→put is not atomic, so
  // concurrent requests in one isolate can all read the same stale count.
  let memN = 0;
  if (isScan) {
    memN = memIncrement(key);
    if (memN > limit) return { ok: false, used: memN, limit, degraded: false };
  }

  // Increment with 60s TTL (effectively a rolling 60s window).
  let kvWriteOk = false;
  try {
    await kv.put(key, String(n + 1), { expirationTtl: 60 });
    kvWriteOk = true;
  } catch (_) {
    /* handled below */
  }

  // If the write failed on the scan route, enforce the tighter degraded ceiling
  // using the already-incremented in-memory counter (avoid double counting).
  if (!kvWriteOk && isScan) {
    const ceiling = Math.min(SCAN_FALLBACK_CEILING, limit);
    if (memN > ceiling) return { ok: false, used: memN, limit: ceiling, degraded: true };
    return { ok: true, used: memN, limit: ceiling, degraded: true };
  }

  return { ok: true, used: n + 1, limit, degraded: !kvWriteOk };
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const origin = request.headers.get('Origin') || '';
  const url = new URL(request.url);
  // One ID per request (G-04): stamped on every response below and forwarded
  // to the handler so logs, error bodies, and responses all agree.
  const requestId = requestIdFor(request);
  // First path segment under /api/ (scan, aeo, health, ...) — the per-route
  // label for ops metrics (G-05), folded to `other` for unknown segments so
  // bot probes (/api/.env, /api/graphql) can't grow the daily blob without
  // bound. Rejections bump through `reject` below.
  const routeLabel = normalizeOpsRoute(
    url.pathname.replace(/^\/api\//, '').split('/')[0] || 'root'
  );
  // Unknown /api/* paths get a JSON 404 here instead of falling through to the
  // static layer (which answered with the homepage HTML and a 200). Do NOT write
  // KV ops counters on unthrottled 404 probes so bots cannot saturate KV (#389).
  if (routeLabel === 'other') {
    return jsonResponse(
      { error: 'not_found', message: `No such API route: ${url.pathname}`, requestId },
      404,
      origin,
      requestId,
      url,
      env
    );
  }
  // Peek POST bodies BEFORE forwardWithId using a strict byte-capped reader
  // (works even under HTTP/2 without Content-Length, #370).
  let peeked = null;
  if ((routeLabel === 'scan' || routeLabel === 'fix-prompt') && request.method === 'POST') {
    peeked = await peekJsonCapped(request);
  }
  const fwdRequest = forwardWithId(request, requestId);
  // share:false opts the scan out of ALL RESULTS writes — including anonymous
  // ops bumps (the privacy promise is "no KV writes"). Set by the body peek
  // below; read at call time by reject() and the pass-through bump.
  let opsOptOut = false;
  const reject = (data, status) => {
    if (!opsOptOut) deferOpsBump(env, context.waitUntil, routeLabel, { status });
    return jsonResponse(data, status, origin, requestId, url, env);
  };

  // CORS preflight passes through with the right headers.
  if (request.method === 'OPTIONS') {
    const headers = { ...corsHeaders(origin, url, env), 'X-Request-Id': requestId };
    return new Response(null, { status: 204, headers });
  }

  // GET endpoints are public — only POST hits the expensive browser code.
  // Skip KV ops writes on unthrottled GET requests to avoid KV hot-key saturation (#389).
  if (request.method !== 'POST') {
    let res;
    try {
      res = await next(fwdRequest);
    } catch (err) {
      return tracedFailure(
        env,
        requestId,
        origin,
        url,
        routeLabel,
        opsOptOut,
        err,
        context.waitUntil
      );
    }
    const merged = new Response(res.body, res);
    merged.headers.set('X-Request-Id', requestId);
    return merged;
  }

  // Origin classification:
  //   - trusted   → request carries an Origin in our allowlist (our own web UI).
  //   - no-origin → server-to-server / curl / CLI (Origin header absent). Allowed,
  //                 but rate-limited harder on the scan route (see limit selection).
  //   - foreign   → an Origin header that is NOT in the allowlist. A browser
  //                 embedding our endpoint from a third-party page. Rejected
  //                 outright below UNLESS the caller presents a valid API key
  //                 (a key is explicit authorization to call us from anywhere).
  const trusted = isOriginAllowed(origin, url, env);
  const foreignOrigin = origin !== '' && !trusted;

  // Client IP — Cloudflare always sets CF-Connecting-IP on the request object.
  // Do NOT fall back to the client-supplied X-Forwarded-For: it's spoofable, so a
  // caller could forge a fresh IP per request to evade the per-IP rate-limit.
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  const route = url.pathname.replace(/^\/api\//, '').replace(/\/+$/, '');

  // ── Effective route for gating ───────────────────────────────────────────────
  // /api/fix-prompt has two modes: { result } (cheap, assemble-only) and { url }
  // (re-runs a full headless scan in-process via scanHandler — which does NOT
  // re-enter this middleware). Without this, the { url } mode would borrow
  // fix-prompt's looser limits (20/min, no Turnstile) to drive the expensive
  // browser, fully bypassing the scan gate. So when fix-prompt carries a `url`,
  // we gate it AS a scan: same limit, same shared rate bucket, same Turnstile.
  // If an oversized/chunked /api/fix-prompt body skipped the peek, stamp
  // X-Slop-FixPrompt-Mode: cheap on the forwarded request so fix-prompt.ts
  // refuses { url } mode rather than allowing an ungated browser scan bypass.
  let effectiveRoute = route;
  if (route === 'fix-prompt' && peeked && peeked.url && !peeked.result) effectiveRoute = 'scan';
  if (route === 'scan' && peeked && peeked.share === false) opsOptOut = true;
  // /api/aeo fires several outbound fetches per call against a user-supplied URL
  // (HTML, GPTBot UA, robots.txt, .md twin, llms.txt). It's cheaper than a
  // headless scan but just as abuse-prone (SSRF-adjacent, fan-out). Gate it AS a
  // scan: shared rate bucket, same per-IP limit, same Turnstile + fail-closed.
  if (route === 'aeo') effectiveRoute = 'scan';

  // ── Optional API-key resolution ────────────────────────────────────────────
  // A presented-but-invalid key is a hard error (so clients notice typos /
  // revoked keys); no key at all is fine and stays anonymous.
  //
  // EXEMPT: /api/cron/sweep authenticates its own `Authorization: Bearer
  // <CRON_SECRET>` in the handler (constant-time compare, 503-off default).
  // Resolving that Bearer as an API key here 401s every scheduled run, since
  // a cron secret is not a KV key record (T-15: found live on pages dev).
  const apiKey = route === 'cron/sweep' ? null : extractApiKey(request);
  const keyCache = new Map(); // per-request cache for resolveApiKey
  let keyTier = null; // null === anonymous
  if (apiKey && env.RATE_LIMIT) {
    const resolved = await resolveApiKey(env.RATE_LIMIT, apiKey, keyCache);
    if (!resolved.found) {
      return reject(
        {
          error: 'invalid_api_key',
          message: 'The API key provided was not recognised.',
        },
        401
      );
    }
    if (resolved.record.disabled) {
      return reject(
        {
          error: 'key_disabled',
          message: 'This API key has been disabled. Contact the operator.',
        },
        403
      );
    }
    keyTier = effectiveTier(resolved.record);
  }

  // ── Foreign-origin rejection ────────────────────────────────────────────────
  // A browser sending an Origin we don't recognise is a third-party page calling
  // our API. Reject it outright — UNLESS it presented a valid API key, which is
  // explicit authorization to call us from anywhere (e.g. a partner dashboard).
  // No-origin callers (curl/CLI, Origin absent) are NOT foreign and pass through.
  if (foreignOrigin && !keyTier) {
    return reject(
      {
        error: 'origin_not_allowed',
        message:
          'This API is not callable from third-party origins. Use the CLI, the MCP server, or an API key.',
      },
      403
    );
  }

  // ── Limit + bucket selection ────────────────────────────────────────────────
  // Anonymous: bucket by IP, use the existing per-IP limits (scan is harder for
  // no-origin callers). Keyed: bucket by the key, use the tier limit.
  let limit;
  let bucket;
  let tierLabel;
  if (keyTier) {
    limit = effectiveRoute === 'scan' ? keyTier.scanPerMin : keyTier.fixPerMin;
    bucket = `key:${apiKey}`;
    tierLabel = keyTier.tier;
  } else {
    limit =
      effectiveRoute === 'scan'
        ? trusted
          ? SCAN_LIMIT_PER_MIN
          : Math.max(2, Math.floor(SCAN_LIMIT_PER_MIN / 2))
        : route === 'email/webhook'
          ? 120
          : FIXPROMPT_LIMIT_PER_MIN;
    bucket = ip;
    tierLabel = 'anonymous';
  }

  // Rate-limit gate. `unlimited` tier (limit === Infinity) skips the gate.
  // Gate under effectiveRoute so fix-prompt's { url } mode shares the scan bucket.
  //
  // Two binding states:
  //   - RATE_LIMIT bound  → checkRateLimit (KV-backed, with in-memory fallback).
  //   - RATE_LIMIT MISSING → the scan route must still NOT be wide open (it drives
  //     a headless browser). Enforce a tight in-memory per-isolate ceiling so a
  //     misconfigured deploy can't be abused for unlimited scans. Cheap routes
  //     stay open when the binding is absent (no browser cost).
  if (Number.isFinite(limit)) {
    let gate: any = { ok: true };
    if (env.RATE_LIMIT) {
      gate = await checkRateLimit(env.RATE_LIMIT, bucket, effectiveRoute, limit);
    } else if (effectiveRoute === 'scan') {
      const memN = memIncrement(`rl:scan:${bucket}`);
      const ceiling = Math.min(SCAN_FALLBACK_CEILING, limit);
      gate =
        memN > ceiling
          ? { ok: false, used: memN, limit: ceiling, degraded: true }
          : { ok: true, used: memN, limit: ceiling, degraded: true };
    }
    if (!gate.ok) {
      const scope = keyTier ? 'for your API key' : 'per IP';
      const effLimit = gate.limit || limit;
      return reject(
        {
          error: 'rate_limited',
          message: `Too many requests. Limit is ${effLimit}/min ${scope} for /api/${effectiveRoute} (tier: ${tierLabel}).`,
          tier: tierLabel,
          limit: effLimit,
          degraded: !!gate.degraded,
          retryAfter: 60,
        },
        429
      );
    }
  }

  // ── Turnstile ───────────────────────────────────────────────────────────────
  // Required for /api/scan from trusted browser origins WITHOUT a valid key. A
  // valid key is proof-of-human enough, so any keyed caller skips it.
  //
  // No-origin callers (curl, CLI, MCP) intentionally bypass Turnstile — see the
  // origin classification above. The real anti-abuse floor for those callers is
  // the per-IP rate limit (tighter for no-origin) plus the global daily cap,
  // strengthened by the per-isolate memIncrement ceiling in COST-1.
  //
  // Verified BEFORE the cost guard below: a failed/absent captcha must not burn
  // the global daily-scan budget (else a spoofed trusted Origin could inflate the
  // cap and 503 real users without ever running a scan).
  const skipTurnstile = keyTier && keyTier.turnstile === false;
  if (effectiveRoute === 'scan' && trusted && env.TURNSTILE_SECRET && !skipTurnstile) {
    const token = request.headers.get('X-Turnstile-Token');
    const verdict = await verifyTurnstile(token, env.TURNSTILE_SECRET, ip);
    if (!verdict.ok) {
      return reject(
        {
          error: 'turnstile_required',
          message: 'Captcha verification failed. Reload the page and try again.',
          reason: verdict.reason,
        },
        403
      );
    }
  }

  // ── Global cost guard (browser path only) ───────────────────────────────────
  // Per-IP/per-key limits don't stop a distributed flood from running up the
  // Cloudflare Browser Rendering bill. Enforce an ACCOUNT-LEVEL daily ceiling and
  // a kill switch on the scan route so cost can't run away. `unlimited`-tier keys
  // (our own/partners) bypass it. KV get→put is not atomic; memIncrement above
  // caps burst overshoot within one isolate. Cross-isolate exactness needs a
  // Durable Object (future OPS).
  if (effectiveRoute === 'scan' && tierLabel !== 'unlimited') {
    if (env.SCAN_DISABLED === '1' || env.SCAN_DISABLED === 'true') {
      return reject(
        {
          error: 'scanning_paused',
          message:
            'Scanning is temporarily paused for maintenance. Try again shortly or self-host.',
        },
        503
      );
    }
    const cap = parseInt(env.SCAN_DAILY_CAP || '10000', 10);
    if (env.RATE_LIMIT && Number.isFinite(cap) && cap > 0) {
      const day = new Date().toISOString().slice(0, 10);
      const gkey = `rl:global:scan:${day}`;
      let used = 0;
      let kvReadOk = false;
      try {
        used = parseInt(await env.RATE_LIMIT.get(gkey), 10) || 0;
        kvReadOk = true;
      } catch (_) {
        /* handled below */
      }
      if (!kvReadOk) {
        return reject(
          {
            error: 'scanning_paused',
            message:
              'Scanning is temporarily unavailable while capacity limits are checked. Try again shortly or self-host.',
          },
          503
        );
      }
      if (used >= cap) {
        return reject(
          {
            error: 'daily_capacity_reached',
            message:
              'Free scan capacity for today is used up — this protects the project from runaway costs. Try again tomorrow, use an API key, or self-host (it is MIT).',
            retryAfter: 3600,
          },
          503
        );
      }
      // Per-isolate ceiling on the happy path (key includes the day; 24h window).
      // aeo charges several units (see dailyCostUnits) for its fan-out; a browser
      // scan and a fix-prompt {url} re-scan each charge one.
      const costUnits = dailyCostUnits(route);
      const memUsed = memIncrement(gkey, 86400000, costUnits);
      if (memUsed > cap) {
        return reject(
          {
            error: 'daily_capacity_reached',
            message:
              'Free scan capacity for today is used up — this protects the project from runaway costs. Try again tomorrow, use an API key, or self-host (it is MIT).',
            retryAfter: 3600,
          },
          503
        );
      }
      try {
        await env.RATE_LIMIT.put(gkey, String(used + costUnits), { expirationTtl: 172800 });
      } catch (_) {
        /* best-effort */
      }
    }
  }

  // A handler that throws (instead of returning a Response) would otherwise
  // surface as a bare platform 500 with no request ID — trace it instead.
  // For /api/fix-prompt, record whether the middleware admitted it as scan-gated
  // or cheap-only so fix-prompt.ts can reject oversized/chunked { url } bypasses.
  let handlerReq = fwdRequest;
  if (route === 'fix-prompt' && fwdRequest instanceof Request) {
    const h = new Headers(fwdRequest.headers);
    h.set('X-Slop-FixPrompt-Mode', effectiveRoute === 'scan' ? 'scan' : 'cheap');
    handlerReq = new Request(fwdRequest, { headers: h });
  }
  let res;
  try {
    res = await next(handlerReq);
  } catch (err) {
    return tracedFailure(
      env,
      requestId,
      origin,
      url,
      routeLabel,
      opsOptOut,
      err,
      context.waitUntil
    );
  }
  // Single-writer rule: scan.ts owns every scan-route bump (status + detail in
  // ONE read-modify-write), so the middleware skips scan pass-throughs —
  // otherwise the two concurrent bumps race on the same daily blob and the
  // loser silently discards the winner's half.
  if (routeLabel !== 'scan' && !opsOptOut) {
    deferOpsBump(env, context.waitUntil, routeLabel, { status: res.status });
  }
  // Attach CORS headers + rate-limit metadata to whatever the handler returns.
  const merged = new Response(res.body, res);
  for (const [k, v] of Object.entries(corsHeaders(origin, url, env))) {
    merged.headers.set(k, v);
  }
  merged.headers.set('X-RateLimit-Tier', tierLabel);
  merged.headers.set('X-RateLimit-Limit', Number.isFinite(limit) ? String(limit) : 'unlimited');
  merged.headers.set('X-Request-Id', requestId);
  return merged;
}
