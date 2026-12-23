/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /docs (also /methodology, see _redirects): how a scan works, every rule, and how to
// run it yourself.
//
// The facts are in _docs.ts, which reads them from the engine and also feeds docs.md. This
// file is the layout. Results, the leaderboard and comparisons link to single rules as
// /docs#rule-<id>, so every rule in the catalogue keeps an element with that id.

import { DEFINITIONS_VERSION } from '@slop-detect/core';
import { raw } from 'hono/html';
import specimen from '../specimen/specimen.json' with { type: 'json' };
import {
  ACTION_INPUTS,
  AEO_GROUPS,
  AGENT_TOOLS,
  CHECKS,
  COMMANDS,
  CONTENTS,
  ENDPOINTS,
  ERRORS,
  EXAMPLE,
  EXIT_CODES,
  LEAD,
  LIMITS,
  OPTIONS,
  PROSE,
  RULE_GROUPS,
  RULE_SETS,
  SNIPPETS,
  SYSTEM_RULES,
  TIERS,
  VERSION_LINE,
  WATCH_ENDPOINTS,
} from './_docs.js';
import type { Check } from './_docs.js';
import { aeoName } from './_findings.js';
import { bracketPath } from './_pagemap.js';
import { jsonForScript } from './_render.js';
import { tierFill } from './_theme.js';
import { CodeBlock, Page, ScanInput } from './_ui.js';

const ORIGIN = 'https://slop-detect.com';
const TITLE = 'How the scan works · slop-detect';
const DESCRIPTION =
  'Every rule, what it costs and how the score adds up. How to run the same scan in a terminal, in pull requests, from a coding agent or over HTTP.';

// ── small parts ──────────────────────────────────────────────────────────────

function Section({ id, title, children }: { id: string; title: string; children: any }) {
  return (
    <section class="doc-sec" id={id} aria-labelledby={`${id}-h`}>
      <h2 class="h2" id={`${id}-h`}>
        {title}
      </h2>
      {children}
    </section>
  );
}

const Snippet = ({ of }: { of: keyof typeof SNIPPETS }) => <CodeBlock {...SNIPPETS[of]} copy />;

// A sentence from _docs.ts, with its `code` and [links](/path).
const Text = ({ children }: { children: string }) => (
  <>
    {children.split(/(`[^`]+`|\[[^\]]+\]\([^)]+\))/).map((part) => {
      if (part[0] === '`') return <code>{part.slice(1, -1)}</code>;
      const link = /^\[(.+)\]\((.+)\)$/.exec(part);
      if (!link) return part;
      return (
        <a class="link" href={link[2]}>
          {link[1]}
        </a>
      );
    })}
  </>
);
const P = ({ children, id }: { children: string; id?: string }) => (
  <p class="doc-p" id={id}>
    <Text>{children}</Text>
  </p>
);

