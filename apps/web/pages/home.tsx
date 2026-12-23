/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// The home page. A static file in production, built from here with the same components
// as every other page: `bun run pages:build` writes public/index.html, and
// static-pages.test.js fails when that file is out of date.
//
// What it is for, in order: let someone scan a page, show what they will get, explain
// the number, and point developers at the other ways to run it. The behaviour is in
// home.client.js; the marked-up example comes from specimen/example.tsx.
//
// Rule names, points and counts are read from the engine, so this page can't drift
// from what a scan really does.

import { readFileSync } from 'node:fs';
import {
  AEO_CHECKS,
  COPY_PATTERNS,
  CRAFT_CHECKS,
  MCP_TOOL_NAMES,
  PATTERNS,
  SYSTEM_CHECKS,
} from '@slop-detect/core';
import { raw } from 'hono/html';
import { plainName } from '../functions/_findings.js';
import { RESULT_CSS } from '../functions/_result.js';
import { CodeBlock, MonitorCard, Page, ScanInput, ScoreHistogram } from '../functions/_ui.js';
import {
  EXAMPLE_CSS,
  ExampleFinding,
  HeroExample,
  example,
  examplePrompt,
} from '../specimen/example.js';
import { homeJsonLd } from './home.jsonld.js';

export const SITE = 'https://slop-detect.com';
const GITHUB = 'https://github.com/ravidsrk/slop-detect';
const TITLE = 'Slop Detector: does your landing page look like everyone else’s?';
const DESCRIPTION =
  'Paste a URL and see which AI-template design habits your landing page repeats, where they are and how to fix them. A 0 to 100 score, measured in a real browser. Free and open source.';

const CLIENT = readFileSync(new URL('./home.client.js', import.meta.url), 'utf8');
const { version } = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
);

// ── the scan form ────────────────────────────────────────────────────────────

const SAMPLES = ['linear.app', 'bolt.new', 'news.ycombinator.com'];

const RULE_SETS = [
  ['full', 'Every rule'],
  ['strict', 'Only the heaviest rules'],
  ['marketing', 'What a marketer can change'],
  ['minimal', 'Only fonts, purple and gradient text'],
  ['editorial', 'A magazine or publication'],
  ['devtool', 'A developer tool or its docs'],
];

function Option({
  id,
  name,
  children,
  checked = false,
}: {
  id: string;
  name: string;
  children: any;
  checked?: boolean;
}) {
  return (
    <label class="opt" for={id}>
      <input type="checkbox" id={id} checked={checked} />
      <span>
        <b>{name}</b>
        {children}
      </span>
    </label>
  );
}

function ScanForm() {
  return (
    <>
      <ScanInput id="url" formId="form" buttonId="go" describedBy="status" />
      <p class="scan-msg" id="status" role="alert" />
      <p class="hero-reassure">Free, no sign-up. A scan takes about 10 seconds.</p>
      <details class="hero-adv">
        <summary class="hero-adv-sum">Scan options</summary>
        <fieldset class="opts">
          <legend>Also check</legend>
          <Option id="optCopy" name="Writing" checked>
            Stock phrases and filler in the text
          </Option>
          <Option id="optCraft" name="Usability basics" checked>
            Phone layout, focus outlines, readable labels
          </Option>
          <Option id="optSystem" name="The site's own DESIGN.md">
            Does the page follow the rules it declares?
          </Option>
          <Option id="optAeo" name="AI readability">
            Can search and AI crawlers read the page?
          </Option>
          <Option id="optPrivate" name="Keep it private">
            We save nothing, so there is no link to share
          </Option>
        </fieldset>
        <p class="opt-set">
          <label for="optPreset">Judge it as</label>
          <select id="optPreset">
            {RULE_SETS.map(([value, label]) => (
              <option value={value}>{label}</option>
            ))}
          </select>
        </p>
      </details>
      <p class="examples">
        Or try{' '}
        {SAMPLES.map((domain, i) => (
          <>
            {i ? (i === SAMPLES.length - 1 ? ' or ' : ', ') : ''}
            <button type="button" data-url={domain}>
              {domain}
            </button>
          </>
        ))}
      </p>
    </>
  );
}

