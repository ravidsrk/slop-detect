/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /compare/:a/:b: two scan results next to each other, and the link to share them.
//
// The form on /compare scans both pages and comes here. It shows nothing that the two
// results (/r/:a and /r/:b) don't show already, so like those it is a snapshot that
// expires after 90 days, and it stays out of search indexes.

import {
  COMPARE_CSS,
  PairChecks,
  PairHabits,
  PairPictures,
  PairScale,
  addressOf,
  compareUrl,
  habitRows,
  pairOf,
  whoHasWhat,
} from '../../_compare.js';
import { Beta, PICTURE_SCRIPT, PageSheet, RESULT_CSS } from '../../_result.js';
import { jsonForScript } from '../../_render.js';
import { getResult } from '../../_shared.js';
import { Frame, Message, Page } from '../../_ui.js';

const cleanId = (v: unknown) =>
  String(v || '')
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, 16);

function html(node: any, status = 200) {
  return new Response('<!doctype html>' + node.toString(), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}

const PAGE_CSS = `
  .cp-top{padding-top:56px;padding-bottom:48px}
  .cp-top .display-page{overflow-wrap:anywhere}
  .cp-v{margin-top:16px;font-size:22px;font-weight:600;line-height:1.4}
  .cp-top .ps{margin-top:44px}
  .cp-row{margin-top:30px;display:flex;flex-wrap:wrap;gap:10px}
  .cp-note{margin-top:28px;max-width:72ch;font-size:15px;line-height:1.55;color:var(--text-4)}
  .cp-end{margin-top:36px;display:flex;flex-wrap:wrap;gap:10px}
  @media(max-width:900px){.cp-top{padding-top:36px;padding-bottom:36px}}
  @media(max-width:640px){.cp-end .btn{flex:1 1 auto}}
`;

export async function onRequestGet({ params, env, request }) {
  const origin = new URL(request.url).origin;
  const ids = [cleanId(params.a), cleanId(params.b)];
  const [one, two] = await Promise.all(ids.map((id) => (id ? getResult(env.RESULTS, id) : null)));

  if (!one || !two) {
    const left = one || two;
    const node = (
      <Page
        head={
          <>
            <title>Comparison not found · slop-detect</title>
            <meta name="robots" content="noindex" />
          </>
        }
        origin={origin}
        current="/compare"
        mainClass="is-full"
      >
        <Message
          heading="This comparison is gone"
          field={
            <Frame>
              <p class="frame-h">Nothing to put side by side.</p>
              <p class="frame-p">
                {left
                  ? `The result for ${left.domain} is still here. The other one is not.`
                  : 'Neither of the two results is here any more.'}
              </p>
            </Frame>
          }
        >
          <p class="lead">
            Results are kept for 90 days, and at least one of these two has expired or the link is
            incomplete. Compare the pages again and you get a new link.
          </p>
          <p class="go">
            <a class="btn btn-primary" href={left ? compareUrl(left) : '/compare'}>
              Compare two pages
            </a>
          </p>
        </Message>
      </Page>
    );
    return html(node, 404);
  }

  const pair = pairOf(one, two);
  const { a, b } = pair;
  const rows = habitRows(a, b);
  const url = `${origin}/compare/${a.slim.id}/${b.slim.id}`;
  const title = `${pair.title}: ${a.slim.score} and ${b.slim.score} out of 100`;
  const both = [addressOf(a.slim), addressOf(b.slim)];
  const rules = [...new Set([a, b].map((s) => s.slim.definitionsVersion).filter(Boolean))];

  const script = `(function(){
  ${PICTURE_SCRIPT}
  drawPicture(${jsonForScript(a.slim.id)},document.getElementById('pg-a'));
  drawPicture(${jsonForScript(b.slim.id)},document.getElementById('pg-b'));
  var copy=document.getElementById('copyLink');
  copy.addEventListener('click',function(){
    if(!navigator.clipboard)return;
    navigator.clipboard.writeText(${jsonForScript(url)}).then(function(){
      copy.textContent='Copied';
      setTimeout(function(){copy.textContent='Copy link';},2000);
    });
  });
})();`;

  const node = (
    <Page
      origin={origin}
      current="/compare"
      css={RESULT_CSS + COMPARE_CSS + PAGE_CSS}
      script={script}
      head={
        <>
          <title>{title}</title>
          <meta name="description" content={pair.verdict} />
          <meta name="robots" content="noindex" />
          <meta property="og:type" content="website" />
          <meta property="og:title" content={title} />
          <meta property="og:description" content={pair.verdict} />
          <meta property="og:url" content={url} />
          <meta property="og:image" content={`${origin}/og.png`} />
          <meta name="twitter:card" content="summary_large_image" />
        </>
      }
    >
      <PageSheet page={a.slim.page} sheet="pg-a" />
      <PageSheet page={b.slim.page} sheet="pg-b" />

      <section class="wrap cp-top">
        <h1 class="display-page">{pair.title}</h1>
        <p class="cp-v">{pair.verdict}</p>
        <PairScale a={a} b={b} />
        <p class="cp-note">
          Lower is better: 0 to 9 is Clean, 10 to 27 is Mild and 28 or more is Heavy. The scale is
          an <Beta />, so treat it as a hint.
          {rules.length > 1
            ? ` These two scans used different versions of the rules (${rules.join(' and ')}).`
            : ''}
        </p>
        <div class="cp-row">
          <button class="btn btn-primary" type="button" id="copyLink">
            Copy link
          </button>
          {pair.same ? (
            <a
              class="btn btn-outline"
              href={`/?url=${encodeURIComponent(both[1])}`}
              data-scan={both[1]}
              data-scan-with="refresh"
            >
              Scan it again
            </a>
          ) : (
            <a
              class="btn btn-outline"
              href={`/compare?a=${encodeURIComponent(both[0])}&b=${encodeURIComponent(both[1])}`}
              data-scan={both.join(' ')}
              data-scan-with="refresh"
            >
              Scan both again
            </a>
          )}
        </div>
      </section>

      <div class="field-band">
        <div class="wrap">
          <PairPictures a={a} b={b} sheets={['pg-a', 'pg-b']} />
        </div>
      </div>

      <section class="wrap sec" aria-labelledby="habits-h">
        <h2 class="h2" id="habits-h">
          {pair.same ? 'What is different' : 'What separates them'}
        </h2>
        <p class="sec-p">
          {rows.length ? whoHasWhat(pair, rows) : 'Neither page has any of the habits we score.'}
        </p>
        {rows.length ? <PairHabits pair={pair} /> : null}
        <PairChecks pair={pair} />
        <div class="cp-end">
          <a class="btn btn-outline" href={`/r/${a.slim.id}`}>
            Fix list for {pair.same ? 'the earlier scan' : a.name}
          </a>
          <a class="btn btn-outline" href={`/r/${b.slim.id}`}>
            Fix list for {pair.same ? 'the later scan' : b.name}
          </a>
          <a class="btn btn-outline" href="/compare">
            Compare two other pages
          </a>
        </div>
      </section>
    </Page>
  );
  return html(node);
}
