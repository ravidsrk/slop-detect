// Shared scan-result assembly — pattern rows + error surfacing (DM-1).
// Pure: no browser, no fetch. Both runners call this after page.evaluate.

import { foundText } from './findings.js';
import { PATTERNS } from './patterns.js';
import { plainName } from './plain-words.js';

export interface PatternSignal {
  triggered?: boolean;
  error?: string;
  [key: string]: unknown;
}

export type FindingStatus = 'fail' | 'review' | 'unknown' | 'pass';

export interface PatternLocation {
  selector: string;
  rect: { x: number; y: number; width: number; height: number };
}

export interface AssembledPatternResults {
  patterns: Array<{
    id: string;
    label: string;
    short: string;
    category: string;
    weight: number;
    status: FindingStatus;
    ruleStatus?: string;
    evidenceGrade?: string;
    era?: string;
    modelFamilies?: string[];
    lastValidatedIn?: string;
    likelihoodRatio?: number | null;
    fpRate?: number | null;
    fpRatePre2022?: number | null;
    triggered: boolean;
    locations?: PatternLocation[];
    evidence: PatternSignal;
  }>;
  patternsErrored: number;
}

/** Build per-pattern rows from page-eval signals and count extractor failures. */
export function assemblePatternResults(
  signals: Record<string, PatternSignal> = {}
): AssembledPatternResults {
  let patternsErrored = 0;
  const patterns = PATTERNS.map((p: any) => {
    const sig = signals[p.id] || { triggered: false };
    if (sig.error) patternsErrored++;
    const triggered = !!sig.triggered;
    const isReviewRule =
      p.weight === 0 ||
      p.status === 'review' ||
      p.status === 'experimental' ||
      p.status === 'retired';
    const status: FindingStatus = sig.error
      ? 'unknown'
      : triggered
        ? isReviewRule
          ? 'review'
          : 'fail'
        : 'pass';
    const found = triggered ? foundText({ id: p.id, evidence: sig }) : null;
    return {
      id: p.id,
      name: plainName(p),
      label: p.label,
      short: p.short,
      category: p.category,
      weight: p.weight,
      status,
      ruleStatus: p.status || 'active',
      evidenceGrade: p.evidenceGrade ?? null,
      era: p.era ?? null,
      modelFamilies: p.modelFamilies ?? [],
      lastValidatedIn: p.lastValidatedIn ?? null,
      likelihoodRatio: p.likelihoodRatio ?? null,
      fpRate: p.fpRate ?? null,
      fpRatePre2022: p.fpRatePre2022 ?? null,
      triggered,
      ...(found ? { found } : {}),
      ...(Array.isArray(sig.locations)
        ? { locations: (sig.locations as PatternLocation[]).slice(0, 5) }
        : triggered
          ? { locations: [] }
          : {}),
      evidence: sig,
    };
  });
  return { patterns, patternsErrored };
}