// ── while a scan runs ────────────────────────────────────────────────────────

// The blocks of a page nobody has looked at yet, in percent of the sheet. The frame
// visits the ones marked true.
const BLOCKS: [number, number, number, number, boolean?][] = [
  [4.4, 3.6, 11, 2.6],
  [64, 3.6, 31.6, 2.6, true],
  [4.4, 15, 42, 6.4, true],
  [4.4, 23.4, 35, 6.4],
  [4.4, 34.6, 40, 2.2],
  [4.4, 38.6, 36, 2.2],
  [4.4, 45.4, 15, 5.8, true],
  [54, 14, 41.6, 40, true],
  [4.4, 63, 28.6, 23, true],
  [35.7, 63, 28.6, 23],
  [67, 63, 28.6, 23, true],
  [4.4, 92.6, 91.2, 3],
];

function WaitingText() {
  return (
    <div class="hero-wait" id="waiting">
      <p class="rh-dom" id="waitName" tabindex={-1} />
      <p class="wait-line" id="waitLine" role="status" />
      <p class="rh-scanned">
        <span id="waitSec">0 seconds</span> so far. Most scans take about 10.
      </p>
      <p class="bs-actions">
        <button class="btn btn-outline" type="button" id="waitStop">
          Stop
        </button>
      </p>
    </div>
  );
}

function WaitingSheet() {
  return (
    <div class="hero-wait" aria-hidden="true">
      <div class="pic wait-sheet" id="waitSheet">
        {BLOCKS.map(([x, y, w, h, stop]) => (
          <i
            style={`left:${x}%;top:${y}%;width:${w}%;height:${h}%`}
            data-stop={stop ? '' : undefined}
          />
        ))}
        <div class="wait-frame" id="waitFrame">
          <b />
          <b />
          <b />
          <b />
        </div>
      </div>
      <p class="pic-cap">Your page will appear here, with everything we find marked on it.</p>
    </div>
  );
}

// ── the score ────────────────────────────────────────────────────────────────

const GROUPS: Record<string, string> = {
  fonts: 'Type',
  css: 'Effects',
  colors: 'Color',
  images: 'Imagery',
  layout: 'Layout',
};
// Three columns of about the same length.
const COLUMNS = [['fonts', 'css'], ['colors', 'images'], ['layout']];

