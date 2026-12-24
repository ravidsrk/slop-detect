// The pages built ahead of time (apps/web/pages) are committed, because production serves
// public/ as it is. These tests fail when a committed file is older than its sources, or
// when the example on the home page no longer matches the engine.

import { test, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { DEFINITIONS_VERSION, PATTERNS, plainName } from '@slop-detect/core';
import { staticPages } from '../pages/index.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

for (const page of staticPages()) {
  test(`public/${page.path} is up to date (if not: bun run pages:build)`, () => {
    // Compared as a boolean: a diff of two 100 KB pages helps nobody.
    expect(read(`../public/${page.path}`) === page.text).toBe(true);
  });
}

test('the example was marked up by the current rules (if not: bun run specimen:build)', () => {
  const spec = JSON.parse(read('../specimen/specimen.json'));
  expect(spec.definitionsVersion).toBe(DEFINITIONS_VERSION);
  const weight = new Map(PATTERNS.map((p) => [p.id, p.weight]));
  const marked = spec.views.desktop.marks.flatMap((m) => m.habits);
  expect(marked.length).toBe(spec.before.habits);
  for (const h of marked) expect(h.points, h.id).toBe(weight.get(h.id));
  // The labels on the picture add up to the score beside it, and the fixed page has none.
  expect(marked.reduce((sum, h) => sum + h.points, 0)).toBe(spec.before.score);
  expect(spec.after.score).toBe(0);
  // The finding further down is one of them, under the name every result page uses.
  expect(marked.some((h) => h.id === 'gradient_text')).toBe(true);
  expect(read('../public/index.html')).toContain(
    plainName(PATTERNS.find((p) => p.id === 'gradient_text'))
  );
  for (const name of ['before', 'after'])
    for (const view of ['desktop', 'phone'])
      expect(existsSync(new URL(`../public/specimen/${name}-${view}.webp`, import.meta.url))).toBe(
        true
      );
});

// Cloudflare Pages serves 404.html for every unknown address, so it must work from any depth.
test('the 404 page keeps the site around it and uses only root-relative links', () => {
  const html = read('../public/404.html');
  expect(html).toContain('<meta name="robots" content="noindex"/>');
  expect(html).toContain('class="nav"');
  expect(html).toContain('class="ft"');
  const local = [...html.matchAll(/(?:href|src|action)="([^"]*)"/g)]
    .map((m) => m[1])
    .filter((h) => !/^(https:|#)/.test(h));
  expect(local.length).toBeGreaterThan(10);
  for (const h of local) expect(h).toMatch(/^\//);
});

test('Cloudflare finds no email address in our code examples', async () => {
  const { onRequestGet } = await import('../functions/docs.tsx');
  const request = new Request('https://slop-detect.com/docs');
  const docs = await (await onRequestGet({ request, env: {}, params: {} })).text();
  for (const html of [read('../public/index.html'), docs]) {
    expect(html).toMatch(/<!--email_off-->\s*<pre.*?@v\d.*?<\/pre><!--\/email_off-->/s);
    const rest = html
      .replace(/<!--email_off-->.*?<!--\/email_off-->/gs, '')
      .replace(/<(head|style|script)\b.*?<\/\1>/gs, '')
      .replace(/<[^>]*>/g, '');
    expect(rest.match(/[\w.+-]+@[\w-]+\.\w+/g)).toBe(null);
  }
});
