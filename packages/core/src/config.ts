// Configuration, assertion matrix, --only/--skip filters, and inline DOM waivers (#207).
//
// Models Lighthouse CI's assertion grammar (`off` | `warn` | `error` | `[level, { maxScore, minScore, reason }]`
// + `assertMatrix` URL routing), axe-core's `runOnly` (`--only` / `--skip` by ID or axis tag),
// and Impeccable-style inline `data-slop-ignore="<id>: <reason>"` waivers.

import { scorePatterns } from './design-score.js';
import { gradeForScore, verdictFor } from './verdict.js';

export type AssertionLevel = 'off' | 'warn' | 'error';

export interface AssertionOptions {
  maxScore?: number;
  minScore?: number;
  reason?: string;
}

export type RawAssertionSpec = AssertionLevel | [AssertionLevel, AssertionOptions?];

export interface NormalizedAssertion {
  level: AssertionLevel;
  maxScore?: number;
  minScore?: number;
  reason: string;
}

export interface SlopRcMatrixEntry {
  matching: string;
  preset?: string;
  assertions?: Record<string, RawAssertionSpec>;
  waivers?: Record<string, string | { reason?: string }>;
}

export interface SlopRcConfig {
  preset?: string;
  assertions?: Record<string, RawAssertionSpec>;
  waivers?: Record<string, string | { reason?: string }>;
  assertMatrix?: SlopRcMatrixEntry[];
}

export interface InlineWaiver {
  id: string;
  reason: string;
  source: 'inline';
  selector?: string;
}

export function normalizeAssertionSpec(
  spec: RawAssertionSpec | undefined
): NormalizedAssertion | null {
  if (!spec) return null;
  if (typeof spec === 'string') {
    if (spec !== 'off' && spec !== 'warn' && spec !== 'error') {
      throw new Error(`Invalid assertion level: ${spec}`);
    }
    return { level: spec, reason: '' };
  }
  if (Array.isArray(spec) && spec.length >= 1) {
    const [level, opts] = spec;
    if (level !== 'off' && level !== 'warn' && level !== 'error') {
      throw new Error(`Invalid assertion level: ${String(level)}`);
    }
    return {
      level,
      maxScore: typeof opts?.maxScore === 'number' ? opts.maxScore : undefined,
      minScore: typeof opts?.minScore === 'number' ? opts.minScore : undefined,
      reason: typeof opts?.reason === 'string' ? opts.reason : '',
    };
  }
  throw new Error(`Invalid assertion specification: ${JSON.stringify(spec)}`);
}

export function parseSlopRc(
  raw: string | Record<string, any> | null | undefined
): SlopRcConfig | null {
  if (!raw) return null;
  const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('.sloprc.json must be a JSON object');
  }
  // Validate top-level assertions
  if (obj.assertions && typeof obj.assertions === 'object') {
    for (const [, spec] of Object.entries(obj.assertions)) {
      normalizeAssertionSpec(spec as RawAssertionSpec);
    }
  }
  if (Array.isArray(obj.assertMatrix)) {
    for (const entry of obj.assertMatrix) {
      if (!entry || typeof entry.matching !== 'string') {
        throw new Error(
          'Each assertMatrix entry in .sloprc.json requires a string "matching" pattern'
        );
      }
      if (entry.assertions && typeof entry.assertions === 'object') {
        for (const [, spec] of Object.entries(entry.assertions)) {
          normalizeAssertionSpec(spec as RawAssertionSpec);
        }
      }
    }
  }
  return obj as SlopRcConfig;
}

