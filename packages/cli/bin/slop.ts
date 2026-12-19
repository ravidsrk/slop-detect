#!/usr/bin/env node
// Slop Detector CLI
//
// Usage:
//   slop-detector <url> [<url2> ...] [--json] [--screenshot]
//
// Scores any URL against the AI-design-slop fingerprint and emits a
// pretty terminal report or a machine-readable JSON blob.

import { readFileSync } from 'node:fs';
import {
  scanUrl,
  scanRemote,
  aeoRemote,
  loadDesignMd,
  loadAxeSource,
  buildSarifReport,
  exitCodeForScanResults,
  findNativeEngine,
  runNativeStaticCheck,
} from '../src/index.js';
import type { ScanOptions } from '../src/index.js';
import {
  isPreset,
  PRESETS,
  PATTERNS,
  DEFINITIONS_VERSION,
  SLOP_DETECT_VERSION,
  GRADE_BANDS,
  runAeoChecks,
  buildFixPrompt,
  buildAvoidList,
  generateDesignMd,
  extractDtcgTokens,
  lintDesignMd,
  diffDesignMd,
  stampScanResult,
  formatSiteSummary,
  isReportFormat,
  compareScans,
  aggregateRuns,
  presetCoverage,
  parseSlopRc,
  resolveSlopConfigForUrl,
  evaluateSkillBenchmark,
  formatBenchTsv,
  sanitizeUntrustedScalar,
} from '@slop-detect/core';
import {
  applyInitPlan,
  detectLocalUrl,
  parseProviders,
  planInitFiles,
} from '../src/init-project.js';
import {
  detectVerifyTarget,
  findProjectDesignMd,
  formatDoctorReport,
  runDoctor,
} from '../src/doctor.js';
import {
  avoidListWithinCap,
  diffSavedScans,
  discoverRenderedSite,
  formatScanDocument,
  isLocalTarget,
  pathExists,
  readCopyDir,
  readJsonFile,
  safeWriteFile,
  siteCopyReport,
  siteSummaryDocument,
  startStaticTargetServer,
  writeAeoFixes,
  writeBaseline,
} from '../src/offline.js';

const CLI_VERSION = SLOP_DETECT_VERSION;
const cleanTerm = (v: unknown, maxLen = 300) => sanitizeUntrustedScalar(v, maxLen);

// Flush buffered stdout/stderr pipes before exiting so large (>64KB) --json /
// --sarif payloads are never truncated mid-byte when piped to jq or subprocesses.
function flushAndExit(code: number): Promise<never> {
  process.exitCode = code;
  return new Promise<never>(() => {
    process.stdout.write('', () => {
      process.stderr.write('', () => process.exit(code));
    });
  });
}

const args = process.argv.slice(2);
const urls = [];
const flags = {
  json: false,
  sarif: false,
  fixPrompt: false,
  initDesignMd: false,
  initTokens: false,
  lintDesignMd: null as string | null,
  diffDesignMd: null as [string, string] | null,
  a11y: false,
  screenshot: false,
  verbose: false,
  preset: 'full',
  presetExplicit: false,
  axes: ['design'],
  axesExplicit: false,
  pretty: false,
  share: false,
  failOn: null as string | null,
  failUnderScore: null as number | null,
  failUnderLabel: null as string | null,
  aeo: false,
  remote: false,
  api: null as string | null,
  designMd: null as string | null,
  timeout: null as number | null,
  site: null as number | null,
  siteCopy: null as number | null,
  copyDir: null as string | null,
  brief: false,
  briefFile: null as string | null,
  diffScan: null as [string, string] | null,
  compareTo: null as string | null,
  compareCurrent: null as string | null,
  failOnRegression: false,
  maxDelta: 0,
  saveBaseline: null as string | null,
  runs: null as number | null,
  aggregate: 'median' as 'median' | 'pessimistic',
  format: null as string | null,
  emitAeoFixes: null as string | null,
  origin: null as string | null,
  siteName: null as string | null,
  init: false,
  doctor: false,
  verify: false,
  initProviders: null as string | null,
  initScope: 'project',
  initCi: null as string | null,
  noHooks: false,
  initDir: null as string | null,
  initLocalUrl: null as string | null,
  experimental: false,
  annotateScreenshot: null as string | null,
  only: null as string[] | null,
  skip: null as string[] | null,
  noInlineIgnores: false,
  allowInlineIgnores: false,
  configPath: null as string | null,
  extractTokensOut: null as string | null,
  refFile: null as string | null,
  benchManifest: null as string | null,
  budget: null as number | null,
  checkPath: null as string | null,
};

// Exit codes live in exitCodeForScanResults: 0 scored, 1 over the gate, 2 could
// not scan. Exit 2 is never a Clean score.
const VALID_FAIL_ON = ['mild', 'heavy', 'drift'];

// Parse --fail-under <grade|score> into a max allowed slop score (0..100).
function parseFailUnder(raw: string | undefined): { maxScore: number; label: string } | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  const upper = trimmed.toUpperCase();
  const band = (GRADE_BANDS || []).find((b: any) => b.grade.toUpperCase() === upper);
  if (band) return { maxScore: band.max, label: band.grade };
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (n >= 0 && n <= 100) return { maxScore: n, label: `${n}/100` };
  }
  return null;
}

const VALID_AXES = ['design', 'copy', 'craft'];
function parseAxes(val) {
  if (!val) return null;
  if (val === 'all') return [...VALID_AXES];
  const list = val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const bad = list.filter((a) => !VALID_AXES.includes(a));
  if (bad.length) return { error: bad };
  const out = [...new Set(list)];
  if (!out.includes('design')) out.unshift('design');
  return out;
}

