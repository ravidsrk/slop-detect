// The three diagrams in the READMEs and guides. They are SVG files under public/media,
// written by `bun run pages:build` like the static pages, so their numbers come from the
// engine and a test notices when they lag. GitHub and npm show them as plain images:
// nothing may load from outside, so the typefaces travel inside the file.

import { BRAND_CSS } from '../functions/_brand.js';
import { CARD_FONTS } from '../functions/_card-fonts.js';
import { CHECKS } from '../functions/_docs.js';

const token = (name: string): string => {
  const hex = new RegExp(`--${name}:(#[0-9A-Fa-f]{6})`).exec(BRAND_CSS)?.[1];
  if (!hex) throw new Error(`no color token --${name}`);
  return hex;
};
const C = {
  table: token('field'),
  text: token('d-text'),
  quiet: token('f-text-2'),
  line: token('f-text-3'),
  sheet: token('panel'),
  ink: token('text'),
  inkQuiet: token('text-3'),
  good: token('clean-dark'),
};
const FONTS = CARD_FONTS.trim()
  .split('\n')
  .filter((rule) => rule.includes("'Libre Franklin'"))
  .join('');

const W = 1000;
const PAD = 48;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

type Style = { size?: number; bold?: boolean; fill?: string; end?: boolean };
const text = (x: number, y: number, s: string, { size = 17, bold, fill, end }: Style = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}"${bold ? ' font-weight="600"' : ''}` +
  `${end ? ' text-anchor="end"' : ''} fill="${fill || C.text}">${esc(s)}</text>`;

function drawing(height: number, label: string, parts: string[]): string {
  return (
    `<!-- Built from apps/web/pages/diagrams.ts by \`bun run pages:build\`. -->\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" ` +
    `viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(label)}">\n` +
    `<style>${FONTS}text{font-family:'Libre Franklin',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif}</style>\n` +
    `<rect width="${W}" height="${height}" fill="${C.table}"/>\n` +
    `${parts.join('\n')}\n</svg>\n`
  );
}

// ── the five checks ──────────────────────────────────────────────────────────
const LOOKS_AT: Record<string, string> = {
  design: 'Fonts, colors, effects and layouts',
  copy: 'Buzzwords and stock phrases',
  craft: 'Contrast, focus, buttons, phones',
  system: 'The page against your DESIGN.md',
  aeo: 'What AI crawlers can fetch and read',
};

function fiveChecks(): string {
  const row = 92;
  const x0 = 392;
  const width = W - PAD - x0;
  const rows = CHECKS.map((c, i) => {
    const y = 62 + i * row;
    const lower = c.better === 'lower';
    const bands = c.bands.length > 1 ? c.bands : [99, 1];
    // The end to aim for is lit, whichever side of the scale it is on.
    const lit = lower ? 0 : bands.length - 1;
    let at = 0;
    const track = bands.map((n, b) => {
      const from = x0 + (at / 100) * width + (b ? 1 : 0);
      at += n;
      const to = x0 + (at / 100) * width - (b < bands.length - 1 ? 1 : 0);
      const fill = b === lit ? `fill="${C.good}"` : `fill="${C.text}" fill-opacity="0.2"`;
      return `<rect x="${from.toFixed(1)}" y="${y - 14}" width="${(to - from).toFixed(1)}" height="14" ${fill}/>`;
    });
    const aim = `${c.better} is better`;
    return [
      text(PAD, y, c.name, { size: 21, bold: true }),
      text(PAD, y + 27, LOOKS_AT[c.key], { fill: C.quiet }),
      ...track,
      text(x0, y + 27, lower ? c.goal : aim, lower ? { bold: true } : { fill: C.quiet }),
      text(W - PAD, y + 27, lower ? aim : c.goal, {
        end: true,
        ...(lower ? { fill: C.quiet } : { bold: true }),
      }),
    ].join('');
  });
  const label = CHECKS.map(
    (c) => `${c.name}: ${c.rules} rules, ${c.better} is better, aim for ${c.goal}.`
  );
  return drawing(62 + CHECKS.length * row - 28, `The five checks. ${label.join(' ')}`, rows);
}

// ── boxes and arrows ─────────────────────────────────────────────────────────
type Box = { x: number; y: number; w: number; h: number; title: string; lines: string[] };
const tall = (lines: number) => 64 + (lines - 1) * 25 + 24;
function box({ x, y, w, h, title, lines }: Box, sheet = false): string {
  const paint = sheet ? `fill="${C.sheet}"` : `fill="none" stroke="${C.line}" stroke-opacity="0.6"`;
  const half = sheet ? 0 : 0.5;
  return (
    `<rect x="${x + half}" y="${y + half}" width="${w - 2 * half}" height="${h - 2 * half}" rx="4" ${paint}/>` +
    text(x + 18, y + 34, title, { size: 19, bold: true, fill: sheet ? C.ink : C.text }) +
    lines
      .map((s, i) =>
        text(x + 18, y + 64 + i * 25, s, { size: 16, fill: sheet ? C.inkQuiet : C.quiet })
      )
      .join('')
  );
}
const arrow = (d: string, x: number, y: number) =>
  `<path d="${d}" fill="none" stroke="${C.line}" stroke-width="1.5"/>` +
  `<path d="M${x - 7} ${y - 5}L${x} ${y}L${x - 7} ${y + 5}" fill="none" stroke="${C.line}" stroke-width="1.5"/>`;

const rules = (key: string) => CHECKS.find((c) => c.key === key)?.rules ?? 0;

