// DESIGN.md is what other sites are asked to publish, so ours has to be true. These tests
// read the styles the way they are written in the source: nothing in them may be missing
// from the file, and nothing may be left in the file after the last use is gone.
// (static-pages.test.js checks that the public copy equals the one at the root.)

import { test, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATTERNS, lintDesignMd, parseDesignMd } from '@slop-detect/core';
import { BRAND_CSS } from '../functions/_brand.ts';
import { badgeColors, tierFill, tierText } from '../functions/_theme.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const md = readFileSync(join(root, 'DESIGN.md'), 'utf8');
const spec = parseDesignMd(md);

const sources = ['apps/web/functions', 'apps/web/pages']
  .flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true }).map((f) => join(dir, String(f)))
  )
  .filter((f) => /\.(tsx?|js)$/.test(f) && !f.endsWith('_card-fonts.ts'))
  .concat('packages/core/src/mcp-card.ts')
  .map((f) => ({ file: f, text: readFileSync(join(root, f), 'utf8') }));

const hex = (h) => `#${h.length === 3 ? [...h].map((c) => c + c).join('') : h}`.toUpperCase();
const fromRgb = (list) =>
  `#${list
    .split(',')
    .slice(0, 3)
    .map((n) => Number(n).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();

// Every colour in the sources, with the first file it stands in. Issue numbers (#384) are
// three digits and look like a colour, so a short one needs a letter.
const used = new Map();
for (const { file, text } of sources) {
  const add = (c) => used.has(c) || used.set(c, file);
  for (const [, h] of text.matchAll(/(?<![\w&])#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})\b(?![\w-])/g))
    if (h.length === 6 || /[a-f]/i.test(h)) add(hex(h));
  for (const [, list] of text.matchAll(/rgba?\((\d+,\s*\d+,\s*\d+)/g))
    if (list.replace(/\s/g, '') !== '0,0,0') add(fromRgb(list));
}
used.delete('#000000'); // the badge's shadow, declared under shadows
const declared = new Set(Object.values(spec.colors).map((c) => c.toUpperCase()));

test('every color in the styles is in DESIGN.md', () => {
  expect([...used].filter(([c]) => !declared.has(c)).map(([c, f]) => `${c} in ${f}`)).toEqual([]);
});

test('every color in DESIGN.md is still in use', () => {
  expect([...declared].filter((c) => !used.has(c))).toEqual([]);
});

test('every corner radius in the styles is in DESIGN.md', () => {
  const radii = new Set(Object.values(spec.rounded));
  const missing = new Set();
  for (const { file, text } of sources)
    for (const [, value] of text.matchAll(/border-radius:([^;}`]+)/g))
      for (const [px] of value.matchAll(/[\d.]+px/g))
        if (!radii.has(px)) missing.add(`${px} in ${file}`);
  expect([...missing]).toEqual([]);
});

test('the file passes the linter we ship, and only names colors and rules that exist', () => {
  expect(lintDesignMd(md)).toMatchObject({ valid: true, issues: [] });
  const prose = md.slice(md.indexOf('\n---\n', 4));
  for (const [c] of prose.matchAll(/#[0-9A-F]{6}\b/g)) expect([...declared]).toContain(c);
  const ids = new Set(PATTERNS.map((p) => p.id));
  const named = [...prose.matchAll(/`([a-z]+(?:_[a-z0-9]+)+)`/g)].map((m) => m[1]);
  expect(named.length).toBeGreaterThan(5);
  for (const id of named) expect([...ids]).toContain(id);
});

test('the colors of a result are the same in the styles, the badge and DESIGN.md', () => {
  const token = (name) => BRAND_CSS.match(new RegExp(`--${name}:(#[0-9A-F]{6})`))[1];
  for (const tier of ['Clean', 'Mild', 'Heavy']) {
    const t = tier.toLowerCase();
    expect(tierFill(tier)).toBe(token(t));
    expect(tierFill(tier)).toBe(spec.colors[t]);
    expect(tierText(tier)).toBe(token(`${t}-text`));
    expect(tierText(tier)).toBe(spec.colors[`${t}Word`]);
    expect(badgeColors(tier).bg).toBe(token(t));
  }
});

// The docs page once lost ten bars this way: a table put a position in --heavy, and the
// bars inside it take their red from a token with that name.
test('no element gives a shared token a second meaning', () => {
  const tokens = new Set([...BRAND_CSS.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  expect(tokens.has('--heavy')).toBe(true);
  const reused = sources.flatMap(({ file, text }) =>
    [...text.matchAll(/style=\{?[`"']([^`"']*)/g)].flatMap(([, style]) =>
      [...style.matchAll(/(--[\w-]+)\s*:/g)]
        .filter(([, name]) => tokens.has(name))
        .map(([, name]) => `${name} in ${file}`)
    )
  );
  expect(reused).toEqual([]);
});

test('every token the styles ask for exists', () => {
  const all = sources.map((s) => s.text).join('\n');
  const known = new Set([...all.matchAll(/(--[a-z][\w-]*)\s*:/g)].map((m) => m[1]));
  const missing = new Set();
  for (const { file, text } of sources)
    for (const [, name] of text.matchAll(/var\((--[a-z][\w-]*)\)/g))
      if (!known.has(name)) missing.add(`${name} in ${file}`);
  expect([...missing]).toEqual([]);
});
