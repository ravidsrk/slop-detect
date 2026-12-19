// Local scanning for agent loops (W-03). The hosted API rejects loopback, so
// `slop-detect-mcp --local` drives the Playwright runner in the slop-detect
// package and never calls slop-detect.com. Playwright stays an optional peer:
// the default server is still the HTTP client.

import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AEO_CHECKS,
  COPY_PATTERNS,
  CRAFT_CHECKS,
  DEFINITIONS_VERSION,
  MCP_LOCAL_SERVER_COMMAND,
  PATTERNS,
  PRESETS,
  runAeoChecks,
  stampScanResult,
  SYSTEM_CHECKS,
} from '@slop-detect/core';

const API_HOSTS = new Set(['slop-detect.com', 'www.slop-detect.com']);
const METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'fd00:ec2::254',
]);

function isCloudMetadataUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    const host = u.hostname
      .replace(/^\[|\]$/g, '')
      .toLowerCase()
      .replace(/\.$/, '');
    if (METADATA_HOSTS.has(host)) return true;
    if (host.startsWith('::ffff:') && (host.includes('169.254.') || host.includes('a9fe:'))) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isAllowedLocalHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    if (isHostedApiUrl(u.href)) return false;
    if (isCloudMetadataUrl(u.href)) return false;
    return true;
  } catch {
    return false;
  }
}

function validateLocalFileUrl(raw: string): string {
  let filePath: string;
  try {
    filePath = fileURLToPath(raw);
  } catch {
    throw new Error(`Invalid file:// URL: ${raw}`);
  }
  const root = realpathSync(resolve(process.env.SLOP_LOCAL_ROOT || process.cwd()));
  let lst;
  try {
    lst = lstatSync(filePath);
  } catch {
    throw new Error('Requested local file is outside the allowed workspace or does not exist.');
  }
  if (lst.isSymbolicLink() || !lst.isFile()) {
    throw new Error(
      'MCP --local file:// targets must be regular .html/.htm files (not directories or symlinks).'
    );
  }
  if (!/\.html?$/i.test(filePath)) {
    throw new Error('MCP --local file:// targets must be .html or .htm files.');
  }
  const realFile = realpathSync(filePath);
  const rel = relative(root, realFile);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(
      `Refusing to read file:// target outside workspace root (${root}). Set SLOP_LOCAL_ROOT to explicitly widen it.`
    );
  }
  return realFile;
}

export interface LocalScanOptions {
  axes?: string[];
  preset?: string;
  designMd?: string | boolean;
  brief?: boolean;
}

interface DesignMdLoad {
  text: string;
  from: string;
}

interface LocalCli {
  scanUrl: (url: string, opts?: Record<string, unknown>) => Promise<any>;
  loadDesignMd?: (
    source: string,
    pageUrl: string,
    opts?: { allowFile?: boolean; isUrlAllowed?: (u: string) => boolean }
  ) => Promise<DesignMdLoad | null>;
  startStaticTargetServer?: (target: string) => Promise<{
    url: string;
    urls: string[];
    close: () => Promise<void>;
  }>;
}

let mode = false;
let override: LocalCli | null = null;
let loaderOverride: (() => Promise<LocalCli>) | null = null;

export function isLocalMode() {
  return mode;
}

export function setLocalMode(on: boolean) {
  mode = on;
}

export function resetLocalMode() {
  mode = false;
  override = null;
  loaderOverride = null;
}

export function useLocalCliForTests(cli: LocalCli) {
  mode = true;
  override = cli;
}

export function setCliLoaderForTests(loader: () => Promise<LocalCli>) {
  mode = true;
  loaderOverride = loader;
}

// `--local` or SLOP_DETECT_LOCAL=1. The hosted API stays the default.
export function localModeRequested(
  argv: string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env
) {
  if (argv.includes('--local')) return true;
  const flag = env.SLOP_DETECT_LOCAL;
  return flag === '1' || flag === 'true';
}

