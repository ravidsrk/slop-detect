// Every file that is built ahead of time, with its path under public/.

import { readFileSync } from 'node:fs';
import { compareMarkdown } from './compare.md.js';
import { renderCompare } from './compare.js';
import { diagrams } from './diagrams.js';
import { docsMarkdown } from './docs.md.js';
import { homeMarkdown } from './home.md.js';
import { SITE, renderHome } from './home.js';
import { renderNotFound } from './not-found.js';

const NOTE =
  '<!-- Built from apps/web/pages by `bun run pages:build`. Edit the source, not this file. -->';

// The renderer puts everything on one line. A line break before each block keeps diffs of
// the committed files readable. Scripts, styles and preformatted text are left alone.
function breakLines(html: string): string {
  return html
    .split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<pre\b[\s\S]*?<\/pre>)/)
    .map((part, i) =>
      i % 2
        ? `\n${part}`
        : part.replace(
            /(?<!^)<(?=(?:head|body|title|meta|link|nav|main|header|section|footer|form|fieldset|details|figure|table|thead|tbody|tr|ul|ol|li|h[1-6]|div|p)\b)/g,
            '\n<'
          )
    )
    .join('');
}

// The repo's own design file, published where a scan looks for it.
const designMd = () => readFileSync(new URL('../../../DESIGN.md', import.meta.url), 'utf8');

const page = (html: string) =>
  `${breakLines(html).replace('<!doctype html>', `<!doctype html>\n${NOTE}`)}\n`;

export function staticPages(): { path: string; text: string }[] {
  return [
    { path: 'index.html', text: page(renderHome()) },
    { path: 'index.md', text: homeMarkdown(SITE) },
    { path: 'compare/index.html', text: page(renderCompare(SITE)) },
    { path: 'compare/index.md', text: compareMarkdown(SITE) },
    { path: 'docs.md', text: docsMarkdown(SITE) },
    { path: '404.html', text: page(renderNotFound()) },
    { path: 'DESIGN.md', text: designMd() },
    ...diagrams(),
  ];
}