function matchesGlob(str: string, pattern: string): boolean {
  if (!pattern || pattern.length > 256) return false;
  // Convert glob wildcards safely (anchored, linear-time DP, zero ReDoS).
  // Supports `*` (any sequence) and `?` (single char).
  let si = 0;
  let pi = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (si < str.length) {
    if (pi < pattern.length && (pattern[pi] === '?' || pattern[pi] === str[si])) {
      si++;
      pi++;
    } else if (pi < pattern.length && pattern[pi] === '*') {
      starIdx = pi;
      matchIdx = si;
      pi++;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx++;
      si = matchIdx;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === '*') pi++;
  return pi === pattern.length;
}

function matchesUrlPattern(url: string, pattern: string): boolean {
  if (!pattern || typeof pattern !== 'string' || pattern.length > 256) return false;
  const trimmed = pattern.trim();
  if (!trimmed) return false;

  // For full http(s) patterns, match origin and pathname separately so
  // `https://example.com/*` can never match `https://example.com.evil.com/`.
  if (/^https?:\/\//i.test(trimmed)) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return false;
    }
    const schemeEnd = trimmed.indexOf('://') + 3;
    const slashIdx = trimmed.indexOf('/', schemeEnd);
    const patOrigin = (slashIdx === -1 ? trimmed : trimmed.slice(0, slashIdx)).toLowerCase();
    const patPath = slashIdx === -1 ? '/*' : trimmed.slice(slashIdx);
    const actualOrigin = parsedUrl.origin.toLowerCase();
    if (!matchesGlob(actualOrigin, patOrigin)) return false;
    // Prevent a trailing `*` in a host-only pattern like `https://example.com*` from matching `.evil.com`
    if (!patOrigin.includes('*') && actualOrigin !== patOrigin) return false;
    const actualPath = `${parsedUrl.pathname}${parsedUrl.search}`;
    return matchesGlob(actualPath, patPath) || matchesGlob(parsedUrl.pathname, patPath);
  }

  // Path-only patterns match against pathname (or raw URL if not parseable).
  try {
    const parsedUrl = new URL(url);
    if (trimmed.startsWith('/')) {
      return (
        matchesGlob(parsedUrl.pathname, trimmed) ||
        matchesGlob(`${parsedUrl.pathname}${parsedUrl.search}`, trimmed)
      );
    }
  } catch {
    // fall through to raw anchored glob
  }
  return matchesGlob(url, trimmed);
}

export function resolveSlopConfigForUrl(
  config: SlopRcConfig | null | undefined,
  url: string
): {
  preset?: string;
  assertions: Record<string, NormalizedAssertion>;
  waivers: Record<string, string>;
} {
  const assertions: Record<string, NormalizedAssertion> = {};
  const waivers: Record<string, string> = {};
  let preset = config?.preset;

  const applyLayer = (
    layerAssertions?: Record<string, RawAssertionSpec>,
    layerWaivers?: Record<string, string | { reason?: string }>
  ) => {
    if (layerAssertions && typeof layerAssertions === 'object') {
      for (const [k, rawSpec] of Object.entries(layerAssertions)) {
        const norm = normalizeAssertionSpec(rawSpec);
        if (norm) {
          assertions[k] = norm;
          if (norm.level === 'off') {
            waivers[k] = norm.reason || 'disabled via .sloprc.json assertions';
          }
        }
      }
    }
    if (layerWaivers && typeof layerWaivers === 'object') {
      for (const [k, rawReason] of Object.entries(layerWaivers)) {
        const reason =
          typeof rawReason === 'string'
            ? rawReason
            : typeof rawReason?.reason === 'string'
              ? rawReason.reason
              : 'waived via .sloprc.json';
        waivers[k] = reason;
      }
    }
  };

  if (config) {
    applyLayer(config.assertions, config.waivers);
    if (Array.isArray(config.assertMatrix)) {
      for (const entry of config.assertMatrix) {
        if (matchesUrlPattern(url || '', entry.matching)) {
          if (entry.preset) preset = entry.preset;
          applyLayer(entry.assertions, entry.waivers);
        }
      }
    }
  }

  return { preset, assertions, waivers };
}

export function parseOnlySkipList(raw: string | string[] | null | undefined): string[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  return arr.map((s) => String(s).trim()).filter(Boolean);
}

const AXIS_TAGS = new Set(['design', 'copy', 'aeo', 'craft', 'system', 'provenance']);

export function shouldRunPatternOrAxis(
  id: string,
  axis: string,
  opts: { only?: string | string[] | null; skip?: string | string[] | null } = {}
): boolean {
  const onlyList = parseOnlySkipList(opts.only);
  const skipList = parseOnlySkipList(opts.skip);

  if (skipList.includes(id) || skipList.includes(axis)) {
    return false;
  }
  if (onlyList.length > 0) {
    const hasAxisFilter = onlyList.some((x) => AXIS_TAGS.has(x));
    const hasIdFilter = onlyList.some((x) => !AXIS_TAGS.has(x));
    if (hasAxisFilter && !onlyList.includes(axis) && !onlyList.includes(id)) {
      return false;
    }
    if (hasIdFilter && !onlyList.includes(id) && !onlyList.includes(axis)) {
      return false;
    }
  }
  return true;
}

