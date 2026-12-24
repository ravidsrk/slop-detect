/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /report/:domain: one page about one site, to print or save as a PDF.
//
// It is written for the person an agency sends it to, who has never heard of slop-detect:
// the score on the scale, the page with its marks, what to fix and how, whether the site
// follows its own DESIGN.md, and how the score moved.
//
// Who sees the numbers: everyone, when the owner has confirmed by email and listed the
// site (isEmailVerifiedListing, the same gate as /score/:domain); otherwise only the owner,
// signed in to the dashboard (the same rule as GET /api/watch, #384). That second version
// is private and never cached. Nobody ever sees the watch's email address here.

import { raw } from 'hono/html';
import {
  normalizeDomain,
  getLatestForDomain,
  getWatch,
  getHistory,
  publicWatch,
  isEmailVerifiedListing,
} from '../_shared.js';
import { BRAND_FONTS_HEAD, BRAND_CSS } from '../_brand.js';
import { emailConfigured } from '../_email.js';
import {
  Beta,
  CHART_CSS,
  Overview,
  PageSheet,
  ScoreOverTime,
  buildResultView,
  longDate,
  nextStep,
} from '../_result.js';
import type { Finding } from '../_result.js';
import { sessionEmail } from '../_session.js';
import { Button, LogoLockup, NotADomain, Scale, UI_CSS } from '../_ui.js';

const ORIGIN = 'https://slop-detect.com';

const REPORT_CSS = `
  .rp-bar,.rp-who{width:100%;max-width:1024px;margin:0 auto;padding:20px var(--pad-x)}
  .rp-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px 28px}
  .rp-bar>div{display:flex;flex-wrap:wrap;align-items:center;gap:12px 24px;font-size:16px}
  .rp-who{padding-top:0;font-size:16px;line-height:1.55;color:var(--text-3)}
  .rp{flex:none;width:calc(100% - 2*var(--pad-x));max-width:960px;margin:0 auto 72px;padding:60px 68px 56px;background:var(--panel);border:1px solid var(--border);border-radius:6px}

  .rp-kind{font-size:16px;line-height:1.5;color:var(--text-3)}
  .rp-h1{margin-top:8px;font-family:var(--serif);font-weight:500;font-size:clamp(32px,4.4vw,52px);line-height:1.08;letter-spacing:-0.02em;overflow-wrap:anywhere}
  .rp section{margin-top:52px;padding-top:26px;border-top:1.5px solid var(--text)}
  .rp-h2{font-family:var(--serif);font-weight:500;font-size:30px;line-height:1.16;letter-spacing:-0.015em}
  .rp-p{margin-top:12px;max-width:62ch;font-size:17px;line-height:1.6;color:var(--text-2)}

  /* the score, next to the page with its marks */
  .rp-sum.has-pic{display:grid;grid-template-columns:minmax(0,1fr) 400px;gap:40px 52px;align-items:start}
  .rp-num{font-weight:600;font-size:92px;line-height:0.84;letter-spacing:-0.04em;font-variant-numeric:tabular-nums}
  .rp-num small{margin-left:6px;font-size:22px;font-weight:500;letter-spacing:0;color:var(--text-4)}
  .rp-tier{margin-top:16px;font-size:20px;font-weight:600}
  .rp-sum .scale{margin-top:22px;max-width:460px}
  .rp-sum .scale+.rp-p{margin-top:22px}
  .rp-next{margin-top:26px;font-size:20px;font-weight:600;line-height:1.4;text-wrap:balance}
  .rp-sum .pic{border:1px solid var(--border);border-radius:4px}
  .rp .ct-dot{border-color:var(--panel)}
  .rp-cap{margin-top:12px;font-size:15px;line-height:1.5;color:var(--text-4)}
  .sheet{position:absolute}
  .mk-tag a{display:block;color:inherit}
  .rp [data-n]::before{content:attr(data-n)}
  .rp .mk-tag [data-n]::before{margin-right:7px}
  .rp .tags-s [data-n]::before{margin-right:0}

  /* what to fix */
  .rp-list{list-style:none;margin-top:12px}
  .rp-list>li{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:6px 16px;padding:22px 0;border-bottom:1px solid var(--border);break-inside:avoid}
  .rp-list>li:last-child{border-bottom:0;padding-bottom:0}
  .rp-n{height:28px;background:var(--heavy-text);color:var(--panel);font-size:16px;font-weight:600;line-height:28px;text-align:center;border-radius:2px}
  .rp-t{font-size:20px;font-weight:600;line-height:1.4}
  .rp-pts{font-size:16px;font-weight:600;line-height:28px;white-space:nowrap;font-variant-numeric:tabular-nums}
  .rp-d{grid-column:2/-1;max-width:68ch;font-size:16px;line-height:1.55;color:var(--text-2)}
  .rp-d b{color:var(--text)}
  .rp-names>li{grid-template-columns:minmax(0,1fr)}
  .rp-names .rp-d{grid-column:1}
  .rp-drift{margin-top:16px;padding-left:20px;font-size:16px;line-height:1.6;color:var(--text-2)}
  .rp-drift li+li{margin-top:6px}

  /* how it moved */
  .rp-time{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,340px);gap:32px 52px;align-items:start;margin-top:22px}
  .rp-tb{width:100%;border-collapse:collapse;font-size:16px;font-variant-numeric:tabular-nums}
  .rp-tb th,.rp-tb td{white-space:nowrap}
  .rp-tb th{padding:0 12px 8px 0;border-bottom:1px solid var(--text);font-size:15px;font-weight:600;text-align:left}
  .rp-tb td{padding:9px 12px 9px 0;border-bottom:1px solid var(--border);color:var(--text-2);vertical-align:top}
  .rp-tb th:last-child,.rp-tb td:last-child{padding-right:0;text-align:right}
  .rp-go{display:flex;flex-wrap:wrap;gap:12px;margin-top:24px}
  .rp code{font-family:var(--mono);font-size:0.94em}

  @media screen and (max-width:900px){
    .rp-sum.has-pic,.rp-time{grid-template-columns:minmax(0,1fr)}
  }
  @media screen and (max-width:640px){
    .rp-bar>div{width:100%;justify-content:space-between}
    .rp-tb{font-size:15px}
    .rp-tb th,.rp-tb td{padding-right:8px}
    .rp{padding:32px 20px 32px}
    .rp section{margin-top:40px}
    .tags-l{display:none}
    .tags-s{display:block}
    .rp-list>li{grid-template-columns:28px minmax(0,1fr);gap:6px 12px}
    .rp-pts{grid-column:2;grid-row:2;line-height:1.5;color:var(--text-3)}
    .rp-names>li{grid-template-columns:minmax(0,1fr)}
  }
  ${CHART_CSS}

  /* on paper: the sheet is the page, and the marks keep their colour */
  @page{margin:14mm 13mm}
  @media print{
    body{background:#fff}
    .rp-bar,.rp-who,.rp-go{display:none}
    .rp{width:auto;max-width:none;margin:0;padding:0;border:0;background:#fff}
    .rp section{margin-top:30px;padding-top:18px}
    .rp-h1{font-size:38px}
    .rp-h2{font-size:24px;break-after:avoid}
    .rp-num{font-size:74px}
    .rp-sum.has-pic{grid-template-columns:minmax(0,1fr) 330px;gap:0 32px}
    .rp-p,.rp-d,.rp-tb{font-size:14px}
    .rp-t,.rp-next,.rp-tier{font-size:17px}
    .rp-list>li{padding:14px 0}
    .rp-time{grid-template-columns:minmax(0,1fr) 300px;gap:0 32px;break-inside:avoid}
    .rp a{text-decoration:none;border:0}
    .rp *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  }
`;

