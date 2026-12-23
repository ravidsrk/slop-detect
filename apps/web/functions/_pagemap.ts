// The page map: what the result page draws its marks on.
//
// Two layers, both optional, neither of them able to change a score:
//
//   outline  A grey block diagram of the page (rectangles only, no text, no images).
//            Small enough to store with the result, so shared links have it too.
//   picture  A half-size JPEG of the page. Returned to the person who ran the scan
//            when they ask for it, and never stored (see public/privacy.md).
//
// Everything runs after scoring, in one page call: find the elements the findings
// point at, optionally scroll once so lazy pictures and fade-in sections appear, wait a
// moment for the elements that are still invisible, then measure them again together with
// the outline. Measuring them together keeps the marks on top of the right things when the
// page moved in between.

import { sanitizeUntrustedScalar } from '@slop-detect/core';

// [x, y, width, height, kind, tone, lines]
//   kind  b filled box · c outlined box · i picture · h heading line · t text block
//   tone  0 black … 9 white
export type OutlineBlock = [number, number, number, number, string, number, number?];
export type Outline = { width: number; height: number; base: number; blocks: OutlineBlock[] };

const MAX_BLOCKS = 120;
const MAX_HEIGHT = 30000;
// The picture of the page stops here. Further down there are close-ups, and the outline
// where those are missing.
const PICTURE_MAX_HEIGHT = 5200;
const PICTURE_SCALE = 0.5;
const CLOSEUP_WIDTH = 1040;
// That picture, the overview and up to 15 close-ups: about half a megabyte in all.
export const PICTURE_PARTS = 17;
// How long scrolling and waiting may go on, in milliseconds. A page that takes a second to
// draw one frame, as some 3D scenes do, needs up to three times that to finish its round.
const WAKE_MS = 3000;
// An element that shows less than this, from 0 to 1, is invisible.
const INVISIBLE = 0.05;

