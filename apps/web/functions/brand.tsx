/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /brand: the logo, colors, type, voice and badge, and the files to download.
//
// The page says it scores 0/100, and test:golden scans it to make sure.

import { raw } from 'hono/html';
import { bracketPath } from './_pagemap.js';
import { CodeBlock, LiveBadge, LogoLockup, Page, ScanEnd } from './_ui.js';

const ORIGIN = 'https://slop-detect.com';
const DESCRIPTION =
  'The slop-detect logo, colors, type, voice and badge, with files to download. The page passes its own scan.';

const PAGE_CSS = `
  .b-hero .split-text{padding-top:80px;padding-bottom:80px}
  .b-hero .display-page{font-size:clamp(34px,3.7vw,50px)}
  .b-proof{margin-top:24px;font-size:17px;line-height:1.6;color:var(--text)}
  .b-hero .split-field{grid-template-columns:minmax(0,1fr);padding-right:48px}
  .b-big{display:block;width:min(340px,100%);height:auto;margin:0 auto}

  .b-body{padding-top:72px}
  .b-row{display:grid;grid-template-columns:minmax(0,320px) minmax(0,1fr);gap:28px 72px;align-items:start;padding:32px 0 88px;border-top:1.5px solid var(--text)}
  .b-row .h2{font-size:clamp(26px,2.4vw,32px)}
  .b-say p{margin-top:14px;font-size:17px;line-height:1.6;color:var(--text-2)}
  .b-list{list-style:none;margin-top:20px;font-size:16px;line-height:1.5;color:var(--text-2)}
  .b-list li{padding:10px 0;border-top:1px solid var(--border)}
  .b-cap{display:block;margin-top:10px;font-size:15px;line-height:1.4;color:var(--text-3)}

  .tiles{display:grid;grid-template-columns:1fr 1fr;gap:28px 24px}
  .tile{display:flex;align-items:center;justify-content:center;aspect-ratio:3/2;border-radius:6px;overflow:hidden}
  .tile .pic{width:100%;border-radius:0}
  .on-paper{border:1px solid var(--border-btn)}
  .on-ink{background:var(--ink-deep)}
  .on-table{background:var(--field)}

  .wm-big{display:flex;align-items:center;gap:20px;font-family:var(--mono);font-weight:700;font-size:clamp(30px,4.9vw,64px);line-height:1;letter-spacing:-0.01em;color:var(--text);white-space:nowrap}
  .wm-big img{width:1.05em;height:1.05em}
  .wm-two{display:flex;gap:16px;flex-wrap:wrap;margin-top:36px}
  .wm-two .tile{aspect-ratio:auto;padding:20px 26px}

  .swatches{display:grid;grid-template-columns:3fr 2.2fr 1.5fr 1.2fr 1.2fr 1.2fr;gap:14px}
  .sw-block{display:block;height:176px;border-radius:6px}
  .sw-name{display:block;margin-top:12px;font-size:16px;font-weight:600;color:var(--text)}
  .sw-hex{display:block;margin-top:2px;font-family:var(--mono);font-size:14px;color:var(--text-3)}
  .sw-role{display:block;margin-top:6px;font-size:15px;line-height:1.45;color:var(--text-3)}

  .spec{padding:30px 0;border-top:1px solid var(--border)}
  .spec:first-child{padding-top:0;border-top:0}
  .spec-meta{margin-top:16px;font-size:15px;line-height:1.5;color:var(--text-3)}
  .spec-meta b{color:var(--text)}
  .spec-serif{font-family:var(--serif);font-weight:500;font-size:clamp(34px,4.6vw,60px);line-height:1.08;letter-spacing:-0.022em;color:var(--text)}
  .spec-sans{font-size:21px;line-height:1.5;color:var(--text)}
  .spec-mono{font-family:var(--mono);font-size:21px;line-height:1.5;color:var(--text);overflow-wrap:anywhere}

  .voice-s{padding:26px 0;border-top:1px solid var(--border)}
  .voice-s:first-child{padding-top:0;border-top:0}
  .voice-tier{font-size:16px;font-weight:700}
  .voice-q{margin-top:6px;font-family:var(--serif);font-style:italic;font-size:24px;line-height:1.38;color:var(--text)}

  .badges{display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-bottom:28px}

  .habits{display:grid;grid-template-columns:1fr 1fr;gap:28px 48px}
  .habits h3{font-size:18px;font-weight:600;color:var(--text)}
  .habits .b-list{margin-top:10px}

  .files{width:100%;border-collapse:collapse;font-size:16px;line-height:1.45}
  .files th,.files td{padding:12px 16px 12px 0;text-align:left;border-bottom:1px solid var(--border);vertical-align:middle;font-weight:400}
  .files thead th,.files thead td{font-size:15px;color:var(--text-3);border-bottom-color:var(--text)}
  .files td{color:var(--text-2)}
  .files td:first-child{width:72px}
  .files th[scope=row]{width:230px}
  .files .f-img{display:flex;width:48px;height:48px;align-items:center;justify-content:center;border-radius:4px}
  .b-card{margin-top:36px}
  .b-card img{display:block;width:100%;height:auto;border:1px solid var(--border-btn);border-radius:6px}
  .b-sub{margin:36px 0 14px;font-size:17px;line-height:1.6;color:var(--text-2)}

  @media(max-width:900px){
    .b-hero .split-text{padding-top:44px;padding-bottom:40px}
    .b-big{width:200px}
    .b-body{padding-top:48px}
    .b-row{grid-template-columns:minmax(0,1fr);padding:24px 0 60px}
  }
  @media(max-width:640px){
    .tiles{gap:20px 14px}
    .swatches{grid-template-columns:minmax(0,1fr);gap:18px}
    .sw{display:grid;grid-template-columns:96px minmax(0,1fr);gap:0 16px}
    .sw-block{grid-row:1/4;height:100%;min-height:72px}
    .sw-name{margin-top:0}
    .habits{grid-template-columns:minmax(0,1fr)}
    .files td:first-child{width:60px}
    .files th[scope=row]{width:auto;overflow-wrap:anywhere}
    .files thead{display:none}
    .files tr{display:grid;grid-template-columns:60px minmax(0,1fr);padding:12px 0;border-bottom:1px solid var(--border)}
    .files th,.files td,.files td:first-child{width:auto;padding:0;border:0}
    .files td:first-child{grid-row:1/3;align-self:center}
  }
`;

