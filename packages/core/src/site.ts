// Site sampling and copy aggregation (W-06 / C-14 / #210).
// Pure functions. No browser. A static HTML extract is rendered:false.
// pre2022HeavyRate stays null until a real pre-2022 corpus is scored.

export const SITE_SAMPLE_DEFAULT = 5;
export const SITE_SAMPLE_MAX = 15;
export const SITE_MIN_VISIBLE_WORDS = 50;

export function normalizeSiteSampleSize(raw: number | undefined): number {
  if (raw == null || !Number.isInteger(raw)) return SITE_SAMPLE_DEFAULT;
  if (raw < 1) return SITE_SAMPLE_DEFAULT;
  return Math.min(SITE_SAMPLE_MAX, raw);
}

export function sameOrigin(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return left.protocol === right.protocol && left.host === right.host;
  } catch {
    return false;
  }
}

export function canonicalPageUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    url.hash = '';
    if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
      url.pathname = url.pathname.replace(/\/+$/, '');
    }
    return url.toString();
  } catch {
    return null;
  }
}

export interface SiteSample {
  origin: string;
  max: number;
  urls: string[];
  sources: Array<{ url: string; source: 'seed' | 'sitemap' | 'link' }>;
  rejectedOffOrigin: number;
  capped: boolean;
}

export function selectSiteSample(
  seed: string,
  opts: { sitemapUrls?: string[]; linkUrls?: string[]; max?: number } = {}
): SiteSample {
  const max = normalizeSiteSampleSize(opts.max);
  const origin = new URL(seed).origin;
  const ordered: SiteSample['sources'] = [];
  const seen = new Set<string>();
  let rejectedOffOrigin = 0;
  let capped = false;

  const push = (raw: string, source: 'seed' | 'sitemap' | 'link') => {
    const key = canonicalPageUrl(raw);
    if (!key) return;
    let url: URL;
    try {
      url = new URL(key);
    } catch {
      return;
    }
    if (url.origin !== origin) {
      rejectedOffOrigin += 1;
      return;
    }
    if (seen.has(key)) return;
    if (ordered.length >= max) {
      capped = true;
      return;
    }
    seen.add(key);
    ordered.push({ url: key, source });
  };

  push(seed, 'seed');
  for (const url of opts.sitemapUrls || []) push(url, 'sitemap');
  for (const url of opts.linkUrls || []) push(url, 'link');

  return {
    origin,
    max,
    urls: ordered.map((row) => row.url),
    sources: ordered,
    rejectedOffOrigin,
    capped,
  };
}

export function urlsFromSitemap(xml: string): string[] {
  const out: string[] = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) {
    const loc = match[1].replace(/&amp;/g, '&').trim();
    if (loc) out.push(loc);
  }
  return out;
}

export function urlsFromHtmlLinks(html: string, pageUrl: string): string[] {
  const out: string[] = [];
  // Linear-time single-pass `<a ...>` extraction avoids dual `[^>]*` ReDoS (#380).
  const tagRe = /<a\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html))) {
    const hm = match[0].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!hm) continue;
    const href = (hm[1] ?? hm[2] ?? hm[3] ?? '').trim();
    if (!href || href.startsWith('#')) continue;
    if (/^(mailto:|javascript:|tel:|data:)/i.test(href)) continue;
    try {
      out.push(new URL(href, pageUrl).toString());
    } catch {
      /* ignore malformed hrefs */
    }
  }
  return out;
}

const FETCH_TEXT_LIMIT = 200_000;

type FetchedBody = {
  ok?: boolean;
  url?: string;
  text?: () => Promise<string>;
  body?: {
    getReader?: () => {
      read: () => Promise<{ done?: boolean; value?: Uint8Array }>;
      cancel: () => Promise<void> | void;
    };
  } | null;
};