// The habits in one group that cost points, dearest first.
const priced = (group: string) =>
  (PATTERNS as any[])
    .filter((p) => p.category === group && p.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .map((p) => ({ name: plainName(p), points: p.weight }));

export const PRICES = COLUMNS.flat().map((key) => ({ group: GROUPS[key], habits: priced(key) }));
export const ON_TRIAL = PATTERNS.length - PRICES.flatMap((g) => g.habits).length;

// Every habit that costs points, like a price list.
function PriceList() {
  return (
    <div class="prices">
      {COLUMNS.map((column) => (
        <div>
          {column.map((key) => (
            <table class="price">
              <caption>{GROUPS[key]}</caption>
              <tbody>
                {priced(key).map((h) => (
                  <tr>
                    <th scope="row">{h.name}</th>
                    <td>{h.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
      ))}
    </div>
  );
}

function ScoreSection() {
  return (
    <section class="wrap sec" aria-labelledby="score-h">
      <div class="score-top">
        <div>
          <h2 class="h2" id="score-h">
            You can add up the score yourself
          </h2>
          <p class="sec-p">
            Every habit costs a fixed number of points, listed below. The score is their sum, up to
            100, so the same page always gets the same number. 0 to 9 is Clean, 10 to 27 is Mild,
            and 28 or more is Heavy.
          </p>
          <p class="sec-p">
            It can't tell you who built a page or whether it sells. The points are our own judgment
            and still an{' '}
            <a class="link" href={`${GITHUB}/blob/main/CALIBRATION.md`}>
              uncalibrated beta
            </a>
            . We scan this site with the same rules:{' '}
            <a class="link" href="/self-scan.json">
              read our latest result
            </a>
            .
          </p>
        </div>
        <figure class="spread" id="spread">
          <ScoreHistogram bins={new Array(10).fill(0)} binSize={10} />
          <figcaption id="spreadText">
            Lower is better.{' '}
            <a class="link" href="/leaderboard">
              See how well-known sites do
            </a>
            .
          </figcaption>
        </figure>
      </div>
      <h3 class="h3 prices-h">What costs points</h3>
      <PriceList />
      <p class="prices-end">
        {ON_TRIAL} more rules are on trial. They show up in a result but cost nothing until we have
        measured them.{' '}
        <a class="link" href="/docs#axes">
          Read how each rule works
        </a>
        .<span id="hubStats" hidden />
      </p>
    </section>
  );
}

// ── the other checks ─────────────────────────────────────────────────────────

export const CHECKS = [
  {
    name: 'Writing',
    what: 'Buzzwords, stock phrases, leftover placeholder text and anything pasted straight from a chatbot.',
    rules: COPY_PATTERNS.length,
    better: 'Lower is better',
    on: 'In every scan',
  },
  {
    name: 'Usability basics',
    what: 'Text you can read, focus you can see, buttons that do something, a layout that fits a phone.',
    rules: CRAFT_CHECKS.length,
    better: 'Higher is better',
    on: 'In every scan',
  },
  {
    name: 'Your own design rules',
    what: 'Publish a DESIGN.md and we compare the page with the fonts, colors, corners and spacing you declared.',
    rules: SYSTEM_CHECKS.length,
    better: 'Higher is better',
    on: 'When you ask for it',
  },
  {
    name: 'AI readability',
    what: 'Whether ChatGPT, Claude, Perplexity and search engines can fetch and read the page without running its scripts.',
    rules: AEO_CHECKS.length,
    better: 'Higher is better',
    on: 'When you ask for it',
  },
];

function OtherChecks() {
  return (
    <section class="wrap sec" aria-labelledby="checks-h">
      <h2 class="h2" id="checks-h">
        Four more checks, kept apart from the score
      </h2>
      <table class="checks">
        <thead>
          <tr>
            <th scope="col">Check</th>
            <th scope="col">What it looks for</th>
            <th scope="col">Rules</th>
            <th scope="col">Result, 0 to 100</th>
            <th scope="col">Runs</th>
          </tr>
        </thead>
        <tbody>
          {CHECKS.map((c) => (
            <tr>
              <th scope="row">{c.name}</th>
              <td>
                {c.what}
                <span class="checks-short">
                  {c.rules} rules. {c.better}. {c.on}.
                </span>
              </td>
              <td>{c.rules}</td>
              <td>{c.better}</td>
              <td>{c.on}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ── other ways to run it ─────────────────────────────────────────────────────

const mcpConfig = JSON.stringify(
  {
    mcpServers: {
      'slop-detect': {
        command: 'npx',
        args: ['-y', '-p', 'slop-detect', '-p', 'slop-detect-mcp', 'slop-detect-mcp', '--local'],
      },
    },
  },
  null,
  2
);

export const TOOLS = [
  {
    id: 'terminal',
    tab: 'Terminal',
    lang: 'bash',
    text: 'Scan a live page, or the one you are working on. It runs a browser on your own machine and downloads one (about 150 MB) the first time.',
    code: `# A live page
npx slop-detect https://your-site.com

# Your local build: every check, and a comparison with last time
npx slop-detect verify http://localhost:3000`,
    more: ['/docs#ci', 'Terminal commands'],
  },
  {
    id: 'pulls',
    tab: 'Pull requests',
    lang: 'yaml',
    text: 'A GitHub Action scans the preview, comments with the result and fails the check when the page is Heavy.',
    code: `- uses: ravidsrk/slop-detect@v${version}
  with:
    url: \${{ steps.preview.outputs.url }}
    fail-on: heavy`,
    more: ['/docs#ci', 'Setting up the Action'],
  },
  {
    id: 'agents',
    tab: 'Coding agents',
    lang: 'json',
    text: `Add this to Claude Code, Cursor or Windsurf. Your agent can then scan its own work with ${MCP_TOOL_NAMES.length} tools: ${MCP_TOOL_NAMES.join(', ')}.`,
    code: mcpConfig,
    more: ['/docs#api', 'What each tool does'],
  },
  {
    id: 'design-md',
    tab: 'DESIGN.md',
    lang: 'bash',
    text: 'Write down the fonts, colors and corners you chose on purpose. They stop costing points, and the check fails when a page drifts from them.',
    code: `# Draft one from a page you like
npx slop-detect https://your-site.com --init-design-md > DESIGN.md

# Fail when the page no longer matches it
npx slop-detect https://your-site.com --design-md ./DESIGN.md --fail-on drift`,
    more: ['/docs#system', 'How the comparison works'],
  },
];

// Four panels one under the other. The script turns them into tabs.
function Tools() {
  return (
    <section class="wrap sec" aria-labelledby="tools-h">
      <div class="tools" id="tools">
        <div>
          <h2 class="h2" id="tools-h">
            Run it before you publish
          </h2>
          <p class="sec-p">
            The same rules work outside this page. They are open source under the MIT license.
          </p>
          <div class="tabs" id="tabs" hidden>
            {TOOLS.map((t) => (
              <button type="button" id={`tab-${t.id}`} data-tab={`tool-${t.id}`}>
                {t.tab}
              </button>
            ))}
          </div>
        </div>
        <div>
          {TOOLS.map((t) => (
            <div class="tool" id={`tool-${t.id}`}>
              <h3 class="h3">{t.tab}</h3>
              <CodeBlock code={t.code} label={`${t.tab} example`} copy />
              <p class="tool-p">
                {t.text}{' '}
                <a class="link" href={t.more[0]}>
                  {t.more[1]}
                </a>
                .
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────

// Runs before the first paint. A scan box on another page sends people here with a note
// that a scan was asked for; without this they would see the form for a moment first.
const EARLY = `(function(){var c=document.documentElement.classList;c.add('js');try{var n=JSON.parse(sessionStorage.getItem('slop:scan')||'null');if(n&&n.url===new URLSearchParams(location.search).get('url')&&Date.now()-n.at<15000)c.add('is-scanning');}catch(_){}})();`;

export function Home() {
  const { before } = example;
  return (
    <Page
      current="/"
      css={RESULT_CSS + EXAMPLE_CSS + HOME_CSS}
      script={CLIENT}
      head={
        <>
          <title>{TITLE}</title>
          <meta name="description" content={DESCRIPTION} />
          <link rel="canonical" href={`${SITE}/`} />
          <meta property="og:title" content={TITLE} />
          <meta property="og:description" content={DESCRIPTION} />
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content="Slop Detector" />
          <meta property="og:image" content={`${SITE}/og.png`} />
          <meta property="og:url" content={SITE} />
          <meta name="twitter:card" content="summary_large_image" />
          <meta name="twitter:title" content={TITLE} />
          <meta name="twitter:description" content={DESCRIPTION} />
          <link rel="alternate" type="text/markdown" href="/index.md" title="Markdown version" />
          <link rel="icon" type="image/png" href="/favicon.png" />
          <link rel="apple-touch-icon" href="/favicon.png" />
          <script type="application/ld+json">
            {raw(homeJsonLd({ site: SITE, title: TITLE }))}
          </script>
          <script
            src="https://challenges.cloudflare.com/turnstile/v0/api.js"
            async
            defer
            onerror="window.__noTurnstile=true"
          />
          <script>{raw(EARLY)}</script>
        </>
      }
    >
      <section class="split hero" id="hero">
        <div class="split-text">
          <div class="hero-idle">
            <h1 class="display-hero">Does your landing page look like everyone else’s?</h1>
            <p class="lead">
              Paste a URL. Slop Detector opens the page in a real browser, marks the design habits
              that page builders repeat, and tells you how to fix each one.
            </p>
            <ScanForm />
          </div>
          <WaitingText />
          <div id="turnstile-host" />
        </div>
        <div class="split-field">
          <div class="hero-idle">
            <HeroExample />
          </div>
          <WaitingSheet />
        </div>
      </section>

      <div id="result" />

      <div class="home-more" id="more">
        <section class="wrap sec" aria-labelledby="back-h">
          <h2 class="h2" id="back-h">
            Every finding shows the place, the reason and the fix
          </h2>
          <p class="sec-p">
            Here is one of the {before.habits} from the page above, as your own result will show it.
          </p>
          <ExampleFinding rule="gradient_text" />
          <div class="prompt">
            <CodeBlock code={examplePrompt('gradient_text')} label="Part of a fix prompt" wrap />
            <div>
              <h3 class="prompt-h">Then hand the list to your coding tool</h3>
              <p class="sec-p">
                A result ends with one prompt that covers every finding. This is its part about that
                headline. Paste the prompt into Claude, Cursor, v0 or whatever you built the page
                with, then scan again to see the score drop.
              </p>
              <p class="sec-p">
                The next change can bring a habit back.{' '}
                <a class="link" href="#monitor">
                  Join the waitlist
                </a>{' '}
                to get an email when it does.
              </p>
            </div>
          </div>
        </section>

        <ScoreSection />
        <OtherChecks />
        <Tools />
      </div>

      <div class="wrap sec" id="watch">
        <MonitorCard />
      </div>
    </Page>
  );
}

const HOME_CSS = `
  /* the page shows the form, a running scan or a result; see home.client.js */
  .hero-wait,#result,.is-scanning .hero-idle,.has-result .hero,.has-result .home-more{display:none}
  .is-scanning .hero-wait,.has-result #result{display:block}
  .is-scanning .home-more,.is-scanning #watch{visibility:hidden}

  .hero .split-text{padding-top:72px;padding-bottom:72px}
  .hero .split-field{align-content:start;padding-top:56px;padding-bottom:48px}
  .hero .lead{margin-top:22px}
  .hero .scan{margin-top:30px}
  .scan-msg{margin-top:14px;font-size:16px;line-height:1.5;color:var(--heavy-text)}
  .scan-msg:empty{display:none}
  .scan-msg b{display:block;font-weight:600}
  .scan-msg code{font-family:var(--mono);font-size:14px;overflow-wrap:anywhere}
  .scan:has([aria-invalid=true]){border-color:var(--heavy)}
  .is-http .scan-prefix{display:none}
  .is-http .scan-input{padding-left:16px}
  .hero-reassure{margin-top:14px;font-size:15px;color:var(--text-4)}
  .hero-adv{margin-top:18px;font-size:16px}
  .hero-adv-sum{display:inline-flex;align-items:center;gap:9px;cursor:pointer;font-weight:600;padding:4px 0;list-style:none}
  .hero-adv-sum::-webkit-details-marker{display:none}
  .hero-adv-sum::after{content:'';width:8px;height:8px;border:solid var(--text);border-width:0 2px 2px 0;transform:translateY(-2px) rotate(45deg)}
  .hero-adv[open] .hero-adv-sum::after{transform:translateY(2px) rotate(-135deg)}
  .hero-adv-sum:hover{color:var(--clean-text)}
  .opts{margin-top:14px;border:0;display:grid;gap:14px}
  .opts legend{font-size:15px;color:var(--text-4);margin-bottom:12px}
  .opt{display:grid;grid-template-columns:20px minmax(0,1fr);gap:12px;cursor:pointer;line-height:1.4}
  .opt input{width:20px;height:20px;margin-top:1px;accent-color:var(--clean-text)}
  .opt b{display:block;font-weight:600}
  .opt span{font-size:15px;color:var(--text-4)}
  .opt b{font-size:16px;color:var(--text)}
  .opt-set{margin-top:20px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
  .opt-set label{font-weight:600}
  .opt-set select{flex:1;min-width:0;font:inherit;font-size:16px;color:var(--text);background:var(--panel);border:1px solid var(--border-btn);border-radius:6px;padding:10px 12px}
  .examples{margin-top:18px;font-size:16px;color:var(--text-4)}
  .examples button{font:inherit;color:var(--text);background:none;border:0;cursor:pointer;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;padding:4px 0}
  .examples button:hover{color:var(--clean-text);text-decoration-thickness:2px}
  #turnstile-host:not(:empty){margin-top:18px}

  .is-scanning .hero{min-height:calc(100vh - 65px)}
  .wait-line{margin-top:26px;min-height:1.4em;font-size:20px;line-height:1.4;font-weight:600}
  #waitName{min-height:1.06em}
  #waitName:focus{outline:none}
  .wait-sheet{aspect-ratio:${example.views.desktop.width}/${example.views.desktop.height}}
  .wait-sheet i{position:absolute;background:#E4E6DF;border-radius:3px}
  .wait-frame{position:absolute;left:3%;top:13%;width:45%;height:10.4%;transition:left 420ms cubic-bezier(0.3,0,0.2,1),top 420ms cubic-bezier(0.3,0,0.2,1),width 420ms cubic-bezier(0.3,0,0.2,1),height 420ms cubic-bezier(0.3,0,0.2,1)}
  .wait-frame b{position:absolute;width:22px;height:22px;max-width:40%;max-height:40%;border:solid var(--heavy);border-width:3px 0 0 3px;top:0;left:0}
  .wait-frame b:nth-child(2){left:auto;right:0;border-width:3px 3px 0 0}
  .wait-frame b:nth-child(3){top:auto;bottom:0;left:auto;right:0;border-width:0 3px 3px 0}
  .wait-frame b:nth-child(4){top:auto;bottom:0;border-width:0 0 3px 3px}

  .home-more .sec:last-child{padding-bottom:0}
  .home-more .f{padding:36px 0 0;border-top:0}
  .prompt{margin-top:72px;display:grid;grid-template-columns:minmax(0,620px) minmax(0,1fr);gap:32px 64px;align-items:center}
  .prompt .cb code{font-size:13px;line-height:1.65}
  .prompt-h{font-family:var(--serif);font-weight:500;font-size:30px;line-height:1.16;letter-spacing:-0.015em}

  .score-top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,560px);gap:32px 64px;align-items:end}
  .spread figcaption{margin-top:14px;font-size:15px;line-height:1.5;color:var(--text-4)}
  .spread .hist-bars{height:0;transition:height 500ms cubic-bezier(0.3,0,0.2,1)}
  .spread.is-in .hist-bars{height:150px}
  .spread .hist-bars i{transition:height 500ms cubic-bezier(0.3,0,0.2,1)}
  .prices-h{margin-top:56px;padding-bottom:12px;border-bottom:1.5px solid var(--text)}
  .prices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 56px;align-items:start}
  .price{width:100%;border-collapse:collapse;font-size:16px;font-variant-numeric:tabular-nums}
  .price caption{text-align:left;font-size:15px;color:var(--text-4);padding:22px 0 4px}
  .price th,.price td{padding:9px 0;border-bottom:1px solid var(--border);text-align:left;font-weight:400;line-height:1.35}
  .price td{width:32px;text-align:right;font-weight:600}
  .prices-end{margin-top:28px;max-width:72ch;font-size:16px;color:var(--text-3)}

  .checks{width:100%;margin-top:32px;border-collapse:collapse;font-size:16px;font-variant-numeric:tabular-nums}
  .checks th,.checks td{padding:20px 32px 20px 0;border-bottom:1px solid var(--border);text-align:left;vertical-align:top;line-height:1.5}
  .checks thead th{padding:0 32px 12px 0;font-size:15px;font-weight:400;color:var(--text-4);border-bottom:1.5px solid var(--text);white-space:nowrap}
  .checks tbody th{width:230px;font-size:18px;font-weight:600;line-height:1.35}
  .checks td{color:var(--text-2)}
  .checks td:nth-child(n+3){white-space:nowrap}
  .checks tr>:last-child{padding-right:0}
  .checks-short{display:none}

  .tools{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,680px);gap:32px 64px;align-items:start}
  .tabs{margin-top:28px;display:grid}
  .tabs[hidden]{display:none}
  .tabs button{font:inherit;font-size:18px;text-align:left;color:var(--text-3);background:none;border:0;border-top:1px solid var(--border);padding:13px 0;cursor:pointer}
  .tabs button:last-child{border-bottom:1px solid var(--border)}
  .tabs button:hover{color:var(--text)}
  .tabs [aria-selected=true]{color:var(--text);font-weight:600;text-decoration:underline;text-decoration-color:var(--clean);text-decoration-thickness:3px;text-underline-offset:6px}
  .tool+.tool{margin-top:44px}
  .tool .cb-box{margin-top:14px}
  .tool-p{margin-top:16px;font-size:16px;line-height:1.6;color:var(--text-2);overflow-wrap:anywhere}
  .is-tabbed .tool{margin:0}
  .is-tabbed .tool>.h3{display:none}
  .is-tabbed .tool .cb-box{margin-top:0}
  .is-tabbed .tool .cb{min-height:236px}
  .is-tabbed .tool[hidden]{display:none}

  @media(max-width:1000px){
    .prompt,.score-top,.tools{grid-template-columns:minmax(0,1fr)}
    .prompt>:last-child{order:-1}
    .prices{gap:0 32px}
    .tabs:not([hidden]){display:flex;flex-wrap:wrap;gap:0 24px;border-bottom:1px solid var(--border)}
    .tabs button,.tabs button:last-child{border:0;font-size:16px;padding:10px 0}
    .is-tabbed .tool .cb{min-height:0}
  }
  @media(max-width:900px){
    .hero .split-text{padding-top:40px;padding-bottom:40px}
    .hero .split-field{padding-top:28px;padding-bottom:28px}
    .is-scanning .hero{min-height:0}
  }
  @media(max-width:800px){
    .checks thead,.checks td:nth-child(n+3){display:none}
    .checks,.checks tbody,.checks tr,.checks tbody th,.checks td{display:block;width:auto;border:0;padding:0}
    .checks tr{padding:20px 0;border-top:1px solid var(--border)}
    .checks td{margin-top:4px}
    .checks-short{display:block;margin-top:6px;font-size:15px;color:var(--text-4)}
  }
  @media(max-width:640px){
    .home-more .f{padding-top:26px}
    .prompt{margin-top:52px}
    .prices{grid-template-columns:minmax(0,1fr)}
    .prices-h{margin-top:40px}
    .price th,.price td{padding:7px 0}
    .tabs:not([hidden]){display:grid;grid-template-columns:1fr 1fr;gap:0 20px;border-bottom:0}
    .tabs button,.tabs button:last-child{border-top:1px solid var(--border);padding:12px 0}
  }
`;

export const renderHome = (): string => `<!doctype html>\n${(<Home />).toString()}`;
