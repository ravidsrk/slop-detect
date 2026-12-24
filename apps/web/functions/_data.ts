// The persistence layer: everything that reads or writes the RESULTS KV.
//
// Scan snapshots, monitored-domain "watches", double-opt-in + dashboard tokens,
// the per-domain history timeline, the global score distribution, and the opt-in
// public directory all live here. Pure scoring/percentile math that the KV
// functions lean on is kept alongside them (and unit-tested directly).
//
// Framework-agnostic: this is the layer the route handlers (and a future Hono
// app) call into, so it imports only the leaf utils, never anything presentational.
import { PATTERNS, allowedFindings, fixPath, foundText, slimFindings } from '@slop-detect/core';
import type { Outline } from './_pagemap.js';
import { domainOf, newId, tierRank } from './_util.js';

// ── pattern-category clean fractions (shared record + render) ────────────────
// The five overview bars / radar axes map engine pattern categories to display
// names. Order is stable — bumpCategoryStats and buildResultView both key off it.
export const PATTERN_CATEGORY_ORDER = ['fonts', 'colors', 'layout', 'css', 'images'] as const;

const CAT_MAX: Record<string, number> = {};
for (const p of PATTERNS as any[]) CAT_MAX[p.category] = (CAT_MAX[p.category] || 0) + p.weight;
const PATTERN_BY_ID = new Map((PATTERNS as any[]).map((p) => [p.id, p]));
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

// Per-category clean fraction (0..1) for a slim record. Same formula as
// buildResultView's categories[].cleanFraction — one source of truth.
export function categoryCleanFractions(slim: any): Record<string, number> {
  const triggered = (slim?.triggered || []).filter(Boolean);
  const out: Record<string, number> = {};
  for (const key of PATTERN_CATEGORY_ORDER) {
    const hits = triggered.filter((t: any) => PATTERN_BY_ID.get(t.id)?.category === key);
    const weight = hits.reduce((s: number, t: any) => s + (t.weight || 0), 0);
    const max = CAT_MAX[key] || 0;
    const ratio = max > 0 ? clamp01(weight / max) : 0;
    out[key] = 1 - ratio;
  }
  return out;
}

const RESULT_TTL = 60 * 60 * 24 * 90; // 90 days
const DOMAIN_TTL = 60 * 60 * 24 * 90;
const BADGE_TTL = 60 * 60 * 3; // 3 hours

// ── KV persistence ───────────────────────────────────────────────────────────
// We store a slim snapshot: enough to render the permalink + card + badge, without
// bloating KV with full evidence blobs. For each triggered rule that is the points it
// added, one measured sentence and up to five places on the page; for the page itself,
// an outline of grey boxes (no text, no images). Listed in public/privacy.md.
export function slimResult(data, id, { outline = null }: { outline?: Outline | null } = {}) {
  const triggered = slimFindings(data);
  const allowed = allowedFindings(data);
  const path = fixPath(data);
  const slim: any = {
    id,
    url: data.url,
    finalUrl: data.finalUrl,
    domain: domainOf(data.finalUrl || data.url),
    title: data.title || null,
    h1: data.h1 || null,
    score: data.score,
    tier: data.tier,
    grade: data.grade,
    verdict: data.verdict,
    patternsFlagged: data.patternsFlagged,
    patternsTotal: data.patternsTotal,
    definitionsVersion: data.definitionsVersion || null,
    browserVersion: data.browserVersion || null,
    patternsErrored: data.patternsErrored || 0,
    ...(typeof data.rawScore === 'number' && data.rawScore !== data.score
      ? {
          rawScore: data.rawScore,
          waivedCount: Array.isArray(data.waivedPatterns) ? data.waivedPatterns.length : 0,
        }
      : {}),
    triggered,
    ...(allowed.length ? { allowed } : {}),
    ...(path.length ? { path } : {}),
    ...(outline ? { page: outline } : {}),
    createdAt: new Date().toISOString(),
  };
  // Multi-axis (#08): persist a compact copy-axis summary + unified headline so
  // permalinks/OG cards can show it. Only when the copy axis was actually run.
  if (data.axes && data.axes.copy) {
    const copy = data.axes.copy;
    slim.unifiedScore = data.unifiedScore;
    slim.unifiedTier = data.unifiedTier;
    slim.unifiedGrade = data.unifiedGrade;
    slim.axes = {
      design: { score: data.score, tier: data.tier, grade: data.grade },
      copy: {
        score: copy.score,
        tier: copy.tier,
        grade: copy.grade,
        patternsFlagged: copy.patternsFlagged,
        patternsTotal: copy.patternsTotal,
        thin: !!copy.thin,
        triggered: (copy.patterns || [])
          .filter((p) => p.triggered)
          .map((p) => {
            const found = foundText(p);
            return {
              id: p.id,
              label: p.label,
              short: p.short,
              weight: p.weight,
              ...(found ? { found } : {}),
            };
          }),
      },
    };
  }
  // Usability basics (the craft floor): the score and which checks failed.
  if (data.craft && typeof data.craft.score === 'number') {
    const checks = (data.craft.checks || []).filter((c) => c.weight > 0 && c.status !== 'na');
    slim.craft = {
      score: data.craft.score,
      total: checks.length,
      failed: checks
        .filter((c) => c.status === 'fail')
        .slice(0, 11)
        .map((c) => ({ id: c.id, label: c.label })),
    };
  }
  // System axis (Roadmap v2 P2a): persist a compact compliance summary so the
  // watch sweep can detect drift and the report page can render it. Only when
  // the axis actually ran against a parseable DESIGN.md.
  if (data.system && data.system.declared) {
    slim.system = {
      score: data.system.score,
      tier: data.system.tier,
      name: data.system.name || null,
      driftCount: (data.system.drift || []).length,
      drift: (data.system.drift || []).slice(0, 5).map((d) => ({ id: d.id, message: d.message })),
    };
  } else if (data.system) {
    // Why there was nothing to compare with: the file didn't load, has no rules in it, or
    // isn't there.
    const { unreachable, source } = data.system;
    slim.noDesignMd = unreachable ? 'unreachable' : source ? 'empty' : 'missing';
  }
  return slim;
}

export async function saveResult(kv, slim, opts: { updateDomainPointer?: boolean } = {}) {
  if (!kv) return;
  const writes = [kv.put(`r:${slim.id}`, JSON.stringify(slim), { expirationTtl: RESULT_TTL })];
  if (opts.updateDomainPointer !== false) {
    writes.push(kv.put(`d:${slim.domain}`, slim.id, { expirationTtl: DOMAIN_TTL }));
  }
  await Promise.all(writes);
}

export async function getResult(kv, id) {
  if (!kv || !id) return null;
  const raw = await kv.get(`r:${id}`);
  return raw ? JSON.parse(raw) : null;
}

export async function getLatestForDomain(kv, domain) {
  if (!kv || !domain) return null;
  const id = await kv.get(`d:${domain}`);
  return id ? getResult(kv, id) : null;
}

// ── Monitored domains (willingness-to-pay test — see VALIDATION.md) ───────────
// A "watch" remembers a domain so we can detect when it regresses to slop
// between redesigns ("your score dropped A → C this week"). This is the paid
// CONTINUITY layer: scanning stays free forever; remembering + alerting is the
// thing teams would pay for. Stored in the same RESULTS KV:
//   w:<domain>  → watch record (email, baseline, last-seen, regressed flag)
//   h:<domain>  → capped array of {id,score,grade,tier,createdAt} history points
//
// NOTE: this is a deliberately small validation prototype. Scheduled re-scans
// (Cron Trigger) and the actual email send are the documented follow-ups; what
// ships here is enough to capture intent + emails and prove regression detection
// works on real scan data.
const WATCH_TTL = 60 * 60 * 24 * 365; // 1 year — a watch should outlive a scan
const HISTORY_CAP = 50; // keep the last N points per domain

// Slop score is 0–100, lower is better. A regression is the score getting
// meaningfully WORSE, or the tier dropping a band (Clean → Mild → Heavy).
export const REGRESSION_SCORE_DELTA = 8;

export async function getWatch(kv, domain) {
  if (!kv || !domain) return null;
  const raw = await kv.get(`w:${domain}`);
  return raw ? JSON.parse(raw) : null;
}

// Public grade, score, and tier require an email-verified directory listing.
// A saved scan, setListing metadata, or a watch that is only verified (or only
// listed) is not enough. /r/:id stays the full result for the scan that created it.
export function isEmailVerifiedListing(watch) {
  return Boolean(watch && watch.listed === true && watch.verified === true);
}