// Page-side code, kept as a string so bundlers can't rewrite it. `spots` is a list of
// [selector, x, y, width, height, finding]; selectors are not unique, so each one is
// matched to the element that sits where the finding said it was.
function pageMapScript(spots: unknown[], wake: boolean): string {
  return `(async function (spots, wake) {
  function pause(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function box(el) {
    var r = el.getBoundingClientRect();
    return [r.left + window.scrollX, r.top + window.scrollY, r.width, r.height];
  }
  var found = spots.map(function (s) {
    var best = null, near = 60;
    try {
      var list = document.querySelectorAll(s[0]);
      for (var i = 0; i < list.length && i < 500; i++) {
        var r = box(list[i]);
        var d = Math.abs(r[0] - s[1]) + Math.abs(r[1] - s[2]) + Math.abs(r[2] - s[3]) + Math.abs(r[3] - s[4]);
        if (d < near) { near = d; best = list[i]; }
      }
    } catch (e) {}
    return best;
  });

  // How much shows of each element, from 0 to 1. Nothing does when it, or something it lies
  // in, is see-through or cuts it off. What is cut off the browser works out for us. About
  // an element that the page has taken out since, we can't tell: 1.
  function look() {
    return new Promise(function (done) {
      if (!found.some(Boolean)) return done(shows);
      var cut = new Set(), late;
      var finish = function () {
        clearTimeout(late);
        watch.disconnect();
        done(found.map(function (el) {
          if (!el || !el.isConnected) return 1;
          var o = cut.has(el) ? 0 : 1;
          for (; o && el; el = el.parentElement) o *= parseFloat(getComputedStyle(el).opacity);
          return o;
        }));
      };
      var watch = new IntersectionObserver(function (list) {
        list.forEach(function (e) {
          var r = e.intersectionRect;
          if (e.intersectionRatio < 0.05 && r.width * r.height < 2500) cut.add(e.target);
        });
        finish();
      }, { rootMargin: '100000px' }); // the whole page, not only the part on the screen
      found.forEach(function (el) { if (el && el.isConnected) watch.observe(el); });
      late = setTimeout(finish, 200);
    });
  }

  var shows = found.map(function () { return 1; });
  if (wake) {
    var stop = performance.now() + ${WAKE_MS};
    var go = function (top) {
      window.scrollTo({ top: top, behavior: 'instant' });
      return pause(60);
    };
    var end = Math.min(document.documentElement.scrollHeight, ${PICTURE_MAX_HEIGHT} + 800);
    for (var top = 0; top < end && performance.now() < stop; top += 700) await go(top);
    // Whether nothing shows at any place of the finding that place n belongs to.
    var dark = function (n) {
      return !spots.some(function (s, m) { return s[5] === spots[n][5] && shows[m] >= ${INVISIBLE}; });
    };
    // Further down, only to findings like that.
    shows = await look();
    for (var f = 0; f < found.length && performance.now() < stop; f++) {
      var at = found[f] && dark(f) ? found[f].getBoundingClientRect() : null;
      if (at && (at.bottom < 0 || at.top > window.innerHeight)) await go(at.top + window.scrollY - 300);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    // Sections fade in and animations play: wait until every finding has something to show.
    var was, wait = 260;
    do {
      was = shows;
      await pause(wait);
      wait = 80;
      shows = await look();
    } while (performance.now() < stop && shows.some(function (o, n) { return o > was[n] || dark(n); }));
  }

  var W = window.innerWidth;
  var H = Math.max(document.documentElement.scrollHeight, window.innerHeight);
  var canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  var paint = canvas.getContext('2d', { willReadFrequently: true });
  var tones = {};
  // Any CSS colour to a grey step: 0 black … 9 white, or -1 when see-through.
  function tone(css) {
    if (css in tones) return tones[css];
    var out = -1;
    try {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = '#000';
      paint.fillStyle = css;
      paint.fillRect(0, 0, 1, 1);
      var p = paint.getImageData(0, 0, 1, 1).data;
      if (p[3] > 127) out = Math.round(((0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255) * 9);
    } catch (e) {}
    tones[css] = out;
    return out;
  }
  function gradientTone(image) {
    var m = String(image).match(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\\([^()]*\\)/);
    return m ? tone(m[0]) : -1;
  }
  var pageTone = tone(getComputedStyle(document.body).backgroundColor);
  if (pageTone < 0) pageTone = tone(getComputedStyle(document.documentElement).backgroundColor);
  if (pageTone < 0) pageTone = 9;

  var behind = new Map();
  var texts = new Set();
  var all = document.body.querySelectorAll('*');
  var items = [];
  var MEDIA = /^(IMG|VIDEO|CANVAS|IFRAME|OBJECT|EMBED)$/;
  for (var i = 0; i < all.length && i < 5000; i++) {
    var el = all[i];
    var up = el.parentElement ? behind.get(el.parentElement) : undefined;
    if (up === undefined) up = pageTone;
    behind.set(el, up);
    if (el.namespaceURI === 'http://www.w3.org/2000/svg' && el.tagName !== 'svg') continue;
    var r = box(el);
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    if (cs.position === 'fixed' && parseFloat(cs.opacity) < 0.05) continue;
    var own = tone(cs.backgroundColor);
    if (own < 0 && cs.backgroundImage.indexOf('gradient(') !== -1) own = gradientTone(cs.backgroundImage);
    if (own >= 0) behind.set(el, own);
    var x = Math.max(0, r[0]), y = Math.max(0, r[1]);
    var w = Math.min(W, r[0] + r[2]) - x, h = Math.min(H, r[1] + r[3]) - y;
    if (w < 6 || h < 4 || y >= H || x >= W) continue;
    var area = w * h;

    if (MEDIA.test(el.tagName) || el.tagName === 'svg') {
      if (w >= 20 && h >= 20) items.push({ n: i, k: 'i', p: area, b: [x, y, w, h, 'i', up] });
      continue;
    }
    if (cs.backgroundImage.indexOf('url(') !== -1 && area >= 4000) {
      items.push({ n: i, k: 'i', p: area, b: [x, y, w, h, 'i', up] });
    } else if (own >= 0 && own !== up && area >= 900) {
      items.push({ n: i, k: 'b', p: area, b: [x, y, w, h, 'b', own] });
    } else if (area >= 6000 && parseFloat(cs.borderTopWidth) >= 1 && parseFloat(cs.borderLeftWidth) >= 1 &&
               parseFloat(cs.borderBottomWidth) >= 1 && parseFloat(cs.borderRightWidth) >= 1 &&
               cs.borderTopStyle !== 'none' && tone(cs.borderTopColor) >= 0) {
      items.push({ n: i, k: 'c', p: area, b: [x, y, w, h, 'c', up] });
    }

    var direct = false;
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 && c.textContent.trim().length > 1) { direct = true; break; }
    }
    if (!direct) continue;
    var inside = false;
    for (var a = el.parentElement, depth = 0; a && depth < 4; a = a.parentElement, depth++) {
      if (texts.has(a)) { inside = true; break; }
    }
    if (inside) continue;
    texts.add(el);
    var size = parseFloat(cs.fontSize) || 16;
    var ink = tone(cs.color);
    if (ink < 0) ink = up > 4 ? 2 : 8;
    var range = document.createRange();
    range.selectNodeContents(el);
    if (size >= 22 || /^H[123]$/.test(el.tagName)) {
      // One bar per line of the heading.
      var rows = [];
      var rects = range.getClientRects();
      for (var q = 0; q < rects.length && rows.length < 5; q++) {
        var t = rects[q];
        if (t.width < 4 || t.height < 6) continue;
        var last = rows[rows.length - 1];
        if (last && Math.abs(last[1] - t.top) < t.height * 0.6) {
          var right = Math.max(last[0] + last[2], t.right);
          last[0] = Math.min(last[0], t.left);
          last[2] = right - last[0];
        } else rows.push([t.left, t.top, t.width, t.height]);
      }
      rows.forEach(function (row) {
        items.push({ n: i, k: 'h', p: size * (row[1] + window.scrollY < 1200 ? 2 : 1), b: [row[0] + window.scrollX, row[1] + window.scrollY, row[2], row[3], 'h', ink] });
      });
    } else {
      var s = range.getBoundingClientRect();
      var line = parseFloat(cs.lineHeight) || size * 1.4;
      if (s.width >= 6 && s.height >= 6) {
        items.push({ n: i, k: 't', p: s.width * s.height, b: [s.left + window.scrollX, s.top + window.scrollY, s.width, s.height, 't', ink, Math.max(1, Math.round(s.height / line))] });
      }
    }
  }
  // Keep the biggest of each kind, then put them back in painting order.
  var room = { b: 28, c: 14, i: 20, h: 26, t: 32 };
  var keep = [];
  Object.keys(room).forEach(function (k) {
    keep = keep.concat(items.filter(function (it) { return it.k === k; })
      .sort(function (m, n) { return n.p - m.p; }).slice(0, room[k]));
  });
  // Painting order, with text on top: a picture behind a headline comes later in the
  // document as often as not.
  function layer(it) { return it.k === 'h' || it.k === 't' ? 1 : 0; }
  keep.sort(function (m, n) { return layer(m) - layer(n) || m.n - n.n; });
  return {
    width: W, height: H, base: pageTone,
    spots: found.map(function (el, n) { return el ? box(el).concat(shows[n]) : null; }),
    blocks: keep.map(function (it) { return it.b; })
  };
})(${JSON.stringify(spots)}, ${wake ? 'true' : 'false'})`;
}

