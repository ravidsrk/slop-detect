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
 * Acquire a Browser Rendering session. When `warmReuse` is enabled, prefers
 * connecting to an idle warm session before launching; otherwise launches a
 * fresh session meant to be closed immediately after the scan (#381).
 */
export async function acquireBrowser(
  binding: Parameters<typeof puppeteer.launch>[0],
  options: { keep_alive?: number; warmReuse?: boolean } & Pick<RetryOptions, 'sleep' | 'jitter'> & {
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

  const browser = await withRetry(() => puppeteer.launch(binding, { keep_alive: keepAlive }), {
    attempts: options.attempts ?? 2,
    baseMs: 500,
    sleep: options.sleep,
    jitter: options.jitter,
  });
  return { browser, reused: false, warmReuse };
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
