// The page map (functions/_pagemap.ts): the grey outline and the picture a result is drawn
// on, and where the marks and their names go. The scanned page can answer with anything,
// and nothing here may slow a scan down or change it.

import { test, expect } from 'vitest';
import {
  cleanOutline,
  cropViews,
  mapPage,
  outlineRects,
  nameWidth,
  placeTags,
  takePagePicture,
  TAG_SMALL,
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
const boxOf = (tag, lines, W, H, size) => {
  const w = Math.max(...lines.map((l) => nameWidth(l, size)));
  const h = size ? lines.length * size.line + size.ends : lines.length * 19 + 5;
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

test('names laid out for a small picture still fit when it is shown larger', () => {
  // The places of a real page, as shares of the picture, with the names of real rules.
  const places = [
    { rect: [0.7, 0.02, 0.26, 0.02], lines: ['Default font'] },
    { rect: [0.44, 0.13, 0.11, 0.03], lines: ['Pill above the headline', 'Sparkle icons'] },
    { rect: [0.25, 0.24, 0.5, 0.07], lines: ['Gradient text'] },
    { rect: [0.01, 0.07, 0.98, 0.46], lines: ['Gradient backgrounds'] },
    { rect: [0.35, 0.42, 0.17, 0.05], lines: ['Purple buttons', 'Colored glow'] },
    { rect: [0.04, 0.59, 0.91, 0.19], lines: ['Row of icon cards'] },
    { rect: [0.04, 0.88, 0.91, 0.05], lines: ['Row of big numbers'] },
  ];
  const on = (W, H) =>
    places.map((p) => ({ ...p, rect: p.rect.map((n, i) => n * (i % 2 ? H : W)) }));
  const tags = placeTags(on(380, 332), 380, 332, [], TAG_SMALL);
  expect(tags, 'every one has a name').not.toContain(null);
  for (const W of [380, 430, 480, 519]) {
    const H = (W * 332) / 380;
    const boxes = tags.map((t, i) => boxOf(t, places[i].lines, W, H, TAG_SMALL));
    boxes.forEach((a, i) => {
      expect(inside(a, [0, 0, W, H]), `${places[i].lines} at ${W}`).toBe(true);
      for (const b of boxes.slice(i + 1)) expect(overlap(a, b), `at ${W}`).toBeLessThan(1);
    });
  }
});

test('a name does not hide the small thing it points at', () => {
  const pill = { rect: [150, 30, 60, 14], lines: ['Pill above the headline', 'Sparkle icons'] };
  const headline = [90, 50, 180, 30];
  const [tag] = placeTags([pill], 380, 332, [headline], TAG_SMALL);
  expect(overlap(boxOf(tag, pill.lines, 380, 332, TAG_SMALL), pill.rect)).toBeLessThan(1);
});

test('one name gives way when another fits nowhere else', () => {
  const W = 300;
  const H = 60;
  const short = { rect: [150, 34, 60, 24], lines: ['Glow'] };
  const long = { rect: [4, 34, 292, 24], lines: ['A name as long as the picture'] };
  const at = (mark, tag) => boxOf(tag, mark.lines, W, H);
  // On its own, each of them goes above its mark, where there is room for one.
  const alone = [short, long].map((mark) => at(mark, placeTags([mark], W, H)[0]));
  expect(overlap(...alone)).toBeGreaterThan(0);
  const [a, b] = placeTags([short, long], W, H);
  expect(at(long, b)).toEqual(alone[1]);
  expect(a).toBeTruthy();
  expect(overlap(at(short, a), at(long, b))).toBeLessThan(1);
});

test('a name may lie on small text, but not across the headline of the page', () => {
  const mark = { rect: [10, 40, 280, 40], lines: ['Default font'] };
  // The same lines everywhere a name could go, once as small text and once as a headline.
  const lines = [4, 28, 52, 76, 100].map((y) => [0, y, 300, 12]);
  const over = (kind) => placeTags([mark], 300, 120, lines.map((l) => [...l, kind]))[0]; // prettier-ignore
  expect(over('t')).toBeTruthy();
  expect(over('h')).toBe(null);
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
  expect(asked, 'looked up where it really is').toContain('["div.orb",-140,-120,520,420,');
  expect(signals.aurora_mesh_gradient.locations[0].rect).toEqual({
    x: -160,
    y: -90,
    width: 520,
    height: 420,
  });
});

test('a place where nothing can be seen has no position, once the page has been scrolled', async () => {
  const placed = async (options) => {
    const locations = [10, 500, 900].map((y) => ({
      selector: `.at-${y}`,
      rect: { x: 10, y, width: 200, height: 40 },
    }));
    // The page answers with each box, and how much of it shows. The first is a closed menu.
    const spots = [0, 1, 0.4].map((shows, i) => [10, [10, 500, 900][i], 200, 40, shows]);
    const signals = { nested_cards: { triggered: true, locations } };
    await mapPage(
      async () => ({ ...outline([[0, 0, 1280, 60, 'b', 8]]), spots }),
      signals,
      options
    );
    expect(locations.map((l) => l.selector)).toEqual(['.at-10', '.at-500', '.at-900']);
    return locations.map((l) => l.rect?.y);
  };
  expect(await placed({ wake: true })).toEqual([undefined, 500, 900]);
  // Without scrolling, whatever fades in later on is still invisible. That says nothing.
  expect(await placed({})).toEqual([10, 500, 900]);
});

test('a page that never answers, or breaks, costs the outline and nothing else', async () => {
  const started = Date.now();
  expect(await mapPage(() => new Promise(() => {}), {}, { timeoutMs: 40 })).toBe(null);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(await mapPage(() => Promise.reject(new Error('closed')), {})).toBe(null);
  expect(await mapPage(async () => ({ blocks: 3 }), null)).toBe(null);
});

test('the picture: the page, the overview, then the close-ups, within its time', async () => {
  const shots = [];
  let scripts = true;
  const page = {
    async setJavaScriptEnabled(on) {
      scripts = on;
    },
    async screenshot(options) {
      expect(scripts, 'nothing may move the page now').toBe(false);
      shots.push(options.clip);
      return Buffer.from('jpeg');
    },
  };
  const tall = { ...outline([]), height: 9000 };
  const overview = [0, 0, 1280, 1100];
  const near = [300, 200, 600, 300];
  const nearToo = [300, 900, 600, 300];
  const [far, farToo, farther] = [6000, 7000, 8000].map((y) => [100, y, 600, 300]);
  const parts = await takePagePicture(page, tall, overview, [
    [near, farToo, nearToo],
    [far, farther],
  ]);
  // Each finding opens with its first place, so those come first: the ones that the picture
  // of the whole page doesn't reach before the rest. `nearToo` is on that picture already.
  expect(parts.map((p) => [p.x, p.y, p.w, p.h])).toEqual([
    [0, 0, 1280, 5200],
    overview,
    far,
    near,
    farToo,
    farther,
  ]);
  expect(parts.every((p) => /^data:image\/jpeg;base64,/.test(p.src))).toBe(true);
  expect(shots[0].scale).toBe(0.5);

  expect(await takePagePicture(page, null, overview)).toBe(null);
  const stuck = { screenshot: () => new Promise(() => {}) };
  expect(await takePagePicture(stuck, tall, overview, [], { timeoutMs: 120 })).toBe(null);
  const broken = { screenshot: () => Promise.reject(new Error('closed')) };
  expect(await takePagePicture(broken, tall, overview)).toBe(null);
  const closed = { ...broken, setJavaScriptEnabled: broken.screenshot };
  expect(await takePagePicture(closed, tall, overview)).toBe(null);
});
