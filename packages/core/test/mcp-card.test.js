// The score card AI chats show under a tool result. What it does in a browser is covered
// by packages/cli/test/mcp-card.test.js (real Chromium).
import { expect, test } from 'vitest';
import {
  AEO_CHECKS,
  COPY_PATTERNS,
  CRAFT_CHECKS,
  MCP_SCORECARD_META,
  PATTERNS,
  aeoName,
  aeoProblem,
  renderMcpScorecard,
} from '../src/index.ts';

const scriptOf = (html) => html.match(/<script>([\s\S]*)<\/script>/)[1];
const markupOf = (html) => html.replace(/<(script|style)[\s\S]*<\/\1>/g, '');

test('a card without a result shows no number and no tier', () => {
  const markup = markupOf(renderMcpScorecard());
  expect(markup).toContain('Reading the page');
  expect(markup).toContain('aria-busy="true"');
  expect(markup).not.toMatch(/\d+\s*\/\s*100|\b(Clean|Mild|Heavy|Aligned|Eligible)\b/);
  expect(MCP_SCORECARD_META.ui.prefersBorder).toBe(true);
});

test('the card needs nothing from the network, and its script parses', () => {
  const html = renderMcpScorecard();
  expect(() => new Function(scriptOf(html))).not.toThrow();
  expect(markupOf(html)).not.toMatch(/<(link|img|iframe)\b|\ssrc=/);
  expect(html.match(/<style>([\s\S]*?)<\/style>/)[1]).not.toMatch(/@import|url\(/);
  expect(html.match(/<script/g)).toHaveLength(1);
  // The two addresses it can open, both on the reader's click.
  expect([...new Set(html.match(/https?:\/\/[\w./-]+/g))].sort()).toEqual([
    'https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md',
    'https://slop-detect.com/',
  ]);
});

test('text from a scanned page cannot leave the data it is stored in', () => {
  const html = renderMcpScorecard({
    url: 'https://evil.example/',
    title: '</script><script>alert(1)</script>\u2028',
    score: 5,
    tier: 'Clean',
    patterns: [],
  });
  expect(html.match(/<\/script>/g)).toHaveLength(1);
  expect(html).toContain('\\u003c/script>\\u003cscript>alert(1)');
  expect(html).not.toContain('\u2028');
  expect(() => new Function(scriptOf(html))).not.toThrow();
});

test('the card knows every rule that can be on it, by its plain name', () => {
  const words = JSON.parse(
    scriptOf(renderMcpScorecard()).match(/const WORDS = (.*), VERSION = /)[1]
  );
  const scored = [...PATTERNS, ...COPY_PATTERNS].filter((p) => p.weight > 0);
  for (const { id } of [...scored, ...CRAFT_CHECKS]) {
    expect(words[id], id).toHaveLength(3);
    for (const text of words[id]) expect(text.length, id).toBeGreaterThan(3);
  }
  for (const c of AEO_CHECKS) {
    expect(words[c.id], c.id).toEqual([aeoProblem(c)]);
    expect(aeoProblem(c), c.id).not.toBe(c.label);
    expect(aeoProblem(c), c.id).not.toBe(aeoName(c));
  }
});
