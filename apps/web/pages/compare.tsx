/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// /compare: scan two pages and see them next to each other. A static file in production,
// built from here by `bun run pages:build`.
//
// The form scans both pages and opens /compare/<scan>/<scan>, which is drawn by the same
// components as the example on this page. The behaviour is in compare.client.js. Below the
// form: how the tool differs from the ones it gets mistaken for.

import { readFileSync } from 'node:fs';
import { raw } from 'hono/html';
import { COMPARE_CSS, PairPictures, PairScale } from '../functions/_compare.js';
import { RESULT_CSS } from '../functions/_result.js';
import { Page } from '../functions/_ui.js';
import { ExampleSheets, examplePair, exampleSheets } from '../specimen/example.js';
import { SCAN_CLIENT, SCAN_CSS, TurnstileTag, WaitSheet } from './scan.js';

const CLIENT = SCAN_CLIENT + readFileSync(new URL('./compare.client.js', import.meta.url), 'utf8');
const TITLE = 'Compare two landing pages: which one looks more like a template?';
const DESCRIPTION =
  'Paste two URLs. Slop Detector opens both in a real browser, marks the design habits each one repeats and puts them on one scale from 0 to 100. Free, no sign-up.';

// ── the form ─────────────────────────────────────────────────────────────────

const EXAMPLE = ['bolt.new', 'cal.com'];

function Field({ side, label, hint }: { side: 'A' | 'B'; label: string; hint: string }) {
  const id = `cmp${side}`;
  return (
    <>
      <label class={`cmp-l cmp-l${side}`} for={id}>
        {label}
      </label>
      <div class={`scan cmp-f${side}`}>
        <span class="scan-prefix" aria-hidden="true">
          https://
        </span>
        <input
          id={id}
          class="scan-input"
          name={side.toLowerCase()}
          type="text"
          placeholder={hint}
          list="corpusDomains"
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck={false}
          inputmode="url"
          aria-describedby={`card${side}`}
          required
        />
      </div>
      <p class={`cmp-c cmp-c${side}`} id={`card${side}`} aria-live="polite" />
    </>
  );
}

function CompareForm() {
  return (
    <>
      <form class="cmp-form" id="cmpForm" action="/compare" method="get">
        <Field side="A" label="Your page" hint="yourdomain.com" />
        <Field side="B" label="Compare it with" hint="competitor.com" />
        <button class="btn btn-primary" type="submit" id="cmpGo">
          Compare
        </button>
        <datalist id="corpusDomains" />
      </form>
      <p class="cmp-sum" id="cmpDeltaSummary" role="status" />
      <p class="cmp-fine">
        Free, no sign-up, about 15 seconds. We save both results like any other scan, so the
        comparison gets a link you can share.
      </p>
      <p class="examples">
        Or try{' '}
        <button type="button" data-a={EXAMPLE[0]} data-b={EXAMPLE[1]}>
          {EXAMPLE.join(' and ')}
        </button>
      </p>
    </>
  );
}

// ── while both scans run ─────────────────────────────────────────────────────

function WaitingText() {
  return (
    <div class="cmp-wait">
      <p class="display-page" id="waitName" tabindex={-1} />
      <p class="wait-line" id="waitLine" role="status" />
      <p class="cmp-fine">
        <span id="waitSec">0 seconds</span> so far. Most comparisons take about 15.
      </p>
      <p class="cmp-stop">
        <button class="btn btn-outline" type="button" id="waitStop">
          Stop
        </button>
      </p>
    </div>
  );
}

