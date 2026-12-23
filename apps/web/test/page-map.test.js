// The page map (functions/_pagemap.ts): the grey outline and the picture a result is drawn
// on, and where the marks and their names go. The scanned page can answer with anything,
// and nothing here may slow a scan down or change it.

import { test, expect } from 'vitest';
import {
  cleanOutline,
  cropViews,
  mapPage,
  outlineRects,
  placeTags,
  takePagePicture,
} from '../functions/_pagemap.ts';

const PAGE = { width: 1280, height: 4000 };
const outline = (blocks) => ({ ...PAGE, base: 9, blocks });
const inside = ([x, y, w, h], [X, Y, W, H]) =>
  x >= X - 0.5 && y >= Y - 0.5 && x + w <= X + W + 0.5 && y + h <= Y + H + 0.5;

test('an outline is rebuilt from numbers, whatever the page sent', () => {
  for (const raw of [
    null,
    7,
    'x',
    [],
    {},
    { blocks: 'x' },
    { width: 10, height: 10, blocks: [] },
  ]) {
    expect(cleanOutline(raw)).toBe(null);
  }
  const evil = '"/><script>alert(1)</script>';
  const clean = cleanOutline({
    width: '1280',
    height: 1e12,
    base: evil,
    title: evil,
    blocks: [
      [10, 10, 200, 40, 'h', 2],
      [evil, evil, 300, 80, 'b', evil],
      [0, 0, 500, 60, evil, 3],
      [0, 0, 1, 1, 't', 3],
      { 0: 5 },
      [5, 5, 400, 90, 't', 3, 1e6, evil],
    ],
  });
  expect(clean).toEqual({
    width: 1280,
    height: 30000,
    base: 0,
    blocks: [
      [10, 10, 200, 40, 'h', 2],
      [0, 0, 300, 80, 'b', 0],
      [5, 5, 400, 90, 't', 3, 60],
    ],
  });
  expect(outlineRects(clean)).toMatch(
    /^(?:<rect(?: (?:x|y|width|height|rx|stroke-width)="\d+"| (?:fill|stroke)="(?:#[0-9A-F]{6}|none)")+\/>)+$/
  );
  const many = Array.from({ length: 500 }, (_, i) => [0, i * 8, 100, 7, 'b', 4]);
  expect(cleanOutline(outline(many)).blocks.length).toBe(120);
});

test('close-ups stay on the page and hold the places they are for', () => {
  const where = [
    { s: 'h1', r: [190, 200, 900, 150] },
    { s: 'h1 span', r: [320, 270, 640, 80] },
    { s: 'footer a', r: [1200, 3960, 60, 20] },
    { s: 'body', r: [0, 0, 1280, 4000] },
    { s: 'nowhere' },
    { s: 'off', r: [100, 9000, 50, 50] },
  ];
  const views = cropViews(where, PAGE);
  expect(views[0].s).toBe('h1');
  expect(views[0].n, 'places next to each other share one close-up').toBe(2);
  expect(views.reduce((n, v) => n + v.n, 0)).toBe(4);
  for (const { v, marks } of views) {
    expect(inside(v, [0, 0, PAGE.width, PAGE.height])).toBe(true);
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) expect(inside(m, v)).toBe(true);
  }
  expect(cropViews([], PAGE)).toEqual([]);
});

// A tag's box in pixels. The name's width is an estimate, the same one placeTags uses.
const boxOf = (tag, lines, W, H) => {
  const w = Math.max(...lines.map((l) => l.length)) * 7.1 + 16;
  const h = lines.length * 19 + 5;
  const x = tag.left != null ? (tag.left / 100) * W : W - (tag.right / 100) * W - w;
  const y = tag.top != null ? (tag.top / 100) * H : H - (tag.bottom / 100) * H - h;
  return [x, y, w, h];
};
const overlap = (a, b) =>
  Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) *
  Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));

test('names stay inside the figure and off each other', () => {
  const W = 600;
  const H = 480;
  const marks = Array.from({ length: 14 }, (_, i) => ({
    rect: [(i % 4) * 140 + 10, Math.floor(i / 4) * 110 + 20, 120, 60],
    lines: [`Finding number ${i} 4`],
  }));
  const tags = placeTags(marks, W, H);
  const boxes = tags.flatMap((t, i) => (t ? [boxOf(t, marks[i].lines, W, H)] : []));
  expect(boxes.length).toBeGreaterThan(6);
  boxes.forEach((a, i) => {
    expect(inside(a, [0, 0, W, H]), `tag ${i}`).toBe(true);
    for (const b of boxes.slice(i + 1)) expect(overlap(a, b)).toBeLessThan(1);
  });
});