// Page-side inline waiver extractor (serialized into buildPageScript).
export function extractInlineWaivers(): InlineWaiver[] {
  const out: InlineWaiver[] = [];
  const seen = new Set<string>();
  const add = (id: string, reason: string, selector?: string) => {
    const cleanId = String(id || '').trim();
    if (!cleanId) return;
    const key = `${cleanId}::${reason || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      id: cleanId,
      reason: String(reason || '').trim() || 'inline data-slop-ignore waiver',
      source: 'inline',
      ...(selector ? { selector } : {}),
    });
  };

  if (typeof document === 'undefined' || !document.querySelectorAll) return out;

  for (const el of Array.from(document.querySelectorAll('[data-slop-ignore]'))) {
    const rawAttr = el.getAttribute('data-slop-ignore') || '';
    const explicitReason = el.getAttribute('data-slop-reason') || '';
    const tag = el.tagName ? el.tagName.toLowerCase() : 'div';
    const sel = el.id ? `${tag}#${el.id}` : tag;
    for (const chunk of rawAttr.split(',')) {
      const trimmed = chunk.trim();
      if (!trimmed) continue;
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx !== -1) {
        const id = trimmed.slice(0, colonIdx).trim();
        const reason = trimmed.slice(colonIdx + 1).trim() || explicitReason;
        add(id, reason, sel);
      } else {
        add(trimmed, explicitReason, sel);
      }
    }
  }

  // Also scan HTML comments for <!-- slop-ignore <id>: <reason> --> or <!-- slop-detect-ignore <id>: <reason> -->
  try {
    const walker = document.createTreeWalker(document, 128 /* NodeFilter.SHOW_COMMENT */);
    let node: any;
    while ((node = walker.nextNode())) {
      const text = String(node.nodeValue || '').trim();
      const m = text.match(
        /^slop(?:-detect)?-(?:ignore|disable)\s+([a-z0-9_.,\s-]+?)(?::\s*(.+))?$/i
      );
      if (m) {
        const ids = m[1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const reason = (m[2] || '').trim() || 'inline comment waiver';
        for (const id of ids) add(id, reason);
      }
    }
  } catch {
    // ignore comment walker errors in synthetic DOMs
  }

  return out;
}

