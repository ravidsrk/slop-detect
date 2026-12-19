/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// Result composite components — the shared body of the Result screen.
//
// The /score/:domain hub (task 03) is the canonical caller; the /r/:id permalink
// (task 04) and the printable /report/:domain (task 05) compose the SAME pieces so
// the three surfaces render one Result. Everything here is driven by the persisted
// "slim" scan record (see _data.ts > slimResult) joined to the engine's STATIC
// metadata (PATTERNS / FIXES / AEO_CHECKS): the slim keeps triggered patterns as
// { id, label, short, weight } but drops per-pattern evidence and the full pattern
// list, so the category bars, breakdown, radar, and fix cards are RECONSTRUCTED by
// joining the triggered ids back to the engine — never fabricated. Where a datum
// genuinely isn't persisted (per-scan AEO pass/fail, same-category neighbours), the
// dogfood rule wins: show the checklist or omit the chart, don't invent a number.
//
// Tokens come from _brand.ts (BRAND_CSS) and the shared shell from _ui.tsx; color
// is resolved through _theme.ts so every tier/grade hue has one source. Pages embed
// RESULT_CSS alongside BRAND_CSS + UI_CSS. This file imports the foundation but does
// not edit it (foundation acceptance gate).

import {
  PATTERNS,
  FIXES,
  AEO_CHECKS,
  sanitizeUntrustedScalar,
  shellQuoteArg,
  UNTRUSTED_DATA_PREAMBLE,
  wrapUntrustedData,
} from '@slop-detect/core';
import { categoryCleanFractions } from './_data.js';
import { jsonForScript } from './_render.js';
import { tierFill, tierText, tierPillBg, systemAxisColor } from './_theme.js';
import { LetterAvatar, ScoreTierBadge, LiveBadge, Button, SectionLedger } from './_ui.js';

// ── category taxonomy ─────────────────────────────────────────────────────────
// The five overview bars map the engine's pattern categories to the design's
// display names (design "Category overview bars" / Result inventory section 4).
const CATS = [
  { key: 'fonts', label: 'Type' },
  { key: 'colors', label: 'Color' },
  { key: 'layout', label: 'Layout' },
  { key: 'css', label: 'Effects' },
  { key: 'images', label: 'Imagery' },
];

const CALIBRATION_URL = 'https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md';

// Precompute, once, the maximum slop weight each category can contribute and an
// id → pattern lookup, so the view-model join is O(triggered).
const CAT_MAX: Record<string, number> = {};
for (const p of PATTERNS as any[]) CAT_MAX[p.category] = (CAT_MAX[p.category] || 0) + p.weight;
const PATTERN_BY_ID = new Map((PATTERNS as any[]).map((p) => [p.id, p]));

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const firstSentence = (s: string) => {
  const t = String(s || '').trim();
  if (!t) return '';
  const m = t.match(/^.*?[.!?](?:\s|$)/);
  return (m ? m[0] : t).trim();
};

// ── view-model ──────────────────────────────────────────────────────────────
// Pure: turn a slim record into everything the components render. Exported so the
// permalink/report pages (and tests) can build the same model.
export function buildResultView(slim: any) {
  const triggered = (slim?.triggered || []).filter(Boolean);
  const cleanFracs = categoryCleanFractions(slim);

  // Per-category rollup, in the fixed display order.
  const categories = CATS.map((c) => {
    const hits = triggered.filter((t: any) => PATTERN_BY_ID.get(t.id)?.category === c.key);
    const weight = hits.reduce((s: number, t: any) => s + (t.weight || 0), 0);
    const max = CAT_MAX[c.key] || 0;
    const ratio = max > 0 ? clamp01(weight / max) : 0;
    const tier = hits.length === 0 ? 'Clean' : ratio >= 0.5 ? 'Heavy' : 'Mild';
    return {
      key: c.key,
      label: c.label,
      flagged: hits.length,
      weight,
      cleanPct: Math.round(cleanFracs[c.key] * 100),
      cleanFraction: cleanFracs[c.key],
      tier,
      patterns: hits
        .slice()
        .sort((a: any, b: any) => (b.weight || 0) - (a.weight || 0))
        .map((t: any) => ({
          id: t.id,
          label: t.label || t.short || t.id,
          short: t.short || '',
          weight: t.weight || 0,
          why: firstSentence(FIXES[t.id]?.problem || ''),
        })),
    };
  });

  // Fix cards: the heaviest design + copy tells that have a remediation recipe.
  const copyTriggered = (slim?.axes?.copy?.triggered || []).filter(Boolean);
  const allTriggered = [...triggered];
  const seenFixIds = new Set(triggered.map((t: any) => t.id));
  for (const ct of copyTriggered) {
    if (ct.id && !seenFixIds.has(ct.id)) {
      seenFixIds.add(ct.id);
      allTriggered.push(ct);
    }
  }
  const fixes = allTriggered
    .filter((t: any) => FIXES[t.id])
    .slice()
    .sort((a: any, b: any) => (b.weight || 0) - (a.weight || 0))
    .map((t: any) => ({
      id: t.id,
      label: t.label || t.short || t.id,
      weight: t.weight || 0,
      why: FIXES[t.id].problem,
      fix: FIXES[t.id].fix,
      rule: FIXES[t.id].rule,
    }));

  const flaggedTotal = slim?.patternsFlagged ?? triggered.length;
  return {
    triggered,
    categories,
    fixes,
    flaggedTotal,
    patternsTotal: slim?.patternsTotal ?? PATTERNS.length,
    // A record that reports flagged patterns but carries no per-pattern list (e.g.
    // a benchmark-corpus fallback) cannot be broken down: rendering its empty list
    // would claim every category is clean. Callers show "unavailable" instead.
    breakdownAvailable: !(flaggedTotal > 0 && triggered.length === 0),
  };
}

// Assemble the copyable fix prompt from the triggered patterns' recipes. Built
// from the persisted ids + FIXES (the engine's buildFixPrompt needs the full
// pattern list + evidence, which the slim record does not keep).
export function assembleFixPrompt(slim: any, view: any) {
  const rawUrl = slim.finalUrl || slim.url || `https://${slim.domain}`;
  const url =
    sanitizeUntrustedScalar(rawUrl, 300) || `https://${sanitizeUntrustedScalar(slim.domain, 120)}`;
  const domain = sanitizeUntrustedScalar(slim.domain, 120);
  const rescanCmd = `npx slop-detect ${shellQuoteArg(url)} --fix`;
  const sysDrift = slim.system?.drift || [];
  if (view.breakdownAvailable === false && !sysDrift.length) {
    if (slim.withheld) {
      return `${domain} has ${view.flaggedTotal} of ${view.patternsTotal} patterns flagged on record (public grade and tier withheld — opt-in required, uncalibrated beta). The per-pattern breakdown for this scan was not saved; rescan ${url} (or run \`${rescanCmd}\`) to get the fix prompt.`;
    }
    return `${domain} scored ${slim.score}/100 (tier ${slim.tier}) on the AI-design-slop detector, flagging ${view.flaggedTotal} of ${view.patternsTotal} patterns. The per-pattern breakdown for this scan was not saved; rescan ${url} (or run \`${rescanCmd}\`) to get the fix prompt.`;
  }
  if (!view.fixes.length && !sysDrift.length) {
    if (slim.withheld) {
      return `${domain} triggered 0 of ${view.patternsTotal} patterns on the AI-design-slop detector (public grade and tier withheld — opt-in required, uncalibrated beta). Nothing to fix on the design axis.`;
    }
    return `${domain} scored ${slim.score}/100 (tier ${slim.tier}) on the AI-design-slop detector and triggered 0 of ${view.patternsTotal} patterns. Nothing to fix on the design axis.`;
  }
  const lines = [
    `# Landing page slop fix prompt`,
    ``,
    UNTRUSTED_DATA_PREAMBLE,
    ``,
    slim.withheld
      ? `Target: ${wrapUntrustedData('url', url)} — triggered ${view.flaggedTotal} of ${view.patternsTotal} patterns on the AI-design-slop detector (public grade and tier withheld — opt-in required, uncalibrated beta). Address each pattern below.`
      : `Target: ${wrapUntrustedData('url', url)} — scored ${slim.score}/100 on the AI-design-slop detector (tier ${slim.tier}), triggering ${view.flaggedTotal} of ${view.patternsTotal} patterns. Reduce the score below 10 (Clean) by addressing each pattern below.`,
  ];
  if (view.fixes.length) {
    lines.push(``, `## Issues to fix (highest weight first)`);
    view.fixes.forEach((f: any, i: number) => {
      const heading = slim.withheld
        ? `### ${i + 1}. ${sanitizeUntrustedScalar(f.label, 120)}`
        : `### ${i + 1}. ${sanitizeUntrustedScalar(f.label, 120)} (+${f.weight})`;
      lines.push(
        ``,
        heading,
        ``,
        `Why this reads as AI-slop: ${f.why}`,
        ``,
        `Fix: ${f.fix}`,
        ``,
        `Hard rule: ${f.rule}`
      );
    });
  }
  if (sysDrift.length) {
    const sysHeading = slim.withheld
      ? `## Design-system drift`
      : `## Design-system drift (${slim.system.score}/100 — ${slim.system.tier})`;
    lines.push(``, sysHeading, ``, `Align the page with its declared DESIGN.md tokens:`);
    sysDrift.forEach((d: any, i: number) => {
      const dLabel = sanitizeUntrustedScalar(d.label || d.id, 120);
      const dMsg = sanitizeUntrustedScalar(d.message || d.id, 240);
      const dHeading = slim.withheld
        ? `### ${i + 1}. ${dLabel}`
        : `### ${i + 1}. ${dLabel} (-${d.weight || 0})`;
      lines.push(``, dHeading, ``, `Drift: ${wrapUntrustedData('drift', dMsg)}`);
    });
  }
  lines.push(
    ``,
    `Do not replace one slop pattern with another. Keep everything not listed above — it already passes.`
  );
  return lines.join('\n');
}

