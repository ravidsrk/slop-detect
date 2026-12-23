// GET /og/:id.png — 1200×630 share card as PNG.
//
// Renders the cardHtml() layout inside Cloudflare Browser Rendering and
// screenshots it. Cached in KV (og:<id>) so each result only renders once.
// Falls back to the static /og.png if anything goes wrong (a broken unfurl is
// worse than a generic one).

import { acquireBrowser, isScanDisabled, isWarmReuseEnabled, releaseBrowser } from '../_browser.js';
import { getResult, ogRenderAllowed } from '../_shared.js';
import { cardHtml } from '../_card.js';

const OG_TTL = 60 * 60 * 24 * 30; // 30 days

async function checkOgDailyCap(env): Promise<boolean> {
  const cap = parseInt(env?.SCAN_DAILY_CAP || '10000', 10);
  if (!Number.isFinite(cap) || cap <= 0) return true;
  if (!env?.RATE_LIMIT) return true;
  const day = new Date().toISOString().slice(0, 10);
  const gkey = `rl:global:scan:${day}`;
  try {
    const used = parseInt((await env.RATE_LIMIT.get(gkey)) || '0', 10) || 0;
    if (used >= cap) return false;
    await env.RATE_LIMIT.put(gkey, String(used + 1), { expirationTtl: 86400 });
    return true;
  } catch {
    return false;
  }
}

export async function onRequestGet({ params, env, request }) {
  const id = String(params.id || '')
    .replace(/\.png$/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, 16);

  const pngHeaders = {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=86400, s-maxage=2592000',
  };

  // 1. Serve cached PNG BEFORE kill-switch check so already-rendered cards keep working (#381).
  if (env.RESULTS) {
    try {
      const cached = await env.RESULTS.get(`og:${id}`, 'arrayBuffer');
      if (cached) return new Response(cached, { headers: pngHeaders });
    } catch (_) {}
  }

  if (isScanDisabled(env)) {
    return Response.redirect(new URL('/og.png', request.url).toString(), 302);
  }

  const slim = await getResult(env.RESULTS, id);
  if (!slim || !env.BROWSER) {
    return Response.redirect(new URL('/og.png', request.url).toString(), 302);
  }

  const ip = request.headers?.get?.('CF-Connecting-IP') || 'unknown';
  if (!(await ogRenderAllowed(env.RATE_LIMIT, ip))) {
    return Response.redirect(new URL('/og.png', request.url).toString(), 302);
  }
  if (!(await checkOgDailyCap(env))) {
    return Response.redirect(new URL('/og.png', request.url).toString(), 302);
  }

  const warmReuse = isWarmReuseEnabled(env);
  let browser;
  let browserCtx;
  let page;
  try {
    ({ browser } = await acquireBrowser(env.BROWSER, { warmReuse }));
    if (typeof browser.createBrowserContext === 'function') {
      browserCtx = await browser.createBrowserContext();
      page = await browserCtx.newPage();
    } else {
      page = await browser.newPage();
    }
    await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
    await page.setContent(cardHtml(slim), { waitUntil: 'domcontentloaded', timeout: 8000 });
    // The typefaces are inside the document, so this waits for decoding, not for a network.
    await page.evaluate('document.fonts.ready.then(() => true)');
    const buf = await page.screenshot({
      type: 'png',
      clip: { x: 0, y: 0, width: 1200, height: 630 },
    });

    // Cache for next time (best-effort).
    if (env.RESULTS) {
      try {
        await env.RESULTS.put(`og:${id}`, buf, { expirationTtl: OG_TTL });
      } catch (_) {}
    }

    return new Response(buf, { headers: pngHeaders });
  } catch (_) {
    return Response.redirect(new URL('/og.png', request.url).toString(), 302);
  } finally {
    try {
      await page?.close?.();
    } catch {
      /* tab already closed */
    }
    try {
      await browserCtx?.close?.();
    } catch {
      /* context already closed */
    }
    await releaseBrowser(browser, { warmReuse });
  }
}
