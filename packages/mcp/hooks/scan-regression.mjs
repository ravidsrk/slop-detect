#!/usr/bin/env node
// Session regression hook (bin: slop-detect-hook) for Claude Code, Cursor and
// Codex, and a small CLI for terminals and CI. It scans the local dev server
// named by SLOP_LOCAL_URL, .slop/local-url or the first argument. The first
// scored run records .slop/session-baseline.json; later runs report only when
// the score rises or a new pattern appears. It never calls slop-detect.com.
//
// As a hook (JSON on stdin), exit codes follow what the agent can act on (#359):
//   regression            → exit 2, message on stderr (Claude sees it; Stop is
//                           blocked once so the agent can fix it)
//   regression, Stop again → exit 0 with a user-visible systemMessage (no loop)
//   scan could not run    → exit 0 (Stop adds a user-visible systemMessage)
//   no URL configured     → exit 0, silent
//   non-UI file edited    → exit 0, no scan
// From a terminal: 0 ok · 1 regression (text on stdout) · 2 could not run.

import { spawnSync } from 'node:child_process';
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  firstLine,
  hookEvent,
  hookTarget,
  isStopEvent,
  readHookInput,
  sanitizeTargetForDisplay,
  stopAlreadyContinued,
  touchesUi,
} from './hook-input.mjs';

const input = await readHookInput();
const asHook = !!input;
const event = hookEvent(input);
const cwd =
  (input && typeof input.cwd === 'string' && input.cwd) ||
  process.env.SLOP_HOOK_PROJECT_DIR ||
  process.cwd();

function resolveConfinedPath(rootDir, targetPath) {
  const realRoot = realpathSync(resolve(rootDir));
  const absTarget = resolve(targetPath);
  const relToRoot = relative(realRoot, absTarget);
  if (relToRoot.startsWith('..') || isAbsolute(relToRoot)) return null;
  const parent = dirname(absTarget);
  mkdirSync(parent, { recursive: true });
  const realParent = realpathSync(parent);
  const relParent = relative(realRoot, realParent);
  if (relParent.startsWith('..') || isAbsolute(relParent)) return null;
  const safePath = join(realParent, relative(parent, absTarget));
  try {
    if (lstatSync(safePath).isSymbolicLink()) return null;
  } catch (err) {
    if (err && err.code !== 'ENOENT') return null;
  }
  return safePath;
}

function safeWriteConfined(rootDir, targetPath, contents, { exclusive = false } = {}) {
  const safePath = resolveConfinedPath(rootDir, targetPath);
  if (!safePath) return false;
  const flags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    (exclusive ? fsConstants.O_EXCL : fsConstants.O_TRUNC) |
    (fsConstants.O_NOFOLLOW || 0);
  const fd = openSync(safePath, flags, 0o644);
  try {
    writeFileSync(fd, contents, 'utf8');
  } finally {
    closeSync(fd);
  }
  return true;
}

function finish(code, { stdout = '', stderr = '' } = {}) {
  if (stdout) process.stdout.write(stdout.endsWith('\n') ? stdout : `${stdout}\n`);
  if (stderr) process.stderr.write(stderr.endsWith('\n') ? stderr : `${stderr}\n`);
  process.exit(code);
}

function cannotRun(reason) {
  const text = `slop-detect: scan could not run (${reason}). This is not a Clean score.`;
  if (!asHook) finish(2, { stderr: text });
  if (isStopEvent(event)) finish(0, { stdout: JSON.stringify({ systemMessage: text }) });
  finish(0);
}

const target = hookTarget(process.argv, process.env, cwd);
if (!target) {
  if (asHook) finish(0);
  finish(2, {
    stderr:
      'Set SLOP_LOCAL_URL, .slop/local-url, or pass a URL. Scan could not run. This is not a Clean score. This hook does not call slop-detect.com.',
  });
}
if (asHook && event === 'PostToolUse' && !touchesUi(input)) finish(0);

