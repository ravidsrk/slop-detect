// /api/watch — monitored domains (the willingness-to-pay test from VALIDATION.md)
//
//   POST /api/watch  { domain, email }              → start monitoring a domain
//   POST /api/watch  { domain, email, unsubscribe }  → stop monitoring it
//   GET  /api/watch?domain=<domain>                  → public monitoring status
//
// Scanning stays free forever; this is the paid CONTINUITY layer — we REMEMBER a
// domain and flag when it regresses to slop between redesigns. Subscribing with a
// provider configured issues a double-opt-in confirmation email; the daily sweep
// (/api/cron/sweep) re-scans verified domains and emails owners on a regression.
// With no email provider configured, subscribing still works and simply doesn't
// email (alertsActive:false) — see _email.js / _sweep.js.
//
// Rate-limit, CORS, and foreign-origin rejection are handled by
// functions/api/_middleware.js — this route gets the cheap (non-scan) limit and
// is NOT gated by Turnstile, so the signup form works without a captcha.

import {
  normalizeDomain,
  isValidEmail,
  getWatch,
  putWatch,
  performUnsubscribe,
  getHistory,
  getLatestForDomain,
  publicWatch,
  setListing,
  deleteListing,
  issueWatchToken,
  addToEmailIndex,
  watchVerifyAllowed,
  deferFlowBump,
  validateScanUrl,
} from '../_shared.js';
import { emailConfigured, sendEmail } from '../_email.js';
import { buildVerificationEmail, mailFooter } from '../_alerts.js';
import { sessionEmail } from '../_session.js';
import { report } from '../_report.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// The same refusal twice: `error` for programs, `message` for the forms on the site.
const SAY = {
  offline: 'Watching is unavailable right now. Try again in a few minutes.',
  domain: 'That does not look like a domain. Try something like yourdomain.com.',
  email: 'That does not look like an email address.',
  taken:
    'This domain is already being watched. To change it, sign in to the dashboard with the address it was added with.',
  webhook: 'The webhook has to be a public address that starts with https://.',
};
function refuse(error: string, status: number, message: string) {
  return json({ error, message }, status);
}