export async function readFetchedText(res: FetchedBody | null | undefined): Promise<string> {
  if (!res || res.ok === false) return '';
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = res.text ? await res.text() : '';
    return String(text || '').slice(0, FETCH_TEXT_LIMIT);
  }
  const decoder = new TextDecoder();
  let out = '';
  try {
    while (out.length < FETCH_TEXT_LIMIT) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) out += decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* the remainder is already closed */
    }
  }
  return out.slice(0, FETCH_TEXT_LIMIT);
}

function isApexWwwSameSite(originA: string, originB: string): boolean {
  try {
    const a = new URL(originA);
    const b = new URL(originB);
    const ha = a.hostname.toLowerCase().replace(/^www\./, '');
    const hb = b.hostname.toLowerCase().replace(/^www\./, '');
    return ha === hb && a.port === b.port;
  } catch {
    return false;
  }
}

async function fetchTextSafe(
  url: string,
  fetchImpl: typeof fetch,
  opts: {
    timeoutMs: number;
    checkHop: (candidate: string, hop: number) => boolean;
    headers?: Record<string, string>;
  }
): Promise<{ text: string; finalUrl: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    let current = url;
    for (let hop = 0; hop <= 5; hop++) {
      if (!opts.checkHop(current, hop)) {
        return { text: '', finalUrl: url };
      }
      const res: any = await fetchImpl(current, {
        signal: controller.signal,
        redirect: 'manual',
        headers: opts.headers,
      });
      const status = typeof res?.status === 'number' ? res.status : 200;
      const loc =
        status >= 300 && status < 400
          ? typeof res?.headers?.get === 'function'
            ? res.headers.get('location')
            : null
          : null;
      if (loc) {
        try {
          await res.body?.cancel?.();
        } catch {
          /* ignore */
        }
        current = new URL(loc, current).toString();
        continue;
      }
      // Also support test mocks that ignore redirect:'manual' and set res.url directly
      const finalUrl = res && typeof res.url === 'string' && res.url ? res.url : current;
      if (finalUrl !== current && !opts.checkHop(finalUrl, hop + 1)) {
        try {
          await res.body?.cancel?.();
        } catch {
          /* ignore */
        }
        return { text: '', finalUrl: url };
      }
      const text = await readFetchedText(res);
      return { text, finalUrl };
    }
    return { text: '', finalUrl: url };
  } catch {
    return { text: '', finalUrl: url };
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverSitePages(
  seed: string,
  fetchImpl: typeof fetch,
  opts: { max?: number; timeoutMs?: number; isUrlAllowed?: (url: string) => boolean } = {}
): Promise<SiteSample> {
  const max = normalizeSiteSampleSize(opts.max);
  const timeoutMs = opts.timeoutMs ?? 8000;
  const initialOrigin = new URL(seed).origin;
  let origin = initialOrigin;
  const sitemapUrls: string[] = [];

  const isProtocolAndAllowed = (candidate: string): boolean => {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      if (typeof opts.isUrlAllowed === 'function' && !opts.isUrlAllowed(parsed.toString())) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  const isSameOriginAllowed = (candidate: string): boolean => {
    try {
      const parsed = new URL(candidate);
      if (parsed.origin !== origin) return false;
      return isProtocolAndAllowed(parsed.toString());
    } catch {
      return false;
    }
  };

  // Seed redirect may only re-anchor to apex<->www same-site (or an explicitly allowed origin when isUrlAllowed is supplied).
  const isSeedHopAllowed = (candidate: string, hop: number): boolean => {
    if (!isProtocolAndAllowed(candidate)) return false;
    if (hop === 0) return true;
    try {
      const parsed = new URL(candidate);
      if (parsed.origin === initialOrigin) return true;
      return isApexWwwSameSite(initialOrigin, parsed.origin);
    } catch {
      return false;
    }
  };

  const fetchText = (url: string, allowSeedRedirect = false) =>
    fetchTextSafe(url, fetchImpl, {
      timeoutMs,
      checkHop: allowSeedRedirect ? isSeedHopAllowed : (cand) => isSameOriginAllowed(cand),
      headers: { accept: 'text/html,application/xml,text/xml,text/plain,*/*' },
    });

  const seedPage = await fetchText(seed, true);
  const base = seedPage.finalUrl || seed;
  try {
    origin = new URL(base).origin;
  } catch {
    /* keep initial seed origin */
  }
  const links = seedPage.text ? urlsFromHtmlLinks(seedPage.text, base) : [];

  const root = await fetchText(new URL('/sitemap.xml', origin).toString());
  const locs = urlsFromSitemap(root.text).filter(isSameOriginAllowed);
  sitemapUrls.push(...locs.filter((url) => !/\.xml($|\?)/i.test(url)));
  const nested = locs.filter((url) => /\.xml($|\?)/i.test(url)).slice(0, 2);
  for (const child of nested) {
    if (!isSameOriginAllowed(child)) continue;
    const inner = await fetchText(child);
    sitemapUrls.push(
      ...urlsFromSitemap(inner.text)
        .filter(isSameOriginAllowed)
        .filter((url) => !/\.xml($|\?)/i.test(url))
    );
  }

  return selectSiteSample(base, { sitemapUrls, linkUrls: links, max });
}

export function stripHtml(value: string): string {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export interface HtmlCopyPage {
  url: string;
  text: string;
  headings: string[];
  paragraphs: string[];
  lang?: string;
  links: Array<{ href: string; text?: string }>;
  attributes: Array<{ tag: string; attr: string; value: string }>;
}

function extractHtmlLinks(html: string): Array<{ href: string; text?: string }> {
  const links: Array<{ href: string; text?: string }> = [];
  // Linear-time `<a ...>` scan avoids dual `[^>]*` ReDoS (#380).
  const openRe = /<a\b[^>]*>/gi;
  const lower = html.toLowerCase();
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(html))) {
    if (links.length >= 300) break;
    const hm = match[0].match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hm) continue;
    const href = hm[1].trim();
    if (!href) continue;
    const bodyStart = match.index + match[0].length;
    const closeIdx = lower.indexOf('</a>', bodyStart);
    const inner = closeIdx >= 0 ? html.slice(bodyStart, Math.min(closeIdx, bodyStart + 1000)) : '';
    links.push({ href, text: stripHtml(inner).slice(0, 100) });
  }
  return links;
}

