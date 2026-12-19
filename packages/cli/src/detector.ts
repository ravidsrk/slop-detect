// Detector orchestrator. Serializes lib helpers + pattern extract functions
// into a single page-side IIFE, runs once via page.evaluate(), aggregates
// results, computes a 0-100 score.

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import {
  PATTERNS,
  buildPageScript,
  detectBlocked,
  assemblePatternResults,
  scorePatterns,
  applyPreset,
  presetCoverage,
  buildSarifReport as buildCoreSarifReport,
  parseDesignMd,
  scoreSystemCompliance,
  scoreCopy,
  scoreCraft,
  measureMobileReflowOnPage,
  combineAxes,
  applyDeclaredDesignWaivers,
  evaluateDefaultKits,
  evaluateExperimentalWatchlist,
  applyConfigAndInlineWaivers,
  formatAxeReport,
  SCAN_PAGE_WAIT,
  waitFontsReadyInPage,
  DEFINITIONS_VERSION,
  SCAN_SCHEMA_VERSION,
  SCANNER_USER_AGENT,
  type SlopRcConfig,
} from '@slop-detect/core';

const require = createRequire(import.meta.url);

const METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'fd00:ec2::254',
]);

export function isCloudMetadataUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname
      .replace(/^\[|\]$/g, '')
      .toLowerCase()
      .replace(/\.$/, '');
    if (METADATA_HOSTS.has(host)) return true;
    // IPv4-mapped IPv6 cloud metadata
    if (host.startsWith('::ffff:') && (host.includes('169.254.') || host.includes('a9fe:'))) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const LOCAL_ENVIRONMENT = {
  viewport: { width: 1280, height: 800 },
  userAgent: SCANNER_USER_AGENT,
};

// Options accepted by the scan entry points. All optional — the CLI fills in
// whatever flags were passed. Shared with bin/slop.ts so the flag object and the
// scanners agree on shape.
export interface ScanOptions {
  preset?: string;
  axes?: string[];
  screenshot?: boolean;
  annotateScreenshot?: string | null;
  timeout?: number;
  designMd?: string;
  api?: string;
  apiKey?: string;
  // Kept on the public options object so existing TS call sites that pass
  // includeSystem: true keep typechecking. Runtime equivalent: inject the
  // system extractor (also implied by designMd).
  includeSystem?: boolean;
  // Optional axe-core report. Off unless the caller sets it. Never scored.
  a11y?: boolean;
  // Optional weight-0 watchlist signals (--experimental).
  experimental?: boolean;
  // Optional .sloprc.json and inline waiver controls (#207, #379).
  config?: SlopRcConfig | null;
  only?: string[];
  skip?: string[];
  noInlineIgnores?: boolean;
  allowInlineIgnores?: boolean;
  // Block non-loopback outbound network requests in Chromium (local static targets, #373).
  blockExternalNetwork?: boolean;
  // Remote scans default to share: false (private). Opt in with --share.
  share?: boolean;
}

export function shouldIncludeSystem(opts: ScanOptions = {}) {
  return !!(opts.designMd || opts.includeSystem);
}

// F-07 (#262): axe-core is optional and off by default. The import stays
// dynamic so a normal scan does not require the package. Findings are reported
// separately and never change design, copy, craft, or Clean/Mild/Heavy.
export async function loadAxeSource() {
  let mod: any;
  try {
    // Non-literal so the CLI bundle does not require axe-core to be installed.
    const spec = 'axe-core';
    mod = await import(spec);
  } catch {
    throw new Error(
      'axe-core is optional and off by default. Install it to use --a11y (`npm install axe-core`). The report never changes a score.'
    );
  }
  const source = mod?.source || mod?.default?.source;
  if (typeof source !== 'string' || source.length < 100) {
    throw new Error('axe-core did not export a page script (expected axe.source).');
  }
  return source;
}

export async function runAxeOnPage(page, source: string) {
  await page.addScriptTag({ content: source });
  return page.evaluate(async () => {
    const axe = (globalThis as any).axe;
    if (!axe || typeof axe.run !== 'function') {
      throw new Error('axe-core did not attach to the page.');
    }
    return axe.run(document, { resultTypes: ['violations'] });
  });
}

