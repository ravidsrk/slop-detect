// POST /api/dashboard/link { email } — request a magic sign-in link for the
// agency dashboard (Roadmap v2 P2b).
//
// Anti-enumeration: the response is IDENTICAL whether or not the email owns any
// watches — a link is only actually sent when it does. Goes through the shared
// middleware (cheap rate limit, CORS, foreign-origin rejection; no Turnstile).
// Configured-off without an email provider + SESSION_SECRET, like alerts.

import {
  isValidEmail,
  getEmailDomains,
  getWatch,
  issueDashboardToken,
  emailHash,
  bumpFlowStats,
} from '../../_shared.js';
import { emailConfigured, sendEmail } from '../../_email.js';
import { buildDashboardLinkEmail, mailFooter } from '../../_alerts.js';
import { report } from '../../_report.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// Per-email send cap — stops address bombing while keeping the anti-enumeration
// response identical (we skip the send silently when over limit).
const DASHLINK_LIMIT = 3;
const DASHLINK_WINDOW_SEC = 3600;

// In-isolate send counter (same pattern as ogRenderAllowed/ogMem in _data.ts):
// KV get→put is not atomic, so concurrent sends in one isolate would all read
// the same stale count and overshoot. The mem counter serializes them; the KV
// key stays the cross-isolate backstop (with its residual race — see #109).
const dashMem = new Map();
function dashMemIncrement(email) {
  const now = Date.now();
  if (dashMem.size > 256) {
    for (const [k, v] of dashMem) if (now >= v.resetAt) dashMem.delete(k);
  }
  const cur = dashMem.get(email);
  if (!cur || now >= cur.resetAt) {
    dashMem.set(email, { count: 1, resetAt: now + DASHLINK_WINDOW_SEC * 1000 });
    return 1;
  }
  cur.count += 1;
  return cur.count;
}
function dashMemDecrement(email) {
  const cur = dashMem.get(email);
  if (!cur || cur.count <= 0) return;
  cur.count -= 1;
}

export async function dashLinkAllowed(kv, email) {
  // Over-cap denials must not consume budget: without the release, a burst
  // would wedge the address until the hour-long mem window resets.
  if (dashMemIncrement(email) > DASHLINK_LIMIT) {
    dashMemDecrement(email);
    return false;
  }
  if (!kv) {
    // Fail closed on missing RATE_LIMIT binding (matching watchVerifyAllowed, #382).
    dashMemDecrement(email);
    return false;
  }
  // Key on the hashed address, never the raw email, so a rate-limit counter is
  // not a place a plaintext address sits at rest.
  const key = `rl:dashlink:${await emailHash(email)}`;
  try {
    const n = parseInt(await kv.get(key), 10) || 0;
    if (n >= DASHLINK_LIMIT) {
      dashMemDecrement(email);
      return false;
    }
    await kv.put(key, String(n + 1), { expirationTtl: DASHLINK_WINDOW_SEC });
    return true;
  } catch {
    // Fail closed on the send path when KV is unavailable.
    dashMemDecrement(email);
    return false;
  }
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.RESULTS)
    return json({ error: 'dashboard_unavailable', message: 'Storage is offline.' }, 503);
  if (!emailConfigured(env) || !env.SESSION_SECRET) {
    return json(
      {
        error: 'dashboard_unavailable',
        // Needs the email provider and SESSION_SECRET (docs/operations/PRODUCTION.md).
        message: 'This server cannot send sign-in links yet.',
      },
      503
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }
  if (!isValidEmail(body?.email)) return json({ error: 'a valid `email` is required' }, 400);
  const email = String(body.email).trim().toLowerCase();

  // The one fixed response — composed before we know anything, returned in every
  // non-error path, so timing/shape can't reveal whether an account exists.
  const genericOk = {
    ok: true,
    message:
      'If that address monitors any domains, a sign-in link is on its way. It expires in 15 minutes.',
  };

  try {
    const domains = await getEmailDomains(env.RESULTS, email);
    if (domains.length) {
      const send = async () => {
        // Only send dashboard magic links to addresses with at least one verified
        // watch so attackers cannot double-bomb an unverified address (#382).
        // Checked inside waitUntil so response latency stays constant.
        const watches = await Promise.all(
          domains.slice(0, 50).map((d) => getWatch(env.RESULTS, d).catch(() => null))
        );
        const verifiedCount = watches.filter(
          (w) =>
            w &&
            w.verified &&
            String(w.email || '')
              .trim()
              .toLowerCase() === email
        ).length;
        if (verifiedCount === 0) return;
        if (!(await dashLinkAllowed(env.RATE_LIMIT, email))) return;
        const token = await issueDashboardToken(env.RESULTS, email);
        const loginUrl = `${new URL(request.url).origin}/dashboard?token=${token}`;
        // Transactional footer: postal + privacy, no unsubscribe line.
        if (!env.MAIL_POSTAL_ADDRESS) report(env, 'warn', 'mail_postal_missing', {});
        const msg = buildDashboardLinkEmail(loginUrl, verifiedCount, {
          footer: mailFooter({ postal: env.MAIL_POSTAL_ADDRESS }),
        });
        const sent = await sendEmail(env, { to: email, subject: msg.subject, text: msg.text });
        if (sent && sent.sent) await bumpFlowStats(env.RESULTS, 'dashboard', 'link_sent');
      };
      if (typeof waitUntil === 'function') {
        waitUntil(
          Promise.resolve()
            .then(send)
            .catch(() => {})
        );
      } else {
        await send().catch(() => {});
      }
    }
  } catch (_) {
    /* best-effort: still return the generic response */
  }

  return json(genericOk);
}
