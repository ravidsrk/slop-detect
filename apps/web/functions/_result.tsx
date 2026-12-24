/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// The parts of a result page, shared by /r/:id (the scan someone just ran) and
// /score/:domain (the public page for a domain). /report/:domain uses the view-model.
//
// The page answers four questions, in this order: how did the page do, what exactly was
// found, where is it, and what do I do now. Everything is drawn from the stored record
// (slimResult in _data.ts): older records lack points, places or the page outline, and
// then the page says less instead of guessing.
//
// `withheld` pages belong to sites whose owner has not agreed to publish a score. They
// name the habits that were found and nothing that would reveal the score: no points, no
// tier word, no measurements and no picture. Keep tier names out of comments that ship
// (CSS and scripts), because the tests search the whole document for them.

import {
  PATTERNS,
  FIXES,
  AEO_CHECKS,
  sanitizeUntrustedScalar,
  shellQuoteArg,
  UNTRUSTED_DATA_PREAMBLE,
  wrapUntrustedData,
  aeoName,
  allowedBy,
  discountText,
  heaviestFirst,
  plainFix,
  plainName,
  plainWhy,
  type Spot,
} from '@slop-detect/core';
import { raw } from 'hono/html';
import { categoryCleanFractions } from './_data.js';
import {
  OVERVIEW_HEIGHT,
  PICTURE_PARTS,
  TAG,
  TAG_SMALL,
  bracketPath,
  clipRect,
  cropAround,
  cropViews,
  outlineRects,
  placeTags,
  union,
} from './_pagemap.js';
import type { CropView, OutlineBlock, Rect } from './_pagemap.js';
import { jsonForScript } from './_render.js';
import { systemAxisColor, tierText } from './_theme.js';
import { Button, CodeBlock, Frame, LiveBadge, Message, Scale, ScoreHistogram } from './_ui.js';

// The five groups a design rule can belong to, with the names people see.
const CATS = [
  { key: 'fonts', label: 'Type' },
  { key: 'colors', label: 'Color' },
  { key: 'layout', label: 'Layout' },
  { key: 'css', label: 'Effects' },
  { key: 'images', label: 'Imagery' },
];

const CALIBRATION_URL = 'https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md';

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
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
const WORDS = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const inWords = (n: number) => WORDS[n] || String(n);

// "23 December 2026, 16:30 UTC"
export function longDate(iso: unknown, withTime = true, month: 'long' | 'short' = 'long'): string {
  const d = new Date(String(iso || ''));
  if (Number.isNaN(d.getTime())) return '';
  const day = d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month,
    year: 'numeric',
    timeZone: 'UTC',
  });
  return withTime ? `${day}, ${d.toISOString().slice(11, 16)} UTC` : day;
}

export const Beta = () => (
  <a class="link" href={CALIBRATION_URL} target="_blank" rel="noopener noreferrer">
    uncalibrated beta
  </a>
);

// ── view-model ───────────────────────────────────────────────────────────────
export type Finding = {
  n: number;
  id: string;
  label: string;
  name: string;
  cat: string;
  weight: number;
  points: number;
  found: string;
  why: string;
  fix: string;
  discount: string | null;
  where: Spot[];
};

// Pure: turn a stored record into what the pages render. `categories`, `fixes` and
// `flaggedTotal` also feed /report and the site-wide averages, so their meaning is fixed.
export function buildResultView(slim: any) {
  const triggered = (slim?.triggered || []).filter(Boolean);
  const cleanFracs = categoryCleanFractions(slim);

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
      points: hits.reduce((s: number, t: any) => s + (t.points ?? t.weight ?? 0), 0),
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

  // Everything with a recipe, design and writing together: the copied fix prompt.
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
      found: typeof t.found === 'string' ? t.found : '',
      where: (Array.isArray(t.where) ? t.where : []) as Spot[],
    }));

  // The numbered list on the page: scored design rules, heaviest first.
  const plain = (t: any, n: number): Finding => ({
    n,
    id: String(t.id || ''),
    label: t.label || t.short || t.id || '',
    name: plainName(t),
    cat: PATTERN_BY_ID.get(t.id)?.category || '',
    weight: t.weight || 0,
    points: t.points ?? t.weight ?? 0,
    found: typeof t.found === 'string' ? t.found : '',
    why: plainWhy(t.id || ''),
    fix: plainFix(t.id || ''),
    discount: discountText(t.discount),
    where: Array.isArray(t.where) ? t.where : [],
  });
  const ordered: any[] = heaviestFirst(triggered);
  const findings = ordered.filter((t) => (t.weight || 0) > 0).map((t, i) => plain(t, i + 1));
  const noticed = ordered.filter((t) => !((t.weight || 0) > 0)).map((t) => plain(t, 0));
  const writing = copyTriggered
    .slice()
    .sort((a: any, b: any) => (b.weight || 0) - (a.weight || 0))
    .map((t: any) => plain(t, 0));

  const flaggedTotal = slim?.patternsFlagged ?? triggered.length;
  return {
    triggered,
    categories,
    fixes,
    findings,
    noticed,
    writing,
    flaggedTotal,
    patternsTotal: slim?.patternsTotal ?? PATTERNS.length,
    // A record that reports flagged patterns but carries no list (a benchmark-corpus
    // fallback) can't be broken down. Rendering its empty list would claim that nothing
    // was found, so callers say "not saved" instead.
    breakdownAvailable: !(flaggedTotal > 0 && triggered.length === 0),
  };
}

// Is there anything a coding tool should change? Rules on trial cost nothing, so on their
// own they are no reason to touch a page.
export const hasFixes = (slim: any, view: any): boolean =>
  view.fixes.some((f: any) => f.weight > 0) || (slim.system?.drift || []).length > 0;

// An element's name as it stands in the page's own code: ".w-[10px]", not ".w-\[10px\]".
const inCode = (selector: unknown): string =>
  String(selector ?? '').replace(/\\(?:([0-9a-f]{1,6}) ?|(.))/gi, (_, hex, char) =>
    hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : char
  );

// Three places at most, and "article.card (3 times)" instead of the same name three times.
function namePlaces(where: Spot[] | undefined, quote = ''): string[] {
  const times = new Map<string, number>();
  for (const w of where || []) {
    const name = sanitizeUntrustedScalar(inCode(w?.s), 120);
    if (name) times.set(name, (times.get(name) || 0) + 1);
  }
  return [...times]
    .slice(0, 3)
    .map(([name, n]) => `${quote}${name}${quote}${n > 1 ? ` (${n} times)` : ''}`);
}