function parseSampleSize(raw: string | undefined, flag: string): number {
  const value = Number(raw);
  if (!raw || String(raw).startsWith('--') || !Number.isInteger(value) || value < 1 || value > 15) {
    console.error(`${flag} needs an integer from 1 to 15.`);
    process.exit(2);
  }
  return value;
}

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--') {
    urls.push(...args.slice(i + 1));
    break;
  }
  if (a === '--json' || a === '-j') flags.json = true;
  else if (a === '--sarif') flags.sarif = true;
  else if (a === '--fix-prompt' || a === '--fix') flags.fixPrompt = true;
  else if (a === '--init-design-md') flags.initDesignMd = true;
  else if (a === '--init-tokens') flags.initTokens = true;
  else if (a === '--extract-tokens' || a.startsWith('--extract-tokens=')) {
    flags.initTokens = true;
    if (a.startsWith('--extract-tokens=')) {
      flags.extractTokensOut = a.slice('--extract-tokens='.length);
    } else if (args[i + 1] && !args[i + 1].startsWith('--') && /\.json$/i.test(args[i + 1])) {
      flags.extractTokensOut = args[++i];
    }
  } else if (a === '--a11y' || a.startsWith('--a11y=')) {
    flags.a11y = true;
    if (!a.startsWith('--a11y=') && args[i + 1] === 'axe') {
      i++;
    }
  } else if (a === '--experimental') {
    flags.experimental = true;
  } else if (a === '--no-inline-ignores') {
    flags.noInlineIgnores = true;
  } else if (a === '--allow-inline-ignores') {
    flags.allowInlineIgnores = true;
  } else if (a === '--only' || a.startsWith('--only=')) {
    const val = a.startsWith('--only=') ? a.slice('--only='.length) : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--only needs a comma-separated list of pattern or axis IDs.');
      process.exit(2);
    }
    flags.only = val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (a === '--skip' || a.startsWith('--skip=')) {
    const val = a.startsWith('--skip=') ? a.slice('--skip='.length) : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--skip needs a comma-separated list of pattern or axis IDs.');
      process.exit(2);
    }
    flags.skip = val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (a === '--config' || a.startsWith('--config=')) {
    const val = a.startsWith('--config=') ? a.slice('--config='.length) : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--config needs a path to a .sloprc.json file.');
      process.exit(2);
    }
    flags.configPath = val;
  } else if (a === '--annotate-screenshot' || a.startsWith('--annotate-screenshot=')) {
    const val = a.startsWith('--annotate-screenshot=')
      ? a.slice('--annotate-screenshot='.length)
      : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--annotate-screenshot needs an output PNG file path.');
      process.exit(2);
    }
    flags.annotateScreenshot = val;
  } else if (a === '--ref' || a.startsWith('--ref=')) {
    const val = a.startsWith('--ref=') ? a.slice('--ref='.length) : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--ref needs a reference image or token JSON path.');
      process.exit(2);
    }
    flags.refFile = val;
  } else if (a === '--tokens' || a.startsWith('--tokens=')) {
    const val = a.startsWith('--tokens=') ? a.slice('--tokens='.length) : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--tokens needs a path to a tokens.json or DESIGN.md file.');
      process.exit(2);
    }
    flags.designMd = val;
  } else if (a === 'check' && i === 0) {
    const next = args[i + 1];
    if (next && !next.startsWith('--')) {
      flags.checkPath = args[++i];
    } else {
      flags.checkPath = '.';
    }
  } else if (a === 'diff' && i === 0) {
    const before = args[++i];
    const after = args[++i];
    if (!before || !after || before.startsWith('--') || after.startsWith('--')) {
      console.error('diff needs two scan JSON files: slop-detect diff <before> <after>.');
      process.exit(2);
    }
    flags.diffScan = [before, after];
  } else if (a === 'bench' && i === 0) {
    const manifestPath = args[++i];
    if (!manifestPath || manifestPath.startsWith('--')) {
      console.error('bench needs a manifest JSON file: slop-detect bench <manifest.json>.');
      process.exit(2);
    }
    flags.benchManifest = manifestPath;
  } else if (a === '--sitemap' || a === '--crawl') {
    if (!flags.site) flags.site = 5;
  } else if (a === '--max-pages' || a.startsWith('--max-pages=')) {
    const raw = a.startsWith('--max-pages=') ? a.slice('--max-pages='.length) : args[++i];
    flags.site = parseSampleSize(raw, '--max-pages');
  } else if (a === '--budget' || a.startsWith('--budget=')) {
    const raw = a.startsWith('--budget=') ? a.slice('--budget='.length) : args[++i];
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0 || val > 100) {
      console.error('--budget needs a score from 0 to 100.');
      process.exit(2);
    }
    flags.budget = val;
    flags.failUnderScore = val;
    flags.failUnderLabel = `${val}/100`;
  } else if (a === '--lint-design-md' || a.startsWith('--lint-design-md=')) {
    const val = a.startsWith('--lint-design-md=') ? a.slice('--lint-design-md='.length) : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--lint-design-md needs a local DESIGN.md path.');
      process.exit(2);
    }
    flags.lintDesignMd = val;
  } else if (a === '--diff-design-md') {
    const base = args[++i];
    const head = args[++i];
    if (!base || !head || base.startsWith('--') || head.startsWith('--')) {
      console.error('--diff-design-md needs two local paths: <base> <head>.');
      process.exit(2);
    }
    flags.diffDesignMd = [base, head];
  } else if (a === '--screenshot') flags.screenshot = true;
  else if (a === '--verbose' || a === '-v') flags.verbose = true;
  else if (a === '--version' || a === '-V') {
    console.log(`slop-detect ${CLI_VERSION} (defs ${DEFINITIONS_VERSION})`);
    process.exit(0);
  } else if (a === '--copy') {
    flags.axes = [...new Set([...flags.axes, 'copy'])];
    flags.axesExplicit = true;
  } else if (a === '--craft') {
    flags.axes = [...new Set([...flags.axes, 'craft'])];
    flags.axesExplicit = true;
  } else if (a === '--aeo') flags.aeo = true;
  else if (a === '--pretty') flags.pretty = true;
  else if (a === '--share') flags.share = true;
  else if (a === '--remote') flags.remote = true;
  else if (a === '--api' || a.startsWith('--api=')) {
    flags.api = a.startsWith('--api=') ? a.slice('--api='.length) : args[++i];
    if (!flags.api || flags.api.startsWith('--')) {
      console.error('--api needs a base URL value (e.g. --api https://slop-detect.com).');
      process.exit(2);
    }
    flags.remote = true; // a custom API endpoint implies remote scanning
  } else if (a === '--design-md' || a.startsWith('--design-md=')) {
    const val = a.startsWith('--design-md=') ? a.slice('--design-md='.length) : args[++i];
    if (!val) {
      console.error(
        '--design-md needs a value: a file path, a URL, or "auto" (looks for <origin>/DESIGN.md).'
      );
      process.exit(2);
    }
    flags.designMd = val;
  } else if (a === '--axes' || a.startsWith('--axes=')) {
    const val = a.startsWith('--axes=') ? a.slice('--axes='.length) : args[++i];
    const parsed: any = parseAxes(val);
    if (!parsed || parsed.error) {
      console.error(
        `Invalid --axes value: ${val}. Options: ${VALID_AXES.join(', ')} (comma-separated) or "all".`
      );
      process.exit(2);
    }
    flags.axes = parsed;
    flags.axesExplicit = true;
  } else if (a === '--fail-on' || a.startsWith('--fail-on=')) {
    const val = (
      a.startsWith('--fail-on=') ? a.slice('--fail-on='.length) : args[++i] || ''
    ).toLowerCase();
    if (!VALID_FAIL_ON.includes(val)) {
      console.error(
        `Invalid --fail-on value: ${val || '(none)'}. Options: ${VALID_FAIL_ON.join(', ')}.`
      );
      process.exit(2);
    }
    flags.failOn = val === 'mild' ? 'Mild' : val === 'drift' ? 'Drift' : 'Heavy';
  } else if (
    a === '--fail-under' ||
    a.startsWith('--fail-under=') ||
    a === '--min-score' ||
    a.startsWith('--min-score=')
  ) {
    const val = a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[++i];
    const parsed = parseFailUnder(val);
    if (!parsed) {
      console.error(
        `Invalid ${a.split('=')[0]} value: ${val || '(none)'}. Expected a letter grade (A+, A, A-, B+, B, B-, C+, C, C-, D+, D, F) or a max slop score (0-100).`
      );
      process.exit(2);
    }
    flags.failUnderScore = parsed.maxScore;
    flags.failUnderLabel = parsed.label;
  } else if (a === '--timeout' || a.startsWith('--timeout=')) {
    const raw = a.startsWith('--timeout=') ? a.slice('--timeout='.length) : args[++i];
    const val = Number(raw);
    if (
      raw == null ||
      String(raw).startsWith('--') ||
      !Number.isFinite(val) ||
      !Number.isInteger(val) ||
      val <= 0
    ) {
      console.error('--timeout needs a positive integer (milliseconds), e.g. --timeout 30000.');
      process.exit(2);
    }
    flags.timeout = val;
  } else if (a === '--site' || a.startsWith('--site=')) {
    const raw = a.startsWith('--site=') ? a.slice('--site='.length) : args[++i];
    flags.site = parseSampleSize(raw, '--site');
  } else if (a === '--site-copy' || a.startsWith('--site-copy=')) {
    const raw = a.startsWith('--site-copy=') ? a.slice('--site-copy='.length) : args[++i];
    flags.siteCopy = parseSampleSize(raw, '--site-copy');
  } else if (a === '--copy-dir' || a.startsWith('--copy-dir=')) {
    const val = a.startsWith('--copy-dir=') ? a.slice('--copy-dir='.length) : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--copy-dir needs a directory of HTML files.');
      process.exit(2);
    }
    flags.copyDir = val;
  } else if (a === '--brief') {
    const next = args[i + 1];
    if (next && !next.startsWith('--') && !/^[a-z][a-z0-9+.-]*:/i.test(next)) {
      flags.briefFile = args[++i];
    }
    flags.brief = true;
  } else if (a === '--diff-scan') {
    const before = args[++i];
    const after = args[++i];
    if (!before || !after || before.startsWith('--') || after.startsWith('--')) {
      console.error('--diff-scan needs two scan JSON files: <before> <after>.');
      process.exit(2);
    }
    flags.diffScan = [before, after];
  } else if (a === '--compare-to' || a.startsWith('--compare-to=')) {
    const baseline = a.startsWith('--compare-to=') ? a.slice('--compare-to='.length) : args[++i];
    if (!baseline || baseline.startsWith('--')) {
      console.error('--compare-to needs a baseline scan JSON file.');
      process.exit(2);
    }
    flags.compareTo = baseline;
    const next = args[i + 1];
    if (next && !next.startsWith('--') && !/^[a-z][a-z0-9+.-]*:/i.test(next)) {
      flags.compareCurrent = args[++i];
    }
  } else if (a === '--fail-on-regression') {
    flags.failOnRegression = true;
    const next = args[i + 1];
    if (next && /^\d+$/.test(next)) flags.maxDelta = Number(args[++i]);
  } else if (a === '--save-baseline' || a.startsWith('--save-baseline=')) {
    const path = a.startsWith('--save-baseline=') ? a.slice('--save-baseline='.length) : args[++i];
    if (!path || path.startsWith('--')) {
      console.error('--save-baseline needs a file path.');
      process.exit(2);
    }
    flags.saveBaseline = path;
  } else if (a === '--runs' || a.startsWith('--runs=')) {
    const raw = a.startsWith('--runs=') ? a.slice('--runs='.length) : args[++i];
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      console.error('--runs needs an integer from 1 to 5.');
      process.exit(2);
    }
    flags.runs = n;
  } else if (a === '--aggregate' || a.startsWith('--aggregate=')) {
    const val = a.startsWith('--aggregate=') ? a.slice('--aggregate='.length) : args[++i];
    if (val !== 'median' && val !== 'pessimistic') {
      console.error('--aggregate must be median or pessimistic.');
      process.exit(2);
    }
    flags.aggregate = val;
  } else if (a === '--format' || a.startsWith('--format=')) {
    const val = a.startsWith('--format=') ? a.slice('--format='.length) : args[++i];
    if (!val || !isReportFormat(val)) {
      console.error(
        `Unknown --format ${val || '(none)'}. Options: agent, github, sarif, junit, gitlab, json.`
      );
      process.exit(2);
    }
    flags.format = val;
  } else if (a === '--emit-aeo-fixes' || a.startsWith('--emit-aeo-fixes=')) {
    const val = a.startsWith('--emit-aeo-fixes=') ? a.slice('--emit-aeo-fixes='.length) : args[++i];
    if (!val || val.startsWith('--')) {
      console.error('--emit-aeo-fixes needs a directory to write starter files into.');
      process.exit(2);
    }
    flags.emitAeoFixes = val;
  } else if (a === '--origin' || a.startsWith('--origin=')) {
    flags.origin = a.startsWith('--origin=') ? a.slice('--origin='.length) : args[++i];
  } else if (a === '--site-name' || a.startsWith('--site-name=')) {
    flags.siteName = a.startsWith('--site-name=') ? a.slice('--site-name='.length) : args[++i];
  } else if (a === 'init' && i === 0) flags.init = true;
  else if (a === 'doctor' && i === 0) flags.doctor = true;
  else if (a === 'verify' && i === 0) flags.verify = true;
  else if (a === '--providers' || a.startsWith('--providers=')) {
    flags.initProviders = a.startsWith('--providers=') ? a.slice('--providers='.length) : args[++i];
  } else if (a === '--scope' || a.startsWith('--scope=')) {
    flags.initScope = a.startsWith('--scope=') ? a.slice('--scope='.length) : args[++i] || '';
  } else if (a === '--ci' || a.startsWith('--ci=')) {
    flags.initCi = a.startsWith('--ci=') ? a.slice('--ci='.length) : args[++i];
  } else if (a === '--no-hooks') flags.noHooks = true;
  else if (a === '--local-url' || a.startsWith('--local-url=')) {
    flags.initLocalUrl = a.startsWith('--local-url=') ? a.slice('--local-url='.length) : args[++i];
  } else if (a === '--dir' || a.startsWith('--dir=')) {
    flags.initDir = a.startsWith('--dir=') ? a.slice('--dir='.length) : args[++i];
  } else if (a === '--help' || a === '-h') {
    help();
    process.exit(0);
  } else if (a === '--preset' || a === '-p') {
    const val = args[++i];
    if (!val || !isPreset(val)) {
      console.error(`Unknown preset: ${val}. Options: ${Object.keys(PRESETS).join(', ')}`);
      process.exit(2);
    }
    flags.preset = val;
    flags.presetExplicit = true;
  } else if (a.startsWith('--preset=')) {
    const val = a.slice('--preset='.length);
    if (!isPreset(val)) {
      console.error(`Unknown preset: ${val}. Options: ${Object.keys(PRESETS).join(', ')}`);
      process.exit(2);
    }
    flags.preset = val;
    flags.presetExplicit = true;
  } else if (a.startsWith('--')) {
    console.error(`Unknown flag: ${a}`);
    process.exit(2);
  } else urls.push(a);
}

