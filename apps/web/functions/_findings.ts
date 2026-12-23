// What a visitor reads about one finding: a plain name, why it counts and how to fix it
// (the words live in the engine, packages/core/src/plain-words.ts), one measured fact
// about their page, and where it is.
//
// slimFindings() runs at scan time, while the evidence still exists, and its short
// output is stored with the result (see slimResult in _data.ts). It carries strings
// from the scanned page, so everything here is sanitized and capped.

import { plainName, sanitizeUntrustedScalar, scorePatterns } from '@slop-detect/core';

export { aeoName, plainFix, plainName, plainWhy } from '@slop-detect/core';

// ── measured facts ───────────────────────────────────────────────────────────
const clean = (v: unknown, max = 60) => sanitizeUntrustedScalar(v, max);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const many = (n: number, one: string, more: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const pct = (v: unknown) => Math.round(num(v) * 100);
// "Inter, sans-serif" → "Inter"
const face = (v: unknown) =>
  clean(
    String(v ?? '')
      .split(',')[0]
      .replace(/["'`]/g, ''),
    40
  );

const FACTS: Record<string, (e: any) => string | null> = {
  slop_fonts: (e) => {
    const share = pct(e.ratio);
    if (e.heroIsSlop && e.heroFam) {
      const rest = share >= 10 ? `, and so is ${share > 99 ? 'all' : `${share}%`} of the text` : '';
      return `The headline is set in ${face(e.heroFam)}${rest}.`;
    }
    return share ? `${share}% of the text uses a default font.` : null;
  },
  purple_accent: (e) =>
    num(e.filledCtas) ? `${many(e.filledCtas, 'button is', 'buttons are')} purple.` : null,
  gradient_text: (e) =>
    num(e.count) > 1
      ? `${num(e.count)} pieces of text are filled with a gradient.`
      : 'One piece of text is filled with a gradient.',
  gradient_backgrounds: (e) =>
    num(e.bgElements)
      ? `${many(e.bgElements, 'gradient', 'gradients')} across ${many(num(e.sections), 'section', 'sections')}.`
      : null,
  accent_stripe: (e) =>
    num(e.stripeCards)
      ? `${many(e.stripeCards, 'card has', 'cards have')} a thick colored edge.`
      : null,
  glassmorphism: (e) =>
    num(e.glassCount) ? `${many(e.glassCount, 'see-through panel', 'see-through panels')}.` : null,
  colored_glows: (e) =>
    num(e.glowCount)
      ? `${many(e.glowCount, 'element has', 'elements have')} a colored shadow.`
      : null,
  centered_hero: (e) =>
    e.fontSize
      ? `A centered ${Math.round(num(e.fontSize))}px headline in ${face(e.family) || 'a default font'}.`
      : null,
  hero_eyebrow_pill: (e) => (e.text ? `It says "${clean(e.text, 60)}".` : null),
  perma_dark_mode: (e) =>
    num(e.totalParas)
      ? `${num(e.greyParas)} of ${num(e.totalParas)} paragraphs are mid-grey.`
      : null,
  icon_card_grid: (e) =>
    num(e.maxGroupSize) ? `${num(e.maxGroupSize)} matching cards, each with an icon.` : null,
  numbered_steps: (e) => (num(e.bestRun) ? `${num(e.bestRun)} numbered steps in a row.` : null),
  stat_banner: (e) =>
    num(e.clusterSize) ? `${num(e.clusterSize)} oversized numbers side by side.` : null,
  faq_accordion: (e) =>
    num(e.detailsCount)
      ? `${many(e.detailsCount, 'fold-out question', 'fold-out questions')}.`
      : null,
  gradient_letter_avatars: (e) =>
    num(e.count) ? `${num(e.count)} people are shown as initials on a circle.` : null,
  bento_grid: (e) => (num(e.children) ? `${num(e.children)} rounded cards in mixed sizes.` : null),
  aurora_mesh_gradient: (e) =>
    num(e.blobs) ? `${many(e.blobs, 'blurred shape', 'blurred shapes')} behind the content.` : null,
  ai_sparkle_badges: (e) => {
    const n = num(e.emojiHits) + num(e.svgHits);
    return n ? `${many(n, 'sparkle', 'sparkles')} on the page.` : null;
  },
  cream_default_bg: (e) => (e.surface ? `The page background is ${clean(e.surface, 24)}.` : null),
  low_contrast_text: (e) =>
    num(e.fails)
      ? `${num(e.fails)} of ${num(e.checked)} text blocks miss the minimum contrast.`
      : null,
  crushed_tracking: (e) =>
    num(e.count)
      ? `${many(e.count, 'heading has its', 'headings have their')} letters pulled together.`
      : null,
  oversized_hero_h1: (e) =>
    e.fontSize ? `${num(e.chars)} characters set at ${Math.round(num(e.fontSize))}px.` : null,
  nested_cards: (e) =>
    num(e.nested) ? `${many(e.nested, 'card sits', 'cards sit')} inside another card.` : null,
  flat_type_hierarchy: (e) =>
    e.ratio ? `Every size falls between ${num(e.min)}px and ${num(e.max)}px.` : null,
};

// Quoted examples for the writing checks ("leverage", "seamless").
function quoted(e: any): string | null {
  const list: unknown[] = Array.isArray(e?.topWords)
    ? e.topWords.map((w: any) => w?.word)
    : Array.isArray(e?.samples)
      ? e.samples.map((s: any) => (typeof s === 'string' ? s : s?.text))
      : [];
  const words = list
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .slice(0, 3)
    .map((s) => `"${clean(s, 40)}"`);
  return words.length ? `For example ${words.join(', ')}.` : null;
}

// One short measured sentence about this page, or null when there is nothing concrete
// to say. Never throws: evidence comes from someone else's page.
export function foundText(p: { id?: string; evidence?: any } | null): string | null {
  if (!p || !p.evidence || typeof p.evidence !== 'object') return null;
  try {
    const fact = FACTS[p.id || ''];
    const out = fact ? fact(p.evidence) : quoted(p.evidence);
    return out ? clean(out, 160) : null;
  } catch {
    return null;
  }
}

// ── places on the page ───────────────────────────────────────────────────────
// s: selector · r: [x, y, width, height] in page pixels at the scan's 1280px width.
export type Spot = { s: string; r?: [number, number, number, number] };

const int = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.round(num(v))));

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
    const spot: Spot = { s: clean(s, 120) };
    const r = loc?.rect;
    if (r && num(r.width) > 0 && num(r.height) > 0) {
      spot.r = [int(r.x, 20000), int(r.y, 200000), int(r.width, 20000), int(r.height, 200000)];
    }
    out.push(spot);
  }
  return out;
}