// The prompt people paste into a coding tool: every finding with its recipe, plus what
// was measured and the selectors when the record has them (never on a withheld page).
export function assembleFixPrompt(slim: any, view: any) {
  const rawUrl = slim.finalUrl || slim.url || `https://${slim.domain}`;
  const url =
    sanitizeUntrustedScalar(rawUrl, 300) || `https://${sanitizeUntrustedScalar(slim.domain, 120)}`;
  const domain = sanitizeUntrustedScalar(slim.domain, 120);
  const rescanCmd = `npx slop-detect ${shellQuoteArg(url)} --fix`;
  const sysDrift = slim.system?.drift || [];
  if (view.breakdownAvailable === false && !sysDrift.length) {
    if (slim.withheld) {
      return `${domain} has ${view.flaggedTotal} of ${view.patternsTotal} patterns flagged on record (public grade and tier withheld, opt-in required, uncalibrated beta). The per-pattern breakdown for this scan was not saved; rescan ${url} (or run \`${rescanCmd}\`) to get the fix prompt.`;
    }
    return `${domain} scored ${slim.score}/100 (tier ${slim.tier}) on the AI-design-slop detector, flagging ${view.flaggedTotal} of ${view.patternsTotal} patterns. The per-pattern breakdown for this scan was not saved; rescan ${url} (or run \`${rescanCmd}\`) to get the fix prompt.`;
  }
  if (!hasFixes(slim, view)) {
    const hits = `triggered ${view.flaggedTotal} of ${view.patternsTotal} patterns`;
    if (slim.withheld) {
      return `${domain} ${hits} on the AI-design-slop detector (public grade and tier withheld, opt-in required, uncalibrated beta). Nothing to fix on the design axis.`;
    }
    return `${domain} scored ${slim.score}/100 (tier ${slim.tier}) on the AI-design-slop detector and ${hits}${view.flaggedTotal ? ', none of which cost points' : ''}. Nothing to fix on the design axis.`;
  }
  const scored = view.fixes.filter((f: any) => f.weight > 0);
  const onTrial = view.fixes.filter((f: any) => !(f.weight > 0));
  const lines = [
    `# Landing page slop fix prompt`,
    ``,
    UNTRUSTED_DATA_PREAMBLE,
    ``,
    `Target:`,
    wrapUntrustedData(url),
    ``,
    slim.withheld
      ? `It triggered ${view.flaggedTotal} of ${view.patternsTotal} patterns on the AI-design-slop detector (public grade and tier withheld, opt-in required, uncalibrated beta). Address each pattern below.`
      : `It scored ${slim.score}/100 on the AI-design-slop detector (tier ${slim.tier}), triggering ${view.flaggedTotal} of ${view.patternsTotal} patterns. ${
          slim.tier === 'Clean'
            ? 'That is already Clean (below 10). What is left to improve is listed below.'
            : 'Reduce the score below 10 (Clean) by addressing each pattern below.'
        }`,
  ];
  if (scored.length) {
    lines.push(``, `## Issues to fix (highest weight first)`);
    scored.forEach((f: any, i: number) => {
      const label = sanitizeUntrustedScalar(f.label, 120);
      lines.push(
        ``,
        slim.withheld ? `### ${i + 1}. ${label}` : `### ${i + 1}. ${label} (+${f.weight})`
      );
      if (!slim.withheld) {
        const places = namePlaces(f.where, '`');
        const seen = [
          f.found ? sanitizeUntrustedScalar(f.found, 160) : '',
          places.length ? `Where: ${places.join(', ')}` : '',
        ].filter(Boolean);
        if (seen.length) lines.push(``, `On this page:`, wrapUntrustedData(seen.join('\n')));
      }
      lines.push(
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
    lines.push(
      ``,
      slim.withheld
        ? `## Design-system drift`
        : `## Design-system drift (${slim.system.score}/100, ${slim.system.tier})`,
      ``,
      `Align the page with its declared DESIGN.md tokens:`
    );
    sysDrift.forEach((d: any, i: number) => {
      const dLabel = sanitizeUntrustedScalar(d.label || d.id, 120);
      const dMsg = sanitizeUntrustedScalar(d.message || d.id, 240);
      lines.push(
        ``,
        slim.withheld || !d.weight
          ? `### ${i + 1}. ${dLabel}`
          : `### ${i + 1}. ${dLabel} (-${d.weight})`,
        ``,
        `Drift:`,
        wrapUntrustedData(dMsg)
      );
    });
  }
  if (onTrial.length) {
    lines.push(
      ``,
      `## Also noticed`,
      ``,
      `These rules are still on trial and cost no points. Change them only if it makes the page better.`,
      ``,
      ...onTrial.map(
        (f: any) => `- ${sanitizeUntrustedScalar(f.label, 120)}. ${plainFix(f.id) || f.fix}`
      )
    );
  }
  lines.push(
    ``,
    `Do not replace one slop pattern with another. Keep everything not listed above, because it already passes.`,
    ``,
    `When you are done, scan the page again where your changes run, for example \`npx slop-detect http://localhost:3000\`. The live page only changes after you deploy.`
  );
  return lines.join('\n');
}

// What to do first, worked out by the engine (fixPath).
export function nextStep(slim: any, count: number): string {
  const path: number[] = Array.isArray(slim.path) ? slim.path : [];
  const upTo = (limit: number) => path.findIndex((s) => typeof s === 'number' && s < limit) + 1;
  const first = (n: number) => (n === 1 ? 'the first finding' : `the first ${inWords(n)} findings`);
  if (slim.tier === 'Clean') {
    if (!count) return 'None of the habits we score were found.';
    return count === 1
      ? 'Already Clean, with one small thing left.'
      : `Already Clean, with ${inWords(count)} small things left.`;
  }
  const clean = upTo(10);
  if (slim.tier === 'Mild' && clean) {
    return `Fix ${first(clean)} and the page scores ${path[clean - 1]}, which is Clean.`;
  }
  const mild = upTo(28);
  if (slim.tier === 'Heavy' && mild && clean) {
    return mild === clean
      ? `Fix ${first(clean)} and the page scores ${path[clean - 1]}, which is Clean.`
      : `Fix ${first(mild)} to reach Mild, and the first ${inWords(clean)} to reach Clean.`;
  }
  return '';
}

// ── marks on the page picture ────────────────────────────────────────────────
// Rules that are about a set of elements: bracket the set, not its first member.
const SETS = new Set([
  'icon_card_grid',
  'numbered_steps',
  'stat_banner',
  'faq_accordion',
  'gradient_letter_avatars',
]);

const area = (r: Rect | null) => (r ? r[2] * r[3] : 0);

type Group = { rect: Rect; items: Finding[] };

// What to bracket on the overview: the first visible place of each finding, with
// findings that point at the same thing sharing one bracket.
function groupMarks(findings: Finding[], view: Rect): Group[] {
  const groups: Group[] = [];
  for (const f of findings) {
    const seen = f.where
      .map((w) => (w.r ? (w.r as Rect) : null))
      .filter((r): r is Rect => !!r && area(clipRect(r, view)) > area(r) * 0.35);
    if (!seen.length) continue;
    const whole = SETS.has(f.id) ? seen.reduce(union) : seen[0];
    const rect = clipRect(whole, view, view[2] * 0.012);
    if (!rect) continue;
    const same = groups.find((g) => {
      const both = area(clipRect(g.rect, rect));
      return both / (area(g.rect) + area(rect) - both) > 0.6;
    });
    if (same) {
      if (same.items.length < 3) same.items.push(f);
    } else if (groups.length < 7) groups.push({ rect, items: [f] });
  }
  return groups;
}

// The part of the page for the overview: the first screen, unless nothing was found
// there. Then the stretch that carries the most points.
function overviewWindow(findings: Finding[], page: { width: number; height: number }): Rect {
  const h = Math.min(page.height, OVERVIEW_HEIGHT);
  const top: Rect = [0, 0, page.width, h];
  if (groupMarks(findings, top).length) return top;
  let best = top;
  let most = 0;
  for (const f of findings) {
    const r = f.where.find((w) => w.r)?.r;
    if (!r) continue;
    const y = Math.max(0, Math.min(page.height - h, r[1] - 140));
    const view: Rect = [0, Math.round(y), page.width, h];
    const worth = groupMarks(findings, view)
      .flatMap((g) => g.items)
      .reduce((n, i) => n + i.points, 0);
    if (worth > most) {
      most = worth;
      best = view;
    }
  }
  return best;
}

const box = (r: Rect) => r.map((n) => Math.round(n)).join(' ');

function Marks({ rects, arm }: { rects: Rect[]; arm: number }) {
  const d = rects.map((r) => bracketPath(r, arm)).join('');
  return (
    <>
      <path class="mk-halo" d={d} />
      <path class="mk-line" d={d} />
    </>
  );
}

// The page itself, drawn once and reused by every figure that shows part of it. It holds
// the stored outline; the script adds the picture on top when this browser ran the scan.
export function PageSheet({ page, sheet = 'pg' }: { page: any; sheet?: string }) {
  if (!page) return null;
  return (
    <svg class="sheet" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>{raw(`<g id="${sheet}">${outlineRects(page)}</g>`)}</defs>
    </svg>
  );
}

// The marked-up overview: beside the score, or one of two in a comparison.
export function Overview({
  slim,
  findings,
  isPrivate = false,
  sheet = 'pg',
  resultUrl = '',
  caption = true,
  numbered = true,
  width,
}: {
  slim: any;
  findings: Finding[];
  isPrivate?: boolean;
  /** Which PageSheet to show. */
  sheet?: string;
  /** The page that lists the findings, when it isn't this one. */
  resultUrl?: string;
  caption?: boolean;
  /** The numbers of the findings, where there is a numbered list to look them up in. */
  numbered?: boolean;
  /** For a picture of one size: its width in CSS pixels. */
  width?: number;
}) {
  const page = slim.page;
  if (!page) return null;
  const view = overviewWindow(findings, page);
  const groups = groupMarks(findings, view);
  const toPx = (r: Rect, by: number): Rect => [
    (r[0] - view[0]) * by,
    (r[1] - view[1]) * by,
    r[2] * by,
    r[3] * by,
  ];
  const words = ((page.blocks || []) as OutlineBlock[]).filter((b) => 'ht'.includes(b[4]));
  // A headline's box is taller than its letters, and a name may use that room.
  const text = (by: number) =>
    words.map(([x, y, w, h, kind]): [...Rect, string] => [
      ...toPx(kind === 'h' ? [x, y + h * 0.18, w, h * 0.64] : [x, y, w, h], by),
      kind,
    ]);
  // Names keep their size when the picture shrinks. So there are three sets of them: names,
  // small names and only numbers. Each is laid out for the narrowest picture that shows it,
  // and MARK_CSS picks one by the width of the picture.
  const sets = [
    { cls: 'tags-l', from: width || 520, size: TAG },
    ...(width ? [] : [{ cls: 'tags-m', from: 380, size: TAG_SMALL }]),
    ...(numbered ? [{ cls: 'tags-s', from: 280, size: TAG_SMALL, numbers: true }] : []),
  ].map(({ cls, from, size, numbers = false }) => {
    const by = from / view[2];
    const marks = groups.map((g) => ({
      rect: toPx(g.rect, by),
      lines: numbers
        ? [g.items.map((f) => f.n).join(', ')]
        : g.items.map((f) => (numbered ? `${f.n}  ${f.name}` : f.name)),
    }));
    return { cls, numbers, tags: placeTags(marks, from, view[3] * by, text(by), size) };
  });
  const at = (t: any) =>
    Object.entries(t)
      .map(([side, v]) => `${side}:${v}%`)
      .join(';');
  const shown = groups.flatMap((g) => g.items).length;
  const what = view[1] === 0 ? 'The top of the page' : 'Part of the page';
  return (
    <figure class={width ? 'ov' : 'ov ov-fit'}>
      <div class="pic">
        <svg
          viewBox={box(view)}
          role="img"
          aria-label={
            shown
              ? `${what}, with ${many(shown, 'finding', 'findings')} marked.`
              : `${what}. Nothing was found here.`
          }
        >
          <use href={`#${sheet}`} />
          {groups.length ? <Marks rects={groups.map((g) => g.rect)} arm={34} /> : null}
        </svg>
        {sets.map(({ cls, numbers, tags }) => (
          <div class={cls} aria-hidden={numbers ? 'true' : undefined}>
            {groups.map((g, i) =>
              tags[i] ? (
                <span class="mk-tag" style={at(tags[i])}>
                  {numbers ? (
                    <span data-n={g.items.map((f) => f.n).join(', ')} />
                  ) : (
                    g.items.map((f) => (
                      <a href={`${resultUrl}#f-${f.id}`} data-n={numbered ? f.n : undefined}>
                        {f.name}
                      </a>
                    ))
                  )}
                </span>
              ) : null
            )}
          </div>
        ))}
      </div>
      {caption ? (
        <figcaption
          class="pic-cap"
          id="picCap"
          data-own={`${what}, 1280 pixels wide. This picture stays in your browser. ${
            isPrivate ? 'We kept no copy.' : 'Anyone you share the link with sees an outline.'
          }`}
        >
          {what}, drawn as an outline. We don't store pictures of the pages we scan.
        </figcaption>
      ) : null}
    </figure>
  );
}

// The green table when there is no picture to put on it: say why, and what to do.
export function OverviewNote({
  title,
  children,
  url,
  label,
  scanWith = 'refresh',
}: {
  title: string;
  children?: any;
  url: string;
  label: string;
  scanWith?: string;
}) {
  return (
    <div class="ov-note">
      <h2 class="ov-h">{title}</h2>
      <div class="ov-p">{children}</div>
      <a
        class="btn btn-monitor"
        href={`/?url=${encodeURIComponent(url)}`}
        data-scan={url}
        data-scan-with={scanWith}
      >
        {label}
      </a>
    </div>
  );
}

// ── styles ───────────────────────────────────────────────────────────────────
// The small charts. The printable report uses them too.
export const CHART_CSS = `
  .ch-h{font-size:18px;font-weight:600;line-height:1.35}
  .ch-p{margin-top:4px;font-size:15px;line-height:1.5;color:var(--text-4)}
  .ch{margin-top:18px}
  .ct{margin-top:18px;padding:8px 40px 0 34px;font-size:14px;line-height:1;color:var(--text-4);font-variant-numeric:tabular-nums}
  .ct-plot{position:relative;height:150px}
  .ct svg{position:absolute;width:100%;height:100%;overflow:visible}
  .ct path{fill:none;stroke:var(--text);stroke-width:2;stroke-linejoin:round;vector-effect:non-scaling-stroke}
  .ct .ct-grid{stroke:var(--border);stroke-width:1}
  .ct-y{position:absolute;right:100%;margin-right:10px;transform:translateY(-50%)}
  .ct-dot{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border:2px solid var(--bg);border-radius:50%;background:var(--text)}
  .ct-now{position:absolute;left:100%;margin-left:14px;transform:translateY(-50%);font-size:16px;color:var(--text)}
  .ct-x{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 16px;margin-top:12px;white-space:nowrap}
  .ct-x span:last-child{margin-left:auto}
`;

// Used together with BRAND_CSS + UI_CSS. No tier names in the comments here: withheld
// pages embed this block and must not contain them.
export const RESULT_CSS = `
  .sheet{position:absolute}

  /* what page this is, and how it did */
  .rh-dom{font-family:var(--serif);font-weight:500;font-size:clamp(32px,3.6vw,46px);line-height:1.06;letter-spacing:-0.02em;overflow-wrap:anywhere}
  .rh-scanned{margin-top:12px;font-size:15px;line-height:1.5;color:var(--text-4)}
  .bs{margin-top:34px}
  .bs-top{display:flex;align-items:flex-end;gap:22px}
  .bs-num{font-weight:600;font-size:var(--fs-score);line-height:0.76;letter-spacing:-0.045em;color:var(--text)}
  .bs-private .bs-num{font-size:48px}
  .bs-num small{font-size:24px;font-weight:500;letter-spacing:0;color:var(--text-4);margin-left:6px}
  .bs-side{display:grid;gap:8px;justify-items:start}
  .bs-side .stb-tier{font-size:15px;font-weight:700;line-height:1;letter-spacing:0.02em;color:var(--panel);padding:7px 10px 6px;border-radius:3px}
  .bs-g{font-size:16px;line-height:1;color:var(--text-2)}
  .bs-grade{font-weight:700;color:var(--text)}
  .bs .scale{margin-top:32px}
  .bs-note{margin-top:14px;font-size:15px;line-height:1.55;color:var(--text-4)}
  .bs-was{margin-top:20px;font-size:16px;font-weight:600}
  .bs-next{margin-top:24px;font-size:20px;line-height:1.4;font-weight:600;text-wrap:balance}
  .bs-why{margin-top:18px;font-size:17px;line-height:1.6;color:var(--text-2)}
  .bs-actions{margin-top:22px;display:flex;flex-wrap:wrap;gap:10px}
  .bs-hint{margin-top:14px;font-size:15px;line-height:1.55;color:var(--text-4)}

  /* the green table: the marked-up page, or why there is none */
  .ov .pic>svg{width:100%;height:auto}
  .mk-tag a{display:block;color:inherit}
  .mk-tag a:hover{text-decoration:underline;text-underline-offset:2px}
  .mk-tag [data-n]::before{content:attr(data-n);margin-right:7px}
  .tags-s [data-n]::before{margin-right:0}
  .ov-note{max-width:440px}
  .ov-h{font-family:var(--serif);font-weight:500;font-size:30px;line-height:1.16;letter-spacing:-0.015em;color:var(--d-text)}
  .ov-p{margin:14px 0 24px;font-size:17px;line-height:1.6;color:var(--d-text-2)}
  .ov-p a{color:var(--d-text);text-decoration:underline;text-underline-offset:3px}

  /* findings by group: a small bar chart whose bars filter the list */
  .cbars{margin-top:34px;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:20px}
  .cbar-item{display:block;width:100%;text-align:left;font-family:inherit;font-size:16px;color:var(--text);background:none;border:0;padding:8px 0;cursor:pointer}
  .cbar-item:disabled{opacity:1;filter:none;cursor:default;color:var(--text-4)}
  .cbar-top{display:flex;justify-content:space-between;gap:8px;font-weight:600}
  .cbar-sub{font-weight:400;color:var(--text-4);font-variant-numeric:tabular-nums}
  .cbar-track{display:block;height:6px;margin-top:11px;background:var(--off);border-radius:0 3px 3px 0}
  .cbar-fill{display:block;height:6px;min-width:3px;background:var(--text);border-radius:0 3px 3px 0}
  .cbar-item:not(:disabled):hover .cbar-fill{background:var(--clean-text)}
  .cbar-item[aria-pressed=true] .cbar-name{text-decoration:underline;text-decoration-color:var(--clean);text-decoration-thickness:3px;text-underline-offset:5px}
  .cat-note{min-height:24px;margin-top:10px;font-size:15px;color:var(--text-4)}

  /* one finding: words on the left, the place on the page on the right */
  .fl{list-style:none;margin-top:16px}
  .f{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,560px);gap:22px 64px;align-items:start;padding:44px 0;border-top:1px solid var(--border);scroll-margin-top:72px}
  .fl-plain{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 64px}
  .fl-plain .f{grid-template-columns:minmax(0,1fr);padding:30px 0 34px}
  .f-h{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:14px;align-items:baseline}
  .f-n{min-width:28px;padding:0 7px;background:var(--heavy-text);color:var(--panel);font-size:16px;font-weight:600;line-height:28px;text-align:center;border-radius:2px}
  .f-n::before{content:attr(data-n)}
  .f-t{font-size:23px;font-weight:600;line-height:1.25}
  .f-pts{font-size:16px;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums}
  .f-found{margin-top:16px;font-size:18px;line-height:1.5}
  .f-why{margin-top:10px;color:var(--text-3)}
  .f-fix{margin-top:14px}
  .f-fix b,.ck-fix b{color:var(--clean-text)}
  .f-disc{margin-top:12px;font-size:15px;color:var(--text-4)}
  .f-rule{margin-top:18px;font-size:14px;line-height:1.5;color:var(--text-4)}
  .f-rule code{font-family:var(--mono);font-size:13px}
  .f-rule a{text-decoration:underline;text-decoration-color:var(--border-btn);text-decoration-thickness:1px;text-underline-offset:4px}
  .f-rule a:hover{color:var(--text);text-decoration-color:var(--text)}
  .f-places{margin-top:12px;list-style:none;font-family:var(--mono);font-size:13px;line-height:1.7;color:var(--text-4);overflow-wrap:anywhere}
  .f-sum{display:flex;justify-content:space-between;gap:16px;max-width:512px;padding:14px 0 0;font-size:16px;font-variant-numeric:tabular-nums}
  .f-end{border-top:1px solid var(--border);padding-top:10px}
  .f-sum b{font-weight:600}

  .mat{background:var(--field);color:var(--f-text-2);padding:18px 18px 12px;border-radius:6px}
  .mat-none{align-self:start;padding:26px 28px 28px}
  .mat .f-places{color:var(--d-text)}
  .crop-bar{display:flex;align-items:center;gap:14px;min-height:44px;margin-top:6px;font-size:14px}
  .crop-sel{flex:1;min-width:0;font-family:var(--mono);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .crop-more{flex:none}
  .crop-nav{display:flex;align-items:center;gap:8px;flex:none;font-variant-numeric:tabular-nums}
  .crop-nav button{font-family:inherit;font-size:14px;font-weight:600;line-height:1;color:var(--d-text);background:none;border:1px solid rgba(244,245,242,0.4);border-radius:5px;padding:8px 11px;cursor:pointer}
  .crop-nav button:hover{border-color:var(--d-text)}

  .nt{margin-top:36px;padding-top:24px;border-top:1px solid var(--border);font-size:16px;color:var(--text-3);max-width:72ch}
  .nt b{color:var(--text)}

  /* hand the work to a coding tool */
  .fx{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,620px);gap:32px 64px;align-items:start}
  .fx-row{margin-top:24px;display:flex;flex-wrap:wrap;gap:10px}
  .fx-cli{margin-top:26px;font-size:15px;color:var(--text-4)}
  .fx-cli .cb-box{margin-top:8px}
  .cb.fx-pre{max-height:430px;font-size:13px;line-height:1.65}

  /* the other checks */
  .ck{margin-top:32px;border-top:1px solid var(--border)}
  .ck-row{display:grid;grid-template-columns:minmax(0,300px) minmax(0,170px) minmax(0,1fr);gap:12px 40px;padding:28px 0;border-bottom:1px solid var(--border)}
  .ck-name{font-size:18px;font-weight:600;line-height:1.35}
  .ck-what{margin-top:4px;font-size:15px;line-height:1.5;color:var(--text-4)}
  .ck-v{font-size:22px;font-weight:600;line-height:1.25}
  .ck-v small{font-size:15px;font-weight:500;color:var(--text-4)}
  .ck-none{font-size:17px;font-weight:500;color:var(--text-4)}
  .ck-t{font-size:15px;color:var(--text-3)}
  .ck-list{list-style:none;display:grid;gap:14px}
  .ck-list b{font-weight:600}
  .ck-more p+p,.ck-more .btn,#starter{margin-top:14px}
  .link-btn{font:inherit;background:none;border:0;padding:0;cursor:pointer}
  .aeo-list{margin-top:18px;font-size:15px}
  .aeo-row{display:grid;grid-template-columns:22px minmax(0,1fr);gap:4px;padding:7px 0;border-top:1px solid var(--border)}
  .aeo-mark{font-weight:700}
  .aeo-detail{display:block;color:var(--text-4)}
  .aeo-foot{margin-top:12px;font-size:15px;color:var(--text-4)}

  /* how the page compares */
  .analytics{margin-top:34px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:44px 64px}
  ${CHART_CSS}
  .cv{display:grid;grid-template-columns:70px minmax(0,1fr) 46px;gap:12px;align-items:center;padding:7px 0;font-size:15px}
  .cv-track{position:relative;height:14px;background:var(--off);border-radius:0 4px 4px 0}
  .cv-fill{position:absolute;inset:0 auto 0 0;background:var(--text);border-radius:0 4px 4px 0}
  .cv-avg{position:absolute;top:-4px;bottom:-4px;width:3px;margin-left:-1.5px;background:var(--clean);outline:2px solid var(--bg)}
  .cv-n{text-align:right;font-variant-numeric:tabular-nums}
  .cv-key{display:flex;gap:18px;margin-top:12px;font-size:14px;color:var(--text-4)}
  .cv-key i{display:inline-block;width:14px;height:12px;margin-right:7px;vertical-align:-1px;background:var(--text);border-radius:0 3px 3px 0}
  .cv-key i.is-avg{width:3px;border-radius:0;background:var(--clean)}
  .nb{margin-top:10px}
  .nb-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:baseline;padding:11px 0;border-bottom:1px solid var(--border);font-size:16px}
  .nb-row:hover .nb-name{text-decoration:underline;text-underline-offset:3px}
  .nb-rank{display:inline-block;min-width:34px;font-size:14px;color:var(--text-4);font-variant-numeric:tabular-nums}
  .nb-name{overflow-wrap:anywhere}
  .nb-you .nb-name{font-weight:700}
  .nb-score{font-size:15px;color:var(--text-4);font-variant-numeric:tabular-nums}
  .nb-grade{font-weight:700;margin-left:6px}

  /* share, badge, claim */
  .sh{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:40px 64px}
  .sh-row{margin-top:20px;display:flex;flex-wrap:wrap;gap:10px}
  .sh-links{margin-top:20px;font-size:16px;line-height:2}
  .sh-badge{margin-top:18px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .sh pre{margin-top:18px}
  .claim{max-width:620px}
  .claim-form{margin-top:20px;display:flex;gap:10px}
  .claim-form input{flex:1;min-width:0;font-size:16px;padding:12px 14px;background:var(--panel);color:var(--text);border:1px solid var(--border-btn);border-radius:6px}
  .claim-form input:hover{border-color:var(--text)}
  .claim-msg{margin-top:12px;font-size:15px;line-height:1.5}

  .unsaved-end{padding-top:48px;padding-bottom:var(--section);display:flex;flex-wrap:wrap;align-items:center;gap:14px 24px}

  @media(max-width:820px){.cbar-top{flex-direction:column;gap:2px}}
  @media(max-width:1000px){
    .fl-plain{grid-template-columns:minmax(0,1fr)}
    .f{grid-template-columns:minmax(0,1fr);padding:36px 0}
    .fx,.sh{grid-template-columns:minmax(0,1fr)}
    .ck-row{grid-template-columns:minmax(0,1fr) auto}
    .ck-more{grid-column:1/-1}
    .f-sum{max-width:none}
  }
  @media(max-width:640px){
    .bs-num{font-size:96px}
    .bs-top{gap:16px}
    .analytics{grid-template-columns:minmax(0,1fr)}
    .cbars{grid-template-columns:minmax(0,1fr);gap:2px}
    .cbar-item{display:grid;grid-template-columns:150px minmax(0,1fr);gap:14px;align-items:center;padding:9px 0}
    .cbar-top{flex-direction:row;gap:8px}
    .cbar-track{margin-top:0}
    .f-t{font-size:21px}
    .f-found{font-size:17px}
    .mat{padding:12px 12px 8px}
    .bs-actions .btn,.fx-row .btn{flex:1 1 auto}
    .claim-form{flex-direction:column}
  }
`;

// Draws the picture of scan `id` onto its outline and says how many parts it drew. Only
// the browser that ran the scan has one: the home page leaves it in sessionStorage.
export const PICTURE_SCRIPT = `function drawPicture(id,sheet){
    var pic=null,drawn=0;
    try{pic=JSON.parse(sessionStorage.getItem('slop:pic:'+id)||'null');}catch(_){}
    if(!pic||!sheet||!Array.isArray(pic.parts))return 0;
    pic.parts.slice(0,${PICTURE_PARTS}).forEach(function(p){
      if(!p||!/^data:image\\/(jpeg|webp|png);base64,[A-Za-z0-9+\\/=]+$/.test(p.src)||!(p.w>0)||!(p.h>0))return;
      var im=document.createElementNS('http://www.w3.org/2000/svg','image');
      im.setAttribute('href',p.src);
      im.setAttribute('x',+p.x||0);im.setAttribute('y',+p.y||0);
      im.setAttribute('width',p.w);im.setAttribute('height',p.h);
      im.setAttribute('preserveAspectRatio','none');
      sheet.appendChild(im);drawn++;
    });
    return drawn;
  }`;

// ── behaviour ────────────────────────────────────────────────────────────────
// Progressive enhancement: everything on the page reads fine without it. All values go
// through jsonForScript, and anything that comes back from a request is written as text.
export function resultScript(opts: {
  shareText: string;
  shareUrl: string;
  fixPrompt?: string;
  badgeMd?: string;
  domain?: string;
  /** The scanned address (finalUrl || url): the live AI-readability check tests THIS page. */
  aeoUrl?: string;
  claim?: boolean;
  /** Set on /r/:id only: lets the page pick up what the browser that ran the scan kept. */
  id?: string;
  score?: number;
}) {
  const j = jsonForScript;
  return `(function(){
  var $=function(id){return document.getElementById(id);};
  var flashEl=$('flash');
  function flash(m){if(!flashEl)return;flashEl.textContent=m;flashEl.classList.add('show');setTimeout(function(){flashEl.classList.remove('show')},2200);}
  function copy(text,said,el,done){
    if(!navigator.clipboard){flash('Copying is blocked here. Select the text and copy it.');return;}
    navigator.clipboard.writeText(text).then(function(){
      flash(said);
      if(el&&done){var o=el.textContent;el.textContent=done;setTimeout(function(){el.textContent=o},2200);}
    }).catch(function(){flash('Copying is blocked here. Select the text and copy it.');});
  }

  var SHARE_TEXT=${j(opts.shareText)};
  var SHARE_URL=${j(opts.shareUrl)};
  var DOMAIN=${j(opts.domain || '')};
  var AEO_URL=${j(opts.aeoUrl || (opts.domain ? 'https://' + opts.domain : ''))};
  var ID=${j(opts.id || '')};
  var SCORE=${j(typeof opts.score === 'number' ? opts.score : null)};
  var BADGE_MD=${j(opts.badgeMd || '')};
  var FIX_PROMPT=${j(opts.fixPrompt || '')};

  // Share and badge.
  var sx=$('shareX');
  if(sx)sx.addEventListener('click',function(){window.open('https://twitter.com/intent/tweet?text='+encodeURIComponent(SHARE_TEXT)+'&url='+encodeURIComponent(SHARE_URL),'_blank','noopener');});
  var sc=$('copyLink');
  if(sc)sc.addEventListener('click',function(){copy(SHARE_URL,'Link copied',sc,'Copied');});
  var cb=$('copyMd');
  if(cb)cb.addEventListener('click',function(){copy(BADGE_MD,'Badge copied',cb,'Copied');});

  // The fix prompt: copy it, or open it in a tool.
  function copyFix(el){copy(FIX_PROMPT,'Prompt copied. Paste it into your coding tool.',el,'Copied');}
  var cf=$('copyFix');
  if(cf)cf.addEventListener('click',function(){copyFix(cf);});
  document.querySelectorAll('[data-copy-fix]').forEach(function(b){b.addEventListener('click',function(){copyFix(b);});});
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
    flash('Prompt copied. Paste it into '+t.label+'.');
    if(t.blank)window.open(t.blank,'_blank','noopener,noreferrer');
  }
  var fgpt=$('fixChatGPT');if(fgpt)fgpt.addEventListener('click',function(){handoff('chatgpt');});
  var fcl=$('fixClaude');if(fcl)fcl.addEventListener('click',function(){handoff('claude');});
  var fcur=$('fixCursor');if(fcur)fcur.addEventListener('click',function(){handoff('cursor');});

  // The picture of the page, and what else this browser kept from the scan.
  function kept(key){try{return JSON.parse(sessionStorage.getItem(key+ID)||'null');}catch(_){return null;}}
  ${PICTURE_SCRIPT}
  var cap=$('picCap');
  if(ID&&drawPicture(ID,$('pg'))&&cap&&cap.getAttribute('data-own'))cap.textContent=cap.getAttribute('data-own');

  // Files only the browser that ran the scan can offer: the raw data, and a DESIGN.md
  // drafted from the page when the site has none.
  var own=ID?kept('slop:raw:'):null;
  function offer(btn,box,name,type,text){
    if(!btn||typeof text!=='string'||!text)return;
    (box||btn).hidden=false;
    btn.addEventListener('click',function(){
      var a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}));
      a.download=name;
      document.body.appendChild(a);a.click();a.remove();
      setTimeout(function(){URL.revokeObjectURL(a.href);},1000);
    });
  }
  if(own){
    offer($('dlRaw'),null,'slop-detect-'+(DOMAIN||'scan')+'.json','application/json',own.json);
    offer($('dlStarter'),$('starter'),'DESIGN.md','text/markdown',own.designMd);
  }

  // Compare with the last time this address was scanned in this tab, in words here and side
  // by side when both results are saved.
  if(ID&&SCORE!==null){
    try{
      var k='slop:last:'+AEO_URL,last=JSON.parse(sessionStorage.getItem(k)||'null');
      var before=last?(last.id===ID?last.before:last.score):null,from=last?(last.id===ID?last.from:last.saved):'';
      if(typeof before==='number'){
        var was=$('bsWas'),d=before-SCORE;
        was.textContent=d>0?'It was '+before+' last time. That is '+d+(d===1?' point':' points')+' better.':d<0?'It was '+before+' last time. That is '+(-d)+(d===-1?' point':' points')+' worse.':'Same score as last time.';
        if(SHARE_URL&&/^[a-z0-9]+$/i.test(from||'')){
          var see=document.createElement('a');
          see.className='link';see.href='/compare/'+from+'/'+ID;see.textContent=d?'See what changed':'Put them side by side';
          was.append(' ',see);
        }
        was.hidden=false;
      }
      sessionStorage.setItem(k,JSON.stringify({id:ID,score:SCORE,before:before,from:from,saved:SHARE_URL?ID:''}));
    }catch(_){}
  }

  // Findings: step through the places, and filter by group.
  document.querySelectorAll('[data-views]').forEach(function(fig){
    var views;try{views=JSON.parse(fig.getAttribute('data-views'));}catch(_){return;}
    var nav=fig.querySelector('.crop-nav');
    if(!nav||!views||views.length<2)return;
    var at=0,svg=fig.querySelector('svg'),sel=fig.querySelector('.crop-sel'),pos=fig.querySelector('.crop-pos'),more=fig.querySelector('.crop-more');
    nav.hidden=false;if(more)more.hidden=true;
    nav.addEventListener('click',function(e){
      var b=e.target.closest('button');if(!b)return;
      at=(at+views.length+(b.hasAttribute('data-next')?1:-1))%views.length;
      var v=views[at];
      svg.setAttribute('viewBox',v.v);
      svg.querySelectorAll('path').forEach(function(p){p.setAttribute('d',v.d);});
      sel.textContent=v.s;
      pos.textContent=(at+1)+' of '+views.length;
    });
  });
  var cats=document.querySelectorAll('[data-cat-jump]');
  cats.forEach(function(b){
    b.addEventListener('click',function(){
      var on=b.getAttribute('aria-pressed')!=='true',key=b.getAttribute('data-cat-jump'),n=0;
      cats.forEach(function(o){if(!o.disabled)o.setAttribute('aria-pressed',o===b&&on?'true':'false');});
      document.querySelectorAll('.f[data-cat]').forEach(function(f){f.hidden=on&&f.getAttribute('data-cat')!==key;if(!f.hidden)n++;});
      var note=$('catNote');
      if(note)note.textContent=on?'Showing '+n+' in '+b.getAttribute('data-name')+'. Press it again to see everything.':'';
    });
  });
  // A mark on the overview can point at a finding that the filter has hidden.
  document.querySelectorAll('.mk-tag a').forEach(function(a){
    a.addEventListener('click',function(){
      var f=document.getElementById(a.getAttribute('href').slice(1));
      if(f&&f.hidden)cats.forEach(function(o){if(o.getAttribute('aria-pressed')==='true')o.click();});
    });
  });

  // /api/aeo counts as a scan, so same-origin browser calls need a fresh, single-use
  // Turnstile token (as the home page sends). The widget is loaded on demand and removed
  // after each token so a second run gets a new one. Resolves null when Turnstile is
  // unavailable; the server decides if that's ok.
  function turnstileToken(){
    return new Promise(function(resolve){
      var host=$('aeoTurnstile');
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

  function showAeo(d){
    var col=d.score>=80?'var(--clean-text)':d.score>=50?'var(--mild-text)':'var(--heavy-text)';
    var av=$('aeoAxisVal');if(av){av.textContent=d.score+'/100';av.style.color=col;av.className='ck-v';}
    var at=$('aeoAxisTier');if(at)at.textContent=d.tier||'';
    var list=$('aeoList');if(list)list.hidden=false;
    d.checks.forEach(function(chk){
      var row=document.querySelector('[data-aeo-id="'+chk.id+'"]');
      if(!row)return;
      var m=row.querySelector('.aeo-mark');
      if(m){m.textContent=chk.passed?'✓':'✗';m.style.color=chk.passed?'var(--clean-text)':'var(--heavy-text)';}
      var det=row.querySelector('.aeo-detail');
      var why=chk.passed?'':(chk.message||chk.detail||'');
      if(det){det.textContent=why;det.hidden=!why;}
    });
    var foot=$('aeoFoot');
    if(foot)foot.textContent=(d.passed?d.passed.length:0)+' of '+d.checks.length+' checks passed, tested '+((d.durationMs||0)/1000).toFixed(1)+' seconds from start to finish.';
  }
  var aeoBtn=$('runAeoBtn');
  if(aeoBtn&&AEO_URL){
    aeoBtn.addEventListener('click',function(){
      aeoBtn.disabled=true;aeoBtn.textContent='Checking…';
      turnstileToken()
        .then(function(token){
          var h={'Content-Type':'application/json'};
          if(token)h['X-Turnstile-Token']=token;
          return fetch('/api/aeo',{method:'POST',headers:h,body:JSON.stringify({url:AEO_URL})});
        })
        .then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d};});})
        .then(function(res){
          if(!res.ok||!res.d||!Array.isArray(res.d.checks))throw new Error((res.d&&(res.d.message||res.d.error))||'The check did not finish.');
          showAeo(res.d);
          aeoBtn.textContent='Check again';aeoBtn.disabled=false;
        })
        .catch(function(err){
          aeoBtn.textContent='Try again';aeoBtn.disabled=false;
          var foot=$('aeoFoot');
          if(foot)foot.textContent=err&&err.message?err.message:'The check did not finish.';
        });
    });
    var keptAeo=ID?kept('slop:aeo:'):null;
    if(keptAeo&&typeof keptAeo.score==='number'&&Array.isArray(keptAeo.checks)){showAeo(keptAeo);aeoBtn.textContent='Check again';}
  }

  var clf=$('claimForm');
  if(clf)clf.addEventListener('submit',function(e){
    e.preventDefault();
    var input=$('claimEmail')||{},email=(input.value||'').trim(),msg=$('claimMsg');
    if(!email||(input.checkValidity&&!input.checkValidity())){
      if(msg)msg.textContent='Enter an email address at your domain.';
      if(input.focus)input.focus();
      return;
    }
    if(msg)msg.textContent='Sending…';
    fetch('/api/watch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({domain:DOMAIN,email:email,list:true})})
      .then(function(r){return r.json().catch(function(){return {};}).then(function(jb){return {ok:r.ok,b:jb};});})
      .then(function(res){if(msg)msg.textContent=res.ok?(res.b.note||'Check your email and confirm. Then this page goes public.'):(res.b.message||res.b.error||'That did not work. Try again.');})
      .catch(function(){if(msg)msg.textContent='No connection. Try again.';});
  });
})();`;
}

// ── components ───────────────────────────────────────────────────────────────

// Which page this is, and when it was checked.
export function DomainHeader({
  slim,
  monitored = false,
  isPrivate = false,
}: {
  slim: any;
  monitored?: boolean;
  isPrivate?: boolean;
}) {
  const scanned = longDate(slim.createdAt);
  return (
    <header class="rh">
      <h1 class="rh-dom">{slim.domain}</h1>
      <p class="rh-scanned">
        {scanned ? `Scanned ${scanned}.` : 'Scan on record.'} Rules{' '}
        {slim.definitionsVersion ? `${slim.definitionsVersion}, ` : ''}
        <Beta />.{monitored ? ' This domain is being watched.' : ''}
      </p>
      {isPrivate ? (
        <p class="rh-scanned">
          Private: we saved nothing, so this result is gone once you leave this page.
        </p>
      ) : null}
    </header>
  );
}

// The score, where it sits on the scale, and the next step.
export function BigScore({
  slim,
  rank,
  findings = [],
  canFix = false,
  target,
  scanWith = 'refresh',
}: {
  slim: any;
  rank?: { n: number; of: number; cleanerThanPct: number } | null;
  findings?: Finding[];
  /** There is a fix prompt on the page to copy. */
  canFix?: boolean;
  /** What "Scan again" scans. */
  target?: string;
  /** How it scans: see SHELL_SCRIPT in _ui.tsx. */
  scanWith?: string;
}) {
  const url = target || slim.finalUrl || slim.url || slim.domain;
  const again = (primary: boolean, label: string) => (
    <a
      class={`btn ${primary ? 'btn-primary' : 'btn-outline'}`}
      href={`/?url=${encodeURIComponent(url)}`}
      data-scan={url}
      data-scan-with={scanWith}
    >
      {label}
    </a>
  );
  if (slim.withheld) {
    return (
      <div class="bs bs-private">
        <div class="bs-top">
          <div class="bs-num">
            —<small>/100</small>
          </div>
          <div class="bs-side">
            <span class="bs-g">Private</span>
          </div>
        </div>
        <p class="bs-next">We publish a score only when the site agrees to it.</p>
        <p class="bs-why">
          The score for {slim.domain} is withheld until the domain owner opts in. What we can show
          is which habits the last scan found (<Beta />
          ).
        </p>
        <div class="bs-actions">
          <a class="btn btn-outline" href="#claim">
            This is my site
          </a>
        </div>
      </div>
    );
  }
  const next = nextStep(slim, findings.length);
  return (
    <div class="bs">
      <div class="bs-top">
        <div class="bs-num">
          {slim.score}
          <small>/100</small>
        </div>
        <div class="bs-side">
          <span class="stb-tier" style={`background:${tierText(slim.tier)}`}>
            {String(slim.tier || '').toUpperCase()}
          </span>
          <span class="bs-g">
            Grade <span class="bs-grade">{slim.grade}</span>
          </span>
        </div>
      </div>
      <Scale score={slim.score} tier={slim.tier} />
      <p class="bs-was" id="bsWas" hidden />
      {next ? <p class="bs-next">{next}</p> : <p class="bs-next">{slim.verdict}</p>}
      <div class="bs-actions">
        {canFix ? (
          <button class="btn btn-primary" type="button" data-copy-fix>
            Copy fix prompt
          </button>
        ) : null}
        {again(!canFix, 'Scan again')}
      </div>
      <p class="bs-hint">
        {canFix
          ? 'Paste the prompt into Claude, Cursor or whatever you built the page with. Then scan again.'
          : 'Scan again after your next redesign to see if anything crept in.'}
      </p>
      <p class="bs-note">
        Lower is better. The scale is an <Beta />, so treat it as a hint.
        {rank ? (
          <>
            {' '}
            Cleaner than <strong>{rank.cleanerThanPct}%</strong> of{' '}
            {rank.of.toLocaleString('en-US')} sites scanned (rank {rank.n}).
          </>
        ) : null}
      </p>
    </div>
  );
}

// Points by group. Each bar is a button that filters the list below it.
export function CategoryBars({
  categories,
  withheld = false,
}: {
  categories: any[];
  withheld?: boolean;
}) {
  const size = (c: any) => (withheld ? c.flagged : c.points);
  const most = Math.max(1, ...categories.map(size));
  return (
    <>
      <div class="cbars" role="group" aria-label="Show one group of findings">
        {categories.map((c) => {
          const n = size(c);
          const sub = !c.flagged
            ? 'none'
            : withheld
              ? `${c.flagged} found`
              : many(c.points, 'point', 'points');
          return (
            <button
              type="button"
              class="cbar-item"
              data-cat-jump={c.key}
              data-name={c.label}
              aria-pressed={n ? 'false' : undefined}
              disabled={!n}
            >
              <span class="cbar-top">
                <span class="cbar-name">{c.label}</span>
                <span class="cbar-sub">{sub}</span>
              </span>
              <span class="cbar-track" aria-hidden="true">
                {n ? (
                  <span class="cbar-fill" style={`width:${Math.round((n / most) * 100)}%`} />
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
      <p class="cat-note" id="catNote" role="status" aria-live="polite" />
    </>
  );
}

// The record says how many habits matched but not which ones.
export function BreakdownUnavailable({ slim }: { slim: any }) {
  return (
    <>
      <h2 class="h2">What the scan found</h2>
      <p class="sec-p">
        {slim.patternsFlagged} of {slim.patternsTotal} habits were found. The breakdown was not
        saved for this scan, so we can't say which ones. Scan {slim.domain} again to see each one
        and where it is.
      </p>
    </>
  );
}

// The elements of a finding by name, for when there is no picture to point at them.
function Places({ where }: { where: Spot[] }) {
  return (
    <ul class="f-places">
      {namePlaces(where).map((place) => (
        <li>{place}</li>
      ))}
    </ul>
  );
}

// Close-ups of one finding, on the green table.
function Crops({ f, page, sheet = 'pg' }: { f: Finding; page: any; sheet?: string }) {
  if (!page) return null;
  const views = cropViews(f.where, page);
  const whole = !views.length;
  if (whole && f.where.length) {
    return (
      <div class="mat mat-none">
        <p>
          This was hidden when we scanned the page, maybe in a closed menu or an animation. Look
          for:
        </p>
        <Places where={f.where} />
      </div>
    );
  }
  if (whole) {
    // Nothing to point at: the habit belongs to the page as a whole, so show its top.
    views.push({ v: cropAround([0, 0, page.width, page.width / 2], page), marks: [], s: '', n: 0 });
  }
  const [first] = views;
  const total = views.reduce((n, v) => n + v.n, 0);
  const label = (v: CropView) => inCode(v.s) + (v.n > 1 ? ` and ${v.n - 1} more` : '');
  const data = views.map((v) => ({
    v: box(v.v),
    d: v.marks.map((r) => bracketPath(r, v.v[2] * 0.045)).join(''),
    s: label(v),
  }));
  return (
    <figure class="mat" data-views={views.length > 1 ? JSON.stringify(data) : undefined}>
      <div class="pic">
        <svg viewBox={data[0].v} role="img" aria-label="Where it is on the page">
          <use href={`#${sheet}`} />
          {first.marks.length ? <Marks rects={first.marks} arm={first.v[2] * 0.045} /> : null}
        </svg>
      </div>
      <figcaption class="crop-bar">
        {whole ? (
          <span>This is about the whole page.</span>
        ) : (
          <>
            <span class="crop-sel">{data[0].s}</span>
            {views.length > 1 ? (
              <>
                <span class="crop-more">
                  {total - first.n} more further {views[1].v[1] > first.v[1] ? 'down' : 'up'}
                </span>
                <span class="crop-nav" hidden>
                  <button type="button" data-prev aria-label="Previous place">
                    Back
                  </button>
                  <span class="crop-pos">1 of {views.length}</span>
                  <button type="button" data-next aria-label="Next place">
                    Next
                  </button>
                </span>
              </>
            ) : null}
          </>
        )}
      </figcaption>
    </figure>
  );
}

// One finding: what it is and what to do about it, next to the place it was found.
export function FindingItem({
  f,
  page = null,
  sheet,
  withheld = false,
  as: As = 'li',
}: {
  f: Finding;
  page?: any;
  /** Which drawing of a page the close-ups cut from. Default: the one from PageSheet. */
  sheet?: string;
  withheld?: boolean;
  as?: any;
}) {
  return (
    <As class="f" id={f.id ? `f-${f.id}` : undefined} data-cat={f.cat}>
      <div>
        <div class={withheld ? undefined : 'f-h'}>
          {withheld ? null : <span class="f-n" data-n={f.n} />}
          <h3 class="f-t">{f.name}</h3>
          {withheld ? null : <span class="f-pts">{many(f.points, 'point', 'points')}</span>}
        </div>
        {f.found && !withheld ? <p class="f-found">{f.found}</p> : null}
        {f.why ? <p class="f-why">{f.why}</p> : null}
        {f.fix ? (
          <p class="f-fix">
            <b>Fix:</b> {f.fix}
          </p>
        ) : null}
        {f.discount && !withheld ? <p class="f-disc">{f.discount}</p> : null}
        {f.id ? (
          <p class="f-rule">
            Rule{' '}
            {PATTERN_BY_ID.has(f.id) ? (
              <a href={`/docs#rule-${f.id}`}>
                <code>{f.id}</code>
              </a>
            ) : (
              <code>{f.id}</code>
            )}
            {f.label && f.label !== f.name ? `, "${f.label}"` : ''}
          </p>
        ) : null}
        {!page && !withheld && f.where.length ? <Places where={f.where} /> : null}
      </div>
      {page ? <Crops f={f} page={page} sheet={sheet} /> : null}
    </As>
  );
}

// Everything that was found, heaviest first.
export function Findings({ slim, view }: { slim: any; view: any }) {
  const { findings, noticed, categories } = view as { findings: Finding[] } & any;
  const { withheld } = slim;
  const page = withheld ? null : slim.page;
  const allowed = allowedBy(slim, "the site's");
  const sum = findings.reduce((n: number, f: Finding) => n + f.points, 0);
  // Records from before the points were stored: the engine counted overlaps once.
  const gap = withheld ? 0 : (slim.score || 0) - sum;
  return (
    <>
      <h2 class="h2">What the scan found</h2>
      {findings.length ? (
        <>
          <p class="sec-p">
            {withheld
              ? `${findings.length === 1 ? 'One habit' : `${findings.length} habits`} that page builders repeat, and what to do about each.`
              : `${findings.length === 1 ? 'One habit adds' : `${findings.length} habits add`} up to ${slim.score} points. Start at the top: the heaviest come first.`}
          </p>
          <CategoryBars categories={categories} withheld={withheld} />
          <ol class={page ? 'fl' : 'fl fl-plain'}>
            {findings.map((f: Finding) => (
              <FindingItem f={f} page={page} withheld={withheld} />
            ))}
          </ol>
          {withheld ? null : (
            <div class="f-end">
              {gap < 0 ? (
                <p class="f-sum">
                  <span>Overlaps, counted once</span>
                  <b>−{-gap} points</b>
                </p>
              ) : null}
              <p class="f-sum">
                <span>Slop score</span>
                <b>{slim.score} of 100</b>
              </p>
            </div>
          )}
        </>
      ) : (
        <p class="sec-p">
          None of the habits we score. Keep it that way: the design checks run again whenever you
          scan.
        </p>
      )}
      {noticed.length ? (
        <p class="nt">
          <b>Also noticed, but not counted:</b>{' '}
          {noticed
            .map((f: Finding, i: number) =>
              i ? f.name.charAt(0).toLowerCase() + f.name.slice(1) : f.name
            )
            .join(', ')}
          . We are still testing these rules, so they add no points.
        </p>
      ) : null}
      {allowed.length ? (
        <p class="nt">
          {allowed.map((a) => (
            <>
              <b>Allowed by {a.file}:</b> {a.names}.{' '}
            </>
          ))}
          {!withheld && typeof slim.rawScore === 'number'
            ? `Without that, the score would be ${slim.rawScore}.`
            : null}
        </p>
      ) : null}
    </>
  );
}

// What to type after `npx slop-detect`: the domain, or the whole address of a sub-page.
function cliTarget(slim: any): string {
  const url = String(slim.finalUrl || slim.url || '');
  try {
    const u = new URL(url);
    if (u.pathname === '/' && !u.search) return slim.domain;
    return shellQuoteArg(url);
  } catch {
    return slim.domain;
  }
}

// Hand the work to a coding tool.
export function FixesPanel({ slim, view, prompt }: { slim: any; view: any; prompt: string }) {
  const drift = (slim.system?.drift || []).length;
  if (!hasFixes(slim, view)) {
    return view.breakdownAvailable ? null : (
      <div id="fixes">
        <h2 class="h2">Get the fix list</h2>
        <p class="sec-p">
          Scan the page again, or run this in a terminal. Both give you a prompt with every fix.
        </p>
        <div class="fx-cli">
          <CodeBlock code={`npx slop-detect ${cliTarget(slim)} --fix`} label="the command" copy />
        </div>
      </div>
    );
  }
  const what = view.fixes.some((f: any) => f.weight > 0)
    ? 'It lists every finding with the reason, the fix and where it is on the page.'
    : `The page matches no habits, but it differs from its DESIGN.md in ${many(drift, 'place', 'places')}. The prompt lists them.`;
  return (
    <div class="fx" id="fixes">
      <div>
        <h2 class="h2">Fix it with your coding tool</h2>
        <p class="sec-p">
          Paste this prompt into the tool you built the page with. {slim.withheld ? '' : what}
        </p>
        <div class="fx-row">
          <Button variant="primary" id="copyFix" label="Copy fix prompt" />
          <Button variant="outline" id="fixClaude" label="Open in Claude" />
          <Button variant="outline" id="fixChatGPT" label="Open in ChatGPT" />
          <Button variant="outline" id="fixCursor" label="Open in Cursor" />
        </div>
        <div class="fx-cli">
          <p>Working in a terminal? This scans the page and prints a fix prompt.</p>
          <CodeBlock code={`npx slop-detect ${cliTarget(slim)} --fix`} label="the command" copy />
        </div>
      </div>
      <pre class="cb cb-wrap fx-pre" tabindex={0} aria-label="The fix prompt">
        <code>{prompt}</code>
      </pre>
    </div>
  );
}

// The checks that aren't part of the slop score.
export function AxisStrip({
  slim,
  writing = [],
  scanWith = 'refresh',
}: {
  slim: any;
  writing?: Finding[];
  scanWith?: string;
}) {
  const { withheld } = slim;
  const copy = slim.axes?.copy || null;
  const craft = slim.craft || null;
  const sys = slim.system || null;
  // Why the page couldn't be compared with a DESIGN.md: 'missing', 'empty' or 'unreachable'.
  const noFile: string | null = sys || withheld ? null : slim.noDesignMd || null;
  const url = slim.finalUrl || slim.url || slim.domain;
  const hidden = (
    <>
      <p class="ck-none">Withheld</p>
      <p class="ck-t">opt-in required</p>
    </>
  );
  const value = (score: number, word: string, color?: string) => (
    <>
      <p class="ck-v">
        {score}
        <small>/100</small>
      </p>
      <p class="ck-t" style={color ? `color:${color}` : undefined}>
        {word}
      </p>
    </>
  );
  const Row = ({ name, what, val, children }: any) => (
    <div class="ck-row">
      <div>
        <h3 class="ck-name">{name}</h3>
        <p class="ck-what">{what}</p>
      </div>
      <div>{val}</div>
      <div class="ck-more">{children}</div>
    </div>
  );
  return (
    <div class="ck">
      <Row
        name="Writing"
        what="Stock phrases and filler in the text. Lower is better."
        val={
          !copy ? (
            <p class="ck-none">Not checked</p>
          ) : withheld ? (
            hidden
          ) : (
            value(copy.score, copy.tier)
          )
        }
      >
        {!copy ? (
          <p>Writing was switched off for this scan.</p>
        ) : withheld ? null : writing.length ? (
          <ul class="ck-list">
            {writing.map((f) => (
              <li>
                <b>{f.name}.</b> {f.found}{' '}
                {f.fix ? (
                  <span class="ck-fix">
                    <b>Fix:</b> {f.fix}
                  </span>
                ) : null}{' '}
                <span class="f-rule">{f.label && f.label !== f.name ? `(${f.label})` : ''}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {copy.thin
              ? 'There was too little text on the page to judge.'
              : 'No stock phrases found.'}
          </p>
        )}
      </Row>
      <Row
        name="Usability basics"
        what="Phone layout, focus outlines, readable labels. Higher is better."
        val={
          !craft ? (
            <p class="ck-none">Not checked</p>
          ) : withheld ? (
            hidden
          ) : (
            value(
              craft.score,
              craft.failed.length ? `${craft.failed.length} of ${craft.total} failed` : 'all passed'
            )
          )
        }
      >
        {!craft ? (
          <p>This scan didn't include them. Scan again to check them.</p>
        ) : withheld ? null : craft.failed.length ? (
          <ul class="ck-list">
            {craft.failed.map((c: any) => (
              <li>
                <b>{plainName(c)}.</b>{' '}
                {plainFix(c.id) ? (
                  <span class="ck-fix">
                    <b>Fix:</b> {plainFix(c.id)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p>All {craft.total} checks passed.</p>
        )}
      </Row>
      <Row
        name="Your own design rules"
        what="Compares the page with the site's DESIGN.md. Higher is better."
        val={
          !sys ? (
            <p class="ck-none">{noFile === 'missing' ? 'None found' : 'Not compared'}</p>
          ) : withheld ? (
            hidden
          ) : (
            value(sys.score, sys.tier, systemAxisColor(sys.score))
          )
        }
      >
        {noFile === 'unreachable' ? (
          <p>
            The site's DESIGN.md didn't load, so there was nothing to compare with.{' '}
            <a
              class="link"
              href={`/?url=${encodeURIComponent(url)}`}
              data-scan={url}
              data-scan-with={`${scanWith} system`}
            >
              Scan again
            </a>
            .
          </p>
        ) : noFile ? (
          <>
            <p>
              {noFile === 'empty'
                ? "The site has a DESIGN.md, but we couldn't read any colors, fonts or sizes from it."
                : "We looked for the site's DESIGN.md and didn't find one."}{' '}
              <a class="link" href="/docs#system">
                See what goes in it
              </a>
              .
            </p>
            <div id="starter" hidden>
              <p>
                We drafted one from the fonts, colors and spacing on this page. Edit it, publish it
                at /DESIGN.md, and scan again.
              </p>
              <Button variant="outline" small id="dlStarter" label="Download DESIGN.md" />
            </div>
          </>
        ) : !sys ? (
          <p>
            If the site has a DESIGN.md file with its colors, fonts and spacing, we can check that
            the page still follows it.{' '}
            <a
              class="link"
              href={`/?url=${encodeURIComponent(url)}`}
              data-scan={url}
              data-scan-with={`${scanWith} system`}
            >
              Scan and compare
            </a>{' '}
            or{' '}
            <a class="link" href="/docs#system">
              see how to write one
            </a>
            .
          </p>
        ) : withheld ? null : (sys.drift || []).length ? (
          <ul class="ck-list">
            {sys.drift.map((d: any) => (
              <li>{d.message || d.id}</li>
            ))}
          </ul>
        ) : (
          <p>The page follows its DESIGN.md.</p>
        )}
      </Row>
      <Row
        name="AI readability"
        what="Can search and AI crawlers fetch, read and cite the page? Higher is better."
        val={
          <>
            <p class="ck-none" id="aeoAxisVal">
              Not checked
            </p>
            <p class="ck-t" id="aeoAxisTier" />
          </>
        }
      >
        <p id="aeoFoot">
          {AEO_CHECKS.length} checks on robots.txt, indexing and the text in the raw HTML. They run
          live and take a few seconds.
        </p>
        <Button variant="outline" small id="runAeoBtn" label="Check it now" />
        <div id="aeoTurnstile" />
        <div class="aeo-list" id="aeoList" hidden>
          {(AEO_CHECKS as any[]).map((chk) => (
            <div class="aeo-row" data-aeo-id={chk.id}>
              <span class="aeo-mark" aria-hidden="true" />
              <span>
                {aeoName(chk)}
                <span class="aeo-detail" hidden />
              </span>
            </div>
          ))}
        </div>
      </Row>
      <p class="aeo-foot">
        None of these change the slop score. All of them are part of the same <Beta />.{' '}
        <button class="link link-btn" type="button" id="dlRaw" hidden>
          Download everything the scan measured (JSON)
        </button>
      </p>
    </div>
  );
}

// ── how the page compares (the public page of a domain) ──────────────────────

// Score over time. The scale runs from 0 at the bottom, with the two tier limits drawn in.
export function ScoreOverTime({ points }: { points: any[] }) {
  // The line stretches with the column; the words around it are HTML and keep their size.
  const top = Math.min(100, Math.max(40, ...points.map((p) => p.score + 6)));
  const x = (i: number) => ((100 * i) / (points.length - 1)).toFixed(2);
  const y = (s: number) => (100 * (1 - s / top)).toFixed(2);
  const last = points[points.length - 1];
  const delta = last.score - points[0].score;
  const when = (p: any) => p.t || p.createdAt;
  const sameDay = longDate(when(points[0]), false) === longDate(when(last), false);
  const day = (p: any) => longDate(when(p), sameDay);
  // Under the line: the first and the last day, or two times of one day.
  const ends = [points[0], last].map((p) => longDate(when(p), sameDay, 'short'));
  if (sameDay) ends[1] = ends[1].split(', ')[1];
  // Daily scans sit closer together than a dot is wide: then only the last one gets a dot.
  const dots = points
    .map((p, i) => ({ p, i }))
    .filter(({ i }) => points.length <= 16 || i === points.length - 1);
  return (
    <div>
      <h3 class="ch-h">Score over time</h3>
      <p class="ch-p">
        {delta === 0
          ? 'No change since the first scan.'
          : `${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'point' : 'points'} ${delta < 0 ? 'better' : 'worse'} than the first scan.`}{' '}
        Lower is better.
      </p>
      <div
        class="ct"
        role="img"
        aria-label={`Slop score over ${points.length} scans: ${points[0].score} on ${day(points[0])}, ${last.score} on ${day(last)}`}
      >
        <div class="ct-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            {[0, 10, 28].map((s) => (
              <path class="ct-grid" d={`M0 ${y(s)}H100`} />
            ))}
            <path d={points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.score)}`).join('')} />
          </svg>
          {[0, 10, 28].map((s) => (
            <span class="ct-y" style={`top:${y(s)}%`}>
              {s}
            </span>
          ))}
          {dots.map(({ p, i }) => (
            <i
              class="ct-dot"
              style={`left:${x(i)}%;top:${y(p.score)}%`}
              title={`${day(p)}: ${p.score}`}
            />
          ))}
          <b class="ct-now" style={`top:${y(last.score)}%`}>
            {last.score}
          </b>
        </div>
        <p class="ct-x">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </p>
      </div>
    </div>
  );
}

// How free of habits each group is, next to the average site. The average appears only
// once at least five sites are in it.
function GroupBars({
  categories,
  catAvg = null,
  catAvgCount = 0,
}: {
  categories: any[];
  catAvg?: number[] | null;
  catAvgCount?: number;
}) {
  const avg =
    !!catAvg &&
    catAvg.length === categories.length &&
    catAvgCount >= 5 &&
    catAvg.every((v) => typeof v === 'number' && Number.isFinite(v))
      ? catAvg
      : null;
  const pct = (v: number) => Math.round(clamp01(v) * 100);
  return (
    <div>
      <h3 class="ch-h">Clear of habits, by group</h3>
      <p class="ch-p">100% means nothing in that group was found. Higher is better.</p>
      <div class="ch">
        {categories.map((c, i) => (
          <div
            class="cv"
            title={`${c.label}: ${pct(c.cleanFraction)}%${avg ? `, average ${pct(avg[i])}%` : ''}`}
          >
            <span>{c.label}</span>
            <span class="cv-track">
              <span class="cv-fill" style={`width:${pct(c.cleanFraction)}%`} />
              {avg ? <span class="cv-avg" style={`left:${pct(avg[i])}%`} /> : null}
            </span>
            <span class="cv-n">{pct(c.cleanFraction)}%</span>
          </div>
        ))}
        {avg ? (
          <p class="cv-key">
            <span>
              <i />
              this page
            </span>
            <span>
              <i class="is-avg" />
              average of {catAvgCount.toLocaleString('en-US')} sites
            </span>
          </p>
        ) : null}
      </div>
    </div>
  );
}

// Sites of the same kind from the benchmark set. A site that hasn't opted in by email
// never shows a score here.
function Neighbors({
  categoryLabel,
  rows,
  origin,
  stats = null,
}: {
  categoryLabel: string;
  rows: any[];
  origin: string;
  stats?: { count: number; avgScore: number } | null;
}) {
  return (
    <div>
      <h3 class="ch-h">{categoryLabel} neighbors</h3>
      <p class="ch-p">
        {stats ? (
          <>
            Category aggregate: {stats.count} sites with an average score of {stats.avgScore} (
            <Beta />
            ).
          </>
        ) : (
          <>
            Scores of other sites need their owner's opt-in (<Beta />
            ).
          </>
        )}
      </p>
      <div class="nb">
        {rows.map((r) => (
          <a
            class={`nb-row${r.you ? ' nb-you' : ''}`}
            href={`${origin}/score/${encodeURIComponent(r.domain)}`}
          >
            <span class="nb-name">
              {r.you || r.listed ? <span class="nb-rank">#{r.rank}</span> : null}
              {r.domain}
            </span>
            <span class="nb-score">
              {r.you || r.listed ? (
                <>
                  {r.score}
                  <span class="nb-grade" style={`color:${tierText(r.tier)}`}>
                    {r.grade}
                  </span>
                </>
              ) : (
                'opt-in required'
              )}
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}

function Distribution({
  dist,
  score,
  tier,
}: {
  dist: number[];
  score: number | null;
  tier: string | null;
}) {
  const bins = new Array(25).fill(0);
  let total = 0;
  for (let i = 0; i <= 100; i++) {
    const n = dist[i] || 0;
    bins[Math.min(24, Math.floor(i / 4))] += n;
    total += n;
  }
  return (
    <div>
      <h3 class="ch-h">All {total.toLocaleString('en-US')} sites scanned</h3>
      <p class="ch-p">How many sites landed at each score. Lower is better.</p>
      <div class="ch">
        <ScoreHistogram bins={bins} binSize={4} score={score} tier={tier} noun="sites" />
      </div>
    </div>
  );
}

// Each part appears only when there is enough stored data to draw it honestly.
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
  const withheld = !!slim?.withheld;
  const points = withheld
    ? []
    : (history || []).filter((h) => typeof h.score === 'number').slice(-30);
  const totalScans = dist ? dist.reduce((s, n) => s + (n || 0), 0) : 0;
  const showTime = points.length >= 2;
  const showGroups = !withheld && categories.length > 0;
  // Without this site's own score on it, the spread says nothing about the page.
  const showDist = !withheld && !!dist && totalScans >= 5;
  const showNeighbors = !!neighbors?.rows?.length;
  if (!showTime && !showDist && !showNeighbors && !showGroups) return null;
  return (
    <div class="analytics">
      {showTime ? <ScoreOverTime points={points} /> : null}
      {showGroups ? (
        <GroupBars categories={categories} catAvg={catAvg} catAvgCount={catAvgCount} />
      ) : null}
      {showDist ? (
        <Distribution dist={dist as number[]} score={slim.score} tier={slim.tier} />
      ) : null}
      {showNeighbors ? (
        <Neighbors
          categoryLabel={neighbors!.categoryLabel}
          rows={neighbors!.rows}
          origin={origin}
          stats={(neighbors as any)?.stats || null}
        />
      ) : null}
    </div>
  );
}

// Send it to someone, or put the badge on the site.
export function ShareEmbed({
  slim,
  origin,
  pageUrl,
  links = [],
}: {
  slim: any;
  origin: string;
  /** Where the badge points: the domain's public page. */
  pageUrl: string;
  links?: { href: string; label: string }[];
}) {
  const badgeMd = `[![slop](${origin}/badge/${slim.domain}.svg)](${pageUrl})`;
  return (
    <div class="sh" id="embed">
      <div>
        <h2 class="h2">Share it</h2>
        <div class="sh-row">
          <Button variant="outline" id="copyLink" label="Copy link" />
          <Button variant="outline" id="shareX" label="Post on X" />
          <Button
            variant="outline"
            label="Post on LinkedIn"
            href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(pageUrl)}`}
            target="_blank"
          />
        </div>
        {links.length ? (
          <p class="sh-links">
            {links.map((l) => (
              <>
                <a class="link" href={l.href}>
                  {l.label}
                </a>
                <br />
              </>
            ))}
          </p>
        ) : null}
      </div>
      <div>
        <h2 class="h2">Put the badge on your site</h2>
        <p class="sec-p">
          {slim.withheld
            ? 'The badge shows the score once the owner has opted in.'
            : 'It shows the latest score for the domain and updates by itself.'}
        </p>
        <div class="sh-badge">
          {slim.withheld ? null : (
            <LiveBadge tier={slim.tier} grade={slim.grade} score={slim.score} />
          )}
          <Button variant="outline" small id="copyMd" label="Copy badge code" />
        </div>
        <pre class="cb cb-wrap" id="badgeMd">
          <code>{badgeMd}</code>
        </pre>
      </div>
    </div>
  );
}

// Owners publish their score here. A listed domain gets a link back to the site, marked
// as user-submitted; an unclaimed one gets the form and no link.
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
      <div class="claim" id="claim">
        <h2 class="h2">Listed in the directory</h2>
        <p class="sec-p">
          The owner of{' '}
          <a class="link" href={`https://${slim.domain}`} rel="ugc nofollow noopener">
            {slim.domain}
          </a>{' '}
          confirmed this page and made the score public. It is listed in the{' '}
          <a class="link" href={`${origin}/directory`}>
            directory
          </a>
          .
        </p>
      </div>
    );
  }
  return (
    <div class="claim" id="claim">
      <h2 class="h2">Claim this page</h2>
      <p class="sec-p">
        If {slim.domain} is yours, confirm it by email. Then the score is public, the site is listed
        in the directory, and you hear from us if it slips after a redesign.
      </p>
      <form id="claimForm" class="claim-form" novalidate>
        <label class="sr-only" for="claimEmail">
          Your email address
        </label>
        <input
          id="claimEmail"
          type="email"
          inputmode="email"
          autocomplete="email"
          placeholder={`you@${slim.domain}`}
          required
        />
        <Button variant="primary" type="submit" label="Send the link" />
      </form>
      <p id="claimMsg" class="claim-msg" role="status" aria-live="polite" />
    </div>
  );
}

// ── loading and failed states ────────────────────────────────────────────────

// Reachable on /score/:domain?preview=loading. The home page has its own live version.
export function ResultLoading({ domain }: { domain: string }) {
  return (
    <Message
      busy
      heading={domain}
      field={
        <Frame>
          <p class="frame-h">Looking at the page.</p>
          <p class="frame-p">What it finds is marked here in a moment.</p>
        </Frame>
      }
    >
      <p class="lead">scanning…</p>
    </Message>
  );
}

// The score could not be read. Says so, and offers the two things that help.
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
    <Message
      heading="Score unavailable"
      field={
        <Frame>
          <p class="frame-h">The fault is ours.</p>
          <p class="frame-p">This has nothing to do with {domain}.</p>
        </Frame>
      }
    >
      <p class="lead">
        {message} The scanner itself is working; reading the saved result failed. Retry in a moment,
        or scan {domain} again.
      </p>
      <p class="go">
        <Button variant="primary" href={`${origin}/score/${domain}`} label="Retry" />
        <a
          class="btn btn-outline"
          href={`${origin}/?url=${encodeURIComponent(domain)}`}
          data-scan={domain}
        >
          Scan {domain}
        </a>
      </p>
    </Message>
  );
}

// The result itself: the marked-up page, the findings, the fix prompt, the other checks.
export function ResultBody({
  slim,
  view,
  prompt,
  canFix,
  isPrivate = false,
}: {
  slim: any;
  view: any;
  prompt: string;
  canFix: boolean;
  isPrivate?: boolean;
}) {
  const target = slim.finalUrl || slim.url || slim.domain;
  const scanWith = isPrivate ? 'refresh private' : 'refresh';
  return (
    <>
      <PageSheet page={slim.page} />
      <div class="split">
        <div class="split-text">
          <DomainHeader slim={slim} isPrivate={isPrivate} />
          <BigScore
            slim={slim}
            findings={view.findings}
            canFix={canFix}
            target={target}
            scanWith={scanWith}
          />
        </div>
        <div class="split-field">
          {slim.page ? (
            <Overview slim={slim} findings={view.findings} isPrivate={isPrivate} />
          ) : (
            <OverviewNote
              title="Want to see where?"
              url={target}
              label={`Scan ${slim.domain}`}
              scanWith={scanWith}
            >
              This scan was saved without the places where things were found. Scan the page again
              and every finding is marked here.
            </OverviewNote>
          )}
        </div>
      </div>

      <section class="wrap sec">
        {view.breakdownAvailable ? (
          <Findings slim={slim} view={view} />
        ) : (
          <BreakdownUnavailable slim={slim} />
        )}
      </section>

      {canFix || !view.breakdownAvailable ? (
        <section class="wrap sec">
          <FixesPanel slim={slim} view={view} prompt={prompt} />
        </section>
      ) : null}

      <section class="wrap sec">
        <h2 class="h2">Other checks on this page</h2>
        <AxisStrip slim={slim} writing={view.writing} scanWith={scanWith} />
      </section>
    </>
  );
}

// A result that was not stored: a private scan, or a scan while storage is down. There is
// no address to send the visitor to, so /api/scan returns this and the home page shows it
// in place. `id` exists only in the browser, where it files the picture and the raw data.
export function unsavedResult(slim: any): { id: string; html: string; script: string } {
  const view = buildResultView(slim);
  const prompt = assembleFixPrompt(slim, view);
  const canFix = hasFixes(slim, view);
  const node = (
    <>
      <ResultBody slim={slim} view={view} prompt={prompt} canFix={canFix} isPrivate />
      <p class="wrap unsaved-end">
        <button class="btn btn-primary" type="button" id="newScan">
          Scan another page
        </button>
        <a class="link" id="monitorNudgeLink" href="#monitor">
          Get an email if {slim.domain} gets worse
        </a>
      </p>
    </>
  );
  return {
    id: slim.id,
    html: node.toString(),
    script: resultScript({
      shareText: '',
      shareUrl: '',
      fixPrompt: prompt,
      domain: slim.domain,
      aeoUrl: slim.finalUrl || slim.url || slim.domain,
      id: slim.id,
      score: slim.score,
    }),
  };
}