function readLocalText(path: string, flagName: string) {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    console.error(`Could not read ${path} for ${flagName}: ${e.message}`);
    process.exit(2);
  }
}

if (flags.lintDesignMd && flags.diffDesignMd) {
  console.error('Pass either --lint-design-md or --diff-design-md, not both.');
  process.exit(2);
}

if (flags.lintDesignMd || flags.diffDesignMd) {
  if (urls.length) {
    console.error(
      '--lint-design-md and --diff-design-md read local DESIGN.md files and do not take a URL.'
    );
    process.exit(2);
  }
  if (flags.lintDesignMd) {
    const lint = lintDesignMd(readLocalText(flags.lintDesignMd, '--lint-design-md'));
    if (flags.json) console.log(JSON.stringify(lint, null, 2));
    else {
      console.log(
        `DESIGN.md ${lint.valid ? 'valid' : 'invalid'} (specVersion ${lint.specVersion}, ${lint.errors.length} errors, ${lint.warnings.length} warnings)`
      );
      for (const issue of lint.issues) {
        console.log(
          `  ${issue.severity} ${issue.ruleId}${issue.path ? ` ${issue.path}` : ''}: ${issue.message}`
        );
      }
      if (!lint.issues.length) console.log('  No issues.');
    }
    process.exit(lint.valid ? 0 : 1);
  }
  const [basePath, headPath] = flags.diffDesignMd;
  const diff = diffDesignMd(
    readLocalText(basePath, '--diff-design-md'),
    readLocalText(headPath, '--diff-design-md')
  );
  if (flags.json) console.log(JSON.stringify(diff, null, 2));
  else {
    console.log(
      `DESIGN.md diff: ${diff.breaking ? 'breaking' : 'compatible'} (${diff.added.length} added, ${diff.removed.length} removed, ${diff.changed.length} changed)`
    );
    for (const row of diff.added) console.log(`  added ${row.path} = ${row.value}`);
    for (const row of diff.removed) console.log(`  removed ${row.path} = ${row.value}`);
    for (const row of diff.changed)
      console.log(`  changed ${row.path}: ${row.before} → ${row.after}`);
    if (!diff.added.length && !diff.removed.length && !diff.changed.length) {
      console.log('  No token changes.');
    }
  }
  process.exit(diff.breaking ? 1 : 0);
}

if (flags.format && flags.json && flags.format !== 'json') {
  console.error('Pass either --json or --format, not both.');
  process.exit(2);
}
if (flags.format && flags.sarif && flags.format !== 'sarif') {
  console.error('Pass either --sarif or --format, not both.');
  process.exit(2);
}
if (flags.site && flags.siteCopy) {
  console.error('Pass either --site or --site-copy, not both.');
  process.exit(2);
}

if (flags.doctor) {
  if (urls.length) {
    console.error('doctor inspects local setup and does not take a URL.');
    process.exit(2);
  }
  const report = runDoctor(flags.initDir || process.cwd());
  console.log(flags.json ? JSON.stringify(report, null, 2) : formatDoctorReport(report));
  process.exit(report.ok ? 0 : 1);
}

if (flags.verify) {
  const cwd = flags.initDir || process.cwd();
  if (!flags.axesExplicit) {
    flags.axes = ['design', 'copy', 'craft'];
    flags.axesExplicit = true;
  }
  if (!flags.designMd && !flags.refFile) {
    const projectDesignMd = findProjectDesignMd(cwd);
    if (projectDesignMd && !flags.remote) {
      flags.designMd = projectDesignMd;
    } else if (flags.remote) {
      flags.designMd = 'auto';
    }
  }
  if (!flags.compareTo && pathExists('.slop/baseline.json')) {
    try {
      const base = readJsonFile('.slop/baseline.json');
      if (base?.definitionsVersion === DEFINITIONS_VERSION) {
        flags.compareTo = '.slop/baseline.json';
        flags.failOnRegression = true;
      }
    } catch {
      // ignore unreadable baseline in auto-detect; doctor flags it explicitly
    }
  }
  if (!flags.failOn && flags.failUnderScore == null) {
    flags.failOn = 'Heavy';
  }
  if (urls.length === 0) {
    const detected = detectVerifyTarget(cwd);
    if (detected) {
      urls.push(detected);
    } else {
      console.error(
        'verify needs a URL/build directory or a configured .slop/local-url (e.g. `slop-detect verify http://127.0.0.1:3000` or `slop-detect verify ./dist`).'
      );
      process.exit(2);
    }
  }
}

