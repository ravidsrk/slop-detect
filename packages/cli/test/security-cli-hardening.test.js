// Security regression tests for CLI, static server, init, exit-code, and native
// binary discovery (#369, #373, #374, #375, #379, #388).

import { describe, test, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  exitCodeForScanResults,
  findNativeEngine,
  isCloudMetadataUrl,
  loadDesignMd,
  scanRemote,
} from '../src/index.ts';
import { applyInitPlan, planInitFiles } from '../src/init-project.ts';
import {
  listHtmlFiles,
  safeWriteFile,
  startStaticTargetServer,
  writeAeoFixes,
} from '../src/offline.ts';

describe('#373 static target server & listHtmlFiles hardening', () => {
  test('single-file static server exposes ONLY the target file (never sibling .env or dotfiles)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'slop-373-single-'));
    try {
      const page = join(dir, 'landing.html');
      writeFileSync(page, '<!doctype html><html><body><h1>Hi</h1></body></html>');
      writeFileSync(join(dir, '.env'), 'SECRET=topsecret');
      writeFileSync(join(dir, 'sibling.js'), 'export const leak = 1;');
      const srv = await startStaticTargetServer(page);
      try {
        const ok = await fetch(srv.url);
        expect(ok.status).toBe(200);
        const sibling = await fetch(new URL('/sibling.js', srv.url));
        expect(sibling.status).toBe(403);
        const envRes = await fetch(new URL('/.env', srv.url));
        expect(envRes.status).toBe(403);
      } finally {
        await srv.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('directory static server blocks prefix-confusion traversal, symlinks, and non-asset extensions', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'slop-373-dir-'));
    const siteDir = join(parent, 'site');
    const secretDir = join(parent, 'site-secrets');
    try {
      mkdirSync(siteDir);
      mkdirSync(secretDir);
      writeFileSync(join(siteDir, 'index.html'), '<h1>Home</h1>');
      writeFileSync(join(siteDir, 'secret.pem'), 'PRIVATE KEY');
      writeFileSync(join(secretDir, 'secret.html'), '<h1>Leaked</h1>');
      symlinkSync(join(secretDir, 'secret.html'), join(siteDir, 'link.html'));
      symlinkSync(siteDir, join(siteDir, 'cycle'));

      // listHtmlFiles skips symlinks & cycles without crashing.
      const listed = listHtmlFiles(siteDir);
      expect(listed.map((p) => p.split('/').pop())).toEqual(['index.html']);

      const srv = await startStaticTargetServer(siteDir);
      try {
        expect((await fetch(srv.url)).status).toBe(200);
        expect((await fetch(`${srv.url}%2e%2e%2fsite-secrets%2fsecret.html`)).status).toBe(403);
        expect((await fetch(`${srv.url}link.html`)).status).toBe(403);
        expect((await fetch(`${srv.url}secret.pem`)).status).toBe(403);
      } finally {
        await srv.close();
      }
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

describe('#375 symlink-safe writes in init-project and offline helpers', () => {
  test('applyInitPlan refuses to overwrite a symlink pointing outside the project root', () => {
    const parent = mkdtempSync(join(tmpdir(), 'slop-375-init-'));
    const project = join(parent, 'repo');
    const external = join(parent, 'victim.json');
    try {
      mkdirSync(join(project, '.claude'), { recursive: true });
      writeFileSync(external, '{"untouched":true}\n');
      symlinkSync(external, join(project, '.claude', 'settings.local.json'));
      const plan = planInitFiles({ providers: ['claude'], hooks: true });
      expect(() => applyInitPlan(project, plan)).toThrow(/symlink|outside/i);
      expect(readFileSync(external, 'utf8')).toBe('{"untouched":true}\n');
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test('writeAeoFixes and safeWriteFile refuse symlinks', () => {
    const parent = mkdtempSync(join(tmpdir(), 'slop-375-aeo-'));
    const outDir = join(parent, 'out');
    const external = join(parent, 'victim.txt');
    try {
      mkdirSync(outDir);
      writeFileSync(external, 'KEEP');
      symlinkSync(external, join(outDir, 'robots.txt'));
      expect(() => writeAeoFixes(outDir, { origin: 'https://example.com' })).toThrow(/symlink/i);
      expect(readFileSync(external, 'utf8')).toBe('KEEP');
      expect(() => safeWriteFile(join(outDir, 'robots.txt'), 'X', outDir)).toThrow(/symlink/i);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

describe('#369, #374, #379, #388 CLI hardening', () => {
  test('findNativeEngine ignores untrusted <cwd>/target binaries unless SLOP_USE_LOCAL_TARGET_BIN=1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'slop-369-native-'));
    try {
      mkdirSync(join(dir, 'target', 'release'), { recursive: true });
      const fake = join(dir, 'target', 'release', 'slop-detect');
      writeFileSync(fake, '#!/bin/sh\necho slop-detect-engine 9.9.9\n', { mode: 0o755 });
      const prevBin = process.env.SLOP_DETECT_BIN;
      const prevOpt = process.env.SLOP_USE_LOCAL_TARGET_BIN;
      const prevCache = process.env.XDG_CACHE_HOME;
      delete process.env.SLOP_DETECT_BIN;
      delete process.env.SLOP_USE_LOCAL_TARGET_BIN;
      process.env.XDG_CACHE_HOME = join(dir, 'empty-cache');
      try {
        expect(findNativeEngine(dir)).toBeNull();
      } finally {
        if (prevBin !== undefined) process.env.SLOP_DETECT_BIN = prevBin;
        if (prevOpt !== undefined) process.env.SLOP_USE_LOCAL_TARGET_BIN = prevOpt;
        if (prevCache !== undefined) process.env.XDG_CACHE_HOME = prevCache;
        else delete process.env.XDG_CACHE_HOME;
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('loadDesignMd blocks cloud metadata URLs and local file paths when allowFile=false', async () => {
    expect(isCloudMetadataUrl('http://169.254.169.254/latest/meta-data/')).toBe(true);
    await expect(
      loadDesignMd('http://169.254.169.254/DESIGN.md', 'https://example.com')
    ).rejects.toThrow(/metadata/i);
    await expect(
      loadDesignMd('/etc/passwd', 'https://example.com', { allowFile: false })
    ).rejects.toThrow(/http\(s\)/i);
  });

  test('scanRemote refuses sending SLOP_API_KEY over non-HTTPS non-loopback endpoint', async () => {
    await expect(
      scanRemote('https://example.com', {
        api: 'http://evil.example.com',
        apiKey: 'secret-key',
      })
    ).rejects.toThrow(/non-HTTPS/i);
  });

  test('exitCodeForScanResults fails on failing configAssertions and non-finite scores', () => {
    expect(
      exitCodeForScanResults({
        score: 0,
        tier: 'Clean',
        configAssertions: { passed: false, errors: [{ message: 'failed' }] },
      })
    ).toBe(1);
    expect(
      exitCodeForScanResults({ score: Number.NaN, tier: 'Clean' }, { failUnderScore: 10 })
    ).toBe(1);
  });
});
