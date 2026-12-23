/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /leaderboard: how well-known sites score, as a group.
//
// Reads the generated dataset (public/leaderboard.json, produced by
// leaderboard/build.mjs) at request time so regenerating the data needs no
// function redeploy (MNR-20). When the file is absent or unscored the page shows
// a "being generated" state. The live all-time counter comes from getStats(RESULTS)
// (MNR-21) and only appears once it reads as momentum (>= 50 scans).
//
// Editorial framing on purpose (MNR-27): the group first (spread, shared habits,
// averages), never a named hall of shame. A site's own grade shows only when its owner
// opted in (FIX-04), and a group smaller than MIN_GROUP gets no average, because the
// average of one site is that site's score. Every name links to its /score hub.
//
// This page must itself score Clean on the detector it reports.

import { DEFINITIONS_VERSION, PATTERNS, plainName } from '@slop-detect/core';
import { getListing, getStats, getWatch, isEmailVerifiedListing } from './_data.js';
import { longDate } from './_result.js';
import { tierFor } from './_theme.js';
import { LeaderboardRow, Page, Scale, ScanInput, ScoreHistogram } from './_ui.js';

const ORIGIN = 'https://slop-detect.com';
const CALIBRATION_URL = 'https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md';

// Display names for the corpus categories (see leaderboard/corpus.json).
const CATEGORY_NAMES: Record<string, string> = {
  'ai-builder': 'AI builders',
  saas: 'SaaS & dev tools',
  bigtech: 'Big tech',
  classic: 'Classic, deliberately plain',
};
const CATEGORY_ORDER = ['classic', 'ai-builder', 'saas', 'bigtech'];

const BUILDER_NAMES: Record<string, string> = {
  custom: 'Custom code',
  static: 'Plain HTML files',
  next: 'Next.js template',
  bolt: 'Bolt',
  framer: 'Framer',
  replit: 'Replit',
  aura: 'Aura',
  lovable: 'Lovable',
  webflow: 'Webflow',
};

const BUCKETS = 10;
const MIN_GROUP = 3;

const PAGE_CSS = `
  .lb-hero .split-text{padding-top:64px;padding-bottom:64px}
  .lb-hero .scan{margin-top:28px}
  .lb-note{margin-top:16px;font-size:16px;line-height:1.55;color:var(--text-3)}
  .lb-spread .hist-bars{height:220px}
  .lb-spread .pic-cap{margin-top:18px}
  .lb-hero code,.lb-method code{white-space:nowrap}

  /* one bar per habit */
  .prev{columns:2;column-gap:64px;margin-top:32px;list-style:none;font-size:16px;line-height:1.35;font-variant-numeric:tabular-nums}
  .prev li{break-inside:avoid;display:grid;grid-template-columns:minmax(0,270px) minmax(0,1fr) 72px;gap:0 16px;align-items:center;padding:10px 0;border-top:1px solid var(--border)}
  .prev a,.prev-end a,.kinds li>.lr-dom{text-decoration:underline;text-decoration-color:var(--border-btn);text-decoration-thickness:1px;text-underline-offset:4px}
  .prev a:hover,.prev-end a:hover,.kinds li>.lr-dom:hover{text-decoration-color:var(--text)}
  .prev code{display:block;font-family:var(--mono);font-size:14px;color:var(--text-4)}
  .prev b{text-align:right;font-weight:400;white-space:nowrap}
  .prev i{display:block;height:12px;background:var(--off);border-radius:0 3px 3px 0}
  .prev i::before{content:'';display:block;height:100%;width:var(--of);min-width:3px;background:var(--text-4);border-radius:0 3px 3px 0}
  .prev li:hover i::before{background:var(--text)}
  .prev-end a{white-space:nowrap}
  .prev-end{margin-top:22px;max-width:72ch;font-size:16px;line-height:1.55;color:var(--text-3)}

  /* averages on the scale */
  .avgs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:48px 64px;margin-top:36px;align-items:start}
  .avg{width:100%;border-collapse:collapse;font-size:16px;line-height:1.35;font-variant-numeric:tabular-nums}
  .avg caption{text-align:left;font-size:18px;font-weight:600;padding-bottom:12px}
  .avg th,.avg td{padding:12px 0;border-top:1px solid var(--border);text-align:left;font-weight:400;vertical-align:middle}
  .avg thead th,.avg thead td{padding:0 0 8px;border:0;font-size:15px;color:var(--text-4)}
  .avg tbody th{width:43%;padding-right:20px}
  .avg small{display:block;font-size:15px;color:var(--text-4)}
  .avg td:last-child,.avg thead th:last-child{width:84px;text-align:right;font-weight:600}
  .avg thead th:last-child{font-weight:400}
  .avg .scale{margin-top:-7px}

  /* the sites themselves */
  .kinds{columns:3;column-gap:48px;margin-top:32px}
  .kinds section{break-inside:avoid;padding-bottom:36px}
  .kinds h3{font-size:18px;font-weight:600;line-height:1.35;padding-bottom:10px;border-bottom:1.5px solid var(--text)}
  .kinds .lr{align-items:baseline;grid-template-columns:minmax(0,1fr) auto;padding:9px 0;font-size:16px}
  .kinds ol{list-style:none}
  .kinds .lr-rank{display:none}
  .kinds .lr-dom{overflow-wrap:normal}
  .kinds li>.lr-score{color:var(--text-4)}

  @media(max-width:1000px){
    .avgs{grid-template-columns:minmax(0,1fr)}
    .prev{columns:1}
    .kinds{columns:2}
  }
  @media(max-width:900px){
    .lb-hero .split-text{padding-top:40px;padding-bottom:40px}
  }
  @media(max-width:640px){
    .lb-spread .hist-bars{height:160px}
    .kinds{columns:1}
    .prev li{grid-template-columns:minmax(0,1fr) auto;gap:7px 16px;padding:11px 0}
    .prev i{grid-column:1/-1;grid-row:2}
    .prev code{display:none}
    .avg tbody th{width:46%}
    .avg td:last-child,.avg thead th:last-child{width:62px}
  }
`;