// Names, hexes and jobs of the colors. The hex is written out, so nobody has to judge
// a swatch by eye.
const COLORS = [
  { name: 'paper', hex: '#F4F5F2', role: 'The page. An off-white on the cool side.' },
  { name: 'ink', hex: '#181815', role: 'Text, lines and buttons.' },
  { name: 'clean', hex: '#1FA85E', role: 'A clean result.' },
  { name: 'mild', hex: '#D89A2E', role: 'A mild one.' },
  { name: 'heavy', hex: '#C9402E', role: 'A heavy one, and the marks.' },
];

const VOICE = [
  {
    tier: 'Clean',
    text: '#15824A',
    quote:
      'Clean. Real type, honest spacing, a layout that knows what it is for. Nothing to fix here.',
  },
  {
    tier: 'Mild',
    text: '#9A6B12',
    quote:
      'Mild. Mostly considered, but the gradient hero and the three icon cards are reflexes, not decisions.',
  },
  {
    tier: 'Heavy',
    text: '#B23A2A',
    quote:
      'Heavy. A default sans, a glowing call-to-action, an aurora blob, a centered headline. It reads like the tool that made it, not the company that shipped it.',
  },
];

const DO = [
  'Show the product. Screenshot the real thing.',
  'Use real type and let it set the rhythm.',
  'Let whitespace carry the hierarchy.',
  'State the score plainly, good or bad.',
  'Cite the source. Link the method.',
  'Keep text at a contrast of 4.5 to 1 or better.',
];
const DONT = [
  'Add a gradient so it feels expensive.',
  'Reach for the default font stack.',
  'Color the main button for the vibe.',
  'Decorate an empty section to fill it.',
  'Use a sparkle glyph to signal AI.',
];