// ── how a scan runs ──────────────────────────────────────────────────────────
function howAScanRuns(): string {
  const top = { y: 44, h: tall(4) };
  const low = { y: 44 + tall(4) + 36, h: tall(2) };
  const mid = (top.y + low.y + low.h) / 2;
  const page: Box = {
    ...{ x: PAD, y: mid - tall(3) / 2, w: 172, h: tall(3), title: 'Your page' },
    lines: ['A public address,', 'a preview deploy', 'or localhost'],
  };
  const look: Box[] = [
    {
      ...{ x: 266, w: 216, ...top, title: 'A real browser' },
      lines: [
        'Chromium, 1280 × 800,',
        'once the fonts are in.',
        'Reads the styles the',
        'page ends up with.',
      ],
    },
    {
      ...{ x: 266, w: 216, ...low, title: 'A plain request' },
      lines: ['No scripts, the way an', 'AI crawler reads.'],
    },
  ];
  const checks: Box[] = [
    {
      ...{ x: 528, w: 206, ...top, title: 'The rules' },
      lines: [
        `${rules('design')} for design`,
        `${rules('copy')} for writing`,
        `${rules('craft')} for usability basics`,
        `${rules('system')} for your DESIGN.md`,
      ],
    },
    {
      ...{ x: 528, w: 206, ...low, title: 'The rules' },
      lines: [`${rules('aeo')} for AI readability`],
    },
  ];
  const answer: Box = {
    ...{ x: 780, y: mid - tall(3) / 2, w: 172, h: tall(3), title: 'The answer' },
    lines: ['Scores, 0 to 100', 'Marks on the page', 'A fix prompt'],
  };
  const from = page.x + page.w;
  const into = answer.x;
  const rowMid = (b: { y: number; h: number }) => b.y + b.h / 2;
  const a = rowMid(top);
  const b = rowMid(low);
  return drawing(
    low.y + low.h + 44,
    `How a scan runs. Your page is opened in a real browser and checked against ${rules('design')} design, ${rules('copy')} writing, ${rules('craft')} usability and ${rules('system')} design system rules. A plain request checks ${rules('aeo')} things AI crawlers need. The answer has scores from 0 to 100, where each finding is, and a fix prompt.`,
    [
      box(page, true),
      ...look.map((x) => box(x)),
      ...checks.map((x) => box(x)),
      box(answer, true),
      ...[a, b].map((y, i) => {
        const side = mid + (i ? 20 : -20);
        const [first, second] = [look[i], checks[i]];
        const out = first.x + first.w;
        const done = second.x + second.w;
        return (
          arrow(`M${from} ${side}H${from + 23}V${y}H${first.x - 1}`, first.x - 2, y) +
          arrow(`M${out} ${y}H${second.x - 1}`, second.x - 2, y) +
          arrow(`M${done} ${y}H${done + 23}V${side}H${into - 1}`, into - 2, side)
        );
      }),
    ]
  );
}

// ── how a rule earns its points ──────────────────────────────────────────────
function howARuleEarnsPoints(): string {
  const y = 48;
  const h = tall(3);
  const steps: Omit<Box, 'x' | 'y' | 'h'>[] = [
    { w: 190, title: 'A new rule', lines: ['Shown on results.', 'Counts 0 points.'] },
    {
      w: 196,
      title: 'Measured',
      lines: ['On sites that were', 'kept apart while it', 'was being tuned.'],
    },
    {
      w: 212,
      title: 'The bar',
      lines: ['3 times as common', 'on template pages, and', 'no more false alarms.'],
    },
    { w: 162, title: 'Points', lines: ['From the next', 'rules version on.'] },
  ];
  const gap = (W - 2 * PAD - steps.reduce((n, s) => n + s.w, 0)) / (steps.length - 1);
  let x = PAD;
  const boxes = steps.map((s) => {
    const b = { ...s, x: Math.round(x), y, h };
    x += s.w + gap;
    return b;
  });
  const back = y + h + 40;
  const bar = boxes[2].x + boxes[2].w / 2;
  const home = boxes[0].x + boxes[0].w / 2;
  return drawing(
    back + 58,
    'How a rule earns its points. A new rule is shown but counts 0 points. It is measured on sites kept apart while it was tuned. It has to be 3 times as common on template pages, without more false alarms. Then it gets points from the next rules version on. Otherwise it stays at 0.',
    [
      ...boxes.map((b, i) => box(b, i === boxes.length - 1)),
      ...boxes.slice(1).map((b, i) => {
        const end = boxes[i].x + boxes[i].w;
        return arrow(`M${end} ${y + h / 2}H${b.x - 1}`, b.x - 2, y + h / 2);
      }),
      `<path d="M${bar} ${y + h}V${back}H${home}V${y + h + 2}" fill="none" stroke="${C.line}" stroke-width="1.5"/>` +
        `<path d="M${home - 5} ${y + h + 9}L${home} ${y + h + 2}L${home + 5} ${y + h + 9}" fill="none" stroke="${C.line}" stroke-width="1.5"/>`,
      text(home + 16, back + 28, 'Not there yet? It stays at 0 points.', {
        fill: C.quiet,
        size: 16,
      }),
    ]
  );
}

export const diagrams = (): { path: string; text: string }[] => [
  { path: 'media/five-axis-model.svg', text: fiveChecks() },
  { path: 'media/architecture-pipeline.svg', text: howAScanRuns() },
  { path: 'media/calibration-funnel.svg', text: howARuleEarnsPoints() },
];
