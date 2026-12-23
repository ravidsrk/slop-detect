/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// The pictures in the READMEs and guides that show the product itself. They use the same
// made-up bakery app as the home page, with its real marks, points and score. build.mjs
// photographs each one into public/media. The diagrams next to them are SVG files and
// come from pages/diagrams.ts.

import { readFileSync } from 'node:fs';
import { raw } from 'hono/html';
import { buildRegressionAlert } from '../functions/_alerts.js';
import { BRAND_CSS } from '../functions/_brand.js';
import { CARD_FONTS } from '../functions/_card-fonts.js';
import { FIGURE_CSS, Figure } from '../functions/_figures.js';
import { MARK_CSS, SCALE_CSS, Scale } from '../functions/_ui.js';
import { EXAMPLE_CSS, Marked, example } from './example.js';

const { before, views } = example;
const HOST = 'loafbook.example';
const habits = views.desktop.marks.flatMap((m: any) => m.habits);

const CSS = `
  ${CARD_FONTS}
  ${BRAND_CSS}
  ${SCALE_CSS}
  ${MARK_CSS}
  ${EXAMPLE_CSS}
  ${FIGURE_CSS}
  body{--d-text-2:var(--f-text-2);--d-text-3:var(--f-text-2);display:block;min-height:0;width:1000px;padding:44px 48px;background:var(--field);color:var(--d-text);font-size:17px;line-height:1.45}
  .rp-hero{display:grid;grid-template-columns:630px 1fr;gap:34px 34px}
  .rp-side{display:flex;flex-direction:column;justify-content:space-between}
  .rp-num{margin-top:9px;font-family:var(--serif);font-weight:500;font-size:112px;line-height:0.78;letter-spacing:-0.03em;font-variant-numeric:lining-nums;white-space:nowrap}
  .rp-num small{margin-left:10px;font-family:var(--sans);font-weight:400;font-size:20px;letter-spacing:0;color:var(--d-text-2)}
  .rp-pts{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
  .rp-pts th,.rp-pts td{padding:8px 0 7px;border-top:1px solid rgba(244,245,242,0.22);text-align:left;font-weight:400}
  .rp-pts tr:last-child>*{padding-bottom:0}
  .rp-pts td{text-align:right;font-weight:600}
  .rp-hero .scale{grid-column:1/-1}
  .rp-hero .sc-names{font-size:17px}
  .rp-hero .mk-tag{font-size:14px}

  .rp .fg .pic-cap{display:none}
  .rp .fg-drift{font-size:18px}
  .rp .fg-drift th{padding-bottom:14px}
  .rp .fg-drift tr>:first-child{padding-right:14px}
  .rp .fg-drift tr>:last-child{padding-left:14px}
  .rp .fg-drift td{padding-bottom:30px}
  .rp .fg-drift .pic{margin-bottom:12px}

  .rp-3{display:grid;grid-template-columns:repeat(3,1fr);gap:28px}
  .rp-3 h3{margin-top:18px;font-size:20px;font-weight:600;line-height:1.3}
  .rp-3 p.rp-say{margin-top:6px;font-size:17px;line-height:1.45;color:var(--d-text-2)}
  .rp-3 .pic{height:248px;color:var(--text)}
  .rp-3 .pic img{object-fit:cover;object-position:top;height:100%}
  .rp-page{padding:20px 22px;font-family:Georgia,'Times New Roman',serif;font-size:23px;font-weight:700;line-height:1.25}
  .rp-sheet{padding:20px 20px 0;font-size:15px;line-height:1.4}
  .rp-ask{margin-left:44px;padding:9px 13px;background:var(--bg-2);border-radius:8px}
  .rp-card{margin-top:14px;border:1px solid var(--border);border-radius:6px;overflow:hidden}
  .rp-card>div{padding:15px 16px 14px;background:var(--field);color:var(--d-text)}
  .rp-card>p{display:flex;justify-content:space-between;margin:0 16px;padding:9px 0 8px;border-bottom:1px solid var(--border)}
  .rp-card b{font-size:27px;font-weight:600;line-height:1}
  .rp-card .scale{margin-top:4px}
  .rp-card .sc-names{font-size:12px}
  .rp-checks{list-style:none;margin:0 -20px}
  .rp-checks li{display:grid;grid-template-columns:20px 1fr;gap:11px;padding:15px 20px 14px}
  .rp-checks li+li{border-top:1px solid var(--border)}
  .rp-checks svg{display:block;margin-top:1px}
  .rp-checks b,.rp-mail b{font-weight:600}
  .rp-checks span span{display:block;color:var(--text-3)}
  .rp-from{color:var(--text-3)}
  .rp-mail b{display:block;margin-top:3px;font-size:18px;line-height:1.3}
  .rp-mail svg{display:block;width:100%;margin-top:14px}
`;

// ── the marked-up page, its points and its score ─────────────────────────────
function Hero() {
  return (
    <div class="rp-hero">
      <div class="pic ex-pic">
        <img src="/specimen/before-desktop.webp" alt="" />
        <Marked view={views.desktop} cls="is-wide" arm={26} from={630} />
      </div>
      <div class="rp-side">
        <p class="rp-num">
          {before.score}
          <small>out of 100</small>
        </p>
        <table class="rp-pts">
          {habits.map((h: any) => (
            <tr>
              <th>{h.label}</th>
              <td>{h.points}</td>
            </tr>
          ))}
        </table>
      </div>
      <Scale score={before.score} tier={before.tier} dark />
    </div>
  );
}