if (flags.init) {
  if (urls.length) {
    console.error('init writes project files and does not take a URL.');
    process.exit(2);
  }
  try {
    const providers = parseProviders(flags.initProviders || undefined);
    const dir = flags.initDir || process.cwd();
    const localUrl = (flags.initLocalUrl || '').trim() || detectLocalUrl(dir);
    const files = planInitFiles({
      providers,
      scope: flags.initScope,
      ci: flags.initCi,
      hooks: !flags.noHooks,
      localUrl: localUrl || undefined,
    });
    const wrote = applyInitPlan(dir, files);
    console.log(
      `init wrote ${wrote.written.length} file(s), left ${wrote.unchanged.length} unchanged, skipped ${wrote.skipped.length}.`
    );
    for (const path of wrote.written) console.log(`  wrote ${path}`);
    for (const path of wrote.unchanged) console.log(`  unchanged ${path}`);
    for (const path of wrote.skipped) console.log(`  skipped ${path}`);
    if (!flags.noHooks && !localUrl) {
      console.log(
        'No dev-server URL detected. Pass --local-url, set SLOP_LOCAL_URL, or write .slop/local-url (for example http://127.0.0.1:3000/). Until then the hooks do nothing.'
      );
    }
    process.exit(0);
  } catch (e) {
    console.error(e.message || String(e));
    process.exit(2);
  }
}

if (flags.copyDir) {
  if (urls.length) {
    console.error('--copy-dir reads local HTML and does not take a URL.');
    process.exit(2);
  }
  if (!pathExists(flags.copyDir)) {
    console.error(`Could not read ${flags.copyDir} for --copy-dir.`);
    console.error('Scan could not run. This is not a Clean score.');
    process.exit(2);
  }
  let report;
  try {
    report = readCopyDir(flags.copyDir);
  } catch (e) {
    console.error(e.message || String(e));
    console.error('Scan could not run. This is not a Clean score.');
    process.exit(2);
  }
  const copyLine =
    report.status === 'ok'
      ? `Site copy: ${report.score}/100 ${report.tier}. Qualifying pages: ${report.qualifyingPages}. Rendered: false. Pre-2022 Heavy rate: unmeasured.`
      : `Site copy: ${report.status} (${report.qualifyingPages} qualifying, ${report.requiredPages} required). No site score. Rendered: false. Pre-2022 Heavy rate: unmeasured.`;
  console.log(flags.json || flags.format === 'json' ? JSON.stringify(report, null, 2) : copyLine);
  process.exit(0);
}

if (flags.emitAeoFixes) {
  try {
    const names = writeAeoFixes(flags.emitAeoFixes, {
      origin: flags.origin || undefined,
      siteName: flags.siteName || undefined,
    });
    console.log(`Wrote ${names.join(', ')} in ${flags.emitAeoFixes}.`);
    process.exit(0);
  } catch (e) {
    console.error(e.message || String(e));
    process.exit(2);
  }
}