export async function putWatch(kv, watch) {
  if (!kv) return;
  await kv.put(`w:${watch.domain}`, JSON.stringify(watch), { expirationTtl: WATCH_TTL });
}

// ── Double-opt-in verification tokens ─────────────────────────────────────────
// A token maps to the CLAIM it was issued for: wv:<token> → {domain, email}.
// The owner clicks a link carrying the token to set watch.verified=true — but
// only if the watch is still claimed by the email that received the token. An
// unverified claim can be replaced by a different email, so a domain-only token
// would let an old link verify the NEW address (greptile P1 on PR #217).
// Tokens are single-use and expire; an unverified watch never receives alerts.
const VERIFY_TTL = 60 * 60 * 24 * 7; // 7 days to confirm

export async function issueWatchToken(kv, domain, email) {
  if (!kv || !domain || !email) return null;
  const token = newId(32); // 32 url-safe chars ≈ 165 bits
  const claim = { domain, email: String(email).trim().toLowerCase() };
  await kv.put(`wv:${token}`, JSON.stringify(claim), { expirationTtl: VERIFY_TTL });
  // Per-domain "a confirmation may still land" marker, outliving the token by
  // a KV-propagation margin. The legacy-listing cleanup never deletes a row
  // while this exists (see legacyRowDeletable). Separate key on purpose: a
  // stale watch write can't roll it back the way it could a watch field.
  await kv.put(`wvd:${domain}`, new Date().toISOString(), {
    expirationTtl: VERIFY_TTL + CONFIRM_SETTLE_MARGIN,
  });
  return token;
}

// Extra time past VERIFY_TTL before a pending claim counts as unconfirmable,
// so any confirm write has long since propagated across KV (eventually
// consistent, ~60s) before cleanup trusts a read of it.
const CONFIRM_SETTLE_MARGIN = 60 * 60 * 24; // 1 day

// The {domain, email} claim a token was issued for, or null if unknown/expired. Reading
// does not use the token up, so the confirm page can name the site before anyone agrees
// (#382: opening the link must change nothing). Legacy domain-only tokens resolve with
// email:null, which the confirm route treats as no longer valid.
export async function readWatchToken(
  kv,
  token
): Promise<{ domain: string; email: string | null } | null> {
  if (!kv || !token) return null;
  const raw = await kv.get(`wv:${token}`);
  if (!raw) return null;
  try {
    const claim = JSON.parse(raw);
    if (claim && typeof claim === 'object' && claim.domain) {
      return { domain: String(claim.domain), email: claim.email ? String(claim.email) : null };
    }
  } catch {
    /* legacy plain-domain value */
  }
  return { domain: raw, email: null };
}

// Resolve + burn a token.
//
// NOTE: get-then-delete is not atomic, and Workers KV has no compare-and-delete
// primitive, so two requests racing the SAME token within the (eventually
// consistent) window can both succeed. We accept this — the blast radius is
// benign: re-confirming a watch just re-sets verified:true (idempotent), and a
// raced dashboard token only mints a second session for the SAME owner email.
// True hard single-use would require a Durable Object; not worth it for this.
export async function consumeWatchToken(kv, token) {
  const claim = await readWatchToken(kv, token);
  if (claim) await kv.delete(`wv:${token}`);
  return claim;
}

// ── Dashboard magic-link tokens (P2b) ────────────────────────────────────────
// dt:<token> → email. Single-use and short-lived: the link only has to survive
// the walk from inbox to browser; the durable credential is the signed session
// cookie it mints (see _session.js).
const DASHBOARD_TOKEN_TTL = 60 * 15; // 15 minutes

export async function issueDashboardToken(kv, email) {
  if (!kv || !email) return null;
  const token = newId(32);
  await kv.put(`dt:${token}`, email, { expirationTtl: DASHBOARD_TOKEN_TTL });
  return token;
}

// Single-use, with the same benign get-then-delete race caveat documented on
// consumeWatchToken (KV has no atomic CAS; a raced token re-mints only the same
// owner's session).
export async function consumeDashboardToken(kv, token) {
  if (!kv || !token) return null;
  const email = await kv.get(`dt:${token}`);
  if (!email) return null;
  await kv.delete(`dt:${token}`);
  return email;
}

// ── Email → domains index (COST-2) ───────────────────────────────────────────
// One KV key per owner email maps to the domains they monitor, so magic-link
// lookup is a single get instead of enumerating every watch. Written on
// subscribe, pruned on unsubscribe; listWatchesByEmail self-heals stale rows.
const EMAIL_INDEX_PREFIX = 'e:';

export async function emailHash(email: string): Promise<string> {
  const want = String(email).trim().toLowerCase();
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(want));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function emailIndexKey(email: string): Promise<string> {
  return `${EMAIL_INDEX_PREFIX}${await emailHash(email)}`;
}

// ── Bounce/complaint suppression (G-46) ──────────────────────────────────────
// Resend webhooks (POST /api/email/webhook) record hard bounces + spam
// complaints here; sendEmail refuses to send to suppressed addresses.
// Keyed by the same normalized email hash as the index (distinct `sup:`
// prefix), so no plaintext address sits in a key. 1-year TTL: a repeat
// bounce re-suppresses, and a stale suppression self-heals.
const SUPPRESSION_TTL = 60 * 60 * 24 * 365; // 1 year

export async function suppressionKey(email: string): Promise<string> {
  return `sup:${await emailHash(email)}`;
}

export async function isSuppressed(kv, email): Promise<boolean> {
  if (!kv || !email) return false;
  return (await kv.get(await suppressionKey(email))) != null;
}

export async function addSuppression(kv, email, reason): Promise<void> {
  if (!kv || !email) return;
  await kv.put(
    await suppressionKey(email),
    JSON.stringify({ reason: reason || 'bounced', at: new Date().toISOString() }),
    { expirationTtl: SUPPRESSION_TTL }
  );
}

// Erasure (T-32): dropping the suppression re-arms delivery, which is what
// "forget me" means — a re-subscribe starts clean. The next bounce
// re-suppresses, so this can't be used to launder a dead address for long.
export async function deleteSuppression(kv, email): Promise<void> {
  if (!kv || !email) return;
  await kv.delete(await suppressionKey(email));
}

// Per-email abuse counters keyed by email hash (greptile P2 on PR #175:
// erasure must not silently leave email-derived records behind). BOTH live
// in the RATE_LIMIT namespace: rl:watchverify (watchVerifyAllowed below, 1h
// window) and rl:dashlink (dashLinkAllowed in api/dashboard/link.ts — that
// literal is mirrored here and pinned by a tripwire in rights.test.js so a
// rename breaks loudly instead of orphaning counters on erase).
export async function emailCountersPresent(rateKv, email) {
  if (!rateKv || !email) return { watchVerify: false, dashLink: false };
  const hash = await emailHash(String(email).trim().toLowerCase());
  const [wv, dl] = await Promise.all([
    rateKv.get(`rl:watchverify:${hash}`),
    rateKv.get(`rl:dashlink:${hash}`),
  ]);
  return { watchVerify: wv != null, dashLink: dl != null };
}

// Returns how many counter keys actually existed (erase is rare; the reads
// keep the response honest instead of claiming unconditional deletes).
export async function deleteEmailCounters(rateKv, email): Promise<number> {
  const present = await emailCountersPresent(rateKv, email);
  if (!rateKv || !email) return 0;
  const hash = await emailHash(String(email).trim().toLowerCase());
  let n = 0;
  if (present.watchVerify) {
    await rateKv.delete(`rl:watchverify:${hash}`);
    n++;
  }
  if (present.dashLink) {
    await rateKv.delete(`rl:dashlink:${hash}`);
    n++;
  }
  return n;
}

