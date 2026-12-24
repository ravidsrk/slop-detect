// Colors in code snippets (functions/_highlight.ts): the text must survive untouched, and
// nothing in a snippet may reach the page as markup.

import { test, expect } from 'vitest';
import { SNIPPETS } from '../functions/_docs.ts';
import { highlight } from '../functions/_highlight.ts';

const plain = (html) =>
  html
    .replace(/<\/?span[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

test('a colored snippet still says exactly what was written', () => {
  for (const { code, lang, label } of Object.values(SNIPPETS)) {
    const html = highlight(code, lang);
    expect(plain(html), label).toBe(code);
    expect(html, `${label} has colors`).toMatch(/<span class="t-(cmt|str|cmd|key|kw)">/);
    // spans never nest
    expect(html.replace(/<span class="t-[a-z]+">[^<]*<\/span>/g, '')).not.toMatch(/<\/?span/);
  }
});

test('markup in a snippet is escaped', () => {
  const evil = `echo "<img src=x onerror=alert(1)>" # </code><script>alert(2)</script> & more`;
  for (const lang of ['bash', 'json', 'yaml', 'javascript']) {
    const html = highlight(evil, lang);
    expect(html).not.toMatch(/<(?!\/?span)/);
    expect(plain(html)).toBe(evil);
  }
});

test('knows a command, a flag, a key, a string and a comment when it sees one', () => {
  expect(highlight('npx slop-detect <url> --fail-on heavy # stop here', 'bash')).toBe(
    '<span class="t-cmd">npx</span> slop-detect &lt;url&gt; <span class="t-key">--fail-on</span> heavy <span class="t-cmt"># stop here</span>'
  );
  expect(highlight('{ "a": "b" }', 'json')).toBe(
    '{ <span class="t-key">"a"</span>: <span class="t-str">"b"</span> }'
  );
  expect(highlight('fail-on: heavy', 'yaml')).toBe('<span class="t-key">fail-on</span>: heavy');
});