export function isLoopbackOrFile(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === 'file:') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const m4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m4) {
    const [a, b] = [Number(m4[1]), Number(m4[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
  }
  return false;
}

export function isHostedApiUrl(raw: string) {
  try {
    const url = new URL(raw, 'https://slop-detect.com');
    return API_HOSTS.has(url.hostname.toLowerCase()) && url.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

// `slop-detect` is an optional peer, so a bare `npx -y slop-detect-mcp` never
// installs it (#357). Say exactly which command works.
export function localScannerMissingMessage(detail: string) {
  return (
    'Local scanning needs the optional slop-detect package (Playwright) installed next to slop-detect-mcp. ' +
    `Start the server with: ${MCP_LOCAL_SERVER_COMMAND} (or add both packages to your project). (${detail})`
  );
}

async function loadCli(): Promise<LocalCli> {
  if (override) return override;
  try {
    if (loaderOverride) return await loaderOverride();
    const spec = 'slop-detect';
    return await import(spec);
  } catch (err) {
    const detail = err && (err as Error).message ? (err as Error).message : String(err);
    if (detail.includes('optional slop-detect package'))
      throw err instanceof Error ? err : new Error(detail);
    throw new Error(localScannerMissingMessage(detail));
  }
}

function assertNotHostedApi(url: string) {
  if (isHostedApiUrl(url)) {
    throw new Error(`Local mode does not call ${url}`);
  }
  if (isCloudMetadataUrl(url)) {
    throw new Error(`Local mode refuses cloud metadata URL ${url}`);
  }
}

// Block fetches of the hosted API. Page fetches, including a page that is
// itself served by slop-detect.com, stay allowed: those are the document,
// not POST /api/scan.
function guardedFetch(input: any, init?: any) {
  const href =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input && typeof input.url === 'string'
          ? input.url
          : String(input);
  assertNotHostedApi(href);
  return fetch(input, init);
}

function lifecycle(entry: any, extra: Record<string, unknown> = {}) {
  return {
    id: entry.id,
    label: entry.label,
    short: entry.short ?? null,
    category: entry.category || extra.category || null,
    weight: entry.weight,
    since: entry.since || extra.since || null,
    status: entry.status || 'active',
    evidenceGrade: entry.evidenceGrade ?? null,
    era: entry.era ?? null,
    modelFamilies: entry.modelFamilies ?? [],
    lastValidatedIn: entry.lastValidatedIn ?? null,
    likelihoodRatio: entry.likelihoodRatio ?? null,
    fpRate: entry.fpRate ?? null,
    fpRatePre2022: entry.fpRatePre2022 ?? null,
    ...extra,
  };
}

// Same catalogue shape as GET /api/patterns, read from the engine in-process.
export function localCatalogue() {
  const patterns = (PATTERNS as any[]).map((p) => lifecycle(p, { since: p.since || 'baseline' }));
  const copyPatterns = (COPY_PATTERNS as any[]).map((p) =>
    lifecycle(p, { category: p.category || 'copy', since: p.since || '2026.08' })
  );
  const aeoChecks = (AEO_CHECKS as any[]).map((c) =>
    lifecycle(c, {
      severity: c.severity || 'recommended',
      required: c.severity === 'required',
    })
  );
  const systemChecks = (SYSTEM_CHECKS as any[]).map((c) => lifecycle(c));
  const craftChecks = (CRAFT_CHECKS as any[]).map((c) => lifecycle(c));
  return {
    version: DEFINITIONS_VERSION,
    count: patterns.length,
    patterns,
    copyCount: copyPatterns.length,
    copyPatterns,
    aeoCount: aeoChecks.length,
    aeoChecks,
    systemCount: systemChecks.length,
    systemChecks,
    craftCount: craftChecks.length,
    craftChecks,
    presets: Object.keys(PRESETS),
    source: 'local-engine',
  };
}

export async function localScan(url: string, opts: LocalScanOptions = {}) {
  assertNotHostedApi(url);
  const cli = await loadCli();
  if (typeof cli.scanUrl !== 'function') {
    throw new Error(localScannerMissingMessage('slop-detect did not export scanUrl'));
  }
  const scanOpts: Record<string, unknown> = {};
  if (opts.axes) scanOpts.axes = opts.axes;
  if (opts.preset) scanOpts.preset = opts.preset;
  if (opts.designMd === true || (typeof opts.designMd === 'string' && opts.designMd !== '')) {
    if (typeof cli.loadDesignMd !== 'function') {
      throw new Error(localScannerMissingMessage('slop-detect did not export loadDesignMd'));
    }
    // Always extract observed system tokens when designMd was requested, even
    // if no /DESIGN.md exists yet (extract_design_system depends on systemContext).
    scanOpts.includeSystem = true;
    const source = opts.designMd === true ? 'auto' : opts.designMd;
    if (source !== 'auto' && !/^https?:\/\//i.test(source)) {
      throw new Error('design_md_url must be "auto" or an http(s):// URL.');
    }
    if (source !== 'auto' && !isAllowedLocalHttpUrl(source)) {
      throw new Error(`Refusing blocked design_md_url: ${source}`);
    }
    const loaded = await cli.loadDesignMd(source, url, {
      allowFile: false,
      isUrlAllowed: isAllowedLocalHttpUrl,
    });
    if (loaded && loaded.text) scanOpts.designMd = loaded.text;
  }

  // Confine file:// targets to workspace root (regular .html/.htm only) and
  // serve via the single-file hardened static server with external network blocked (#374).
  if (/^file:\/\//i.test(url) && !override) {
    const realFile = validateLocalFileUrl(url);
    scanOpts.blockExternalNetwork = true;
    if (typeof cli.startStaticTargetServer === 'function') {
      const srv = await cli.startStaticTargetServer(realFile);
      try {
        const res = await cli.scanUrl(srv.url, scanOpts);
        return stampScanResult({ ...res, url });
      } finally {
        await srv.close().catch(() => {});
      }
    }
    return stampScanResult(await cli.scanUrl(`file://${realFile}`, scanOpts));
  }

  return stampScanResult(await cli.scanUrl(url, scanOpts));
}

export async function localAeo(url: string) {
  assertNotHostedApi(url);
  if (url.startsWith('file:')) {
    throw new Error(
      'check_aeo needs an http(s) URL. A file:// page has no crawler response to check.'
    );
  }
  if (!isAllowedLocalHttpUrl(url)) {
    throw new Error(`check_aeo refused blocked URL: ${url}`);
  }
  return stampScanResult(
    await runAeoChecks(url, {
      fetchImpl: guardedFetch as typeof fetch,
      isUrlAllowed: isAllowedLocalHttpUrl,
    })
  );
}
