// Magic-link sessions for the agency dashboard (Roadmap v2 P2b).
//
// Uses `__Host-sd_session` cookie prefix (Secure, Path=/, no Domain, HttpOnly,
// SameSite=Lax) per docs/SECURITY.md, includes `iat` in the signed payload,
// and supports KV-backed per-email revocation (`rev:<emailHash>`) on logout
// and GDPR erasure (#382). Unsubscribe tokens bind to `emailHash(email)` rather
// than plaintext email so no email address sits in query URLs (#389).

const COOKIE_NAME = '__Host-sd_session';
const LEGACY_COOKIE_NAME = 'sd_session';
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const REVOCATION_TTL_SEC = 31 * 24 * 60 * 60; // 31 days (> session TTL)

const enc = new TextEncoder();

async function sha256Hex(data: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(data));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sessionEmailHash(email: string): Promise<string> {
  return sha256Hex(
    String(email || '')
      .trim()
      .toLowerCase()
  );
}

async function hmacHex(data, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Constant-time-ish compare (same pattern as the cron sweep's secret check).
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function b64urlEncode(s) {
  return btoa(unescape(encodeURIComponent(s)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
function b64urlDecode(s) {
  const pad = s.length % 4 === 2 ? '==' : s.length % 4 === 3 ? '=' : '';
  return decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)));
}

// email → "payload.signature". Payload carries email + issued-at (iat) + absolute expiry.
export async function signSession(
  email,
  secret,
  { ttlMs = DEFAULT_TTL_MS, now = Date.now() } = {}
) {
  if (!email || !secret) return null;
  const payload = b64urlEncode(JSON.stringify({ e: email, i: now, x: now + ttlMs }));
  const sig = await hmacHex(payload, secret);
  return `${payload}.${sig}`;
}

export async function revokeSessionsForEmail(kv, email, now = Date.now()) {
  if (!kv || !email) return;
  try {
    const h = await sessionEmailHash(email);
    await kv.put(`rev:${h}`, String(now), { expirationTtl: REVOCATION_TTL_SEC });
  } catch {
    /* best-effort */
  }
}

// "payload.signature" → email, or null (bad shape / bad signature / expired / revoked).
export async function verifySession(
  token,
  secret,
  { now = Date.now(), kv = null }: { now?: number; kv?: any } = {}
) {
  if (!token || !secret) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = await hmacHex(payload, secret);
  if (!safeEqual(sig, expected)) return null;
  try {
    const { e, i, x } = JSON.parse(b64urlDecode(payload));
    if (typeof e !== 'string' || typeof x !== 'number' || now >= x) return null;
    if (kv && typeof kv.get === 'function') {
      try {
        const revRaw = await kv.get(`rev:${await sessionEmailHash(e)}`);
        if (revRaw) {
          const revokedBefore = Number(revRaw);
          const issuedAt = typeof i === 'number' ? i : 0;
          if (Number.isFinite(revokedBefore) && issuedAt <= revokedBefore) return null;
        }
      } catch {
        /* ignore transient revocation read error */
      }
    }
    return e;
  } catch {
    return null;
  }
}

// ── One-click unsubscribe tokens (RFC 8058) ──────────────────────────────────
// Binds ONE (domain, emailHash) pair so no plaintext email sits in query URLs (#389).
// Verifier remains backward-compatible with legacy `{ d, e }` tokens already in mail.
const UNSUB_PREFIX = 'unsub-v1';

export async function signUnsubscribe(domain, email, secret) {
  if (!domain || !email || !secret) return null;
  const eh = await sessionEmailHash(email);
  const payload = b64urlEncode(JSON.stringify({ d: domain, eh }));
  const sig = await hmacHex(`${UNSUB_PREFIX}.${payload}`, secret);
  return `${payload}.${sig}`;
}

// "payload.signature" → { domain, emailHash?, email? }, or null.
export async function verifyUnsubscribe(token, secret) {
  if (!token || !secret) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = await hmacHex(`${UNSUB_PREFIX}.${payload}`, secret);
  if (!safeEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(b64urlDecode(payload));
    const d = parsed?.d;
    if (typeof d !== 'string' || !d) return null;
    if (typeof parsed.eh === 'string' && parsed.eh) {
      return { domain: d, emailHash: parsed.eh };
    }
    if (typeof parsed.e === 'string' && parsed.e) {
      return { domain: d, email: parsed.e, emailHash: await sessionEmailHash(parsed.e) };
    }
    return null;
  } catch {
    return null;
  }
}

export async function unsubscribeMatchesWatch(id, watch) {
  if (!id || !watch || !watch.email) return false;
  if (id.email) return String(watch.email).toLowerCase() === String(id.email).toLowerCase();
  if (id.emailHash) {
    return safeEqual(await sessionEmailHash(watch.email), id.emailHash);
  }
  return false;
}

export function unsubscribeUrl(origin, token) {
  return `${origin}/api/watch/unsubscribe?token=${encodeURIComponent(token)}`;
}

// ── Cookie plumbing ──────────────────────────────────────────────────────────
export function sessionCookie(token, { maxAgeSec = DEFAULT_TTL_MS / 1000 } = {}) {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(maxAgeSec)}`;
}
export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
export function readSessionToken(request) {
  const header =
    request.headers && typeof request.headers.get === 'function'
      ? request.headers.get('Cookie') || ''
      : '';
  const m = header.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
  if (m) return m[1];
  const legacy = header.match(new RegExp(`(?:^|;\\s*)${LEGACY_COOKIE_NAME}=([^;]+)`));
  return legacy ? legacy[1] : null;
}

// Convenience: request → logged-in email (or null).
export async function sessionEmail(request, secret, kv = null) {
  const token = readSessionToken(request);
  return token ? verifySession(token, secret, { kv }) : null;
}

// CSRF backstop for the cookie-authed /api/me/* routes (T-32). The middleware
// already rejects foreign origins and the cookie is SameSite=Lax (never sent
// on cross-site POSTs); this makes the route safe even if either regresses.
// Absent Origin/Referer ⇒ allow (curl/CLI carry no origin, and a stolen
// cookie is credential theft, not CSRF). Present-but-foreign ⇒ reject.
export function isForeignOrigin(request) {
  let origin = '';
  let referer = '';
  let host = '';
  if (request.headers && typeof request.headers.get === 'function') {
    origin = (request.headers.get('Origin') || '').trim();
    referer = (request.headers.get('Referer') || '').trim();
    host = (request.headers.get('Host') || '').trim();
  }
  // Sandboxed iframes and data: documents send literal `Origin: null`; treat
  // that as foreign rather than letting `new URL('null', base)` resolve it.
  if (origin.toLowerCase() === 'null') return true;
  const cand = origin || referer;
  if (!cand) return false;
  try {
    const candUrl = new URL(cand);
    const selfUrl = request.url ? new URL(request.url) : null;
    if (host && selfUrl) {
      return candUrl.host !== host || candUrl.protocol !== selfUrl.protocol;
    }
    if (selfUrl) {
      return candUrl.origin !== selfUrl.origin;
    }
    return candUrl.host !== (host || 'slop-detect.com');
  } catch {
    return true;
  }
}