if (flags.checkPath) {
  const native = findNativeEngine();
  if (!native) {
    console.error(
      'Native Rust static engine binary not found. Build locally with `cargo build --release -p slop-cli` or run `./skills/slop-detect/scripts/slop-detect check`.'
    );
    process.exit(2);
  }
  const fmt = flags.json ? 'json' : flags.sarif ? 'sarif' : flags.format || 'human';
  const res = runNativeStaticCheck(native.binary, flags.checkPath, {
    designMd: flags.designMd,
    format: fmt,
    failOn: flags.failOn || 'error',
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.exitCode);
}

if (flags.benchManifest) {
  try {
    const manifest = readJsonFile(flags.benchManifest);
    const report = evaluateSkillBenchmark(manifest);
    console.log(flags.json ? JSON.stringify(report, null, 2) : formatBenchTsv(report));
    process.exit(0);
  } catch (e: any) {
    console.error(e.message || String(e));
    process.exit(2);
  }
}

if (flags.diffScan) {
  try {
    const diff = diffSavedScans(readJsonFile(flags.diffScan[0]), readJsonFile(flags.diffScan[1]));
    console.log(flags.json ? JSON.stringify(diff, null, 2) : diff.text);
    process.exit(0);
  } catch (e) {
    console.error(e.message || String(e));
    process.exit(2);
  }
}

if (flags.briefFile) {
  if (!pathExists(flags.briefFile)) {
    console.error(`Could not read ${flags.briefFile} for --brief.`);
    console.error('Scan could not run. This is not a Clean score.');
    process.exit(2);
  }
  try {
    const listed = avoidListWithinCap(readJsonFile(flags.briefFile));
    console.log(listed.text);
    process.exit(listed.text.includes('This is not a Clean score.') ? 2 : 0);
  } catch (e) {
    console.error(e.message || String(e));
    process.exit(2);
  }
}

if (flags.compareTo && flags.compareCurrent) {
  if (urls.length) {
    console.error('--compare-to with two files does not take URLs.');
    process.exit(2);
  }
  try {
    const report = compareScans(readJsonFile(flags.compareTo), readJsonFile(flags.compareCurrent), {
      maxDelta: flags.maxDelta,
    });
    if (!report.comparable) {
      console.error(report.error || report.text);
      process.exit(2);
    }
    console.log(flags.json ? JSON.stringify(report, null, 2) : report.text);
    process.exit(flags.failOnRegression && report.regression ? 1 : 0);
  } catch (e) {
    console.error(e.message || String(e));
    console.error('Scan could not run. This is not a Clean score.');
    process.exit(2);
  }
}

const formatSavedFile = Boolean(
  flags.format && urls.length === 1 && pathExists(urls[0]) && /\.json$/i.test(urls[0])
);

if (!formatSavedFile && urls.length === 0) {
  help();
  process.exit(2);
}

if (flags.timeout && flags.remote) {
  console.error(
    '--timeout applies to local Playwright navigation only; drop --remote or omit --timeout.'
  );
  process.exit(2);
}

if (flags.initDesignMd && flags.remote) {
  console.error(
    '--init-design-md requires local DOM token extraction; drop --remote to generate DESIGN.md.'
  );
  process.exit(2);
}

if (flags.initTokens && flags.remote) {
  console.error(
    '--init-tokens requires local DOM token extraction; drop --remote to generate tokens.json.'
  );
  process.exit(2);
}

if (flags.initDesignMd && flags.initTokens) {
  console.error(
    '--init-design-md and --init-tokens both write the extracted system to stdout. Pass only one.'
  );
  process.exit(2);
}

if (flags.a11y && flags.remote) {
  console.error(
    '--a11y runs axe-core in the local browser. It never changes a score. Drop --remote.'
  );
  process.exit(2);
}

// Normalize bare hostnames the way the web UI does: `slop-detect example.com`
// should Just Work. Local directories and HTML files (`./dist`, `file://...`)
// are preserved and served over an ephemeral loopback server in Main (#210).
if (!formatSavedFile) {
  for (let i = 0; i < urls.length; i++) {
    const u = urls[i].trim();
    if (isLocalTarget(u)) {
      urls[i] = u;
      continue;
    }
    const scheme = u.match(/^([a-z][a-z0-9+.-]*):/i);
    if (scheme && !/^https?$/i.test(scheme[1])) {
      console.error(
        `Only http(s) URLs can be scanned (or existing local HTML/build directories): ${u}`
      );
      process.exit(2);
    }
    urls[i] = /^https?:\/\//i.test(u) ? u : 'https://' + u;
  }
}

function help() {
  // Generate the pattern list from core so it never drifts from what ships.
  const patternLines = PATTERNS.map((p, i) => {
    const n = String(i + 1).padStart(2, ' ');
    const short = p.short || p.id;
    // Use the longer label as the description, unless it just repeats the short
    // name or is too long for one line.
    const desc = p.label && p.label.length <= 52 && p.label !== short ? p.label : '';
    const line = `  ${n}. ${short.padEnd(20, ' ')}` + (desc ? ` — ${desc}` : '');
    return `${line} (w${p.weight})`;
  }).join('\n');

  console.log(`
Slop Detector — score landing pages against ${PATTERNS.length} AI-design-slop patterns (defs ${DEFINITIONS_VERSION})

Usage:
  slop-detect <url|dir> [<url2> ...] [options]
  slop-detect verify [url|dir]      One-command 5-axis gate (design+copy+craft+DESIGN.md+baseline)
  slop-detect doctor                Diagnose Node, Chromium, DESIGN.md, .sloprc.json, MCP & hooks
  slop-detect init                  Bootstrap MCP, hooks, and CI config for coding agents
  slop-detect diff <a> <b>          Compare two saved scan JSON files

Options:
  --json, -j          Emit JSON instead of pretty output
  --format <name>     agent, github, sarif, junit, gitlab, or json
  --sarif             Emit SARIF 2.1.0 report for GitHub Code Scanning
  --fix-prompt, --fix Emit the long remediation prompt
  --brief [file]      Short avoid list (at most 120 words). Does not replace
                      --fix-prompt. A saved scan JSON skips the browser.
  --diff-scan <a> <b> Diff two saved scan JSON files
  --compare-to <baseline> [current]
                      Compare scan JSON. A definitions mismatch is not a score
                      delta. Two files and no URL stays offline. One file scans
                      the URL, then compares. --fail-on-regression [maxDelta]
                      exits 1 when the score rises above maxDelta (default 0)
                      or a new pattern appears. A mismatch exits 2.
  --save-baseline <file>
                      Write this scan as a baseline. One URL. An unscored page
                      exits 2 and is not a Clean score.
  --runs <n>          Scan 1 to 5 times. The page score stays the last run.
                      A median or --aggregate pessimistic score is printed
                      beside it. Not a measured CLI-vs-API identity proof.
  --aggregate <m>     median (default) or pessimistic. Used with --runs.
  --copy-dir <dir>    Score HTML files on the copy axis. Does not render.
                      Pre-2022 Heavy rate is unmeasured.
  --site-copy <n>     Fetch up to n same-origin HTML pages and score copy.
                      n is 1 to 15. Does not render. Not a design score.
  --site <n>          Render up to n same-origin pages. Median beside homepage.
                      Shared template selectors count once. Word gate is not
                      applied, because scan results have no visible-word count.
  --emit-aeo-fixes <dir>
                      Write starter robots.txt, llms.txt, ard.json, and link
                      headers. No model. Not a live mirror of ai.robots.txt.
  init                Write project skill, MCP, and hook files (--dir, --providers,
                      --scope=project, --no-hooks, --ci github, --local-url).
                      The dev-server URL is detected from package.json when
                      --local-url is absent. Not a registry submission. Does not
                      write outside --dir or the project.
  --init-design-md    Extract live DOM tokens and generate a starter DESIGN.md
  --init-tokens       Extract live DOM tokens and write a DTCG tokens.json
  --lint-design-md <file>
                      Lint a local DESIGN.md (broken refs, contrast, orphans).
                      No URL and no browser. Exits 1 when the file has errors.
  --diff-design-md <base> <head>
                      Diff two local DESIGN.md files. Exits 1 when the diff
                      removes or changes a token.
  --a11y              Optional axe-core report. Off by default. Local browser
                      only. Never changes Clean/Mild/Heavy, craft, or the gate.
                      Requires the optional axe-core package.
  --screenshot        Include a base64 hero screenshot in JSON output
  --verbose, -v       Show evidence details for every triggered pattern
  --preset, -p <p>    Scoring preset: full (default), strict, marketing, minimal,
                      editorial, devtool. Filters design only. Copy, craft,
                      AEO, and system keep their own scores.
  --axes <list>       Axes to score: design (default), copy, craft. Comma-separated or "all"
  --copy              Also score the copy axis
  --craft             Also score the craft-floor axis (never feeds Clean/Mild/Heavy)
  --aeo               Add the AEO axis: can AI search and agent crawlers fetch
                      and parse this page? (network checks, no browser)
  --remote            Scan via the slop-detect.com API instead of a local browser
                      (no Playwright/Chromium install needed; private share:false by default).
                      Honors SLOP_API_KEY. Pass --share to mint a public permalink.
  --share             Opt in to a public permalink when using --remote
  --pretty            Force human terminal output even under CLAUDECODE/CURSOR_AGENT
  --api <url>         Use a custom API base (implies --remote). Env: SLOP_API
  --design-md <src>   System axis: check the page against its declared design
                      system (DESIGN.md spec). <src> = file path, URL, or "auto"
                      (looks for <origin>/DESIGN.md). Reports drift, not slop —
                      higher is better.
  --tokens <src>      Alias for --design-md accepting a DTCG tokens.json or DESIGN.md
  --extract-tokens [file]
                      Extract live DOM tokens as DTCG 2025.10 JSON (stdout or file)
  --ref <src>         Reference DESIGN.md / tokens file to verify against
  --config <file>     Path to a .sloprc.json config with assertions and waivers
  --only <ids>        Comma-separated pattern IDs or axis names to include
  --skip <ids>        Comma-separated pattern IDs or axis names to exclude
  --no-inline-ignores Ignore inline data-slop-ignore / comment waivers on the page
  --experimental      Include weight-0 experimental watchlist checks
  --annotate-screenshot <png>
                      Save a PNG screenshot with bounding boxes on triggered patterns
  --budget <n>        Alias for --fail-under <n> (maximum allowed slop score 0-100)
  --sitemap, --crawl  Alias for --site 5 (or combine with --max-pages <n>)
  --max-pages <n>     Page sample limit (1-15) for --sitemap / --crawl / --site
  diff <a> <b>        Alias for --diff-scan <a> <b>
  bench <manifest>    Evaluate a benchmark manifest JSON and print TSV/JSON summary
  --fail-on <tier>    Exit 1 if any scored page is at/above tier: mild | heavy.
                      A blocked or errored scan exits 2, with or without this flag.
                      Exit 2 means the scan could not run. It is not a Clean score.
  --fail-under <g|n>  Exit non-zero (1) if any page's grade/score is worse than <g|n>
                      (e.g. --fail-under B or --fail-under 15).
  --timeout <ms>      Local Playwright navigation timeout in ms (default 30000)
  --version, -V       Print CLI and definitions version
  --help, -h          Show this help

Examples:
  slop-detect https://news.ycombinator.com
  slop-detect https://aura.build https://lovable.dev --verbose
  slop-detect https://example.com --copy             # design + copy slop
  slop-detect https://example.com --fix-prompt       # generate LLM remediation prompt
  slop-detect https://example.com --init-design-md > DESIGN.md
  slop-detect https://example.com --init-tokens > tokens.json
  slop-detect --lint-design-md ./DESIGN.md
  slop-detect --diff-design-md ./base/DESIGN.md ./head/DESIGN.md
  slop-detect https://mysite.com --fail-on heavy     # CI gate: fail on heavy slop
  slop-detect https://mysite.com --fail-under B      # CI gate: require at least grade B

The ${PATTERNS.length} patterns scored:
${patternLines}

Tier thresholds:
  Clean: 0-9   ·   Mild: 10-27   ·   Heavy: 28+
`);
}

// ── ANSI colors ──────────────────────────────────────────────────────────────
const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  grey: '\x1b[90m',
};

function tierStyle(tier) {
  if (tier === 'Heavy') return C.red;
  if (tier === 'Mild') return C.yellow;
  return C.green;
}

function emoji(tier) {
  if (tier === 'Heavy') return '🔴';
  if (tier === 'Mild') return '🟡';
  return '🟢';
}

function waivedNote(result) {
  if (!Array.isArray(result.waivedPatterns) || result.waivedPatterns.length === 0) return '';
  return `  ${C.grey}(raw ${result.rawScore} · ${result.waivedPatterns.length} waived by DESIGN.md)${C.reset}`;
}