const int = (v: unknown, max: number, min = 0) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : 0;
};
// A position can be negative: decoration often starts above or left of the page.
const place = (v: unknown, max: number) => int(v, max, -max);

// The page can answer with anything, so rebuild the outline from numbers only.
export function cleanOutline(raw: any): Outline | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.blocks)) return null;
  const width = int(raw.width, 4000);
  const height = int(raw.height, MAX_HEIGHT);
  if (width < 200 || height < 200) return null;
  const blocks: OutlineBlock[] = [];
  for (const b of raw.blocks) {
    if (blocks.length >= MAX_BLOCKS) break;
    if (!Array.isArray(b) || !['b', 'c', 'i', 'h', 't'].includes(b[4])) continue;
    const block: OutlineBlock = [
      int(b[0], width),
      int(b[1], height),
      int(b[2], width),
      int(b[3], height),
      b[4],
      int(b[5], 9),
    ];
    if (block[2] < 4 || block[3] < 3) continue;
    if (b[4] === 't' && int(b[6], 60) > 1) block.push(int(b[6], 60));
    blocks.push(block);
  }
  return blocks.length ? { width, height, base: int(raw.base, 9), blocks } : null;
}

// Draw the map for a scanned page. `run` evaluates a script in the page. Moves the
// rects inside `signals[*].locations` to where the elements are now, so the stored
// marks, the outline and the picture agree. With `wake`, a place where nothing can be seen,
// such as a closed menu, loses its rect: there is nothing to put a mark on. Best effort:
// returns null on any problem.
export async function mapPage(
  run: (script: string) => Promise<any>,
  signals: Record<string, any> | null | undefined,
  { wake = false, timeoutMs = 10_000 }: { wake?: boolean; timeoutMs?: number } = {}
): Promise<Outline | null> {
  const locs: any[] = [];
  const spots: unknown[] = [];
  Object.values(signals || {}).forEach((sig, finding) => {
    if (!sig?.triggered || !Array.isArray(sig.locations)) return;
    for (const loc of sig.locations) {
      if (!loc?.rect || typeof loc.selector !== 'string' || locs.length >= 120) continue;
      locs.push(loc);
      spots.push([
        sanitizeUntrustedScalar(loc.selector, 300),
        place(loc.rect.x, 20000),
        place(loc.rect.y, 200000),
        int(loc.rect.width, 20000),
        int(loc.rect.height, 200000),
        finding,
      ]);
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raw = await Promise.race([
      run(pageMapScript(spots, wake)).catch(() => null),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    const outline = cleanOutline(raw);
    if (!outline) return null;
    if (Array.isArray((raw as any).spots) && (raw as any).spots.length === locs.length) {
      (raw as any).spots.forEach((s: any, i: number) => {
        if (!Array.isArray(s) || int(s[2], 20000) < 1 || int(s[3], 200000) < 1) return;
        if (wake && Number(s[4]) < INVISIBLE) delete locs[i].rect;
        else
          locs[i].rect = {
            x: place(s[0], 20000),
            y: place(s[1], 200000),
            width: int(s[2], 20000),
            height: int(s[3], 200000),
          };
      });
    }
    return outline;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// One piece of the page picture, placed in page pixels.
export type PicturePart = { src: string; x: number; y: number; w: number; h: number };

// The page at half size from the top, then sharper pictures of the overview and of the
// close-ups of each finding. They are drawn over it in the same order. Null when the
// browser can't take the first one in time; later ones may be missing.
// The page's scripts stay off after this: take the pictures last.
export async function takePagePicture(
  page: any,
  outline: Outline | null,
  overview: Rect,
  closeups: Rect[][] = [],
  { timeoutMs = 4000 }: { timeoutMs?: number } = {}
): Promise<PicturePart[] | null> {
  if (!outline) return null;
  const parts: PicturePart[] = [];
  const stopAt = Date.now() + timeoutMs;
  // For each picture Chrome lays the page out one pixel wide and back again. Scripts that
  // react to that move things away from where we measured them, so they may not run.
  const still = (async () => page.setJavaScriptEnabled?.(false))().catch(() => {});
  const shoot = async ([x, y, w, h]: Rect, scale: number, quality: number) => {
    const left = stopAt - Date.now();
    if (left < 100) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const buf = await Promise.race([
        still
          .then(() =>
            page.screenshot({
              type: 'jpeg',
              quality,
              captureBeyondViewport: true,
              clip: { x, y, width: w, height: h, scale },
            })
          )
          .catch(() => null),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), left);
        }),
      ]);
      if (!buf) return false;
      const src = `data:image/jpeg;base64,${Buffer.from(buf as any).toString('base64')}`;
      parts.push({ src, x, y, w, h });
      return true;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  const height = Math.min(PICTURE_MAX_HEIGHT, outline.height);
  if (!(await shoot([0, 0, outline.width, height], PICTURE_SCALE, 48))) return null;
  // First what the result page opens with. Of the places behind "Next", only those that
  // the first picture doesn't reach.
  const deep = (v: Rect) => v[1] + v[3] > height;
  const first = closeups.flatMap((views) => views.slice(0, 1));
  const order = [
    overview,
    ...first.filter(deep),
    ...first.filter((v) => !deep(v)),
    ...closeups.flatMap((views) => views.slice(1)).filter(deep),
  ];
  for (const v of order.slice(0, PICTURE_PARTS - 1)) {
    const scale = Math.min(1.5, Math.max(PICTURE_SCALE, CLOSEUP_WIDTH / v[2]));
    if (!(await shoot(v, scale, 60))) break;
  }
  return parts;
}

// ── drawing ──────────────────────────────────────────────────────────────────
// Warm greys from ink to paper, one per tone step.
const GREY = [
  '#23241C',
  '#33342B',
  '#4A4B41',
  '#64655A',
  '#808175',
  '#9C9D91',
  '#B7B8AD',
  '#D0D1C8',
  '#E6E7E0',
  '#FBFBF9',
];
const tone = (n: number) => GREY[Math.max(0, Math.min(9, n))];

// The outline as SVG rectangles. Only numbers from cleanOutline() and the greys above
// reach the markup, so it is safe to embed as is.
export function outlineRects(o: Outline): string {
  const out: string[] = [];
  const rect = (x: number, y: number, w: number, h: number, fill: string, extra = '') =>
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra}/>`);
  rect(0, 0, o.width, o.height, tone(o.base));
  for (const [x, y, w, h, kind, t, lines] of o.blocks) {
    if (kind === 'b') rect(x, y, w, h, tone(t), w < o.width * 0.9 ? ' rx="8"' : '');
    else if (kind === 'c')
      rect(x, y, w, h, 'none', ` rx="8" stroke="${tone(t > 4 ? 7 : 3)}" stroke-width="3"`);
    else if (kind === 'i') rect(x, y, w, h, tone(t > 4 ? t - 2 : t + 2), ' rx="4"');
    else if (kind === 'h') {
      const bar = Math.round(h * 0.56);
      rect(x, y + Math.round((h - bar) / 2), w, bar, tone(t > 4 ? 9 : 2), ' rx="3"');
    } else {
      const n = Math.max(1, Math.min(14, lines || 1));
      const step = h / n;
      const bar = Math.max(4, Math.round(Math.min(step * 0.45, 11)));
      for (let i = 0; i < n; i++) {
        const last = n > 1 && i === n - 1;
        rect(
          x,
          Math.round(y + step * i + (step - bar) / 2),
          last ? Math.round(w * 0.62) : w,
          bar,
          tone(t > 4 ? 7 : 5),
          ' rx="2"'
        );
      }
    }
  }
  return out.join('');
}

// ── marks ────────────────────────────────────────────────────────────────────
export type Rect = [number, number, number, number]; // x, y, width, height

// The part of `r` inside `view`, or null when they don't meet.
export function clipRect(r: Rect, view: Rect, inset = 0): Rect | null {
  const x1 = Math.max(r[0], view[0] + inset);
  const y1 = Math.max(r[1], view[1] + inset);
  const x2 = Math.min(r[0] + r[2], view[0] + view[2] - inset);
  const y2 = Math.min(r[1] + r[3], view[1] + view[3] - inset);
  return x2 - x1 > 2 && y2 - y1 > 2 ? [x1, y1, x2 - x1, y2 - y1] : null;
}

// Four corner brackets around a rectangle, as an SVG path.
export function bracketPath([x, y, w, h]: Rect, arm: number): string {
  const ax = Math.min(arm, w / 3.2);
  const ay = Math.min(arm, h / 3.2);
  const f = (n: number) => +n.toFixed(1);
  return (
    `M${f(x)} ${f(y + ay)}V${f(y)}H${f(x + ax)}` +
    `M${f(x + w - ax)} ${f(y)}H${f(x + w)}V${f(y + ay)}` +
    `M${f(x + w)} ${f(y + h - ay)}V${f(y + h)}H${f(x + w - ax)}` +
    `M${f(x + ax)} ${f(y + h)}H${f(x)}V${f(y + h - ay)}`
  );
}

// A close-up around one place on the page: wide enough to recognise, twice as wide as
// tall, and never outside the page. Something taller than the crop is shown from its top.
export function cropAround(r: Rect, page: { width: number; height: number }): Rect {
  const w = Math.min(page.width, Math.max(r[2] * 1.3, r[3] * 2.7, 600));
  const h = Math.min(page.height, w / 2);
  const x = Math.min(page.width - w, Math.max(0, r[0] + r[2] / 2 - w / 2));
  const top = r[3] > h * 0.92 ? r[1] - h * 0.05 : r[1] + r[3] / 2 - h / 2;
  const y = Math.min(page.height - h, Math.max(0, top));
  return [Math.round(x), Math.round(y), Math.round(w), Math.round(h)];
}

// The smallest rectangle around both.
export const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};

// How much of the page the overview beside the score shows.
export const OVERVIEW_HEIGHT = 1100;

export type CropView = { v: Rect; marks: Rect[]; s: string; n: number };

// The close-ups for one finding. Places that fit in one close-up share it.
export function cropViews(
  where: { s: string; r?: Rect }[],
  page: { width: number; height: number }
): CropView[] {
  const placed = where.filter((w) => w.r && w.r[0] < page.width && w.r[1] < page.height);
  // Open with a place that can be seen whole, before anything larger than the close-up.
  const whole = (r: Rect) => r[2] <= page.width && r[3] <= 900;
  const left = [
    ...placed.filter((w) => whole(w.r as Rect)),
    ...placed.filter((w) => !whole(w.r as Rect)),
  ];
  const views: CropView[] = [];
  while (left.length) {
    const first = left.shift()!;
    let box = first.r as Rect;
    const group = [first];
    for (let i = 0; i < left.length;) {
      const u = union(box, left[i].r as Rect);
      if (u[2] <= page.width && u[3] <= 560) {
        box = u;
        group.push(...left.splice(i, 1));
      } else i++;
    }
    const v = cropAround(box, page);
    const marks = group
      .map((g) => clipRect(g.r as Rect, v, v[2] * 0.012))
      .filter((r): r is Rect => !!r);
    if (marks.length) views.push({ v, marks, s: first.s, n: group.length });
  }
  return views;
}

export type Tag = { left?: number; right?: number; top?: number; bottom?: number };

// The two sizes a name comes in, in pixels: the letters, the space left and right of them,
// a line, and the space above and below the lines. The same numbers are in MARK_CSS.
export const TAG = { font: 13, sides: 16, line: 19, ends: 5 };
export const TAG_SMALL = { font: 12, sides: 12, line: 17, ends: 3 };

// How wide a name is, in pixels. Telling three kinds of letter apart is close enough: for
// the names of our rules it comes out up to 11% wider than they are, and never narrower.
export function nameWidth(name: string, size = TAG): number {
  let ems = 0;
  for (const c of name) ems += /[ -/:;ijlfrtI|]/.test(c) ? 0.35 : /[mwMW]/.test(c) ? 0.93 : 0.61;
  return ems * size.font + size.sides;
}

// A place for a name, and how bad it is: see `spots` in placeTags.
type Spot = { box: Rect; right: boolean; bottom: boolean; cost: number };
// How bad it is to leave a name out. A place that costs more, such as one across the
// headline of the page, is never taken: then the mark goes without its name.
const NO_NAME = 1100;

// Where to put the name of each mark on a figure `W` x `H` CSS pixels large, so names
// stay inside it and off each other, and off the page's own text where there is room.
// They stay so on a larger figure too, because the places are kept as a share of it.
// `marks` and `text` are in the same pixels, and text of kind 'h' is a headline. A mark
// whose name has no good place keeps its brackets and gets null.
export function placeTags(
  marks: { rect: Rect; lines: string[] }[],
  W: number,
  H: number,
  text: [...Rect, kind?: string][] = [],
  size = TAG
): (Tag | null)[] {
  const cover = (a: Rect, b: Rect) => {
    const c = clipRect(a, b);
    return c ? c[2] * c[3] : 0;
  };
  // How much of `b` disappears under `a`, from 0 to 1.
  const hides = (a: Rect, b: Rect) => cover(a, b) / Math.max(1, b[2] * b[3]);
  const words = text.map(([x, y, w, h, kind]) => ({
    rect: [x, y, w, h] as Rect,
    weight: kind === 'h' ? 1.5 : 0.5,
  }));

  // Every place for one name that lies inside the figure, best first.
  const spots = ({ rect: [x, y, w, h], lines }: (typeof marks)[number]): Spot[] => {
    const tw = Math.max(...lines.map((l) => nameWidth(l, size)));
    const th = lines.length * size.line + size.ends;
    const end = x + w - tw;
    const beside = h < th ? y + (h - th) / 2 : y;
    // Next to the frame, then the corners inside it, in the order we like them.
    const around: [number, number, boolean, boolean][] = [
      // x, y, anchored to the right edge, anchored to the bottom edge
      [x, y - th - 4, false, true],
      [x + w + 4, beside, false, false],
      [x, y + h + 4, false, false],
      [x - tw - 4, beside, true, false],
      [end, y - th - 4, true, true],
      [end, y + h + 4, true, false],
      [x + 7, y + 7, false, false],
      [end - 7, y + 7, true, false],
      [x + 7, y + h - th - 7, false, true],
      [end - 7, y + h - th - 7, true, true],
    ];
    return around
      .map(([sx, sy, right, bottom], order) => {
        const box: Rect = [sx, sy, tw, th];
        // Better not to cover words, or what the marks point at, its own included. A short
        // word that disappears counts more than its size does, and a name may lie on a
        // background.
        const cost =
          order * 60 +
          marks.reduce((n, m) => n + hides(box, m.rect) * 600, 0) +
          words.reduce((n, t) => n + cover(box, t.rect) * t.weight + hides(box, t.rect) * 120, 0);
        return { box, right, bottom, cost };
      })
      .filter(({ box: [sx, sy], cost }) => {
        const inside = sx >= 2 && sy >= 2 && sx + tw <= W - 2 && sy + th <= H - 2;
        return inside && cost < NO_NAME;
      })
      .sort((a, b) => a.cost - b.cost);
  };

  // The cheapest way to name them all without two names touching: try the places in order
  // and turn back as soon as a try can't beat the best one. `least[i]` is what the names
  // from i on cost at the very least. The limit is for pages with a great many marks.
  const options = marks.map(spots);
  const least = options.reduceRight<number[]>(
    (sums, o) => [sums[0] + (o[0]?.cost ?? NO_NAME), ...sums],
    [0]
  );
  let best: { cost: number; picks: (Spot | null)[] } = { cost: Infinity, picks: [] };
  let steps = 0;
  const free = ({ box: a }: Spot, picks: (Spot | null)[]) =>
    !picks.some(
      (p) =>
        p &&
        a[0] < p.box[0] + p.box[2] + 3 &&
        p.box[0] < a[0] + a[2] + 3 &&
        a[1] < p.box[1] + p.box[3] + 3 &&
        p.box[1] < a[1] + a[3] + 3
    );
  const search = (picks: (Spot | null)[], cost: number) => {
    const i = picks.length;
    if (cost + least[i] >= best.cost || ++steps > 20000) return;
    if (i === marks.length) {
      best = { cost, picks };
      return;
    }
    for (const spot of options[i])
      if (free(spot, picks)) search([...picks, spot], cost + spot.cost);
    search([...picks, null], cost + NO_NAME);
  };
  search([], 0);

  const pct = (n: number, of: number) => +((n / of) * 100).toFixed(2);
  return best.picks.map((pick) => {
    if (!pick) return null;
    const [x, y, w, h] = pick.box;
    return {
      ...(pick.right ? { right: pct(W - x - w, W) } : { left: pct(x, W) }),
      ...(pick.bottom ? { bottom: pct(H - y - h, H) } : { top: pct(y, H) }),
    };
  });
}