const BADGE = `[![slop-detect](${ORIGIN}/badge/yourdomain.com.svg)](${ORIGIN}/score/yourdomain.com)`;

const HEAD = `<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/brand/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<link rel="manifest" href="/brand/site.webmanifest">
<meta name="theme-color" content="#16170F">
<meta property="og:image" content="/brand/og-card.png">
<meta name="twitter:card" content="summary_large_image">`;

type File = { file: string; use: string; w: number; on?: string };
const FILES: File[] = [
  { file: 'mark.svg', use: 'The mark, for light backgrounds', w: 32 },
  { file: 'mark-dark.svg', use: 'The mark, for dark backgrounds', w: 32, on: 'on-ink' },
  { file: 'favicon.svg', use: 'Browser tab, at any size', w: 32 },
  { file: 'favicon-32.png', use: 'Browser tab, 32 pixels', w: 32 },
  { file: 'favicon-16.png', use: 'Browser tab, 16 pixels', w: 16 },
  { file: 'apple-touch-icon.png', use: 'iPhone home screen, 180 pixels', w: 44 },
  { file: 'icon-192.png', use: 'Android home screen, 192 pixels', w: 44 },
  { file: 'icon-512.png', use: 'Install screen, 512 pixels', w: 44 },
  { file: 'og-card.png', use: 'Link previews, 1200 by 630 pixels', w: 48 },
];

const Row = ({ id, title, say, children, anchor }: any) => (
  <section class="b-row" id={anchor} aria-labelledby={id}>
    <div class="b-say">
      <h2 class="h2" id={id}>
        {title}
      </h2>
      {say}
    </div>
    <div>{children}</div>
  </section>
);

// The mark with nothing around it, at any size. Same drawing as /brand/mark-dark.svg.
const BIG_MARK =
  '<svg class="b-big" viewBox="2 2.5 20 19" fill="none" role="img" aria-label="The slop-detect mark: four corners around a green dot">' +
  '<path d="M3 8 V3.5 H7.5 M16.5 3.5 H21 V8 M21 16 V20.5 H16.5 M7.5 20.5 H3 V16" stroke="#F4F5F2" stroke-width="1.6" stroke-linecap="square"/>' +
  '<circle cx="12" cy="12" r="2.4" fill="#3FBE7A"/></svg>';

// A number on the example page with the corners a scan draws around it.
function Found() {
  const d = bracketPath([184, 981, 132, 92], 18);
  return (
    <span class="pic">
      <svg viewBox="130 946 240 160" aria-hidden="true">
        <image href="/specimen/before-desktop.webp" width="1280" height="1118" />
        <path class="mk-halo" d={d} />
        <path class="mk-line" d={d} />
      </svg>
    </span>
  );
}