// Fetch the generated dataset as a static asset at request time. Returns null on
// any failure so the page can fall back to the "being generated" state.
async function loadData(request: { url: string }) {
  try {
    const res = await fetch(new URL('/leaderboard.json', request.url), {
      cf: { cacheTtl: 300 },
    } as any);
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

// Ten-bucket distribution over the scored sites' scores. Prefer the precomputed
// aggregate scoreDistribution (when per-site scores are stripped from public
// leaderboard.json) and fall back to bucketing site.score for legacy fixtures.
function distribution(sites: any[], precomputed?: number[]) {
  if (Array.isArray(precomputed) && precomputed.length === BUCKETS) {
    return precomputed.map((n) => Math.max(0, Number(n) || 0));
  }
  const counts = new Array(BUCKETS).fill(0);
  for (const s of sites) {
    if (typeof s.score !== 'number') continue;
    const i = Math.min(BUCKETS - 1, Math.floor(Math.max(0, Math.min(100, s.score)) / 10));
    counts[i] += 1;
  }
  return counts;
}

const list = (words: string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
const sitesWord = (n: number) => `${n} ${n === 1 ? 'site' : 'sites'}`;

// How many pages each rule fired on: the dataset's own totals, or a count over the rows.
function prevalence(sites: any[], data: any): { id: string; name: string; pages: number }[] {
  const byId: Record<string, number> = {};
  for (const s of sites) {
    const ids = Array.isArray(s.patterns)
      ? s.patterns.filter((p: any) => p?.id && p.triggered).map((p: any) => p.id)
      : (s.flaggedPatterns || []).filter(Boolean);
    for (const id of ids) byId[id] = (byId[id] || 0) + 1;
  }
  const totals = Object.keys(byId).length ? byId : data?.patternPrevalence || {};
  return Object.entries<any>(totals)
    .map(([id, n]) => {
      const rule = (PATTERNS as any[]).find((p) => p.id === id);
      return { id, name: rule ? plainName(rule) : id, pages: Number(n) || 0 };
    })
    .filter((r) => r.pages > 0)
    .sort((a, b) => b.pages - a.pages || a.name.localeCompare(b.name));
}

// The habits these pages share (FIX-04: patterns, never names).
function Habits({ sites, scored, data }: { sites: any[]; scored: number; data: any }) {
  const rows = prevalence(sites, data);
  if (!rows.length) return null;
  const flagged = sites.map((s) => s.patternsFlagged).filter((n) => typeof n === 'number');
  const mean = flagged.reduce((a, n) => a + n, 0) / Math.max(1, flagged.length);
  const none = flagged.filter((n) => n === 0).length;
  // Rules that fired once make a long tail of equal bars, so three or more of them
  // share a sentence instead.
  const single = rows.filter((r) => r.pages === 1);
  const once = single.length >= 3 && single.length < rows.length ? single : [];
  const shown = rows.filter((r) => !once.includes(r));
  return (
    <section class="wrap sec" aria-labelledby="lb-prev">
      <h2 class="h2" id="lb-prev">
        The habits they share
      </h2>
      <p class="sec-p">
        {flagged.length
          ? `On average, ${Number(mean.toFixed(1))} of our ${PATTERNS.length} patterns triggered per page. ${none || 'None'} of the ${scored} pages had none. `
          : ''}
        A full bar would mean that every page has the habit.
      </p>
      <ol class="prev">
        {shown.map((r) => (
          <li>
            <span>
              <a href={`/docs#rule-${r.id}`}>{r.name}</a>
              <code>{r.id}</code>
            </span>
            <i style={`--of:${((r.pages / Math.max(1, scored)) * 100).toFixed(1)}%`} />
            <b>
              {r.pages} {r.pages === 1 ? 'page' : 'pages'}
            </b>
          </li>
        ))}
      </ol>
      {once.length ? (
        <p class="prev-end">
          On one page each:{' '}
          {once.map((r, i) => (
            <>
              {i === 0 ? '' : i === once.length - 1 ? ' and ' : ', '}
              <a href={`/docs#rule-${r.id}`}>{r.name.toLowerCase()}</a>
            </>
          ))}
          .
        </p>
      ) : null}
    </section>
  );
}

type Group = { name: string; count: number; avg: number | null };

function Averages({ title, groups }: { title: string; groups: Group[] }) {
  const big = groups
    .filter((g) => g.count >= MIN_GROUP && g.avg != null)
    .sort((a, b) => (a.avg as number) - (b.avg as number));
  const small = groups.filter((g) => g.count < MIN_GROUP);
  return (
    <div>
      <table class="avg">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Group</th>
            <td />
            <th scope="col">Average</th>
          </tr>
        </thead>
        <tbody>
          {big.map((g) => (
            <tr>
              <th scope="row">
                {g.name}
                <small>{sitesWord(g.count)}</small>
              </th>
              <td>
                <Scale score={g.avg as number} tier={tierFor(g.avg as number)} bare />
              </td>
              <td>{g.avg}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {small.length ? (
        <p class="prev-end">
          Fewer than {MIN_GROUP} sites, so no average: {list(small.map((g) => g.name))}.
        </p>
      ) : null}
    </div>
  );
}

function groupBy(sites: any[], field: string, totals: Record<string, any> = {}): Group[] {
  const names = field === 'category' ? CATEGORY_NAMES : BUILDER_NAMES;
  const keys = [...new Set([...Object.keys(totals), ...sites.map((s) => s[field] || 'other')])];
  return keys.map((k) => {
    const rows = sites.filter((s) => (s[field] || 'other') === k);
    const scores = rows.map((s) => s.score).filter((n) => typeof n === 'number');
    const mean = scores.reduce((a, n) => a + n, 0) / Math.max(1, scores.length);
    const avg = totals[k]?.avgScore ?? (scores.length ? Math.round(mean * 10) / 10 : null);
    return { name: names[k] || k, count: totals[k]?.count ?? rows.length, avg };
  });
}

// One corpus row. Third-party grades and tiers are withheld unless the domain is an
// email-verified directory listing (FIX-04).
function Row({ s, origin, verified }: { s: any; origin: string; verified?: any }) {
  const href = `${origin}/score/${s.domain}`;
  if (verified) {
    return (
      <li>
        <LeaderboardRow
          rank={null}
          domain={s.domain}
          score={verified.score ?? s.score}
          grade={verified.grade ?? s.grade}
          tier={verified.tier ?? s.tier}
          href={href}
        />
      </li>
    );
  }
  return (
    <li class="lr">
      <a class="lr-dom" href={href}>
        {s.domain}
      </a>
      <span class="lr-score">opt-in required</span>
    </li>
  );
}

function Sites({
  sites,
  missing,
  origin,
  verifiedMap,
}: {
  sites: any[];
  missing: string[];
  origin: string;
  verifiedMap: Map<string, any>;
}) {
  const kinds = [...new Set(sites.map((s) => s.category || 'other'))].sort(
    (a, b) => CATEGORY_ORDER.indexOf(a) - CATEGORY_ORDER.indexOf(b)
  );
  return (
    <section class="wrap sec" aria-labelledby="lb-sites">
      <h2 class="h2" id="lb-sites">
        The {sites.length} sites
      </h2>
      <p class="sec-p">
        We don't publish the score of a site unless its owner asks us to. Is one of these yours?{' '}
        <a class="link" href={`${origin}/directory`}>
          List it in the directory
        </a>
        . To see how any of them does, open it here and scan it yourself.
      </p>
      <div class="kinds">
        {kinds.map((k) => (
          <section>
            <h3>{CATEGORY_NAMES[k] || k}</h3>
            <ol>
              {sites
                .filter((s) => (s.category || 'other') === k)
                .sort((a, b) => String(a.domain).localeCompare(String(b.domain)))
                .map((s) => (
                  <Row
                    s={s}
                    origin={origin}
                    verified={verifiedMap.get(String(s.domain || '').toLowerCase())}
                  />
                ))}
            </ol>
          </section>
        ))}
      </div>
      {missing.length ? (
        <p class="prev-end">
          {list(missing)} turned our browser away, so {missing.length === 1 ? 'it is' : 'they are'}{' '}
          not counted.
        </p>
      ) : null}
    </section>
  );
}

export async function onRequestGet({ request, env }: { request: { url: string }; env?: any }) {
  const origin = new URL(request.url).origin;
  const data = await loadData(request);
  const live = env?.RESULTS ? await getStats(env.RESULTS).catch(() => null) : null;
  // Only the corpus domains on this page can show a grade. Checking the whole
  // directory would read a watch for every listing (listAllSites walks up to
  // 5,000 rows) on a public request.
  const corpusDomains = [
    ...new Set(
      ((data?.sites || []) as any[])
        .map((s) => String(s?.domain || '').toLowerCase())
        .filter(Boolean)
    ),
  ];
  const verifiedMap = new Map<string, any>();
  if (env?.RESULTS) {
    await Promise.all(
      corpusDomains.map(async (dom) => {
        const w = await getWatch(env.RESULTS, dom).catch(() => null);
        if (!isEmailVerifiedListing(w)) return;
        const listing = await getListing(env.RESULTS, dom).catch(() => null);
        verifiedMap.set(dom, listing || w);
      })
    );
  }

  const all: any[] = data?.sites || [];
  const sites = all.filter((s) => s.scored);
  const hasData = !!data?.scored && sites.length > 0;
  const stats = data?.stats || {};
  const scored = data?.scored || sites.length;
  const def = data?.definitionsVersion || DEFINITIONS_VERSION;
  // The all-time live counter (every scan slop-detect has ever run, not just the
  // corpus) shows only once it reads as momentum rather than "0".
  const showLive = !!(live && live.count >= 50);
  const builders = hasData ? groupBy(sites, 'builtWith', data.byBuilder) : [];

  const doc = (
    <Page
      origin={origin}
      current="/leaderboard"
      css={PAGE_CSS}
      head={
        <>
          <title>The state of design slop: how well-known sites score</title>
          <meta
            name="description"
            content="How well-known landing pages score for design slop, as a group: the spread of scores, the template habits they share and the averages by kind of site."
          />
          <link rel="canonical" href={`${ORIGIN}/leaderboard`} />
          <meta
            property="og:title"
            content="The state of design slop: how well-known sites score"
          />
          <meta
            property="og:description"
            content="The spread of scores, the template habits they share and the averages by kind of site."
          />
          <meta property="og:url" content={`${ORIGIN}/leaderboard`} />
          <meta property="og:image" content={`${ORIGIN}/og.png`} />
          <meta name="twitter:card" content="summary_large_image" />
        </>
      }
    >
      <header class="split lb-hero">
        <div class="split-text">
          <h1 class="display-page">
            How <span class="nowrap">well-known</span> sites score
          </h1>
          {hasData ? (
            <p class="lead">
              We scanned {scored} landing pages with the rules your own scan uses. {stats.slopShare}
              % of them score 10 or higher, which makes them Mild or Heavy.
            </p>
          ) : (
            <p class="lead">
              The latest scan is being generated, so there is nothing to compare with right now.
              Check back shortly.
            </p>
          )}
          <ScanInput
            variant="leaderboard"
            action={`${origin}/score`}
            id="scan-leaderboard"
            label="Scan"
          />
          <p class="lb-note">
            {hasData
              ? 'Scan yours to see where it lands among them.'
              : 'You can scan your own page.'}
          </p>
        </div>
        <div class="split-field">
          {hasData ? (
            <figure class="lb-spread">
              <ScoreHistogram
                bins={distribution(sites, data.scoreDistribution)}
                binSize={10}
                noun="pages"
                counts
                dark
              />
              <figcaption class="pic-cap">
                Slop distribution: how many of the {scored} pages fall in each step of 10 points.
                The average is {stats.avgScore}. Lower is better: Clean is 0 to 9, Mild is 10 to 27
                and Heavy is 28 or more.
              </figcaption>
            </figure>
          ) : null}
        </div>
      </header>

      {hasData ? (
        <>
          <Habits sites={sites} scored={scored} data={data} />

          <section class="wrap sec" aria-labelledby="lb-avg">
            <h2 class="h2" id="lb-avg">
              How the groups compare
            </h2>
            <p class="sec-p">
              Average scores, on the same scale. The points are our own judgment and still an{' '}
              <a class="link" href={CALIBRATION_URL}>
                uncalibrated beta
              </a>
              .
            </p>
            <div class="avgs">
              <Averages
                title="By kind of site"
                groups={groupBy(sites, 'category', data.byCategory)}
              />
              {builders.length ? <Averages title="By builder" groups={builders} /> : null}
            </div>
          </section>

          <Sites
            sites={sites}
            missing={all.filter((s) => !s.scored).map((s) => s.domain)}
            origin={origin}
            verifiedMap={verifiedMap}
          />
        </>
      ) : null}

      <section class="wrap sec" aria-labelledby="lb-how">
        <h2 class="h2" id="lb-how">
          Check it yourself
        </h2>
        <div class="lb-method">
          <p class="sec-p">
            {data?.generatedAt
              ? `We opened each page once in a headless browser on ${longDate(data.generatedAt, false)} and scored it with rules ${def}. `
              : ''}
            The same page always gets the same number, so <code>npx slop-detect</code> with any of
            these addresses should agree unless the site has changed since.
          </p>
          <p class="sec-p">
            The data behind this page is in{' '}
            <a class="link" href="/leaderboard.json">
              leaderboard.json
            </a>
            . Per-pattern prevalence by rule ID is under <code>patternPrevalence</code>.
          </p>
          <p class="sec-p">
            A score says how much a page looks like a template. It says nothing about the people who
            made it.
          </p>
          {showLive ? (
            <p class="sec-p">
              Beyond this group, people have run{' '}
              <strong>{live!.count.toLocaleString('en-US')}</strong> scans, average {live!.avgScore}{' '}
              out of 100.
            </p>
          ) : null}
          <p class="sec-p">
            Is your page already clean?{' '}
            <a class="link" href={`${origin}/#monitor`}>
              Get an email if that changes
            </a>
            .
          </p>
        </div>
      </section>
    </Page>
  );

  return new Response('<!doctype html>' + doc.toString(), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=600',
    },
  });
}