function renderPretty(result) {
  // Blocked / dead-page result has no tier and no patterns to render.
  if (result.blocked) {
    console.log();
    console.log(`${C.bold}${cleanTerm(result.url)}${C.reset}`);
    if (result.title) console.log(`${C.grey}${cleanTerm(result.title)}${C.reset}`);
    console.log();
    console.log(
      `  ${C.yellow}⚠ Cannot score${C.reset}  ·  ${C.grey}${cleanTerm(result.code)}${C.reset}`
    );
    console.log(`  ${cleanTerm(result.error)}`);
    if (result.hint) console.log(`  ${C.grey}${cleanTerm(result.hint)}${C.reset}`);
    console.log();
    return;
  }

  const ts = tierStyle(result.tier);
  console.log();
  console.log(`${C.bold}${cleanTerm(result.url)}${C.reset}`);
  if (result.title) console.log(`${C.grey}${cleanTerm(result.title)}${C.reset}`);
  if (result.h1) console.log(`${C.grey}H1: "${cleanTerm(result.h1)}"${C.reset}`);
  console.log();

  // Multi-axis: show the unified headline + per-axis breakdown.
  // Craft is a separate floor (higher is better) and has no Clean/Mild/Heavy tier.
  const scoredAxes = result.axes
    ? Object.fromEntries(Object.entries(result.axes).filter(([name]) => name !== 'craft'))
    : null;
  const multi = scoredAxes && scoredAxes.copy;
  if (multi) {
    const ut = tierStyle(result.unifiedTier);
    console.log(
      `  ${emoji(result.unifiedTier)} ${ut}${C.bold}${result.unifiedTier}${C.reset}` +
        `  ·  ${C.bold}${result.unifiedGrade}${C.reset}` +
        `  ·  unified ${C.bold}${result.unifiedScore}${C.reset}/100` +
        `  ${C.grey}(${Object.keys(scoredAxes).length} axes)${C.reset}`
    );
    console.log();
    for (const name of Object.keys(scoredAxes)) {
      const ax = scoredAxes[name];
      const ax_ts = tierStyle(ax.tier);
      const note = ax.thin ? `${C.grey} (too little copy to judge)${C.reset}` : '';
      console.log(
        `  ${emoji(ax.tier)} ${C.bold}${name.padEnd(7)}${C.reset} ${ax_ts}${ax.tier.padEnd(6)}${C.reset}` +
          `  ${ax.grade.padEnd(3)}  score ${C.bold}${String(ax.score).padStart(3)}${C.reset}/100` +
          `  ${String(ax.patternsFlagged).padStart(2)}/${ax.patternsTotal} flagged${note}`
      );
    }
    if (Array.isArray(result.waivedPatterns) && result.waivedPatterns.length) {
      console.log(
        `  ${C.grey}DESIGN.md waived ${result.waivedPatterns.length} declared pattern(s); raw design score ${result.rawScore}.${C.reset}`
      );
    }
    console.log();
  } else {
    console.log(
      `  ${emoji(result.tier)} ${ts}${C.bold}${result.tier}${C.reset}` +
        `  ·  ${C.bold}${result.grade || '?'}${C.reset}` +
        `  ·  score ${C.bold}${result.score}${C.reset}/100` +
        `  ·  ${C.bold}${result.patternsFlagged}${C.reset}/${result.patternsTotal} patterns triggered` +
        waivedNote(result)
    );
    if (result.verdict) console.log(`  ${C.grey}${result.verdict}${C.reset}`);
    console.log();
  }

  // Design-axis pattern detail (always shown — it's the primary fingerprint).
  // Declared DESIGN.md waivers stay out of the triggered list.
  const flagged = result.patterns.filter((p) => p.triggered && !p.waived);
  const waivedRows = result.patterns.filter((p) => p.waived);
  const clean = result.patterns.filter((p) => !p.triggered);

  if (flagged.length) {
    console.log(`${C.bold}Triggered:${C.reset}`);
    for (const p of flagged) {
      console.log(`  ${C.red}✗${C.reset} ${p.label}  ${C.grey}(+${p.weight})${C.reset}`);
      if (flags.verbose) {
        const ev = { ...p.evidence };
        delete ev.triggered;
        console.log(`      ${C.grey}${cleanTerm(JSON.stringify(ev), 200)}${C.reset}`);
      }
    }
    console.log();
  }

  if (clean.length && !flags.json) {
    console.log(`${C.dim}Clean:${C.reset}`);
    const names = clean.map((p) => p.short).join(', ');
    console.log(`  ${C.dim}${names}${C.reset}`);
    console.log();
  }

  if (result.craft) {
    const craft = result.craft;
    console.log(
      `  ${C.bold}craft${C.reset}   score ${C.bold}${craft.score}${C.reset}/100` +
        `  ${C.grey}(floor · does not change ${result.tier})${C.reset}`
    );
    const failed = craft.failed || [];
    if (failed.length) {
      console.log(`${C.bold}Craft floor:${C.reset}`);
      for (const p of failed) {
        console.log(`  ${C.red}✗${C.reset} ${p.label}  ${C.grey}(${p.weight})${C.reset}`);
      }
    }
    console.log();
  }

  if (waivedRows.length) {
    console.log(`${C.bold}Waived by DESIGN.md:${C.reset}`);
    const reasons = new Map((result.waivedPatterns || []).map((w) => [w.id, w.reason]));
    for (const p of waivedRows) {
      console.log(
        `  ${C.grey}·${C.reset} ${cleanTerm(p.label)}  ${C.grey}${cleanTerm(reasons.get(p.id) || '')}${C.reset}`
      );
    }
    console.log();
  }

  const axe = result.a11y && result.a11y.axe;
  if (axe && axe.enabled) {
    const count = typeof axe.violationCount === 'number' ? axe.violationCount : 0;
    console.log(
      `  ${C.bold}a11y${C.reset}   axe ${C.bold}${count}${C.reset} violations` +
        `  ${C.grey}(separate · does not change the score)${C.reset}`
    );
    if (axe.error) console.log(`  ${C.yellow}⚠ ${axe.error}${C.reset}`);
    const rules = Array.isArray(axe.rules) ? axe.rules : [];
    for (const rule of rules.slice(0, 15)) {
      console.log(
        `  ${C.grey}·${C.reset} ${rule.ruleId}  ${C.grey}(${rule.impact}, ${rule.nodeCount} nodes)${C.reset}`
      );
    }
    if (rules.length > 15) {
      console.log(`  ${C.grey}… ${rules.length - 15} more in --json${C.reset}`);
    }
    if (axe.disclaimer) console.log(`  ${C.grey}${axe.disclaimer}${C.reset}`);
    console.log();
  }

  // Copy axis detail.
  if (result.axes && result.axes.copy && !result.axes.copy.thin) {
    const cflag = result.axes.copy.patterns.filter((p) => p.triggered);
    if (cflag.length) {
      console.log(`${C.bold}Copy slop:${C.reset}`);
      for (const p of cflag) {
        console.log(`  ${C.red}✗${C.reset} ${p.label}  ${C.grey}(+${p.weight})${C.reset}`);
        if (flags.verbose) {
          const ev = { ...p.evidence };
          delete ev.triggered;
          console.log(`      ${C.grey}${JSON.stringify(ev).slice(0, 200)}${C.reset}`);
        }
      }
      console.log();
    }
  }
}

function aeoTierStyle(tier) {
  if (tier === 'Eligible' || tier === 'AI-Ready') return C.green;
  if (tier === 'Partially Eligible' || tier === 'Partial') return C.yellow;
  return C.red;
}
function aeoEmoji(tier) {
  if (tier === 'Eligible' || tier === 'AI-Ready') return '🟢';
  if (tier === 'Partially Eligible' || tier === 'Partial') return '🟡';
  return '🔴';
}

function renderAeo(aeo) {
  const ts = aeoTierStyle(aeo.tier);
  console.log(
    `  ${aeoEmoji(aeo.tier)} ${C.bold}AEO    ${C.reset} ${ts}${String(aeo.tier).padEnd(20)}${C.reset}` +
      `  score ${C.bold}${String(aeo.score).padStart(3)}${C.reset}/${aeo.maxScore}` +
      `  ${C.grey}(${aeo.passed.length}/${aeo.checks.length} checks · ${aeo.durationMs}ms)${C.reset}`
  );
  console.log(`  ${C.grey}Can this page be fetched and read?${C.reset}`);
  console.log();
  const failed = aeo.failed;
  if (failed.length) {
    console.log(`${C.bold}AEO issues:${C.reset}`);
    for (const c of failed) {
      const sev = c.severity === 'required' ? C.red : C.yellow;
      console.log(
        `  ${sev}✗${C.reset} ${c.label}  ${C.grey}(${c.severity}, -${c.weight})${C.reset}`
      );
      if (flags.verbose) console.log(`      ${C.grey}${c.message}${C.reset}`);
    }
    console.log();
  }
  const passed = aeo.passed;
  if (passed.length && !flags.json) {
    console.log(`${C.dim}AEO passed:${C.reset}`);
    console.log(`  ${C.dim}${passed.map((c) => c.id).join(', ')}${C.reset}`);
    console.log();
  }
}

