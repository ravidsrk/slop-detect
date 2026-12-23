// Colours for the short snippets in our docs. Snippets are written as plain text, once,
// so the page, the Markdown version and the copy button all hand out the same thing;
// this adds the colour spans (.t-*, styled in UI_CSS) when a snippet is drawn.
//
// It knows only what those snippets need. It is not a parser, and nothing depends on it
// getting every token right: a token it misses is simply shown in the plain colour.

export type Lang = 'bash' | 'html' | 'json' | 'yaml' | 'javascript';

// Named groups are the class names. The first alternative that matches wins.
const TOKENS: Record<Lang, RegExp> = {
  bash: /(?<cmt>(?<=^|\s)#.*)|(?<str>'[^']*'|"[^"]*")|(?<cmd>(?<=^\s*|\| )(?:npx|npm|curl|jq)\b)|(?<key>(?<=\s)--?[a-z][\w-]*)/gm,
  html: /(?<cmt><!--.*?-->)|(?<str>"[^"\n]*")/g,
  json: /(?<key>"[^"\n]*"(?=\s*:))|(?<str>"[^"\n]*")/g,
  yaml: /(?<cmt>(?<=^|\s)#.*)|(?<key>(?<=^[ -]*)[\w-]+(?=:))|(?<str>'[^'\n]*'|"[^"\n]*")/gm,
  javascript:
    /(?<cmt>\/\/.*)|(?<str>'[^'\n]*'|"[^"\n]*")|(?<kw>\b(?:import|from|const|await|return)\b)|(?<cmd>\b\w+(?=\())/gm,
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The snippet as escaped HTML with its colour spans.
export function highlight(code: string, lang: Lang): string {
  let out = '';
  let from = 0;
  for (const m of code.matchAll(TOKENS[lang])) {
    const kind = Object.keys(m.groups || {}).find((k) => m.groups?.[k] !== undefined);
    out += esc(code.slice(from, m.index)) + `<span class="t-${kind}">${esc(m[0])}</span>`;
    from = (m.index || 0) + m[0].length;
  }
  return out + esc(code.slice(from));
}
