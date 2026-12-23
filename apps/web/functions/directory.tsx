/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /directory: the sites whose owners made their score public.
//
// A site is here because its owner asked for it (POST /api/watch { list: true }) and
// confirmed it by email. We never list a site because somebody scanned it (MNR-27). The
// links out are submitted by users, so they carry rel="ugc nofollow": passing ranking
// credit for them would turn this page into a link farm.

import { raw } from 'hono/html';
import { jsonForScript, listAllSites } from './_shared.js';
import { longDate } from './_result.js';
import { Frame, Page, Scale, ScanInput } from './_ui.js';

const ORIGIN = 'https://slop-detect.com';
const DESCRIPTION =
  'Sites whose owners made their slop-detect score public. Every listing was asked for and confirmed by email.';

const PAGE_CSS = `
  .dir-hero .split-text{padding-top:72px;padding-bottom:72px}
  .dir-hero .scan{margin-top:28px}
  .dir-note{margin-top:16px;font-size:16px;line-height:1.55;color:var(--text-3)}
  /* the address in one line where that leaves it readable; --n is how many letters it has */
  .dir-name{font-size:clamp(21px,calc((min(100vw,650px) - 140px)/(var(--n)*0.5)),46px)}
  .dir-first{font-size:17px;line-height:1.4;color:var(--d-text-2);margin-bottom:8px}
  .frame .scale{margin-top:26px}
  .dir-go{display:flex;flex-wrap:wrap;gap:10px 28px;margin-top:20px;font-size:17px}
  .dir-go a{color:var(--d-text);text-decoration:underline;text-underline-offset:4px}

  .dir-top{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:12px 32px}
  .dir-sort{display:flex;gap:22px;font-size:16px;color:var(--text-3)}
  .dir-sort a{text-decoration:underline;text-decoration-color:var(--border-btn);text-underline-offset:4px}
  .dir-sort a:hover{color:var(--text)}
  .dir-sort b{color:var(--text);font-weight:600}

  .dir{width:100%;margin-top:24px;border-collapse:collapse;font-size:17px;line-height:1.4;font-variant-numeric:tabular-nums}
  .dir th,.dir td{padding:15px 28px 15px 0;border-bottom:1px solid var(--border);text-align:left;font-weight:400;vertical-align:middle}
  .dir thead th,.dir thead td{padding-top:0;padding-bottom:10px;border-bottom:1.5px solid var(--text);font-size:15px;color:var(--text-3)}
  .dir tbody th{width:38%}
  .dir tbody th a{font-weight:600;overflow-wrap:anywhere}
  .dir tbody th a:hover{text-decoration:underline;text-underline-offset:3px}
  .dir small{display:block;margin-top:2px;font-size:15px;color:var(--text-3);overflow-wrap:anywhere}
  .dir-date{width:20%;color:var(--text-3);white-space:nowrap}
  .dir .dir-score{width:120px;padding-right:0;text-align:right;white-space:nowrap}
  .dir-score a{text-decoration:underline;text-decoration-color:var(--border-btn);text-underline-offset:4px}
  .dir-score a:hover{text-decoration-color:var(--text)}
  .dir-score b{font-weight:600}
  .dir .scale{margin-top:-7px}

  @media(max-width:900px){
    .dir-hero .split-text{padding-top:44px;padding-bottom:40px}
    .dir-date{display:none}
    .dir tbody th{width:46%}
  }
  @media(max-width:640px){
    .dir thead{display:none}
    .dir,.dir tbody{display:block}
    .dir{border-top:1.5px solid var(--text)}
    .dir tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 20px;padding:16px 0;border-bottom:1px solid var(--border)}
    .dir tbody th,.dir td,.dir .dir-score{width:auto;padding:0;border:0}
    .dir-bar{grid-column:1/-1;grid-row:2}
  }
`;

type Site = {
  domain: string;
  title?: string | null;
  score?: number | null;
  grade?: string | null;
  tier?: string | null;
  listedAt?: string | null;
};

const Out = ({ site, children }: { site: Site; children: any }) => (
  <a href={`https://${site.domain}`} rel="ugc nofollow noopener">
    {children}
  </a>
);

// Listings keep the first 60 letters of a title (listingMeta in _data.ts).
const nameOf = (s: Site) =>
  s.title && s.title.length >= 60 ? `${s.title.slice(0, 59).trimEnd()}…` : s.title || s.domain;

// A listed site that was never scanned shows "Pending": it is on the list all the same.
function Row({ site, origin }: { site: Site; origin: string }) {
  const scored = site.score != null;
  return (
    <tr>
      <th scope="row">
        <Out site={site}>{nameOf(site)}</Out>
        {site.title ? <small>{site.domain}</small> : null}
      </th>
      <td class="dir-date">{longDate(site.listedAt, false)}</td>
      {scored ? (
        <td class="dir-bar">
          <Scale score={site.score as number} tier={site.tier || ''} bare />
        </td>
      ) : (
        <td class="dir-bar" />
      )}
      <td class="dir-score">
        {scored ? (
          <a
            href={`${origin}/score/${site.domain}`}
            aria-label={`${site.domain}: ${site.score} out of 100, ${site.tier}, grade ${site.grade || 'unknown'}`}
          >
            <b>{site.score}</b>
            {site.grade ? `, ${site.grade}` : ''}
          </a>
        ) : (
          'Pending'
        )}
      </td>
    </tr>
  );
}