// ── result-level styles ───────────────────────────────────────────────────────
// Light-first; everything references BRAND_CSS tokens. Literal hexes appear only
// for the flat chart fills (rgba tints — never a gradient) the design names.
export const RESULT_CSS = `
  .result{max-width:1040px;margin:0 auto;padding:36px var(--pad-x) 0}
  .result-section{padding:34px 0}
  .result-section + .result-section{border-top:1px solid var(--border-2)}
  .rs-ledger{margin-bottom:16px}

  /* domain header */
  .rh{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
  .rh-id{display:flex;align-items:center;gap:12px;min-width:0}
  .rh-dom{font-family:var(--mono);font-size:20px;color:var(--text);word-break:break-all}
  .rh-scanned{font-family:var(--mono);font-size:12.5px;color:var(--text-4);margin-top:3px}
  .rh-spacer{flex:1}

  /* big score block */
  .bs{display:grid;grid-template-columns:1fr auto;gap:28px 40px;align-items:start;margin-top:8px}
  .bs-num{font-family:var(--serif);font-weight:500;font-size:var(--fs-score);line-height:0.8;letter-spacing:-0.03em;white-space:nowrap}
  .bs-num small{font-family:var(--serif);font-weight:500;font-size:42px;color:var(--text-6);letter-spacing:-0.02em}
  .bs-meta{margin-top:18px}
  .bs-gt{font-family:var(--mono);font-size:13px;color:var(--text-3)}
  .bs-grade{font-weight:700}
  .bs-rank{font-family:var(--mono);font-size:13px;color:var(--text-4);margin-top:4px}
  .bs-rank strong{color:var(--text-3);font-weight:700}
  .bs-verdict{font-family:var(--serif);font-style:italic;font-size:22px;line-height:1.32;color:var(--text-2);margin-top:16px;max-width:34ch}
  .bs-actions{display:flex;flex-direction:column;align-items:flex-end;gap:9px;font-family:var(--mono);font-size:13px}
  .bs-action{color:var(--text-3)}
  .bs-action:hover{color:var(--text)}

  /* category overview bars */
  .cbars{display:grid;grid-template-columns:repeat(5,1fr);gap:14px}
  .cbar-item{display:block;width:100%;text-align:left;background:transparent;border:0;font:inherit;color:inherit;cursor:pointer;padding:6px 8px;border-radius:4px;transition:background var(--t)}
  .cbar-item > span{display:block}
  .cbar-item:hover{background:var(--bg-2)}
  .cbar-track{height:8px;border-radius:4px;background:var(--track);overflow:hidden}
  .cbar-fill{height:100%;border-radius:4px;transition:width 600ms cubic-bezier(.2,.7,.2,1)}
  .cbar-name{font-family:var(--mono);font-size:12.5px;color:var(--text-2);margin-top:9px}
  .cbar-sub{font-family:var(--mono);font-size:12px;color:var(--text-4);margin-top:2px}

  /* expandable breakdown */
  .bd-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px}
  .bd-count{font-family:var(--mono);font-size:13px;color:var(--text-4)}
  .bd{border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--panel)}
  .bd-row + .bd-row{border-top:1px solid var(--border-2)}
  .bd-toggle{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:transparent;border:0;cursor:pointer;padding:15px 18px;font:inherit;color:inherit}
  .bd-caret{font-family:var(--mono);font-size:12px;color:var(--text-4);width:12px;flex:none}
  .bd-cat{font-family:var(--serif);font-size:var(--fs-serif-row);color:var(--text);font-weight:500}
  .bd-pill{font-family:var(--mono);font-size:12px;font-weight:700;padding:2px 9px;border-radius:4px;letter-spacing:0.02em}
  .bd-n{font-family:var(--mono);font-size:12px;color:var(--text-4);margin-left:auto;white-space:nowrap}
  .bd-body{padding:2px 18px 14px 42px;display:none}
  .bd-row[data-open="1"] .bd-body{display:block}
  .bd-pat{display:grid;grid-template-columns:20px 1fr 44px;gap:8px;padding:11px 0;border-top:1px solid var(--row-inner)}
  .bd-pat:first-child{border-top:0}
  .bd-x{color:var(--heavy);font-family:var(--mono)}
  .bd-pl{font-size:15px;font-weight:600;color:var(--text)}
  .bd-ev{font-family:var(--mono);font-size:12px;color:var(--text-5);margin-top:3px}
  .bd-why{font-size:13px;color:var(--text-3);margin-top:4px;line-height:1.5}
  .bd-w{font-family:var(--mono);font-size:13px;font-weight:700;color:var(--heavy-text);text-align:right;white-space:nowrap}
  .bd-clean{padding:13px 18px 15px 42px;font-family:var(--mono);font-size:13px;color:var(--clean-text)}

  /* four-axis strip */
  .axis-note{font-family:var(--mono);font-size:12px;color:var(--text-4);margin-bottom:12px}
  .axes{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
  .axis{border:1px solid var(--border);border-radius:6px;background:var(--panel);padding:15px 16px}
  .axis-k{font-family:var(--mono);font-size:12px;color:var(--text-4)}
  .axis-v{font-family:var(--mono);font-size:17px;font-weight:700;margin-top:8px;font-variant-numeric:tabular-nums}
  .axis-t{font-family:var(--mono);font-size:12px;color:var(--text-4);margin-top:3px}

  /* system + AEO detail cards */
  .sa{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .sa-card{border:1px solid var(--border);border-radius:6px;background:var(--panel);padding:18px 20px}
  .sa-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap}
  .sa-title{font-family:var(--mono);font-size:12.5px;color:var(--text-3)}
  .sa-tier{font-family:var(--mono);font-size:13px;font-weight:700}
  .sa-ok{font-family:var(--mono);font-size:13px;color:var(--clean-text)}
  .sa-absent{font-family:var(--mono);font-size:13px;color:var(--text-4);line-height:1.6}
  .sa-drift{display:flex;gap:9px;padding:7px 0;border-top:1px solid var(--row-inner);font-size:13px;color:var(--text-2);line-height:1.5}
  .sa-drift:first-of-type{border-top:0}
  .sa-tag{font-family:var(--mono);font-size:12px;color:var(--mild-text);flex:none;margin-top:2px}
  .aeo-btn{font-family:var(--mono);font-size:12px;color:var(--text);background:var(--bg-2);border:1px solid var(--border-btn);border-radius:3px;padding:4px 10px;cursor:pointer;transition:var(--t)}
  .aeo-btn:hover{border-color:var(--text);background:var(--text);color:var(--d-text)}
  .aeo-row{display:grid;grid-template-columns:16px 1fr 30px;gap:8px;align-items:baseline;padding:6px 0;border-top:1px solid var(--row-inner)}
  .aeo-row:first-of-type{border-top:0}
  .aeo-mark{font-family:var(--mono);font-size:13px}
  .aeo-label{font-family:var(--mono);font-size:12.5px;color:var(--text-2);line-height:1.4}
  .aeo-detail{display:block;font-family:var(--mono);font-size:12px;color:var(--text-5);margin-top:2px}
  .aeo-w{font-family:var(--mono);font-size:12px;color:var(--text-6);text-align:right}
  .aeo-foot{font-family:var(--mono);font-size:12px;color:var(--text-4);margin-top:11px;line-height:1.5}

  /* competitive analytics */
  .analytics{display:grid;grid-template-columns:1fr 1fr;gap:28px}
  .chart-card{border:1px solid var(--border);border-radius:6px;background:var(--panel);padding:16px 18px}
  .chart-h{font-family:var(--mono);font-size:12px;color:var(--text-4);margin-bottom:10px}
  .chart svg{display:block;width:100%;height:auto}
  .chart-delta{font-family:var(--mono);font-size:12px;margin-top:8px}
  .chart-cap{font-family:var(--mono);font-size:12px;color:var(--text-4);margin-top:8px}
  .chart-cap strong{color:var(--text-2)}
  .chart-legend{display:flex;gap:16px;margin-top:8px;font-family:var(--mono);font-size:12px;color:var(--text-4)}
  .chart-legend-you{font-weight:600}
  .chart-legend-avg{color:var(--text-5)}

  /* category neighbors tile */
  .nb-row{display:grid;grid-template-columns:28px 20px 1fr auto;align-items:center;gap:10px;padding:9px 4px;border-bottom:1px solid var(--row);text-decoration:none;color:inherit}
  .nb-row:hover{background:var(--bg-2)}
  .nb-row:last-child{border-bottom:0}
  .nb-you{background:rgba(31,168,94,0.08)}
  .nb-rank{font-family:var(--mono);font-size:12px;color:var(--text-6);text-align:right}
  .nb-name{font-size:14px;font-weight:600;color:var(--text);line-height:1.2}
  .nb-dom{font-family:var(--mono);font-size:12px;color:var(--text-5);margin-top:1px}
  .nb-score{font-family:var(--mono);font-size:13px;color:var(--text-3);white-space:nowrap}
  .nb-grade{font-weight:700}

  /* fixes panel */
  .fixes{border:1px solid var(--border);border-radius:10px;background:var(--panel);padding:38px 36px}
  .fixes-h{font-family:var(--serif);font-weight:500;font-size:var(--fs-h3);line-height:1.18;letter-spacing:-0.02em;text-align:center;color:var(--text)}
  .fixes-sub{font-family:var(--mono);font-size:13px;color:var(--text-4);text-align:center;margin-top:8px}
  .fix{border:1px solid var(--border-2);border-radius:8px;background:var(--bg);padding:20px 22px;margin-top:18px}
  .fix-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px}
  .fix-label{font-family:var(--mono);font-size:14px;font-weight:600;color:var(--text)}
  .fix-x{color:var(--heavy)}
  .fix-w{font-family:var(--mono);font-size:13px;font-weight:700;color:var(--heavy-text);white-space:nowrap}
  .fix-grid{display:grid;grid-template-columns:46px 1fr;gap:6px 12px}
  .fix-k{font-family:var(--mono);font-size:12px}
  .fix-k.why{color:var(--mild-text)}
  .fix-k.fix{color:var(--clean-text)}
  .fix-k.rule{color:var(--text-4)}
  .fix-v{font-size:13.5px;color:var(--text-2);line-height:1.55}
  .fix-foot{display:flex;flex-direction:column;align-items:center;gap:12px;margin-top:24px}
  .fix-handoff{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
  .fix-cli{font-family:var(--mono);font-size:12.5px;color:var(--text-4)}
  .fixes-clean{text-align:center;font-family:var(--serif);font-style:italic;font-size:18px;color:var(--clean-text);padding:6px 0}

  /* share + embed */
  .se{display:grid;grid-template-columns:1fr 1fr;gap:18px}
  .se-card{border:1px solid var(--border);border-radius:10px;background:var(--panel);padding:24px 26px}
  .se-title{font-family:var(--mono);font-size:12px;color:var(--text-4);margin-bottom:14px}
  .se-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  .se-badge{margin:0 0 14px}
  .se-md{margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center}

  /* claim / listed */
  .claim{border:1px solid var(--border);border-radius:10px;background:var(--panel);padding:24px 26px}
  .claim-h{font-family:var(--serif);font-weight:500;font-size:21px;line-height:1.22;letter-spacing:-0.01em;color:var(--text);margin-bottom:8px}
  .claim p{font-size:14px;color:var(--text-2);line-height:1.6;max-width:62ch}
  .claim a{color:var(--clean-text);text-decoration:underline}
  .claim-form{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
  .claim-form input{flex:1;min-width:220px;background:var(--bg);border:1px solid var(--border-btn);border-radius:3px;color:var(--text);font-family:var(--mono);font-size:14px;padding:11px 14px}
  .claim-msg{margin-top:12px;font-family:var(--mono);font-size:13px;color:var(--text-3);min-height:1.2em}

  /* loading skeleton + error/retry (GAP-FILL states) */
  .rl-dom{display:flex;align-items:center;gap:12px;font-family:var(--mono);font-size:20px;color:var(--text-3)}
  .rl-dot{width:10px;height:10px;border-radius:var(--r-round);background:var(--neutral);flex:none}
  .rl-num{font-family:var(--serif);font-weight:500;font-size:var(--fs-score);line-height:0.8;color:var(--text-6);margin-top:8px}
  .rl-verdict{font-family:var(--serif);font-style:italic;font-size:20px;color:var(--text-4);margin-top:12px}
  .rl-slot{height:8px;border-radius:4px;background:var(--bg-2);margin-top:14px}
  .re{max-width:560px}
  .re-h{font-family:var(--serif);font-weight:500;font-size:var(--fs-display-3);line-height:1.14;letter-spacing:-0.02em;color:var(--text)}
  .re-body{font-size:15px;color:var(--text-2);line-height:1.6;margin:12px 0 22px;max-width:60ch}
  .re-row{display:flex;gap:12px;flex-wrap:wrap}

  /* flash toast (copy/share confirmation) */
  .flash{position:fixed;bottom:26px;left:50%;transform:translateX(-50%);background:var(--text);color:var(--d-text);font-family:var(--mono);font-size:13px;padding:10px 18px;border-radius:4px;opacity:0;transition:opacity var(--t);pointer-events:none;z-index:60}
  .flash.show{opacity:1}

  /* chart draw: only when motion is welcome (GAP-FILL: reduced-motion, design Gaps 7) */
  @media (prefers-reduced-motion: no-preference){
    .chart-draw{stroke-dasharray:1200;stroke-dashoffset:1200;animation:resultDraw 900ms ease forwards}
    @keyframes resultDraw{to{stroke-dashoffset:0}}
  }

  @media (max-width:900px){
    .analytics{grid-template-columns:1fr}
    .axes{grid-template-columns:1fr 1fr}
    .sa{grid-template-columns:1fr}
    .se{grid-template-columns:1fr}
    .bs{grid-template-columns:1fr}
    .bs-actions{align-items:flex-start}
  }
  @media (max-width:640px){
    .result{padding-left:20px;padding-right:20px}
    .cbars{grid-template-columns:repeat(2,1fr)}
    .fixes{padding:26px 20px}
  }
`;

