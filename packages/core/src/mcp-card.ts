// The score card AI chats show under a tool result (MCP Apps, protocol 2026-01-26).
//
// Both servers send this page: the hosted one (apps/web/functions/mcp.ts) and the npm one
// (packages/mcp). The chat app loads it in a sandboxed frame without network access, so
// everything it needs is in here.
//
// The card knows nothing until the chat app has answered `ui/initialize` and sent the
// tool's result. Until then it says that it is waiting. It must never show a number it was
// not given: "0 out of 100, Clean" on a card that is still waiting is a wrong answer.

import { AEO_CHECKS } from './aeo.js';
import { COPY_PATTERNS } from './copyPatterns.js';
import { CRAFT_CHECKS } from './craft.js';
import { PATTERNS } from './patterns.js';
import { aeoProblem, plainFix, plainName, plainWhy } from './plain-words.js';
import { SLOP_DETECT_VERSION } from './version.js';

export const MCP_SCORECARD_URI = 'ui://slop-detect/scorecard.html';
export const MCP_SCORECARD_MIME = 'text/html;profile=mcp-app';
// Goes on the resource itself. No `csp`: the card loads nothing from anywhere.
export const MCP_SCORECARD_META = { ui: { prefersBorder: true } };

const CALIBRATION_URL = 'https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md';

// Safe inside <script>: nothing in the data can close the tag.
const json = (v: unknown) =>
  JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

// id → [name, why it counts, how to fix it] for everything the card can list.
function cardWords(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const scored = [...PATTERNS, ...COPY_PATTERNS].filter((p) => p.weight > 0);
  for (const p of [...scored, ...CRAFT_CHECKS])
    out[p.id] = [plainName(p), plainWhy(p.id), plainFix(p.id)];
  for (const c of AEO_CHECKS) out[c.id] = [aeoProblem(c)];
  return out;
}

const DARK = `color-scheme:dark;
    --bg:var(--color-background-primary,#16170F);--ink:var(--color-text-primary,#F4F5F2);--ink-2:var(--color-text-secondary,#B6B7AC);
    --line:var(--color-border-secondary,#3A3B30);--soft:var(--color-background-secondary,#28291F);
    --solid:var(--color-background-inverse,#F4F5F2);--on-solid:var(--color-text-inverse,#181815)`;

