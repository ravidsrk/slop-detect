// The score card shown inside AI chats, in a real browser: a small chat app embeds the
// card and follows the MCP Apps handshake (protocol 2026-01-26), as Claude and ChatGPT do.
//
// The cards this one replaced never answered the handshake. One said "example.com, 0 out of
// 100, Clean" about every page, the other waited forever.
//
// Gated behind RUN_GOLDEN=1 like the other Chromium tests (see golden.test.js).
/* global document: readonly, window: readonly */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { compactScanResult, renderMcpScorecard, systemStructured } from '@slop-detect/core';
import { chromium } from 'playwright';

const RUN = process.env.RUN_GOLDEN === '1';
let browser;
beforeAll(async () => {
  if (RUN) browser = await chromium.launch();
});
afterAll(() => browser?.close());

const SCAN = compactScanResult({
  url: 'https://acme.example/',
  finalUrl: 'https://www.acme.example/',
  title: 'Acme',
  score: 14,
  tier: 'Mild',
  patterns: [
    { id: 'glassmorphism', label: 'x', weight: 4, triggered: true },
    { id: 'gradient_text', label: 'x', weight: 6, triggered: true },
    { id: 'bento_grid', label: 'x', weight: 4, triggered: true },
    { id: 'fake_logo_bar', label: 'x', weight: 0, triggered: true },
    { id: 'stat_banner', label: 'x', weight: 3, triggered: false },
  ],
  axes: { copy: { score: 0, tier: 'Clean', patterns: [] } },
  craft: { score: 80, failed: [{ id: 'low_contrast_text', label: 'x' }] },
});
const ok = (structuredContent) => ({ content: [{ type: 'text', text: 'x' }], structuredContent });

// A chat app with one card in it. `heard` is what the card sent.
async function chat({ capabilities = { openLinks: {}, message: {} }, theme = 'light' } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setContent(
    '<iframe id="card" sandbox="allow-scripts" width="600" height="300"></iframe>'
  );
  await page.evaluate(
    ([html, hostCapabilities, hostTheme]) => {
      const frame = document.getElementById('card');
      const heard = (window.heard = []);
      const post = (m) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...m }, '*');
      window.tell = (method, params) => post({ method: `ui/notifications/${method}`, params });
      window.addEventListener('message', (ev) => {
        if (ev.source !== frame.contentWindow) return;
        const m = ev.data;
        heard.push(m);
        if (m.method === 'ui/initialize')
          post({
            id: m.id,
            result: {
              protocolVersion: m.params.protocolVersion,
              hostInfo: { name: 'test', version: '1' },
              hostCapabilities,
              hostContext: { theme: hostTheme },
            },
          });
        else if (m.id !== undefined && m.method) post({ id: m.id, result: {} });
      });
      frame.srcdoc = html;
    },
    [renderMcpScorecard(), capabilities, theme]
  );
  await page.waitForFunction(() =>
    window.heard.some((m) => m.method === 'ui/notifications/initialized')
  );
  const card = page.frames()[1];
  return {
    page,
    card,
    errors,
    tell: (method, params) => page.evaluate(([m, p]) => window.tell(m, p), [method, params]),
    text: async () => (await card.locator('body').innerText()).replace(/\s+/g, ' '),
    heard: (method) =>
      page.evaluate((m) => window.heard.filter((x) => x.method === m).map((x) => x.params), method),
  };
}

test.skipIf(!RUN)(
  'it waits without a number, then shows the page and score it was sent',
  async () => {
    const { page, card, tell, text, heard, errors } = await chat();
    await tell('tool-input', { arguments: { url: 'https://acme.example/' } });
    await expect.poll(text).toContain('acme.example Reading the page');
    expect(await text()).not.toMatch(/\d/);

    await tell('tool-result', ok(SCAN));
    await expect.poll(text).toContain('It matches 3 default-template patterns');
    const said = await text();
    expect(said).toMatch(/^acme\.example 14 ?\/100 Mild/);
    // Heaviest first; rules without points and rules that passed stay out.
    expect(said).toMatch(
      /Gradient text 6 points Frosted glass panels 4 points Bento grid 4 points/
    );
    expect(said).not.toMatch(/logo|big numbers/i);
    expect(said).toMatch(/Writing Nothing to fix Usability basics 1 to fix/);
    expect(said).toContain('uncalibrated beta');

    await card.getByText('Gradient text').click();
    await expect.poll(text).toMatch(/Gradient text 6 points .+ Fix: /);

    await card.getByRole('button', { name: 'Fix this in the chat' }).click();
    await expect.poll(text).toContain('Sent to the chat');
    const [message] = await heard('ui/message');
    expect(message.content[0].text).toContain('https://acme.example/');
    expect(message.content[0].text).toContain('gradient_text, glassmorphism, bento_grid');
    await card.getByRole('button', { name: 'Scan it on slop-detect.com' }).click();
    await expect
      .poll(() => heard('ui/open-link'))
      .toEqual([{ url: 'https://slop-detect.com/?url=https%3A%2F%2Facme.example%2F' }]);

    // The chat app is told how tall the card is, so nothing is cut off.
    const height = await card
      .locator('#card')
      .evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
    expect((await heard('ui/notifications/size-changed')).at(-1)).toEqual({ height });
    expect(errors).toEqual([]);
    await page.close();
  }
);