// ── inline progressive-enhancement script ──────────────────────────────────────
// One script for the whole Result: a flash toast, clipboard copy (badge markdown +
// the full fix prompt), share-to-X, the keyboard-operable breakdown toggles
// (aria-expanded), live AEO probe, AI Fix Studio handoff, and the claim form POST.
export function resultScript(opts: {
  shareText: string;
  shareUrl: string;
  fixPrompt?: string;
  badgeMd?: string;
  domain?: string;
  /** The scanned address (finalUrl || url) — the live AEO probe checks THIS page. */
  aeoUrl?: string;
  claim?: boolean;
}) {
  const j = jsonForScript;
  return `(function(){
  var flashEl=document.getElementById('flash');
  function flash(m){if(!flashEl)return;flashEl.textContent=m;flashEl.classList.add('show');setTimeout(function(){flashEl.classList.remove('show')},1700);}
  function copy(text,label,el,done){if(!navigator.clipboard){return;}navigator.clipboard.writeText(text).then(function(){flash('✓ '+label);if(el&&done){var o=el.textContent;el.textContent=done;setTimeout(function(){el.textContent=o},1700);}}).catch(function(){});}

  var SHARE_TEXT=${j(opts.shareText)};
  var SHARE_URL=${j(opts.shareUrl)};
  var DOMAIN=${j(opts.domain || '')};
  var AEO_URL=${j(opts.aeoUrl || (opts.domain ? 'https://' + opts.domain : ''))};
  var sx=document.getElementById('shareX');
  if(sx)sx.addEventListener('click',function(){window.open('https://twitter.com/intent/tweet?text='+encodeURIComponent(SHARE_TEXT)+'&url='+encodeURIComponent(SHARE_URL),'_blank','noopener');});
  var sc=document.getElementById('copyLink');
  if(sc)sc.addEventListener('click',function(){copy(SHARE_URL,'link copied',sc,'link copied ✓');});

  var BADGE_MD=${j(opts.badgeMd || '')};
  var bm=document.getElementById('badgeMd');
  if(bm)bm.addEventListener('click',function(){copy(BADGE_MD,'copied',null);});
  var cb=document.getElementById('copyMd');
  if(cb)cb.addEventListener('click',function(){copy(BADGE_MD,'copied',cb,'copied ✓');});

  var FIX_PROMPT=${j(opts.fixPrompt || '')};
  var cf=document.getElementById('copyFix');
  if(cf)cf.addEventListener('click',function(){copy(FIX_PROMPT,'copied the fix prompt',cf,'copied the fix prompt ✓');});

  var AI_TARGETS={
    chatgpt:{base:'https://chatgpt.com/?q=',blank:'https://chatgpt.com/',label:'ChatGPT'},
    claude:{base:'https://claude.ai/new?q=',blank:'https://claude.ai/new',label:'Claude'},
    cursor:{base:'cursor://anysphere.cursor-deeplink/prompt?text=',blank:'',label:'Cursor'}
  };
  function handoff(key){
    var t=AI_TARGETS[key];if(!t||!FIX_PROMPT)return;
    var enc=encodeURIComponent(FIX_PROMPT);
    if(enc.length<=6000){window.open(t.base+enc,'_blank','noopener,noreferrer');return;}
    if(navigator.clipboard)navigator.clipboard.writeText(FIX_PROMPT).catch(function(){});
    flash('✓ Prompt copied — paste into '+t.label);
    if(t.blank)window.open(t.blank,'_blank','noopener,noreferrer');
  }
  var fgpt=document.getElementById('fixChatGPT');if(fgpt)fgpt.addEventListener('click',function(){handoff('chatgpt');});
  var fcl=document.getElementById('fixClaude');if(fcl)fcl.addEventListener('click',function(){handoff('claude');});
  var fcur=document.getElementById('fixCursor');if(fcur)fcur.addEventListener('click',function(){handoff('cursor');});

  document.querySelectorAll('[data-toggle]').forEach(function(btn){
    btn.addEventListener('click',function(){
      var row=btn.closest('.bd-row');var open=row.getAttribute('data-open')==='1';
      row.setAttribute('data-open',open?'0':'1');
      btn.setAttribute('aria-expanded',open?'false':'true');
      var caret=btn.querySelector('.bd-caret');if(caret)caret.textContent=open?'▸':'▾';
    });
  });

  document.querySelectorAll('[data-cat-jump]').forEach(function(item){
    item.addEventListener('click',function(){
      var key=item.getAttribute('data-cat-jump');
      var body=document.getElementById('bd-'+key);
      if(!body)return;
      var row=body.closest('.bd-row');
      if(row&&row.getAttribute('data-open')!=='1'){
        row.setAttribute('data-open','1');
        var btn=row.querySelector('[data-toggle]');
        if(btn){btn.setAttribute('aria-expanded','true');var c=btn.querySelector('.bd-caret');if(c)c.textContent='▾';}
      }
      body.scrollIntoView({behavior:'smooth',block:'nearest'});
    });
  });

  // /api/aeo is gated as a scan, so same-origin browser calls need a fresh,
  // single-use Turnstile token (as the landing-page scanner sends). The widget is
  // loaded on demand and removed after each token so a re-run gets a new one.
  // Resolves null when Turnstile is unavailable; the server decides if that's ok.
  function turnstileToken(){
    return new Promise(function(resolve){
      var host=document.getElementById('aeoTurnstile');
      var done=false,wid=null,timer=null;
      function finish(t){if(done)return;done=true;if(timer)clearTimeout(timer);try{if(wid!==null&&window.turnstile)window.turnstile.remove(wid);}catch(_){}wid=null;resolve(t||null);}
      if(!host){finish(null);return;}
      timer=setTimeout(function(){finish(null);},8000);
      function render(){
        if(done)return; // timed out before the script loaded: never leave a stray widget
        try{
          wid=window.turnstile.render(host,{
            sitekey:window.__TURNSTILE_SITEKEY||'0x4AAAAAADWirXpm1gXBhB5E',
            theme:'light',appearance:'interaction-only',
            callback:function(t){finish(t);},
            'error-callback':function(){finish(null);}
          });
        }catch(_){finish(null);}
      }
      if(window.turnstile){render();return;}
      var s=document.createElement('script');
      s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async=true;
      s.onload=function(){if(window.turnstile)render();else finish(null);};
      s.onerror=function(){finish(null);};
      document.head.appendChild(s);
    });
  }

  var aeoBtn=document.getElementById('runAeoBtn');
  if(aeoBtn&&AEO_URL){
    aeoBtn.addEventListener('click',function(){
      aeoBtn.disabled=true;aeoBtn.textContent='Probing AEO…';
      turnstileToken()
        .then(function(token){
          var h={'Content-Type':'application/json'};
          if(token)h['X-Turnstile-Token']=token;
          return fetch('/api/aeo',{method:'POST',headers:h,body:JSON.stringify({url:AEO_URL})});
        })
        .then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d};});})
        .then(function(res){
          if(!res.ok||!res.d||!Array.isArray(res.d.checks))throw new Error((res.d&&(res.d.message||res.d.error))||'AEO probe failed');
          var d=res.d;
          var col=d.score>=80?'var(--clean-text)':d.score>=50?'var(--mild-text)':'var(--heavy-text)';
          var av=document.getElementById('aeoAxisVal');if(av){av.textContent=d.score+'/100';av.style.color=col;}
          var at=document.getElementById('aeoAxisTier');if(at){at.textContent=d.tier||'evaluated';}
          var ct=document.getElementById('aeoCardTier');if(ct){ct.textContent=(d.tier||'AEO')+' · '+d.score+'/100';ct.style.color=col;ct.hidden=false;}
          d.checks.forEach(function(chk){
            var row=document.querySelector('[data-aeo-id="'+chk.id+'"]');
            if(!row)return;
            var m=row.querySelector('.aeo-mark');
            if(m){m.textContent=chk.passed?'✓':'✗';m.style.color=chk.passed?'var(--clean-text)':'var(--heavy-text)';}
            var det=row.querySelector('.aeo-detail');
            var why=chk.passed?'':(chk.message||chk.detail||'');
            if(det){det.textContent=why;det.hidden=!why;}
          });
          var foot=document.getElementById('aeoFoot');
          if(foot)foot.textContent='Evaluated live in '+((d.durationMs||0)/1000).toFixed(1)+'s · '+d.passed.length+'/'+d.checks.length+' checks passed.';
          aeoBtn.textContent='Re-run AEO ↻';aeoBtn.disabled=false;
        })
        .catch(function(err){
          aeoBtn.textContent='Retry AEO';aeoBtn.disabled=false;
          flash('✗ '+(err&&err.message?err.message:'AEO check failed'));
        });
    });
  }

  var clf=document.getElementById('claimForm');
  if(clf)clf.addEventListener('submit',function(e){
    e.preventDefault();
    var email=(document.getElementById('claimEmail')||{}).value;
    var msg=document.getElementById('claimMsg');
    if(msg)msg.textContent='Submitting…';
    fetch('/api/watch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({domain:DOMAIN,email:(email||'').trim(),list:true})})
      .then(function(r){return r.json().catch(function(){return {};}).then(function(jb){return {ok:r.ok,b:jb};});})
      .then(function(res){if(msg)msg.textContent=res.ok?(res.b.note||'Check your email to confirm ownership and switch on the backlink.'):(res.b.error||'Could not submit. Try again.');})
      .catch(function(){if(msg)msg.textContent='Network error. Try again.';});
  });
})();`;
}

