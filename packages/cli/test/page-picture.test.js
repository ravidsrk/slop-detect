// The picture on a result is taken after the page was scrolled once, and after what the
// findings point at has appeared. Red corners around an empty place would say that the
// scan is wrong.
//
// Runs the page-side code of apps/web/functions/_pagemap.ts in a real browser. Gated behind
// RUN_GOLDEN=1 like the other Chromium tests (see golden.test.js).
/* global document, getComputedStyle, scrollY, window: readonly */
import { test, expect, beforeAll, afterAll } from 'vitest';
import { chromium } from 'playwright';
import { mapPage, takePagePicture } from '../../../apps/web/functions/_pagemap.ts';

const RUN = process.env.RUN_GOLDEN === '1';

// Sections that fade in when they come into view, a demo whose text comes a second later, a
// hover effect that never shows on its own, and slides that show one at a time.
const PAGE = `<!doctype html><style>
  body{margin:0;font:16px/1.5 sans-serif}
  section{height:900px;padding:40px}
  p,i{display:block;width:300px;height:40px}
  .fade{opacity:0;transition:opacity .6s}
  .in .fade{opacity:1}
  .step{opacity:0}
  .in .step{animation:show .1s 1s forwards}
  @keyframes show{to{opacity:1}}
  .hover{opacity:0}
  .slides{width:300px;height:40px;overflow:hidden}
</style>
<section><h1>A page that moves</h1><i class="hover">Glow</i><p class="card">Card</p>
<div class="slides"><p class="first">Slide one</p><p class="second">Slide two</p></div></section>
<section><p class="fade">Fades in</p></section>
<section><p class="step">Comes later</p></section>
<div style="height:9000px"></div>
<section><p class="fade deep">Far down</p></section>
<script>
  var seen = new IntersectionObserver(function (list) {
    list.forEach(function (e) { if (e.isIntersecting) e.target.classList.add('in'); });
  });
  document.querySelectorAll('section').forEach(function (s) { seen.observe(s); });
</script>`;

let browser;
beforeAll(async () => {
  if (RUN) browser = await chromium.launch();
});
afterAll(() => browser?.close());

// The findings of a scan, with their places as the scan measured them.
async function scanned(findings) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.setContent(PAGE);
  const signals = {};
  for (const [id, selectors] of Object.entries(findings)) {
    const locations = [];
    for (const selector of selectors)
      locations.push({ selector, rect: await page.locator(selector).boundingBox() });
    signals[id] = { triggered: true, locations };
  }
  const started = Date.now();
  const outline = await mapPage((script) => page.evaluate(script), signals, { wake: true });
  const took = Date.now() - started;
  const shows = (selector) =>
    page.evaluate((s) => Number(getComputedStyle(document.querySelector(s)).opacity), selector);
  return { page, signals, outline, took, shows };
}

test(
  'what a finding points at has appeared when the picture is taken, or gets no mark',
  { skip: !RUN },
  async () => {
    const { page, signals, outline, shows } = await scanned({
      fades: ['.fade:not(.deep)'],
      demo: ['.step'],
      far: ['.deep'],
      cards: ['.hover', '.card'],
      slides: ['.first', '.second'],
    });
    expect(outline.blocks.length).toBeGreaterThan(0);
    for (const selector of ['.fade:not(.deep)', '.step', '.deep'])
      expect(await shows(selector), selector).toBe(1);
    // Only what can be seen has a position, and so a mark: not the effect that never shows,
    // and not the slide that its box cuts off.
    const places = Object.values(signals).flatMap((s) => s.locations);
    expect(places.filter((l) => !l.rect).map((l) => l.selector)).toEqual(['.hover', '.second']);
    expect(await page.evaluate(() => scrollY), 'back at the top').toBe(0);
  }
);

test('waiting has an end, and starts only when something is missing', { skip: !RUN }, async () => {
  const [calm, never] = await Promise.all([
    scanned({ cards: ['.hover', '.card'] }),
    scanned({ glow: ['.hover'] }),
  ]);
  expect(never.outline, 'a finding that never shows costs time, not the picture').toBeTruthy();
  expect(never.signals.glow.locations[0].rect).toBeUndefined();
  expect(never.took, 'it waits for what is missing').toBeGreaterThan(2900);
  expect(never.took, 'but not for good').toBeLessThan(9000);
  expect(calm.took, 'and not for nothing').toBeLessThan(never.took - 1000);
});

test(
  'a page holds still for its picture, whatever its scripts would do',
  { skip: !RUN },
  async () => {
    const { page, outline } = await scanned({ cards: ['.card'] });
    // Chrome resizes the page for every picture. This one answers by growing at the top.
    await page.evaluate(() =>
      window.addEventListener('resize', () => document.body.prepend(document.createElement('hr')))
    );
    const cdp = await page.context().newCDPSession(page);
    // What Puppeteer, which the site uses, sends for the two calls.
    const puppeteer = {
      setJavaScriptEnabled: (on) =>
        cdp.send('Emulation.setScriptExecutionDisabled', { value: !on }),
      screenshot: async ({ type, ...options }) =>
        Buffer.from(
          (await cdp.send('Page.captureScreenshot', { format: type, ...options })).data,
          'base64'
        ),
    };
    const parts = await takePagePicture(puppeteer, outline, [0, 0, 600, 300]);
    expect(parts).toHaveLength(2);
    expect(await page.locator('hr').count(), 'nothing moved').toBe(0);
  }
);