// Colors and fonts come from the chat app where it offers them (--color-*, --font-sans).
// The green field and the 0-100 scale are the same in every app.
const CSS = `
  :root{color-scheme:light;
    --bg:var(--color-background-primary,#FBFBF9);--ink:var(--color-text-primary,#181815);--ink-2:var(--color-text-secondary,#565750);
    --line:var(--color-border-secondary,#DBDDD6);--soft:var(--color-background-secondary,#EEF0EB);
    --solid:var(--color-background-inverse,#181815);--on-solid:var(--color-text-inverse,#F4F5F2)}
  @media (prefers-color-scheme:dark){:root:not([data-theme]){${DARK}}}
  :root[data-theme=dark]{${DARK}}
  *{margin:0;padding:0;box-sizing:border-box}
  [hidden]{display:none!important}
  body{background:var(--bg);color:var(--ink);font:16px/1.5 var(--font-sans,system-ui,-apple-system,'Segoe UI',sans-serif);-webkit-font-smoothing:antialiased}
  :focus-visible{outline:2px solid #1FA85E;outline-offset:2px}

  .top{position:relative;background:#0C3B22;color:#F4F5F2;padding:26px 30px 24px}
  .top::before,.top::after{content:'';position:absolute;width:20px;height:20px;border:0 solid #F4F5F2}
  .top::before{top:12px;left:12px;border-width:3px 0 0 3px}
  .top::after{right:12px;bottom:12px;border-width:0 3px 3px 0}
  .addr{font-size:15px;font-weight:600;line-height:1.35;color:#BAD6C4;overflow-wrap:anywhere}
  .big{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 5px;margin-top:8px;font-variant-numeric:tabular-nums}
  .num{font-size:58px;font-weight:600;line-height:1;letter-spacing:-0.02em}
  .of{font-size:18px;color:#BAD6C4}
  .tier{margin-left:13px;font-size:22px;font-weight:600;line-height:1.2}
  .say{font-size:25px;font-weight:600;line-height:1.25}
  .sc{position:relative;margin-top:16px;padding-top:12px}
  .sc-track,.sc-names{display:grid;gap:2px}
  .sc-track i{height:10px;background:rgba(244,245,242,0.2)}
  .sc-track i:first-child{border-radius:3px 0 0 3px}
  .sc-track i:last-child{border-radius:0 3px 3px 0}
  .sc-track .good{background:#3FBE7A}
  .sc-track .mid{background:#D89A2E}
  .sc-track .bad{background:#E05A47}
  .sc-pin{position:absolute;top:0;width:3px;height:26px;margin-left:-1.5px;background:#F4F5F2}
  .sc-pin::before{content:'';position:absolute;top:0;left:-4.5px;border:6px solid transparent;border-top:8px solid #F4F5F2;border-bottom:0}
  .sc-names{margin-top:9px;font-size:14px;line-height:1.3;color:#BAD6C4;white-space:nowrap}
  .sc-names span+span{text-align:center}
  .sc-names .on{color:#F4F5F2;font-weight:700}
  .busy{height:10px;margin-top:28px;border-radius:3px;background:rgba(244,245,242,0.2);overflow:hidden}
  .busy i{display:block;width:28%;height:100%;border-radius:3px;background:#3FBE7A;animation:go 1.8s ease-in-out infinite alternate}
  @keyframes go{to{transform:translateX(257%)}}

  .body{padding:20px 30px 4px}
  h2{font-size:18px;font-weight:600;line-height:1.35;text-wrap:balance}
  .p{margin-top:6px;font-size:15px;line-height:1.55;color:var(--ink-2);overflow-wrap:anywhere;text-wrap:pretty}
  .list{list-style:none;margin-top:12px;border-bottom:1px solid var(--line)}
  .list li{border-top:1px solid var(--line)}
  summary,.row{display:flex;align-items:baseline;gap:12px;padding:10px 0;font-size:16px;line-height:1.4}
  summary{cursor:pointer;list-style:none}
  summary::-webkit-details-marker{display:none}
  summary::after{content:'';flex:none;align-self:center;width:7px;height:7px;margin:-3px 3px 0 0;border:solid var(--ink-2);border-width:0 2px 2px 0;transform:rotate(45deg)}
  [open]>summary::after{margin-top:3px;transform:rotate(225deg)}
  summary:hover .nm{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
  .nm{flex:1;min-width:0;font-weight:500;overflow-wrap:anywhere}
  .pt{flex:none;font-size:15px;color:var(--ink-2);font-variant-numeric:tabular-nums}
  .more{padding:0 22px 12px 0;font-size:15px;line-height:1.5;color:var(--ink-2)}
  .more p+p{margin-top:6px}
  .more b{font-weight:600;color:var(--ink)}
  .all{margin-top:10px;border:0;background:none;color:var(--ink);font:inherit;font-size:15px;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
  .h-also{margin-top:20px}
  .go{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
  .btn{padding:10px 16px;border:1px solid var(--line);border-radius:var(--border-radius-md,6px);background:none;color:var(--ink);font:inherit;font-size:15px;font-weight:600;line-height:1.35;cursor:pointer}
  .btn:hover{background:var(--soft)}
  .btn-1{border-color:var(--solid);background:var(--solid);color:var(--on-solid)}
  .btn-1:hover{background:var(--solid);opacity:0.86}
  .btn:disabled{cursor:default;opacity:0.6}
  .ft{padding:16px 30px 20px;font-size:14px;line-height:1.5;color:var(--ink-2)}
  .ft a{color:inherit;text-underline-offset:3px}
  @media (max-width:460px){
    .top{padding:26px 24px 28px}
    .top::before,.top::after{width:14px;height:14px}
    .top::before{top:10px;left:10px}
    .top::after{right:10px;bottom:10px}
    .sc-scan .sc-names span:nth-child(2){text-align:right}
    .body{padding:18px 20px 2px}
    .ft{padding:14px 20px 18px}
    .num{font-size:50px}
    .btn{flex:1 1 auto}
  }
  @media (prefers-reduced-motion:reduce){.busy i{animation:none;width:100%;background:none}}
`;

