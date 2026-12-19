/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /api/watch/confirm?token=...  — double-opt-in confirmation (MNR-13).
//
// Clicking the link in the verification email burns the single-use token (7-day
// TTL) and flips the watch to verified:true — the only state in which regression
// alert emails are sent. People click these in a browser, so it returns a small
// HTML page; it now wears the same light editorial-instrument shell as the rest
// of the product (Nav / Footer / SectionLedger) and the confirmation micro-state
// language (design "Motion and interaction states > confirmation micro-states").
//
// Status contract preserved: 200 verified, 503 no storage, 400 missing token,
// 410 expired/used/superseded (token bound to a different email), 404 watch gone (alerts.test.js covers the lifecycle).

import { raw } from 'hono/html';
import {
  consumeWatchToken,
  getWatch,
  putWatch,
  addToEmailIndex,
  deferFlowBump,
  activateListing,
} from '../../_shared.js';
import { BRAND_FONTS_HEAD, BRAND_CSS } from '../../_brand.js';
import { Nav, Footer, SectionLedger, Button, UI_CSS } from '../../_ui.js';

// Page-specific layout: a left-aligned confirmation card centered as a block in
// the space between the sticky nav and the footer. Centering the column is fine;
// the prose stays left-aligned because centered sans body copy is itself a slop
// tell (design "Screen and section inventory > Landing").
const PAGE_CSS = `
  body{display:flex;flex-direction:column;min-height:100vh}
  .confirm{flex:1;display:flex;align-items:center;justify-content:center;padding:56px var(--pad-x)}
  .confirm-card{max-width:34rem;width:100%}
  .confirm-h{font-family:var(--serif);font-weight:500;font-size:var(--fs-h2-static);line-height:1.06;letter-spacing:-0.02em;color:var(--text);margin:12px 0 0}
  .confirm-state{font-family:var(--mono);font-size:var(--fs-mono);margin:12px 0 0}
  .confirm-state.ok{color:var(--clean-text)}
  .confirm-state.warn{color:var(--mild-text)}
  .confirm-state.err{color:var(--heavy-text)}
  .confirm-body{font-size:var(--fs-body);line-height:1.6;color:var(--text-2);margin:14px 0 0;max-width:54ch}
  .confirm-body strong{color:var(--text)}
  .confirm-next{font-family:var(--mono);font-size:var(--fs-body-xs);line-height:1.75;color:var(--text-4);margin:16px 0 0;max-width:54ch}
  .confirm-next code{background:var(--bg-2);border:1px solid var(--border);border-radius:3px;padding:1px 5px;color:var(--text-3)}
  .confirm-actions{margin-top:24px}
  .confirm-meta{font-family:var(--mono);font-size:var(--fs-mono-label);color:var(--text-6);margin-top:28px}
  @media(max-width:640px){.confirm{padding:40px 20px}}
`;

