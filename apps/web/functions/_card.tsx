/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// The picture people see when somebody shares a result: the score on paper, and next to it
// the page with its marks on the green table. /og/:id.png photographs this document.
//
// It must not load anything from the network, or a slow answer would hold up the preview
// (#381). So the typefaces are packed into it (_card-fonts.ts), and the page is drawn from
// the outline that is stored with the result.

import { raw } from 'hono/html';
import { BRAND_CSS } from './_brand.js';
import { CARD_FONTS } from './_card-fonts.js';
import { bracketPath } from './_pagemap.js';
import { Overview, PageSheet, buildResultView } from './_result.js';
import { MARK_CSS, SCALE_CSS, Scale } from './_ui.js';

const FRAME_CSS = `
  ${CARD_FONTS}
  ${SCALE_CSS}
  ${MARK_CSS}
  html,body{width:1200px;height:630px;overflow:hidden}
  body{min-height:0;background:var(--bg);display:grid;grid-template-columns:500px 700px}
  .c-text{display:flex;flex-direction:column;min-width:0;padding:44px 46px 42px 56px}
  .c-field{--d-text-2:var(--f-text-2);display:flex;flex-direction:column;justify-content:center;min-width:0;padding:0 56px;background:var(--field);color:var(--d-text)}
  .c-logo{display:flex;align-items:center;gap:13px;font-family:var(--mono);font-weight:700;font-size:28px;line-height:1;letter-spacing:-0.01em;white-space:nowrap}
  .c-logo svg{display:block}
  .c-foot{margin-top:auto;font-size:22px;line-height:1.36;color:var(--text-3)}
  .mk-tag a{display:block;color:inherit;text-decoration:none}
`;

const MARK =
  '<svg width="38" height="38" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M3 8 V3.5 H7.5 M16.5 3.5 H21 V8 M21 16 V20.5 H16.5 M7.5 20.5 H3 V16" stroke="#181815" stroke-width="1.6" stroke-linecap="square"/>' +
  '<circle cx="12" cy="12" r="2.4" fill="#1FA85E"/></svg>';

// The frame every card shares. `field` is what lies on the green table.
export function cardFrame({
  css = '',
  text,
  field,
  foot,
}: {
  css?: string;
  text: any;
  field: any;
  foot: any;
}): string {
  const doc = (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <style>{raw(BRAND_CSS + FRAME_CSS + css)}</style>
      </head>
      <body>
        <div class="c-text">
          <div class="c-logo">
            {raw(MARK)}
            slop-detect
          </div>
          {text}
          <div class="c-foot">{foot}</div>
        </div>
        <div class="c-field">{field}</div>
      </body>
    </html>
  );
  return '<!doctype html>' + doc.toString();
}

const RESULT_CARD_CSS = `
  .c-domain{margin-top:36px;font-weight:600;line-height:1.15;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
  .c-num{margin-top:52px;font-family:var(--serif);font-weight:500;font-size:190px;line-height:0.76;letter-spacing:-0.035em;font-variant-numeric:lining-nums tabular-nums}
  .c-num small{margin-left:12px;font-family:var(--sans);font-weight:400;font-size:36px;letter-spacing:0;color:var(--text-4)}
  .c-text .sc-track i{height:16px}
  .c-text .sc-pin{height:35px;width:4px;margin-left:-2px}
  .c-tier{margin-top:22px;font-size:34px;font-weight:600;line-height:1.25}
  .ov{width:420px;zoom:1.4}
  .c-list{width:100%;border-collapse:collapse;font-size:30px;line-height:1.25}
  .c-list th,.c-list td{padding:15px 0;border-bottom:1px solid rgba(244,245,242,0.25);text-align:left;font-weight:400}
  .c-list thead th{padding-top:0;font-size:22px;color:var(--f-text-2)}
  .c-list th+th,.c-list td{text-align:right}
  .c-list td{font-weight:600}
  .c-none{position:relative;padding:62px 56px 66px;font-family:var(--serif);font-weight:500;font-size:64px;line-height:1.1;letter-spacing:-0.022em}
  .c-none svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
`;

// A long address gets smaller letters before it gets a second line. The column has room
// for 398 pixels, and a letter is a little over half as wide as it is tall.
const domainSize = (s: string) => Math.max(24, Math.min(44, Math.floor(398 / (s.length * 0.57))));

// One sentence with the corners of the mark around it, in green: what a page gets when
// there is nothing to point at.
function Plain({ children }: any) {
  return (
    <p class="c-none">
      <svg viewBox="0 0 588 340" preserveAspectRatio="none" fill="none" aria-hidden="true">
        <path
          d={bracketPath([3, 3, 582, 334], 54)}
          stroke="#3FBE7A"
          stroke-width="6"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      {children}
    </p>
  );
}

export function cardHtml(slim: any): string {
  const { findings, breakdownAvailable } = buildResultView(slim);
  const domain = String(slim.domain || '');
  const total = slim.patternsTotal;

  return cardFrame({
    css: RESULT_CARD_CSS,
    text: (
      <>
        <p class="c-domain" style={`font-size:${domainSize(domain)}px`}>
          {domain}
        </p>
        <p class="c-num">
          {slim.score}
          <small>/100</small>
        </p>
        <Scale score={slim.score} tier={slim.tier} bare />
        <p class="c-tier">
          {slim.tier}, grade {slim.grade}
        </p>
      </>
    ),
    field: !findings.length ? (
      <Plain>
        {breakdownAvailable
          ? 'This page doesn’t look like everyone else’s.'
          : 'Scan it again to see what was found.'}
      </Plain>
    ) : slim.page ? (
      <>
        <PageSheet page={slim.page} />
        <Overview slim={slim} findings={findings} caption={false} numbered={false} width={420} />
      </>
    ) : (
      <table class="c-list">
        <thead>
          <tr>
            <th>Found</th>
            <th>Points</th>
          </tr>
        </thead>
        <tbody>
          {findings.slice(0, 6).map((f) => (
            <tr>
              <th>{f.name}</th>
              <td>{f.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ),
    foot: (
      <>
        {total ? `${slim.patternsFlagged} of ${total} habits found` : null}
        <br />
        slop-detect.com{slim.definitionsVersion ? `, rules ${slim.definitionsVersion}` : ''}
      </>
    ),
  });
}
