// The scan flows of the home page and /compare, from the keyboard (T-20) — executable
// browser regression test.
//
// Serves the REAL pages (apps/web/public) over loopback with a mocked /api/scan. The mock
// answers with the result the real server code renders for the example scan, so this covers
// the page, its script and the result together. It took the place of the fix-prompt dialog's
// test: the prompt is part of the result now, not a dialog.
//
// Gated behind RUN_GOLDEN=1 like the other Chromium tests (see golden.test.js); the
// browser-free unit job skips it, and landing.test.js keeps a presence pin.
/* global document: readonly */
import { test, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { slimResult } from '../../../apps/web/functions/_data.ts';
import { unsavedResult } from '../../../apps/web/functions/_result.tsx';

const RUN = process.env.RUN_GOLDEN === '1';
const read = (p) => readFileSync(new URL(`../../../apps/web/${p}`, import.meta.url), 'utf8');

const { scan } = JSON.parse(read('specimen/specimen.json'));
const UNSAVED = { ...scan, unsaved: unsavedResult(slimResult(scan, 'local1')) };

let server;
let browser;
let answer; // what the next POST /api/scan gets: an answer, or a function of the request
let asked = []; // the requests it got

beforeAll(async () => {
  if (!RUN) return;
  const home = read('public/index.html');
  const compare = read('public/compare/index.html');
  server = createServer(async (req, res) => {
    if (req.url === '/api/scan' && req.method === 'POST') {
      let sent = '';
      for await (const chunk of req) sent += chunk;
      asked.push(JSON.parse(sent));
      const { status, body } = typeof answer === 'function' ? answer(asked.at(-1)) : answer;
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    } else if (req.url.startsWith('/api/') || req.url === '/leaderboard.json') {
      res.writeHead(404).end('{}');
    } else {
      const html = /^\/compare(\?|$)/.test(req.url) ? compare : home;
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  server?.close();
});

async function open(path = '/') {
  asked = [];
  const context = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  // Nothing outside this machine: no captcha, no web fonts.
  await page.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => route.abort()
  );
  await page.goto(`http://127.0.0.1:${server.address().port}${path}`, {
    waitUntil: 'domcontentloaded',
  });
  return page;
}
const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el.id || `${el.tagName}: ${el.textContent.trim()}`;
  });
// Tabs until an element with this id has focus, as someone without a mouse would.
async function tabTo(page, id, limit = 60) {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    if ((await focused(page)) === id) return;
  }
  throw new Error(`#${id} can't be reached with Tab`);
}

test(
  'a private scan shows its result in the page, and the keyboard follows it there and back',
  { skip: !RUN, timeout: 60_000 },
  async () => {
    answer = { status: 200, body: UNSAVED };
    const page = await open();
    await tabTo(page, 'url');
    await page.keyboard.type('loafbook.example');
    await page.keyboard.press('Enter');

    // Focus lands on the result's heading, and the form is out of the way.
    await page.waitForSelector('#result h1');
    expect(await focused(page)).toBe('H1: loafbook.example');
    expect(await page.isVisible('#url')).toBe(false);
    expect(new URL(page.url()).hash).toBe('#result');

    // The fix prompt is one Tab walk away and copies the text for this very page.
    await tabTo(page, 'copyFix');
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toContain('https://loafbook.example/');

    // "Scan another page" brings the form back, with the cursor in it.
    await tabTo(page, 'newScan', 120);
    await page.keyboard.press('Enter');
    await page.waitForSelector('#url', { state: 'visible' });
    await expect.poll(() => focused(page)).toBe('url');
    expect(new URL(page.url()).hash).toBe('');
    expect(await page.isVisible('#result h1')).toBe(false);
  }
);

test(
  'a failed scan comes back to the form with the address, the reason and the cursor',
  { skip: !RUN, timeout: 60_000 },
  async () => {
    answer = {
      status: 502,
      body: {
        error: 'net::ERR_NAME_NOT_RESOLVED',
        message: "We couldn't find a site at that address.",
        hint: 'Check the spelling.',
      },
    };
    const page = await open();
    await page.fill('#url', 'no-such-site.example');
    await page.keyboard.press('Enter');
    const alert = page.locator('#status[role=alert]');
    await expect.poll(() => alert.innerText()).toContain("We couldn't find a site");
    expect(await alert.innerText()).toContain('Check the spelling.');
    expect(await alert.innerText()).not.toContain('net::');
    expect(await focused(page)).toBe('url');
    expect(await page.inputValue('#url')).toBe('no-such-site.example');
    expect(await page.getAttribute('#url', 'aria-invalid')).toBe('true');
    // Typing again clears the message.
    await page.keyboard.type('x');
    expect(await alert.innerText()).toBe('');
    expect(await page.getAttribute('#url', 'aria-invalid')).toBe(null);
  }
);

test(
  '/compare scans both pages, keeps the one that worked, and opens the comparison',
  { skip: !RUN, timeout: 60_000 },
  async () => {
    const saved = (id, score) => ({ status: 200, body: { id, score, tier: 'Mild', url: 'x' } });
    const missing = {
      status: 502,
      body: { error: 'net::ERR', message: "We couldn't find a site at that address." },
    };
    answer = ({ url }) =>
      url === 'one.example'
        ? saved('one1', 16)
        : url === 'two.example'
          ? saved('two2', 20)
          : missing;
    const page = await open('/compare');
    await tabTo(page, 'cmpA');
    await page.keyboard.type('one.example');
    await page.keyboard.press('Tab');
    await page.keyboard.type('nosuch.example');
    await page.keyboard.press('Enter');

    // One failed: the reason is next to its field, and the cursor is in it.
    await expect.poll(() => page.innerText('#cardB')).toContain("We couldn't find a site");
    expect(await page.innerText('#cardA')).toContain('This one worked: 16/100, Mild.');
    expect(await focused(page)).toBe('cmpB');
    expect(asked.map((a) => a.url)).toEqual(['one.example', 'nosuch.example']);

    // The second try scans only the page that is still missing.
    await page.fill('#cmpB', 'two.example');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/compare/one1/two2');
    expect(asked.map((a) => a.url)).toEqual(['one.example', 'nosuch.example', 'two.example']);
  }
);

test(
  'a link to /compare fills in the form and never starts a scan by itself',
  { skip: !RUN, timeout: 60_000 },
  async () => {
    answer = { status: 500, body: { error: 'must not be asked' } };
    const page = await open('/compare?a=one.example&b=two.example&scan=one1');
    await expect.poll(() => page.inputValue('#cmpB')).toBe('two.example');
    expect(await page.getAttribute('#cardA a', 'href')).toBe('/r/one1');
    await page.waitForTimeout(400);
    expect(asked).toEqual([]);
    expect(await page.isVisible('#cmpA')).toBe(true);
  }
);