test('a name moves off the page’s own text when there is room, and gives up when there is none', () => {
  const mark = { rect: [200, 100, 200, 60], lines: ['Gradient text 6'] };
  const above = [180, 70, 260, 26]; // where the name would go first
  const free = boxOf(placeTags([mark], 600, 300)[0], mark.lines, 600, 300);
  expect(overlap(free, above)).toBeGreaterThan(0);
  const moved = boxOf(placeTags([mark], 600, 300, [above])[0], mark.lines, 600, 300);
  expect(overlap(moved, above)).toBeLessThan(1);
  expect(placeTags([{ rect: [2, 2, 40, 10], lines: ['Too long to fit here 6'] }], 60, 20)).toEqual([
    null,
  ]);
});

test('a name never makes a short word disappear when it can lie on a background instead', () => {
  const background = { rect: [0, 40, 600, 260], lines: ['Gradient backgrounds'] };
  const pill = { rect: [260, 70, 60, 16], lines: ['Pill above the headline', 'Sparkle icons'] };
  const menu = [390, 26, 34, 12]; // one word, right where the name would go first
  const tags = placeTags([background, pill], 600, 420, [menu]);
  const box = boxOf(tags[1], pill.lines, 600, 420);
  expect(overlap(box, menu)).toBeLessThan(1);
  expect(overlap(box, background.rect), 'it lies on the background').toBeGreaterThan(0);
  expect(overlap(box, pill.rect), 'and next to its own mark').toBeLessThan(1);
});

test('marks follow the elements when the page moved after it was scored', async () => {
  const signals = {
    gradient_text: {
      triggered: true,
      locations: [
        { selector: 'h1 span', rect: { x: 10, y: 500, width: 200, height: 40 } },
        { selector: 'h2 span', rect: { x: 10, y: 900, width: 200, height: 40 } },
      ],
    },
    quiet: {
      triggered: false,
      locations: [{ selector: 'p', rect: { x: 1, y: 1, width: 1, height: 1 } }],
    },
  };
  let asked = '';
  const result = await mapPage(async (script) => {
    asked = script;
    return {
      ...outline([[0, 0, 1280, 60, 'b', 8]]),
      spots: [
        [10, 540, 200, 40],
        ['<b>', null, -1, 0],
      ],
    };
  }, signals);
  expect(result.blocks.length).toBe(1);
  expect(asked).toContain('"h1 span"');
  expect(asked, 'rules that found nothing are not looked up').not.toContain('["p",');
  expect(signals.gradient_text.locations[0].rect.y).toBe(540);
  expect(signals.gradient_text.locations[1].rect.y, 'nonsense is ignored').toBe(900);
});

test('decoration that starts outside the page keeps its real position', async () => {
  const rect = { x: -140, y: -120, width: 520, height: 420 };
  const signals = {
    aurora_mesh_gradient: { triggered: true, locations: [{ selector: 'div.orb', rect }] },
  };
  let asked = '';
  await mapPage(async (script) => {
    asked = script;
    return { ...outline([[0, 0, 1280, 60, 'b', 8]]), spots: [[-160, -90, 520, 420]] };
  }, signals);
  expect(asked, 'looked up where it really is').toContain('["div.orb",-140,-120,520,420]');
  expect(signals.aurora_mesh_gradient.locations[0].rect).toEqual({
    x: -160,
    y: -90,
    width: 520,
    height: 420,
  });
});

test('a page that never answers, or breaks, costs the outline and nothing else', async () => {
  const started = Date.now();
  expect(await mapPage(() => new Promise(() => {}), {}, { timeoutMs: 40 })).toBe(null);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(await mapPage(() => Promise.reject(new Error('closed')), {})).toBe(null);
  expect(await mapPage(async () => ({ blocks: 3 }), null)).toBe(null);
});

test('the picture: the whole page first, then the close-ups, within its time', async () => {
  const shots = [];
  const page = {
    async screenshot(options) {
      shots.push(options.clip);
      return Buffer.from('jpeg');
    },
  };
  const views = [
    [0, 0, 1280, 1100],
    [300, 200, 600, 300],
    [100, 3300, 600, 300],
  ];
  const parts = await takePagePicture(page, outline([]), views);
  expect(parts.map((p) => [p.x, p.y, p.w, p.h])).toEqual([[0, 0, 1280, 4000], ...views]);
  expect(parts.every((p) => /^data:image\/jpeg;base64,/.test(p.src))).toBe(true);
  expect(shots[0].scale).toBe(0.5);

  expect(await takePagePicture(page, null, views)).toBe(null);
  const stuck = { screenshot: () => new Promise(() => {}) };
  expect(await takePagePicture(stuck, outline([]), views, { timeoutMs: 120 })).toBe(null);
  const broken = { screenshot: () => Promise.reject(new Error('closed')) };
  expect(await takePagePicture(broken, outline([]), views)).toBe(null);
});
