// Page-side script assembler + anti-bot heuristics shared by every runner.
// Pure functions only — no Playwright/Puppeteer/fetch. Callers launch a browser,
// navigate, then evaluate the string returned by buildPageScript().

import { PATTERNS } from './patterns.js';
import { CRAFT_CHECKS } from './craft.js';
import { extractMadeWith } from './calibration.js';
import { createColorHelpers } from './color.js';
import { createVisibilityHelpers } from './visibility.js';
import {
  isSlopFont,
  isAccentSerif,
  resolveRenderedFont,
  SLOP_FONT_PREFIXES,
  PRIMARY_SLOP_FONT_PREFIXES,
  SECONDARY_SLOP_FONT_PREFIXES,
  ACCENT_SERIF_PREFIXES,
} from './fonts.js';
import { extractTextContext } from './text.js';
import { extractSystemContext } from './system.js';
import { extractInlineWaivers } from './config.js';
import { EXPERIMENTAL_DESIGN_WATCHLIST } from './experimental.js';

export interface PageScriptData {
  title?: string;
  h1Text?: string;
  visibleCount?: number;
  signals?: Record<string, { triggered?: boolean; error?: string; [key: string]: unknown }>;
  craftSignals?: Record<string, { triggered?: boolean; error?: string; [key: string]: unknown }>;
  experimentalSignals?: Record<
    string,
    { triggered?: boolean; error?: string; [key: string]: unknown }
  >;
  inlineWaivers?: Array<{ id: string; reason: string; source: 'inline'; selector?: string }>;
  madeWith?: unknown;
  url?: string;
}

export interface BlockedResult {
  code: string;
  reason: string;
  hint: string;
}

export interface BuildPageScriptOptions {
  includeSystem?: boolean;
  includeExperimental?: boolean;
  experimental?: boolean;
  /** Pattern subset to extract (defaults to every built-in pattern). */
  patterns?: Array<{ id: string; extract: (ctx: any) => unknown }>;
}

/** Runner context passed alongside page data. */
export interface DetectBlockedContext {
  url?: string;
  finalUrl?: string;
  /** Number of patterns the page script extracted (default: full catalogue). */
  extractedPatterns?: number;
}

// ── Anti-bot / dead-page heuristics ─────────────────────────────────────────
// People read `reason` and `hint` on the site, in the terminal and in chats, so both are
// plain sentences. crates/slop-core has the same ones.
const LET_US_IN =
  'If it is your site, let our browser through (see slop-detect.com/bot) or scan a preview without that check.';

// Reconciled from apps/web/functions/api/scan.ts (web copy): fuller comments,
// patternsWithEvidence computed before empty-page check, richer user hints.
export function detectBlocked(
  data: PageScriptData | null | undefined,
  _ctx?: DetectBlockedContext
): BlockedResult | null {
  const title = (data?.title || '').trim();
  const h1 = (data?.h1Text || '').trim();
  const visibleCount = data?.visibleCount || 0;
  const signals = data?.signals || {};
  // Count how many patterns returned ANY non-empty evidence — proxy
  // for "did the page actually render meaningful DOM?".
  const patternsWithEvidence = Object.values(signals).filter((s) => {
    if (!s || typeof s !== 'object') return false;
    const keys = Object.keys(s).filter((k) => k !== 'triggered' && k !== 'error');
    return keys.length > 0;
  }).length;

  // Cloudflare's interstitial keeps an empty <title> long enough that we
  // sometimes capture it, but more commonly the title is "Just a moment...".
  const cfMarkers = [
    'Just a moment...',
    'Attention Required! | Cloudflare',
    'Please Wait... | Cloudflare',
    'Access denied | Cloudflare',
    'Sorry, you have been blocked',
  ];
  if (cfMarkers.some((m) => title.includes(m))) {
    return {
      code: 'cloudflare_challenge',
      reason: 'The site answered with a Cloudflare bot challenge instead of the page.',
      hint: LET_US_IN,
    };
  }

  // Other anti-bot vendors
  if (/access denied|forbidden|akamai/i.test(title) && visibleCount < 20) {
    return {
      code: 'access_blocked',
      reason: `The site refused to show the page. It answered "${title.slice(0, 80)}".`,
      hint: LET_US_IN,
    };
  }

  // Empty / dead page (no title, no h1, no visible content) — usually means
  // the page never finished rendering inside the headless runtime, OR the site
  // is gating content behind a JS auth wall. ChatGPT/Cursor/etc do this.
  const noContent = !title && !h1;
  const thinDom = visibleCount < 10;
  // Evidence floor: 4 for full-catalogue runners. A caller that extracted only a
  // small subset (e.g. the 3-pattern `minimal` preset) passes how many patterns
  // it extracted so the floor never exceeds what the page could have produced.
  const extracted = _ctx?.extractedPatterns;
  const minEvidence = typeof extracted === 'number' && extracted > 0 ? Math.min(4, extracted) : 4;
  const thinSignals = patternsWithEvidence < minEvidence;
  if (noContent || thinDom || thinSignals) {
    // Three honest variants of "cannot judge": nothing rendered; a titled
    // page too thin to judge (example.com: title + H1, 4 visible elements);
    // or a dense page the fingerprint couldn't characterize (plenty of DOM,
    // too few pattern signals). Never claim "sparse" when the DOM is dense.
    const reason = noContent
      ? 'The page came back empty (no title, no H1, nothing to see).'
      : thinDom
        ? 'There is too little content on that page to judge.'
        : 'The page loaded, but our rules could not characterize it. Too few of them found something to measure.';
    return {
      code: 'empty_page',
      reason,
      hint: 'It may need a sign-in, or draw its content with scripts that did not run. Try a public page, such as the home page.',
    };
  }

  return null;
}