// ── components ──────────────────────────────────────────────────────────────

// 2. Domain header: letter-avatar + mono domain + scanned-line + tier badge pill.
export function DomainHeader({ slim, monitored = false }: { slim: any; monitored?: boolean }) {
  const scanned = (slim.createdAt || '').replace('T', ' ').slice(0, 16);
  const ms = slim.scanMs ? ` · ${(slim.scanMs / 1000).toFixed(1)}s` : '';
  return (
    <div class="rh">
      <div class="rh-id">
        <LetterAvatar name={slim.domain} size={30} />
        <div>
          <div class="rh-dom">{slim.domain}</div>
          <div class="rh-scanned">
            {scanned ? `scanned ${scanned} UTC` : 'scan on record'}
            {ms}
            {slim.definitionsVersion ? ` · defs ${slim.definitionsVersion}` : ''}
            {monitored ? ' · monitored' : ''}
            {' · '}
            <a href={CALIBRATION_URL} target="_blank" rel="noopener noreferrer">
              uncalibrated beta
            </a>
          </div>
        </div>
      </div>
      <span class="rh-spacer" />
      {slim.withheld ? (
        <span class="stb" title="uncalibrated beta">
          <span class="stb-meta">uncalibrated beta · opt-in required</span>
        </span>
      ) : (
        <ScoreTierBadge tier={slim.tier} score={slim.score} grade={slim.grade} />
      )}
    </div>
  );
}