// Two columns: something you type, and what it does.
function Terms({ rows, head }: { rows: [string, string][]; head: [string, string] }) {
  return (
    <table class="ref terms">
      <thead>
        <tr>
          <th scope="col">{head[0]}</th>
          <th scope="col">{head[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([term, text]) => (
          <tr>
            <th scope="row">
              <code>{term}</code>
            </th>
            <td>
              <Text>{text}</Text>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── the header ───────────────────────────────────────────────────────────────

// One rule at work: the headline of the example page and what the browser said about it.
function Trace() {
  const { width, height } = specimen.views.desktop;
  const found = EXAMPLE.habits.find((h) => h.id === 'gradient_text')!;
  const [x, y, w, h] = found.where[0].r;
  const d = bracketPath([x - 8, y - 4, w + 16, h + 8], 26);
  return (
    <figure class="tr">
      <div class="pic">
        <svg
          viewBox="150 122 980 254"
          role="img"
          aria-label="The headline of an example page. The second line is filled with a gradient, and marked."
        >
          <image href="/specimen/before-desktop.webp" width={width} height={height} />
          <path class="mk-halo" d={d} />
          <path class="mk-line" d={d} />
        </svg>
      </div>
      <figcaption>
        <dl class="tr-l">
          <div>
            <dt>Rule</dt>
            <dd>{found.name}</dd>
          </div>
          <div>
            <dt>Place</dt>
            <dd>
              <code>{found.where[0].s}</code> in the headline
            </dd>
          </div>
          <div>
            <dt>Computed style</dt>
            <dd>
              <code>background-clip: text</code> over a gradient
            </dd>
          </div>
          <div>
            <dt>Cost</dt>
            <dd>{found.points} points, once</dd>
          </div>
        </dl>
      </figcaption>
    </figure>
  );
}

// ── how scoring works ────────────────────────────────────────────────────────

// Where a check wants you to be on its own 0 to 100 scale. The green end is the goal.
function Track({ check }: { check: Check }) {
  const lower = check.better === 'lower';
  const better = `${check.better} is better`;
  // The one check without bands aims for 100 itself.
  const bands = check.bands.length > 1 ? check.bands : [99, 1];
  return (
    <>
      <span class={`trk trk-${check.better}`} aria-hidden="true">
        {bands.map((n) => (
          <i style={`flex:${n}`} />
        ))}
      </span>
      <span class="trk-t">
        <b>{check.goal}</b>
        <span class={lower ? 'trk-r' : 'trk-l'}>{better}</span>
      </span>
    </>
  );
}

function FiveChecks() {
  return (
    <Section id="axes" title="The five checks">
      <P>{PROSE.axes.intro}</P>
      <table class="ref five">
        <thead>
          <tr>
            <th scope="col">Check</th>
            <th scope="col">What it looks at</th>
            <th scope="col">Where you want to be</th>
          </tr>
        </thead>
        <tbody>
          {CHECKS.map((c) => (
            <tr>
              <th scope="row">
                {c.name}
                <code>{c.key}</code>
              </th>
              <td>{c.what}</td>
              <td>
                <Track check={c} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

// How the example's points add up, one habit after the other.
function AddUp() {
  const span = 50; // the scale of the drawing, in points
  let at = 0;
  const steps = EXAMPLE.habits.map((h) => {
    const from = at;
    at += h.points;
    return { ...h, from };
  });
  return (
    <figure class="add" style={`--mild:${(10 / span) * 100}%;--heavy:${(28 / span) * 100}%`}>
      <table class="ref nums add-t">
        <caption class="sr-only">How the example page gets to {EXAMPLE.score} points</caption>
        <thead>
          <tr>
            <th scope="col">Habit</th>
            <th scope="col">What the scan measured</th>
            <th scope="col" class="add-c">
              <span class="add-m">Mild</span>
              <span class="add-h">Heavy</span>
            </th>
            <th scope="col" class="num">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr>
              <th scope="row">
                <a href={`#rule-${s.id}`}>{s.name}</a>
              </th>
              <td>{s.found}</td>
              <td class="add-c" aria-hidden="true">
                {s.points ? (
                  <i style={`left:${(s.from / span) * 100}%;width:${(s.points / span) * 100}%`} />
                ) : null}
              </td>
              <td class="num">{s.points}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Score</th>
            <td>
              {EXAMPLE.tier}, grade {EXAMPLE.grade}
            </td>
            <td class="add-c" aria-hidden="true">
              <i style={`left:0;width:${(EXAMPLE.score / span) * 100}%`} />
            </td>
            <td class="num">{EXAMPLE.score}</td>
          </tr>
        </tfoot>
      </table>
    </figure>
  );
}

function PointsAndGrades() {
  return (
    <Section id="tiers" title="Points and grades">
      <P>{PROSE.tiers.intro}</P>
      <AddUp />
      <P>{PROSE.tiers.pairs}</P>
      <div class="tiers">
        {TIERS.map((t) => (
          <div class="tier">
            <h3 class="h3">
              <i class="tier-k" style={`background:${tierFill(t.tier)}`} />
              {t.tier}
            </h3>
            <p class="tier-r">score {t.max === 100 ? `${t.min}+` : `${t.min}-${t.max}`}</p>
            <p class="tier-p">{t.says}</p>
            <table class="tier-g">
              <caption class="sr-only">Grades in {t.tier}</caption>
              <tbody>
                {t.grades.map((g) => (
                  <tr>
                    <th scope="row">{g.grade}</th>
                    <td>
                      {g.min}-{g.max}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <P>{PROSE.tiers.limits}</P>
    </Section>
  );
}

function RuleGroup({ g }: { g: (typeof RULE_GROUPS)[number] }) {
  return (
    <div class="r-group" id={`rules-${g.key}`} data-tab={g.key}>
      <h3 class="h3 r-name">{g.name}</h3>
      <p class="r-intro">{g.intro}</p>
      <table class="ref nums r-t">
        <thead>
          <tr>
            <th scope="col">Rule</th>
            <th scope="col">Why it counts</th>
            <th scope="col">What to do instead</th>
            <th scope="col" class="num">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {g.scored.map((r) => (
            <tr id={`rule-${r.id}`} data-rule>
              <th scope="row">
                <a href={`#rule-${r.id}`}>{r.name}</a>
                <code>{r.id}</code>
              </th>
              <td>{r.why}</td>
              <td class="r-fix">{r.fix}</td>
              <td class="num">{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div class="r-trial">
        <h4>On trial</h4>
        <p class="r-intro">{PROSE.rules.trial} Pick one to read more.</p>
        <ul>
          {g.trial.map((r) => (
            <li id={`rule-${r.id}`} data-rule>
              <a href={`#rule-${r.id}`}>{r.name}</a>
              {r.retired ? ' (retired)' : null}
              <div class="r-more">
                <p>
                  {r.why} {r.fix}
                </p>
                <code>{r.id}</code>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function EveryRule() {
  return (
    <Section id="rules" title="Every rule">
      <P>{PROSE.rules.intro}</P>
      <div class="r-bar" id="ruleBar" hidden>
        <div class="r-tabs" role="tablist" aria-label="Kinds of rules" id="ruleTabs">
          {RULE_GROUPS.map((g) => (
            <button
              type="button"
              role="tab"
              id={`tab-${g.key}`}
              aria-controls={`rules-${g.key}`}
              data-for={g.key}
            >
              {g.name}
            </button>
          ))}
        </div>
        <div class="r-find">
          <label for="ruleSearch">Find a rule</label>
          <input id="ruleSearch" type="search" placeholder="font" autocomplete="off" />
        </div>
      </div>
      <p class="r-none" id="ruleCount" role="status" />
      {RULE_GROUPS.map((g) => (
        <RuleGroup g={g} />
      ))}
    </Section>
  );
}

function RuleSets() {
  return (
    <Section id="presets" title="Rule sets">
      <P>{PROSE.presets.intro}</P>
      <table class="ref nums sets">
        <thead>
          <tr>
            <th scope="col">Set</th>
            <th scope="col">What it does</th>
            <th scope="col" class="num">
              Rules with points
            </th>
          </tr>
        </thead>
        <tbody>
          {RULE_SETS.map((s) => (
            <tr>
              <th scope="row">
                {s.name}
                <code>{s.id}</code>
              </th>
              <td>{s.what}</td>
              <td class="num">{s.rules}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <P>{PROSE.presets.waiver}</P>
      <Snippet of="waiver" />
    </Section>
  );
}

function DesignRules() {
  return (
    <Section id="system" title="Your own design rules">
      <P>{PROSE.system.what}</P>
      <P>{PROSE.system.effect}</P>
      <Snippet of="designMd" />
      <table class="ref nums">
        <thead>
          <tr>
            <th scope="col">What we compare</th>
            <th scope="col" class="num">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {SYSTEM_RULES.map((r) => (
            <tr>
              <td>{r.text}</td>
              <td class="num">{r.weight || 'Reported only'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <P>{PROSE.system.result}</P>
    </Section>
  );
}

function AiReadability() {
  return (
    <Section id="aeo" title="AI readability">
      <P>{PROSE.aeo.intro}</P>
      <P>{PROSE.aeo.points}</P>
      <table class="ref nums aeo">
        <thead>
          <tr>
            <th scope="col">What should be true</th>
            <th scope="col">Id</th>
            <th scope="col" class="num">
              Points
            </th>
          </tr>
        </thead>
        {AEO_GROUPS.map((g) => (
          <tbody>
            <tr class="aeo-g">
              <th scope="rowgroup" colspan={3}>
                {g.name}
              </th>
            </tr>
            {g.checks.map((c) => (
              <tr>
                <th scope="row">
                  {aeoName(c)}
                  <small>{c.label}</small>
                </th>
                <td class="aeo-id">
                  <code>{c.id}</code>
                </td>
                <td class="num">{c.weight || ''}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p class="callout-green">
        <Text>{PROSE.aeo.own}</Text>
      </p>
    </Section>
  );
}

// ── run it yourself ──────────────────────────────────────────────────────────

function Terminal() {
  return (
    <Section id="cli" title="Terminal">
      <P id="install">{PROSE.cli.intro}</P>
      <Snippet of="install" />
      <Terms rows={COMMANDS} head={['Command', 'What it does']} />
      <Terms rows={OPTIONS} head={['Add', 'To']} />
      <h3 class="h3 doc-h3">When it runs in a script</h3>
      <P>{PROSE.cli.scripts}</P>
      <Terms rows={EXIT_CODES} head={['Exit code', 'Meaning']} />
    </Section>
  );
}

function PullRequests() {
  return (
    <Section id="ci" title="Pull requests">
      <P>{PROSE.ci.intro}</P>
      <Snippet of="action" />
      <Terms rows={ACTION_INPUTS} head={['Input', 'What it does']} />
      <P>{PROSE.ci.safety}</P>
    </Section>
  );
}

function Agents() {
  return (
    <Section id="agents" title="Coding agents">
      <P>{PROSE.agents.intro}</P>
      <Snippet of="mcp" />
      <Terms rows={AGENT_TOOLS} head={['Tool', 'What your agent can do']} />
      <P>{PROSE.agents.hosted}</P>
    </Section>
  );
}

function HttpApi() {
  return (
    <Section id="api" title="HTTP API">
      <P>{PROSE.api.intro}</P>
      <Snippet of="scan" />
      <Snippet of="response" />
      <Terms rows={ENDPOINTS} head={['Address', 'What it does']} />
      <P>{PROSE.api.fields}</P>
      <div class="pair">
        <table class="ref nums">
          <thead>
            <tr>
              <th scope="col">Who is asking</th>
              <th scope="col" class="num">
                Scans
              </th>
            </tr>
          </thead>
          <tbody>
            {LIMITS.map(([who, n]) => (
              <tr>
                <td>{who}</td>
                <td class="num">{n}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table class="ref codes">
          <thead>
            <tr>
              <th scope="col">Status</th>
              <th scope="col">What went wrong</th>
            </tr>
          </thead>
          <tbody>
            {ERRORS.map(([code, text]) => (
              <tr>
                <th scope="row">{code}</th>
                <td>
                  <Text>{text}</Text>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <P>{PROSE.api.key}</P>
      <h3 class="h3 doc-h3" id="programmatic">
        The engine on its own
      </h3>
      <P>{PROSE.api.engine}</P>
      <Snippet of="engine" />
    </Section>
  );
}

function Watch() {
  return (
    <Section id="continuity" title="Watch a domain">
      <P>{PROSE.continuity.intro}</P>
      <P>{PROSE.continuity.list}</P>
      <Terms rows={WATCH_ENDPOINTS} head={['Address', 'What it does']} />
    </Section>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────

function Toc() {
  return (
    <nav class="toc" aria-label="On this page" id="contents">
      {CONTENTS.map((c) => (
        <div>
          <p class="toc-h">{c.group}</p>
          <ul>
            {c.items.map(([id, label]) => (
              <li>
                <a class="toc-link" href={`#${id}`}>
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p class="toc-meta">{VERSION_LINE}</p>
    </nav>
  );
}

const PAGE_CSS = `
  .d-hero .split-text{padding-top:72px;padding-bottom:64px}
  .d-hero .lead{margin-top:20px}
  .d-hero .d-alt{margin-top:22px;font-size:16px;color:var(--text-3)}
  .tr{min-width:0}
  .tr-l{margin-top:22px;font-size:17px;line-height:1.45;color:var(--d-text)}
  .tr-l div{display:grid;grid-template-columns:148px minmax(0,1fr);gap:16px;padding:9px 0;border-top:1px solid rgba(244,245,242,0.22)}
  .tr-l div:first-child{border-top:0}
  .tr-l dt{color:var(--f-text-2)}

  .docs{display:grid;grid-template-columns:200px minmax(0,1fr);gap:72px;align-items:start;padding-top:64px}
  .toc{position:sticky;top:96px;display:grid;gap:26px;max-height:calc(100vh - 112px);overflow:auto}
  .toc ul{list-style:none}
  .toc-h{font-size:15px;font-weight:600;color:var(--text);margin-bottom:6px}
  .toc-link{display:block;padding:5px 0;font-size:15px;line-height:1.4;color:var(--text-3)}
  .toc-link:hover{color:var(--text);text-decoration:underline;text-underline-offset:4px}
  .toc-link[aria-current]{color:var(--text);text-decoration:underline;text-decoration-color:var(--clean);text-decoration-thickness:2px;text-underline-offset:5px}
  .toc-meta{font-size:14px;line-height:1.5;color:var(--text-4)}
  .toc-back{display:none}

  .doc-body{min-width:0}
  .doc-sec{padding-top:24px;border-top:1.5px solid var(--text);scroll-margin-top:84px}
  .doc-sec+.doc-sec{margin-top:80px}
  .doc-sec .h2{font-size:34px}
  .doc-p{margin-top:14px;max-width:66ch;font-size:17px;line-height:1.6;color:var(--text-2)}
  .doc-h3{margin-top:44px}
  .doc-h3+.doc-p{margin-top:8px}
  .doc-body :not(pre)>code{font-family:var(--mono);font-size:0.9em;overflow-wrap:anywhere}
  .doc-p>code,.terms td>code,.codes td>code{background:var(--bg-2);border-radius:3px;padding:2px 5px}
  .cb-box{margin-top:22px}
  .cb-box+.cb-box{margin-top:12px}

  .ref{width:100%;margin-top:28px;border-collapse:collapse;font-size:16px;line-height:1.5;color:var(--text-2)}
  .ref th,.ref td{padding:13px 28px 13px 0;border-bottom:1px solid var(--border);text-align:left;vertical-align:top;font-weight:400}
  .ref thead th{padding-top:0;padding-bottom:10px;font-size:15px;color:var(--text-4);border-bottom-color:var(--text)}
  .ref tbody th,.ref tfoot th{color:var(--text);font-weight:600;line-height:1.4}
  .ref tr>:last-child{padding-right:0}
  .ref .num{width:1%;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
  .ref tbody .num,.ref tfoot .num{color:var(--text);font-weight:600}
  .ref th>code{display:block;margin-top:2px;font-size:14px;font-weight:400;color:var(--text-4)}
  .doc-p+.ref,.ref+.doc-p,.add+.doc-p,.pair+.doc-p{margin-top:26px}

  .terms th[scope=col]:first-child{width:300px}
  .terms tbody th{font-weight:400}
  .terms th>code{display:inline;font-size:14px;color:var(--text)}

  .five thead th:nth-child(1){width:196px}
  .five thead th:nth-child(3){width:264px}
  .five td,.five tbody th{padding-top:18px;padding-bottom:18px}
  .trk{display:flex;gap:2px;margin-top:6px}
  .trk i{height:12px;background:#D3D5CC}
  .trk i:first-child{border-radius:3px 0 0 3px}
  .trk i:last-child{border-radius:0 3px 3px 0;min-width:4px}
  .trk-lower i:first-child,.trk-higher i:last-child{background:var(--clean)}
  .trk-t{display:flex;justify-content:space-between;gap:12px;margin-top:7px;font-size:14px;line-height:1.35;color:var(--text-4)}
  .trk-t b{font-weight:600;color:var(--text)}
  .trk-l{order:-1}

  .add-t thead th:nth-child(1){width:196px}
  .add-t thead th:nth-child(3){width:264px}
  .add-t td{font-size:15px}
  .add-t td.num{font-size:16px}
  .add-t th a,.r-t th a,.r-trial a{text-decoration:underline;text-decoration-thickness:1px;text-decoration-color:var(--border-btn);text-underline-offset:3px}
  .add-t th a:hover,.r-t th a:hover,.r-trial a:hover{text-decoration-color:var(--text)}
  .add-c{position:relative}
  .add-c i{position:absolute;top:17px;height:14px;background:#C9402E;border-radius:2px}
  .add-c::before,.add-c::after{content:'';position:absolute;top:0;bottom:0;border-left:1px solid var(--border-btn)}
  .add-c::before{left:var(--mild)}
  .add-c::after{left:var(--heavy)}
  thead .add-c::before,thead .add-c::after{top:auto;height:8px}
  .add-m,.add-h{position:absolute;bottom:10px}
  .add-m{left:var(--mild)}
  .add-h{left:var(--heavy)}
  .add-t tfoot th,.add-t tfoot td{border-bottom:0;font-size:18px;font-weight:600;color:var(--text);padding-top:16px}
  .add-t tfoot .add-c i{top:20px;background:var(--text)}

  .tiers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px;margin-top:36px}
  .tier{padding-top:14px;border-top:1px solid var(--text)}
  .tier-k{display:inline-block;width:12px;height:12px;border-radius:2px;margin-right:9px}
  .tier-r{font-size:15px;color:var(--text-4);font-variant-numeric:tabular-nums}
  .tier-p{margin-top:8px;font-size:16px;line-height:1.45;color:var(--text-2)}
  .tier-g{width:100%;margin-top:12px;border-collapse:collapse;font-size:15px;font-variant-numeric:tabular-nums}
  .tier-g th,.tier-g td{padding:6px 0;border-top:1px solid var(--border);text-align:left}
  .tier-g td{text-align:right;color:var(--text-3)}
  .tiers+.doc-p{margin-top:32px}

  .r-bar{display:flex;align-items:end;justify-content:space-between;gap:16px 32px;flex-wrap:wrap;margin-top:28px}
  .r-bar[hidden]{display:none}
  .r-tabs{display:flex;gap:26px}
  .r-tabs button{font:inherit;font-size:18px;color:var(--text-3);background:none;border:0;padding:8px 0;cursor:pointer}
  .r-tabs button:hover{color:var(--text)}
  .r-tabs [aria-selected=true]{color:var(--text);font-weight:600;text-decoration:underline;text-decoration-color:var(--clean);text-decoration-thickness:3px;text-underline-offset:8px}
  .r-find{display:flex;align-items:center;gap:12px}
  .r-find label{font-size:15px;color:var(--text-3)}
  .r-find input{width:220px;font-size:16px;color:var(--text);background:var(--panel);border:1px solid var(--border-btn);border-radius:6px;padding:9px 12px}
  .r-find input::placeholder{color:var(--text-5);opacity:1}
  .r-find input:focus-visible{outline:2px solid var(--clean);outline-offset:1px}
  .r-none{margin-top:18px;font-size:16px;color:var(--text-3)}
  .r-none:empty{display:none}
  .r-group{margin-top:36px}
  .is-tabbed .r-group{margin-top:20px}
  .is-tabbed .r-name{display:none}
  .is-tabbed.is-finding .r-name{display:block}
  .is-finding .r-intro{display:none}
  .r-group[hidden],[data-rule][hidden],.r-group [hidden]{display:none}
  .r-intro{max-width:66ch;font-size:16px;line-height:1.55;color:var(--text-3)}
  .r-t thead th:nth-child(1){width:226px}
  .r-t thead th:nth-child(3){width:38%}
  .r-t td{font-size:15px}
  .r-t td.num{font-size:17px}
  .r-t tr,.r-trial li{scroll-margin-top:92px}
  .r-t tr:target>*{background:#E6F9EE}
  .r-t tr:target>:first-child{padding-left:12px}
  .r-t tr:target>:last-child{padding-right:12px}
  .r-trial{margin-top:36px}
  .r-trial h4{font-size:16px;font-weight:600}
  .r-trial ul{list-style:none;margin-top:14px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 28px;font-size:15px;line-height:1.4}
  .r-trial li{padding:9px 0;border-top:1px solid var(--border)}
  .r-more{display:none}
  .r-trial li:target{grid-column:1/-1;background:#E6F9EE;padding:14px 12px 16px}
  .r-trial li:target>a{font-weight:600}
  .r-trial li:target .r-more{display:block;margin-top:6px}
  .r-more p{max-width:72ch;font-size:16px;line-height:1.5;color:var(--text-2)}
  .r-more code{display:block;margin-top:6px;font-size:14px !important;color:var(--text-4)}

  .aeo .aeo-g th{padding-top:28px;font-size:17px;font-weight:600;border-bottom-color:var(--border-btn)}
  .aeo tbody th{font-weight:400}
  .aeo small{display:block;margin-top:2px;font-size:14px;line-height:1.45;color:var(--text-4)}
  .aeo-id{white-space:nowrap}
  .aeo-id code{font-size:14px !important}
  .callout-green{margin-top:26px;background:#E6F9EE;color:#0A2A18;border-radius:6px;padding:16px 20px;font-size:16px;line-height:1.55}
  .pair{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:0 56px;align-items:start;margin-top:12px}
  .codes tbody th{width:72px;font-variant-numeric:tabular-nums}

  .d-end{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,560px);gap:28px 64px;align-items:center}
  .d-end .cta-manifesto{margin-top:12px}

  @media(max-width:900px){
    .d-hero .split-text{padding-top:44px;padding-bottom:40px}
    .docs{grid-template-columns:1fr;gap:44px;padding-top:36px}
    .toc{position:static;max-height:none;grid-template-columns:1fr 1fr;gap:20px 24px}
    .toc-link{padding:8px 0;font-size:16px}
    .toc-meta{grid-column:1/-1}
    .toc-back{display:block;position:sticky;bottom:16px;z-index:2;width:max-content;margin:40px 0 0 auto;padding:13px 18px;font-size:15px;font-weight:600;line-height:20px;color:var(--bg);background:var(--text);border-radius:6px}
    .d-end{grid-template-columns:minmax(0,1fr)}
  }
  @media(max-width:700px){
    .doc-sec+.doc-sec{margin-top:60px}
    .doc-sec .h2{font-size:30px}
    .tr-l div{grid-template-columns:1fr;gap:2px}
    .ref thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}
    .nums thead{position:static;display:block;width:auto;height:auto;clip:auto}
    .nums thead tr{padding:0 0 8px;border-bottom-color:var(--text)}
    .nums thead th{display:none}
    .nums thead th:first-child,.nums thead .num,.nums thead .add-c{display:block}
    .ref,.ref tbody,.ref tfoot{display:block}
    .ref tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 20px;padding:16px 0;border-bottom:1px solid var(--border)}
    .ref th,.ref td,.five td,.five tbody th,.add-t tfoot th,.add-t tfoot td{display:block;width:auto;padding:0;border:0}
    .ref tr>*{grid-column:1/-1}
    .ref tr>:first-child{grid-column:1}
    .ref .num{grid-column:2;grid-row:1}
    .terms tr{padding:13px 0}
    .five tr>:last-child{margin-top:8px}
    .add-t tr>.add-c{height:14px;margin-top:6px}
    .add-c i,.add-t tfoot .add-c i{top:0}
    .add-t thead tr>.add-c{width:auto;height:28px;margin-top:0}
    .add-m,.add-h{bottom:8px}
    .add-t thead tr{padding-bottom:0}
    .r-t tr>.r-fix{display:none}
    .r-t tr:target>.r-fix{display:block;margin-top:4px}
    .r-t tr:target{background:#E6F9EE;padding:16px 12px}
    .r-t tr:target>:first-child,.r-t tr:target>:last-child{padding:0}
    .aeo tr.aeo-g{padding:24px 0 10px}
    .aeo-id{display:none !important}
    .codes tr{grid-template-columns:56px minmax(0,1fr)}
    .codes tr>:last-child{grid-column:2}
    .tiers{grid-template-columns:minmax(0,1fr);gap:28px}
    .pair{grid-template-columns:minmax(0,1fr)}
    .r-tabs{gap:20px}
    .r-tabs button{font-size:16px}
    .r-find,.r-find input{width:100%}
    .r-find label{white-space:nowrap}
    .r-trial ul{grid-template-columns:minmax(0,1fr)}
    .r-trial li{padding:11px 0}
  }
`;

// 1. Marks the section you are reading in the table of contents.
// 2. Shows the rules of one kind at a time, and finds rules by any word in them.
// 3. A link to one rule (#rule-…) opens the kind it belongs to.
// Without the script all of it is simply on the page.
const SCRIPT = `(function(){
  var links = {};
  document.querySelectorAll('.toc-link').forEach(function (a) { links[a.hash.slice(1)] = a; });
  var secs = Array.prototype.slice.call(document.querySelectorAll('.doc-sec'));
  var waiting = false;
  function here() {
    waiting = false;
    var now = null;
    secs.forEach(function (s) { if (s.getBoundingClientRect().top < window.innerHeight * 0.3) now = s; });
    secs.forEach(function (s) {
      var a = links[s.id];
      if (!a) return;
      if (s === now) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
  }
  window.addEventListener('scroll', function () {
    if (!waiting) { waiting = true; requestAnimationFrame(here); }
  }, { passive: true });
  here();

  var box = document.getElementById('rules');
  var bar = document.getElementById('ruleBar');
  var find = document.getElementById('ruleSearch');
  var count = document.getElementById('ruleCount');
  var tabs = Array.prototype.slice.call(document.querySelectorAll('#ruleTabs button'));
  var groups = Array.prototype.slice.call(box.querySelectorAll('.r-group'));
  var open = tabs[0].getAttribute('data-for');
  function show(key) {
    open = key;
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-for') === key;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    groups.forEach(function (g) { g.hidden = g.getAttribute('data-tab') !== key; });
  }
  function search() {
    var words = find.value.toLowerCase().split(/\\s+/).filter(Boolean);
    box.classList.toggle('is-finding', words.length > 0);
    var total = 0;
    groups.forEach(function (g) {
      var hits = 0;
      g.querySelectorAll('[data-rule]').forEach(function (r) {
        var text = r.textContent.toLowerCase();
        var hit = words.every(function (w) { return text.indexOf(w) !== -1; });
        r.hidden = !hit;
        if (hit) hits++;
      });
      ['.r-t', '.r-trial'].forEach(function (part) {
        var el = g.querySelector(part);
        el.hidden = !el.querySelector('[data-rule]:not([hidden])');
      });
      total += hits;
      if (words.length) g.hidden = !hits;
    });
    if (!words.length) { count.textContent = ''; show(open); return; }
    tabs.forEach(function (t) { t.setAttribute('aria-selected', 'false'); });
    count.textContent = total
      ? total + (total === 1 ? ' rule mentions “' : ' rules mention “') + find.value.trim() + '”.'
      : 'No rule mentions “' + find.value.trim() + '”. Try a shorter word.';
  }
  function reveal() {
    var id = decodeURIComponent(location.hash.slice(1));
    if (id.indexOf('rule-') !== 0) return;
    var rule = document.getElementById(id);
    if (!rule) return;
    if (find.value) { find.value = ''; search(); }
    show(rule.closest('.r-group').getAttribute('data-tab'));
    rule.scrollIntoView();
  }
  groups.forEach(function (g) {
    g.setAttribute('role', 'tabpanel');
    g.setAttribute('aria-labelledby', 'tab-' + g.getAttribute('data-tab'));
  });
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { find.value = ''; search(); show(t.getAttribute('data-for')); });
    t.addEventListener('keydown', function (e) {
      var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      var next = tabs[(i + step + tabs.length) % tabs.length];
      next.focus();
      next.click();
    });
  });
  find.addEventListener('input', search);
  bar.hidden = false;
  box.classList.add('is-tabbed');
  show(open);
  window.addEventListener('hashchange', reveal);
  reveal();
})();`;

export async function onRequestGet({ request }) {
  const origin = new URL(request.url).origin;
  const jsonLd = jsonForScript({
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: 'How the scan works',
    description: DESCRIPTION,
    version: DEFINITIONS_VERSION,
    url: `${ORIGIN}/docs`,
    author: { '@type': 'Organization', name: 'slop-detect', url: ORIGIN },
  });

  const doc = (
    <Page
      origin={origin}
      current="/docs"
      css={PAGE_CSS}
      mainClass="doc-main"
      script={SCRIPT}
      head={
        <>
          <title>{TITLE}</title>
          <meta name="description" content={DESCRIPTION} />
          <link rel="canonical" href={`${ORIGIN}/docs`} />
          <link rel="alternate" type="text/markdown" href={`${ORIGIN}/docs.md`} />
          <meta property="og:title" content={TITLE} />
          <meta property="og:description" content={DESCRIPTION} />
          <meta property="og:url" content={`${ORIGIN}/docs`} />
          <meta property="og:image" content={`${ORIGIN}/og.png`} />
          <meta name="twitter:card" content="summary_large_image" />
          <script type="application/ld+json">{raw(jsonLd)}</script>
        </>
      }
    >
      <header class="split d-hero">
        <div class="split-text">
          <h1 class="display-page">How the scan works</h1>
          <p class="lead">{LEAD}</p>
          <p class="d-alt">
            This page is also available as{' '}
            <a class="link" href="/docs.md">
              Markdown
            </a>
            , and the rules as{' '}
            <a class="link" href="/api/patterns">
              JSON
            </a>
            .
          </p>
        </div>
        <div class="split-field">
          <Trace />
        </div>
      </header>

      <div class="wrap docs">
        <Toc />
        <div class="doc-body">
          <FiveChecks />
          <PointsAndGrades />
          <EveryRule />
          <RuleSets />
          <DesignRules />
          <AiReadability />
          <Terminal />
          <PullRequests />
          <Agents />
          <HttpApi />
          <Watch />
          <a class="toc-back" href="#contents">
            Contents
          </a>
        </div>
      </div>

      <section class="wrap sec" aria-labelledby="end-h">
        <div class="d-end">
          <div>
            <h2 class="h2" id="end-h">
              See it on your own page
            </h2>
            <p class="cta-manifesto">Empty is better than fake. Show the product.</p>
          </div>
          <ScanInput variant="hero" action={`${origin}/score`} id="docs-scan" label="Scan" />
        </div>
      </section>
    </Page>
  );

  return new Response('<!doctype html>' + doc.toString(), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=600, s-maxage=1200',
    },
  });
}