function extractHtmlAttributes(html: string): Array<{ tag: string; attr: string; value: string }> {
  const attributes: Array<{ tag: string; attr: string; value: string }> = [];
  const tagRe = /<([a-zA-Z][\w:-]*)\b([^>]*)>/g;
  for (const match of html.matchAll(tagRe)) {
    if (attributes.length >= 300) break;
    const tag = match[1].toLowerCase();
    const attrRe = /([^\s"'=<>`]+)\s*=\s*["']([^"']*)["']/g;
    for (const attr of match[2].matchAll(attrRe)) {
      if (attributes.length >= 300) break;
      const name = attr[1];
      const value = attr[2];
      if (!/^(?:href|src|srcset|data-[a-z0-9_-]+)$/i.test(name)) continue;
      if (value.length < 4 || value.length > 500) continue;
      attributes.push({ tag, attr: name.toLowerCase(), value });
    }
  }
  return attributes;
}

export function htmlToCopyInput(html: string, url = 'page'): HtmlCopyPage {
  const withoutCode = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');
  const headings = [...withoutCode.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) =>
    stripHtml(m[1])
  );
  const paragraphs = [...withoutCode.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) =>
    stripHtml(m[1])
  );
  const htmlTagMatch = withoutCode.match(/<html\b[^>]*>/i);
  const langMatch = htmlTagMatch ? htmlTagMatch[0].match(/\blang\s*=\s*["']?([a-zA-Z-]+)/i) : null;
  return {
    url,
    text: stripHtml(withoutCode),
    headings: headings.filter(Boolean),
    paragraphs: paragraphs.filter(Boolean),
    lang: langMatch ? langMatch[1] : undefined,
    links: extractHtmlLinks(withoutCode),
    attributes: extractHtmlAttributes(withoutCode),
  };
}

export async function collectSiteCopyPages(
  seed: string,
  fetchImpl: typeof fetch,
  opts: {
    max?: number;
    timeoutMs?: number;
    delayMs?: number;
    isUrlAllowed?: (url: string) => boolean;
  } = {}
): Promise<{ plan: SiteSample; pages: HtmlCopyPage[] }> {
  const plan = await discoverSitePages(seed, fetchImpl, opts);
  const pages: HtmlCopyPage[] = [];
  const timeoutMs = opts.timeoutMs ?? 8000;
  const checkHop = (candidate: string): boolean => {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      if (parsed.origin !== plan.origin) return false;
      if (typeof opts.isUrlAllowed === 'function' && !opts.isUrlAllowed(parsed.toString())) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < plan.urls.length; i++) {
    if (i > 0 && opts.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, opts.delayMs));
    }
    const url = plan.urls[i];
    const { text: html } = await fetchTextSafe(url, fetchImpl, {
      timeoutMs,
      checkHop,
    });
    if (!html) continue;
    pages.push(htmlToCopyInput(html, url));
  }
  return { plan, pages };
}

