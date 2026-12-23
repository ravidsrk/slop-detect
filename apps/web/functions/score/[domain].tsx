/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /score/:domain: the public page for a domain.
//
// One crawlable page per scanned domain. Every scan adds a point to its history
// (recordScan in _data.ts), so it works for any scanned domain, watched or not.
//
// We publish a score only when the owner has confirmed the listing by email. Until then
// the page is `withheld`: it names the habits and shows category averages, and leaves out
// the score, grade, tier, points, measurements and picture. It then offers the visitor two
// useful things to do: scan the site themselves, or claim it.
//
// The link back to the site is part of the same deal. It appears once the owner confirms
// (POST /api/watch { list: true }) and is marked rel="ugc nofollow", so an arbitrary scan
// never earns anyone a link.
//
// The body is built from _result.tsx, the same parts /r/:id uses.

import { raw } from 'hono/html';
import { PATTERNS } from '@slop-detect/core';
import {
  normalizeDomain,
  getLatestForDomain,
  getWatch,
  getHistory,
  publicWatch,
  isEmailVerifiedListing,
  getScoreDistribution,
  getCategoryCleanAverages,
  percentileFromDistribution,
  jsonForScript,
} from '../_shared.js';
import { Frame, Message, MonitorCard, NotADomain, Page } from '../_ui.js';
import {
  RESULT_CSS,
  Analytics,
  AxisStrip,
  BigScore,
  BreakdownUnavailable,
  ClaimPanel,
  DomainHeader,
  Findings,
  FixesPanel,
  Overview,
  OverviewNote,
  PageSheet,
  ResultError,
  ResultLoading,
  ShareEmbed,
  assembleFixPrompt,
  buildResultView,
  resultScript,
} from '../_result.js';

const ORIGIN = 'https://slop-detect.com';

const CATEGORY_NAMES: Record<string, string> = {
  'ai-builder': 'AI builders',
  saas: 'SaaS & dev tools',
  bigtech: 'Big tech',
  classic: 'Classic, deliberately plain',
};

async function loadLeaderboard(request: { url: string }) {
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

function buildNeighbors(
  lbData: any,
  domain: string,
  verifiedDomains: Set<string> = new Set(),
  includeSelfScore = true
) {
  const sites = lbData?.sites;
  if (!Array.isArray(sites)) return null;
  const me = sites.find((s: any) => s.domain === domain && s.scored);
  if (!me) return null;
  const siblings = sites.filter((s: any) => s.category === me.category && s.scored);
  if (siblings.length < 2) return null;
  const hasPerSiteScores = siblings.every((s: any) => typeof s.score === 'number');
  const sorted = hasPerSiteScores
    ? siblings.slice().sort((a: any, b: any) => a.score - b.score)
    : siblings.slice().sort((a: any, b: any) => String(a.domain).localeCompare(String(b.domain)));
  const myIdx = sorted.findIndex((s: any) => s.domain === domain);
  const myRank = myIdx + 1;
  const WINDOW = 6;
  // Always include the current domain. Top 6 when it ranks there; otherwise the
  // five peers plus you.
  const window =
    myRank <= WINDOW ? sorted.slice(0, WINDOW) : [...sorted.slice(0, WINDOW - 1), sorted[myIdx]];
  const categoryLabel = CATEGORY_NAMES[me.category] || me.category;
  const catMeta = lbData?.byCategory?.[me.category];
  const avgScore = hasPerSiteScores
    ? Math.round(
        (siblings.reduce((sum: number, s: any) => sum + (Number(s.score) || 0), 0) /
          siblings.length) *
          10
      ) / 10
    : typeof catMeta?.avgScore === 'number'
      ? catMeta.avgScore
      : null;
  const stats =
    avgScore !== null
      ? {
          count: catMeta?.count ?? siblings.length,
          avgScore,
          cleanCount: hasPerSiteScores
            ? siblings.filter((s: any) => s.tier === 'Clean').length
            : (catMeta?.cleanCount ?? 0),
          mildCount: hasPerSiteScores
            ? siblings.filter((s: any) => s.tier === 'Mild').length
            : (catMeta?.mildCount ?? 0),
          heavyCount: hasPerSiteScores
            ? siblings.filter((s: any) => s.tier === 'Heavy').length
            : (catMeta?.heavyCount ?? 0),
        }
      : null;
  return {
    categoryLabel,
    stats,
    rows: window.map((s: any) => {
      const isYou = includeSelfScore && s.domain === domain;
      const isListed = verifiedDomains.has(s.domain);
      const showGrade = (isYou || isListed) && typeof s.score === 'number' && !!s.grade;
      return {
        rank:
          showGrade && hasPerSiteScores
            ? sorted.findIndex((x: any) => x.domain === s.domain) + 1
            : null,
        name: s.title || s.domain,
        domain: s.domain,
        score: showGrade ? s.score : null,
        grade: showGrade ? s.grade : null,
        tier: showGrade ? s.tier : null,
        you: isYou,
        listed: isListed && showGrade,
      };
    }),
  };
}

function htmlResponse(node: any, { status = 200, cache = 'public, max-age=120' } = {}) {
  return new Response('<!doctype html>' + node.toString(), {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache },
  });
}

