/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// /api/watch/confirm?token=...: the link in the confirmation email (double opt-in, MNR-13).
//
// GET says what will be switched on and changes nothing, because mail security scanners
// (Defender Safe Links, Proofpoint, Mimecast) and link previews open every link (#382).
// POST, from the button on that page, uses up the single-use token (7 days) and sets
// verified:true, the only state in which alerts are sent.
//
// Status: 200 confirmed or ready to confirm, 503 no storage, 400 no token, 410 expired,
// used or replaced (the token belongs to a different email), 404 no longer watched.
// alerts.test.js covers the lifecycle.

import {
  consumeWatchToken,
  readWatchToken,
  getWatch,
  putWatch,
  addToEmailIndex,
  deferFlowBump,
  activateListing,
  REGRESSION_SCORE_DELTA,
} from '../../_shared.js';
import { Button, Scale } from '../../_ui.js';
import { Watched, messagePage, nothing, offline } from './_message.js';

const NEW_LINK = '/#monitor';
const unchanged = nothing('Nothing was changed.', 'Opening an old link does no harm.');

const incomplete = () =>
  messagePage({
    title: 'Incomplete link',
    status: 400,
    heading: 'This link is incomplete',
    field: unchanged,
    children: (
      <>
        <p class="lead">
          The end of the address is missing. Open it straight from the email, or ask for a new one.
        </p>
        <p class="go">
          <Button variant="primary" href={NEW_LINK} label="Get a new link" />
        </p>
      </>
    ),
  });

const expired = () =>
  messagePage({
    title: 'Link expired or used',
    status: 410,
    heading: 'This link no longer works',
    field: unchanged,
    children: (
      <>
        <p class="lead">
          Each link works once, for 7 days. If you already confirmed, your alerts are on and there
          is nothing left to do.
        </p>
        <p class="go">
          <Button variant="primary" href="/dashboard" label="Check in your dashboard" />
          <Button variant="outline" href={NEW_LINK} label="Get a new link" />
        </p>
        <p class="note">Asked for it a moment ago? Wait a minute and open the link again.</p>
      </>
    ),
  });

const gone = (domain: string) =>
  messagePage({
    title: 'Not watched',
    status: 404,
    heading: `We no longer watch ${domain}`,
    domain,
    field: unchanged,
    children: (
      <>
        <p class="lead">
          It was removed after this email was sent. You can start again whenever you like.
        </p>
        <p class="go">
          <Button variant="primary" href={NEW_LINK} label={`Watch ${domain} again`} />
        </p>
      </>
    ),
  });

const replaced = (domain: string) =>
  messagePage({
    title: 'Link replaced',
    status: 410,
    heading: 'This link is out of date',
    domain,
    field: unchanged,
    children: (
      <>
        <p class="lead">
          The request to watch {domain} changed after this email was sent. Use the newest email, or
          ask for a new link.
        </p>
        <p class="go">
          <Button variant="primary" href={NEW_LINK} label="Get a new link" />
        </p>
      </>
    ),
  });

// The watch a claim stands for, or the page that says why there is none.
async function watchFor(kv, claim): Promise<{ watch?: any; problem?: Response }> {
  if (!claim?.domain) return { problem: expired() };
  const watch = await getWatch(kv, claim.domain);
  if (!watch) return { problem: gone(claim.domain) };
  // The token only proves control of the address it was sent to. If the unverified claim has
  // since been replaced by a different email (or this is an old token without an email), the
  // link must not verify the current claim.
  if (!claim.email || claim.email !== String(watch.email || '').toLowerCase())
    return { problem: replaced(claim.domain) };
  return { watch };
}

export async function onRequestGet({ request, env }) {
  if (!env.RESULTS) return offline();
  const token = new URL(request.url).searchParams.get('token') || '';
  if (!token) return incomplete();

  // Reading a claim does not use it up, so the page can name the site.
  const { watch, problem } = await watchFor(env.RESULTS, await readWatchToken(env.RESULTS, token));
  if (!watch) return problem;

  return messagePage({
    title: 'Confirm monitoring',
    heading: `Switch on alerts for ${watch.domain}?`,
    domain: watch.domain,
    field: (
      <Watched domain={watch.domain}>
        <p class="frame-p">Waiting for you to confirm.</p>
      </Watched>
    ),
    children: (
      <>
        <p class="lead">
          We check the page every day and email you only when it gets worse:{' '}
          {REGRESSION_SCORE_DELTA} points or more, or a move from Clean to Mild or from Mild to
          Heavy.
          {watch.system ? ' We also tell you when it drifts from its own DESIGN.md.' : ''}
        </p>
        {watch.listed ? (
          <p class="note">
            You also asked for a place in the public directory. Confirming makes the site's score
            public there.
          </p>
        ) : null}
        <form
          class="go"
          method="post"
          action={`/api/watch/confirm?token=${encodeURIComponent(token)}`}
        >
          <Button variant="primary" type="submit" label="Switch on alerts" />
        </form>
        <p class="note">Not you? Close this page. Until somebody confirms, nothing is sent.</p>
      </>
    ),
  });
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.RESULTS) return offline();
  const token = new URL(request.url).searchParams.get('token');
  if (!token) return incomplete();

  const { watch, problem } = await watchFor(
    env.RESULTS,
    await consumeWatchToken(env.RESULTS, token)
  );
  if (!watch) return problem;

  watch.verified = true;
  watch.verifiedAt = new Date().toISOString();
  await putWatch(env.RESULTS, watch);
  await addToEmailIndex(env.RESULTS, watch.email, watch.domain);
  // Verification is what makes a directory listing public: an opted-in but unconfirmed
  // claim stays out of /directory until this click.
  if (watch.listed) {
    try {
      await activateListing(env.RESULTS, watch);
    } catch {
      /* derived row, reconciled on the domain's next scan */
    }
  }
  deferFlowBump(env, 'watch', 'confirmed', 1, waitUntil);

  const scored = watch.lastScore != null && watch.lastTier;
  return messagePage({
    title: 'Confirmed',
    heading: "You're all set",
    domain: watch.domain,
    field: (
      <Watched domain={watch.domain} clean>
        {scored ? <Scale score={watch.lastScore} tier={watch.lastTier} dark bare /> : null}
        <p class="frame-p">
          {scored
            ? `It starts at ${watch.lastScore} out of 100, ${watch.lastTier}. We measure every change from there.`
            : 'We have no score for it yet. The next scan sets the starting point.'}
        </p>
      </Watched>
    ),
    children: (
      <>
        <p class="lead">
          We watch {watch.domain} from now on and email you only when it gets worse. No news means
          nothing slipped.
        </p>
        <p class="go">
          {watch.lastId ? (
            <Button variant="primary" href={`/r/${watch.lastId}`} label="See the latest result" />
          ) : null}
          <Button
            variant={watch.lastId ? 'outline' : 'primary'}
            href="/dashboard"
            label="Open your dashboard"
          />
        </p>
        <p class="note">
          {watch.listed ? (
            <>
              The site is now in the{' '}
              <a class="link" href="/directory">
                public directory
              </a>
              .{' '}
            </>
          ) : null}
          To stop, use the link in any alert email or your dashboard.
        </p>
      </>
    ),
  });
}