// Plain browser code, kept as text so that no bundler can rename or rewrite it. Everything
// from outside becomes a text node; nothing here writes HTML.
const SCRIPT = `
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const el = (tag, cls, ...kids) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...kids.filter((k) => k != null));
    return e;
  };
  const many = (n, one, more) => n + ' ' + (n === 1 ? one : more);
  const name = (x) => (WORDS[x.id] || [])[0] || x.label || x.message || x.id || '';
  const all = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);

  // ── talking to the chat app ──
  let can = {}, asked = '', next = 1;
  const waiting = new Map();
  const post = (m) => parent.postMessage({ jsonrpc: '2.0', ...m }, '*');
  const ask = (method, params) =>
    new Promise((ok, no) => {
      waiting.set(next, [ok, no]);
      post({ id: next++, method, params });
    }).then((r) => {
      if (r && r.isError) throw new Error('refused');
      return r;
    });
  const open = (url) => ask('ui/open-link', { url });

  // ── the pieces ──
  const SCALES = {
    scan: [['Clean', 10, 'good'], ['Mild', 18, 'mid'], ['Heavy', 72, 'bad']],
    aeo: [['Restricted', 50, 'bad'], ['Partly', 30, 'mid'], ['Eligible', 20, 'good']],
    system: [['Off-system', 50, 'bad'], ['Drifting', 30, 'mid'], ['Aligned', 20, 'good']],
  };
  function scale(kind, at) {
    const bands = SCALES[kind];
    let end = 0;
    const on = bands.findIndex((b) => at < (end += b[1]));
    const cols = bands.map((b) => 'minmax(0,' + b[1] + 'fr)').join(' ');
    const track = el('div', 'sc-track', ...bands.map((b, i) => el('i', i === on || (on < 0 && i === 2) ? b[2] : '')));
    const names = el('div', 'sc-names', ...bands.map((b, i) => el('span', i === on || (on < 0 && i === 2) ? 'on' : '', b[0])));
    const pin = el('span', 'sc-pin');
    track.style.gridTemplateColumns = names.style.gridTemplateColumns = cols;
    pin.style.left = at + '%';
    const box = el('div', 'sc sc-' + kind, track, pin, names);
    box.setAttribute('aria-hidden', 'true');
    return box;
  }
  function row(item, note) {
    const w = WORDS[item.id] || [];
    const head = [el('span', 'nm', name(item)), note ? el('span', 'pt', note) : null];
    const text = w[1] ? [el('p', '', w[1]), el('p', '', el('b', '', 'Fix: '), w[2] || '')] : item.message && item.message !== name(item) ? [el('p', '', item.message)] : [];
    if (!text.length) return el('li', '', el('div', 'row', ...head));
    return el('li', '', el('details', '', el('summary', '', ...head), el('div', 'more', ...text)));
  }
  // The heaviest five, and the rest on request.
  function list(items, note) {
    const rows = items.map((i) => row(i, note && note(i)));
    const ul = el('ul', 'list', ...rows);
    if (items.length <= 6) return [ul];
    rows.slice(5).forEach((r) => (r.hidden = true));
    const rest = el('button', 'all', 'Show all ' + items.length);
    rest.type = 'button';
    rest.onclick = () => {
      rows.forEach((r) => (r.hidden = false));
      rest.remove();
      const first = rows[5].querySelector('summary');
      if (first) first.focus();
    };
    return [ul, rest];
  }
  function button(label, first, act, done) {
    const b = el('button', 'btn' + (first ? ' btn-1' : ''), label);
    b.type = 'button';
    b.onclick = () => {
      b.disabled = true;
      act().then(
        () => { b.textContent = done || label; b.disabled = !!done; },
        () => { b.textContent = 'That didn’t work. Try again'; b.disabled = false; }
      );
    };
    return b;
  }
  // An address that may go into a chat message or a link: parsed, so it can't carry text.
  function address(url) {
    try {
      const u = new URL(url);
      return /^(https?|file):$/.test(u.protocol) && u.href.length < 500 ? u.href : '';
    } catch (e) { return ''; }
  }
  // The site can only read pages that are on the public web.
  function onTheWeb(href) {
    if (!href) return false;
    const u = new URL(href);
    return /^https?:$/.test(u.protocol) && /\\.[a-z][a-z0-9-]+$/i.test(u.hostname) && !/\\.(local|internal|test|localhost)$/i.test(u.hostname);
  }
  // 'say' gets the address and returns what the button writes into the chat.
  function actions(label, say, onSite) {
    const url = address(asked);
    const row = [
      say && url && can.message ? button(label, true, () => ask('ui/message', { role: 'user', content: [{ type: 'text', text: say(url) }] }), 'Sent to the chat') : null,
      onSite && can.openLinks && onTheWeb(url) ? button('Scan it on slop-detect.com', false, () => open('https://slop-detect.com/?url=' + encodeURIComponent(url))) : null,
    ].filter(Boolean);
    return row.length ? el('div', 'go', ...row) : null;
  }
  const short = (url) => {
    try {
      const u = new URL(url);
      const rest = (u.host + u.pathname).replace(/^www\\./, '').replace(/\\/$/, '') || u.href;
      return rest.length > 80 ? rest.slice(0, 79) + '…' : rest;
    } catch (e) { return String(url || '').slice(0, 80); }
  };
  function paint(url, top, body, about) {
    $('addr').textContent = short(url) || 'slop-detect';
    $('about').textContent = about || '';
    $('foot').hidden = !about;
    $('top').replaceChildren(...top);
    $('body').replaceChildren(...body.filter(Boolean));
    $('body').hidden = !$('body').childNodes.length;
    $('card').removeAttribute('aria-busy');
  }
  const words = (text) => el('p', 'big say', text);
  function score(kind, s) {
    const max = s.maxScore > 0 ? s.maxScore : 100;
    return [
      el('p', 'big', el('span', 'num', String(s.score)), el('span', 'of', '/' + max), el('span', 'tier', s.tier || '')),
      scale(kind, Math.max(0, Math.min(100, (100 * s.score) / max))),
    ];
  }

  // ── what the three tools found ──
  const ids = (xs) => xs.map((x) => x.id).filter((id) => /^[\\w.-]+$/.test(id)).join(', ');
  function scored(patterns, evidence) {
    const added = new Map(all(evidence).map((e) => [e.id, e.scoreDelta]));
    return all(patterns)
      .filter((p) => p.triggered && !p.waived && p.weight > 0)
      .map((p) => ({ ...p, points: [p.points, added.get(p.id), p.weight].find((n) => typeof n === 'number') }))
      .sort((a, b) => b.points - a.points);
  }
  // A second check of the same page: how much there is to fix, and what.
  function also(title, items) {
    const head = [el('span', 'nm', title), el('span', 'pt', items.length ? items.length + ' to fix' : 'Nothing to fix')];
    if (!items.length) return el('li', '', el('div', 'row', ...head));
    const lines = items.map((i) => {
      const fix = (WORDS[i.id] || [])[2];
      return el('p', '', fix ? el('b', '', name(i) + '. ') : name(i), fix || '');
    });
    return el('li', '', el('details', '', el('summary', '', ...head), el('div', 'more', ...lines)));
  }
  function scan(s) {
    if (!asked) asked = s.url || '';
    const found = scored(s.patterns, s.evidence);
    const axes = s.axes || {};
    const written = scored(axes.copy && axes.copy.patterns);
    const craft = s.craft || axes.craft;
    const more = [
      axes.copy ? also('Writing', written) : null,
      craft ? also('Usability basics', all(craft.failed)) : null,
      s.system && s.system.declared ? also('Its own design rules', all(s.system.drift).map((d) => ({ label: d.message || d.id }))) : null,
    ].filter(Boolean);
    const which = ids([...found, ...written]);
    paint(s.finalUrl || asked, score('scan', s), [
      el('h2', '', found.length ? 'It matches ' + many(found.length, 'default-template pattern', 'default-template patterns') : 'It matches no default-template patterns'),
      el('p', 'p', found.length ? 'Lower is better. Open one to see why it counts and how to fix it.' : 'There is nothing to fix in the design. Lower is better on this scale.'),
      ...(found.length ? list(found, (p) => many(p.points, 'point', 'points')) : []),
      ...(more.length ? [el('h2', 'h-also', 'Also checked'), el('ul', 'list', ...more)] : []),
      actions('Fix this in the chat', which && ((url) => 'Fix the default-template patterns that slop-detect found on ' + url + '. Call fix_prompt with these pattern ids: ' + which + '. Make the changes, then scan the page again.'), true),
    ], 'The score measures how much a page has in common with the usual templates, not who made it.');
  }
  function aeo(s) {
    if (!asked) asked = s.url || '';
    const failed = all(s.checks).filter((c) => (c.status ? c.status === 'fail' : c.passed === false));
    const which = ids(failed);
    paint(asked, score('aeo', s), [
      el('h2', '', failed.length ? many(failed.length, 'thing gets', 'things get') + ' in the way of AI crawlers' : 'AI crawlers can read this page'),
      el('p', 'p', failed.length ? 'Higher is better. Open one to see what the check found.' : 'It passes every check. Higher is better on this scale.'),
      ...(failed.length ? list(failed, (c) => (c.weight ? many(c.weight, 'point', 'points') : '')) : []),
      actions('Fix this in the chat', which && ((url) => 'Fix what slop-detect found when it checked whether AI crawlers can read ' + url + '. These checks failed: ' + which + '. Then run check_aeo again.'), true),
    ], 'The score covers what a crawler needs to read a page. No score can promise that an AI will quote it.');
  }
  function system(s) {
    const page = asked || s.source;
    if (s.unreachable) {
      return paint(page, [words('Not compared yet')], [
        el('p', 'p', 'The DESIGN.md of this site didn’t load: the site refused, answered with an error, or took too long.'),
        actions('Try again in the chat', (url) => 'Run check_design_system for ' + url + ' again.'),
      ]);
    }
    if (!s.declared || typeof s.score !== 'number') {
      return paint(page, [words('No design rules to compare with')], [
        el('p', 'p', s.source ? 'The site has a DESIGN.md, but no fonts, colors or sizes could be read from it.' : 'This site has no DESIGN.md yet. That is the file that lists its fonts, colors, corners and spacing.'),
        actions(s.source ? 'Check the file in the chat' : 'Draft one in the chat', (url) => s.source ? 'Read the DESIGN.md of ' + url + ' and run lint_design_md on it, then fix what it reports.' : 'Draft a DESIGN.md for ' + url + ' with extract_design_system.'),
      ]);
    }
    const drift = all(s.drift).map((d) => ({ label: d.message || d.id }));
    paint(page, score('system', s), [
      el('h2', '', drift.length ? many(drift.length, 'thing differs', 'things differ') + ' from its DESIGN.md' : 'The page follows its DESIGN.md'),
      el('p', 'p', 'Higher is better.'),
      ...(drift.length ? list(drift) : []),
      actions('Fix this in the chat', drift.length && ((url) => 'Make ' + url + ' follow its own DESIGN.md again. Call fix_prompt for that page with design_md_url "auto", make the changes, then run check_design_system again.'), true),
    ], 'The score compares the page with the file its owner published.');
  }
  // Failures arrive as a sentence for the model. People need only the reason in it.
  function reason(text) {
    const t = text.replace(/^Scan could not score \\S+( \\([\\w-]+\\))?: /, '').replace(/ This is not a Clean result\\.$/, '');
    return t.length > 420 ? t.slice(0, 419) + '…' : t;
  }
  function result(r) {
    const s = r.structuredContent;
    const said = all(r.content).find((c) => c.type === 'text');
    const text = String((said && said.text) || '');
    if (r.isError || !s) {
      const again = r.isError && !text.startsWith('Invalid or blocked URL');
      return paint(asked, [words(r.isError ? 'No score this time' : 'Done')], [
        text ? el('p', 'p', reason(text)) : null,
        again ? actions('Try again', (url) => 'Try slop-detect on ' + url + ' again.') : null,
      ]);
    }
    if (s.axis === 'aeo') aeo(s);
    else if (typeof s.declared === 'boolean') system(s);
    else if (typeof s.score === 'number') scan(s);
  }

  // ── start ──
  function dress(c) {
    if (!c) return;
    if (c.theme === 'light' || c.theme === 'dark') root.dataset.theme = c.theme;
    const vars = (c.styles && c.styles.variables) || {};
    for (const k in vars) if (/^--[a-z0-9-]+$/.test(k) && vars[k]) root.style.setProperty(k, vars[k]);
    const fonts = c.styles && c.styles.css && c.styles.css.fonts;
    if (fonts) $('fonts').textContent = fonts;
  }
  addEventListener('message', (ev) => {
    // Only the chat app that embeds this card may fill it (#389).
    if (parent === window || ev.source !== parent) return;
    const m = ev.data;
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') return;
    const p = m.params || {};
    if (!m.method) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (w) m.error ? w[1](m.error) : w[0](m.result);
    } else if (m.id !== undefined) {
      const known = m.method === 'ping' || m.method === 'ui/resource-teardown';
      post(known ? { id: m.id, result: {} } : { id: m.id, error: { code: -32601, message: 'Method not found' } });
    } else if (m.method === 'ui/notifications/tool-input') {
      asked = (p.arguments && typeof p.arguments.url === 'string' && p.arguments.url) || '';
      if (asked && $('card').hasAttribute('aria-busy')) $('addr').textContent = short(asked);
    } else if (m.method === 'ui/notifications/tool-result') result(p);
    else if (m.method === 'ui/notifications/tool-cancelled') paint(asked, [words('The scan was stopped')], []);
    else if (m.method === 'ui/notifications/host-context-changed') dress(p);
  });
  $('beta').addEventListener('click', (ev) => {
    if (!can.openLinks) return;
    ev.preventDefault();
    open(ev.currentTarget.href).catch(() => {});
  });
  if (START) {
    asked = String(START.url || '');
    result({ structuredContent: START });
  } else if (parent === window) {
    paint('', [words('This card fills in when an AI chat runs slop-detect')], []);
  }
  if (parent !== window) {
    ask('ui/initialize', {
      appInfo: { name: 'slop-detect', version: VERSION },
      appCapabilities: {},
      protocolVersion: '2026-01-26',
    }).then((r) => {
      can = (r && r.hostCapabilities) || {};
      dress(r && r.hostContext);
      post({ method: 'ui/notifications/initialized', params: {} });
      let last = 0;
      new ResizeObserver(() => {
        const height = Math.ceil($('card').getBoundingClientRect().height);
        if (height !== last) post({ method: 'ui/notifications/size-changed', params: { height: (last = height) } });
      }).observe($('card'));
    }, () => {});
  }
`;

let cached: string | null = null;

// `start` fills the card straight away, for a client that already holds a result.
export function renderMcpScorecard(start?: Record<string, unknown> | null): string {
  cached ??= `const WORDS = ${json(cardWords())}, VERSION = ${json(SLOP_DETECT_VERSION)};${SCRIPT}`;
  const given = start && typeof start === 'object' && Object.keys(start).length ? start : null;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>slop-detect score card</title>
<style>${CSS}</style>
<style id="fonts"></style>
</head>
<body>
<main id="card" aria-busy="true">
<header class="top" aria-live="polite">
<p class="addr" id="addr">slop-detect</p>
<div id="top"><p class="big say">Reading the page</p><div class="busy" aria-hidden="true"><i></i></div></div>
</header>
<div class="body" id="body" hidden></div>
<footer class="ft" id="foot" hidden><span id="about"></span> Scores are an <a id="beta" href="${CALIBRATION_URL}" target="_blank" rel="noopener">uncalibrated beta</a>, so treat them as a hint.</footer>
</main>
<script>(() => {
const START = ${json(given)};
${cached}
})();</script>
</body>
</html>`;
}