// ── points ───────────────────────────────────────────────────────────────────
// Why a finding can count for less than its full weight. Keyed by the engine's
// adjustment rule ids (packages/core/src/design-score.ts).
const DISCOUNTS: Record<string, (other: string) => string> = {
  slop_fonts_co_signal: () => 'On its own this adds no points.',
  purple_accent_co_signal: () => 'On its own this adds no points.',
  slop_fonts_centered_hero_cap: () => 'Counted together with the default font, 8 points at most.',
  overlapping_evidence_dedup: (other) =>
    other
      ? `Same elements as "${other}", so it isn't counted twice.`
      : "It overlaps another finding, so it isn't counted twice.",
};

export function discountText(d: unknown): string | null {
  if (!Array.isArray(d) || typeof d[0] !== 'string') return null;
  const say = DISCOUNTS[d[0]];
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

// The stored form of a scan's triggered design rules.
export function slimFindings(data: any): SlimFinding[] {
  const points = new Map<string, number>();
  for (const e of data?.evidence || []) {
    if (e && typeof e.id === 'string') points.set(e.id, num(e.scoreDelta));
  }
  const discounts = new Map<string, [string, string?]>();
  for (const a of data?.adjustments || []) {
    if (!a || !(num(a.delta) < 0) || typeof a.targetPatternId !== 'string') continue;
    const other = (a.patternIds || []).find((id: any) => id !== a.targetPatternId);
    discounts.set(
      a.targetPatternId,
      other ? [String(a.ruleId), String(other)] : [String(a.ruleId)]
    );
  }
  return (data?.patterns || [])
    .filter((p: any) => p && p.triggered)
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
      fixed.has(p?.id) ? { ...p, triggered: false } : p
    );
    out.push(scorePatterns(left).score);
  }
  return out;
}