// GET /api/watch?domain=example.com — monitoring status + score history.
// Withholds score/grade/tier/history unless the owner has email-verified opt-in
// or holds an authenticated session for this watch (#384).
export async function onRequestGet({ request, env }) {
  const domain = normalizeDomain(new URL(request.url).searchParams.get('domain') || '');
  if (!domain) return json({ error: 'a valid ?domain= is required' }, 400);
  if (!env.RESULTS) return json({ error: 'monitoring storage unavailable' }, 503);

  const watch = await getWatch(env.RESULTS, domain);
  if (!watch) return json({ domain, monitoring: false });

  const authedEmail = env.SESSION_SECRET
    ? await sessionEmail(request, env.SESSION_SECRET, env.RESULTS)
    : null;
  const isOwner = Boolean(
    authedEmail && String(authedEmail).toLowerCase() === String(watch.email || '').toLowerCase()
  );
  const history = await getHistory(env.RESULTS, domain);
  return json(publicWatch(watch, history, { includeScores: isOwner }));
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.RESULTS) return refuse('monitoring storage unavailable', 503, SAY.offline);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const domain = normalizeDomain(body?.domain);
  if (!domain) {
    return refuse('a valid `domain` is required (e.g. "example.com")', 400, SAY.domain);
  }

  if (!isValidEmail(body?.email)) {
    return refuse('a valid `email` is required to monitor a domain', 400, SAY.email);
  }
  const email = String(body.email).trim().toLowerCase();

  const authedEmail = env.SESSION_SECRET
    ? await sessionEmail(request, env.SESSION_SECRET, env.RESULTS)
    : null;
  const hasOwnerSession = (watchRecord: any) =>
    Boolean(
      authedEmail &&
      watchRecord &&
      String(authedEmail).toLowerCase() === String(watchRecord.email || '').toLowerCase()
    );

  // ── Unsubscribe ────────────────────────────────────────────────────────────
  // Verified watches require an authenticated dashboard session (when
  // SESSION_SECRET is configured) so knowing/guessing an email cannot
  // unauthenticated-unsubscribe or silently enumerate subscribers (#382).
  if (body.unsubscribe) {
    const existing = await getWatch(env.RESULTS, domain);
    if (!existing) return json({ domain, monitoring: false, unsubscribed: false });
    if (existing.verified && env.SESSION_SECRET) {
      if (!hasOwnerSession(existing)) {
        return refuse(
          'Sign in to /dashboard (or use the unsubscribe link in an alert email) to stop a verified monitor.',
          403,
          SAY.taken
        );
      }
    } else if (existing.email !== email) {
      return refuse('email does not match the subscriber for this domain', 403, SAY.taken);
    }
    const removed = await performUnsubscribe(env.RESULTS, domain, existing.email);
    if (removed) deferFlowBump(env, 'watch', 'unsubscribed', 1, waitUntil);
    return json({ domain, monitoring: false, unsubscribed: removed });
  }

  // ── Subscribe (idempotent) ───────────────────────────────────────────────────
  let existing = await getWatch(env.RESULTS, domain);

  // Ownership guard (#382): once a domain is claimed AND VERIFIED, mutations
  // require an authenticated dashboard session (when SESSION_SECRET is
  // configured), preventing both unauthenticated watch takeover/delisting and
  // silent subscriber email enumeration via 403-vs-200 oracles.
  if (existing && existing.verified) {
    if (env.SESSION_SECRET) {
      if (!hasOwnerSession(existing)) {
        return refuse(
          'This domain has a verified monitor. Sign in at /dashboard to modify its settings.',
          403,
          SAY.taken
        );
      }
    } else if (existing.email !== email) {
      return refuse(
        'this domain is already claimed by a different email; contact that owner to make changes',
        403,
        SAY.taken
      );
    }
  } else if (existing && existing.email !== email) {
    existing = null;
  }

  const now = new Date().toISOString();

  // Seed the baseline from the domain's most recent public scan if one exists,
  // so a domain registered right after a scan starts watching from a known
  // point. If nothing's been scanned yet, the baseline is set on the next scan
  // (see recordScanForWatch). Preserve an established baseline on re-subscribe.
  const latest = await getLatestForDomain(env.RESULTS, domain).catch(() => null);

  // Opt-in to the public directory: `list:true` records listing intent;
  // `list:false` delists it; omitting it preserves the current state. This is
  // the ONLY way a domain enters the directory — and the row only goes public
  // once the claim is email-verified (confirm.tsx activates it), so an
  // unproven claim can never publish a link or squat a listing.
  const listed =
    body.list === true ? true : body.list === false ? false : (existing?.listed ?? false);

  // Design-system monitoring (Roadmap v2 P2a): `system: true` makes the daily
  // sweep also check the domain against its <origin>/DESIGN.md and alert on
  // drift (the agency value proposition). Same explicit-set / omit-preserves
  // semantics as `list`; covered by the same ownership guard above.
  const systemMonitoring =
    body.system === true ? true : body.system === false ? false : (existing?.system ?? false);

  // Optional webhook URL (#335): must be HTTPS and pass SSRF validation.
  let webhookUrl = existing?.webhookUrl ?? null;
  if (body.webhookUrl === null || body.webhookUrl === '') {
    webhookUrl = null;
  } else if (typeof body.webhookUrl === 'string') {
    const trimmedHook = body.webhookUrl.trim();
    if (!/^https:\/\//i.test(trimmedHook)) {
      return refuse('webhookUrl must use https://', 400, SAY.webhook);
    }
    const hv = validateScanUrl(trimmedHook);
    if (hv.error) {
      return refuse(`webhookUrl: ${hv.error}`, hv.status || 400, SAY.webhook);
    }
    webhookUrl = hv.url;
  }

  const watch = {
    domain,
    email,
    system: systemMonitoring,
    webhookUrl,
    webhookFailures: existing?.webhookUrl === webhookUrl ? (existing?.webhookFailures ?? 0) : 0,
    webhookDisabled:
      existing?.webhookUrl === webhookUrl ? (existing?.webhookDisabled ?? false) : false,
    plan: existing?.plan || 'trial',
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    baselineScore: existing?.baselineScore ?? latest?.score ?? null,
    baselineGrade: existing?.baselineGrade ?? latest?.grade ?? null,
    baselineTier: existing?.baselineTier ?? latest?.tier ?? null,
    baselineId: existing?.baselineId ?? latest?.id ?? null,
    baselineAt: existing?.baselineAt ?? latest?.createdAt ?? null,
    lastScore: existing?.lastScore ?? latest?.score ?? null,
    lastGrade: existing?.lastGrade ?? latest?.grade ?? null,
    lastTier: existing?.lastTier ?? latest?.tier ?? null,
    lastId: existing?.lastId ?? latest?.id ?? null,
    lastCheckedAt: existing?.lastCheckedAt ?? latest?.createdAt ?? null,
    listed,
    regressed: existing?.regressed ?? false,
    notified: existing?.notified ?? false,
    // System-axis state is owned by recordScanForWatch — preserve it across
    // re-subscribes so toggling `list`/email can't erase the compliance baseline.
    baselineSystemScore: existing?.baselineSystemScore ?? null,
    baselineSystemTier: existing?.baselineSystemTier ?? null,
    lastSystemScore: existing?.lastSystemScore ?? null,
    lastSystemTier: existing?.lastSystemTier ?? null,
    lastSystemAt: existing?.lastSystemAt ?? null,
    lastSystemDrift: existing?.lastSystemDrift ?? [],
    systemRegressed: existing?.systemRegressed ?? false,
    systemNotified: existing?.systemNotified ?? false,
    // Privacy/consent: record WHEN the email was submitted and under which
    // policy version (lawful basis = consent). `verified` stays false until a
    // double-opt-in confirmation is added — no alert email may be sent to an
    // unverified address. Deletion = unsubscribe (email-matched) or /privacy.
    consentAt: existing?.consentAt || now,
    policyVersion: '2026.06',
    verified: existing?.verified ?? false,
  };

  // The WATCH is the source of truth; the directory row is derived state.
  // Persist the watch FIRST so a public row can never exist without an owner
  // (an orphan row can't be delisted via the email-gated flow — strictly worse
  // than a missing row). Then reconcile the row to match. The reconcile is
  // best-effort: every scan rebuilds OR removes the row from `watch.listed`
  // (recordScanForWatch), so a transient KV hiccup here self-heals and never
  // strands a row. List from the best score we have; a never-scanned domain
  // lists as "pending", filled in on its next scan.
  await putWatch(env.RESULTS, watch);
  // Only populate the email->domains index once the watch is verified (or when
  // email verification is not configured / waitlist-only) so attackers cannot
  // trigger both confirmation + dashboard magic-link spam to unverified victims (#382).
  if (watch.verified || !emailConfigured(env)) {
    await addToEmailIndex(env.RESULTS, email, domain);
  }
  try {
    if (listed && watch.verified) {
      const seed = latest || {
        domain,
        score: watch.lastScore,
        grade: watch.lastGrade,
        tier: watch.lastTier,
        id: watch.lastId,
        title: null,
      };
      await setListing(env.RESULTS, seed);
    } else {
      // Delisted, or listed-but-unverified: no public row either way. Any
      // pre-existing row from a replaced unverified claim is removed here.
      await deleteListing(env.RESULTS, domain);
    }
  } catch (_) {
    /* derived row — reconciled on the domain's next scan */
  }

  // Double-opt-in: if an email provider is configured and this address isn't
  // verified yet, issue a single-use token and send the confirmation email. No
  // alert email is ever sent until the owner confirms. Best-effort — a send
  // failure must not fail the subscription (the consent record still stands).
  const origin = new URL(request.url).origin;
  const alertsLive = emailConfigured(env);
  let verificationSent = false;
  // Per-recipient cap: the confirmation email goes to a caller-supplied address,
  // so without a per-email throttle one IP could bomb a victim's inbox (the
  // per-IP middleware limit alone allows ~20/min). Gate the whole issue+send on
  // a hashed-email counter (fail-closed). Subscribing still succeeds; only the
  // email is throttled, so the consent record and monitoring are unaffected.
  if (alertsLive && !watch.verified && (await watchVerifyAllowed(env.RATE_LIMIT, email))) {
    try {
      const token = await issueWatchToken(env.RESULTS, domain, email);
      if (token) {
        const confirmUrl = `${origin}/api/watch/confirm?token=${token}`;
        // Transactional footer: postal + privacy, no unsubscribe line (a
        // single confirmation mail has nothing to unsubscribe from).
        if (!env.MAIL_POSTAL_ADDRESS) report(env, 'warn', 'mail_postal_missing', {});
        const msg = buildVerificationEmail(domain, confirmUrl, {
          footer: mailFooter({ postal: env.MAIL_POSTAL_ADDRESS }),
        });
        const res = await sendEmail(env, { to: email, subject: msg.subject, text: msg.text });
        verificationSent = !!(res && res.sent);
      }
    } catch (_) {
      /* best-effort */
    }
  }

  // New subscriptions only (re-POSTs are idempotent updates, not funnel adds).
  if (!existing) deferFlowBump(env, 'watch', 'subscribed', 1, waitUntil);
  const history = await getHistory(env.RESULTS, domain);
  return json(
    {
      ...publicWatch(watch, history, { includeScores: hasOwnerSession(watch) }),
      monitoring: true,
      alreadyMonitored: !!existing,
      directoryUrl: listed && watch.verified ? `${origin}/directory` : null,
      // Honest state: alerts are live only when a provider is configured AND the
      // address has confirmed (double opt-in). Always surface privacy + deletion.
      alertsActive: alertsLive && !!watch.verified,
      verified: !!watch.verified,
      verificationSent,
      privacyPolicy: `${origin}/privacy.md`,
      note:
        (watch.baselineScore == null
          ? 'Baseline will be set the next time this domain is scanned. '
          : 'Monitoring active — we recorded the current score as your baseline. ') +
        (alertsLive
          ? watch.verified
            ? 'Regression alerts are on for this confirmed address. '
            : 'Check your email to confirm and switch on regression alerts. '
          : 'Regression-alert emails are not active yet — you are on the waitlist and your baseline is recorded. ') +
        (listed && !watch.verified
          ? 'Your directory listing goes public once the claim is email-verified. '
          : '') +
        'Unsubscribe anytime by POSTing { unsubscribe: true } with the same email.',
    },
    existing ? 200 : 201
  );
}