// The green table: the cleanest site on the list, or the place that is waiting for one.
function First({ site, origin }: { site?: Site; origin: string }) {
  if (!site) {
    return (
      <Frame>
        <p class="frame-h">This spot is for the cleanest site on the list.</p>
        <p class="frame-p">Nobody has taken it yet.</p>
      </Frame>
    );
  }
  return (
    <Frame clean={site.tier === 'Clean'}>
      <p class="dir-first">The cleanest one so far</p>
      <p class="frame-h dir-name" style={`--n:${site.domain.length}`}>
        {site.domain}
      </p>
      <Scale score={site.score as number} tier={site.tier || ''} dark bare />
      <p class="frame-p">
        {site.score} out of 100, {site.tier}
        {site.grade ? `, grade ${site.grade}` : ''}
      </p>
      <p class="dir-go">
        <a href={`${origin}/score/${site.domain}`}>See its result</a>
        <Out site={site}>Visit the site</Out>
      </p>
    </Frame>
  );
}

// ItemList JSON-LD, so crawlers can read the list without the markup.
function jsonLd(sites: Site[]) {
  return jsonForScript({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'slop-detect directory',
    description: DESCRIPTION,
    numberOfItems: sites.length,
    itemListElement: sites.slice(0, 200).map((s, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: `https://${s.domain}`,
      name: s.domain,
    })),
  });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const origin = url.origin;
  const most = url.searchParams.get('sort') === 'slop';

  // An environment without storage shows the empty list rather than an error.
  const sites: Site[] = env?.RESULTS ? await listAllSites(env.RESULTS).catch(() => []) : [];
  // Scored sites first, whichever way round; of two equal ones, the newer listing.
  const newest = (a: Site, b: Site) =>
    String(b.listedAt || '').localeCompare(String(a.listedAt || ''));
  const cleanest = [...sites].sort((a, b) => {
    if (a.score == null || b.score == null) {
      return Number(a.score == null) - Number(b.score == null) || newest(a, b);
    }
    return a.score - b.score || newest(a, b);
  });
  const scored = cleanest.filter((s) => s.score != null);
  const list = most
    ? [...scored].reverse().concat(cleanest.filter((s) => s.score == null))
    : cleanest;
  const n = sites.length;

  const doc = (
    <Page
      origin={origin}
      css={PAGE_CSS}
      head={
        <>
          <title>Directory of sites with a public score · slop-detect</title>
          <meta name="description" content={DESCRIPTION} />
          <link rel="canonical" href={`${ORIGIN}/directory`} />
          <meta property="og:title" content="Sites that put their score in public" />
          <meta property="og:description" content={DESCRIPTION} />
          <meta property="og:url" content={`${ORIGIN}/directory`} />
          <meta property="og:image" content={`${ORIGIN}/og.png`} />
          <script type="application/ld+json">{raw(jsonLd(cleanest))}</script>
        </>
      }
    >
      <header class="split dir-hero">
        <div class="split-text">
          <h1 class="display-page">Sites that put their score in public</h1>
          <p class="lead">
            Every owner here asked to be listed and confirmed it by email. We never list a site
            because somebody scanned it.
          </p>
          <ScanInput
            variant="hero"
            action={`${origin}/score`}
            id="dir-scan"
            label="Scan"
            describedBy="dirHow"
          />
          <p class="dir-note" id="dirHow">
            To add your site, scan it and claim it on the result page. Listing is free.
          </p>
        </div>
        <div class="split-field">
          <First site={scored[0]} origin={origin} />
        </div>
      </header>

      <section class="wrap sec" aria-labelledby="dir-h">
        <div class="dir-top">
          <h2 class="h2" id="dir-h">
            {n ? `${n} ${n === 1 ? 'site' : 'sites'} on the list` : 'No sites listed yet'}
          </h2>
          {scored.length > 1 ? (
            <p class="dir-sort">
              {most ? (
                <a href={`${origin}/directory`}>Cleanest first</a>
              ) : (
                <b aria-current="true">Cleanest first</b>
              )}
              {most ? (
                <b aria-current="true">Most points first</b>
              ) : (
                <a href={`${origin}/directory?sort=slop`}>Most points first</a>
              )}
            </p>
          ) : null}
        </div>
        {n ? (
          <table class="dir" id="dirList">
            <thead>
              <tr>
                <th scope="col">Site</th>
                <th scope="col" class="dir-date">
                  Listed
                </th>
                <td />
                <th scope="col" class="dir-score">
                  Score
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <Row site={s} origin={origin} />
              ))}
            </tbody>
          </table>
        ) : (
          <p class="sec-p" id="dirList">
            <a class="link" href={`${origin}/`}>
              Scan your site
            </a>
            , then claim it on the result page. The first one gets the place above.
          </p>
        )}
      </section>
    </Page>
  );

  return new Response('<!doctype html>' + doc.toString(), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=120, s-maxage=300',
    },
  });
}