export function applyConfigAndInlineWaivers(
  result: any,
  opts: {
    config?: SlopRcConfig | null;
    inlineWaivers?: InlineWaiver[] | null;
    /** Opt-in flag to honor HTML `data-slop-ignore` / `<!-- slop-ignore -->` waivers (#379). Default: false. */
    allowInlineIgnores?: boolean;
    /** Explicit opt-out alias; takes precedence over `allowInlineIgnores`. */
    noInlineIgnores?: boolean;
    only?: string | string[] | null;
    skip?: string | string[] | null;
  } = {}
) {
  if (!result || typeof result !== 'object') return result;

  const inlineAllowed = opts.allowInlineIgnores === true && !opts.noInlineIgnores;
  const rawScore =
    typeof result.rawScore === 'number' && Number.isFinite(result.rawScore)
      ? result.rawScore
      : result.score;
  const resolved = resolveSlopConfigForUrl(opts.config, result.finalUrl || result.url || '');
  const existingWaivers: Array<{ id: string; source: string; reason: string }> = Array.isArray(
    result.waivedPatterns
  )
    ? [...result.waivedPatterns]
    : [];

  const waiverMap = new Map<
    string,
    { id: string; source: 'inline' | 'config' | 'design-md'; reason: string }
  >();
  for (const w of existingWaivers) {
    if (w && w.id) {
      const src = (w.source as 'inline' | 'config' | 'design-md') || 'design-md';
      if (!inlineAllowed && src === 'inline') continue;
      waiverMap.set(w.id, {
        id: w.id,
        source: src,
        reason: w.reason || 'declared in DESIGN.md',
      });
    }
  }

  for (const [id, reason] of Object.entries(resolved.waivers)) {
    if (!waiverMap.has(id)) {
      waiverMap.set(id, { id, source: 'config', reason });
    }
  }
  if (inlineAllowed && Array.isArray(opts.inlineWaivers)) {
    for (const w of opts.inlineWaivers) {
      if (w && w.id && !waiverMap.has(w.id)) {
        waiverMap.set(w.id, {
          id: w.id,
          source: 'inline',
          reason: w.reason || 'inline data-slop-ignore waiver',
        });
      }
    }
  }

  const onlyList = parseOnlySkipList(opts.only);
  const skipList = parseOnlySkipList(opts.skip);
  const hasFilters = onlyList.length > 0 || skipList.length > 0;
  const hasActiveWaivers = waiverMap.size > 0;

  let patterns = Array.isArray(result.patterns) ? [...result.patterns] : [];
  if (hasFilters) {
    patterns = patterns.filter((p) => {
      const pAxis = p.category === 'provenance' ? 'provenance' : 'design';
      return shouldRunPatternOrAxis(p.id, pAxis, { only: onlyList, skip: skipList });
    });
  }

  const triggeredWaived: Array<{ id: string; source: string; reason: string }> = [];
  patterns = patterns.map((p) => {
    // When inline ignores are disabled, un-waive previously inline-waived patterns only
    if (!inlineAllowed && p.waived && p.waiverSource === 'inline') {
      const copy = { ...p, triggered: true };
      delete copy.waived;
      delete copy.waiverReason;
      delete copy.waiverSource;
      return copy;
    }
    const w = hasActiveWaivers ? waiverMap.get(p.id) : undefined;
    if (w && (p.triggered || p.waived)) {
      triggeredWaived.push(w);
      return {
        ...p,
        triggered: false,
        waived: true,
        waiverReason: w.reason,
        waiverSource: w.source,
      };
    }
    return p;
  });

  // Recompute design score if waivers or filters modified the pattern list
  const rescored = scorePatterns(patterns);
  const activeTriggered = patterns.filter((p) => p.triggered && !p.waived);
  const nextResult: any = {
    ...result,
    rawScore,
    score: rescored.score,
    tier: rescored.tier,
    grade: rescored.grade,
    confidence: rescored.confidence,
    patternsFlagged: rescored.patternsFlagged,
    patternsTotal: rescored.patternsTotal,
    patternsScored: rescored.patternsScored,
    reviewCount: rescored.reviewCount,
    adjustments: rescored.adjustments,
    evidence: rescored.evidence,
    verdict: verdictFor(rescored.score, rescored.tier, activeTriggered),
    patterns,
    waivedPatterns: triggeredWaived,
  };

  if (nextResult.axes?.design) {
    nextResult.axes = {
      ...nextResult.axes,
      design: {
        ...nextResult.axes.design,
        score: nextResult.score,
        tier: nextResult.tier,
        grade: nextResult.grade,
        patternsFlagged: nextResult.patternsFlagged,
        patternsTotal: nextResult.patternsTotal,
        patterns,
      },
    };
    const scoredAxes: Array<{ score: number; tier: string }> = [];
    if (typeof nextResult.axes.design?.score === 'number') {
      scoredAxes.push({ score: nextResult.axes.design.score, tier: nextResult.axes.design.tier });
    }
    if (typeof nextResult.axes.copy?.score === 'number') {
      scoredAxes.push({ score: nextResult.axes.copy.score, tier: nextResult.axes.copy.tier });
    }
    if (scoredAxes.length > 0 && typeof nextResult.unifiedScore === 'number') {
      const maxS = Math.max(...scoredAxes.map((a) => a.score));
      const dirty = scoredAxes.filter((a) => (a.tier || 'Clean') !== 'Clean').length;
      const unifiedScore = Math.min(100, maxS + Math.max(0, dirty - 1) * 6);
      nextResult.unifiedScore = unifiedScore;
      nextResult.unifiedTier = unifiedScore >= 28 ? 'Heavy' : unifiedScore >= 10 ? 'Mild' : 'Clean';
      nextResult.unifiedGrade = gradeForScore(unifiedScore);
      nextResult.dirtyAxes = dirty;
    }
  }

  // Evaluate config assertions (levels warn / error, maxScore / minScore)
  const failures: Array<{ key: string; message: string }> = [];
  const warnings: Array<{ key: string; message: string }> = [];
  for (const [key, spec] of Object.entries(resolved.assertions)) {
    if (spec.level === 'off') continue;
    const bucket = spec.level === 'error' ? failures : warnings;

    if (key.startsWith('categories:')) {
      const cat = key.slice('categories:'.length);
      const axisScore =
        cat === 'design'
          ? nextResult.score
          : cat === 'copy'
            ? nextResult.axes?.copy?.score
            : cat === 'aeo'
              ? nextResult.aeo?.score
              : cat === 'system'
                ? nextResult.system?.score
                : cat === 'craft'
                  ? nextResult.craft?.score
                  : undefined;
      if (typeof axisScore === 'number') {
        if (typeof spec.maxScore === 'number' && axisScore > spec.maxScore) {
          bucket.push({
            key,
            message: `${key} score ${axisScore} exceeds maxScore ${spec.maxScore}`,
          });
        }
        if (typeof spec.minScore === 'number' && axisScore < spec.minScore) {
          bucket.push({
            key,
            message: `${key} score ${axisScore} is below minScore ${spec.minScore}`,
          });
        }
      }
      continue;
    }

    const pat = patterns.find((p) => p.id === key);
    if (pat && pat.triggered) {
      bucket.push({
        key,
        message: `Pattern "${key}" triggered (${spec.level})`,
      });
    }
  }

  if (Object.keys(resolved.assertions).length > 0) {
    nextResult.configAssertions = {
      passed: failures.length === 0,
      failures,
      warnings,
    };
  }

  return nextResult;
}
