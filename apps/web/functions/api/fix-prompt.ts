// POST /api/fix-prompt
//
// Two modes:
//   1. Body has `{ result }` — caller already has a scan result, just assemble.
//   2. Body has `{ url }`    — re-run a scan, then assemble.
//
// Mode 1 is what the frontend uses (no double scan). Mode 2 is for CLI use:
//   curl -X POST -H 'content-type: application/json' \
//        -d '{"url":"https://example.com"}' \
//        https://slop-detector-8by.pages.dev/api/fix-prompt

import { buildFixPrompt } from '@slop-detect/core';
import { onRequestPost as scanHandler } from './scan.js';
import { isScanDisabled } from '../_browser.js';
import { deferFlowBump } from '../_shared.js';

const MAX_FIX_PROMPT_BYTES = 512 * 1024; // 512 KB

async function readJsonCapped(request) {
  const clHeader = request.headers?.get?.('content-length');
  if (clHeader !== null && clHeader !== undefined) {
    const cl = Number(clHeader);
    if (Number.isFinite(cl) && cl > MAX_FIX_PROMPT_BYTES) {
      return { tooLarge: true };
    }
  }
  if (!request.body || typeof request.body.getReader !== 'function') {
    const parsed = await request.json();
    return { body: parsed };
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_FIX_PROMPT_BYTES) {
      try {
        await reader.cancel();
      } catch {}
      return { tooLarge: true };
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return { body: JSON.parse(new TextDecoder().decode(merged)) };
}

// CORS + rate-limit handled by functions/api/_middleware.js.
// `scanImpl` is injectable for tests (same seam as _email's fetchImpl).
export async function onRequestPost({ request, env, waitUntil, scanImpl = scanHandler }) {
  let body;
  try {
    const res = await readJsonCapped(request);
    if (res.tooLarge) return text('Request body too large (max 512KB)', 413);
    body = res.body;
  } catch {
    return text('Invalid JSON body', 400);
  }

  let result = body?.result;
  const scannedMode = !result && !!body?.url;

  // Fail closed against scan-gate bypasses (#370): if middleware marked the
  // request anything other than 'scan' (e.g. 'cheap' on oversized/chunked body),
  // refuse to drive an ungated browser scan. Also enforce SCAN_DISABLED directly.
  const modeHeader = request.headers?.get?.('x-slop-fixprompt-mode');
  if (scannedMode && modeHeader && modeHeader !== 'scan') {
    return text(
      'URL-mode /api/fix-prompt requests must include a body <= 64KB so scan limits can be enforced.',
      413
    );
  }
  if (scannedMode && isScanDisabled(env)) {
    return text('Scanning is temporarily paused for maintenance.', 503);
  }

  // Mode 2: scan first. Forward axes/preset/designMd so a multi-axis fix prompt is
  // possible via { url, axes: ['design','copy'], designMd: 'auto' }.
  if (scannedMode) {
    const reqId = request.headers?.get?.('x-request-id');
    const scanHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (reqId) scanHeaders['X-Request-Id'] = reqId;
    const scanReq = new Request(request.url, {
      method: 'POST',
      headers: scanHeaders,
      body: JSON.stringify({
        url: body.url,
        axes: body.axes,
        preset: body.preset,
        designMd: body.designMd === 'auto' ? true : body.designMd,
        share: false,
      }),
    });
    const scanRes = await scanImpl({ request: scanReq, env, waitUntil });
    result = await scanRes.json();
    if (result.error) {
      const upstreamStatus =
        scanRes.status === 400 ||
        scanRes.status === 422 ||
        scanRes.status === 429 ||
        scanRes.status === 503
          ? scanRes.status
          : 500;
      return text(`Scan failed: ${result.error}`, upstreamStatus);
    }
  }

  if (!result || !Array.isArray(result.patterns)) {
    return text('Provide either a `result` (from /api/scan) or a `url` to scan.', 400);
  }

  const prompt = buildFixPrompt(result);
  // The inner scan runs share:false (no scan flow bump) — this event owns it.
  deferFlowBump(env, 'fixprompt', scannedMode ? 'scanned' : 'assembled', 1, waitUntil);
  const asJson =
    body?.format === 'json' || (request.headers.get('accept') || '').includes('application/json');

  if (asJson) {
    return new Response(
      JSON.stringify(
        {
          url: result.url,
          score: result.score,
          tier: result.tier,
          patternsFlagged: result.patternsFlagged,
          prompt,
        },
        null,
        2
      ),
      {
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }

  return new Response(prompt, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

function text(s, status = 200) {
  return new Response(s, { status, headers: { 'Content-Type': 'text/plain' } });
}
