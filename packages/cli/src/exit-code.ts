// Exit codes for a scan run. See schemas/README.md.
// 0 — every page produced a score. A Heavy score stays 0 unless --fail-on
//     or --fail-under asked for a gate.
// 1 — a scored page is over that gate.
// 2 — the scan could not run (blocked, navigation error, empty page, bad
//     invocation). Never treat this as a clean page.

const TIER_RANK: Record<string, number> = { Clean: 0, Mild: 1, Heavy: 2 };

export interface ScanExitFlags {
  failOn?: string | null;
  failUnderScore?: number | null;
}

export type FailedGate = 'config' | 'drift' | 'tier' | 'score';

// With the writing check on, limits look at design and writing together.
export const gatedTier = (r: any): string => (r.axes?.copy ? r.unifiedTier : r.tier);
export const gatedScore = (r: any): unknown => (r.axes?.copy ? r.unifiedScore : r.score);

// The limits that a scored page is over. None means that it passes.
export function failedGates(r: any, flags: ScanExitFlags = {}): FailedGate[] {
  const out: FailedGate[] = [];
  // Honor .sloprc.json error-level assertions (#379).
  if (r.configAssertions?.passed === false) out.push('config');
  if (flags.failOn === 'Drift') {
    const system = r.system;
    if (
      system &&
      (system.tier === 'Drifting' ||
        system.tier === 'Off-system' ||
        (Array.isArray(system.drift) && system.drift.length > 0))
    ) {
      out.push('drift');
    }
  } else if (flags.failOn) {
    if ((TIER_RANK[gatedTier(r)] ?? 0) >= TIER_RANK[flags.failOn]) out.push('tier');
  }
  if (flags.failUnderScore != null) {
    const score = gatedScore(r);
    if (typeof score !== 'number' || !Number.isFinite(score) || score > flags.failUnderScore) {
      out.push('score');
    }
  }
  return out;
}

export function exitCodeForScanResults(results: any[] | any, flags: ScanExitFlags = {}): 0 | 1 | 2 {
  const list = Array.isArray(results) ? results : [results];
  if (
    list.length === 0 ||
    list.some((r) => !r || r.error || r.blocked || r.runSummary?.ok === false)
  )
    return 2;
  return list.some((r) => failedGates(r, flags).length > 0) ? 1 : 0;
}
