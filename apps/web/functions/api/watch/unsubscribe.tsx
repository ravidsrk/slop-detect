/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// /api/watch/unsubscribe?token=...: one-click unsubscribe (RFC 8058, G-16).
//
// The token is a stateless HMAC over one (domain, email) pair (_session.ts signUnsubscribe).
// It travels in the List-Unsubscribe header and in the footer of every alert email. GET shows
// a page with a button; only POST unsubscribes, because mail clients and link previews open
// links without asking. One-click clients POST `List-Unsubscribe=One-Click` to the same
// address and get a 2xx either way.
//
// Status: 200 done or already off, 503 no storage or secret, 400 no token, 403 bad signature
// or the alerts now go to a different address.

import { getWatch, performUnsubscribe, deferFlowBump } from '../../_shared.js';
import { verifyUnsubscribe, unsubscribeMatchesWatch } from '../../_session.js';
import { longDate } from '../../_result.js';
import { Button } from '../../_ui.js';
import { Watched, messagePage, nothing, offline } from './_message.js';

const badLink = () =>
  messagePage({
    title: 'Invalid link',
    status: 403,
    heading: "This link doesn't work",
    field: nothing('Nothing was changed.', 'If alerts were on, they still are.'),
    children: (
      <>
        <p class="lead">
          Part of it is wrong, or the alerts now go to a different address. Use the link in the
          newest alert email, or stop them from your dashboard.
        </p>
        <p class="go">
          <Button variant="primary" href="/dashboard" label="Open your dashboard" />
        </p>
      </>
    ),
  });

const incomplete = () =>
  messagePage({
    title: 'Incomplete link',
    status: 400,
    heading: 'This link is incomplete',
    field: nothing('Nothing was changed.', 'If alerts were on, they still are.'),
    children: (
      <>
        <p class="lead">
          The end of the address is missing. Open it straight from an alert email, or stop the
          alerts from your dashboard.
        </p>
        <p class="go">
          <Button variant="primary" href="/dashboard" label="Open your dashboard" />
        </p>
      </>
    ),
  });

export async function onRequestGet({ request, env }) {
  if (!env.RESULTS || !env.SESSION_SECRET) return offline();
  const token = new URL(request.url).searchParams.get('token');
  if (!token) return incomplete();
  const id = await verifyUnsubscribe(token, env.SESSION_SECRET);
  if (!id) return badLink();
  const watch = await getWatch(env.RESULTS, id.domain);
  if (!watch || !(await unsubscribeMatchesWatch(id, watch)))
    return messagePage({
      title: 'Alerts already off',
      heading: 'These alerts are already off',
      domain: id.domain,
      field: nothing('Nothing to stop.', `This address gets no alerts about ${id.domain}.`),
      children: (
        <>
          <p class="lead">We are not watching {id.domain} for you, so no email will come.</p>
          <p class="go">
            <Button variant="outline" href="/#monitor" label="Watch a domain" />
          </p>
        </>
      ),
    });

  const checked = longDate(watch.lastCheckedAt, false);
  return messagePage({
    title: 'Stop alerts',
    heading: `Stop alerts for ${id.domain}?`,
    domain: id.domain,
    field: (
      <Watched domain={id.domain}>
        <p class="frame-p">
          {checked ? `Checked every day, last on ${checked}.` : 'Checked every day.'}
        </p>
      </Watched>
    ),
    children: (
      <>
        <p class="lead">
          We stop the daily check and the emails right away
          {watch.listed ? ', and take the site out of the public directory' : ''}. You can start
          again at any time.
        </p>
        <form
          class="go"
          method="post"
          action={`/api/watch/unsubscribe?token=${encodeURIComponent(token)}`}
        >
          <Button variant="primary" type="submit" label="Stop alerts" />
          <Button variant="outline" href="/dashboard" label="Change settings instead" />
        </form>
      </>
    ),
  });
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.RESULTS || !env.SESSION_SECRET)
    return new Response(JSON.stringify({ error: 'storage offline' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Referrer-Policy': 'no-referrer' },
    });
  // The token travels in the URL (List-Unsubscribe header), not in the body: one-click
  // clients POST an empty `List-Unsubscribe=One-Click` form.
  const token = new URL(request.url).searchParams.get('token');
  if (!token) return badLink();
  const id = await verifyUnsubscribe(token, env.SESSION_SECRET);
  if (!id) return badLink();
  const watch = await getWatch(env.RESULTS, id.domain);
  // A stale token (the address changed since the mail was sent) must not stop the new
  // subscriber's alerts: refuse rather than guess.
  if (watch && !(await unsubscribeMatchesWatch(id, watch))) return badLink();
  // Funnel completeness (T-35 follow-up): one-click unsubscribes count as churn too, but only
  // when something was removed, like the API path. Replays (no watch) count nothing.
  if (watch && (await performUnsubscribe(env.RESULTS, id.domain, watch.email)))
    deferFlowBump(env, 'watch', 'unsubscribed', 1, waitUntil);
  // 200 either way: one-click clients only need the 2xx, and people get the page.
  return messagePage({
    title: 'Alerts off',
    heading: 'Alerts off',
    domain: id.domain,
    field: nothing('No more emails.', `We no longer check ${id.domain}.`),
    children: (
      <>
        <p class="lead">
          {id.domain} is no longer watched, and it is not in the public directory. Changed your
          mind? You can start again at any time.
        </p>
        <p class="go">
          <Button variant="primary" href="/" label="Scan a page" />
          <Button variant="outline" href="/#monitor" label="Watch a domain" />
        </p>
      </>
    ),
  });
}
