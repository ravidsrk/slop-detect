// POST /api/cron/sweep — run the monitoring sweep (re-scan verified domains,
// email owners on a new regression). Triggered by an external scheduler (a
// GitHub Actions cron, a Cloudflare cron Worker, or cron-job.org) — NOT by users.
//
// Auth: requires `Authorization: Bearer <CRON_SECRET>`. Returns 503 if the secret
// isn't configured (feature off by default).
//
// Required env to run:
//   CRON_SECRET       — shared secret the scheduler presents.
//   INTERNAL_API_KEY  — an `unlimited`-tier API key (minted in RATE_LIMIT KV) so
//                       the internal re-scans bypass the per-IP limit, the cost
//                       cap, and Turnstile.
//   RESEND_API_KEY / ALERT_FROM — to actually deliver alert emails (else no-op).

import {
  listWatches,
  getWatch,
  putWatch,
  deferFlowBump,
  cleanupLegacyListings,
  fetchAllowedUrl,
} from '../../_shared.js';
import { monitorSweep } from '../../_sweep.js';
import { buildWatchWebhook, validateWebhookUrl } from '../../_webhook.js';
import { sendEmail } from '../../_email.js';
import { buildRegressionAlert, buildDriftAlert, mailFooter } from '../../_alerts.js';
import { signUnsubscribe, unsubscribeUrl } from '../../_session.js';
import { report } from '../../_report.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// Constant-time-ish compare to avoid leaking the secret via timing.
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.CRON_SECRET)
    return json({ error: 'sweep_disabled', message: 'CRON_SECRET is not configured.' }, 503);
  if (!env.RESULTS) return json({ error: 'storage_unavailable' }, 503);

  const auth = request.headers.get('Authorization') || '';
  const bearerMatch = auth.match(/^Bearer\s+(.+)$/i);
  const presented = bearerMatch ? bearerMatch[1].trim() : '';
  if (!presented || !safeEqual(presented, env.CRON_SECRET)) {
    return json({ error: 'unauthorized' }, 401);
  }

  if (!env.INTERNAL_API_KEY) {
    return json(
      {
        error: 'misconfigured',
        message: 'INTERNAL_API_KEY (unlimited tier) is required for internal re-scans.',
      },
      500
    );
  }

  const origin = new URL(request.url).origin;
  // Default to a subrequest-safe batch size (10 watches/invocation, #386) so
  // one sweep stays well inside Cloudflare Workers' subrequest and wall-clock budgets.
  const reqUrl = new URL(request.url);
  const maxParam = reqUrl.searchParams.get('max');
  const defaultMax = parseInt(env.SWEEP_MAX || '10', 10) || 10;
  const max = Math.min(50, Math.max(1, parseInt(maxParam || String(defaultMax), 10) || defaultMax));

  // Re-scan a watched domain through the public scan path (keyed unlimited →
  // bypasses limits/cost-cap/Turnstile). Watches that opted into design-system
  // monitoring (watch.system) also run the system axis against the domain's
  // <origin>/DESIGN.md. The scan triggers recordScanForWatch, which updates the
  // watch's history + regression/drift flags as a side effect.
  const scanDomain = async (watch) => {
    const body: any = { url: `https://${watch.domain}`, axes: ['design'], refresh: true };
    if (watch.system) body.designMd = true;
    const res = await fetch(`${origin}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': env.INTERNAL_API_KEY },
      body: JSON.stringify(body),
    });
    if (!res.ok && res.status !== 422) {
      // 422 = the page couldn't be scored (bot wall/dead) — not fatal for a sweep.
      throw new Error(`scan ${watch.domain} -> ${res.status}`);
    }
  };

  // One-click unsubscribe (RFC 8058) for this recipient: signed URL in the
  // footer + List-Unsubscribe headers. FAILS CLOSED (greptile P1 on PR #173):
  // without SESSION_SECRET (unsigned URL) or MAIL_POSTAL_ADDRESS (postal
  // line) there is no compliant mail to send — and a degraded send would
  // return sent:true, consuming the event (notified) with no retry. So the
  // sender skips (sent:false, notified stays false) and the next configured
  // sweep delivers. The warn names the missing piece for the owner (H-02).
  const unsubFor = async (watch) => {
    if (!env.SESSION_SECRET || !env.MAIL_POSTAL_ADDRESS) {
      if (!env.MAIL_POSTAL_ADDRESS) report(env, 'warn', 'mail_postal_missing', {});
      return null;
    }
    const token = await signUnsubscribe(watch.domain, watch.email, env.SESSION_SECRET);
    if (!token) return null; // Unreachable (inputs guaranteed) — never emit `<null>`.
    const unsubUrl = unsubscribeUrl(origin, token);
    return {
      footer: mailFooter({ postal: env.MAIL_POSTAL_ADDRESS, unsubUrl }),
      headers: {
        'List-Unsubscribe': `<${unsubUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    };
  };

  const sendAlert = async (watch) => {
    const baseline = {
      score: watch.baselineScore,
      grade: watch.baselineGrade,
      tier: watch.baselineTier,
    };
    const current = { score: watch.lastScore, grade: watch.lastGrade, tier: watch.lastTier };
    const resultUrl = watch.lastId ? `${origin}/r/${watch.lastId}` : null;
    const u = await unsubFor(watch);
    if (!u) return { sent: false, reason: 'not_configured' };
    const msg = buildRegressionAlert(watch.domain, baseline, current, {
      resultUrl,
      footer: u.footer,
    });
    return sendEmail(env, {
      to: watch.email,
      subject: msg.subject,
      text: msg.text,
      headers: u.headers,
    });
  };

  // System-drift alert (P2a) — fires once per drift event, recovery re-arms.
  const sendDriftAlert = async (watch) => {
    const baseline = { score: watch.baselineSystemScore, tier: watch.baselineSystemTier };
    const current = { score: watch.lastSystemScore, tier: watch.lastSystemTier };
    const resultUrl = watch.lastId ? `${origin}/r/${watch.lastId}` : null;
    const u = await unsubFor(watch);
    if (!u) return { sent: false, reason: 'not_configured' };
    const msg = buildDriftAlert(watch.domain, baseline, current, watch.lastSystemDrift || [], {
      resultUrl,
      footer: u.footer,
    });
    return sendEmail(env, {
      to: watch.email,
      subject: msg.subject,
      text: msg.text,
      headers: u.headers,
    });
  };

  // Optional HTTPS webhook delivery (#335): SSRF-checked per hop, 5s timeout,
  // auto-disabled after 5 consecutive failures inside monitorSweep.
  const sendWebhook = async (watch, kind) => {
    const check = validateWebhookUrl(watch?.webhookUrl);
    if (!check.ok) return { sent: false, reason: 'invalid_webhook_url' };
    const resultUrl = watch.lastId
      ? `${origin}/r/${watch.lastId}`
      : `${origin}/score/${watch.domain}`;
    const built = buildWatchWebhook({
      domain: watch.domain,
      previous: {
        score: kind === 'system_drift' ? watch.baselineSystemScore : watch.baselineScore,
        tier: kind === 'system_drift' ? watch.baselineSystemTier : watch.baselineTier,
      },
      current: {
        score: kind === 'system_drift' ? watch.lastSystemScore : watch.lastScore,
        tier: kind === 'system_drift' ? watch.lastSystemTier : watch.lastTier,
      },
      permalink: resultUrl,
    });
    const host = new URL(check.url).hostname.toLowerCase();
    const isSlack = host === 'hooks.slack.com' || host.endsWith('.slack.com');
    const isDiscord =
      host === 'discord.com' ||
      host.endsWith('.discord.com') ||
      host === 'discordapp.com' ||
      host.endsWith('.discordapp.com');
    const payload = isSlack ? built.slack : isDiscord ? built.discord : { ...built.json, kind };
    // Never follow HTTP redirects on webhook POSTs (maxHops: 1, #386).
    const res = await fetchAllowedUrl(
      check.url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      { timeoutMs: 5000, maxHops: 1, attempts: 1 }
    );
    return { sent: Boolean(res && res.ok) };
  };

  // Sort oldest-checked-first so domains past `max` rotate across sweeps
  // instead of starving lexicographically past key #50.
  const watches = (await listWatches(env.RESULTS, { limit: 1000 })).sort((a, b) =>
    String(a?.lastCheckedAt || '').localeCompare(String(b?.lastCheckedAt || ''))
  );
  const summary = await monitorSweep({
    watches,
    scanDomain,
    getWatch: (d) => getWatch(env.RESULTS, d),
    putWatch: (w) => putWatch(env.RESULTS, w),
    sendAlert,
    sendDriftAlert,
    sendWebhook,
    max,
  });

  // Funnel counts, batched (one blob write per event kind, not per watch).
  if (summary.alerted > 0) deferFlowBump(env, 'watch', 'alerted', summary.alerted, waitUntil);
  if (summary.driftAlerted > 0)
    deferFlowBump(env, 'watch', 'drift_alerted', summary.driftAlerted, waitUntil);
  // Directory hygiene, OFF the read path: delete legacy (pre-verification)
  // listing rows with no listed+verified claim, bounded per run (see
  // cleanupLegacyListings). Best-effort — never fail the sweep over it.
  let listingCleanup = null;
  try {
    listingCleanup = await cleanupLegacyListings(env.RESULTS);
  } catch (e) {
    report(env, 'warn', 'listing_cleanup_failed', {
      message: e && e.message ? e.message : String(e),
    });
  }
  report(env, 'info', 'monitor_sweep', { ...summary, listingCleanup });
  return json({ ok: true, ...summary, listingCleanup });
}
