// Thin client for the slop-detect.com HTTP API. Lives separately from the
// MCP wiring so the network/error handling is testable in isolation and the
// server stays focused on protocol concerns.

// Base URL is configurable so the same server can point at a local dev build
// (e.g. `SLOP_DETECT_API=http://localhost:8788`) without code changes.
export function apiBase() {
  return (process.env.SLOP_DETECT_API || process.env.SLOP_API || 'https://slop-detect.com').replace(
    /\/$/,
    ''
  );
}

// Custom error that carries the HTTP status. We surface 429 (rate limited) and
// 502 (scan failure) with tailored messages downstream, so callers need the
// status, not just a string.
export class ApiError extends Error {
  status: number;
  body: string;
  constructor(message, { status = 0, body = '' } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

// Turn a non-200 response into a short ApiError an agent can act on: what
// failed, why, and what to do next. The API's own `message` (not just its
// error code), `retryAfter` and `hint` are kept (#360); never a stack trace.
const LOCAL_MODE_TIP =
  'For localhost or unlimited scans, run the npm server in local mode: npx -y -p slop-detect -p slop-detect-mcp slop-detect-mcp --local';

async function toApiError(res) {
  let body = '';
  let json = null;
  try {
    body = await res.text();
    json = JSON.parse(body);
  } catch {
    // Non-JSON body (HTML error page, plain text): keep a short raw excerpt.
  }
  const detail = String((json && (json.message || json.error)) || body.replace(/\s+/g, ' ').trim())
    .slice(0, 300)
    .replace(/\.$/, ''); // the sentences below end by themselves
  const hint = json && json.hint ? ` ${String(json.hint).slice(0, 300)}` : '';

  if (res.status === 429) {
    const header =
      res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
    const retryAfter = Number((json && json.retryAfter) || header) || 0;
    return new ApiError(
      `slop-detect.com rate limit (HTTP 429)${detail ? `: ${detail}` : ''}. ` +
        (retryAfter ? `Retry in ${retryAfter}s. ` : 'Wait a minute before scanning again. ') +
        LOCAL_MODE_TIP,
      { status: 429, body }
    );
  }
  if (res.status === 422) {
    return new ApiError(
      `slop-detect.com could not score the page (HTTP 422)${detail ? `: ${detail}` : ''}.${hint} This is not a Clean result.`,
      { status: 422, body }
    );
  }
  if (res.status === 400) {
    return new ApiError(
      `slop-detect.com rejected the request (HTTP 400)${detail ? `: ${detail}` : ''}.${hint}`,
      { status: 400, body }
    );
  }
  if (res.status === 502) {
    return new ApiError(
      `The scan failed upstream (HTTP 502)${detail ? `: ${detail}` : ''}. ` +
        'The page may be unreachable, block bots, or have timed out. Try again or check the URL.',
      { status: 502, body }
    );
  }
  return new ApiError(
    `slop-detect.com returned HTTP ${res.status}${detail ? `: ${detail}` : ''}.${hint}`,
    {
      status: res.status,
      body,
    }
  );
}

// Upstream scan drives a real headless browser (~30s worst case), so give it
// headroom but never hang an MCP client forever. Overridable for slow networks.
const DEFAULT_TIMEOUT_MS = Number(process.env.SLOP_DETECT_TIMEOUT_MS) || 45000;

function isLoopbackBase(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

// fetch wrapper that aborts after DEFAULT_TIMEOUT_MS and turns the abort into a
// clean ApiError (rather than a raw DOMException the agent can't interpret).
async function fetchWithTimeout(url, opts: Record<string, any> = {}) {
  const headers = opts.headers || {};
  const hasApiKey = Boolean(headers['x-api-key'] || headers['X-API-Key']);
  if (hasApiKey) {
    let parsed: URL;
    try {
      parsed = new URL(String(url));
    } catch {
      throw new ApiError(`Invalid API URL: ${url}`, { status: 0 });
    }
    if (parsed.protocol !== 'https:' && !isLoopbackBase(parsed.href)) {
      throw new ApiError('Refusing to send SLOP_API_KEY over non-HTTPS SLOP_DETECT_API endpoint.', {
        status: 0,
      });
    }
  }
  try {
    return await fetch(url, {
      ...opts,
      redirect: hasApiKey ? 'error' : opts.redirect,
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ApiError(
        `slop-detect.com did not respond within ${Math.round(DEFAULT_TIMEOUT_MS / 1000)}s. ` +
          'The page may be slow to load or the API may be busy — try again.',
        { status: 0 }
      );
    }
    throw err;
  }
}

function apiHeaders() {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const key = process.env.SLOP_API_KEY || process.env.SLOP_DETECT_API_KEY;
  if (key) headers['x-api-key'] = key;
  return headers;
}

export interface ScanPageOptions {
  axes?: string[];
  preset?: string;
  designMd?: string | boolean;
}

// POST {url, ...opts} to /api/scan and return the parsed JSON result.
export async function scanPage(url: string, opts: ScanPageOptions = {}) {
  // share:false: agent scans never mint a public permalink or a per-domain
  // history entry (#363).
  const payload: Record<string, any> = { url, share: false };
  if (Array.isArray(opts.axes) && opts.axes.length > 0) payload.axes = opts.axes;
  if (typeof opts.preset === 'string' && opts.preset) payload.preset = opts.preset;
  if (opts.designMd !== undefined && opts.designMd !== null && opts.designMd !== '') {
    payload.designMd = opts.designMd;
  }
  const res = await fetchWithTimeout(`${apiBase()}/api/scan`, {
    method: 'POST',
    headers: apiHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await toApiError(res);
  return res.json();
}

// POST {url, designMd} to /api/scan and return the parsed JSON — the
// design-system compliance check ("does this page honor its own DESIGN.md?").
// `designMdUrl` (optional) points at an explicit DESIGN.md; otherwise the API
// auto-discovers <origin>/DESIGN.md. share:false — agent checks shouldn't mint
// public permalinks.
export async function checkSystem(url: string, designMdUrl?: string) {
  const res = await fetchWithTimeout(`${apiBase()}/api/scan`, {
    method: 'POST',
    headers: apiHeaders(),
    body: JSON.stringify({
      url,
      designMd: typeof designMdUrl === 'string' && designMdUrl ? designMdUrl : true,
      share: false,
    }),
  });
  if (!res.ok) throw await toApiError(res);
  return res.json();
}

// POST {url} to /api/aeo and return the AEO conformance report JSON — "can AI
// engines (ChatGPT/Claude/Perplexity) actually read & cite this page?".
export async function checkAeo(url: string) {
  const res = await fetchWithTimeout(`${apiBase()}/api/aeo`, {
    method: 'POST',
    headers: apiHeaders(),
    body: JSON.stringify({ url, share: false }),
  });
  if (!res.ok) throw await toApiError(res);
  return res.json();
}

// POST {url, ...opts} to /api/fix-prompt and return the generated prompt as text.
// The endpoint returns text/plain by default; we never request JSON because the
// raw prompt is exactly what we want to hand back to the agent.
export async function fixPrompt(url: string, opts: ScanPageOptions = {}) {
  const payload: Record<string, any> = { url, share: false };
  if (Array.isArray(opts.axes) && opts.axes.length > 0) payload.axes = opts.axes;
  if (typeof opts.preset === 'string' && opts.preset) payload.preset = opts.preset;
  if (opts.designMd !== undefined && opts.designMd !== null && opts.designMd !== '') {
    payload.designMd = opts.designMd;
  }
  const res = await fetchWithTimeout(`${apiBase()}/api/fix-prompt`, {
    method: 'POST',
    headers: apiHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await toApiError(res);
  return res.text();
}

// GET /api/patterns and return the live pattern & check catalogue JSON.
export async function fetchPatterns() {
  const res = await fetchWithTimeout(`${apiBase()}/api/patterns`, {
    method: 'GET',
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw await toApiError(res);
  return res.json();
}