// ── Page-side script assembler ──────────────────────────────────────────────
// Serialized extractors reference esbuild's __name helper under whatever
// deduplicated name the bundler chose (__name in the production bundle,
// __name2 in `wrangler pages dev`, ...), so the polyfill names are derived
// from the serialized source — never hardcoded (T-40).
export function esbuildNamePolyfills(serialized: string): string {
  const helpers = [...new Set(serialized.match(/\b__name\d*\b/g) ?? [])];
  return helpers.map((h) => `const ${h} = (fn) => fn;`).join('\n    ');
}

export const DESKTOP_SCAN_VIEWPORT = { width: 1280, height: 800 };
export const MOBILE_REFLOW_VIEWPORT = { width: 390, height: 800 };

export function buildMobileReflowScript(): string {
  const check = CRAFT_CHECKS.find((c) => c.id === 'mobile_reflow_failure');
  const extract = check
    ? check.extract.toString()
    : '() => ({ status: "unknown", triggered: false })';
  const serialized = [
    createColorHelpers.toString(),
    createVisibilityHelpers.toString(),
    extract,
  ].join('\n');
  const polyfills = esbuildNamePolyfills(serialized);
  return `(() => {
    ${polyfills}
    ${createColorHelpers.toString()}
    ${createVisibilityHelpers.toString()}
    const colorHelpers = createColorHelpers();
    const visHelpers = createVisibilityHelpers();
    const visible = visHelpers.getVisible(document.body, 4000);
    const ctx = { visible, parseColor: colorHelpers.parseColor };
    try {
      return (${extract})(ctx);
    } catch (e) {
      return { status: 'unknown', triggered: false, error: e && e.message ? e.message : 'mobile reflow failed' };
    }
  })()`;
}

export async function measureMobileReflowOnPage(page: any): Promise<any> {
  const unknown = (error: string) => ({ status: 'unknown' as const, triggered: false, error });
  const resize = async (width: number, height: number) => {
    if (page && typeof page.setViewportSize === 'function') {
      await page.setViewportSize({ width, height });
      return;
    }
    if (page && typeof page.setViewport === 'function') {
      await page.setViewport({ width, height });
      return;
    }
    throw new Error('viewport resize is not available');
  };
  let measured: any = unknown('mobile reflow did not run');
  let gotValidMeasurement = false;
  try {
    await resize(MOBILE_REFLOW_VIEWPORT.width, MOBILE_REFLOW_VIEWPORT.height);
    if (!page || typeof page.evaluate !== 'function') {
      measured = unknown('mobile reflow could not evaluate');
    } else {
      // Wait for media-query/layout settle after viewport resize
      try {
        await page.evaluate(
          'new Promise((r) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => requestAnimationFrame(r)) : setTimeout(r, 16)))'
        );
      } catch {
        // non-fatal on minimal mocks
      }
      const result = await page.evaluate(buildMobileReflowScript());
      if (!result || result.error || result.status === 'unknown') {
        measured = {
          status: 'unknown',
          triggered: false,
          error: result?.error || result?.reason || 'mobile reflow could not run',
        };
      } else {
        measured = result;
        gotValidMeasurement = true;
      }
    }
  } catch (e: any) {
    measured = unknown(e?.message || 'mobile reflow could not run');
  } finally {
    try {
      await resize(DESKTOP_SCAN_VIEWPORT.width, DESKTOP_SCAN_VIEWPORT.height);
    } catch (e: any) {
      if (!gotValidMeasurement) {
        measured = unknown(e?.message || 'desktop viewport could not be restored');
      }
    }
  }
  return measured;
}