// One confirmation card, one of the five states. `tone` selects the mono
// micro-state color (ok / warn / err); `state` is the short confirmation line
// echoed under the heading; `body` is the prose; `action` is the outline button.
function page({
  title,
  status = 200,
  ledger,
  heading,
  tone,
  state,
  body,
  action,
  domain = '',
}: {
  title: string;
  status?: number;
  ledger: { tag: string; label: string };
  heading: any;
  tone: string;
  state: any;
  body: any;
  action?: { href: string; label: string };
  domain?: string;
}) {
  const doc = (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{`${title} · slop-detect`}</title>
        {raw(BRAND_FONTS_HEAD)}
        <style>{raw(BRAND_CSS)}</style>
        <style>{raw(UI_CSS)}</style>
        <style>{raw(PAGE_CSS)}</style>
      </head>
      <body>
        <Nav />
        <main class="confirm">
          <div class="confirm-card">
            <SectionLedger tag={ledger.tag} label={ledger.label} />
            <h1 class="confirm-h">{heading}</h1>
            <p class={`confirm-state ${tone}`}>{state}</p>
            {body}
            {action ? (
              <div class="confirm-actions">
                <Button variant="outline" href={action.href} label={action.label} />
              </div>
            ) : null}
            <p class="confirm-meta">slop-detect.com</p>
          </div>
        </main>
        <Footer domain={domain || '<domain>'} />
      </body>
    </html>
  );
  return new Response('<!doctype html>' + doc.toString(), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

function isPrefetchRequest(request) {
  const hdrs = request?.headers;
  if (!hdrs || typeof hdrs.get !== 'function') return false;
  const purpose = (
    hdrs.get('sec-purpose') ||
    hdrs.get('purpose') ||
    hdrs.get('x-purpose') ||
    hdrs.get('x-moz') ||
    ''
  ).toLowerCase();
  return purpose.includes('prefetch') || purpose.includes('preview');
}

async function performConfirm({ request, env, waitUntil }) {
  if (!env.RESULTS)
    return page({
      title: 'Unavailable',
      status: 503,
      ledger: { tag: 'monitoring', label: 'double opt-in' },
      heading: 'Temporarily unavailable',
      tone: 'warn',
      state: 'storage offline',
      body: (
        <p class="confirm-body">
          Monitoring storage is offline. Open the link again in a few minutes.
        </p>
      ),
      action: { href: '/', label: 'Back to slop-detect' },
    });

  const token = new URL(request.url).searchParams.get('token');
  if (!token)
    return page({
      title: 'Invalid link',
      status: 400,
      ledger: { tag: 'monitoring', label: 'double opt-in' },
      heading: 'Invalid confirmation link',
      tone: 'err',
      state: 'token missing',
      body: (
        <p class="confirm-body">
          This link is missing its token. Open it straight from the verification email, or
          re-subscribe for a fresh one.
        </p>
      ),
      action: { href: '/', label: 'Re-subscribe' },
    });

  const claim = await consumeWatchToken(env.RESULTS, token);
  const domain = claim?.domain;
  if (!domain)
    return page({
      title: 'Link expired',
      status: 410,
      ledger: { tag: 'monitoring', label: 'double opt-in' },
      heading: 'This link has expired or was already used',
      tone: 'warn',
      state: 'link expired or used',
      body: (
        <p class="confirm-body">
          Confirmation links are single-use and valid for 7 days. Re-subscribe to get a fresh one.
        </p>
      ),
      action: { href: '/', label: 'Re-subscribe' },
    });

  const watch = await getWatch(env.RESULTS, domain);
  if (!watch)
    return page({
      title: 'Not monitored',
      status: 404,
      ledger: { tag: 'monitoring', label: 'double opt-in' },
      heading: `${domain} isn't being monitored`,
      tone: 'err',
      state: 'monitor not found',
      domain,
      body: (
        <p class="confirm-body">
          The monitor may have been removed. Re-subscribe to start watching it again.
        </p>
      ),
      action: { href: '/', label: 'Re-subscribe' },
    });

  // The token only proves control of the address it was emailed to. If the
  // unverified claim has since been replaced by a different email (or this is
  // a legacy domain-only token), the link must not verify the current claim.
  if (!claim.email || claim.email !== String(watch.email || '').toLowerCase())
    return page({
      title: 'Link superseded',
      status: 410,
      ledger: { tag: 'monitoring', label: 'double opt-in' },
      heading: 'This link is no longer valid',
      tone: 'warn',
      state: 'claim changed',
      domain,
      body: (
        <p class="confirm-body">
          The monitoring claim for <strong>{domain}</strong> changed after this link was sent.
          Re-subscribe to get a fresh confirmation link.
        </p>
      ),
      action: { href: '/', label: 'Re-subscribe' },
    });

  watch.verified = true;
  watch.verifiedAt = new Date().toISOString();
  await putWatch(env.RESULTS, watch);
  await addToEmailIndex(env.RESULTS, watch.email, domain);
  // Verification is what makes a directory listing public: an opted-in but
  // unconfirmed claim stays out of /directory until this click.
  if (watch.listed) {
    try {
      await activateListing(env.RESULTS, watch);
    } catch {
      /* derived row — reconciled on the domain's next scan */
    }
  }
  deferFlowBump(env, 'watch', 'confirmed', 1, waitUntil);

  return page({
    title: 'Confirmed',
    status: 200,
    ledger: { tag: 'monitoring', label: 'double opt-in confirmed' },
    heading: "You're all set",
    tone: 'ok',
    state: `${domain} verified ✓`,
    domain,
    body: (
      <>
        <p class="confirm-body">
          <strong>{domain}</strong> is now monitored. We email you only when its slop score or
          DESIGN.md alignment regresses, never on a schedule.
        </p>
        <p class="confirm-next">
          Stop anytime: POST <code>{'{ unsubscribe: true }'}</code> with your email to{' '}
          <code>/api/watch</code>.
        </p>
      </>
    ),
    action: { href: '/dashboard', label: 'Your monitored domains' },
  });
}

export async function onRequestGet({ request, env }) {
  // Always keep GET idempotent (never burn tokens or opt-in on GET) so
  // enterprise email security scanners (Defender Safe Links, Proofpoint,
  // Mimecast) and prefetchers cannot involuntarily verify/publish domains (#382).
  if (!env.RESULTS)
    return page({
      title: 'Unavailable',
      status: 503,
      ledger: { tag: 'monitoring', label: 'double opt-in' },
      heading: 'Temporarily unavailable',
      tone: 'warn',
      state: 'storage offline',
      body: (
        <p class="confirm-body">
          Monitoring storage is offline. Open the link again in a few minutes.
        </p>
      ),
      action: { href: '/', label: 'Back to slop-detect' },
    });

  const token = new URL(request.url).searchParams.get('token') || '';
  if (!token)
    return page({
      title: 'Invalid link',
      status: 400,
      ledger: { tag: 'monitoring', label: 'double opt-in' },
      heading: 'Invalid confirmation link',
      tone: 'err',
      state: 'token missing',
      body: (
        <p class="confirm-body">
          This link is missing its token. Open it straight from the verification email, or
          re-subscribe for a fresh one.
        </p>
      ),
      action: { href: '/', label: 'Re-subscribe' },
    });

  return page({
    title: 'Confirm monitoring',
    status: 200,
    ledger: { tag: 'monitoring', label: 'double opt-in' },
    heading: 'Confirm monitoring',
    tone: 'warn',
    state: 'awaiting confirmation',
    body: (
      <>
        <p class="confirm-body">Click below to confirm email alerts for this domain monitor.</p>
        <form method="post" action={`/api/watch/confirm?token=${encodeURIComponent(token)}`}>
          <div class="confirm-actions">
            <button type="submit" class="btn btn-outline">
              Confirm email alerts
            </button>
          </div>
        </form>
      </>
    ),
  });
}

export async function onRequestPost({ request, env, waitUntil }) {
  return performConfirm({ request, env, waitUntil });
}