export function pageEligibleForSiteScore(page: {
  visibleWords?: number;
  hasH1?: boolean;
  hasMain?: boolean;
  hasSection?: boolean;
}): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if ((page.visibleWords ?? 0) < SITE_MIN_VISIBLE_WORDS) {
    reasons.push(`fewer than ${SITE_MIN_VISIBLE_WORDS} visible words`);
  }
  if (!(page.hasH1 || page.hasMain || page.hasSection)) {
    reasons.push('no h1, main, or section');
  }
  return { eligible: reasons.length === 0, reasons };
}

export interface TemplateFinding {
  pageUrl: string;
  patternId: string;
  domPath?: string | null;
}

export function dedupeTemplateFindings(findings: TemplateFinding[] = []): {
  counted: TemplateFinding[];
  suppressed: TemplateFinding[];
} {
  const seen = new Set<string>();
  const counted: TemplateFinding[] = [];
  const suppressed: TemplateFinding[] = [];
  for (const finding of findings) {
    const path = (finding.domPath || '').trim();
    if (!path) {
      counted.push(finding);
      continue;
    }
    const key = `${finding.patternId}::${path}`;
    if (seen.has(key)) {
      suppressed.push(finding);
      continue;
    }
    seen.add(key);
    counted.push(finding);
  }
  return { counted, suppressed };
}

export interface SitePageScore {
  url: string;
  score: number | null;
  tier: string | null;
  eligible: boolean;
  homepage?: boolean;
}

function designTier(score: number): 'Clean' | 'Mild' | 'Heavy' {
  if (score >= 28) return 'Heavy';
  if (score >= 10) return 'Mild';
  return 'Clean';
}

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function aggregateSiteScores(pages: SitePageScore[] = []): {
  status: 'ok' | 'insufficient_pages';
  homepageScore: number | null;
  homepageTier: string | null;
  siteScore: number | null;
  siteTier: string | null;
  verdict: 'aligned' | 'mixed' | 'site-only' | 'insufficient';
  pre2022HeavyRate: null;
  pre2022HeavyRateStatus: 'unmeasured';
  eligiblePages: number;
  totalPages: number;
} {
  const eligible = pages.filter(
    (page) => page.eligible && typeof page.score === 'number' && Number.isFinite(page.score)
  );
  const home = pages.find((page) => page.homepage) || pages[0] || null;
  const homeValid = home && typeof home.score === 'number' && Number.isFinite(home.score);
  const base = {
    homepageScore: homeValid ? home.score : null,
    homepageTier: homeValid ? home.tier || designTier(home.score as number) : null,
    pre2022HeavyRate: null as null,
    pre2022HeavyRateStatus: 'unmeasured' as const,
    eligiblePages: eligible.length,
    totalPages: pages.length,
  };
  if (eligible.length === 0) {
    return {
      ...base,
      status: 'insufficient_pages',
      siteScore: null,
      siteTier: null,
      verdict: 'insufficient',
    };
  }
  const siteScore = median(eligible.map((page) => page.score as number));
  const siteTier = designTier(siteScore);
  let verdict: 'aligned' | 'mixed' | 'site-only' = 'site-only';
  if (base.homepageTier) {
    verdict = base.homepageTier === siteTier ? 'aligned' : 'mixed';
  }
  return {
    ...base,
    status: 'ok',
    siteScore,
    siteTier,
    verdict,
  };
}

