#!/usr/bin/env node
// Synchronizes canonical skill, plugin manifests, native binary checksums,
// and the Homebrew formula across all supported agent harnesses.
//
// Usage:
//   node scripts/sync-skills.mjs [--check]

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const checkOnly = process.argv.includes('--check');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const drifts = [];
function syncFile(relTarget, expectedContent) {
  const full = path.join(ROOT, relTarget);
  const current = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
  if (current === expectedContent) return;
  if (checkOnly) {
    drifts.push(relTarget);
  } else {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, expectedContent);
  }
}

// 1. Canonical SKILL.md -> Claude plugin copy + .well-known/agent-skills digest
const canonicalSkill = read('skills/slop-detect/SKILL.md');
syncFile('plugins/slop-detect/skills/slop-detect/SKILL.md', canonicalSkill);

const skillDigest = `sha256:${createHash('sha256').update(canonicalSkill).digest('hex')}`;
const agentSkillsIndex = JSON.parse(read('apps/web/public/.well-known/agent-skills/index.json'));
if (Array.isArray(agentSkillsIndex.skills) && agentSkillsIndex.skills[0]) {
  agentSkillsIndex.skills[0].digest = skillDigest;
}
syncFile(
  'apps/web/public/.well-known/agent-skills/index.json',
  `${JSON.stringify(agentSkillsIndex, null, 2)}\n`
);

// 2. Canonical plugin.json -> .cursor-plugin/plugin.json
const canonicalPlugin = read('plugin.json');
syncFile('.cursor-plugin/plugin.json', canonicalPlugin);

// 3. Canonical native launchers -> plugins/slop-detect/scripts/
for (const name of ['slop-detect', 'slop-detect.cmd', 'engine-checksums.txt']) {
  syncFile(`plugins/slop-detect/scripts/${name}`, read(`skills/slop-detect/scripts/${name}`));
}

// 4. Generate Homebrew Formula/slop-detect.rb from ENGINE_VERSION + engine-checksums.txt
const engineVersion = read('ENGINE_VERSION').trim();
const checksumLines = read('skills/slop-detect/scripts/engine-checksums.txt')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'));

const sums = {};
for (const line of checksumLines) {
  const [ver, asset, sha] = line.split(/\s+/);
  if (ver === engineVersion && asset && sha) sums[asset] = sha;
}

const shaOrPlaceholder = (asset) => sums[asset] || 'PLACEHOLDER_RUN_RELEASE_ENGINE_WORKFLOW';
const base = `https://github.com/ravidsrk/slop-detect/releases/download/engine-v${engineVersion}`;

const formula = `class SlopDetect < Formula
  desc "Native zero-Node deterministic auditor for Design, Copy, DESIGN.md, Craft, and AEO"
  homepage "https://slop-detect.com"
  version "${engineVersion}"
  license "MIT"

  on_macos do
    if Hardware::CPU.arm?
      url "${base}/slop-detect-darwin-arm64"
      sha256 "${shaOrPlaceholder('slop-detect-darwin-arm64')}"
    else
      url "${base}/slop-detect-darwin-x64"
      sha256 "${shaOrPlaceholder('slop-detect-darwin-x64')}"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "${base}/slop-detect-linux-arm64"
      sha256 "${shaOrPlaceholder('slop-detect-linux-arm64')}"
    else
      url "${base}/slop-detect-linux-x64"
      sha256 "${shaOrPlaceholder('slop-detect-linux-x64')}"
    end
  end

  def install
    bin.install Dir["slop-detect-*"].first => "slop-detect"
  end

  test do
    assert_match "slop-detect-engine #{version}", shell_output("#{bin}/slop-detect engine-probe")
  end
end
`;

syncFile('Formula/slop-detect.rb', formula);

// 5. Verify version alignment across npm packages, plugins, manifests, Dockerfiles, and Rust constants.
const corePkg = JSON.parse(read('packages/core/package.json'));
const expectedVersion = corePkg.version;
const versionDrifts = [];

const checkEq = (label, actual, expected = expectedVersion) => {
  if (actual !== expected) {
    versionDrifts.push(`${label}: expected ${expected}, found ${actual}`);
  }
};

