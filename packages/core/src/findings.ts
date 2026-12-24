// What people read about one finding: one measured fact about their page, where it is,
// how many points it adds and why it can add fewer than its weight. The name, the reason
// and the fix of a rule are in plain-words.ts.
//
// The site, the terminal and the pull request comment all use this. slimFindings() runs
// at scan time, while the evidence still exists; the site stores its short output with the
// result. It carries strings from the scanned page, so everything is sanitized and capped.
//
// This file ends up in the same bundle as the page script, so its helpers have names that
// no rule uses for a local variable (see AGENTS.md).

import { scorePatterns } from './design-score.js';
import { nameInSentence, plainName } from './plain-words.js';
import { sanitizeUntrustedScalar } from './sanitize.js';

// ── measured facts ───────────────────────────────────────────────────────────
const factClean = (v: unknown, max = 60) => sanitizeUntrustedScalar(v, max);
// Words quoted from the page, without its emoji. Sparkles have a rule of their own, a wide
// character pushes a terminal's columns out of line, and a page that quotes ✨ scores like
// one that uses it.
const factQuote = (v: unknown, max: number) =>
  factClean(
    String(v ?? '').replace(/[\u2729\u2734\u2735]|\ufe0f|\u200d|\p{Emoji_Presentation}/gu, ''),
    max
  );
const factNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const factMany = (n: number, one: string, more: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const factPct = (v: unknown) => Math.round(factNum(v) * 100);
// "Inter, sans-serif" → "Inter"
const factFace = (v: unknown) =>
  factClean(
    String(v ?? '')
      .split(',')[0]
      .replace(/["'`]/g, ''),
    40
  );

const RULE_FACTS: Record<string, (e: any) => string | null> = {
  slop_fonts: (e) => {
    const share = factPct(e.ratio);
    if (e.heroIsSlop && e.heroFam) {
      const rest = share >= 10 ? `, and so is ${share > 99 ? 'all' : `${share}%`} of the text` : '';
      return `The headline is set in ${factFace(e.heroFam)}${rest}.`;
    }
    return share ? `${share}% of the text uses a default font.` : null;
  },
  purple_accent: (e) =>
    factNum(e.filledCtas) ? `${factMany(e.filledCtas, 'button is', 'buttons are')} purple.` : null,
  gradient_text: (e) =>
    factNum(e.count) > 1
      ? `${factNum(e.count)} pieces of text are filled with a gradient.`
      : 'One piece of text is filled with a gradient.',
  gradient_backgrounds: (e) =>
    factNum(e.bgElements)
      ? `${factMany(e.bgElements, 'gradient', 'gradients')} across ${factMany(factNum(e.sections), 'section', 'sections')}.`
      : null,
  accent_stripe: (e) =>
    factNum(e.stripeCards)
      ? `${factMany(e.stripeCards, 'card has', 'cards have')} a thick colored edge.`
      : null,
  glassmorphism: (e) =>
    factNum(e.glassCount)
      ? `${factMany(e.glassCount, 'see-through panel', 'see-through panels')}.`
      : null,
  colored_glows: (e) =>
    factNum(e.glowCount)
      ? `${factMany(e.glowCount, 'element has', 'elements have')} a colored shadow.`
      : null,
  centered_hero: (e) =>
    e.fontSize
      ? `A centered ${Math.round(factNum(e.fontSize))}px headline in ${factFace(e.family) || 'a default font'}.`
      : null,
  hero_eyebrow_pill: (e) => {
    const says = factQuote(e.text, 60);
    return says ? `It says "${says}".` : null;
  },
  perma_dark_mode: (e) =>
    factNum(e.totalParas)
      ? `${factNum(e.greyParas)} of ${factNum(e.totalParas)} paragraphs are mid-grey.`
      : null,
  icon_card_grid: (e) =>
    factNum(e.maxGroupSize)
      ? `${factNum(e.maxGroupSize)} matching cards, each with an icon.`
      : null,
  numbered_steps: (e) =>
    factNum(e.bestRun) ? `${factNum(e.bestRun)} numbered steps in a row.` : null,
  stat_banner: (e) =>
    factNum(e.clusterSize) ? `${factNum(e.clusterSize)} oversized numbers side by side.` : null,
  faq_accordion: (e) =>
    factNum(e.detailsCount)
      ? `${factMany(e.detailsCount, 'fold-out question', 'fold-out questions')}.`
      : null,
  gradient_letter_avatars: (e) =>
    factNum(e.count) ? `${factNum(e.count)} people are shown as initials on a circle.` : null,
  bento_grid: (e) =>
    factNum(e.children) ? `${factNum(e.children)} rounded cards in mixed sizes.` : null,
  aurora_mesh_gradient: (e) =>
    factNum(e.blobs)
      ? `${factMany(e.blobs, 'blurred shape', 'blurred shapes')} behind the content.`
      : null,
  ai_sparkle_badges: (e) => {
    // An unlabelled icon scores half a hit, so count the icons, not the hits.
    const n = factNum(e.count) || Math.ceil(factNum(e.emojiHits) + factNum(e.svgHits));
    return n ? `${factMany(n, 'sparkle', 'sparkles')} on the page.` : null;
  },
  cream_default_bg: (e) =>
    e.surface ? `The page background is ${factClean(e.surface, 24)}.` : null,
  low_contrast_text: (e) =>
    factNum(e.fails)
      ? `${factNum(e.fails)} of ${factNum(e.checked)} text blocks miss the minimum contrast.`
      : null,
  crushed_tracking: (e) =>
    factNum(e.count)
      ? `${factMany(e.count, 'heading has its', 'headings have their')} letters pulled together.`
      : null,
  oversized_hero_h1: (e) =>
    e.fontSize
      ? `${factNum(e.chars)} characters set at ${Math.round(factNum(e.fontSize))}px.`
      : null,
  nested_cards: (e) =>
    factNum(e.nested)
      ? `${factMany(e.nested, 'card sits', 'cards sit')} inside another card.`
      : null,
  flat_type_hierarchy: (e) =>
    e.ratio ? `Every size falls between ${factNum(e.min)}px and ${factNum(e.max)}px.` : null,
};

// Quoted examples for the writing checks ("leverage", "seamless").
function factQuotes(e: any): string | null {
  const list: unknown[] = Array.isArray(e?.topWords)
    ? e.topWords.map((w: any) => w?.word)
    : Array.isArray(e?.samples)
      ? e.samples.map((s: any) => (typeof s === 'string' ? s : s?.text))
      : [];
  const words = list
    .map((s) => (typeof s === 'string' ? factQuote(s, 40) : ''))
    .filter(Boolean)
    .slice(0, 3)
    .map((s) => `"${s}"`);
  return words.length ? `For example ${words.join(', ')}.` : null;
}

// One short measured sentence about this page, or null when there is nothing concrete
// to say. Never throws: evidence comes from someone else's page.
export function foundText(p: { id?: string; evidence?: any } | null): string | null {
  if (!p || !p.evidence || typeof p.evidence !== 'object') return null;
  try {
    const fact = RULE_FACTS[p.id || ''];
    const out = fact ? fact(p.evidence) : factQuotes(p.evidence);
    return out ? factClean(out, 160) : null;
  } catch {
    return null;
  }
}

// ── places on the page ───────────────────────────────────────────────────────
// s: selector · r: [x, y, width, height] in page pixels at the scan's 1280px width.
export type Spot = { s: string; r?: [number, number, number, number] };

const spotInt = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.round(factNum(v))));

// Up to five places on the page.
export function whereFound(p: { locations?: any[]; evidence?: any } | null): Spot[] {
  const list = Array.isArray(p?.locations)
    ? p.locations
    : Array.isArray(p?.evidence?.locations)
      ? p.evidence.locations
      : [];
  const out: Spot[] = [];
  for (const loc of list) {
    if (out.length >= 5) break;
    const s = typeof loc === 'string' ? loc : loc?.selector;
    if (typeof s !== 'string' || !s.trim()) continue;
    const spot: Spot = { s: factClean(s, 120) };
    const r = loc?.rect;
    if (r) {
      // Only the part that is on the page: decoration often starts above or left of it.
      const left = factNum(r.x);
      const top = factNum(r.y);
      const width = spotInt(factNum(r.width) + Math.min(0, left), 20000);
      const height = spotInt(factNum(r.height) + Math.min(0, top), 200000);
      if (width && height) spot.r = [spotInt(left, 20000), spotInt(top, 200000), width, height];
    }
    out.push(spot);
  }
  return out;
}

// ── points ───────────────────────────────────────────────────────────────────
// Why a finding can count for less than its full weight. Keyed by the engine's
// adjustment rule ids (packages/core/src/design-score.ts).
const POINT_DISCOUNTS: Record<string, (other: string) => string> = {
  slop_fonts_co_signal: () => 'On its own this adds no points.',
  purple_accent_co_signal: () => 'On its own this adds no points.',
  copy_co_occurrence_gate: () => 'On its own this adds no points.',
  slop_fonts_centered_hero_cap: () => 'Counted together with the default font, 8 points at most.',
  overlapping_evidence_dedup: (other) =>
    other
      ? `Same elements as "${other}", so it isn't counted twice.`
      : "It overlaps another finding, so it isn't counted twice.",
};

export function discountText(d: unknown): string | null {
  if (!Array.isArray(d) || typeof d[0] !== 'string') return null;
  const say = POINT_DISCOUNTS[d[0]];
  return say ? say(typeof d[1] === 'string' ? plainName({ id: d[1] }) : '') : null;
}

// Heaviest first. Ties keep the catalogue's order, so the list, the numbers on the
// picture and `path` below always agree.
export function heaviestFirst<T extends { points?: number; weight?: number }>(list: T[]): T[] {
  const worth = (t: T) => t.points ?? t.weight ?? 0;
  return list
    .map((t, i) => ({ t, i }))
    .sort((a, b) => worth(b.t) - worth(a.t) || (b.t.weight || 0) - (a.t.weight || 0) || a.i - b.i)
    .map(({ t }) => t);
}

export type SlimFinding = {
  id: string;
  label: string;
  short: string;
  weight: number;
  points?: number;
  discount?: [string, string?];
  found?: string;
  where?: Spot[];
};

// The stored form of a scan's triggered design rules, without those the site's own files
// allow: they cost nothing (see allowedFindings).
export function slimFindings(data: any): SlimFinding[] {
  const points = new Map<string, number>();
  for (const e of data?.evidence || []) {
    if (e && typeof e.id === 'string') points.set(e.id, factNum(e.scoreDelta));
  }
  const discounts = new Map<string, [string, string?]>();
  for (const a of data?.adjustments || []) {
    if (!a || !(factNum(a.delta) < 0) || typeof a.targetPatternId !== 'string') continue;
    const other = (a.patternIds || []).find((id: any) => id !== a.targetPatternId);
    discounts.set(
      a.targetPatternId,
      other ? [String(a.ruleId), String(other)] : [String(a.ruleId)]
    );
  }
  return (data?.patterns || [])
    .filter((p: any) => p && p.triggered && !p.waived)
    .map((p: any) => {
      const out: SlimFinding = { id: p.id, label: p.label, short: p.short, weight: p.weight };
      if (points.has(p.id)) out.points = points.get(p.id);
      const discount = discounts.get(p.id);
      if (discount) out.discount = discount;
      const found = foundText(p);
      if (found) out.found = found;
      const where = whereFound(p);
      if (where.length) out.where = where;
      return out;
    });
}

// What the page would score after fixing the first finding, the first two, and so on.
// Rescored by the engine rather than subtracted, because removing one finding can bring
// back points another one was discounted for.
export function fixPath(data: any): number[] {
  const order = heaviestFirst(slimFindings(data)).filter((f) => f.weight > 0);
  const fixed = new Set<string>();
  const out: number[] = [];
  for (const f of order.slice(0, 24)) {
    fixed.add(f.id);
    const left = (data.patterns || []).map((p: any) =>
      p?.waived || fixed.has(p?.id) ? { ...p, triggered: false } : p
    );
    out.push(scorePatterns(left).score);
  }
  return out;
}

// Rules that matched, but that the site's own files allow, so they cost nothing.
export type AllowedFinding = { id: string; label: string; short: string; by?: string };

export function allowedFindings(data: any): AllowedFinding[] {
  return (data?.patterns || [])
    .filter((p: any) => p && p.waived)
    .map((p: any) => {
      const out: AllowedFinding = { id: p.id, label: p.label, short: p.short };
      // Nothing here means DESIGN.md.
      if (p.waiverSource === 'config' || p.waiverSource === 'inline') out.by = p.waiverSource;
      return out;
    });
}

// The same for people: "your DESIGN.md" allows "purple buttons, default font".
export function allowedBy(data: any, whose = 'your'): Array<{ file: string; names: string }> {
  const list: AllowedFinding[] = data?.allowed || allowedFindings(data);
  const files: Array<[string, string]> = [
    ['', `${whose} DESIGN.md`],
    ['config', `${whose} .sloprc.json`],
    ['inline', 'a slop-ignore mark in the page'],
  ];
  return files.flatMap(([by, file]) => {
    const names = list.filter((f) => (f.by || '') === by).map((f) => nameInSentence(f));
    return names.length ? [{ file, names: names.join(', ') }] : [];
  });
}