export function patternShares(
  findings: TemplateFinding[],
  eligibleUrls: string[]
): Array<{ patternId: string; pages: number; share: number }> {
  const allowed = new Set(eligibleUrls);
  const denom = eligibleUrls.length || 1;
  const byPattern = new Map<string, Set<string>>();
  for (const finding of findings) {
    if (!allowed.has(finding.pageUrl)) continue;
    if (!byPattern.has(finding.patternId)) byPattern.set(finding.patternId, new Set());
    byPattern.get(finding.patternId)!.add(finding.pageUrl);
  }
  return [...byPattern.entries()]
    .map(([patternId, urls]) => ({
      patternId,
      pages: urls.size,
      share: Number((urls.size / denom).toFixed(3)),
    }))
    .sort((a, b) => a.patternId.localeCompare(b.patternId));
}

export function buildRenderedSiteReport(results: any[] = []) {
  const findings: TemplateFinding[] = [];
  for (const result of results) {
    const patterns = Array.isArray(result?.patterns) ? result.patterns : [];
    for (const pattern of patterns) {
      if (!pattern?.triggered) continue;
      findings.push({
        pageUrl: result.finalUrl || result.url,
        patternId: pattern.id,
        domPath:
          pattern.locations?.[0]?.selector ||
          pattern.evidence?.selector ||
          pattern.evidence?.domPath ||
          null,
      });
    }
  }
  const deduped = dedupeTemplateFindings(findings);
  const pages: SitePageScore[] = results.map((result, index) => {
    const validScore = typeof result?.score === 'number' && Number.isFinite(result.score);
    return {
      url: result?.finalUrl || result?.url || `page-${index + 1}`,
      score: validScore ? result.score : null,
      tier: result?.tier ?? null,
      eligible: validScore && !result?.blocked && !result?.error,
      homepage: index === 0,
    };
  });
  const aggregate = aggregateSiteScores(pages);
  return {
    ...aggregate,
    rendered: true as const,
    wordGate: 'not-applied' as const,
    templateSuppressed: deduped.suppressed.length,
    patternShares: patternShares(
      deduped.counted,
      pages.filter((page) => page.eligible).map((page) => page.url)
    ),
  };
}

export function formatSiteSummary(report: {
  status: string;
  verdict?: string | null;
  siteScore?: number | null;
  siteTier?: string | null;
  homepageScore?: number | null;
  homepageTier?: string | null;
}): string {
  const rate = 'Pre-2022 Heavy rate: unmeasured.';
  if (report.status !== 'ok') {
    return `Site mode: ${report.status}. No site score. ${rate}`;
  }
  if (report.verdict === 'mixed') {
    return `Site verdict: mixed. Median ${report.siteScore} (${report.siteTier}) beside homepage ${report.homepageScore} (${report.homepageTier}). ${rate}`;
  }
  return `Site verdict: ${report.verdict}. Median ${report.siteScore} (${report.siteTier}) beside homepage ${report.homepageScore} (${report.homepageTier}). ${rate}`;
}