// ── Per-recipient confirmation-email cap (anti email-bomb) ────────────────────
// /api/watch issues a double-opt-in email to a CALLER-SUPPLIED address, so the
// per-IP middleware limit alone lets one IP mail an arbitrary victim ~20×/min
// and burn sender reputation. Cap the SEND per recipient, keyed on the HASHED
// address (never store a raw email in a rate-limit key — same reason the index
// is hashed). Mirrors dashLinkAllowed in api/dashboard/link.ts. Fail CLOSED: if
// the counter store is missing or erroring we skip the send, because the abuse
// here is the outbound mail itself, so "store down" must mean "don't mail".
const WATCH_VERIFY_LIMIT = 3;
const WATCH_VERIFY_WINDOW_SEC = 60 * 60; // 3 confirmation emails per address per hour
// In-isolate counter so same-isolate bursts can't overshoot on a stale KV read
// (same pattern as ogMem below; the KV key stays the cross-isolate backstop,
// residual race documented on #109).
const wvMem = new Map();
function wvMemIncrement(email) {
  const now = Date.now();
  if (wvMem.size > 256) {
    for (const [k, v] of wvMem) if (now >= v.resetAt) wvMem.delete(k);
  }
  const cur = wvMem.get(email);
  if (!cur || now >= cur.resetAt) {
    wvMem.set(email, { count: 1, resetAt: now + WATCH_VERIFY_WINDOW_SEC * 1000 });
    return 1;
  }
  cur.count += 1;
  return cur.count;
}
function wvMemDecrement(email) {
  const cur = wvMem.get(email);
  if (!cur || cur.count <= 0) return;
  cur.count -= 1;
}
export async function watchVerifyAllowed(kv, email) {
  if (!kv || !email) return false;
  // Over-cap denials release their unit (same as dashLinkAllowed): the mem
  // count tracks admissions, not attempts, so a burst can't wedge the address
  // for the hour after the KV window clears.
  if (wvMemIncrement(email) > WATCH_VERIFY_LIMIT) {
    wvMemDecrement(email);
    return false;
  }
  try {
    const key = `rl:watchverify:${await emailHash(email)}`;
    const n = parseInt(await kv.get(key), 10) || 0;
    if (n >= WATCH_VERIFY_LIMIT) {
      wvMemDecrement(email);
      return false;
    }
    await kv.put(key, String(n + 1), { expirationTtl: WATCH_VERIFY_WINDOW_SEC });
    return true;
  } catch {
    wvMemDecrement(email);
    return false;
  }
}

// ── Per-IP OG card render cap ─────────────────────────────────────────────────
// GET /og/:id.png sits outside /api/* middleware but launches Chromium. Cap
// uncached renders per client IP. An in-isolate counter serializes concurrent
// requests in one Worker (KV get/put is not atomic). Missing RATE_LIMIT still
// honors the isolate cap; KV errors fail closed. Cross-isolate KV races are
// the same residual as watchVerifyAllowed / dashLinkAllowed — atomic counting
// needs a Durable Object (see #109).
export const OG_RENDER_LIMIT = 10;
export const OG_RENDER_WINDOW_SEC = 60;
const ogMem = new Map();
function ogMemIncrement(ip) {
  const now = Date.now();
  if (ogMem.size > 256) {
    for (const [k, v] of ogMem) if (now >= v.resetAt) ogMem.delete(k);
  }
  const key = ip || 'unknown';
  const cur = ogMem.get(key);
  if (!cur || now >= cur.resetAt) {
    ogMem.set(key, { count: 1, resetAt: now + OG_RENDER_WINDOW_SEC * 1000 });
    return 1;
  }
  cur.count += 1;
  return cur.count;
}
function ogMemDecrement(ip) {
  const key = ip || 'unknown';
  const cur = ogMem.get(key);
  if (!cur || cur.count <= 0) return;
  cur.count -= 1;
}
export async function ogRenderAllowed(kv, ip) {
  if (ogMemIncrement(ip) > OG_RENDER_LIMIT) {
    ogMemDecrement(ip);
    return false;
  }
  if (!kv) return true;
  try {
    const key = `rl:ogrender:${ip || 'unknown'}`;
    const n = parseInt(await kv.get(key), 10) || 0;
    if (n >= OG_RENDER_LIMIT) {
      ogMemDecrement(ip);
      return false;
    }
    await kv.put(key, String(n + 1), { expirationTtl: OG_RENDER_WINDOW_SEC });
    return true;
  } catch {
    ogMemDecrement(ip);
    return false;
  }
}

// Domains monitored by one email — one kv.get. Used by the magic-link endpoint
// where we only need a count, not full watch records.
export async function getEmailDomains(kv, email) {
  if (!kv || !email) return [];
  const key = await emailIndexKey(email);
  const raw = await kv.get(key);
  if (!raw) return [];
  try {
    const a = JSON.parse(raw);
    return Array.isArray(a) ? a.filter((d) => typeof d === 'string') : [];
  } catch {
    return [];
  }
}

export async function addToEmailIndex(kv, email, domain) {
  if (!kv || !email || !domain) return;
  const key = await emailIndexKey(email);
  const want = String(email).trim().toLowerCase();
  const domains = await getEmailDomains(kv, want);
  if (domains.includes(domain)) return;
  domains.push(domain);
  // Shadow the watches' own TTL so the index cannot outlive its entries.
  await kv.put(key, JSON.stringify(domains), { expirationTtl: WATCH_TTL });
}

export async function removeFromEmailIndex(kv, email, domain) {
  if (!kv || !email || !domain) return;
  const key = await emailIndexKey(email);
  const want = String(email).trim().toLowerCase();
  const domains = (await getEmailDomains(kv, want)).filter((d) => d !== domain);
  if (domains.length) await kv.put(key, JSON.stringify(domains), { expirationTtl: WATCH_TTL });
  else await kv.delete(key);
}

// All watches owned by one email — the agency dashboard's data. Case-normalized
// the same way the watch API stores emails (trimmed, lowercased).
export async function listWatchesByEmail(kv, email) {
  if (!kv || !email) return [];
  const want = String(email).trim().toLowerCase();
  const key = await emailIndexKey(want);
  const raw = await kv.get(key);

  // Index missing: fall back to a full scan once and rebuild the index so
  // pre-index watches self-heal without changing the one-get link lookup path.
  if (!raw) {
    const all = await listWatches(kv, { limit: 1000 });
    const mine = all.filter((w) => w && w.email === want);
    if (mine.length) {
      await kv.put(key, JSON.stringify(mine.map((w) => w.domain).filter(Boolean)), {
        expirationTtl: WATCH_TTL,
      });
    }
    return mine;
  }

  let domains: string[] = [];
  try {
    const a = JSON.parse(raw);
    domains = Array.isArray(a) ? a.filter((d) => typeof d === 'string') : [];
  } catch {
    domains = [];
  }

  const out = [];
  for (const domain of domains) {
    const w = await getWatch(kv, domain);
    if (w && w.email === want) out.push(w);
    else await removeFromEmailIndex(kv, want, domain);
  }
  return out;
}

// Enumerate watches for the monitoring sweep. Returns parsed watch records.
// `limit` caps work per sweep invocation (KV list is paginated; we keep it
// simple and bounded — grow into cursor paging if the watch set gets large).
export async function listWatches(kv, { limit = 200 } = {}) {
  if (!kv) return [];
  const res = await kv.list({ prefix: 'w:', limit });
  const out = [];
  for (const k of res.keys || []) {
    try {
      const raw = await kv.get(k.name);
      if (raw) out.push(JSON.parse(raw));
    } catch (_) {
      /* skip a corrupt record rather than abort the sweep */
    }
  }
  return out;
}

export async function deleteWatch(kv, domain) {
  if (!kv || !domain) return;
  await kv.delete(`w:${domain}`);
}

// Full unsubscribe: delist + drop the email index + delete the watch, in that
// order. Shared by the API flow (POST /api/watch {unsubscribe:true}, which
// authenticates via email-match) and the one-click flow (POST
// /api/watch/unsubscribe, which authenticates via HMAC token) so the two can
// never diverge into "unsubscribed but still listed" states.
// Delist BEFORE removing the watch: if the listing delete throws we keep the
// watch, so the state stays consistent ("still monitored + listed") and
// retryable rather than orphaning a public row with no owner. Always attempt
// cleanup even if the watch shows listed:false, to recover from failed deletes.
export async function performUnsubscribe(kv, domain, email) {
  if (!kv || !domain || !email) return false;
  const existing = await getWatch(kv, domain);
  if (!existing) return false;
  await deleteListing(kv, domain);
  await removeFromEmailIndex(kv, email, domain);
  await deleteWatch(kv, domain);
  return true;
}