function systemTierStyle(tier) {
  if (tier === 'Aligned') return C.green;
  if (tier === 'Drifting') return C.yellow;
  if (tier === 'Off-system') return C.red;
  return C.grey;
}
function systemEmoji(tier) {
  if (tier === 'Aligned') return '🟢';
  if (tier === 'Drifting') return '🟡';
  if (tier === 'Off-system') return '🔴';
  return '⚪';
}

function renderSystem(sys) {
  if (!sys.declared) {
    console.log(`  ${C.grey}⚪ system  — ${sys.message}${C.reset}\n`);
    return;
  }
  const ts = systemTierStyle(sys.tier);
  const name = sys.name ? ` ${C.grey}(${cleanTerm(sys.name, 120)})${C.reset}` : '';
  console.log(
    `  ${systemEmoji(sys.tier)} ${C.bold}system ${C.reset} ${ts}${sys.tier.padEnd(10)}${C.reset}` +
      `  score ${C.bold}${String(sys.score).padStart(3)}${C.reset}/100` +
      `  ${C.grey}(${sys.checksEvaluated} checks · ${sys.checksSkipped} skipped)${C.reset}${name}`
  );
  console.log(`  ${C.grey}Does this page honor its declared design system?${C.reset}`);
  console.log();
  if (sys.drift.length) {
    console.log(`${C.bold}Drift:${C.reset}`);
    for (const d of sys.drift) {
      console.log(
        `  ${C.red}✗${C.reset} ${cleanTerm(d.message)}  ${C.grey}(${cleanTerm(d.id, 80)})${C.reset}`
      );
      if (flags.verbose && d.evidence) {
        console.log(`      ${C.grey}${cleanTerm(JSON.stringify(d.evidence), 200)}${C.reset}`);
      }
    }
    console.log();
  }
}

if (
  flags.designMd &&
  flags.remote &&
  flags.designMd !== 'auto' &&
  !/^https?:\/\//i.test(flags.designMd)
) {
  console.error(
    '--design-md with --remote requires "auto" or an http(s) URL; drop --remote to use a local file path.'
  );
  process.exit(2);
}

if (
  !flags.format &&
  !flags.pretty &&
  !flags.json &&
  !flags.sarif &&
  !flags.fixPrompt &&
  !flags.brief &&
  !flags.initDesignMd &&
  !flags.initTokens &&
  !process.env.CI &&
  (process.env.CLAUDECODE || process.env.CURSOR_AGENT)
) {
  flags.format = 'agent';
}

const machineOutput =
  flags.json ||
  flags.sarif ||
  !!flags.format ||
  flags.fixPrompt ||
  flags.brief ||
  flags.initDesignMd ||
  flags.initTokens;