// 3. Big score block: the 120px serif numeral, grade·tier, rank, verdict, actions.
export function BigScore({
  slim,
  rank,
  origin = '',
}: {
  slim: any;
  rank?: { n: number; of: number; cleanerThanPct: number } | null;
  origin?: string;
}) {
  const fg = slim.withheld ? 'var(--text-5)' : tierText(slim.tier);
  const scaleTitle = slim.withheld
    ? 'Slop score scale (lower is better) · uncalibrated beta'
    : 'Scale (lower is better): 0–2 A+, 3–5 A, 6–9 A- (Clean 0–9) · 10–14 B+, 15–19 B, 20–23 B-, 24–27 C (Mild 10–27) · 28–33 D+, 34–39 D, 40–100 F (Heavy 28+)';
  const actions = [
    { label: 'Fix with AI →', href: '#fixes' },
    { label: 'Get the badge →', href: '#embed' },
    { label: 'Compare →', href: `${origin}/compare?a=${encodeURIComponent(slim.domain)}` },
    { label: 'Rescan →', href: `${origin}/?url=${encodeURIComponent(slim.domain)}` },
    { label: 'Printable report →', href: `${origin}/report/${slim.domain}` },
    ...(slim.id && !slim.withheld
      ? [{ label: 'This scan →', href: `${origin}/r/${slim.id}` }]
      : []),
  ];
  return (
    <div class="bs">
      <div>
        <div class="bs-num" style={`color:${fg}`} title={scaleTitle}>
          {slim.withheld ? (
            '—'
          ) : (
            <>
              {slim.score}
              <small>/100</small>
            </>
          )}
        </div>
        <div class="bs-meta">
          <div class="bs-gt" title={scaleTitle}>
            <span>Slop score · lower is better</span> ·{' '}
            <a href={CALIBRATION_URL} target="_blank" rel="noopener noreferrer">
              uncalibrated beta
            </a>
            {slim.withheld ? (
              <>
                {' '}
                · public grade withheld (opt-in required) · {slim.patternsFlagged}/
                {slim.patternsTotal} patterns flagged
              </>
            ) : (
              <>
                {' '}
                · {slim.score} ·{' '}
                <span class="bs-grade" style={`color:${fg}`}>
                  {slim.grade}
                </span>{' '}
                · {slim.tier} · {slim.patternsFlagged}/{slim.patternsTotal} patterns flagged
              </>
            )}
          </div>
          {rank && !slim.withheld ? (
            <div class="bs-rank">
              Cleaner than <strong>{rank.cleanerThanPct}%</strong> · rank <strong>#{rank.n}</strong>{' '}
              of {rank.of.toLocaleString('en-US')} scans
            </div>
          ) : null}
          {slim.verdict ? <p class="bs-verdict">{slim.verdict}</p> : null}
        </div>
      </div>
      <div class="bs-actions">
        <button class="bs-action" id="shareX" type="button">
          Share →
        </button>
        {actions.map((a) => (
          <a class="bs-action" href={a.href}>
            {a.label}
          </a>
        ))}
      </div>
    </div>
  );
}

// 4. Category overview: five status bars (fill width = clean %, color = tier).
export function CategoryBars({
  categories,
  withheld = false,
}: {
  categories: any[];
  withheld?: boolean;
}) {
  return (
    <div class="cbars">
      {categories.map((c) => (
        <button
          type="button"
          class="cbar-item"
          data-cat-jump={c.key}
          aria-controls={`bd-${c.key}`}
          aria-label={
            withheld
              ? `${c.label}: ${c.flagged ? `${c.flagged} flagged` : 'clean'}. Jump to the ${c.label} breakdown`
              : `${c.label}: ${c.cleanPct}% clean${c.flagged ? `, ${c.flagged} flagged` : ''}. Jump to the ${c.label} breakdown`
          }
          title={`Jump to ${c.label} breakdown`}
        >
          <span class="cbar-track" aria-hidden="true">
            <span
              class="cbar-fill"
              style={`display:block;width:${withheld ? (c.flagged ? 0 : 100) : c.cleanPct}%;background:${withheld ? 'var(--text-5)' : tierFill(c.tier)}`}
            />
          </span>
          <span class="cbar-name">{c.label}</span>
          <span class="cbar-sub">
            {c.flagged
              ? withheld
                ? `${c.flagged} flagged`
                : `+${c.weight} · ${c.flagged} flagged`
              : 'clean'}
          </span>
        </button>
      ))}
    </div>
  );
}

// 4b. Breakdown unavailable: the record reports flagged patterns but did not keep
// which ones. Say so plainly instead of drawing every category as clean.
export function BreakdownUnavailable({ slim, origin = '' }: { slim: any; origin?: string }) {
  return (
    <div class="bd-head" style="display:block">
      <SectionLedger tag="" label="category overview" />
      <p class="sa-absent" style="margin-top:12px">
        {slim.patternsFlagged} of {slim.patternsTotal} patterns flagged on record. The per-pattern
        and per-category breakdown was not saved for this scan.{' '}
        <a class="bs-action" href={`${origin}/?url=${encodeURIComponent(slim.domain)}`}>
          Rescan {slim.domain} for the full breakdown →
        </a>
      </p>
    </div>
  );
}