export async function getHistory(kv, domain) {
  if (!kv || !domain) return [];
  const raw = await kv.get(`h:${domain}`);
  if (!raw) return [];
  try {
    const a = JSON.parse(raw);
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

async function appendHistory(kv, domain, point) {
  if (!kv) return [];
  const hist = await getHistory(kv, domain);
  // De-dupe by scan id so re-saving the same scan doesn't pad the timeline.
  if (hist.length && hist[hist.length - 1].id === point.id) return hist;
  hist.push(point);
  const capped = hist.slice(-HISTORY_CAP);
  await kv.put(`h:${domain}`, JSON.stringify(capped), { expirationTtl: WATCH_TTL });
  return capped;
}

// Build the compact timeline point a scan contributes. Shared by the always-on
// recorder and the watch-specific one so the two can never diverge.
function historyPoint(slim) {
  const p: any = {
    id: slim.id,
    score: slim.score,
    grade: slim.grade,
    tier: slim.tier,
    createdAt: slim.createdAt || new Date().toISOString(),
  };
  if (slim.system) p.sys = { score: slim.system.score, tier: slim.system.tier };
  return p;
}

// ── Global score distribution (peer percentile without KV enumeration) ────────
// One 101-bucket histogram (index = slop score 0..100, value = count), bumped
// once per persisted scan. Lets the score page answer "cleaner than X% of N
// scanned sites" and the homepage show live aggregate stats, without ever
// enumerating per-domain keys. Read-modify-write is not atomic in KV, so counts
// are approximate under heavy concurrency, which is fine for a percentile.
const STATS_DIST_KEY = 'stats:dist';
const STATS_CATCLEAN_KEY = 'stats:catclean';
// Marker: this domain has already contributed to the GLOBAL aggregates. One slot
// per domain so a re-scanned (or attacker-hammered) domain can't skew the public
// score distribution or per-category averages — see claimStatsContribution.
const STATS_CONTRIB_PREFIX = 'gs:';

type CatCleanStore = { cats: Record<string, { sum: number; n: number }>; count: number };

async function getCategoryCleanStore(kv: any): Promise<CatCleanStore> {
  if (!kv) return { cats: {}, count: 0 };
  const raw = await kv.get(STATS_CATCLEAN_KEY);
  if (!raw) return { cats: {}, count: 0 };
  try {
    const o = JSON.parse(raw);
    return {
      cats: o.cats && typeof o.cats === 'object' ? o.cats : {},
      count: Number(o.count) || 0,
    };
  } catch {
    return { cats: {}, count: 0 };
  }
}

export async function getCategoryCleanAverages(kv: any) {
  const store = await getCategoryCleanStore(kv);
  const averages: Record<string, number> = {};
  for (const [k, { sum, n }] of Object.entries(store.cats)) {
    if (n > 0) averages[k] = sum / n;
  }
  return { averages, count: store.count };
}

async function bumpCategoryStats(kv: any, slim: any) {
  if (!kv || !slim) return;
  const fracs = categoryCleanFractions(slim);
  const store = await getCategoryCleanStore(kv);
  for (const key of PATTERN_CATEGORY_ORDER) {
    if (!store.cats[key]) store.cats[key] = { sum: 0, n: 0 };
    store.cats[key].sum += fracs[key];
    store.cats[key].n += 1;
  }
  store.count += 1;
  await kv.put(STATS_CATCLEAN_KEY, JSON.stringify(store)); // durable: no TTL
}

export async function getScoreDistribution(kv) {
  const empty = () => new Array(101).fill(0);
  if (!kv) return empty();
  const raw = await kv.get(STATS_DIST_KEY);
  if (!raw) return empty();
  try {
    const a = JSON.parse(raw);
    return Array.isArray(a) && a.length === 101 ? a.map((n) => Number(n) || 0) : empty();
  } catch {
    return empty();
  }
}

async function bumpScoreStats(kv, score) {
  if (!kv || typeof score !== 'number' || !Number.isFinite(score)) return;
  const dist = await getScoreDistribution(kv);
  const i = Math.max(0, Math.min(100, Math.round(score)));
  dist[i] = (dist[i] || 0) + 1;
  await kv.put(STATS_DIST_KEY, JSON.stringify(dist)); // durable: no TTL
}

// Aggregate a distribution into the headline stats the UI shows. Tier bands
// match the engine: Clean 0..9, Mild 10..27, Heavy 28+.
export function summarizeStats(dist) {
  let count = 0,
    sum = 0,
    clean = 0,
    mild = 0,
    heavy = 0;
  for (let i = 0; i <= 100; i++) {
    const n = (dist && dist[i]) || 0;
    count += n;
    sum += i * n;
    if (i <= 9) clean += n;
    else if (i <= 27) mild += n;
    else heavy += n;
  }
  return {
    count,
    avgScore: count ? Math.round((sum / count) * 10) / 10 : 0,
    slopShare: count ? Math.round(((mild + heavy) / count) * 100) : 0,
    clean,
    mild,
    heavy,
  };
}

export async function getStats(kv) {
  return summarizeStats(await getScoreDistribution(kv));
}

// "Cleaner than X% of N sites": the share of scans scoring strictly WORSE
// (higher) than `score`. Lower slop score is cleaner, so a higher percentile is
// better. Returns { count, cleanerThanPct } (pct is null when there's no data).
export function percentileFromDistribution(dist, score) {
  let count = 0,
    worse = 0;
  const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  for (let i = 0; i <= 100; i++) {
    const n = (dist && dist[i]) || 0;
    count += n;
    if (i > s) worse += n;
  }
  return { count, cleanerThanPct: count ? Math.round((worse / count) * 100) : null };
}

export async function percentileForScore(kv, score) {
  return percentileFromDistribution(await getScoreDistribution(kv), score);
}

// ── Daily ops metrics (per-route flow observability, G-05/G-44) ──────────────
// One small JSON blob per UTC day (`stats:ops:YYYY-MM-DD`, 30d TTL): per-route
// request counts + status breakdown, plus scan-tier/nav-latency-bucket detail
// on the scan route. Bumped fire-and-forget via waitUntil (never on the
// latency path) and surfaced read-only through GET /api/stats `ops`
// (today + yesterday).
// Read-modify-write races can drop increments under concurrency — same accepted
// approximation as stats:dist; fine for ops trending, not billing.
const OPS_PREFIX = 'stats:ops:';
const OPS_TTL = 60 * 60 * 24 * 30; // 30d — bounds namespace growth (see KV_TTL.md)

export function opsDateKey(d = new Date()) {
  return `${OPS_PREFIX}${d.toISOString().slice(0, 10)}`;
}

function blankRouteBucket() {
  // navMs is bucketed (never averaged): boundaries in seconds tuned to the
  // ~8s typical scan, so p50/p95-ish reads survive aggregation.
  return { req: 0, byStatus: {}, tiers: {}, blocked: {}, navMs: {} };
}

function navBucket(ms) {
  const s = ms / 1000;
  if (s < 1) return 'lt1s';
  if (s < 3) return 'lt3s';
  if (s < 8) return 'lt8s';
  if (s < 15) return 'lt15s';
  return 'ge15s';
}

// Pure merge: returns the updated blob. `req` increments iff patch.status is
// present. Single-writer rule per route: the middleware owns every non-scan
// route's bumps, and scan.ts owns every scan-route bump (status + detail in
// one write) — the two never race on the same blob.
// The only route labels allowed as keys in the daily ops blob. Anything else
// (bot probes like /api/.env, /api/graphql, /api/<random>) folds into `other`
// — otherwise every probe permanently grows the one blob that /api/stats
// serves and every homepage view downloads.
export const OPS_ROUTES = new Set([
  'scan',
  'aeo',
  'health',
  'stats',
  'patterns',
  'patterns.md',
  'llms.txt',
  'fix-prompt',
  'watch',
  'sites',
  'opt-in',
  'dashboard',
  'cron',
  'email',
  'me',
  'root',
]);

export function normalizeOpsRoute(route) {
  return OPS_ROUTES.has(route) ? route : 'other';
}

export function mergeOpsBlob(
  blob,
  route,
  patch: { status?: number | string; tier?: string; blocked?: string; navMs?: number } = {}
) {
  route = normalizeOpsRoute(route);
  const b =
    blob && typeof blob === 'object' && blob.routes && typeof blob.routes === 'object'
      ? blob
      : { date: null, routes: {} };
  if (!b.routes[route] || typeof b.routes[route] !== 'object') b.routes[route] = blankRouteBucket();
  const r = b.routes[route];
  if (patch.status !== undefined && patch.status !== null) {
    r.req += 1;
    const k = String(patch.status);
    r.byStatus[k] = (r.byStatus[k] || 0) + 1;
  }
  if (patch.tier) r.tiers[patch.tier] = (r.tiers[patch.tier] || 0) + 1;
  if (patch.blocked) r.blocked[patch.blocked] = (r.blocked[patch.blocked] || 0) + 1;
  if (typeof patch.navMs === 'number' && Number.isFinite(patch.navMs)) {
    const k = navBucket(patch.navMs);
    r.navMs[k] = (r.navMs[k] || 0) + 1;
  }
  return b;
}

export async function bumpOpsStats(kv, route, patch = {}, dateKey = null) {
  if (!kv || !route) return;
  const key = dateKey || opsDateKey();
  try {
    let blob = null;
    try {
      const raw = await kv.get(key);
      blob = raw ? JSON.parse(raw) : null;
    } catch {
      blob = null; // corrupted blob: restart the day rather than crash
    }
    if (!blob || !blob.date) blob = { date: key.slice(OPS_PREFIX.length), routes: {} };
    await kv.put(key, JSON.stringify(mergeOpsBlob(blob, route, patch)), {
      expirationTtl: OPS_TTL,
    });
  } catch {
    /* metrics must never break the request */
  }
}

async function getOpsBlob(kv, key) {
  if (!kv) return null;
  try {
    const raw = await kv.get(key);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return o && typeof o === 'object' && o.routes ? o : null;
  } catch {
    return null;
  }
}

export async function getOpsStats(kv, now = new Date()) {
  if (!kv) return { today: null, yesterday: null };
  const today = new Date(now);
  const yesterday = new Date(now.getTime() - 86400000);
  const [t, y] = await Promise.all([
    getOpsBlob(kv, opsDateKey(today)),
    getOpsBlob(kv, opsDateKey(yesterday)),
  ]);
  return { today: t, yesterday: y };
}

// ── Daily flow analytics (funnel events per critical flow, G-32/T-35) ────────
// One small JSON blob per UTC day (`stats:flows:YYYY-MM-DD`, same 30d TTL):
// named counters per flow (watch.subscribed, fixprompt.scanned, …) — the
// funnel view the per-route ops blobs can't give (a route count can't tell
// subscribe from unsubscribe, or assembled from scanned).
// Separate blob from ops BY DESIGN: handlers own every flow bump while the
// middleware owns every route bump, so the two writer roles never race on
// the same key (same accepted read-modify-write approximation within a blob
// as everywhere else here — trending, not billing).
// Privacy: aggregate counters only. Flow/event names are a fixed allowlist,
// counts are bare numbers — no domains, emails, IPs, or request IDs can ever
// enter the blob, so this is first-party product telemetry, not profiling.
const FLOW_PREFIX = 'stats:flows:';
const FLOW_EVENTS = {
  scan: ['completed', 'failed', 'blocked'],
  fixprompt: ['assembled', 'scanned'],
  watch: ['subscribed', 'confirmed', 'alerted', 'drift_alerted', 'unsubscribed'],
  dashboard: ['link_sent', 'session_minted'],
};

export function flowDateKey(d = new Date()) {
  return `${FLOW_PREFIX}${d.toISOString().slice(0, 10)}`;
}

export function mergeFlowBlob(blob, flow, event, count = 1) {
  // Malformed blobs reset rather than poison (greptile P2 on PR #183): arrays
  // pass typeof checks but swallow named props in JSON.stringify, so a
  // `"flows":[]` blob would eat events while reporting success.
  const plainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
  // A malformed `flows` resets the counters but keeps a VALID date (greptile
  // follow-ups on PR #183) — otherwise /api/stats would serve date:null
  // until the next event repaired it. Shape-checked: garbage strings reset.
  const rawDate = plainObject(blob) && blob.date;
  const keepDate =
    typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
  const b = plainObject(blob) && plainObject(blob.flows) ? blob : { date: keepDate, flows: {} };
  if (!plainObject(b.flows[flow])) b.flows[flow] = {};
  const prev = b.flows[flow][event];
  b.flows[flow][event] = (typeof prev === 'number' && Number.isFinite(prev) ? prev : 0) + count;
  return b;
}

function validFlowEvent(flow, event, count) {
  return (
    Object.prototype.hasOwnProperty.call(FLOW_EVENTS, flow) &&
    FLOW_EVENTS[flow].includes(event) &&
    Number.isInteger(count) &&
    count > 0
  );
}

export async function bumpFlowStats(kv, flow, event, count = 1, dateKey = null) {
  if (!kv || !validFlowEvent(flow, event, count)) return false;
  const key = dateKey || flowDateKey();
  try {
    let blob = null;
    try {
      const raw = await kv.get(key);
      blob = raw ? JSON.parse(raw) : null;
    } catch {
      blob = null; // corrupted blob: restart the day rather than crash
    }
    // The persisted date ALWAYS equals the key's date (greptile follow-up P2
    // on PR #183): a stored garbage date ("x") must not survive a merge.
    const merged = mergeFlowBlob(blob, flow, event, count);
    merged.date = key.slice(FLOW_PREFIX.length);
    await kv.put(key, JSON.stringify(merged), {
      expirationTtl: OPS_TTL,
    });
    return true;
  } catch {
    /* metrics must never break the request */
    return false;
  }
}

export async function getFlowStats(kv, now = new Date()) {
  if (!kv) return { today: null, yesterday: null };
  const today = new Date(now);
  const yesterday = new Date(now.getTime() - 86400000);
  // Flow blobs carry `.flows`, not `.routes`, so getOpsBlob's shape check
  // would reject them — read + validate raw (same corruption tolerance).
  const raw = async (key) => {
    try {
      const r = await kv.get(key);
      if (!r) return null;
      const o = JSON.parse(r);
      const plainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
      return plainObject(o) && plainObject(o.flows) ? o : null;
    } catch {
      return null;
    }
  };
  const [t, y] = await Promise.all([raw(flowDateKey(today)), raw(flowDateKey(yesterday))]);
  return { today: t, yesterday: y };
}

// Fire-and-forget emitter for handlers (mirrors deferOpsBump): via the passed
// context waitUntil when available so the KV write never sits on the latency
// path, detached otherwise (tests). Never throws, never awaits.
export function deferFlowBump(env, flow, event, count = 1, waitUntil = null) {
  try {
    const p = bumpFlowStats(env ? env.RESULTS : null, flow, event, count);
    if (typeof waitUntil === 'function') waitUntil(p);
    else void Promise.resolve(p).catch(() => {});
  } catch {
    /* metrics must never break the request */
  }
}

// Record EVERY persisted scan into the per-domain timeline + the global stats,
// regardless of whether the domain is monitored. This is what lets a public
// /score/<domain> page chart history and rank against peers. Watch
// baseline/regression stays in recordScanForWatch, layered on top; its own
// appendHistory call de-dupes against this one by scan id.
export async function recordScan(kv, slim) {
  if (!kv || !slim || !slim.domain) return;
  // The per-domain timeline records EVERY scan, but the global aggregates count
  // each domain once — otherwise re-scanning a single domain (a legitimate
  // redesign, or an attacker hammering /api/scan) would skew the public score
  // distribution, the per-category averages, and every other domain's percentile.
  const firstContribution = await claimStatsContribution(kv, slim.domain);
  await Promise.all([
    appendHistory(kv, slim.domain, historyPoint(slim)),
    ...(firstContribution ? [bumpScoreStats(kv, slim.score), bumpCategoryStats(kv, slim)] : []),
  ]);
}

// Claim a domain's single slot in the global aggregates. Returns true the first
// time a domain is recorded, false on every later scan of that domain. The
// marker lives 1 year. Tradeoff, stated plainly: a domain re-scanned after its
// marker expires contributes to the aggregates a second time (the aggregates
// themselves never expire). That slow second-order drift on already-approximate
// percentiles is the lesser evil versus one immortal key per scanned domain
// growing the namespace without bound. Get-then-put is not atomic — a rare concurrent
// race double-counts one domain, which is harmless for an aggregate.
// On a KV error we fall back to counting (a lost dedup beats dropping a real
// first scan from the stats).
const STATS_CONTRIB_TTL = 60 * 60 * 24 * 365; // 1 year
async function claimStatsContribution(kv, domain) {
  const key = `${STATS_CONTRIB_PREFIX}${domain}`;
  try {
    if (await kv.get(key)) return false;
    await kv.put(key, '1', { expirationTtl: STATS_CONTRIB_TTL });
  } catch {
    return true;
  }
  return true;
}

// Decide whether `current` is a regression from `baseline`. Pure — unit-tested.
export function isRegression(baseline, current) {
  if (!baseline || !current) return false;
  if (tierRank(current.tier) > tierRank(baseline.tier)) return true;
  return current.score - baseline.score >= REGRESSION_SCORE_DELTA;
}

// System-axis drift (Roadmap v2 P2a). The system score is 0–100 HIGHER-IS-BETTER
// (alignment with the site's own DESIGN.md). A drift event is: the page is no
// longer Aligned, AND either it fell from an Aligned baseline or its score
// dropped meaningfully (≥15). A site that was never Aligned doesn't "drift" on
// every sweep — only on a real worsening. 'No system'/'No data' never drift.
const SYSTEM_DRIFT_DELTA = 15;
const SYSTEM_OK = new Set(['Aligned']);
const SYSTEM_BAD = new Set(['Drifting', 'Off-system']);

export function isSystemDrift(baseline, current) {
  if (!baseline || !current) return false;
  if (!SYSTEM_BAD.has(current.tier)) return false;
  if (SYSTEM_OK.has(baseline.tier)) return true;
  if (typeof baseline.score !== 'number' || typeof current.score !== 'number') return false;
  return baseline.score - current.score >= SYSTEM_DRIFT_DELTA;
}

// Called from the scan handler after a result is persisted. If the scanned
// domain is being watched, append a history point, refresh last-seen, set the
// baseline if it was never established, and recompute the regressed flag.
// Returns a compact monitoring summary to fold into the scan response (so the
// UI can show "monitored · regressed A → C"), or null if the domain isn't watched.
export async function recordScanForWatch(kv, slim) {
  if (!kv || !slim || !slim.domain) return null;
  const watch = await getWatch(kv, slim.domain);
  if (!watch) return null;

  // History points carry a compact system reading when the axis ran, so the
  // report page can chart compliance over time alongside the slop score.
  const point = historyPoint(slim);
  await appendHistory(kv, slim.domain, point);

  // Establish the baseline on the first observed scan if registration happened
  // before any scan existed for the domain.
  if (watch.baselineScore == null) {
    watch.baselineScore = point.score;
    watch.baselineGrade = point.grade;
    watch.baselineTier = point.tier;
    watch.baselineId = point.id;
    watch.baselineAt = point.createdAt;
  }

  const baseline = {
    score: watch.baselineScore,
    grade: watch.baselineGrade,
    tier: watch.baselineTier,
  };
  const regressed = isRegression(baseline, point);

  watch.lastScore = point.score;
  watch.lastGrade = point.grade;
  watch.lastTier = point.tier;
  watch.lastId = point.id;
  watch.lastCheckedAt = point.createdAt;
  watch.regressed = regressed;
  // `notified` tracks whether we've already alerted for THIS regression so a
  // future cron/email job fires once per transition, not on every re-scan.
  if (!regressed) watch.notified = false;

  // System-axis tracking (P2a): same baseline/last/once-per-event pattern as the
  // slop score, but on the compliance reading. Only updates when the scan
  // actually ran the axis (slim.system present) so a designMd-less scan can't
  // erase system state.
  let systemDrift = false;
  if (slim.system) {
    if (watch.baselineSystemScore == null) {
      watch.baselineSystemScore = slim.system.score;
      watch.baselineSystemTier = slim.system.tier;
    }
    systemDrift = isSystemDrift(
      { score: watch.baselineSystemScore, tier: watch.baselineSystemTier },
      { score: slim.system.score, tier: slim.system.tier }
    );
    watch.lastSystemScore = slim.system.score;
    watch.lastSystemTier = slim.system.tier;
    watch.lastSystemAt = point.createdAt;
    watch.lastSystemDrift = slim.system.drift || [];
    watch.systemRegressed = systemDrift;
    if (!systemDrift) watch.systemNotified = false;
  }
  await putWatch(kv, watch);

  // Reconcile the derived directory row with the watch (the source of truth):
  // refresh it with the latest score if the domain is listed, or remove a stale
  // row if it was delisted but a previous delete didn't land. Best-effort —
  // never break a scan over the directory.
  try {
    // Only a VERIFIED claim may hold a public directory row; an unverified
    // `list:true` is intent only (activated by the confirm click).
    if (watch.listed && watch.verified) await setListing(kv, slim);
    else await deleteListing(kv, slim.domain);
  } catch (_) {
    /* directory row is derived; reconciled on a later scan */
  }

  const summary: any = {
    watched: true,
    regressed,
    baseline,
    delta: point.score - baseline.score,
  };
  if (slim.system) {
    summary.system = {
      score: slim.system.score,
      tier: slim.system.tier,
      drifted: systemDrift,
    };
  }
  return summary;
}

// Public-facing view of a watch — never leaks the subscriber's email, and
// withholds scores/history unless the owner has email-verified opt-in or is
// viewing their own authenticated session (#384).
export function publicWatch(watch, history, opts: { includeScores?: boolean } = {}) {
  if (!watch) return null;
  const allowScores = opts.includeScores === true || isEmailVerifiedListing(watch);
  if (!allowScores) {
    return {
      domain: watch.domain,
      monitoring: true,
      listed: !!watch.listed,
      withheld: true,
      plan: watch.plan || 'trial',
      createdAt: watch.createdAt,
      baseline: null,
      last: null,
      regressed: false,
      systemMonitoring: !!watch.system,
      system: null,
      history: [],
    };
  }
  return {
    domain: watch.domain,
    monitoring: true,
    listed: !!watch.listed,
    plan: watch.plan || 'trial',
    createdAt: watch.createdAt,
    baseline:
      watch.baselineScore == null
        ? null
        : {
            score: watch.baselineScore,
            grade: watch.baselineGrade,
            tier: watch.baselineTier,
            id: watch.baselineId,
            at: watch.baselineAt,
          },
    last:
      watch.lastScore == null
        ? null
        : {
            score: watch.lastScore,
            grade: watch.lastGrade,
            tier: watch.lastTier,
            id: watch.lastId,
            at: watch.lastCheckedAt,
          },
    regressed: !!watch.regressed,
    // System axis (P2a): compliance monitoring state. Never includes the email.
    systemMonitoring: !!watch.system,
    system:
      watch.lastSystemScore == null
        ? null
        : {
            score: watch.lastSystemScore,
            tier: watch.lastSystemTier,
            at: watch.lastSystemAt,
            baseline:
              watch.baselineSystemScore == null
                ? null
                : {
                    score: watch.baselineSystemScore,
                    tier: watch.baselineSystemTier,
                  },
            drifted: !!watch.systemRegressed,
            drift: (watch.lastSystemDrift || []).map((d) => ({ id: d.id, message: d.message })),
          },
    history: (history || []).map((h) => ({
      score: h.score,
      grade: h.grade,
      tier: h.tier,
      at: h.createdAt,
      ...(h.sys ? { system: { score: h.sys.score, tier: h.sys.tier } } : {}),
    })),
  };
}

// ── Public directory of scanned sites (opt-in — see VALIDATION.md) ────────────
// A site is listed ONLY when its owner opts in via the claim/monitor flow
// (POST /api/watch { list: true }) — never from an anonymous scan, so we never
// publish a verdict on a company that didn't ask to be there (a ROADMAP
// guardrail) — and only once the claim is email-verified. Listed sites are
// linked from /directory with rel="ugc nofollow" (user-submitted links earn
// no ranking credit, so the catalogue can't be farmed for SEO spam).
//
// Storage (RESULTS KV): l:<domain> → full listing record, with a compact display
// summary in the key's METADATA so the directory enumerates in one list() call
// without a per-row read.
const LISTING_TTL = 60 * 60 * 24 * 365; // 1 year

function listingMeta(record) {
  return {
    s: record.score,
    g: record.grade,
    tr: record.tier,
    id: record.id,
    t: (record.title || '').slice(0, 60),
    at: record.listedAt,
    // `v` marks a row written under the verified-only rule (every setListing
    // caller gates on watch.verified). Rows without it predate that rule and
    // are re-checked against their watch by listSites (greptile P2 on #217).
    v: 1,
  };
}

export async function getListing(kv, domain) {
  if (!kv || !domain) return null;
  const raw = await kv.get(`l:${domain}`);
  return raw ? JSON.parse(raw) : null;
}

// Create or refresh a listing from a slim scan result. Preserves the original
// listedAt across refreshes so the directory can show "listed since".
export async function setListing(kv, slim) {
  if (!kv || !slim?.domain) return null;
  const domain = slim.domain;
  const existing = await getListing(kv, domain);
  const record = {
    domain,
    url: `https://${domain}`,
    score: slim.score ?? null,
    grade: slim.grade ?? null,
    tier: slim.tier ?? null,
    id: slim.id ?? existing?.id ?? null,
    title: slim.title ?? existing?.title ?? null,
    verdict: slim.verdict ?? existing?.verdict ?? null,
    listedAt: existing?.listedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await kv.put(`l:${domain}`, JSON.stringify(record), {
    expirationTtl: LISTING_TTL,
    metadata: listingMeta(record),
  });
  return record;
}

export async function deleteListing(kv, domain) {
  if (!kv || !domain) return;
  await kv.delete(`l:${domain}`);
}

// Enumerate the directory from KV list metadata (cheap — no per-row get).
// Returns { sites, cursor, complete, scanned }. `cursor` paginates the raw KV
// scan; `scanned` counts rows that cost work beyond key iteration (returned
// rows and rows that needed a watch read). Legacy rows skipped without a read
// (already in lv:rejected, or over the check budget) are NOT counted, so a
// block of hidden legacy rows can't starve later valid listings out of
// listAllSites' row limit (greptile P1 on #340).
//
// Legacy rows (no `v` marker) were created before a listing required an
// email-verified claim, so each one is checked against its watch once: a row
// whose watch is listed+verified is shown and its domain recorded in the
// legacy-verified index (lv:verified); anything else is hidden and recorded in
// the legacy-rejected index (lv:rejected). Indexed domains skip the re-check,
// so the bounded per-request budget only spends on unchecked rows and makes
// progress across requests (greptile P1/P2 on #218).
//
// The read path never writes OR deletes a LISTING row. A rewrite racing
// performUnsubscribe could resurrect a removed listing, and a delete-by-domain
// racing confirm could remove the fresh `v:1` row confirm just wrote (greptile
// P1 follow-up on #218). Rejected legacy rows stay hidden here and are
// deleted OFF the read path by the daily sweep (cleanupLegacyListings). Stale
// index entries are harmless: every row written since the verified-only rule
// carries `v`, which bypasses both indexes, so only surviving legacy rows ever
// consult them.
export async function listSites(
  kv,
  {
    limit = 200,
    cursor = null,
    legacy = null,
  }: { limit?: number; cursor?: string | null; legacy?: LegacyState | null } = {}
) {
  if (!kv) return { sites: [], cursor: null, complete: true, scanned: 0 };
  const own = !legacy;
  const state = legacy || (await loadLegacyState(kv));
  const res = await kv.list({ prefix: 'l:', limit, cursor: cursor || undefined });
  const keys = res.keys || [];
  const sites = [];
  let skippedFree = 0;
  for (const k of keys) {
    const m = k.metadata || {};
    const domain = k.name.replace(/^l:/, '');
    if (!m.v && !state.verified.has(domain)) {
      // Checked before (stays hidden) or budget spent (hidden, fail closed):
      // no read, so these don't count toward the caller's row limit.
      if (state.rejected.has(domain) || state.left <= 0) {
        skippedFree++;
        continue;
      }
      state.left--;
      const ok = await isLegacyListingVerified(kv, domain);
      if (ok === null) continue; // KV hiccup: hide now, re-check later
      if (!ok) {
        state.rejected.add(domain);
        state.addedRejected.push(domain);
        continue;
      }
      state.verified.add(domain);
      state.added.push(domain);
    }
    sites.push({
      domain,
      url: `https://${domain}`,
      score: m.s ?? null,
      grade: m.g ?? null,
      tier: m.tr ?? null,
      id: m.id ?? null,
      title: m.t || null,
      listedAt: m.at || null,
    });
  }
  if (own) await flushLegacyState(kv, state);
  return {
    sites,
    cursor: res.list_complete ? null : res.cursor || null,
    complete: !!res.list_complete,
    scanned: keys.length - skippedFree,
  };
}

// Max watch lookups for unchecked legacy rows in one directory request.
const LEGACY_CHECKS_PER_REQUEST = 50;
const LEGACY_VERIFIED_KEY = 'lv:verified';
const LEGACY_REJECTED_KEY = 'lv:rejected';
const LEGACY_INDEX_MAX = 20000;
// Hard cap on KV list() pages per directory walk: hidden legacy rows don't
// count toward `max`, so this bounds the key iteration itself. Legacy rows
// are a finite, non-growing set (every new row carries `v`).
const DIRECTORY_MAX_LIST_PAGES = 50;

type LegacyState = {
  left: number;
  verified: Set<string>;
  rejected: Set<string>;
  added: string[];
  addedRejected: string[];
};

async function readLegacyIndex(kv, key): Promise<Set<string>> {
  try {
    const raw = await kv.get(key);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) return new Set(parsed.filter((d) => typeof d === 'string'));
  } catch {
    /* unreadable index: those legacy rows are re-checked within the budget */
  }
  return new Set();
}

async function loadLegacyState(kv): Promise<LegacyState> {
  const [verified, rejected, pending] = await Promise.all([
    readLegacyIndex(kv, LEGACY_VERIFIED_KEY),
    readLegacyIndex(kv, LEGACY_REJECTED_KEY),
    readPendingMap(kv),
  ]);
  // Rows parked by the sweep (lv:pending) are already known-hidden: treat
  // them as rejected so the read path doesn't spend its check budget on them.
  for (const d of Object.keys(pending)) rejected.add(d);
  return {
    left: LEGACY_CHECKS_PER_REQUEST,
    verified,
    rejected,
    added: [],
    addedRejected: [],
  };
}

// Merge newly classified domains into an index (re-read first to narrow lost
// updates between concurrent requests; a lost add only costs a re-check).
async function mergeLegacyIndex(kv, key, added: string[]) {
  if (!added.length) return;
  try {
    const current = await readLegacyIndex(kv, key);
    for (const d of added) current.add(d);
    const merged = [...current].slice(-LEGACY_INDEX_MAX);
    await kv.put(key, JSON.stringify(merged), { expirationTtl: LISTING_TTL });
  } catch {
    /* best-effort: rows are simply re-checked on a later request */
  }
}

async function flushLegacyState(kv, state: LegacyState) {
  await mergeLegacyIndex(kv, LEGACY_VERIFIED_KEY, state.added);
  await mergeLegacyIndex(kv, LEGACY_REJECTED_KEY, state.addedRejected);
}

// Classify a pre-verification listing row by its watch: true when the watch is
// listed AND verified, false otherwise, null on a KV error. Read-only: the
// row is never deleted here (see listSites).
async function isLegacyListingVerified(kv, domain): Promise<boolean | null> {
  try {
    const watch = await getWatch(kv, domain);
    return !!(watch && watch.listed && watch.verified);
  } catch {
    return null;
  }
}

// Walk the directory (paginates internally), BOUNDED so a large catalogue can't
// turn a public page render into an unbounded KV scan / memory blowout. Stops
// after `max` costed rows (default 5000; see listSites' `scanned`) or
// DIRECTORY_MAX_LIST_PAGES list() pages, whichever comes first, and shares one
// legacy budget + index across pages.
export async function listAllSites(kv, { max = 5000 } = {}) {
  if (!kv) return [];
  const out = [];
  let cursor = null;
  let scanned = 0;
  let pages = 0;
  const legacy = await loadLegacyState(kv);
  do {
    const r = await listSites(kv, { limit: Math.min(1000, max - scanned), cursor, legacy });
    out.push(...r.sites);
    scanned += r.scanned;
    cursor = r.cursor;
    pages++;
  } while (cursor && scanned < max && pages < DIRECTORY_MAX_LIST_PAGES);
  await flushLegacyState(kv, legacy);
  return out.slice(0, max);
}

// Make a verified, listed watch's directory row public — exactly the row the
// confirm click writes: the domain's latest public scan if any, else the
// watch's last-seen score (a never-scanned domain lists as pending).
export async function activateListing(kv, watch) {
  if (!kv || !watch?.domain) return null;
  const latest = await getLatestForDomain(kv, watch.domain).catch(() => null);
  return setListing(
    kv,
    latest || {
      domain: watch.domain,
      score: watch.lastScore,
      grade: watch.lastGrade,
      tier: watch.lastTier,
      id: watch.lastId,
      title: null,
    }
  );
}

async function writeLegacyIndex(kv, key, set: Set<string>) {
  const list = [...set].slice(-LEGACY_INDEX_MAX);
  if (list.length) await kv.put(key, JSON.stringify(list), { expirationTtl: LISTING_TTL });
  else await kv.delete(key);
}

// ── Legacy listing cleanup (OFF the read path — run by the daily sweep) ──────
// The directory read only HIDES legacy (pre-`v`) rows that lack a listed +
// verified watch; it never deletes (a delete there raced confirm). This job
// deletes them for real. It NEVER writes a listing: confirmation and scans are
// the only listing writers, so cleanup can't resurrect a row an unsubscribe
// is withdrawing (greptile P1 on #341).
//
// A legacy row is deleted only once confirmation is no longer possible
// (legacyRowDeletable): no live confirm-token marker (wvd:<domain>), AND the
// watch is missing or unverified with an `updatedAt` claim older than the
// token TTL + settle margin. No post-delete read is trusted (KV is eventually
// consistent), and a deletion is final.
//
// Bounded per run, with separate budgets so neither source starves the other:
//   • queue (lv:rejected, fed by the read path) — up to LEGACY_QUEUE_BUDGET;
//   • walk  (l: namespace from a resumable cursor, lv:cursor) for legacy rows
//     nobody has classified — up to LEGACY_WALK_BUDGET.
// Rows that can't be decided yet (claim still confirmable, or no timestamp)
// are parked in lv:pending { domain: retryAfterMs } and re-examined at most
// once per LEGACY_PENDING_RETRY_MS instead of every run (greptile P2 on #341).
// Errors are retried on the next run.
const LEGACY_CURSOR_KEY = 'lv:cursor';
const LEGACY_PENDING_KEY = 'lv:pending';
const LEGACY_QUEUE_BUDGET = 150;
const LEGACY_WALK_BUDGET = 50;
const LEGACY_CLEANUP_MAX_PAGES = 10;
const LEGACY_PENDING_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
const CONFIRMABLE_WINDOW_MS = (VERIFY_TTL + CONFIRM_SETTLE_MARGIN) * 1000;

const isListedVerified = (w) => !!(w && w.listed && w.verified);

async function readPendingMap(kv): Promise<Record<string, number>> {
  try {
    const raw = await kv.get(LEGACY_PENDING_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [d, t] of Object.entries(parsed)) if (typeof t === 'number') out[d] = t;
      return out;
    }
  } catch {
    /* unreadable: parked rows are simply re-examined */
  }
  return {};
}

async function readListingRow(kv, domain) {
  const key = `l:${domain}`;
  if (typeof kv.getWithMetadata === 'function') {
    const r = await kv.getWithMetadata(key);
    return r && r.value != null ? { metadata: r.metadata || {} } : null;
  }
  // No metadata access: can't prove the row is legacy, so never delete it.
  const v = await kv.get(key);
  return v != null ? { metadata: { v: 1 } } : null;
}

// True only when no confirmation can still verify this domain's watch.
async function legacyRowDeletable(kv, domain, watch, now = Date.now()) {
  if (await kv.get(`wvd:${domain}`)) return false; // a token may still be live
  if (!watch) return true; // confirm needs a watch; none exists
  if (watch.verified) return false;
  const claimedAt = Date.parse(watch.updatedAt || '');
  if (!Number.isFinite(claimedAt)) return false; // no timestamp: hide only
  return now - claimedAt > CONFIRMABLE_WINDOW_MS;
}

// One domain. Never writes a listing. Results: replaced | gone | verified |
// deleted | pending.
export async function cleanupLegacyListing(kv, domain, { now = Date.now() } = {}) {
  const row = await readListingRow(kv, domain);
  if (!row) return 'gone';
  if (row.metadata.v) return 'replaced'; // written by confirm/scan: not ours
  const watch = await getWatch(kv, domain);
  if (isListedVerified(watch)) return 'verified'; // shown via lv:verified
  if (!(await legacyRowDeletable(kv, domain, watch, now))) return 'pending';
  await deleteListing(kv, domain);
  return 'deleted';
}

export async function cleanupLegacyListings(
  kv,
  { queueMax = LEGACY_QUEUE_BUDGET, walkMax = LEGACY_WALK_BUDGET, now = Date.now() } = {}
) {
  const summary = {
    processed: 0,
    deleted: 0,
    verified: 0,
    pending: 0,
    skipped: 0,
    errors: 0,
    walkComplete: false,
  };
  if (!kv) return summary;
  const handled = new Set<string>(); // leaves lv:rejected
  const retry = new Set<string>(); // errored: stays in lv:rejected
  const parked: Record<string, number> = {}; // → lv:pending
  const unparked = new Set<string>(); // decided: leaves lv:pending
  const nowVerified: string[] = [];
  const handle = async (domain) => {
    summary.processed++;
    handled.add(domain);
    try {
      const r = await cleanupLegacyListing(kv, domain, { now });
      if (r === 'pending') {
        summary.pending++;
        parked[domain] = now + LEGACY_PENDING_RETRY_MS;
        return;
      }
      unparked.add(domain);
      if (r === 'deleted') summary.deleted++;
      else if (r === 'verified') {
        summary.verified++;
        nowVerified.push(domain);
      } else summary.skipped++;
    } catch {
      summary.errors++;
      retry.add(domain);
    }
  };

  // 1. Queue: due parked rows first, then the read path's rejected list.
  const pending = await readPendingMap(kv);
  const rejected = await readLegacyIndex(kv, LEGACY_REJECTED_KEY);
  const queue = [
    ...Object.keys(pending).filter((d) => pending[d] <= now),
    ...[...rejected].filter((d) => !(d in pending)),
  ];
  let queueUsed = 0;
  for (const d of queue) {
    if (queueUsed >= queueMax) break;
    queueUsed++;
    await handle(d);
  }
  // Rejected entries already parked (not yet due) leave the rejected list.
  for (const d of rejected) if (d in pending && !handled.has(d)) handled.add(d);

  // 2. Walk the namespace for legacy rows nobody has classified (resumable).
  const verified = await readLegacyIndex(kv, LEGACY_VERIFIED_KEY);
  let cursor = (await kv.get(LEGACY_CURSOR_KEY).catch(() => null)) || undefined;
  let walkUsed = 0;
  let pages = 0;
  while (walkUsed < walkMax && pages < LEGACY_CLEANUP_MAX_PAGES) {
    const res = await kv.list({ prefix: 'l:', limit: 1000, cursor });
    pages++;
    let stoppedEarly = false;
    for (const k of res.keys || []) {
      const d = k.name.replace(/^l:/, '');
      if ((k.metadata || {}).v || verified.has(d) || handled.has(d)) continue;
      if (rejected.has(d) || d in pending) continue; // the queue owns these
      if (walkUsed >= walkMax) {
        stoppedEarly = true;
        break;
      }
      walkUsed++;
      await handle(d);
    }
    if (stoppedEarly) break; // resume this page next run (cursor not advanced)
    if (res.list_complete) {
      cursor = undefined;
      summary.walkComplete = true;
      break;
    }
    cursor = res.cursor;
  }
  if (summary.walkComplete || !cursor) await kv.delete(LEGACY_CURSOR_KEY);
  else await kv.put(LEGACY_CURSOR_KEY, cursor, { expirationTtl: LISTING_TTL });

  // Persist: rejected list minus handled (keeping errored entries and any the
  // read path appended meanwhile); pending map with new parks and decisions.
  if (handled.size) {
    const current = await readLegacyIndex(kv, LEGACY_REJECTED_KEY);
    const next = new Set<string>();
    for (const d of current) if (!handled.has(d) || retry.has(d)) next.add(d);
    for (const d of retry) next.add(d);
    await writeLegacyIndex(kv, LEGACY_REJECTED_KEY, next);
  }
  if (Object.keys(parked).length || unparked.size) {
    const cur = await readPendingMap(kv);
    for (const d of unparked) delete cur[d];
    Object.assign(cur, parked);
    const entries = Object.entries(cur).slice(-LEGACY_INDEX_MAX);
    if (entries.length) {
      await kv.put(LEGACY_PENDING_KEY, JSON.stringify(Object.fromEntries(entries)), {
        expirationTtl: LISTING_TTL,
      });
    } else await kv.delete(LEGACY_PENDING_KEY);
  }
  await mergeLegacyIndex(kv, LEGACY_VERIFIED_KEY, nowVerified);
  return summary;
}

export { BADGE_TTL };
