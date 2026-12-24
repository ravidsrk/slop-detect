// POST /api/scan  { url, preset?, axes? }  →  { score, tier, patterns, axes?, ... }
//
// Runs the design-slop detector against a URL inside Cloudflare's Browser
// Rendering Chromium. Requires a BROWSER binding on the Pages project. Opt into
// the copy-slop axis with { axes: ['design','copy'] } (or 'all').

import {
  acquireBrowser,
  browserRefusal,
  isScanDisabled,
  isWarmReuseEnabled,
  releaseBrowser,
} from '../_browser.js';
import {
  buildPageScript,
  detectBlocked,
  assemblePatternResults,
  scorePatterns,
  applyPreset,
  isPreset,
  presetCoverage,
  parseDesignMd,
  generateDesignMd,
  scoreSystemCompliance,
  scoreCopy,
  scoreCraft,
  measureMobileReflowOnPage,
  combineAxes,
  applyDeclaredDesignWaivers,
  evaluateDefaultKits,
  evaluateExperimentalWatchlist,
  applyConfigAndInlineWaivers,
  SCAN_PAGE_WAIT,
  waitFontsReadyInPage,
  readCapped,
  DEFINITIONS_VERSION,
  SCANNER_USER_AGENT,
  stampScanResult,
  whereFound,
} from '@slop-detect/core';
import {
  newId,
  slimResult,
  saveResult,
  recordScan,
  validateScanUrl,
  isAllowedUrl,
  isSameSiteRedirect,
  fetchAllowedUrl,
  recordScanForWatch,
  domainOf,
  bumpOpsStats,
  bumpFlowStats,
} from '../_shared.js';
import { OVERVIEW_HEIGHT, cropViews, mapPage, takePagePicture } from '../_pagemap.js';
import { unsavedResult } from '../_result.js';
import { report } from '../_report.js';
import { requestIdFor } from '../_request-id.js';

// Flow classifier (T-35, exported pure for tests): every deferOps patch maps
// to exactly one funnel event. Blocked (bot-wall/dead, incl. 422s) is its own
// event because it's a targeting/deliverability signal, not a failure.
export function scanFlowEvent(patch) {
  if (patch && patch.blocked) return 'blocked';
  return patch && patch.status === 200 ? 'completed' : 'failed';
}

// The longest that anyone waits for one page. Most take 5 to 15 seconds.
const SCAN_LIMIT_MS = 60_000;
// How long a scan waits for its turn when all browsers are busy. Programs that call the API
// give up after 45 seconds, and the scan has to fit in there too. A visitor can see that
// something is happening, so theirs waits longer: long enough for both pages of /compare.
const TURN_MS = 22_000;
const VISITOR_TURN_MS = 45_000;

// Normalize requested axes. Default: design only (backward-compatible).
const VALID_AXES = ['design', 'copy', 'craft'];
function normalizeAxes(axes) {
  if (axes === 'all') return [...VALID_AXES];
  if (!Array.isArray(axes) || axes.length === 0) return ['design'];
  const out = axes.filter((a) => VALID_AXES.includes(a));
  if (!out.includes('design')) out.unshift('design');
  return [...new Set(out)];
}