// ── who can read the page ────────────────────────────────────────────────────
function Readers() {
  return (
    <div class="rp-3">
      <div>
        <div class="pic">
          <img src="/specimen/after-desktop.webp" alt="" />
        </div>
        <h3>What a visitor sees</h3>
        <p class="rp-say">The page in a browser, after its scripts have run.</p>
      </div>
      <div>
        <div class="pic rp-page">403 Forbidden</div>
        <h3>Turned away</h3>
        <p class="rp-say">The firewall stops AI crawlers along with the other bots.</p>
      </div>
      <div>
        <div class="pic" />
        <h3>Nothing to read</h3>
        <p class="rp-say">
          Scripts add the text, so a crawler that doesn’t run them gets a blank page.
        </p>
      </div>
    </div>
  );
}

// ── the three places to catch it ─────────────────────────────────────────────
const Tick = ({ ok }: { ok: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <circle cx="10" cy="10" r="9" fill={ok ? 'var(--clean-text)' : 'var(--heavy-text)'} />
    <path
      d={ok ? 'M6 10.4l2.7 2.7L14 7.6' : 'M7 7l6 6M13 7l-6 6'}
      stroke="var(--panel)"
      stroke-width="1.8"
    />
  </svg>
);

function Places() {
  const limit = 10;
  const mail = buildRegressionAlert(
    HOST,
    { score: 3, grade: 'A', tier: 'Clean' },
    { score: before.score, grade: before.grade, tier: before.tier, id: 'example' }
  );
  // Fourteen quiet days, then the redesign.
  const y = (score: number) => 78 - (score / 50) * 70;
  const days = 14;
  const at = (d: number) => 4 + (d / (days + 3)) * 240;
  return (
    <div class="rp-3">
      <div>
        <div class="pic rp-sheet">
          <p class="rp-ask">Does localhost:3000 look like a template?</p>
          <div class="rp-card">
            <div>
              <b>{before.score}</b> of 100, {before.tier}
              <Scale score={before.score} tier={before.tier} dark bare />
            </div>
            {[...habits]
              .sort((a: any, b: any) => b.points - a.points)
              .slice(0, 3)
              .map((h: any) => (
                <p>
                  {h.label} <span>{h.points}</span>
                </p>
              ))}
          </div>
        </div>
        <h3>While you build</h3>
        <p class="rp-say">Your coding assistant scans the page and gets a prompt that fixes it.</p>
      </div>
      <div>
        <div class="pic rp-sheet" style="padding-top:0">
          <ul class="rp-checks">
            <li>
              <Tick ok />
              <span>
                <b>build</b>
                <span>Finished in 52 seconds</span>
              </span>
            </li>
            <li>
              <Tick ok />
              <span>
                <b>tests</b>
                <span>All passed</span>
              </span>
            </li>
            <li>
              <Tick ok={false} />
              <span>
                <b>slop-detect</b>
                <span>
                  Score {before.score} exceeds the limit of {limit}.
                </span>
              </span>
            </li>
          </ul>
        </div>
        <h3>On a pull request</h3>
        <p class="rp-say">The check leaves a comment with the findings, and can block the merge.</p>
      </div>
      <div>
        <div class="pic rp-sheet rp-mail">
          <p class="rp-from">Email from slop-detect</p>
          <b>{mail.subject}</b>
          <svg viewBox="0 0 248 90" fill="none">
            <path
              d={`M4 ${y(3)}H${at(days)}V${y(before.score)}H244`}
              stroke="var(--text)"
              stroke-width="2.5"
            />
            <circle cx={at(days)} cy={y(before.score)} r="5" fill="var(--heavy)" />
            <text x="4" y={y(3) - 8} font-size="15" font-weight="600" fill="var(--text)">
              3
            </text>
            <text
              x={at(days) - 12}
              y={y(before.score) + 5}
              font-size="15"
              font-weight="600"
              fill="var(--text)"
              text-anchor="end"
            >
              {before.score}
            </text>
          </svg>
        </div>
        <h3>After it ships</h3>
        <p class="rp-say">
          A daily scan, and an email when it gets worse. Join the waitlist today.
        </p>
      </div>
    </div>
  );
}

const PICTURES = {
  'hero-optical-instrument.png': <Hero />,
  'docs-design-md-drift.png': <Figure name="drift" />,
  'docs-aeo-crawler-pipeline.png': <Readers />,
  'docs-ci-mcp-loop.png': <Places />,
};

// The documents are photographed without a server, so the page photos go inside them.
const photo = (name: string) =>
  `data:image/webp;base64,${readFileSync(new URL(`../public/specimen/${name}`, import.meta.url)).toString('base64')}`;

export function pictures(): { file: string; html: string }[] {
  return Object.entries(PICTURES).map(([file, body]) => {
    const doc = (
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <style>{raw(CSS)}</style>
        </head>
        <body class="rp">{body}</body>
      </html>
    );
    const html = doc
      .toString()
      .replace(/"\/specimen\/([\w-]+\.webp)"/g, (_, name) => `"${photo(name)}"`);
    return { file, html: '<!doctype html>' + html };
  });
}

if (import.meta.main) process.stdout.write(JSON.stringify(pictures()));