checkEq('packages/cli/package.json#version', JSON.parse(read('packages/cli/package.json')).version);
checkEq('packages/mcp/package.json#version', JSON.parse(read('packages/mcp/package.json')).version);

const coreVerMatch = read('packages/core/src/version.ts').match(
  /SLOP_DETECT_VERSION\s*=\s*'([^']+)'/
);
checkEq('packages/core/src/version.ts', coreVerMatch?.[1] ?? 'missing');

const rustUaMatch = read('crates/slop-core/src/lib.rs').match(
  /SCANNER_USER_AGENT:\s*&str\s*=\s*"SlopDetector\/([^\s"]+)/
);
checkEq('crates/slop-core/src/lib.rs#SCANNER_USER_AGENT', rustUaMatch?.[1] ?? 'missing');

const mcpServerJson = JSON.parse(read('packages/mcp/server.json'));
checkEq('packages/mcp/server.json#version', mcpServerJson.version);
if (Array.isArray(mcpServerJson.packages) && mcpServerJson.packages[0]?.version) {
  checkEq('packages/mcp/server.json#packages[0].version', mcpServerJson.packages[0].version);
}

const rootPlugin = JSON.parse(canonicalPlugin);
checkEq('plugin.json#version', rootPlugin.version);

const claudePlugin = JSON.parse(read('plugins/slop-detect/.claude-plugin/plugin.json'));
checkEq('plugins/slop-detect/.claude-plugin/plugin.json#version', claudePlugin.version);

const marketplace = JSON.parse(read('.claude-plugin/marketplace.json'));
checkEq('.claude-plugin/marketplace.json#metadata.version', marketplace.metadata?.version);
if (Array.isArray(marketplace.plugins) && marketplace.plugins[0]) {
  checkEq('.claude-plugin/marketplace.json#plugins[0].version', marketplace.plugins[0].version);
}

const dockerfileMatch = read('packages/mcp/Dockerfile').match(
  /slop-detect-mcp@([0-9]+\.[0-9]+\.[0-9]+(?:-[^\s"]+)?)/
);
checkEq('packages/mcp/Dockerfile', dockerfileMatch?.[1] ?? 'missing');

const mcpJsonText = read('plugins/slop-detect/.mcp.json');
if (!mcpJsonText.includes(`slop-detect-mcp@${expectedVersion}`)) {
  versionDrifts.push(`plugins/slop-detect/.mcp.json: expected slop-detect-mcp@${expectedVersion}`);
}

const runHookText = read('plugins/slop-detect/hooks/run-hook.mjs');
if (
  !runHookText.includes(`'${expectedVersion}'`) &&
  !runHookText.includes(`"${expectedVersion}"`)
) {
  versionDrifts.push(
    `plugins/slop-detect/hooks/run-hook.mjs: expected pinned version ${expectedVersion}`
  );
}

const cargoTomlMatch = read('Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m);
checkEq('Cargo.toml#workspace.package.version', cargoTomlMatch?.[1] ?? 'missing', engineVersion);

const nativeEngineMatch = read('packages/cli/src/native-engine.ts').match(
  /PINNED_ENGINE_VERSION\s*=\s*'([^']+)'/
);
checkEq(
  'packages/cli/src/native-engine.ts#PINNED_ENGINE_VERSION',
  nativeEngineMatch?.[1] ?? 'missing',
  engineVersion
);

if (versionDrifts.length > 0) {
  console.error(
    'Version alignment drift detected:\n' + versionDrifts.map((d) => `  - ${d}`).join('\n')
  );
  process.exit(1);
}

if (checkOnly && drifts.length > 0) {
  console.error('Harness / formula drift detected:\n' + drifts.map((d) => `  - ${d}`).join('\n'));
  process.exit(1);
}

console.log(
  checkOnly
    ? 'All skill, plugin, launcher, version, and Homebrew artifacts are in sync.'
    : 'Synced skill, plugin, launcher, and Formula/slop-detect.rb artifacts (all versions aligned).'
);