// CORS + Turnstile + rate-limit are handled by functions/api/_middleware.js.
// This handler just returns JSON; the middleware merges Access-Control-* headers.
function json(data, status = 200) {
  return new Response(JSON.stringify(stampScanResult(data)), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function safeLogUrl(raw: unknown): string {
  try {
    const u = new URL(String(raw || ''));
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(raw || '')
      .split(/[?#]/)[0]
      .slice(0, 200);
  }
}

function secondsUntilUtcMidnight(): number {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(60, Math.ceil((next - now.getTime()) / 1000));
}

// A failed scan in words a visitor can act on. `error` keeps the browser's own text for
// API clients and the logs; the site shows `message` and `hint`.
export function explainFailure(said: string): { code: string; message: string; hint: string } {
  // The browser repeats the address, and that can contain any word we look for.
  const raw = said.replace(/https?:\/\/\S+/gi, '');
  if (/ERR_NAME_NOT_RESOLVED|ERR_ADDRESS_INVALID|ENOTFOUND/i.test(raw)) {
    return {
      code: 'address_not_found',
      message: "We couldn't find a site at that address.",
      hint: 'Check the spelling, or paste the address from your browser.',
    };
  }
  if (/ERR_CERT|ERR_SSL|certificate/i.test(raw)) {
    return {
      code: 'bad_certificate',
      message: "That site's security certificate isn't valid, so the browser wouldn't open it.",
      hint: 'Fix the certificate, or scan the page from your own machine with npx slop-detect.',
    };
  }
  if (/net::ERR_|ECONN/i.test(raw)) {
    return {
      code: 'site_unreachable',
      // All that Cloudflare's browsers say about a wrong address or a bad certificate, too.
      message: "We couldn't open that address.",
      hint: 'Check the spelling, and see if it opens in your browser. If it does, the site may be blocking automated visits.',
    };
  }
  if (/timeout|timed out/i.test(raw)) {
    return {
      code: 'page_timeout',
      message: 'The page took too long to load.',
      hint: 'Try again in a minute, or scan it from your own machine with npx slop-detect.',
    };
  }
  return {
    code: 'scan_failed',
    message: 'Something went wrong while we were scanning that page.',
    hint: 'Nothing was saved. Try again in a minute.',
  };
}

async function evaluateInIsolatedWorld(page: any, script: string): Promise<any> {
  if (typeof page?.createCDPSession === 'function') {
    let client: any;
    try {
      client = await page.createCDPSession();
      const tree = await client.send('Page.getFrameTree');
      const frameId = tree?.frameTree?.frame?.id;
      if (frameId) {
        const world = await client.send('Page.createIsolatedWorld', {
          frameId,
          worldName: 'slop-detect-isolated',
          grantUniveralAccess: false,
        });
        if (world && typeof world.executionContextId === 'number') {
          const evaluated = await client.send('Runtime.evaluate', {
            expression: script,
            contextId: world.executionContextId,
            returnByValue: true,
            awaitPromise: true,
          });
          if (!evaluated?.exceptionDetails && evaluated?.result && 'value' in evaluated.result) {
            return evaluated.result.value;
          }
        }
      }
    } catch {
      // Fall back to page.evaluate if CDP isolated world is unavailable
    } finally {
      try {
        await client?.detach?.();
      } catch {
        /* ignore */
      }
    }
  }
  return page.evaluate(script);
}

export async function onRequestPost({ request, env, waitUntil }) {
  // Traceability (G-04): prefer the middleware-forwarded ID so the error body,
  // the report() log line, and the X-Request-Id response header all agree.
  // requestIdFor re-derives deterministically when the middleware is absent
  // (tests, other runtimes) — cf-ray, echoed x-request-id, else fresh UUID.
  const requestId = request.headers?.get?.('x-request-id') || requestIdFor(request);
  // Defense-in-depth kill-switch check even if invoked directly without middleware (#370).
  if (isScanDisabled(env)) {
    return json(
      {
        error: 'scanning_paused',
        message: 'Scanning is temporarily paused for maintenance. Try again shortly or self-host.',
        requestId,
      },
      503
    );
  }
  // Declared early: deferOps reads it, and the BROWSER-missing bump below runs
  // before the body parse (TDZ would swallow that bump into the catch).
  let body;
  // Ops metrics (G-05), single-writer: scan.ts owns EVERY scan-route bump
  // (status + detail in one read-modify-write per request); the middleware
  // skips scan pass-throughs so the two never race on the daily blob.
  // share:false skips even anonymous bumps (privacy promise: no KV writes).
  const deferOps = (patch) => {
    if (body && body.share === false) return;
    try {
      const p = bumpOpsStats(env.RESULTS, 'scan', patch);
      // Flow event rides the same call (T-35): completed / blocked / failed
      // derived from the patch, so every exit above is classified exactly
      // once. share:false skips this too (privacy promise: no KV writes).
      const f = bumpFlowStats(env.RESULTS, 'scan', scanFlowEvent(patch));
      const all = Promise.all([p, f]);
      if (typeof waitUntil === 'function') waitUntil(all);
      else void Promise.resolve(all).catch(() => {});
    } catch {
      /* metrics must never break the request */
    }
  };
  if (!env.BROWSER) {
    // Honor share:false here too: this branch runs before the body parse, so
    // check the flag inline (safe to consume: we return immediately after).
    // Matters: fix-prompt{url} mode reuses this handler with share:false.
    let shareFalse = false;
    try {
      const peek = await request.json();
      shareFalse = peek && peek.share === false;
    } catch {
      shareFalse = false;
    }
    if (!shareFalse) deferOps({ status: 500 });
    return json({ error: 'BROWSER binding missing — check wrangler.toml', requestId }, 500);
  }

  try {
    body = await request.json();
  } catch {
    deferOps({ status: 400 });
    return json({ error: 'Invalid JSON body', requestId }, 400);
  }

  // Validate + SSRF-guard the target (blocks private/loopback/metadata hosts).
  const checked = validateScanUrl(body?.url);
  if (checked.error) {
    deferOps({ status: checked.status });
    return json({ error: checked.error, requestId }, checked.status);
  }
  const url = checked.url;
  const requestedHost = new URL(url).hostname.toLowerCase();

  // System axis (DESIGN.md compliance) — opt in via { designMd: true | "auto" }
  // (looks for <origin>/DESIGN.md next to the scanned page) or { designMd: "<url>" }.
  const rawDesignMd = body.designMd === 'auto' ? true : body.designMd;
  const wantsSystem = rawDesignMd === true || typeof rawDesignMd === 'string';
  let validatedDesignMdUrl: string | null = null;
  if (typeof rawDesignMd === 'string') {
    const dv = validateScanUrl(rawDesignMd);
    if (dv.error) {
      deferOps({ status: dv.status || 400 });
      return json({ error: `designMd: ${dv.error}`, requestId }, dv.status || 400);
    }
    validatedDesignMdUrl = dv.url;
  }

  // Short-lived result cache: launch traffic repeats the same URLs (everyone
  // scans linear.app), and each uncached scan costs a full browser session.
  // 10 minutes keeps scores fresh while collapsing bursts. Bypassed by
  // share:false (privacy: no KV reads serve a no-write caller stale shared
  // state), screenshots, the system axis, and explicit { refresh:true }
  // (the monitoring sweep sends it so daily re-scans are always live).
  const presetForCache = isPreset(body?.preset) ? body.preset : 'full';
  const expFlag = body?.experimental ? '1' : '0';
  const allowInline = Boolean(
    body?.share === false && body?.allowInlineIgnores === true && !body?.noInlineIgnores
  );
  const cacheKey =
    env.RESULTS && body.share !== false && !body.screenshot && !wantsSystem && body.refresh !== true
      ? `scancache:v2:${DEFINITIONS_VERSION}:${url}|${presetForCache}|${normalizeAxes(body?.axes).join(',')}|exp=${expFlag}|ign=${allowInline ? '1' : '0'}`
      : null;
  if (cacheKey) {
    try {
      const raw = await env.RESULTS.get(cacheKey);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached && typeof cached.score === 'number') {
          if (cached.id) cached.resultUrl = `${new URL(request.url).origin}/r/${cached.id}`;
          deferOps({ status: 200, tier: cached.tier });
          return json({ ...cached, cached: true });
        }
      }
    } catch {
      /* a cache hiccup must never break a scan */
    }
  }

  // Build the page-side IIFE that runs all detectors in one round-trip.
  const pageScript = buildPageScript({
    includeSystem: wantsSystem,
    includeExperimental: Boolean(body?.experimental),
  });

  const warmReuse = isWarmReuseEnabled(env);
  const wantsPicture = body.picture === true;
  let browser;
  let browserCtx;
  let page;
  let navMs;
  let patternsErrored = 0;
  const scanStart = Date.now();
  let limit: ReturnType<typeof setTimeout> | undefined;
  let tooSlow = false;
  let closing: Promise<void> | undefined;
  const closeBrowser = () => {
    clearTimeout(limit);
    closing ??= (async () => {
      try {
        await page?.close?.();
      } catch {
        /* already gone */
      }
      try {
        await browserCtx?.close?.();
      } catch {
        /* already gone */
      }
      await releaseBrowser(browser, { warmReuse });
    })();
    return closing;
  };
  try {
    ({ browser } = await acquireBrowser(env.BROWSER, {
      warmReuse,
      waitMs: wantsPicture ? VISITOR_TURN_MS : TURN_MS,
    }));
    // A page can keep the browser busy for good, and then nothing below ever ends.
    // Closing the browser ends it all.
    limit = setTimeout(() => {
      tooSlow = true;
      void releaseBrowser(browser);
    }, SCAN_LIMIT_MS);
    // Isolated BrowserContext per scan prevents cross-tenant cookie/storage/SW bleed (#372).
    if (typeof browser.createBrowserContext === 'function') {
      browserCtx = await browser.createBrowserContext();
      page = await browserCtx.newPage();
    } else {
      page = await browser.newPage();
    }
    await page.setViewport({ width: 1280, height: 800 });
    await page.setUserAgent(SCANNER_USER_AGENT);

    // SSRF defense-in-depth at the network layer: block private/loopback/metadata
    // subresources and redirects BEFORE Chromium fetches them, and reject
    // cross-site top-level navigations (including <meta refresh> / location.href).
    if (typeof page.setRequestInterception === 'function' && typeof page.on === 'function') {
      try {
        await page.setRequestInterception(true);
        page.on('request', (req: any) => {
          try {
            const reqUrl = typeof req.url === 'function' ? req.url() : '';
            if (
              !reqUrl ||
              reqUrl.startsWith('data:') ||
              reqUrl.startsWith('blob:') ||
              reqUrl === 'about:blank'
            ) {
              req.continue();
              return;
            }
            if (!isAllowedUrl(reqUrl)) {
              req.abort('blockedbyclient');
              return;
            }
            const isTopNav =
              typeof req.isNavigationRequest === 'function' &&
              req.isNavigationRequest() &&
              typeof req.frame === 'function' &&
              req.frame() === page.mainFrame?.();
            if (isTopNav && !isSameSiteRedirect(requestedHost, reqUrl)) {
              req.abort('blockedbyclient');
              return;
            }
            req.continue();
          } catch {
            try {
              req.abort('failed');
            } catch {
              /* ignore */
            }
          }
        });
      } catch {
        /* mock pages or runtimes without interception still hit boundary checks below */
      }
    }

    const validateDestination = (destUrl: string) => {
      let destHost = '';
      try {
        destHost = new URL(destUrl).hostname.toLowerCase();
      } catch {
        deferOps({ status: 400 });
        return json(
          {
            error: 'Scan refused: navigation ended on an invalid URL.',
            code: 'blocked_redirect',
            url,
            finalUrl: destUrl,
            requestId,
          },
          400
        );
      }
      if (!isAllowedUrl(destUrl)) {
        deferOps({ status: 400 });
        return json(
          {
            error: 'Scan refused: the URL redirected to a disallowed (private/internal) host.',
            code: 'blocked_redirect',
            url,
            finalUrl: destUrl,
            requestId,
          },
          400
        );
      }
      if (!isSameSiteRedirect(requestedHost, destHost)) {
        deferOps({ status: 400 });
        return json(
          {
            error: `Scan refused: the URL redirected to a different site (${destHost}). Scan that address directly.`,
            code: 'blocked_redirect',
            url,
            finalUrl: destUrl,
            requestId,
          },
          400
        );
      }
      return null;
    };

    const navStart = Date.now();
    const navResponse = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    const navUrl = navResponse?.url() ?? url;
    const initialRefusal = validateDestination(navUrl);
    if (initialRefusal) return initialRefusal;

    // Soft wait for CSS/above-fold images — shared budget with the CLI runner.
    await Promise.race([
      page
        .waitForNetworkIdle({
          idleTime: SCAN_PAGE_WAIT.networkIdleMs,
          timeout: SCAN_PAGE_WAIT.networkIdleTimeoutMs,
        })
        .catch(() => {}),
      new Promise((r) => setTimeout(r, SCAN_PAGE_WAIT.totalWaitCapMs)),
    ]);
    await new Promise((r) => setTimeout(r, SCAN_PAGE_WAIT.postNetworkSettleMs));
    // Re-check the real Chromium frame URL AFTER settling so client-side
    // navigations (<meta refresh>, location.href) cannot escape to private or
    // cross-site origins before page.evaluate() or page.screenshot() run.
    // Browser SOP prevents history.pushState from ever changing origin/host.
    const settledUrl =
      typeof page.url === 'function' && page.url() && page.url() !== 'about:blank'
        ? page.url()
        : navUrl;
    const finalNavUrl = settledUrl || navUrl;
    const settledRefusal = validateDestination(finalNavUrl);
    if (settledRefusal) return settledRefusal;

    // REL-3: wait for web fonts before scoring (mirrors og/[id].ts).
    await page.evaluate(waitFontsReadyInPage, SCAN_PAGE_WAIT.fontsReadyTimeoutMs);
    navMs = Date.now() - navStart;

    const browserVersion = await browser.version();
    const data = await evaluateInIsolatedWorld(page, pageScript);

    // Anti-bot challenge / dead-page detection — refuse to score these so we
    // don't silently return a fake "Clean 0".
    const blocked = detectBlocked(data, { url, finalUrl: finalNavUrl });
    if (blocked) {
      deferOps({ status: 422, blocked: blocked.code });
      return json(
        {
          error: blocked.reason,
          code: blocked.code,
          url,
          finalUrl: finalNavUrl,
          title: data.title,
          hint: blocked.hint,
          requestId,
        },
        422
      );
    }

    if (normalizeAxes(body?.axes).includes('craft') && data.craftSignals) {
      data.craftSignals.mobile_reflow_failure = await measureMobileReflowOnPage(page);
    }

    let screenshot = null;
    if (body.screenshot) {
      try {
        const buf = await page.screenshot({ type: 'jpeg', quality: 70, fullPage: false });
        screenshot = `data:image/jpeg;base64,${Buffer.from(buf).toString('base64')}`;
      } catch (_) {}
    }

    // The page map for the result page: an outline to store with a shared result and, for
    // the person scanning on the site ({ picture: true }), a picture that is only returned.
    // Runs after every measurement above, so it can't move a score.
    const outline =
      wantsPicture || (env.RESULTS && body.share !== false)
        ? await mapPage((script) => evaluateInIsolatedWorld(page, script), data.signals, {
            wake: wantsPicture,
          })
        : null;
    const picture =
      wantsPicture && outline
        ? await takePagePicture(
            page,
            outline,
            [0, 0, outline.width, Math.min(outline.height, OVERVIEW_HEIGHT)],
            Object.values(data.signals || {})
              .filter((signal: any) => signal?.triggered)
              .map((signal: any) => cropViews(whereFound(signal), outline).map((view) => view.v))
          )
        : null;

    // Nothing below needs the browser, and Cloudflare counts every second that it is open.
    void closeBrowser();

    // Score on the Worker side (patterns metadata lives here, not on the page).
    const assembled = assemblePatternResults(data.signals);
    const { patterns } = assembled;
    patternsErrored = assembled.patternsErrored;
    if (patternsErrored > 0) {
      report(
        env,
        'warn',
        'pattern_errors',
        { url: safeLogUrl(url), navMs, patternsErrored, requestId },
        waitUntil
      );
    }

    // Optional scoring preset (full|strict|marketing|minimal). All patterns are
    // always extracted (one page eval); the preset only narrows what's scored
    // and reported, so the number matches the caller's intent.
    const preset = isPreset(body?.preset) ? body.preset : 'full';
    const scored = applyPreset(patterns, preset);
    const scoring = scorePatterns(scored);
    const kitMatches = evaluateDefaultKits(data.signals || {}, { preset });

    const result: any = {
      url,
      finalUrl: finalNavUrl,
      title: data.title,
      h1: data.h1Text,
      h1Font: data.h1Font,
      preset,
      calibration: 'uncalibrated-beta',
      ...scoring, // top-level = DESIGN axis (backward-compatible)
      patterns: scored,
      patternsErrored,
      browserVersion,
      madeWith: data.madeWith ?? null,
      kitMatch: kitMatches[0] || null,
      kitMatches,
      environment: browserVersion ? { chromium: browserVersion } : undefined,
      screenshot,
      navMs,
    };

    if (body?.experimental) {
      result.experimental = evaluateExperimentalWatchlist(
        data.experimentalSignals || {},
        data.textContext || {}
      );
    }

    // Multi-axis: opt into copy and craft via { axes:['design','copy','craft'] } or 'all'.
    // Craft is reported beside the design score and never feeds Clean/Mild/Heavy.
    const reqAxes = normalizeAxes(body?.axes);
    if (reqAxes.includes('copy') || reqAxes.includes('craft')) {
      const axes: Record<string, any> = {
        design: {
          axis: 'design',
          score: scoring.score,
          tier: scoring.tier,
          grade: scoring.grade,
          patternsFlagged: scoring.patternsFlagged,
          patternsTotal: scoring.patternsTotal,
          patterns: scored,
        },
      };
      if (reqAxes.includes('copy')) axes.copy = scoreCopy(data.textContext || {});
      if (reqAxes.includes('craft') && data.craftSignals) {
        axes.craft = scoreCraft(data.craftSignals);
        result.craft = axes.craft;
      }
      result.axes = axes;
      const summaries: Record<string, any> = {};
      for (const a of reqAxes) {
        if (a === 'craft') continue;
        if (axes[a]) summaries[a] = axes[a];
      }
      Object.assign(result, combineAxes(summaries));
    }

    // System axis: fetch the DESIGN.md (explicit URL or <origin>/DESIGN.md next
    // to the final page), SSRF-guarded + size-capped, and score drift against
    // what the page actually rendered. Reported separately from the slop score
    // (it measures alignment with the site's OWN system; higher is better).
    if (wantsSystem) {
      const mdUrl = validatedDesignMdUrl || new URL('/DESIGN.md', finalNavUrl).toString();
      let mdText: string | null = null;
      let unreachable = false;
      if (isAllowedUrl(mdUrl)) {
        const res = await fetchAllowedUrl(
          mdUrl,
          { headers: { Accept: 'text/markdown,text/plain,*/*' } },
          { timeoutMs: 8000 }
        );
        if (res?.ok) {
          const text = await readCapped(res, 200_000);
          // Many apps answer every address with their own page. That is not a DESIGN.md.
          if (!/^\s*<(?:!doctype|html)\b/i.test(text)) mdText = text;
        } else {
          unreachable = !res || (res.status !== 404 && res.status !== 410);
        }
      }
      const parsedMd = mdText ? parseDesignMd(mdText) : null;
      result.system = scoreSystemCompliance(parsedMd, data.systemContext);
      result.system.source = mdText ? mdUrl : null;
      // There may be a file: the site refused, answered with an error, or took too long.
      if (unreachable) {
        result.system.unreachable = true;
        result.system.message = `${mdUrl} did not load, so there was nothing to compare with.`;
      }
      if (parsedMd) Object.assign(result, applyDeclaredDesignWaivers(result, parsedMd));
      // The observed tokens, as the CLI returns them: MCP extract_design_system
      // turns them into a starter DESIGN.md / tokens.json (#361). Not persisted:
      // slimResult() keeps only the scored fields.
      if (data.systemContext) {
        result.systemContext = data.systemContext;
        if (!parsedMd) {
          let host = 'Site';
          try {
            host = new URL(finalNavUrl).hostname.replace(/^www\./, '');
          } catch {}
          result.starterDesignMd = generateDesignMd(data.systemContext, {
            name: result.title || host,
            url: finalNavUrl,
          });
        }
      }
    }

    // A non-full preset filters design patterns only. fullScore is that
    // unfiltered design score. Copy, craft, AEO, and system are not rescored.
    if (preset !== 'full') {
      result.fullScore = scorePatterns(patterns).score;
      const coverageAxes = [...reqAxes];
      if (wantsSystem) coverageAxes.push('system');
      const coverage = presetCoverage(preset, coverageAxes);
      if (coverage.warning) {
        result.presetWarning = coverage.warning;
        result.presetNotApplied = coverage.notApplied;
      }
    }

    // Hosted public scans NEVER honor untrusted inline HTML self-waivers (#379).
    // Private scans (`share: false`) may explicitly opt in via `allowInlineIgnores: true`.
    if (allowInline && Array.isArray(data.inlineWaivers) && data.inlineWaivers.length > 0) {
      Object.assign(
        result,
        applyConfigAndInlineWaivers(result, {
          inlineWaivers: data.inlineWaivers,
          allowInlineIgnores: true,
          noInlineIgnores: false,
        })
      );
    }

    // Persist a slim snapshot so the scan gets a shareable permalink (/r/:id),
    // a cached OG card (/og/:id.png), and feeds the per-domain badge.
    // Skip persistence when the caller opts out (e.g. CI dry-runs).
    // Canonical domain pointers (d:<domain>, h:<domain>, w:<domain>, l:<domain>)
    // ONLY update for default full-preset root-path scans so subpage/preset scans
    // cannot poison a domain's canonical badge, directory row, or watch alerts (#379).
    let isRootPath = true;
    try {
      const fp = new URL(finalNavUrl).pathname || '/';
      isRootPath = fp === '/' || fp === '';
    } catch {
      isRootPath = false;
    }
    const isCanonicalDomainScan = preset === 'full' && !allowInline && isRootPath;

    if (env.RESULTS && body.share !== false) {
      try {
        const id = newId();
        const slim = slimResult(result, id, { outline });
        await saveResult(env.RESULTS, slim, { updateDomainPointer: isCanonicalDomainScan });
        result.id = id;
        result.resultUrl = `${new URL(request.url).origin}/r/${id}`;
        if (isCanonicalDomainScan) {
          await recordScan(env.RESULTS, slim);
          const requestedDomain = domainOf(url);
          let monitoring = null;
          if (requestedDomain && requestedDomain !== slim.domain) {
            monitoring = await recordScanForWatch(env.RESULTS, {
              ...slim,
              domain: requestedDomain,
            });
          }
          const finalMonitoring = await recordScanForWatch(env.RESULTS, slim);
          monitoring = monitoring || finalMonitoring;
          if (monitoring) result.monitoring = monitoring;
        }
      } catch (e) {
        // Sharing/monitoring is best-effort; never fail a scan over it — but do
        // surface the KV error so a silent storage outage is visible.
        report(
          env,
          'warn',
          'persist_failed',
          {
            url: safeLogUrl(url),
            navMs,
            patternsErrored,
            message: e && e.message ? e.message : String(e),
            requestId,
          },
          waitUntil
        );
      }
    }

    stampScanResult(result);
    // A result that couldn't be saved has no page of its own. The next scan tries again.
    if (cacheKey && result.id) {
      try {
        await env.RESULTS.put(cacheKey, JSON.stringify(result), { expirationTtl: 600 });
      } catch {
        /* cache write is best-effort */
      }
    }
    deferOps({ status: 200, tier: result.tier, navMs });
    if (!wantsPicture) return json(result);
    // Nothing was stored (a private scan, or storage is down), so there is no result page
    // to open. The site shows this one in place instead.
    const unsaved = result.id ? null : unsavedResult(slimResult(result, newId(), { outline }));
    return json({ ...result, outline, picture, ...(unsaved ? { unsaved } : {}) });
  } catch (err) {
    // Surface scan failures instead of swallowing them (strip query/fragment PII, #389).
    report(
      env,
      'error',
      'scan_failed',
      {
        url: safeLogUrl(url),
        message: err && err.message ? err.message : String(err),
        navMs: navMs ?? Date.now() - scanStart,
        patternsErrored,
        requestId,
      },
      waitUntil
    );
    const message = tooSlow
      ? `Scan timed out after ${SCAN_LIMIT_MS / 1000} seconds`
      : err && err.message
        ? err.message
        : err == null
          ? 'Scan failed (browser error)'
          : String(err);
    // Distinguish daily browser quota exhaustion, transient concurrency limits,
    // and CDP session disconnects instead of lumping all errors into scanner_busy (#381).
    // Once a browser runs, an error is about the page, and its address may say "daily".
    const refusal = browser ? null : browserRefusal(err);
    if (refusal === 'day') {
      deferOps({ status: 503 });
      return json(
        {
          error:
            'Daily hosted browser rendering quota has been reached. Retry after UTC midnight or run locally with `npx slop-detect <url>`.',
          code: 'browser_quota_exhausted',
          retryAfter: secondsUntilUtcMidnight(),
          requestId,
        },
        503
      );
    }
    if (refusal === 'busy') {
      deferOps({ status: 503 });
      return json(
        {
          error: 'The scanner is at capacity right now. Please retry in a minute.',
          code: 'scanner_busy',
          retryAfter: 60,
          requestId,
        },
        503
      );
    }
    // No 502 or 504 from here on: Cloudflare puts a page of its own in their place on
    // slop-detect.com, and nobody would get our message.
    if (/session\s+closed|target\s+closed|protocol\s+error/i.test(message)) {
      deferOps({ status: 500 });
      return json(
        {
          error: 'The browser session disconnected during scanning. Please retry.',
          code: 'browser_session_error',
          requestId,
        },
        500
      );
    }
    // Without a browser it was us, whatever the error says.
    const why = explainFailure(browser ? message : '');
    const status = why.code === 'scan_failed' ? 500 : 422;
    deferOps({ status });
    return json({ error: message, ...why, requestId }, status);
  } finally {
    await closeBrowser();
  }
}