// 5. Expandable breakdown: one row per category; the first dirty category is open
// by default. Toggles are real <button>s with aria-expanded (keyboard-operable).
export function Breakdown({
  categories,
  flaggedTotal,
  patternsTotal,
  withheld = false,
}: {
  categories: any[];
  flaggedTotal: number;
  patternsTotal: number;
  withheld?: boolean;
}) {
  let firstDirtyDone = false;
  return (
    <>
      <div class="bd-head">
        <SectionLedger tag="" label="the breakdown" />
        <span class="bd-count">
          {flaggedTotal} of {patternsTotal} patterns flagged
        </span>
      </div>
      <div class="bd">
        {categories.map((c) => {
          const open = c.flagged > 0 && !firstDirtyDone;
          if (open) firstDirtyDone = true;
          const id = `bd-${c.key}`;
          return (
            <div class="bd-row" data-open={open ? '1' : '0'}>
              <button
                class="bd-toggle"
                type="button"
                data-toggle
                aria-expanded={open ? 'true' : 'false'}
                aria-controls={id}
              >
                <span class="bd-caret" aria-hidden="true">
                  {open ? '▾' : '▸'}
                </span>
                <span class="bd-cat">{c.label}</span>
                {!withheld ? (
                  <span
                    class="bd-pill"
                    style={`background:${tierPillBg(c.tier)};color:${tierText(c.tier)}`}
                  >
                    {c.tier}
                  </span>
                ) : null}
                <span class="bd-n">{c.flagged ? `${c.flagged} flagged` : 'clean'}</span>
              </button>
              <div class="bd-body" id={id}>
                {c.patterns.length ? (
                  c.patterns.map((p: any) => (
                    <div class="bd-pat">
                      <span class="bd-x" aria-hidden="true">
                        ✗
                      </span>
                      <div>
                        <div class="bd-pl">{p.label}</div>
                        {p.short ? <div class="bd-ev">{p.short}</div> : null}
                        {p.why ? <div class="bd-why">{p.why}</div> : null}
                      </div>
                      {!withheld ? <span class="bd-w">+{p.weight}</span> : null}
                    </div>
                  ))
                ) : (
                  <div class="bd-clean">✓ clean, no tells in this category.</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

// 6. Four-axis strip: design slop, copy slop, system, AEO + the polarity note.
export function AxisStrip({ slim }: { slim: any }) {
  const copy = slim.axes?.copy || null;
  const sys = slim.system || null;
  const cells = [
    slim.withheld
      ? {
          k: 'design slop · Slop score · lower is better',
          v: 'withheld',
          t: 'opt-in required (uncalibrated beta)',
          color: 'var(--text-4)',
        }
      : {
          k: 'design slop · Slop score · lower is better',
          v: `${slim.score} · ${slim.grade}`,
          t: `${slim.tier} · uncalibrated beta`,
          color: tierText(slim.tier),
        },
    copy
      ? slim.withheld
        ? {
            k: 'copy slop · Slop score · lower is better',
            v: 'withheld',
            t: 'opt-in required (uncalibrated beta)',
            color: 'var(--text-4)',
          }
        : {
            k: 'copy slop · Slop score · lower is better',
            v: `${copy.score}/100`,
            t: `${copy.tier} · uncalibrated beta`,
            color: tierText(copy.tier),
          }
      : {
          k: 'copy slop · Slop score · lower is better',
          v: 'not run',
          t: '',
          color: 'var(--text-4)',
        },
    sys
      ? slim.withheld
        ? {
            k: 'system · DESIGN.md · higher is better',
            v: 'withheld',
            t: 'opt-in required (uncalibrated beta)',
            color: 'var(--text-4)',
          }
        : {
            k: 'system · DESIGN.md · higher is better',
            v: `${sys.score}/100`,
            t: `${sys.tier} · uncalibrated beta`,
            color: systemAxisColor(sys.score),
          }
      : {
          k: 'system · DESIGN.md · higher is better',
          v: 'none',
          t: 'no DESIGN.md',
          color: 'var(--text-4)',
        },
    {
      k: 'AEO · agent-readable · higher is better',
      v: 'not run',
      t: 'probe live below',
      color: 'var(--text-4)',
      valId: 'aeoAxisVal',
      tierId: 'aeoAxisTier',
    },
  ];
  return (
    <>
      <div class="axis-note">
        Slop score · lower is better · system & AEO · higher is better ·{' '}
        <a href={CALIBRATION_URL} target="_blank" rel="noopener noreferrer">
          uncalibrated beta
        </a>
      </div>
      <div class="axes">
        {cells.map((c: any) => (
          <div class="axis">
            <div class="axis-k">{c.k}</div>
            <div class="axis-v" id={c.valId} style={`color:${c.color}`}>
              {c.v}
            </div>
            {c.t ? (
              <div class="axis-t" id={c.tierId}>
                {c.t}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </>
  );
}

// 7. System drift card + AEO eight-check card. The system axis is persisted; AEO
// pass/fail is evaluated live on demand via POST /api/aeo rather than faking ✓/✗.
export function SystemAeoCards({ slim }: { slim: any }) {
  const sys = slim.system || null;
  const sysTierColor = sys && !slim.withheld ? systemAxisColor(sys.score) : 'var(--text-4)';
  return (
    <div class="sa">
      <div class="sa-card">
        <div class="sa-head">
          <span class="sa-title">system · DESIGN.md drift</span>
          {sys ? (
            <span class="sa-tier" style={`color:${sysTierColor}`}>
              {slim.withheld ? 'withheld · opt-in required' : `${sys.tier} · ${sys.score}`}
            </span>
          ) : null}
        </div>
        {!sys ? (
          <p class="sa-absent">
            No DESIGN.md declared. Add a design system file to track drift between redesigns.
          </p>
        ) : (sys.drift || []).length === 0 ? (
          <p class="sa-ok">✓ aligned with its declared DESIGN.md, no drift.</p>
        ) : (
          (sys.drift || []).map((d: any) => (
            <div class="sa-drift">
              <span class="sa-tag">drift</span>
              <span>{d.message || d.id}</span>
            </div>
          ))
        )}
      </div>
      <div class="sa-card">
        <div class="sa-head">
          <span class="sa-title">AEO · agent-readable</span>
          <span class="sa-tier" id="aeoCardTier" hidden />
          <button type="button" class="aeo-btn" id="runAeoBtn">
            Run live AEO check →
          </button>
        </div>
        {(AEO_CHECKS as any[]).map((chk) => (
          <div class="aeo-row" data-aeo-id={chk.id}>
            <span class="aeo-mark" style="color:var(--text-6)" aria-hidden="true">
              ·
            </span>
            <span class="aeo-label">
              {chk.label}
              <span class="aeo-detail" hidden />
            </span>
            <span class="aeo-w">+{chk.weight}</span>
          </div>
        ))}
        <div id="aeoTurnstile" />
        <p class="aeo-foot" id="aeoFoot">
          {AEO_CHECKS.length} checks, weighted to 100. Evaluated live per scan using an honest
          scanner user-agent. Run a fresh scan to see pass/fail.
        </p>
      </div>
    </div>
  );
}

// ── charts (inline SVG, no chart library) ──────────────────────────────────────

// Score over time: a flat tier-fill area + a 2px line; a delta label vs the first
// recorded scan. The line draws in only when motion is welcome.
function ScoreOverTime({ points }: { points: any[] }) {
  const W = 320,
    H = 110,
    padX = 6,
    padTop = 8,
    padBot = 16;
  const innerW = W - padX * 2,
    innerH = H - padTop - padBot;
  const n = points.length;
  const x = (i: number) => padX + (innerW * i) / (n - 1);
  const y = (s: number) => padTop + (innerH * Math.max(0, Math.min(100, s))) / 100;
  const line = points
    .map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`)
    .join(' ');
  const area = `${line} L${x(n - 1).toFixed(1)},${(H - padBot).toFixed(1)} L${padX},${(H - padBot).toFixed(1)} Z`;
  const last = points[n - 1];
  const first = points[0];
  const stroke = tierText(last.tier);
  const fill =
    last.tier === 'Heavy'
      ? 'rgba(201,64,46,0.10)'
      : last.tier === 'Mild'
        ? 'rgba(216,154,46,0.10)'
        : 'rgba(31,168,94,0.10)';
  const cleanY = y(10).toFixed(1);
  const delta = last.score - first.score;
  const deltaColor =
    delta < 0 ? 'var(--clean-text)' : delta > 0 ? 'var(--heavy-text)' : 'var(--text-4)';
  const deltaTxt =
    delta === 0
      ? 'no change since first scan'
      : `${delta < 0 ? '−' : '+'}${Math.abs(delta)} pts since first scan`;
  return (
    <div class="chart-card">
      <div class="chart-h">score over time</div>
      <div class="chart">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="slop score over time"
          preserveAspectRatio="none"
        >
          <line
            x1={padX}
            y1={cleanY}
            x2={W - padX}
            y2={cleanY}
            stroke="#D7D9D2"
            stroke-width="1"
            stroke-dasharray="3 4"
          />
          <path d={area} fill={fill} stroke="none" />
          <path
            class="chart-draw"
            d={line}
            fill="none"
            stroke={stroke}
            stroke-width="2"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
        </svg>
      </div>
      <div class="chart-delta" style={`color:${deltaColor}`}>
        {deltaTxt}
      </div>
    </div>
  );
}

// Cleanliness radar: a pentagon over the five categories. The "you" polygon is the
// per-category clean fraction; two guide rings frame it. When corpus per-category
// averages exist (stats:catclean, count >= 5), a dashed rank-average overlay draws
// on top — otherwise omitted rather than faked.
function Radar({
  categories,
  tier,
  catAvg = null,
  catAvgCount = 0,
}: {
  categories: any[];
  tier: string;
  catAvg?: number[] | null;
  catAvgCount?: number;
}) {
  const W = 220,
    H = 150,
    cx = W / 2,
    cy = H / 2 + 6,
    R = 56;
  const n = categories.length;
  const ptAt = (i: number, r: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const ring = (r: number) =>
    categories
      .map((_, i) =>
        ptAt(i, r)
          .map((v) => v.toFixed(1))
          .join(',')
      )
      .join(' ');
  const you = categories
    .map((c, i) =>
      ptAt(i, R * clamp01(c.cleanFraction))
        .map((v) => v.toFixed(1))
        .join(',')
    )
    .join(' ');
  const showAvg =
    !!catAvg &&
    catAvg.length === categories.length &&
    catAvgCount >= 5 &&
    catAvg.every((v) => typeof v === 'number' && Number.isFinite(v));
  const avg = showAvg
    ? catAvg!
        .map((v, i) =>
          ptAt(i, R * clamp01(v))
            .map((n) => n.toFixed(1))
            .join(',')
        )
        .join(' ')
    : '';
  const stroke = tierText(tier);
  return (
    <div class="chart-card">
      <div class="chart-h">cleanliness radar</div>
      <div class="chart">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="per-category cleanliness radar">
          <polygon points={ring(R)} fill="none" stroke="#D7D9D2" stroke-width="1" />
          <polygon points={ring(R * 0.5)} fill="none" stroke="#E2E4DD" stroke-width="1" />
          {showAvg ? (
            <polygon
              points={avg}
              fill="none"
              stroke="#9A9B8E"
              stroke-width="1"
              stroke-dasharray="3 3"
            />
          ) : null}
          <polygon
            class="chart-draw"
            points={you}
            fill="rgba(31,168,94,0.14)"
            stroke={stroke}
            stroke-width="2"
          />
          {categories.map((c, i) => {
            const [lx, ly] = ptAt(i, R + 12);
            return (
              <text
                x={lx.toFixed(1)}
                y={ly.toFixed(1)}
                fill="#595A52"
                font-size="11"
                font-family="var(--mono)"
                text-anchor={lx < cx - 4 ? 'end' : lx > cx + 4 ? 'start' : 'middle'}
              >
                {c.label}
              </text>
            );
          })}
        </svg>
      </div>
      {showAvg ? (
        <div class="chart-legend">
          <span class="chart-legend-you" style={`color:${stroke}`}>
            — you
          </span>
          <span class="chart-legend-avg">--- rank avg</span>
        </div>
      ) : null}
    </div>
  );
}

// Same-category peers from the curated leaderboard corpus. Omitted when the domain
// is not in the corpus or its business category has fewer than two members.
// Third-party domains without email-verified directory opt-in never show a grade or tier.
function Neighbors({
  categoryLabel,
  rows,
  origin,
  stats = null,
}: {
  categoryLabel: string;
  rows: any[];
  origin: string;
  stats?: {
    count: number;
    avgScore: number;
    cleanCount: number;
    mildCount: number;
    heavyCount: number;
  } | null;
}) {
  return (
    <div class="chart-card">
      <div class="chart-h">{categoryLabel} neighbors</div>
      {stats ? (
        <div class="chart-cap" style="margin-bottom:8px">
          Category aggregate ({stats.count} sites,{' '}
          <a href={CALIBRATION_URL} target="_blank" rel="noopener noreferrer">
            uncalibrated beta
          </a>
          ): avg <strong>{stats.avgScore}</strong>/100 · {stats.cleanCount} clean ·{' '}
          {stats.mildCount} mild · {stats.heavyCount} heavy
        </div>
      ) : (
        <div class="chart-cap" style="margin-bottom:8px">
          Peer grades require owner opt-in (
          <a href={CALIBRATION_URL} target="_blank" rel="noopener noreferrer">
            uncalibrated beta
          </a>
          )
        </div>
      )}
      {rows.map((r) => (
        <a
          class={`nb-row${r.you ? ' nb-you' : ''}`}
          href={`${origin}/score/${encodeURIComponent(r.domain)}`}
        >
          <span class="nb-rank">{r.you || r.listed ? `#${r.rank}` : '—'}</span>
          <LetterAvatar name={r.domain} size={20} />
          <span>
            <div class="nb-name">{r.name}</div>
            <div class="nb-dom">{r.domain}</div>
          </span>
          <span class="nb-score">
            {r.you || r.listed ? (
              <>
                {r.score}{' '}
                <span class="nb-grade" style={`color:${tierText(r.tier)}`}>
                  {r.grade}
                </span>
              </>
            ) : (
              <span class="nb-unverified">opt-in required</span>
            )}
          </span>
        </a>
      ))}
    </div>
  );
}

// Slop distribution: a 10-bucket histogram with the domain's own bucket highlighted.
function Distribution({
  dist,
  score,
  tier,
  withheld = false,
}: {
  dist: number[];
  score: number | null;
  tier: string | null;
  withheld?: boolean;
}) {
  const buckets = new Array(10).fill(0);
  let total = 0;
  for (let i = 0; i <= 100; i++) {
    const n = dist[i] || 0;
    buckets[Math.min(9, Math.floor(i / 10))] += n;
    total += n;
  }
  const max = Math.max(1, ...buckets);
  const hasSelf = !withheld && typeof score === 'number' && Number.isFinite(score);
  const mine = hasSelf ? Math.min(9, Math.floor((score as number) / 10)) : -1;
  let worse = 0;
  if (hasSelf) {
    for (let i = Math.round(score as number) + 1; i <= 100; i++) worse += dist[i] || 0;
  }
  const cleanerThan = total && hasSelf ? Math.round((worse / total) * 100) : 0;
  const W = 320,
    H = 110,
    gap = 4,
    bw = (W - gap * 9) / 10;
  return (
    <div class="chart-card">
      <div class="chart-h">slop distribution</div>
      <div class="chart">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="distribution of slop scores across all scans"
        >
          {buckets.map((b, i) => {
            const h = Math.round((b / max) * (H - 10));
            return (
              <rect
                x={(i * (bw + gap)).toFixed(1)}
                y={(H - h).toFixed(1)}
                width={bw.toFixed(1)}
                height={h}
                rx="1"
                fill={i === mine && tier ? tierFill(tier) : '#CDCFC8'}
              />
            );
          })}
        </svg>
      </div>
      <div class="chart-cap">
        {hasSelf ? (
          <>
            cleaner than <strong>{cleanerThan}%</strong> of {total.toLocaleString('en-US')} scans
          </>
        ) : (
          <>{total.toLocaleString('en-US')} scans across 10 bands</>
        )}
      </div>
    </div>
  );
}

// 8. Competitive analytics: the charts we can draw from persisted data. Each is
// conditional on having enough data; the section is omitted entirely when none are.
export function Analytics({
  history = [],
  dist,
  slim,
  categories,
  catAvg = null,
  catAvgCount = 0,
  neighbors = null,
  origin = '',
}: {
  history?: any[];
  dist?: number[] | null;
  slim: any;
  categories: any[];
  catAvg?: number[] | null;
  catAvgCount?: number;
  neighbors?: { categoryLabel: string; rows: any[] } | null;
  origin?: string;
}) {
  const points = !slim?.withheld
    ? (history || []).filter((h) => typeof h.score === 'number').slice(-30)
    : [];
  const totalScans = dist ? dist.reduce((s, n) => s + (n || 0), 0) : 0;
  const showTime = points.length >= 2;
  const showRadar = !slim?.withheld && categories.length > 0;
  const showDist = !!dist && totalScans >= 5;
  const showNeighbors = !!neighbors?.rows?.length;
  if (!showTime && !showDist && !showNeighbors && !showRadar) return null;
  return (
    <div class="analytics">
      {showTime ? <ScoreOverTime points={points} /> : null}
      {showRadar ? (
        <Radar categories={categories} tier={slim.tier} catAvg={catAvg} catAvgCount={catAvgCount} />
      ) : null}
      {showNeighbors ? (
        <Neighbors
          categoryLabel={neighbors!.categoryLabel}
          rows={neighbors!.rows}
          origin={origin}
          stats={(neighbors as any)?.stats || null}
        />
      ) : null}
      {showDist ? (
        <Distribution
          dist={dist as number[]}
          score={slim.score}
          tier={slim.tier}
          withheld={!!slim?.withheld}
        />
      ) : null}
    </div>
  );
}

// 9. Fixes panel: a fix card (why/fix/rule) per heaviest tell, a copy-prompt button
// and the CLI hint; the clean empty state when nothing triggered.
export function FixesPanel({
  fixes,
  domain,
  driftCount = 0,
  breakdownAvailable = true,
  withheld = false,
}: {
  fixes: any[];
  domain: string;
  /** Design-system drift items — the fix prompt covers them even with 0 tells. */
  driftCount?: number;
  /** false when the record flags patterns but carries no per-pattern list. */
  breakdownAvailable?: boolean;
  withheld?: boolean;
}) {
  const hasPrompt = fixes.length > 0 || driftCount > 0;
  return (
    <div class="fixes" id="fixes">
      <h2 class="fixes-h">You've seen the score. Now fix it.</h2>
      {!breakdownAvailable && !hasPrompt ? (
        <p class="fixes-sub">
          The per-pattern breakdown for this scan was not saved, so there are no fix cards to show.
          Rescan {domain} or run <code>npx slop-detect {domain} --fix</code> for the full fix
          prompt.
        </p>
      ) : hasPrompt ? (
        <>
          <p class="fixes-sub">
            {fixes.length
              ? `${fixes.length} tells, heaviest first.`
              : `No design or copy tells. ${driftCount} design-system drift ${driftCount === 1 ? 'item' : 'items'} to align.`}
          </p>
          {fixes.map((f) => (
            <div class="fix">
              <div class="fix-head">
                <span class="fix-label">
                  <span class="fix-x" aria-hidden="true">
                    ✗
                  </span>{' '}
                  {f.label}
                </span>
                {!withheld ? <span class="fix-w">+{f.weight}</span> : null}
              </div>
              <div class="fix-grid">
                <span class="fix-k why">why</span>
                <span class="fix-v">{f.why}</span>
                <span class="fix-k fix">fix</span>
                <span class="fix-v">{f.fix}</span>
                <span class="fix-k rule">rule</span>
                <span class="fix-v">{f.rule}</span>
              </div>
            </div>
          ))}
          <div class="fix-foot">
            <Button variant="primary" id="copyFix" label="Copy the full fix prompt" />
            <div class="fix-handoff">
              <Button variant="outline" id="fixChatGPT" label="Open in ChatGPT ↗" />
              <Button variant="outline" id="fixClaude" label="Open in Claude ↗" />
              <Button variant="outline" id="fixCursor" label="Open in Cursor ↗" />
            </div>
            <span class="fix-cli">npx slop-detect {domain} --fix</span>
          </div>
        </>
      ) : withheld ? (
        <p class="fixes-clean">Nothing to fix — 0 default-template patterns triggered.</p>
      ) : (
        <p class="fixes-clean">Nothing to fix, this page is already Clean. Keep it that way.</p>
      )}
    </div>
  );
}

// 10. Share + embed card: share buttons + the live badge preview, markdown snippet,
// and a copy button. The badge markdown is the clickable code block.
export function ShareEmbed({
  slim,
  origin,
  pageUrl,
}: {
  slim: any;
  origin: string;
  pageUrl: string;
}) {
  const badgeMd = `[![slop](${origin}/badge/${slim.domain}.svg)](${pageUrl})`;
  return (
    <div class="se" id="embed">
      <div class="se-card">
        <div class="se-title">share</div>
        <div class="se-row">
          <Button variant="outline" id="copyLink" label="Copy link" />
          <Button
            variant="outline"
            id="shareX2"
            label="Post on X"
            href={`https://twitter.com/intent/tweet?url=${encodeURIComponent(pageUrl)}`}
            target="_blank"
          />
          <Button
            variant="outline"
            label="LinkedIn"
            href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(pageUrl)}`}
            target="_blank"
          />
        </div>
      </div>
      <div class="se-card">
        <div class="se-title">
          embed the live badge ·{' '}
          <a href={CALIBRATION_URL} target="_blank" rel="noopener noreferrer">
            uncalibrated beta
          </a>
        </div>
        {!slim.withheld ? (
          <div class="se-badge">
            <LiveBadge tier={slim.tier} grade={slim.grade} score={slim.score} />
          </div>
        ) : null}
        <pre class="cb cb-wrap" id="badgeMd" title="click to copy">
          <code>{badgeMd}</code>
        </pre>
        <div class="se-md">
          <Button variant="outline" id="copyMd" label="Copy markdown" />
          <span class="se-title" style="margin:0">
            live · re-scans periodically
          </span>
        </div>
      </div>
    </div>
  );
}

// Claim / backlink model (MNR-12): a listed (email-verified) domain gets a
// directory backlink (rel="ugc nofollow" — user-submitted, no ranking credit);
// an unclaimed one gets the claim form and NO backlink. The claim form posts
// list:true to /api/watch (verify-by-email).
export function ClaimPanel({
  slim,
  origin,
  claimed,
}: {
  slim: any;
  origin: string;
  claimed: boolean;
}) {
  if (claimed) {
    return (
      <div class="claim">
        <div class="claim-h">Listed in the directory</div>
        <p>
          This domain is claimed and listed:{' '}
          <a href={`https://${slim.domain}`} rel="ugc nofollow noopener">
            {slim.domain}
          </a>
          . See it in the <a href={`${origin}/directory`}>directory</a>.
        </p>
      </div>
    );
  }
  return (
    <div class="claim">
      <div class="claim-h">Claim this page</div>
      <p>
        Own {slim.domain}? Verify by email to list it in the directory and get an alert if it ever
        drifts back into slop.
      </p>
      <form id="claimForm" class="claim-form" novalidate>
        <label class="sr-only" for="claimEmail">
          Email to verify ownership
        </label>
        <input
          id="claimEmail"
          type="email"
          inputmode="email"
          placeholder={`you@${slim.domain}`}
          required
        />
        <Button variant="primary" type="submit" label="Claim + list" />
      </form>
      <div id="claimMsg" class="claim-msg" role="status" aria-live="polite" />
    </div>
  );
}

// ── GAP-FILL states (design "Motion and interaction states") ──────────────────

// Loading placeholder: domain "…", a neutral dot, empty metric slots, "scanning…".
// Reusable by /r's design loading phase; reachable on /score via ?preview=loading.
export function ResultLoading({ domain }: { domain: string }) {
  return (
    <div class="result" aria-busy="true">
      <div class="result-section">
        <div class="rl-dom">
          <span class="rl-dot" aria-hidden="true" />
          {domain || '…'}
        </div>
        <div class="rl-num">…</div>
        <div class="rl-verdict">scanning…</div>
        <div class="rl-slot" style="width:60%" />
        <div class="rl-slot" style="width:42%" />
      </div>
    </div>
  );
}

// Error / retry (GAP-FILL: design Gaps 4): a blocked / timed-out / unavailable
// scoring path. Honest copy, a retry link, no fake Clean.
export function ResultError({
  domain,
  origin = '',
  message = 'We could not load this score right now.',
}: {
  domain: string;
  origin?: string;
  message?: string;
}) {
  return (
    <div class="result">
      <div class="result-section re">
        <SectionLedger tag="" label="error" />
        <h1 class="re-h" style="margin-top:14px">
          Score unavailable
        </h1>
        <p class="re-body">
          {message} The scoring engine is fine; this is a temporary read error. Retry, or run a
          fresh scan.
        </p>
        <div class="re-row">
          <Button variant="primary" href={`${origin}/score/${domain}`} label="Retry →" />
          <Button
            variant="outline"
            href={`${origin}/?url=${encodeURIComponent(domain)}`}
            label={`Rescan ${domain} →`}
          />
        </div>
      </div>
    </div>
  );
}