export function buildPageScript(opts: BuildPageScriptOptions = {}): string {
  const patternList = Array.isArray(opts.patterns) ? opts.patterns : PATTERNS;
  const runExperimental = Boolean(opts.includeExperimental || opts.experimental);
  const patternCalls = patternList
    .map(
      (p) => `
    try {
      signals[${JSON.stringify(p.id)}] = (${p.extract.toString()})(ctx);
    } catch (e) {
      signals[${JSON.stringify(p.id)}] = { triggered: false, error: e.message };
    }`
    )
    .join('\n');

  const craftCalls = CRAFT_CHECKS.map(
    (c) => `
    try {
      craftSignals[${JSON.stringify(c.id)}] = (${c.extract.toString()})(ctx);
    } catch (e) {
      craftSignals[${JSON.stringify(c.id)}] = { triggered: false, error: e.message };
    }`
  ).join('\n');

  const experimentalCalls = runExperimental
    ? EXPERIMENTAL_DESIGN_WATCHLIST.map(
        (w) => `
    try {
      experimentalSignals[${JSON.stringify(w.id)}] = (${w.extract!.toString()})(ctx);
    } catch (e) {
      experimentalSignals[${JSON.stringify(w.id)}] = { triggered: false, error: e.message };
    }`
      ).join('\n')
    : '';

  const serialized = [
    patternCalls,
    craftCalls,
    experimentalCalls,
    createColorHelpers.toString(),
    createVisibilityHelpers.toString(),
    isSlopFont.toString(),
    isAccentSerif.toString(),
    resolveRenderedFont.toString(),
    extractMadeWith.toString(),
    extractTextContext.toString(),
    extractInlineWaivers.toString(),
    opts.includeSystem ? extractSystemContext.toString() : '',
  ].join('\n');
  const polyfills = esbuildNamePolyfills(serialized);

  return `(() => {
    // Polyfill esbuild's name helpers (identity: page-side .name is unused).
    // NOTE: this wrapper must never spell the helper's identifier
    // (double underscore + "name") — the test requires each spelling declared.
    ${polyfills}
    ${createColorHelpers.toString()}
    ${createVisibilityHelpers.toString()}
    ${isSlopFont.toString()}
    ${isAccentSerif.toString()}
    ${resolveRenderedFont.toString()}
    const SLOP_FONT_PREFIXES = ${JSON.stringify(SLOP_FONT_PREFIXES)};
    const PRIMARY_SLOP_FONT_PREFIXES = ${JSON.stringify(PRIMARY_SLOP_FONT_PREFIXES)};
    const SECONDARY_SLOP_FONT_PREFIXES = ${JSON.stringify(SECONDARY_SLOP_FONT_PREFIXES)};
    const ACCENT_SERIF_PREFIXES = ${JSON.stringify(ACCENT_SERIF_PREFIXES)};

    const colorHelpers = createColorHelpers();
    const visHelpers = createVisibilityHelpers();
    const visible = visHelpers.getVisible(document.body, 4000);

    let h1 = null;
    for (const el of document.querySelectorAll('h1')) {
      if (visHelpers.isVisible(el)) { h1 = el; break; }
    }

    const cssEsc = (s) => {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(s);
      return String(s).replace(/([^a-zA-Z0-9_-])/g, '\\\\$1');
    };
    const toCssSelector = (el) => {
      if (!el || !el.tagName) return 'body';
      const tag = el.tagName.toLowerCase();
      if (el.id) return tag + '#' + cssEsc(el.id);
      const classes = typeof el.className === 'string'
        ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map(cssEsc)
        : [];
      const base = classes.length ? tag + '.' + classes.join('.') : tag;
      const parent = el.parentElement;
      if (parent && parent.tagName && parent.tagName !== 'BODY' && parent.tagName !== 'HTML') {
        const pTag = parent.tagName.toLowerCase();
        const pPrefix = parent.id ? pTag + '#' + cssEsc(parent.id) + ' > ' : '';
        return pPrefix + base;
      }
      return base;
    };
    const toLoc = (el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return null;
      const r = el.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) return null;
      return {
        selector: toCssSelector(el),
        rect: {
          x: Math.round(r.x ?? r.left ?? 0),
          y: Math.round(r.y ?? r.top ?? 0),
          width: Math.round(r.width),
          height: Math.round(r.height)
        }
      };
    };
    const addLoc = (arr, el, max = 5) => {
      if (!Array.isArray(arr) || arr.length >= max) return;
      const l = toLoc(el);
      if (!l) return;
      if (!arr.some((x) => x.selector === l.selector && x.rect.y === l.rect.y && x.rect.x === l.rect.x)) {
        arr.push(l);
      }
    };

    const ctx = {
      visible, h1, toLoc, addLoc, toCssSelector,
      parseColor: colorHelpers.parseColor,
      parseColorRaw: colorHelpers.parseColorRaw,
      rgbToHsl: colorHelpers.rgbToHsl,
      rgbToOklab: colorHelpers.rgbToOklab,
      rgbToOklch: colorHelpers.rgbToOklch,
      deltaEOklab: colorHelpers.deltaEOklab,
      extractColorStrings: colorHelpers.extractColorStrings,
      extractGradientStops: colorHelpers.extractGradientStops,
      isPurple: colorHelpers.isPurple,
      isDark: colorHelpers.isDark,
      isMidGrey: colorHelpers.isMidGrey,
      isNeutral: colorHelpers.isNeutral,
      relativeLuminance: colorHelpers.relativeLuminance,
      contrastRatio: colorHelpers.contrastRatio,
      apcaContrast: colorHelpers.apcaContrast,
      channelSpread: colorHelpers.channelSpread,
      effectiveBackground: colorHelpers.effectiveBackground,
      isSlopFont, isAccentSerif, resolveRenderedFont,
      SLOP_FONT_PREFIXES, PRIMARY_SLOP_FONT_PREFIXES, SECONDARY_SLOP_FONT_PREFIXES, ACCENT_SERIF_PREFIXES,
      // inHero is consumed by the declarative rules engine for heroOnly specs.
      inHero: visHelpers.inHero
    };

    const signals = Object.create(null);
    ${patternCalls}

    // #208: Normalize real per-pattern DOM locations (never fabricate arbitrary visible[0..4] selectors).
    for (const [pid, sig] of Object.entries(signals)) {
      if (!sig || !sig.triggered) continue;
      if (Array.isArray(sig.locations)) {
        sig.locations = sig.locations.slice(0, 5);
        continue;
      }
      const locs = [];
      if (Array.isArray(sig.nodeIds) && sig.nodeIds.length > 0) {
        for (const nid of sig.nodeIds) {
          try {
            const el = document.querySelector('[data-slop-node-id="' + cssEsc(nid) + '"]');
            const l = toLoc(el);
            if (l) locs.push(l);
          } catch {}
          if (locs.length >= 5) break;
        }
      }
      if (locs.length === 0 && /hero|slop_fonts|gradient_text|mono_heading/.test(pid) && h1) {
        const l = toLoc(h1);
        if (l) locs.push(l);
      }
      sig.locations = locs.slice(0, 5);
    }

    const craftSignals = Object.create(null);
    ${craftCalls}

    const experimentalSignals = Object.create(null);
    ${experimentalCalls}

    const extractInlineWaivers = ${extractInlineWaivers.toString()};
    let inlineWaivers = [];
    try { inlineWaivers = extractInlineWaivers(); } catch (e) { inlineWaivers = []; }

    const extractMadeWith = ${extractMadeWith.toString()};
    let madeWith = null;
    try { madeWith = extractMadeWith(document); } catch (e) { madeWith = { error: e.message }; }

    // Copy axis: extract page text in-DOM (scored caller-side by scoreCopy).
    const extractTextContext = ${extractTextContext.toString()};
    let textContext = null;
    try { textContext = extractTextContext(); } catch (e) { textContext = { error: e.message }; }

    // System axis: observe fonts/colors/radii (scored caller-side).
    let systemContext = null;
    ${
      opts.includeSystem
        ? `
    const extractSystemContext = ${extractSystemContext.toString()};
    try { systemContext = extractSystemContext(); } catch (e) { systemContext = { error: e.message }; }
    `
        : ''
    }

    return {
      title: document.title,
      url: location.href,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      docHeight: document.documentElement.scrollHeight,
      h1Text: h1 ? h1.textContent.trim().slice(0, 120) : null,
      h1Font: h1 ? getComputedStyle(h1).fontFamily : null,
      visibleCount: visible.length,
      signals,
      craftSignals,
      experimentalSignals,
      inlineWaivers,
      madeWith,
      textContext,
      systemContext
    };
  })();`.replace(/[ \t]+$/gm, '');
}
