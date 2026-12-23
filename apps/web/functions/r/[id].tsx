/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /r/:id: the result of one scan, and the link people paste into Slack or X.
//
// This is where the home page sends someone after their scan, so it has to work as a
// working page (what was found, where, what to do, scan again) and as a shared one. It
// is built from the same parts as the public /score/:domain page (_result.tsx).
//
// - rel=canonical points at /score/:domain, so a domain's many snapshots don't compete
//   with its one public page. The badge points there too, because it always shows the
//   latest score. "Copy link" shares this snapshot.
// - The page picture is never stored. The browser that ran the scan keeps it in
//   sessionStorage and resultScript draws it in; everyone else sees the outline.
// - A missing or expired id gets a 404 that explains the 90 days.

import { compareUrl } from '../_compare.js';
import { getResult } from '../_shared.js';
import { Frame, Message, MonitorCard, Page, ScanInput } from '../_ui.js';
import {
  RESULT_CSS,
  ResultBody,
  ShareEmbed,
  assembleFixPrompt,
  buildResultView,
  resultScript,
} from '../_result.js';

const ORIGIN = 'https://slop-detect.com';

function htmlResponse(node: any, { status = 200, cache = 'public, max-age=300' } = {}) {
  return new Response('<!doctype html>' + node.toString(), {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache },
  });
}

export async function onRequestGet({ params, env, request }) {
  const origin = new URL(request.url).origin;
  const id = String(params.id || '')
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, 16);
  const slim = id ? await getResult(env.RESULTS, id) : null;

  // No canonical here, because there is no domain to point at, and noindex so that dead
  // links never enter a search index.
  if (!slim) {
    const node = (
      <Page
        head={
          <>
            <title>Result expired or not found · slop-detect</title>
            <meta name="robots" content="noindex" />
          </>
        }
        origin={origin}
        mainClass="is-full"
      >
        <Message
          heading="This result is gone"
          field={
            <Frame>
              <p class="frame-h">Nothing left to mark.</p>
              <p class="frame-p">A new scan shows how the page looks today.</p>
            </Frame>
          }
        >
          <p class="lead">
            Shared results are kept for 90 days. This one has expired, or the link is incomplete.
            Run a new scan and you get a fresh link in about 10 seconds.
          </p>
          <ScanInput variant="hero" id="expired-scan" label="Scan" />
        </Message>
      </Page>
    );
    return htmlResponse(node, { status: 404, cache: 'public, max-age=300' });
  }

  const view = buildResultView(slim);
  const domain = slim.domain;
  const pageUrl = `${origin}/r/${slim.id}`;
  const hubUrl = `${ORIGIN}/score/${domain}`;
  const ogImg = `${origin}/og/${slim.id}.png`;
  const title = `${domain} scored ${slim.grade} (${slim.score}/100) on the AI-slop detector`;
  const desc =
    slim.verdict ||
    `${slim.patternsFlagged}/${slim.patternsTotal} AI-design-slop patterns triggered.`;
  const target = slim.finalUrl || slim.url || domain;
  const prompt = assembleFixPrompt(slim, view);
  const canFix = view.fixes.length > 0 || (slim.system?.drift || []).length > 0;

  const script = resultScript({
    shareText: `${domain} scored ${slim.grade} (${slim.score}/100) on the AI-design-slop detector. ${slim.verdict || ''}`,
    shareUrl: pageUrl,
    fixPrompt: prompt,
    // The same string ShareEmbed shows.
    badgeMd: `[![slop](${origin}/badge/${domain}.svg)](${hubUrl})`,
    domain,
    aeoUrl: target,
    id: slim.id,
    score: slim.score,
  });

  const head = (
    <>
      <title>{title}</title>
      <meta name="description" content={desc} />
      <link rel="canonical" href={hubUrl} />
      <meta property="og:type" content="website" />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={desc} />
      <meta property="og:image" content={ogImg} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:url" content={pageUrl} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={desc} />
      <meta name="twitter:image" content={ogImg} />
    </>
  );

  const node = (
    <Page head={head} css={RESULT_CSS} origin={origin} domain={domain} rescan script={script}>
      <ResultBody slim={slim} view={view} prompt={prompt} canFix={canFix} />

      <section class="wrap sec">
        <ShareEmbed
          slim={slim}
          origin={origin}
          pageUrl={hubUrl}
          links={[
            {
              href: `${origin}${compareUrl(slim)}`,
              label: 'Compare it with another page',
            },
            { href: `${origin}/score/${domain}`, label: `See the public page for ${domain}` },
          ]}
        />
      </section>

      <section class="wrap sec">
        <MonitorCard domain={domain} />
      </section>
    </Page>
  );

  return htmlResponse(node, { status: 200, cache: 'public, max-age=300' });
}