function WaitingSheets() {
  return (
    <div class="cmp-wait">
      <div class="pair">
        {[0, 1].map((i) => (
          <div id={`wait${i}`}>
            <div class="pair-h">
              <p class="pair-n" id={`waitOf${i}`} />
              <p id={`waitAt${i}`} role="status" />
            </div>
            <WaitSheet />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── the example ──────────────────────────────────────────────────────────────

function Example() {
  const pair = examplePair();
  return (
    <div class="cmp-idle">
      <ExampleSheets />
      <h2 class="cmp-eh">An example: one product, designed twice</h2>
      <PairPictures {...pair} sheets={exampleSheets} link={false} as="h3" />
      <PairScale {...pair} />
    </div>
  );
}

// ── next to other tools ──────────────────────────────────────────────────────

export const OTHERS = ['AI detectors', 'Lighthouse and axe'];
export const ROWS: [string, string, string, string][] = [
  [
    'The question it answers',
    'Does this page look like every other template?',
    'Did a model make this?',
    'Is this page fast, accessible and easy to find?',
  ],
  [
    'What comes back',
    'Points for each habit, added up to a score from 0 to 100',
    'A probability',
    'Scores and a list of failed checks',
  ],
  [
    'Same page, same answer',
    'Yes. When a rule changes, the version number does too',
    'Until the model is trained again',
    'Mostly. Speed varies from run to run',
  ],
  ['Rules you can read', 'Every rule and its points', 'None', 'Every check is documented'],
  [
    'Can AI crawlers read the page?',
    'Tells you, as a separate check',
    'Does not look',
    'Partly, with its search checks',
  ],
  ['Price', 'Free, open source (MIT)', 'Often paid, usually closed', 'Free, open source'],
];

export const KREBS = 'https://www.adriankrebs.ch/blog/design-slop/';
export const MENG_TO = 'https://x.com/MengTo/status/2058893181740359863';

function OtherTools() {
  return (
    <section class="wrap sec" aria-labelledby="tools-h">
      <h2 class="h2" id="tools-h">
        How it differs from other tools
      </h2>
      <p class="sec-p">
        People often take Slop Detector for an AI detector. It answers a different question, and the
        three work well next to each other.
      </p>
      <table class="vs">
        <thead>
          <tr>
            <td />
            <th scope="col">Slop Detector</th>
            {OTHERS.map((name) => (
              <th scope="col">{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map(([what, ...cells]) => (
            <tr>
              <th scope="row">{what}</th>
              {cells.map((text, i) => (
                <td>
                  <span class="vs-of">
                    {['Slop Detector', 'AI detectors', 'Lighthouse, axe'][i]}
                  </span>
                  {text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div class="vs-notes">
        <div>
          <h3 class="h3">What fixed rules are good for</h3>
          <p class="sec-p">
            You can fail a build on the score and know the bar stays where it is. You can compare
            this year's page with last year's. And you can argue with any point, because it names
            the rule that put it there.
          </p>
          <p class="sec-p">
            A high score says that a page repeats many habits of ready-made templates. Who or what
            made it stays an open question.
          </p>
        </div>
        <div>
          <h3 class="h3">Where the rules come from</h3>
          <p class="sec-p">
            The first ones come from{' '}
            <a class="link" href={KREBS} rel="noopener">
              Adrian Krebs
            </a>
            , who checked 1,590 Show HN pages for 16 such patterns in April 2026, and from{' '}
            <a class="link" href={MENG_TO} rel="noopener">
              Meng To's notes
            </a>{' '}
            on template design. We have added to them since.
          </p>
          <p class="sec-p">
            The points are our own judgment and still an{' '}
            <a
              class="link"
              href="https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md"
              rel="noopener"
            >
              uncalibrated beta
            </a>
            .{' '}
            <a class="link" href="/docs#rules">
              Read every rule
            </a>
            .
          </p>
        </div>
      </div>
    </section>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────

const jsonLd = (site: string) =>
  JSON.stringify(
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: TITLE,
      description: DESCRIPTION,
      about: { '@id': `${site}/#app` },
      author: {
        '@type': 'Person',
        name: 'Ravindra Kumar',
        url: 'https://github.com/ravidsrk',
      },
      publisher: { '@type': 'Organization', name: 'Slop Detector', url: site },
      mainEntityOfPage: `${site}/compare`,
      inLanguage: 'en',
    },
    null,
    2
  );

// "Scan both again" leaves a note before it comes here; show the waiting state from the
// first paint instead of flashing the form.
const EARLY = `(function(){try{var n=JSON.parse(sessionStorage.getItem('slop:scan')||'null'),q=new URLSearchParams(location.search);if(n&&q.get('a')&&n.url===q.get('a')+' '+q.get('b')&&Date.now()-n.at<15000)document.documentElement.classList.add('is-scanning');}catch(_){}})();`;

export function renderCompare(site: string): string {
  const node = (
    <Page
      current="/compare"
      css={RESULT_CSS + COMPARE_CSS + SCAN_CSS + PAGE_CSS}
      script={CLIENT}
      head={
        <>
          <title>{TITLE}</title>
          <meta name="description" content={DESCRIPTION} />
          <link rel="canonical" href={`${site}/compare`} />
          <link
            rel="alternate"
            type="text/markdown"
            href="/compare/index.md"
            title="Markdown version"
          />
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content="Slop Detector" />
          <meta property="og:title" content={TITLE} />
          <meta property="og:description" content={DESCRIPTION} />
          <meta property="og:url" content={`${site}/compare`} />
          <meta property="og:image" content={`${site}/og.png`} />
          <meta name="twitter:card" content="summary_large_image" />
          <script type="application/ld+json">{raw(jsonLd(site))}</script>
          <TurnstileTag />
          <script>{raw(EARLY)}</script>
        </>
      }
    >
      <section class="wrap cmp-top">
        <div class="cmp-idle">
          <h1 class="display-page">Compare two pages</h1>
          <p class="lead">
            We open both in a real browser, mark the template habits each one repeats, and put them
            on one scale. Lower is better.
          </p>
          <CompareForm />
        </div>
        <WaitingText />
        <div id="turnstile-host" />
      </section>

      <div class="field-band">
        <div class="wrap">
          <Example />
          <WaitingSheets />
        </div>
      </div>

      <div class="cmp-more">
        <OtherTools />
      </div>
    </Page>
  );
  return '<!doctype html>' + node.toString();
}

const PAGE_CSS = `
  .cmp-wait,.is-scanning .cmp-idle{display:none}
  .is-scanning .cmp-wait{display:block}
  .is-scanning .cmp-more{visibility:hidden}

  .cmp-top{padding-top:56px;padding-bottom:48px}
  .cmp-top .lead{margin-top:16px}
  .cmp-form{margin-top:32px;display:grid;grid-template:'la lb .' auto 'fa fb go' auto 'ca cb .' auto / minmax(0,1fr) minmax(0,1fr) auto;column-gap:16px}
  .cmp-l{font-size:15px;font-weight:600;padding-bottom:8px}
  .cmp-lA{grid-area:la}
  .cmp-lB{grid-area:lb}
  .cmp-fA{grid-area:fa}
  .cmp-fB{grid-area:fb}
  .cmp-cA{grid-area:ca}
  .cmp-cB{grid-area:cb}
  .cmp-form .btn{grid-area:go;min-width:136px}
  .cmp-c{font-size:15px;line-height:1.5;color:var(--text-3)}
  .cmp-c:not(:empty){padding-top:10px}
  .cmp-bad{color:var(--heavy-text)}
  .cmp-bad b{font-weight:600}
  .arena-num{font-weight:600;color:var(--text)}
  .cmp-sum{margin-top:12px;font-size:16px;color:var(--text-2)}
  .cmp-sum:empty{display:none}
  .cmp-fine{margin-top:18px;font-size:15px;color:var(--text-4)}
  .cmp-top .examples{margin-top:8px}
  .cmp-stop{margin-top:28px}
  .is-done .wait-frame{display:none}
  #wait1 .wait-frame{animation-delay:-3s}

  .cmp-eh{font-family:var(--serif);font-weight:500;font-size:28px;line-height:1.2;color:var(--d-text);margin-bottom:30px}
  .field-band .ps{margin-top:44px}

  .vs{width:100%;margin-top:36px;border-collapse:collapse;table-layout:fixed;font-size:16px;line-height:1.5}
  .vs th,.vs td{padding:18px 28px 18px 0;border-bottom:1px solid var(--border);text-align:left;vertical-align:top;font-weight:400}
  .vs tr>:last-child{padding-right:0}
  .vs thead th,.vs thead td{padding-top:0;padding-bottom:12px;border-bottom:1.5px solid var(--text)}
  .vs thead th{font-size:18px;font-weight:600}
  .vs tbody th{color:var(--text-4)}
  .vs td:nth-child(2){font-weight:600;color:var(--text)}
  .vs-of{display:none}
  .vs-notes{margin-top:56px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:48px}

  @media(max-width:900px){
    .cmp-top{padding-top:36px;padding-bottom:36px}
    .cmp-form{grid-template:'la' 'fa' 'ca' 'lb' 'fb' 'cb' 'go' / minmax(0,1fr)}
    .cmp-lB{margin-top:18px}
    .cmp-form .btn{margin-top:18px}
    .cmp-eh{font-size:24px;margin-bottom:24px}
    .vs-notes{grid-template-columns:minmax(0,1fr);gap:36px}
  }
  @media(max-width:760px){
    .vs,.vs tbody,.vs tr,.vs tbody th,.vs td{display:block;width:auto;border:0;padding:0}
    .vs{margin-top:28px;border-top:1.5px solid var(--text)}
    .vs thead{display:none}
    .vs tr{padding:20px 0;border-bottom:1px solid var(--border)}
    .vs tbody th{font-size:18px;font-weight:600;color:var(--text)}
    .vs td{margin-top:8px;display:grid;grid-template-columns:126px minmax(0,1fr);gap:12px}
    .vs-of{display:block;font-weight:400;color:var(--text-4)}
  }
`;