const PRINT_SCRIPT = `(function(){var b=document.getElementById('rptPrint');if(b)b.addEventListener('click',function(){window.print();});})();`;

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

// Daily scans mostly repeat the day before, so the table lists the days something changed.
function changes(history: any[]): any[] {
  const out: any[] = [];
  for (const h of history) {
    const was = out[out.length - 1];
    if (!was || was.score !== h.score || was.sys?.tier !== h.sys?.tier) out.push(h);
  }
  return out.slice(-12).reverse();
}

function Summary({ slim, view, watch }: { slim: any; view: any; watch: any }) {
  const findings: Finding[] = view.findings;
  const from = watch?.baseline?.score;
  const by = typeof from === 'number' ? slim.score - from : 0;
  const since = longDate(watch?.baseline?.at, false);
  const next = nextStep(slim, findings.length);
  return (
    <section class={slim.page ? 'rp-sum has-pic' : 'rp-sum'} aria-label="The score">
      <div>
        <p class="rp-num">
          {slim.score}
          <small>/100</small>
        </p>
        <p class="rp-tier">
          {slim.tier}
          {slim.grade ? `, grade ${slim.grade}` : ''}
        </p>
        <Scale score={slim.score} tier={slim.tier} />
        <p class="rp-p">
          The score counts design habits that page builders repeat, so a high number means the page
          looks like many others. Lower is better.
        </p>
        {next ? <p class="rp-next">{next}</p> : null}
        {by && since ? (
          <p class="rp-p">
            That is {many(Math.abs(by), 'point', 'points')} {by > 0 ? 'worse' : 'better'} than on{' '}
            {since}, when we started watching it.
          </p>
        ) : null}
      </div>
      {slim.page ? (
        <div>
          <PageSheet page={slim.page} />
          <Overview slim={slim} findings={findings} caption={false} width={400} />
          <p class="rp-cap">
            {findings.length
              ? 'Part of the page, drawn as an outline, with the findings marked where they are. The numbers match the list below.'
              : 'Part of the page, drawn as an outline. There was nothing to mark.'}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function ToFix({ view }: { view: any }) {
  const findings: Finding[] = view.findings;
  return (
    <section>
      <h2 class="rp-h2">What to fix, heaviest first</h2>
      {!findings.length ? (
        <p class="rp-p">
          The list was not saved with this scan. Scan the page again and it appears here.
        </p>
      ) : (
        <ol class="rp-list">
          {findings.map((f) => (
            <li id={`f-${f.id}`}>
              <span class="rp-n" data-n={f.n} />
              <h3 class="rp-t">{f.name}</h3>
              <span class="rp-pts">{many(f.points, 'point', 'points')}</span>
              <p class="rp-d">
                {f.found ? `${f.found} ` : ''}
                {f.why}
              </p>
              {f.fix ? (
                <p class="rp-d">
                  <b>Fix:</b> {f.fix}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function OwnRules({ sys }: { sys: any }) {
  return (
    <section>
      <h2 class="rp-h2">Does it follow its own design rules?</h2>
      <p class="rp-p">
        {sys.tier}, {sys.score} out of 100. This compares the page with the colors, fonts and sizes
        its owner wrote down in <code>DESIGN.md</code>, and here higher is better.
      </p>
      {sys.drift?.length ? (
        <ul class="rp-drift">
          {sys.drift.map((d: any) => (
            <li>{d.message || d.id}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function OverTime({ history, domain }: { history: any[]; domain: string }) {
  const rows = changes(history);
  const own = rows.some((h) => h.sys);
  return (
    <section>
      <h2 class="rp-h2">How it changed</h2>
      <div class="rp-time">
        {history.length > 1 ? (
          <ScoreOverTime points={history.slice(-60)} />
        ) : (
          <p class="rp-p" style="margin-top:0">
            One scan so far. A line appears here once there are two.
          </p>
        )}
        <table class="rp-tb">
          <caption class="sr-only">History of the scores of {domain}, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Since</th>
              <th scope="col">Score</th>
              {own ? <th scope="col">Own rules</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((h) => (
              <tr>
                <td>{longDate(h.createdAt || h.at, false)}</td>
                <td>
                  {h.score}, {h.tier}
                </td>
                {own ? <td>{h.sys?.tier || 'Not checked'}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// Someone else's site whose owner has not made the score public.
function Withheld({ slim, view, origin }: { slim: any; view: any; origin: string }) {
  const findings: Finding[] = view?.findings || [];
  return (
    <>
      <section>
        <h2 class="rp-h2">The score is not public</h2>
        <p class="rp-p">
          Public grade withheld (opt-in required): we publish a score only once the owner of the
          site asks us to.
          {slim.patternsTotal
            ? ` The last scan flagged ${slim.patternsFlagged} of ${slim.patternsTotal} patterns.`
            : ''}
        </p>
        <p class="rp-p">
          Is it yours? Sign in and the full report opens here, or confirm the site by email to make
          it public.
        </p>
        <p class="rp-go">
          <Button variant="primary" href={`${origin}/dashboard`} label="Sign in" />
          <Button
            variant="outline"
            href={`${origin}/score/${encodeURIComponent(slim.domain)}#claim`}
            label="Confirm the site"
          />
        </p>
      </section>
      {findings.length ? (
        <section>
          <h2 class="rp-h2">What was found</h2>
          {findings.length < (slim.patternsFlagged || 0) ? (
            <p class="rp-p">These are the ones that count towards the score.</p>
          ) : null}
          <ul class="rp-list rp-names">
            {findings.map((f) => (
              <li>
                <h3 class="rp-t">{f.name}</h3>
                <p class="rp-d">{f.why}</p>
                {f.fix ? (
                  <p class="rp-d">
                    <b>Fix:</b> {f.fix}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export async function onRequestGet({ params, request, env }) {
  const origin = new URL(request.url).origin;
  const domain = normalizeDomain(String(params.domain || ''));
  if (!domain) {
    const node = <NotADomain typed={String(params.domain || '')} origin={origin} />;
    return new Response('<!doctype html>' + node.toString(), {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  let latest: any = null,
    watch: any = null,
    history: any[] = [];
  if (env.RESULTS) {
    [latest, watch, history] = await Promise.all([
      getLatestForDomain(env.RESULTS, domain).catch(() => null),
      getWatch(env.RESULTS, domain).catch(() => null),
      getHistory(env.RESULTS, domain).catch(() => []),
    ]);
  }

  const isPublic = isEmailVerifiedListing(watch);
  const signedIn =
    watch && !isPublic && env.SESSION_SECRET && request.headers
      ? await sessionEmail(request, env.SESSION_SECRET, env.RESULTS)
      : null;
  const isOwner = Boolean(
    signedIn && signedIn.toLowerCase() === String(watch.email || '').toLowerCase()
  );
  const open = isPublic || isOwner;
  // The daily checks start with the emails: the same condition as `alertsActive` in the API.
  const watched = open && Boolean(watch?.verified) && emailConfigured(env);

  const pub = watch ? publicWatch(watch, history, { includeScores: isOwner }) : null;
  const points = (history || []).filter((h) => typeof h.score === 'number');
  const hasData = Boolean(latest || points.length);
  const view = latest ? buildResultView(open ? latest : { ...latest, withheld: true }) : null;
  const address = latest?.finalUrl || latest?.url || `https://${domain}`;
  const checked = longDate(latest?.createdAt, false);

  const doc = (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`Design report: ${domain} · slop-detect`}</title>
        <meta name="robots" content="noindex" />
        <link rel="canonical" href={`${ORIGIN}/report/${domain}`} />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        {raw(BRAND_FONTS_HEAD)}
        <style>{raw(BRAND_CSS + UI_CSS + REPORT_CSS)}</style>
      </head>
      <body>
        <header class="rp-bar">
          <LogoLockup href={`${origin}/`} />
          <div>
            {hasData ? (
              <a
                class="link"
                href={
                  isOwner && latest?.id
                    ? `${origin}/r/${latest.id}`
                    : `${origin}/score/${encodeURIComponent(domain)}`
                }
              >
                Open the full result
              </a>
            ) : null}
            {open && latest ? (
              <button id="rptPrint" class="btn btn-primary" type="button">
                Save as PDF
              </button>
            ) : null}
          </div>
        </header>
        {isOwner ? (
          <p class="rp-who">
            Only you see this report, because {domain} is not in the public directory. Print it or
            save it as a PDF to share it.
          </p>
        ) : null}
        <main class="rp">
          <p class="rp-kind">Design report, {longDate(new Date().toISOString(), false)}</p>
          <h1 class="rp-h1">{domain}</h1>
          {hasData ? (
            <>
              {checked ? (
                <p class="rp-p">
                  We checked <span style="overflow-wrap:anywhere">{address}</span> on {checked}
                  {watched ? ' and check it again every day' : ''}.
                </p>
              ) : null}
              {open ? (
                <>
                  {latest ? <Summary slim={latest} view={view} watch={pub} /> : null}
                  {view && (view.findings.length || !view.breakdownAvailable) ? (
                    <ToFix view={view} />
                  ) : null}
                  {pub?.system ? <OwnRules sys={pub.system} /> : null}
                  {points.length ? <OverTime history={points} domain={domain} /> : null}
                </>
              ) : (
                <Withheld slim={latest || { domain }} view={view} origin={origin} />
              )}
              <section>
                <h2 class="rp-h2">How to read this</h2>
                <p class="rp-p">
                  {open ? 'Clean is 0 to 9, Mild is 10 to 27 and Heavy is 28 and up. ' : ''}A score
                  is a fingerprint, not a verdict: it says how much a page looks like a template and
                  nothing about the people who made it. The points are our own judgment and still an{' '}
                  <Beta />.
                </p>
                <p class="rp-p">
                  The same page always gets the same score. To check it yourself, run{' '}
                  <code>npx slop-detect {domain}</code>. Every rule is explained at{' '}
                  <a class="link" href={`${origin}/docs`}>
                    slop-detect.com/docs
                  </a>
                  {latest?.definitionsVersion
                    ? ` (this report uses rules ${latest.definitionsVersion})`
                    : ''}
                  .
                </p>
              </section>
            </>
          ) : (
            <section>
              <h2 class="rp-h2">No scan data yet</h2>
              <p class="rp-p">
                Nobody has scanned {domain}, so there is nothing to report. Scan it first, then come
                back to this page.
              </p>
              <p class="rp-go">
                <Button
                  variant="primary"
                  href={`${origin}/?url=${encodeURIComponent(domain)}`}
                  label={`Scan ${domain}`}
                />
              </p>
            </section>
          )}
        </main>
        <script>{raw(PRINT_SCRIPT)}</script>
      </body>
    </html>
  );

  return new Response('<!doctype html>' + doc.toString(), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': isOwner ? 'private, no-store' : 'public, max-age=120',
      // Signing in changes what an unlisted site's owner sees here.
      ...(env.SESSION_SECRET ? { Vary: 'Cookie' } : {}),
    },
  });
}
