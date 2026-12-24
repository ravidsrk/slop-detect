// Shared Cloudflare Browser Rendering acquire/release seam.
//
// By default we close each launched browser session immediately on release so
// idle keep-alive timeouts do not burn Cloudflare Workers Browser Rendering
// daily minutes (#381). Warm session reuse (disconnect + keep_alive) is opt-in
// via env.BROWSER_WARM_REUSE === '1' (or options.warmReuse: true).

import puppeteer from '@cloudflare/puppeteer';
import { withRetry, type RetryOptions } from './_retry.js';

const DEFAULT_KEEP_ALIVE_MS = 60_000;

export type AcquiredBrowser = {
  browser: Awaited<ReturnType<typeof puppeteer.launch>>;
  /** true when connect() reused an idle session instead of launch(). */
  reused: boolean;
  /** true when warm keep-alive reuse was enabled for this acquisition. */
  warmReuse: boolean;
};

function isScanDisabled(env: { SCAN_DISABLED?: string }) {
  return env?.SCAN_DISABLED === '1' || env?.SCAN_DISABLED === 'true';
}

export function isWarmReuseEnabled(env?: { BROWSER_WARM_REUSE?: string }): boolean {
  return env?.BROWSER_WARM_REUSE === '1' || env?.BROWSER_WARM_REUSE === 'true';
}

/** True when browser rendering is paused (kill switch). */
export { isScanDisabled };

/**
 * What Cloudflare means when it won't start a browser: too many or too soon after the last
 * one ('busy'), or no time left until midnight UTC ('day'). Null: something else is wrong.
 */
export function browserRefusal(err: unknown): 'busy' | 'day' | null {
  const text = String((err as Error | undefined)?.message ?? err ?? '');
  if (/today|daily|time limit/i.test(text)) return 'day';
  if (/429|too many|concurrent|quota|limit.*exceeded|browser.*(limit|capacity|busy)/i.test(text)) {
    return 'busy';
  }
  return null;
}

// How long until Cloudflare starts another browser for us, in milliseconds. The free plan
// allows one every 20 seconds. When all of them are in use there is no telling: look again
// in two seconds.
async function untilNextBrowser(binding: Parameters<typeof puppeteer.launch>[0]) {
  try {
    const { timeUntilNextAllowedBrowserAcquisition: ms } = await puppeteer.limits(binding);
    return Number.isFinite(ms) ? Math.max(2000, ms + 200) : Infinity;
  } catch {
    return Infinity;
  }
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Acquire a Browser Rendering session. When `warmReuse` is enabled, prefers
 * connecting to an idle warm session before launching; otherwise launches a
 * fresh session meant to be closed immediately after the scan (#381).
 *
 * `waitMs` is how long the caller is ready to wait for its turn when all browsers are busy.
 */
export async function acquireBrowser(
  binding: Parameters<typeof puppeteer.launch>[0],
  options: { keep_alive?: number; warmReuse?: boolean; waitMs?: number } & Pick<
    RetryOptions,
    'sleep' | 'jitter'
  > & {
      attempts?: number;
    } = {}
): Promise<AcquiredBrowser> {
  const warmReuse = Boolean(options.warmReuse);
  const keepAlive = options.keep_alive ?? (warmReuse ? DEFAULT_KEEP_ALIVE_MS : 10_000);

  if (warmReuse && typeof puppeteer.sessions === 'function') {
    const sessions = await puppeteer.sessions(binding);
    const idle = sessions.find((s) => !s.connectionId);
    if (idle) {
      try {
        const browser = await puppeteer.connect(binding, idle.sessionId);
        return { browser, reused: true, warmReuse: true };
      } catch (_) {
        // Session may have closed between sessions() and connect(); fall through.
      }
    }
  }

  let left = options.waitMs ?? 0;
  for (;;) {
    try {
      const browser = await withRetry(() => puppeteer.launch(binding, { keep_alive: keepAlive }), {
        attempts: options.attempts ?? 2,
        baseMs: 500,
        retryIf: (err) => !browserRefusal(err), // asking again at once changes nothing
        sleep: options.sleep,
        jitter: options.jitter,
      });
      return { browser, reused: false, warmReuse };
    } catch (err) {
      const mayWait = left > 0 && browserRefusal(err) === 'busy';
      const wait = mayWait ? await untilNextBrowser(binding) : Infinity;
      if (wait > left) throw err;
      left -= wait;
      await (options.sleep ?? pause)(wait);
    }
  }
}

/**
 * Release a browser session. Closes the browser by default so idle keep-alive
 * does not consume Browser Rendering quota (#381); disconnects only when warm
 * reuse is explicitly enabled.
 */
export async function releaseBrowser(
  browser: { disconnect?: () => Promise<void>; close?: () => Promise<void> } | null | undefined,
  options: { warmReuse?: boolean } = {}
): Promise<void> {
  if (!browser) return;
  try {
    if (options.warmReuse && typeof browser.disconnect === 'function') {
      await browser.disconnect();
    } else if (typeof browser.close === 'function') {
      await browser.close();
    } else if (typeof browser.disconnect === 'function') {
      await browser.disconnect();
    }
  } catch (_) {}
}