export async function onRequestGet({ request }) {
  const origin = new URL(request.url).origin;

  const doc = (
    <Page
      origin={origin}
      current="/brand"
      css={PAGE_CSS}
      head={
        <>
          <title>Brand · slop-detect</title>
          <meta name="description" content={DESCRIPTION} />
          <link rel="canonical" href={`${ORIGIN}/brand`} />
          <meta property="og:title" content="slop-detect brand" />
          <meta property="og:description" content={DESCRIPTION} />
          <meta property="og:url" content={`${ORIGIN}/brand`} />
          <meta property="og:image" content={`${ORIGIN}/og.png`} />
        </>
      }
    >
      <header class="split b-hero">
        <div class="split-text">
          <h1 class="display-page">A detector that refuses to look like the thing it detects.</h1>
          <p class="lead">
            We measure how much a page looks like a template. Our own pages go through the same
            scan.
          </p>
          <p class="b-proof">
            This page scores 0/100: A+, Clean.{' '}
            <a class="link" href={`${origin}/?url=slop-detect.com/brand`}>
              Check it
            </a>
          </p>
        </div>
        <div class="split-field">{raw(BIG_MARK)}</div>
      </header>

      <div class="wrap b-body">
        <Row
          id="s01"
          title="The mark"
          say={
            <>
              <p>
                Four corners and a dot. The corners are the ones a scan draws around what it found.
                The dot is green, for the result you want.
              </p>
              <ul class="b-list">
                <li>Keep the dot green and the corners open.</li>
                <li>Leave the length of one corner free on every side.</li>
                <li>Never go below 16 pixels.</li>
              </ul>
            </>
          }
        >
          <div class="tiles">
            <div>
              <div class="tile on-paper">
                <Found />
              </div>
              <span class="b-cap">Around something a scan found</span>
            </div>
            <div>
              <div class="tile on-paper">
                <img
                  src="/brand/mark.svg"
                  width="84"
                  height="84"
                  alt="The mark with black corners"
                />
              </div>
              <span class="b-cap">On paper</span>
            </div>
            <div>
              <div class="tile on-ink">
                <img
                  src="/brand/mark-dark.svg"
                  width="84"
                  height="84"
                  alt="The mark with light corners, on black"
                />
              </div>
              <span class="b-cap">On ink</span>
            </div>
            <div>
              <div class="tile on-table">
                <img
                  src="/brand/mark-dark.svg"
                  width="84"
                  height="84"
                  alt="The mark with light corners, on deep green"
                />
              </div>
              <span class="b-cap">On deep green</span>
            </div>
          </div>
        </Row>

        <Row
          id="s02"
          title="The name"
          say={
            <p>
              slop-detect is written the way you type it in a terminal: lowercase, with the hyphen,
              in JetBrains Mono Bold. It stays lowercase at the start of a sentence.
            </p>
          }
        >
          <div class="wm-big">
            <img src="/brand/mark.svg" width="64" height="64" alt="" />
            slop-detect
          </div>
          <div class="wm-two">
            <span class="tile on-paper">
              <LogoLockup href={`${origin}/`} size={26} label="slop-detect on paper" />
            </span>
            <span class="tile on-ink">
              <LogoLockup href={`${origin}/`} dark size={26} label="slop-detect on ink" />
            </span>
          </div>
        </Row>

        <Row
          id="s03"
          title="Color"
          say={
            <>
              <p>
                Mostly paper and ink. Green, amber and red stand for a result, and there is always a
                word next to them.
              </p>
              <p>There is no purple. A purple button is one of the habits we count.</p>
            </>
          }
        >
          <div class="swatches">
            {COLORS.slice(0, 2).map(Swatch)}
            <div class="sw sw-table">
              <span class="sw-block on-table" aria-hidden="true" />
              <span class="sw-name">table</span>
              <span class="sw-hex">#0C3B22</span>
              <span class="sw-role">What a page lies on while we look at it.</span>
            </div>
            {COLORS.slice(2).map(Swatch)}
          </div>
        </Row>

        <Row
          id="s04"
          title="Type"
          say={
            <p>
              Three typefaces with one job each. All of them are free and come from Google Fonts.
            </p>
          }
        >
          <div class="spec">
            <p class="spec-serif">Does your landing page look like everyone else’s?</p>
            <p class="spec-meta">
              <b>Newsreader</b>, medium. Headlines and scores.
            </p>
          </div>
          <div class="spec">
            <p class="spec-sans">
              A score is a fingerprint, not a verdict. Everyone uses AI now. This measures how
              generic the result reads, and nothing about the team behind it.
            </p>
            <p class="spec-meta">
              <b>Libre Franklin</b>, regular to bold. Everything you read or press.
            </p>
          </div>
          <div class="spec">
            <p class="spec-mono">npx slop-detect yourdomain.com</p>
            <p class="spec-meta">
              <b>JetBrains Mono</b>, regular to bold. Code, addresses and the name.
            </p>
          </div>
        </Row>

        <Row
          id="s05"
          title="Voice"
          say={
            <p>
              We describe the page, never the people who made it. Dry, specific and a little funny,
              whatever the score.
            </p>
          }
        >
          {VOICE.map((v) => (
            <div class="voice-s">
              <span class="voice-tier" style={`color:${v.text}`}>
                {v.tier}
              </span>
              <p class="voice-q">{v.quote}</p>
            </div>
          ))}
        </Row>

        <Row
          id="s06"
          title="The badge"
          say={
            <p>
              It shows the latest score of a domain and links to the details. Nothing else we draw
              has a shadow. This does, because it has to hold up on somebody else’s background.
            </p>
          }
        >
          <div class="badges">
            <LiveBadge tier="Clean" grade="A+" score={0} />
            <LiveBadge tier="Mild" grade="C" score={24} />
            <LiveBadge tier="Heavy" grade="D" score={41} />
          </div>
          <CodeBlock code={BADGE} label="Markdown for the badge" wrap copy />
        </Row>

        <Row
          id="s07"
          title="Do and don’t"
          say={<p>The habits we scan for, turned into advice. Empty is better than fake.</p>}
        >
          <div class="habits">
            <div>
              <h3>Do</h3>
              <ul class="b-list card-do">
                {DO.map((d) => (
                  <li>{d}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3>Don’t</h3>
              <ul class="b-list card-dont">
                {DONT.map((d) => (
                  <li>{d}</li>
                ))}
              </ul>
            </div>
          </div>
        </Row>

        <Row
          id="s08"
          anchor="downloads"
          title="Downloads"
          say={
            <p>
              The logo, the icons, and the picture that shows up when someone shares a link. Use
              them to write about slop-detect or to link to it.
            </p>
          }
        >
          <table class="files">
            <thead>
              <tr>
                <td />
                <th scope="col">File</th>
                <th scope="col">For</th>
              </tr>
            </thead>
            <tbody>
              {FILES.map((f) => (
                <tr>
                  <td>
                    <span class={f.on ? `f-img ${f.on}` : 'f-img'}>
                      <img src={`/brand/${f.file}`} width={f.w} alt="" />
                    </span>
                  </td>
                  <th scope="row">
                    <a class="link" href={`/brand/${f.file}`} download>
                      {f.file}
                    </a>
                  </th>
                  <td>{f.use}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <figure class="b-card">
            <img
              src="/brand/og-card.png"
              width="1200"
              height="630"
              loading="lazy"
              alt="The link preview: the headline of the home page next to a marked-up example page"
            />
            <figcaption class="b-cap">The link preview</figcaption>
          </figure>
          <p class="b-sub">If you host your own copy, this puts the icons into its pages:</p>
          <CodeBlock code={HEAD} lang="html" label="The icons in a page head" wrap copy />
        </Row>
      </div>

      <ScanEnd id="brand-scan" heading="See how your page does">
        <p class="sec-p">
          It takes about 10 seconds and needs no account. The{' '}
          <a class="link" href={`${origin}/docs`}>
            docs
          </a>{' '}
          explain every rule.
        </p>
      </ScanEnd>
    </Page>
  );

  return new Response('<!doctype html>' + doc.toString(), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=600, s-maxage=3600',
    },
  });
}

function Swatch({ name, hex, role }: { name: string; hex: string; role: string }) {
  return (
    <div class="sw">
      <span
        class={name === 'paper' ? 'sw-block on-paper' : 'sw-block'}
        style={`background:${hex}`}
        aria-hidden="true"
      />
      <span class="sw-name">{name}</span>
      <span class="sw-hex">{hex}</span>
      <span class="sw-role">{role}</span>
    </div>
  );
}