export async function onRequestGet({ params, request, env }) {
  const origin = new URL(request.url).origin;
  const preview = new URL(request.url).searchParams.get('preview');
  const domain = normalizeDomain(String(params.domain || ''));

  if (!domain) {
    const node = <NotADomain typed={String(params.domain || '')} origin={origin} />;
    return htmlResponse(node, { status: 400, cache: 'no-store' });
  }

  // The loading and failed states never appear for stored data. ?preview= shows them for
  // checks and screenshots.
  if (preview === 'loading') {
    const node = (
      <Page
        head={
          <>
            <title>{`${domain} · scanning · slop-detect`}</title>
            <meta name="robots" content="noindex" />
          </>
        }
        origin={origin}
        domain={domain}
        mainClass="is-full"
      >
        <ResultLoading domain={domain} />
      </Page>
    );
    return htmlResponse(node, { status: 200, cache: 'no-store' });
  }
  if (preview === 'error') {
    const node = (
      <Page
        head={
          <>
            <title>{`${domain} · score unavailable · slop-detect`}</title>
            <meta name="robots" content="noindex" />
          </>
        }
        origin={origin}
        domain={domain}
        mainClass="is-full"
      >
        <ResultError domain={domain} origin={origin} />
      </Page>
    );
    return htmlResponse(node, { status: 200, cache: 'no-store' });
  }

  // A missing RESULTS binding is a fault on our side, not "never scanned", so say so
  // instead of returning a misleading 404.
  if (!env.RESULTS) {
    const node = (
      <Page
        head={
          <>
            <title>{`${domain} · score unavailable · slop-detect`}</title>
            <meta name="robots" content="noindex" />
          </>
        }
        origin={origin}
        domain={domain}
        mainClass="is-full"
      >
        <ResultError
          domain={domain}
          origin={origin}
          message="Scoring is temporarily unavailable."
        />
      </Page>
    );
    return htmlResponse(node, { status: 503, cache: 'no-store' });
  }

  const [kvLatest, watch, history, dist, catClean, lbData] = await Promise.all([
    getLatestForDomain(env.RESULTS, domain).catch(() => null),
    getWatch(env.RESULTS, domain).catch(() => null),
    getHistory(env.RESULTS, domain).catch(() => []),
    getScoreDistribution(env.RESULTS).catch(() => null),
    getCategoryCleanAverages(env.RESULTS).catch(() => ({ averages: {}, count: 0 })),
    loadLeaderboard(request).catch(() => null),
  ]);
  const pub = watch ? publicWatch(watch, history) : null;
  const claimed = isEmailVerifiedListing(watch);
  const verifiedDomains = new Set<string>();
  if (claimed) verifiedDomains.add(domain);
  if (Array.isArray(lbData?.sites)) {
    const me = lbData.sites.find((s: any) => s.domain === domain && s.scored);
    const peerCandidates = me
      ? lbData.sites.filter(
          (s: any) => s && s.domain && s.domain !== domain && s.category === me.category && s.scored
        )
      : [];
    await Promise.all(
      peerCandidates.map(async (s: any) => {
        const peerDom = String(s.domain).toLowerCase();
        const peerWatch = await getWatch(env.RESULTS, peerDom).catch(() => null);
        if (isEmailVerifiedListing(peerWatch)) {
          verifiedDomains.add(peerDom);
        }
      })
    );
  }

  const corpusSite =
    !kvLatest && Array.isArray(lbData?.sites)
      ? lbData.sites.find((s: any) => s.domain === domain && s.scored)
      : null;
  const rawLatest =
    kvLatest ||
    (corpusSite
      ? {
          id: corpusSite.resultUrl ? String(corpusSite.resultUrl).split('/').pop() || null : null,
          url: corpusSite.url || `https://${domain}`,
          finalUrl: corpusSite.url || `https://${domain}`,
          domain,
          score: corpusSite.score,
          grade: corpusSite.grade,
          tier: corpusSite.tier,
          patternsFlagged: corpusSite.patternsFlagged ?? 0,
          patternsTotal: PATTERNS.length,
          verdict: `${domain} matched ${corpusSite.patternsFlagged ?? 0} of ${PATTERNS.length} default-template patterns.`,
          triggered: [],
          createdAt: lbData?.generatedAt || undefined,
        }
      : null);
  const withheld = !claimed;
  const latest = rawLatest
    ? {
        ...rawLatest,
        score: withheld ? null : rawLatest.score,
        grade: withheld ? null : rawLatest.grade,
        tier: withheld ? null : rawLatest.tier,
        withheld,
        verdict: withheld
          ? `Public grade and tier for ${domain} are withheld until the domain owner opts in via email-verified directory listing (uncalibrated beta).`
          : rawLatest.verdict,
      }
    : null;

  // Nobody has scanned this domain yet.
  if (!latest) {
    const node = (
      <Page
        head={
          <>
            <title>{`${domain} · slop score · slop-detect`}</title>
            <meta
              name="description"
              content={`No slop scan recorded for ${domain} yet. Scan it to check how many default-template patterns its landing page matches.`}
            />
            <link rel="canonical" href={`${ORIGIN}/score/${domain}`} />
          </>
        }
        origin={origin}
        domain={domain}
        mainClass="is-full"
      >
        <Message
          heading={domain}
          field={
            <Frame>
              <p class="frame-h">Nobody has looked at this page yet.</p>
              <p class="frame-p">What a scan finds is marked here, each with a reason and a fix.</p>
            </Frame>
          }
        >
          <p class="lead">No scan recorded for this domain yet. It takes about 10 seconds.</p>
          <p class="go">
            <a
              class="btn btn-primary"
              href={`${origin}/?url=${encodeURIComponent(domain)}`}
              data-scan={domain}
            >
              Scan {domain}
            </a>
          </p>
        </Message>
      </Page>
    );
    return htmlResponse(node, { status: 404, cache: 'public, max-age=60' });
  }

  const view = buildResultView(latest);
  const neighbors = buildNeighbors(lbData, domain, verifiedDomains, !withheld);
  let catAvg: number[] | null = null;
  if (catClean.count >= 5) {
    const mapped = view.categories.map((c) => catClean.averages[c.key]);
    if (mapped.every((v) => typeof v === 'number' && Number.isFinite(v))) catAvg = mapped;
  }
  const pageUrl = `${ORIGIN}/score/${domain}`;
  // /og/:id.png redraws the saved scan, including the grade. A withheld page
  // must not point social crawlers at that card. /r/:id keeps the snapshot.
  const ogImg = withheld ? `${origin}/og.png` : `${origin}/og/${latest.id}.png`;
  const title = withheld
    ? `${domain} · slop-detect (uncalibrated beta)`
    : `${domain} scored ${latest.grade} (${latest.score}/100) on the AI-slop detector`;
  const desc =
    latest.verdict ||
    `${latest.patternsFlagged}/${latest.patternsTotal} AI-design-slop patterns triggered.`;

  // Peer rank, derived from the same distribution that backs the percentile. Shown
  // only once the corpus is large enough to be meaningful (>= 5 scans).
  const pct =
    dist && !withheld && latest.score != null
      ? percentileFromDistribution(dist, latest.score)
      : { count: 0, cleanerThanPct: null };
  let rank: { n: number; of: number; cleanerThanPct: number } | null = null;
  if (pct.count >= 5 && pct.cleanerThanPct != null) {
    const worse = Math.round((pct.count * pct.cleanerThanPct) / 100);
    rank = {
      n: Math.max(1, Math.min(pct.count, pct.count - worse)),
      of: pct.count,
      cleanerThanPct: pct.cleanerThanPct,
    };
  }

  const jsonLd = jsonForScript({
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': pageUrl,
    url: pageUrl,
    name: title,
    description: desc,
    isPartOf: { '@type': 'WebSite', name: 'Slop Detector', url: ORIGIN },
    about: { '@type': 'Thing', name: `${domain} AI-design-slop score` },
    dateModified: latest.createdAt || undefined,
  });

  const shareText = withheld
    ? `${domain} on the AI-design-slop detector (uncalibrated beta).`
    : `${domain} scored ${latest.grade} (${latest.score}/100) on the AI-design-slop detector. ${latest.verdict || ''}`;
  const badgeMd = `[![slop](${origin}/badge/${domain}.svg)](${pageUrl})`;
  const prompt = assembleFixPrompt(latest, view);
  const canFix = view.fixes.length > 0 || (latest.system?.drift || []).length > 0;
  const script = resultScript({
    shareText,
    shareUrl: pageUrl,
    fixPrompt: prompt,
    badgeMd,
    domain,
    aeoUrl: latest.finalUrl || latest.url,
    claim: !claimed,
  });

  const head = (
    <>
      <title>{title}</title>
      <meta name="description" content={desc} />
      <link rel="canonical" href={pageUrl} />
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
      <script type="application/ld+json">{raw(jsonLd)}</script>
    </>
  );

  const analytics = Analytics({
    history,
    dist,
    slim: latest,
    categories: view.breakdownAvailable ? view.categories : [],
    catAvg,
    catAvgCount: catClean.count,
    neighbors,
    origin,
  });

  const node = (
    <Page head={head} css={RESULT_CSS} origin={origin} domain={domain} rescan script={script}>
      {withheld ? null : <PageSheet page={latest.page} />}
      <div class="split">
        <div class="split-text">
          <DomainHeader slim={latest} monitored={!!pub?.monitoring} />
          <BigScore
            slim={latest}
            rank={rank}
            findings={view.findings}
            canFix={canFix}
            target={domain}
          />
        </div>
        <div class="split-field">
          {withheld ? (
            <OverviewNote title="See the full result" url={domain} label={`Scan ${domain}`}>
              Anyone can scan a public page. You get the score, every finding marked on a picture of
              the page, and a prompt that fixes them. It takes about 10 seconds and needs no
              account.
            </OverviewNote>
          ) : latest.page ? (
            <Overview slim={latest} findings={view.findings} />
          ) : (
            <OverviewNote title="Want to see where?" url={domain} label={`Scan ${domain}`}>
              This scan was saved without the places where things were found. Scan the page again
              and each finding is marked here.
            </OverviewNote>
          )}
        </div>
      </div>

      <section class="wrap sec">
        {view.breakdownAvailable ? (
          <Findings slim={latest} view={view} />
        ) : (
          <BreakdownUnavailable slim={latest} />
        )}
      </section>

      {canFix || !view.breakdownAvailable ? (
        <section class="wrap sec">
          <FixesPanel slim={latest} view={view} prompt={prompt} />
        </section>
      ) : null}

      {analytics ? (
        <section class="wrap sec">
          <h2 class="h2">How it compares</h2>
          {analytics}
        </section>
      ) : null}

      <section class="wrap sec">
        <h2 class="h2">Other checks on this page</h2>
        <AxisStrip slim={latest} writing={view.writing} />
      </section>

      <section class="wrap sec">
        <ShareEmbed
          slim={latest}
          origin={origin}
          pageUrl={pageUrl}
          links={[
            {
              href: `${origin}/compare?a=${encodeURIComponent(domain)}`,
              label: 'Compare it with another site',
            },
            { href: `${origin}/report/${domain}`, label: 'Open the printable report' },
            ...(latest.id && !withheld
              ? [{ href: `${origin}/r/${latest.id}`, label: 'Link to this exact scan' }]
              : []),
          ]}
        />
      </section>

      <section class="wrap sec">
        <ClaimPanel slim={latest} origin={origin} claimed={claimed} />
      </section>

      <section class="wrap sec">
        <MonitorCard domain={domain} />
      </section>
    </Page>
  );

  return htmlResponse(node, { status: 200, cache: 'public, max-age=120' });
}