// ── Main ────────────────────────────────────────────────────────────────────
(async () => {
  if (formatSavedFile) {
    try {
      const doc = readJsonFile(urls[0]);
      console.log(formatScanDocument(doc, flags.format));
      return await flushAndExit(
        exitCodeForScanResults(doc, {
          failOn: flags.failOn,
          failUnderScore: flags.failUnderScore,
        })
      );
    } catch (e) {
      console.error(e.message || String(e));
      process.exit(2);
    }
  }
  let loadedConfig = null;
  const cfgCandidate = flags.configPath || (pathExists('.sloprc.json') ? '.sloprc.json' : null);
  if (cfgCandidate) {
    try {
      loadedConfig = parseSlopRc(readFileSync(cfgCandidate, 'utf8'));
    } catch (e: any) {
      console.error(`Invalid ${cfgCandidate}: ${e.message || String(e)}`);
      process.exit(2);
    }
  }

  const staticServers: Array<{ close: () => Promise<void> }> = [];
  try {
    for (let i = 0; i < urls.length; i++) {
      if (isLocalTarget(urls[i])) {
        if (flags.remote) {
          console.error('Local build paths cannot be scanned with --remote.');
          process.exit(2);
        }
        const srv = await startStaticTargetServer(urls[i]);
        staticServers.push(srv);
        if (flags.site && urls.length === 1) {
          const cap = flags.site;
          urls.splice(0, 1, ...srv.urls.slice(0, cap));
          break;
        } else {
          urls[i] = srv.url;
        }
      }
    }

    if (flags.siteCopy) {
      if (urls.length !== 1) {
        console.error('--site-copy needs one http(s) URL.');
        process.exit(2);
      }
      const outcome = await siteCopyReport(urls[0], flags.siteCopy);
      if (!outcome.ok) {
        console.error(outcome.message);
        process.exit(2);
      }
      const report = outcome.report;
      const line =
        report.status === 'ok'
          ? `Site copy: ${report.score}/100 ${report.tier}. Qualifying pages: ${report.qualifyingPages}. Rendered: false. Pre-2022 Heavy rate: unmeasured.`
          : `Site copy: ${report.status} (${report.qualifyingPages} qualifying, ${report.requiredPages} required). No site score. Rendered: false. Pre-2022 Heavy rate: unmeasured.`;
      console.log(flags.json || flags.format === 'json' ? JSON.stringify(report, null, 2) : line);
      process.exit(0);
    }
    if (flags.site && staticServers.length === 0) {
      if (urls.length !== 1) {
        console.error('--site needs one http(s) URL.');
        process.exit(2);
      }
      try {
        const discovered = await discoverRenderedSite(urls[0], flags.site);
        urls.splice(0, urls.length, ...discovered);
      } catch (e) {
        console.error(e.message || String(e));
        console.error('Scan could not run. This is not a Clean score.');
        process.exit(2);
      }
    }
    if (flags.a11y) {
      try {
        await loadAxeSource();
      } catch (e) {
        console.error(e.message || String(e));
        process.exit(2);
      }
    }
    const results = [];
    const attemptCount = flags.runs || 1;
    for (const url of urls) {
      if (flags.site && results.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const attempts = [];
      for (let attempt = 0; attempt < attemptCount; attempt++) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 200));
        try {
          const urlCfg = loadedConfig ? resolveSlopConfigForUrl(loadedConfig, url) : null;
          const effectivePreset = flags.presetExplicit
            ? flags.preset
            : urlCfg?.preset || flags.preset;
          const effectiveAxes = flags.axesExplicit
            ? flags.axes
            : (urlCfg?.axes as string[]) || flags.axes;
          const scanOpts: ScanOptions = {
            screenshot: flags.screenshot,
            annotateScreenshot: flags.annotateScreenshot,
            preset: effectivePreset,
            axes: effectiveAxes,
            api: flags.api,
            share: flags.share,
            timeout: flags.timeout || undefined,
            includeSystem:
              flags.initDesignMd || flags.initTokens || Boolean(flags.refFile) || undefined,
            a11y: flags.a11y || undefined,
            experimental: flags.experimental || undefined,
            config: loadedConfig || undefined,
            only: flags.only || undefined,
            skip: flags.skip || undefined,
            noInlineIgnores: flags.noInlineIgnores || undefined,
            allowInlineIgnores: flags.allowInlineIgnores || undefined,
            blockExternalNetwork: staticServers.length > 0 ? true : undefined,
          };
          const designMdInput = flags.designMd || flags.refFile || urlCfg?.designMd || null;
          if (designMdInput && !flags.remote) {
            const loaded = await loadDesignMd(designMdInput, url);
            if (loaded) scanOpts.designMd = loaded.text;
            else if (!machineOutput)
              console.error(
                `${C.grey}No DESIGN.md found for ${url} (auto) — skipping the system axis.${C.reset}`
              );
          } else if (designMdInput && flags.remote) {
            if (designMdInput !== 'auto' && !/^https?:\/\//i.test(designMdInput)) {
              console.error(
                `Local design system path "${designMdInput}" cannot be used with --remote; drop --remote or pass an http(s) URL / "auto".`
              );
              process.exit(2);
            }
            scanOpts.designMd = designMdInput;
          }
          const r = flags.remote ? await scanRemote(url, scanOpts) : await scanUrl(url, scanOpts);
          if (flags.aeo) {
            try {
              r.aeo = flags.remote
                ? await aeoRemote(url, { api: flags.api })
                : await runAeoChecks(url, {
                    timeoutMs: 12000,
                    renderedWords:
                      typeof r.renderedWords === 'number' ? r.renderedWords : undefined,
                  });
            } catch (e) {
              r.aeo = { error: e.message };
            }
          }
          if (!r.blocked && !r.error && flags.preset !== 'full') {
            const axes = [...flags.axes];
            if (flags.aeo) axes.push('aeo');
            if (flags.designMd || r.system) axes.push('system');
            const coverage = presetCoverage(flags.preset, axes);
            if (coverage.warning) {
              r.presetWarning = coverage.warning;
              r.presetNotApplied = coverage.notApplied;
            }
          }
          attempts.push({ result: r, thrown: false });
        } catch (err) {
          attempts.push({
            result: stampScanResult({ url, error: err.message }),
            thrown: true,
          });
        }
      }
      const last = attempts[attempts.length - 1];
      const host = last.result;
      if (attemptCount > 1) {
        host.runSummary = aggregateRuns(
          attempts.map((item) => item.result),
          flags.aggregate || 'median'
        );
        if (!machineOutput) {
          const summary = host.runSummary;
          if (summary.ok) {
            console.error(
              `Runs ${summary.runs}: ${summary.method} score ${summary.aggregatedScore} (spread ${summary.spread}). The page score is the last run.`
            );
          } else {
            console.error(summary.message);
          }
        }
      }
      results.push(host);
      if (!machineOutput) {
        if (last.thrown) {
          console.error(`\n${C.red}${C.bold}✗ ${url}${C.reset}`);
          console.error(`  ${C.red}${host.error}${C.reset}\n`);
        } else {
          renderPretty(host);
          if (host.system) renderSystem(host.system);
          if (host.aeo && !host.aeo.error) renderAeo(host.aeo);
          else if (host.aeo && host.aeo.error)
            console.log(`  ${C.yellow}⚠ AEO check failed: ${host.aeo.error}${C.reset}\n`);
        }
      }
    }
    if (flags.saveBaseline) {
      if (urls.length !== 1) {
        console.error('--save-baseline needs one URL.');
        process.exit(2);
      }
      try {
        writeBaseline(flags.saveBaseline, results[0]);
        if (!machineOutput) console.error(`Saved baseline ${flags.saveBaseline}.`);
      } catch (e) {
        console.error(e.message || String(e));
        process.exit(2);
      }
    }
    let compareExit = 0;
    const comparisons: any[] = [];
    if (flags.compareTo && !flags.compareCurrent) {
      let baseline;
      try {
        baseline = readJsonFile(flags.compareTo);
      } catch (e) {
        console.error(e.message || String(e));
        console.error('Scan could not run. This is not a Clean score.');
        process.exit(2);
      }
      for (const result of results) {
        const report = compareScans(baseline, result, { maxDelta: flags.maxDelta });
        comparisons.push(report);
        if (!report.comparable) {
          console.error(report.error || report.text);
          compareExit = 2;
          continue;
        }
        if (flags.failOnRegression && report.regression) compareExit = Math.max(compareExit, 1);
      }
      if (results.length === 1 && comparisons.length === 1) {
        results[0].comparison = comparisons[0];
      }
    }
    if (flags.initDesignMd) {
      const docs = results.map((r) => {
        if (r.error || r.blocked) return `# Error scanning ${r.url}: ${r.error || r.code}`;
        let host = 'Site';
        try {
          host = new URL(r.finalUrl || r.url).hostname.replace(/^www\./, '');
        } catch {}
        return generateDesignMd(r.systemContext || {}, {
          name: r.title || host,
          url: r.finalUrl || r.url,
        });
      });
      console.log(docs.join('\n\n'));
    } else if (flags.initTokens) {
      const docs = results.map((r) => {
        if (r.error || r.blocked) return { url: r.url, error: r.error || r.code };
        let host = 'Site';
        try {
          host = new URL(r.finalUrl || r.url).hostname.replace(/^www\./, '');
        } catch {}
        return extractDtcgTokens(r.systemContext || {}, { name: r.title || host });
      });
      const serialized = JSON.stringify(docs.length === 1 ? docs[0] : docs, null, 2);
      if (flags.extractTokensOut) {
        safeWriteFile(flags.extractTokensOut, `${serialized}\n`);
        if (!flags.json) console.error(`Wrote DTCG tokens to ${flags.extractTokensOut}.`);
      } else {
        console.log(serialized);
      }
    } else if (flags.brief) {
      const lists = results.map((r) => buildAvoidList(r));
      console.log(lists.join('\n\n'));
    } else if (flags.fixPrompt) {
      const prompts = results.map((r) =>
        r.error || r.blocked
          ? `# Cannot build fix prompt for ${r.url}\n\n${r.error || r.code}`
          : buildFixPrompt(r)
      );
      console.log(prompts.join('\n\n---\n\n'));
    } else if (flags.format) {
      if (flags.format === 'json' && flags.site) {
        console.log(
          JSON.stringify(
            {
              definitionsVersion: DEFINITIONS_VERSION,
              site: siteSummaryDocument(results),
              pages: results,
            },
            null,
            2
          )
        );
      } else {
        const payload = results.length === 1 ? results[0] : results;
        console.log(formatScanDocument(stampScanResult(payload), flags.format));
        if (flags.site) console.error(formatSiteSummary(siteSummaryDocument(results)));
      }
    } else if (flags.sarif) {
      console.log(JSON.stringify(buildSarifReport(results), null, 2));
    } else if (flags.json) {
      const payload = flags.site
        ? {
            definitionsVersion: DEFINITIONS_VERSION,
            site: siteSummaryDocument(results),
            pages: results,
          }
        : results.length === 1
          ? results[0]
          : results;
      console.log(JSON.stringify(stampScanResult(payload), null, 2));
    } else if (flags.site) {
      console.log(formatSiteSummary(siteSummaryDocument(results)));
    }

    // ── CI gate (--fail-on / --fail-under) ──────────────────────────────────────
    // 0 scored, 1 over the gate, 2 could not scan. An unscannable page wins over
    // the gate so an outage is never reported as a finding or as Clean.
    const exitCode = exitCodeForScanResults(results, {
      failOn: flags.failOn,
      failUnderScore: flags.failUnderScore,
    });
    if (!flags.json && comparisons.length > 0) {
      for (const report of comparisons) {
        if (!report.comparable) continue;
        if (machineOutput) console.error(report.text);
        else console.log(report.text);
      }
    }
    const finalExit = compareExit === 2 || exitCode === 2 ? 2 : Math.max(exitCode, compareExit);

    // Summary if multiple URLs
    if (urls.length > 1 && !machineOutput) {
      console.log(`${C.bold}━━━ Summary ━━━${C.reset}`);
      for (const r of results) {
        if (r.blocked) {
          console.log(
            `  ${C.yellow}⚠ blocked${C.reset}  ${C.grey}${r.code.padEnd(20)}${C.reset}  ${r.url}`
          );
        } else if (r.error) {
          console.log(`  ${C.red}error${C.reset}  ${r.url}`);
        } else {
          const sumScore = r.axes && r.axes.copy ? r.unifiedScore : r.score;
          const sumTier = r.axes && r.axes.copy ? r.unifiedTier : r.tier;
          const sts = tierStyle(sumTier);
          console.log(
            `  ${emoji(sumTier)} ${sts}${sumTier.padEnd(6)}${C.reset}  ` +
              `score ${C.bold}${String(sumScore).padStart(3)}${C.reset}/100  ` +
              `${String(r.patternsFlagged).padStart(2)}/${r.patternsTotal} patterns  ` +
              `${C.grey}${r.url}${C.reset}`
          );
        }
      }
      console.log();
    }

    // Tell the user why we're failing (only when gating + actually failing, and
    // not in machine-output mode where stdout must stay a clean document).
    if (exitCode === 2) {
      console.error(`${C.red}${C.bold}✗ Scan could not run. This is not a Clean score.${C.reset}`);
    } else if (flags.failOn && exitCode === 1 && !machineOutput) {
      console.error(
        `${C.red}${C.bold}✗ --fail-on ${flags.failOn.toLowerCase()}: one or more pages failed the gate.${C.reset}`
      );
    } else if (flags.failUnderScore != null && exitCode === 1 && !machineOutput) {
      console.error(
        `${C.red}${C.bold}✗ --fail-under ${flags.failUnderLabel}: one or more pages failed the gate.${C.reset}`
      );
    }
    // Wait for static servers to close cleanly, then flush stdout/stderr before exiting.
    for (const srv of staticServers) {
      await srv.close().catch(() => {});
    }
    staticServers.length = 0;
    return await flushAndExit(finalExit);
  } finally {
    for (const srv of staticServers) {
      await srv.close().catch(() => {});
    }
  }
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