// Guard against concurrent PostToolUse hook invocations racing on the same baseline file.
const lockPath = join(cwd, '.slop', 'hook.lock');
let lockAcquired = false;
let safeLockPath = null;
function releaseLock() {
  if (!lockAcquired || !safeLockPath) return;
  lockAcquired = false;
  try {
    unlinkSync(safeLockPath);
  } catch {
    /* ignore */
  }
}
if (asHook && event === 'PostToolUse') {
  try {
    safeLockPath = resolveConfinedPath(cwd, lockPath);
    if (!safeLockPath) finish(0);
    if (existsSync(safeLockPath)) {
      const lst = lstatSync(safeLockPath);
      if (lst.isSymbolicLink()) finish(0);
      const ageMs = Date.now() - lst.mtimeMs;
      if (ageMs < 30000) finish(0);
      unlinkSync(safeLockPath);
    }
    if (!safeWriteConfined(cwd, lockPath, String(process.pid), { exclusive: true })) finish(0);
    lockAcquired = true;
    process.on('exit', releaseLock);
  } catch {
    // Another PostToolUse scan won the lock race; let it handle this edit.
    finish(0);
  }
}

const here = dirname(fileURLToPath(import.meta.url));
// SLOP_HOOK_SCANNER swaps the scanner for a stub ONLY in test environments (#375).
const isTestEnv = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
const scanner =
  isTestEnv && process.env.SLOP_HOOK_SCANNER
    ? process.env.SLOP_HOOK_SCANNER
    : join(here, 'scan-local.mjs');
const child = spawnSync(process.execPath, [scanner, target], {
  cwd,
  encoding: 'utf8',
  input: '',
  maxBuffer: 64 * 1024 * 1024,
});
if (child.error) cannotRun(child.error.message);
if (child.status !== 0) {
  cannotRun(
    firstLine(child.stderr).replace(/^Scan could not run\. This is not a Clean score\.\s*/, '') ||
      `scanner exited ${child.status}`
  );
}

let result;
try {
  result = JSON.parse(child.stdout);
} catch {
  cannotRun('the scanner printed no scan JSON');
}
if (!result || result.blocked || result.error || typeof result.score !== 'number') {
  cannotRun((result && result.error) || 'the page produced no score');
}

const { importCore } = await import('./import-core.mjs');
const { regressionAgainstBaseline, triggeredPatterns } = await importCore();

const baselinePath = process.env.SLOP_BASELINE_PATH || join(cwd, '.slop', 'session-baseline.json');
const baselineRoot = process.env.SLOP_BASELINE_PATH ? dirname(resolve(baselinePath)) : cwd;
let baseline = null;
const safeReadBaseline = resolveConfinedPath(baselineRoot, baselinePath);
if (safeReadBaseline && existsSync(safeReadBaseline)) {
  try {
    baseline = JSON.parse(readFileSync(safeReadBaseline, 'utf8'));
  } catch {
    baseline = null;
  }
}

const decision = regressionAgainstBaseline(baseline, result);
if (decision.establish) {
  const payload = `${JSON.stringify(
    {
      score: result.score,
      tier: result.tier,
      patterns: triggeredPatterns(result).map((pattern) => pattern.id),
      definitionsVersion: result.definitionsVersion || null,
    },
    null,
    2
  )}\n`;
  if (!safeWriteConfined(baselineRoot, baselinePath, payload)) {
    cannotRun('refused unsafe symlink or out-of-repo baseline path');
  }
  if (!asHook && !decision.silent && decision.text) finish(0, { stdout: decision.text });
  finish(0);
}
if (decision.silent || !decision.worse) {
  if (!asHook && decision.text) finish(0, { stdout: decision.text });
  finish(0);
}

if (!asHook) finish(1, { stdout: decision.text });
const displayTarget = sanitizeTargetForDisplay(target);
const message = `slop-detect: ${decision.text} Fix the new patterns, or say why they are intended. (Scanned ${displayTarget}.)`;
if (isStopEvent(event) && stopAlreadyContinued(input)) {
  finish(0, { stdout: JSON.stringify({ systemMessage: message }) });
}
// Cursor's lowercase `stop` hook consumes `{ followup_message }` JSON on stdout.
if (event === 'stop') {
  finish(0, { stdout: JSON.stringify({ followup_message: message }) });
}
finish(2, { stderr: message });
