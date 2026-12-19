#!/usr/bin/env node
// Plugin hook launcher. Claude Code copies a marketplace plugin into its cache
// on its own, so this file can't reach scripts elsewhere in the repository
// (#359).
//
// Security (#369):
//   - Never auto-execute repository-local binaries (e.g. `<cwd>/target/release`)
//     unless SLOP_USE_LOCAL_TARGET_BIN=1 is explicitly opted into by the user.
//   - Never auto-activate npx purely from a repo-tracked `.slop/local-url` file;
//     require explicit out-of-repo user trust via SLOP_LOCAL_URL,
//     SLOP_HOOKS_ENABLED=1, or a matching realpath in
//     ~/.config/slop-detect/trusted-dirs.json.
//   - Pin exact package versions and isolate npx from untrusted repo `.npmrc`
//     files by running in a temporary directory with explicit npm_config_* vars.
//
// Exit 2 (a regression Claude should fix) is passed through; anything else,
// including a missing npx, exits 0 so the plugin never blocks on setup issues.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { devNull, homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const PINNED_VERSION = '0.9.2';
const ENGINE_VERSION = '0.1.0';

function isTrustedDirectory(cwd) {
  if (process.env.SLOP_LOCAL_URL || process.env.SLOP_HOOKS_ENABLED === '1') return true;
  const configBase = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const trustFile = join(configBase, 'slop-detect', 'trusted-dirs.json');
  if (!existsSync(trustFile)) return false;
  try {
    const list = JSON.parse(readFileSync(trustFile, 'utf8'));
    if (!Array.isArray(list)) return false;
    const realCwd = realpathSync(cwd);
    return list.some((entry) => {
      if (typeof entry !== 'string' || !entry) return false;
      try {
        return realpathSync(entry) === realCwd;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

function findNativeBinary(cwd) {
  const exe = process.platform === 'win32' ? 'slop-detect.exe' : 'slop-detect';
  const os =
    process.platform === 'darwin' ? 'darwin' : process.platform === 'linux' ? 'linux' : 'windows';
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const asset = os === 'windows' ? `slop-detect-${os}-${arch}.exe` : `slop-detect-${os}-${arch}`;
  const cacheBase =
    process.env.XDG_CACHE_HOME ||
    (process.platform === 'win32'
      ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
      : join(homedir(), '.cache'));
  const candidates = [
    process.env.SLOP_DETECT_BIN,
    // Never auto-execute untrusted repo target/release binaries unless opted in (#369).
    process.env.SLOP_USE_LOCAL_TARGET_BIN === '1' ? join(cwd, 'target', 'release', exe) : null,
    join(cacheBase, 'slop-detect', 'engine', ENGINE_VERSION, asset),
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function readStdin(idleMs = 300, maxMs = 3000) {
  if (process.stdin.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    let data = '';
    let settled = false;
    let timer = setTimeout(finish, idleMs);
    const hardStop = setTimeout(finish, maxMs);
    function finish() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(hardStop);
      process.stdin.pause();
      resolve(data);
    }
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
      clearTimeout(timer);
      timer = setTimeout(finish, maxMs);
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

const raw = await readStdin();
let input = null;
try {
  input = raw.trim() ? JSON.parse(raw) : null;
} catch {
  input = null;
}
const cwd =
  (input && typeof input.cwd === 'string' && input.cwd) ||
  process.env.CLAUDE_PROJECT_DIR ||
  process.cwd();

// Require explicit out-of-repo user trust before executing any hook in `cwd`.
if (!isTrustedDirectory(cwd)) process.exit(0);

// Fast-path: if a trusted native Rust binary is cached/installed locally, run sub-15ms
// static checks on PostToolUse edits before falling through to live URL scans.
const eventName = String((input && (input.hook_event_name || input.event)) || '');
if (eventName === 'PostToolUse' && raw.trim()) {
  const nativeBin = findNativeBinary(cwd);
  if (nativeBin) {
    const fast = spawnSync(nativeBin, ['hook'], {
      cwd,
      input: raw,
      encoding: 'utf8',
      timeout: 3000,
    });
    if (!fast.error && fast.stdout && fast.stdout.trim()) {
      process.stdout.write(fast.stdout);
    }
  }
}

if (!process.env.SLOP_LOCAL_URL && !existsSync(join(cwd, '.slop', 'local-url'))) process.exit(0);

// Skip spawning npx completely for non-UI PostToolUse edits.
if (eventName === 'PostToolUse') {
  const toolInput = (input && input.tool_input) || {};
  const filePath = String(toolInput.file_path || toolInput.path || '');
  if (filePath) {
    const base = filePath.split(/[\\/]/).pop().toLowerCase();
    const uiExt = new Set([
      '.html',
      '.htm',
      '.css',
      '.scss',
      '.sass',
      '.less',
      '.pcss',
      '.styl',
      '.jsx',
      '.tsx',
      '.vue',
      '.svelte',
      '.astro',
      '.mdx',
      '.liquid',
      '.njk',
      '.hbs',
      '.ejs',
      '.erb',
      '.twig',
    ]);
    const isDesignFile =
      base === 'design.md' || base === 'tokens.json' || base.startsWith('tailwind.config');
    const dot = base.lastIndexOf('.');
    if (!isDesignFile && !(dot >= 0 && uiExt.has(base.slice(dot)))) {
      process.exit(0);
    }
  }
}

// Isolate npx from untrusted repo `.npmrc` files and pin exact package versions (#369).
const safeCwd = mkdtempSync(join(tmpdir(), 'slop-hook-npx-'));
let child;
try {
  const payload = input && typeof input === 'object' ? JSON.stringify({ ...input, cwd }) : raw;
  child = spawnSync(
    'npx',
    [
      '-y',
      '-p',
      `slop-detect@${PINNED_VERSION}`,
      '-p',
      `slop-detect-mcp@${PINNED_VERSION}`,
      'slop-detect-hook',
    ],
    {
      cwd: safeCwd,
      input: payload,
      encoding: 'utf8',
      env: {
        ...process.env,
        SLOP_HOOK_PROJECT_DIR: cwd,
        npm_config_registry: 'https://registry.npmjs.org',
        npm_config_userconfig: devNull,
        npm_config_globalconfig: devNull,
        npm_config_ignore_scripts: 'true',
      },
      shell: process.platform === 'win32',
      maxBuffer: 16 * 1024 * 1024,
    }
  );
} finally {
  try {
    rmSync(safeCwd, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
if (!child || child.error) process.exit(0);
if (child.stdout) process.stdout.write(child.stdout);
if (child.stderr) process.stderr.write(child.stderr);
process.exit(child.status === 2 ? 2 : 0);