// Playwright is heavy (pulls in a ~150 MB browser) and is ONLY needed for an
// actual scan. Import it lazily so `--help`, flag validation, error paths, and
// the `--remote` API mode all work without it installed. A top-level import here
// used to crash the whole binary (even `--help`) when Playwright was absent.
let _chromium = null;
async function loadChromium() {
  if (_chromium) return _chromium;
  try {
    ({ chromium: _chromium } = await import('playwright'));
  } catch (_) {
    throw new Error(
      "Playwright isn't installed, so local scanning is unavailable. " +
        'Run `npm i -D playwright` (or `npm i -g playwright`), or use `--remote` ' +
        'to scan via the slop-detect.com API instead.'
    );
  }
  return _chromium;
}

// Lazy-install Chromium on first run. We skip the eager `postinstall` so that
// `npm i -g slop-detect` (or `npx`) doesn't burn ~150 MB on every CI cache miss.
// Set SKIP_PLAYWRIGHT_DOWNLOAD=1 to short-circuit (useful if you've already
// installed Chromium via your system playwright, or you're bringing your own).
let chromiumReady = false;
async function ensureChromium() {
  if (chromiumReady) return;
  const chromium = await loadChromium();
  if (process.env.SKIP_PLAYWRIGHT_DOWNLOAD) {
    chromiumReady = true;
    return;
  }
  // Try a cheap launch first. If the browser binary is missing, Playwright
  // throws a recognisable error — only then do we spawn the installer.
  try {
    const b = await chromium.launch({ headless: true });
    await b.close();
    chromiumReady = true;
    return;
  } catch (err) {
    const msg = String(err && err.message);
    // Only auto-install when the failure is specifically a missing browser
    // binary. Other launch failures (sandbox, missing OS libs, perms) must
    // surface as-is — re-running the installer won't fix them and would mask
    // the real error behind a 150 MB download.
    const missingBinary =
      /Executable doesn't exist/i.test(msg) ||
      /playwright install/i.test(msg) ||
      /Failed to launch.*because executable doesn't exist/i.test(msg);
    if (!missingBinary) {
      throw err;
    }
    process.stderr.write(
      `slop-detect: first run — downloading Chromium via local Playwright CLI (~150 MB, one-time)…\n`
    );
    // Invoke the already-installed Playwright CLI directly via Node in tmpdir()
    // rather than spawning unpinned `npx` in an untrusted repo cwd (#369).
    let cliPath: string;
    try {
      cliPath = require.resolve('playwright/cli');
    } catch {
      throw new Error(
        'Could not locate installed playwright/cli. Run `npx playwright@1.65.0 install chromium` manually, ' +
          'or set SKIP_PLAYWRIGHT_DOWNLOAD=1 if you have Chromium installed elsewhere.'
      );
    }
    const r = spawnSync(process.execPath, [cliPath, 'install', 'chromium'], {
      cwd: tmpdir(),
      // Pipe stdout so a `--json` redirect never captures download progress.
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
    if (r.status !== 0) {
      const detail = String(r.stderr || r.stdout || '')
        .trim()
        .slice(0, 400);
      throw new Error(
        `Failed to install Chromium${detail ? `: ${detail}` : ''}. ` +
          `Run \`node "${cliPath}" install chromium\` manually, ` +
          'or set SKIP_PLAYWRIGHT_DOWNLOAD=1 if you have it installed elsewhere.'
      );
    }
    chromiumReady = true;
  }
}

// Normalize the requested axes into a deduped, valid list. Default: design only.
// Accepts an array (['design','copy']), 'all', or undefined.
function normalizeAxes(axes) {
  const VALID = ['design', 'copy', 'craft'];
  if (axes === 'all') return [...VALID];
  if (!Array.isArray(axes) || axes.length === 0) return ['design'];
  const out = axes.filter((a) => VALID.includes(a));
  if (!out.includes('design')) out.unshift('design'); // design always present
  return [...new Set(out)];
}

// ── DESIGN.md loading (system axis) ──────────────────────────────────────────
// Resolve the --design-md value to raw text. `auto` looks for <origin>/DESIGN.md
// next to the scanned page; a 404 in auto mode returns null ("no system
// declared") rather than an error, since absence is a normal state.
const DESIGN_MD_MAX_BYTES = 512 * 1024;
const DESIGN_MD_MAX_REDIRECTS = 5;

async function fetchDesignMdSafe(
  rawUrl: string,
  opts: { isUrlAllowed?: (u: string) => boolean; optional?: boolean } = {}
): Promise<{ text: string; from: string } | null> {
  let current = rawUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    for (let hop = 0; hop <= DESIGN_MD_MAX_REDIRECTS; hop++) {
      let parsed: URL;
      try {
        parsed = new URL(current);
      } catch {
        if (opts.optional) return null;
        throw new Error(`Invalid DESIGN.md URL: ${current}`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        if (opts.optional) return null;
        throw new Error(`Unsupported DESIGN.md URL scheme: ${parsed.protocol}`);
      }
      if (parsed.username || parsed.password) {
        if (opts.optional) return null;
        throw new Error('DESIGN.md URL must not contain credentials.');
      }
      if (isCloudMetadataUrl(parsed.href)) {
        if (opts.optional) return null;
        throw new Error(`Blocked metadata URL for DESIGN.md: ${parsed.href}`);
      }
      if (opts.isUrlAllowed && !opts.isUrlAllowed(parsed.href)) {
        if (opts.optional) return null;
        throw new Error(`Blocked DESIGN.md URL: ${parsed.href}`);
      }
      const res = await fetch(parsed.href, {
        headers: { Accept: 'text/markdown,text/plain,*/*' },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        try {
          await res.body?.cancel?.();
        } catch {}
        const loc = res.headers.get('location');
        if (!loc || hop === DESIGN_MD_MAX_REDIRECTS) {
          if (opts.optional) return null;
          throw new Error(`Too many redirects fetching DESIGN.md from ${rawUrl}`);
        }
        current = new URL(loc, parsed.href).href;
        continue;
      }
      if (!res.ok) {
        if (opts.optional) return null;
        throw new Error(`Could not fetch DESIGN.md from ${parsed.href} (HTTP ${res.status})`);
      }
      const cl = Number(res.headers.get('content-length') || '0');
      if (Number.isFinite(cl) && cl > DESIGN_MD_MAX_BYTES) {
        if (opts.optional) return null;
        throw new Error(`DESIGN.md exceeds ${DESIGN_MD_MAX_BYTES} byte cap.`);
      }
      if (!res.body || typeof res.body.getReader !== 'function') {
        const text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > DESIGN_MD_MAX_BYTES) {
          if (opts.optional) return null;
          throw new Error(`DESIGN.md exceeds ${DESIGN_MD_MAX_BYTES} byte cap.`);
        }
        return { text, from: parsed.href };
      }
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > DESIGN_MD_MAX_BYTES) {
          try {
            await reader.cancel();
          } catch {}
          if (opts.optional) return null;
          throw new Error(`DESIGN.md exceeds ${DESIGN_MD_MAX_BYTES} byte cap.`);
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      return { text: new TextDecoder().decode(merged), from: parsed.href };
    }
    return null;
  } catch (err) {
    if (opts.optional) return null;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadDesignMd(
  source: string,
  pageUrl: string,
  opts: { allowFile?: boolean; isUrlAllowed?: (u: string) => boolean } = {}
) {
  if (source === 'auto') {
    let url: string;
    try {
      const parsed = new URL(pageUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      url = new URL('/DESIGN.md', parsed.origin).href;
    } catch {
      return null;
    }
    return fetchDesignMdSafe(url, { isUrlAllowed: opts.isUrlAllowed, optional: true });
  }
  if (/^https?:\/\//i.test(source)) {
    return fetchDesignMdSafe(source, { isUrlAllowed: opts.isUrlAllowed, optional: false });
  }
  if (opts.allowFile === false) {
    throw new Error('design_md_url must be "auto" or an http(s):// URL.');
  }
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(source, 'utf8');
  if (Buffer.byteLength(text, 'utf8') > DESIGN_MD_MAX_BYTES) {
    throw new Error(`DESIGN.md file exceeds ${DESIGN_MD_MAX_BYTES} byte cap.`);
  }
  return { text, from: source };
}

// ── Remote mode ──────────────────────────────────────────────────────────────
// Scan via the public slop-detect.com API instead of a local browser. This is
// the zero-install path: `npx slop-detect <url> --remote` needs no Playwright /
// Chromium download. Returns the same result shape as scanUrl().
const DEFAULT_API = 'https://slop-detect.com';

function assertSafeApiBase(base: string, hasApiKey: boolean) {
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    throw new Error(`Invalid API base URL: ${base}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported API base scheme: ${parsed.protocol}`);
  }
  if (hasApiKey && parsed.protocol !== 'https:' && !isLoopbackUrl(parsed.href)) {
    throw new Error('Refusing to transmit SLOP_API_KEY over non-HTTPS --api endpoint.');
  }
  return parsed;
}

export async function scanRemote(url, opts: ScanOptions = {}) {
  const base = opts.api || process.env.SLOP_API || DEFAULT_API;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const key = opts.apiKey || process.env.SLOP_API_KEY;
  assertSafeApiBase(base, Boolean(key));
  if (key) headers['x-api-key'] = key;
  const body: Record<string, any> = {
    url,
    preset: opts.preset || 'full',
    axes: opts.axes || ['design'],
    screenshot: !!opts.screenshot,
    share: Boolean(opts.share),
  };
  if (opts.designMd) {
    body.designMd = opts.designMd === 'auto' ? true : opts.designMd;
  }
  let res;
  try {
    res = await fetch(new URL('/api/scan', base), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: key ? 'error' : 'follow',
      signal: AbortSignal.timeout(45000),
    });
  } catch (e) {
    throw new Error(`Could not reach ${base} (${e.message}). Drop --remote to scan locally.`);
  }
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) {
    // Surface the API's structured errors (rate_limited, cloudflare_challenge…).
    const err: any = new Error(data.error || `scan failed (HTTP ${res.status})`);
    if (data.code) err.code = data.code;
    throw err;
  }
  return data;
}

export async function aeoRemote(url, opts: ScanOptions = {}) {
  const base = opts.api || process.env.SLOP_API || DEFAULT_API;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const key = opts.apiKey || process.env.SLOP_API_KEY;
  assertSafeApiBase(base, Boolean(key));
  if (key) headers['x-api-key'] = key;
  let res;
  try {
    res = await fetch(new URL('/api/aeo', base), {
      method: 'POST',
      headers,
      body: JSON.stringify({ url }),
      redirect: key ? 'error' : 'follow',
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    throw new Error(`Could not reach ${base} (${e.message}). Drop --remote to scan locally.`);
  }
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(data.error || `AEO check failed (HTTP ${res.status})`);
  return data;
}

export function buildSarifReport(results: any[]) {
  return buildCoreSarifReport(results);
}

async function evaluateInIsolatedWorld(context: any, page: any, script: string): Promise<any> {
  if (typeof context?.newCDPSession === 'function') {
    let client: any = null;
    try {
      client = await context.newCDPSession(page);
      const { frameTree } = await client.send('Page.getFrameTree');
      const { executionContextId } = await client.send('Page.createIsolatedWorld', {
        frameId: frameTree.frame.id,
        worldName: 'slop-detect-isolated',
        grantUniveralAccess: false,
      });
      const evalRes = await client.send('Runtime.evaluate', {
        expression: script,
        contextId: executionContextId,
        returnByValue: true,
        awaitPromise: false,
      });
      if (!evalRes?.exceptionDetails && evalRes?.result?.value !== undefined) {
        return evalRes.result.value;
      }
    } catch {
      // Fall back to standard Playwright evaluation when CDP isolated world is unavailable.
    } finally {
      if (client && typeof client.detach === 'function') {
        await client.detach().catch(() => {});
      }
    }
  }
  return page.evaluate(script);
}

export async function scanUrl(url, opts: ScanOptions = {}) {
  if (isCloudMetadataUrl(url)) {
    throw new Error(`Refusing to scan cloud metadata URL: ${url}`);
  }
  await ensureChromium();
  const chromium = await loadChromium();
  const browser = await chromium.launch({ headless: true });
  const postNavTimeoutMs = Math.max(15000, Math.min(opts.timeout || 30000, 60000));
  let result;
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent: SCANNER_USER_AGENT,
      deviceScaleFactor: 1,
    });
    await context.route('**/*', (route) => {
      const reqUrl = route.request().url();
      if (isCloudMetadataUrl(reqUrl)) {
        return route.abort('blockedbyclient');
      }
      if (opts.blockExternalNetwork && /^https?:/i.test(reqUrl) && !isLoopbackUrl(reqUrl)) {
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    const page = await context.newPage();
    const browserVersion = browser.version();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.timeout || 30000 });
    // Shared settle budget with the web runner (SCAN_PAGE_WAIT).
    await Promise.race([
      page
        .waitForLoadState('networkidle', { timeout: SCAN_PAGE_WAIT.networkIdleTimeoutMs })
        .catch(() => {}),
      new Promise((r) => setTimeout(r, SCAN_PAGE_WAIT.totalWaitCapMs)),
    ]);
    await page.waitForTimeout(SCAN_PAGE_WAIT.postNetworkSettleMs);
    await withTimeout(
      page.evaluate(waitFontsReadyInPage, SCAN_PAGE_WAIT.fontsReadyTimeoutMs),
      SCAN_PAGE_WAIT.fontsReadyTimeoutMs + 2000,
      'fonts.ready'
    ).catch(() => {});

    const pageScript = buildPageScript({
      includeSystem: shouldIncludeSystem(opts),
      includeExperimental: Boolean(opts.experimental),
    });
    const data = await withTimeout(
      evaluateInIsolatedWorld(context, page, pageScript),
      postNavTimeoutMs,
      'page extraction'
    );

    // Anti-bot / dead-page detection — don't silently return Clean 0.
    const blocked = detectBlocked(data);
    if (blocked) {
      result = {
        url,
        finalUrl: data.url,
        title: data.title,
        h1: data.h1Text,
        blocked: true,
        error: blocked.reason,
        code: blocked.code,
        hint: blocked.hint,
        score: null,
        tier: null,
        patternsFlagged: 0,
        patternsTotal: PATTERNS.length,
        patterns: [],
        definitionsVersion: DEFINITIONS_VERSION,
        schemaVersion: SCAN_SCHEMA_VERSION,
        environment: { ...LOCAL_ENVIRONMENT, chromium: browserVersion },
      };
      return result;
    }

    // Build the structured result on the Node side.
    const { patterns, patternsErrored } = assemblePatternResults(data.signals);
    if (patternsErrored > 0) {
      console.warn(`slop-detect: ${patternsErrored} pattern extractor(s) failed`);
    }

    // Optional axe pass while the page is still open. A missing axe-core
    // install throws before any score is emitted. Blocked pages skip it.
    let axeResults = null;
    if (opts.a11y) {
      axeResults = await runAxeOnPage(page, await loadAxeSource());
    }

    // Always extract every pattern (one cheap page eval), but score against the
    // selected preset's subset so the number — and the displayed pattern list —
    // reflect exactly what the caller asked for.
    const preset = opts.preset || 'full';
    const scored = applyPreset(patterns, preset);
    const scoring = scorePatterns(scored);

    // Which axes to compute. Default = design only (fully backward-compatible:
    // top-level score/grade/patterns stay exactly as before). Opt into copy or
    // craft via opts.axes. Craft never feeds the unified design/copy score.
    const reqAxes = normalizeAxes(opts.axes);
    const kitMatches = evaluateDefaultKits(data.signals || {}, { preset });

    result = {
      url,
      finalUrl: data.url,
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
      renderedWords: data.textContext?.wordCount ?? 0,
      schemaVersion: SCAN_SCHEMA_VERSION,
      environment: { ...LOCAL_ENVIRONMENT, chromium: browserVersion },
    };

    if (opts.experimental) {
      result.experimental = evaluateExperimentalWatchlist(
        data.experimentalSignals || {},
        data.textContext || {}
      );
    }

    // Multi-axis: attach per-axis summaries + a unified score when >1 axis asked.
    if (reqAxes.length > 1 || reqAxes.includes('copy')) {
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
      if (reqAxes.includes('copy')) {
        axes.copy = scoreCopy(data.textContext || {});
      }
      if (reqAxes.includes('craft') && data.craftSignals) {
        data.craftSignals.mobile_reflow_failure = await measureMobileReflowOnPage(page);
        axes.craft = scoreCraft(
          data.craftSignals,
          opts.a11y ? { enableAxe: true, axeResults } : {}
        );
        result.craft = axes.craft;
      }
      result.axes = axes;
      const summaries = {};
      for (const a of reqAxes) {
        if (a === 'craft') continue;
        if (axes[a]) summaries[a] = axes[a];
      }
      Object.assign(result, combineAxes(summaries));
    }

    // System axis: opts.designMd carries the raw DESIGN.md text (the caller
    // handles loading from file/URL). Scored Node-side against the observed
    // fonts/colors/radii. Reported separately from the slop score — it measures
    // alignment with the site's OWN system (higher is better), not slop.
    if (opts.designMd) {
      const parsedDesign = parseDesignMd(opts.designMd);
      result.system = scoreSystemCompliance(parsedDesign, data.systemContext);
      if (parsedDesign) {
        Object.assign(result, applyDeclaredDesignWaivers(result, parsedDesign));
        if (result.axes && result.axes.design) {
          result.axes.design = {
            ...result.axes.design,
            score: result.score,
            tier: result.tier,
            grade: result.grade,
            patternsFlagged: result.patternsFlagged,
            patterns: result.patterns,
          };
          const summaries: Record<string, any> = {};
          for (const [k, v] of Object.entries(result.axes)) {
            if (k !== 'craft' && v) summaries[k] = v;
          }
          Object.assign(result, combineAxes(summaries));
        }
      }
    }
    if (opts.a11y) {
      result.a11y = { axe: formatAxeReport(axeResults, { enabled: true }) };
    }
    if (shouldIncludeSystem(opts) && data.systemContext) {
      result.systemContext = data.systemContext;
    }
    // fullScore is the unfiltered design score. It is not rawScore (that field
    // is the pre-waiver score) and it is omitted when the preset is already full.
    if (preset !== 'full') {
      result.fullScore = scorePatterns(patterns).score;
      const coverageAxes = [...reqAxes];
      if (opts.designMd) coverageAxes.push('system');
      const coverage = presetCoverage(preset, coverageAxes);
      if (coverage.warning) {
        result.presetWarning = coverage.warning;
        result.presetNotApplied = coverage.notApplied;
      }
    }

    const allowInlineIgnores = Boolean(opts.allowInlineIgnores) && !opts.noInlineIgnores;
    if (
      opts.config ||
      (opts.only && opts.only.length > 0) ||
      (opts.skip && opts.skip.length > 0) ||
      opts.noInlineIgnores ||
      (allowInlineIgnores && Array.isArray(data.inlineWaivers) && data.inlineWaivers.length > 0)
    ) {
      result = applyConfigAndInlineWaivers(result, {
        config: opts.config || null,
        inlineWaivers: data.inlineWaivers || [],
        noInlineIgnores: Boolean(opts.noInlineIgnores),
        allowInlineIgnores,
        only: opts.only,
        skip: opts.skip,
      });
    }

    if (opts.screenshot) {
      const buf = (await withTimeout(
        page.screenshot({ fullPage: false }),
        postNavTimeoutMs,
        'screenshot'
      )) as Buffer;
      result.screenshot = buf.toString('base64');
    }

    // #208: --annotate-screenshot <file> injects bounding-box overlays ONLY AFTER
    // all measurements and base64 screenshots are complete so it never contaminates DOM metrics.
    if (opts.annotateScreenshot) {
      const boxes: Array<{
        label: string;
        rect: { x: number; y: number; width: number; height: number };
      }> = [];
      for (const p of result.patterns || []) {
        if (!p.triggered || p.waived || !Array.isArray(p.locations)) continue;
        for (const loc of p.locations) {
          if (loc && loc.rect && loc.rect.width > 0 && loc.rect.height > 0) {
            boxes.push({
              label: `${p.id} (+${p.weight})`,
              rect: loc.rect,
            });
          }
        }
      }
      if (result.system && Array.isArray(result.system.drift)) {
        for (const d of result.system.drift) {
          if (!Array.isArray(d.locations)) continue;
          for (const loc of d.locations) {
            if (loc && loc.rect && loc.rect.width > 0 && loc.rect.height > 0) {
              boxes.push({
                label: `drift:${d.id}`,
                rect: loc.rect,
              });
            }
          }
        }
      }
      await page.evaluate((items) => {
        const root = document.createElement('div');
        root.setAttribute('data-slop-annotation-overlay', 'true');
        root.style.cssText =
          'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
        for (const item of items) {
          const box = document.createElement('div');
          box.style.cssText = `position:fixed;left:${item.rect.x}px;top:${item.rect.y}px;width:${item.rect.width}px;height:${item.rect.height}px;border:2px solid #ef4444;background:rgba(239,68,68,0.08);box-sizing:border-box;`;
          const tag = document.createElement('span');
          tag.textContent = item.label;
          tag.style.cssText =
            'position:absolute;left:0;top:0;background:#ef4444;color:#0a0a0a;font:700 10px/1.2 monospace;padding:2px 4px;white-space:nowrap;';
          box.appendChild(tag);
          root.appendChild(box);
        }
        document.body.appendChild(root);
      }, boxes);
      await page.screenshot({ path: opts.annotateScreenshot, fullPage: false });
      result.annotatedScreenshotPath = opts.annotateScreenshot;
      process.stderr.write(
        `slop-detect: wrote annotated screenshot to ${opts.annotateScreenshot}. Warning: screenshots may contain rendered page content or personal data — review before committing to public artifacts.\n`
      );
    }
  } finally {
    await browser.close();
  }
  return result;
}