test.skipIf(!RUN)(
  'it has words for the other checks and for every way a scan can end',
  async () => {
    const { page, tell, text, errors } = await chat();
    const said = async (result, expected) => {
      await tell('tool-input', { arguments: { url: 'https://acme.example/' } });
      await tell('tool-result', result);
      await expect.poll(text).toMatch(expected);
    };
    await said(
      ok({
        axis: 'aeo',
        url: 'https://acme.example/',
        score: 88,
        maxScore: 100,
        tier: 'Eligible',
        checks: [
          { id: 'md.twin', status: 'fail', weight: 6, message: 'none' },
          { id: 'html.vary', status: 'na', weight: 3 },
          { id: 'html.reachable', status: 'pass', weight: 20 },
        ],
      }),
      /88 ?\/100 Eligible .+ 1 thing gets in the way of AI crawlers .+ No Markdown version 6 points/
    );
    await said(
      ok(
        systemStructured({
          system: {
            declared: true,
            score: 62,
            tier: 'Drifting',
            drift: [{ id: 'fonts.declared', message: 'Fonts that DESIGN.md doesn’t list: inter' }],
          },
        })
      ),
      /62 ?\/100 Drifting .+ 1 thing differs from its DESIGN\.md .+ doesn’t list: inter/
    );
    await said(
      ok(systemStructured({ system: { declared: false, source: null } })),
      /No design rules to compare with This site has no DESIGN\.md yet/
    );
    expect(await text()).not.toMatch(/\d/);
    await said(
      ok(systemStructured({ system: { declared: false, unreachable: true } })),
      /Not compared yet The DESIGN\.md of this site didn’t load/
    );
    await said(
      {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'Scan could not score https://acme.example/ (login_wall): The page needs a login. This is not a Clean result.',
          },
        ],
      },
      /^acme\.example No score this time The page needs a login\. Try again$/
    );
    await tell('tool-cancelled', { reason: 'stopped' });
    await expect.poll(text).toBe('acme.example The scan was stopped');
    expect(errors).toEqual([]);
    await page.close();
  }
);

test.skipIf(!RUN)('only the chat app can fill it, and page text stays text', async () => {
  const { page, card, tell, text, errors } = await chat({ capabilities: {}, theme: 'dark' });
  // Another frame in the same chat tries to fill the card.
  await page.evaluate(() => {
    const other = document.createElement('iframe');
    other.srcdoc = `<script>parent.frames[0].postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:{score:0,tier:'Clean',patterns:[]}}},'*');parent.postMessage('sent','*')</script>`;
    const sent = new Promise((resolve) =>
      window.addEventListener('message', (ev) => ev.data === 'sent' && resolve())
    );
    document.body.append(other);
    return sent;
  });
  await tell('host-context-changed', { theme: 'dark' });
  expect(await text()).toBe('slop-detect Reading the page');

  await tell(
    'tool-result',
    ok({
      ...SCAN,
      tier: '<b>Mild</b>',
      patterns: [{ id: 'nope', label: '<img src=x onerror=alert(1)>', triggered: true, weight: 4 }],
    })
  );
  await expect.poll(text).toContain('<img src=x onerror=alert(1)>');
  expect(await text()).toContain('<b>Mild</b>');
  expect(await card.locator('img').count()).toBe(0);
  // This chat app can't take messages or open links, so the card offers neither.
  expect(await card.getByRole('button').count()).toBe(0);
  expect(await card.locator('html').getAttribute('data-theme')).toBe('dark');
  expect(errors).toEqual([]);
  await page.close();
});
