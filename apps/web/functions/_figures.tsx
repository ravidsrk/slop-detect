/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// The drawing at the top of each post. They are made from the same data as the docs and
// the home page's example, so they follow the engine by themselves. All of them lie on
// the green table (.split-field), so their colors are the light-on-dark ones.

import specimen from '../specimen/specimen.json' with { type: 'json' };
import { CHECKS, EXAMPLE } from './_docs.js';
import type { Check } from './_docs.js';
import { bracketPath } from './_pagemap.js';
import type { Rect } from './_pagemap.js';

// Where a check wants you to be: its bands at their true widths, with the good end lit.
export function Track({ check }: { check: Check }) {
  const lower = check.better === 'lower';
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
        <span class={lower ? 'trk-r' : 'trk-l'}>{check.better} is better</span>
      </span>
    </>
  );
}
export const TRACK_CSS = `
  .trk{display:flex;gap:2px;margin-top:6px}
  .trk i{height:12px;background:var(--off)}
  .trk i:first-child{border-radius:3px 0 0 3px}
  .trk i:last-child{border-radius:0 3px 3px 0;min-width:4px}
  .trk-lower i:first-child,.trk-higher i:last-child{background:var(--clean)}
  .trk-t{display:flex;justify-content:space-between;gap:12px;margin-top:7px;font-size:14px;line-height:1.35;color:var(--text-4)}
  .trk-t b{font-weight:600;color:var(--text)}
  .trk-l{order:-1}
`;

// ── a page has more than one score ───────────────────────────────────────────
function Checks() {
  return (
    <dl class="fg-checks">
      {CHECKS.filter((c) => c.key !== 'craft').map((c) => (
        <div>
          <dt>{c.name}</dt>
          <dd>
            <Track check={c} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ── the points of the example page, one after the other ──────────────────────
function Points() {
  const span = 48; // how many points the drawing is wide
  const at = (n: number) => `${((n / span) * 100).toFixed(2)}%`;
  let sum = 0;
  const rows = EXAMPLE.habits
    .filter((h) => h.points > 0)
    .map((h) => {
      const from = sum;
      sum += h.points;
      return { ...h, from };
    });
  return (
    <table class="fg-pts" style={`--at-mild:${at(10)};--at-heavy:${at(28)}`}>
      <thead>
        <tr>
          <th scope="col">
            <span class="sr-only">Habit</span>
          </th>
          <th class="fg-bar" aria-hidden="true">
            <span>Mild</span>
            <span>Heavy</span>
          </th>
          <th scope="col">Points</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr>
            <th scope="row">{r.name}</th>
            <td class="fg-bar" aria-hidden="true">
              <i style={`left:${at(r.from)};width:${at(r.points)}`} />
            </td>
            <td>{r.points}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Score</th>
          <td class="fg-bar" aria-hidden="true">
            <i style={`left:0;width:${at(sum)}`} />
          </td>
          <td>{sum}</td>
        </tr>
      </tfoot>
    </table>
  );
}

// ── what was declared, and what the page shows ───────────────────────────────
const { width: W, height: H } = specimen.views.desktop;

function Cut({ page, view, mark }: { page: 'before' | 'after'; view: Rect; mark?: Rect }) {
  // Brackets keep the same size on screen whatever the crop is.
  const d = mark ? bracketPath(mark, view[2] * 0.055) : '';
  return (
    <span class="pic">
      <svg viewBox={view.join(' ')} aria-hidden="true">
        <image href={`/specimen/${page}-desktop.webp`} width={W} height={H} />
        {mark ? (
          <>
            <path class="mk-halo" d={d} />
            <path class="mk-line" d={d} />
          </>
        ) : null}
      </svg>
    </span>
  );
}

function Drift() {
  return (
    <table class="fg-drift">
      <thead>
        <tr>
          <th scope="col">Declared in DESIGN.md</th>
          <th scope="col">On the page</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <Cut page="after" view={[32, 122, 456, 190]} />
            Headlines in Barlow Condensed
          </td>
          <td>
            <Cut page="before" view={[296, 181, 688, 287]} mark={[311, 201, 662, 153]} />A headline
            in Inter
          </td>
        </tr>
        <tr>
          <td>
            <Cut page="after" view={[34, 596, 290, 121]} />
            Black buttons, 4px corners
          </td>
          <td>
            <Cut page="before" view={[431, 446, 240, 100]} mark={[438, 463, 226, 67]} />A purple
            button, 12px corners
          </td>
        </tr>
      </tbody>
    </table>
  );
}

// ── one address, two readers ─────────────────────────────────────────────────
function Readers() {
  return (
    <dl class="fg-read">
      <div>
        <dd>
          <Cut page="after" view={[0, 0, W, 1118]} />
        </dd>
        <dt>What a visitor gets</dt>
      </div>
      <div>
        <dd>
          <span class="pic fg-blank">403 Forbidden</span>
        </dd>
        <dt>What GPTBot gets</dt>
      </div>
    </dl>
  );
}

const DRAWINGS = {
  checks: {
    draw: Checks,
    caption: 'The four results of a scan, each from 0 to 100, with the end you want in green.',
  },
  points: {
    draw: Points,
    caption: 'The example page from our home page. Every habit adds its points once.',
  },
  drift: {
    draw: Drift,
    caption: 'A made-up bakery app, before and after someone forgot its design rules.',
  },
  readers: {
    draw: Readers,
    caption: 'One address, two answers. The page is fine, and an AI assistant never sees it.',
  },
};
export type Drawing = keyof typeof DRAWINGS;

export function Figure({ name }: { name: Drawing }) {
  const { draw: Draw, caption } = DRAWINGS[name];
  return (
    <figure class="fg">
      <Draw />
      <figcaption class="pic-cap">{caption}</figcaption>
    </figure>
  );
}

export const FIGURE_CSS = `
  ${TRACK_CSS}
  .fg table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
  .fg .pic-cap{margin-top:22px}
  .fg th{text-align:left;font-weight:400}

  .fg-checks{display:grid;gap:24px}
  .fg-checks dt{font-size:18px;font-weight:600;line-height:1.35;color:var(--d-text)}
  .fg .trk i{background:rgba(244,245,242,0.2)}
  .fg .trk-lower i:first-child,.fg .trk-higher i:last-child{background:var(--clean-dark)}
  .fg .trk-t{color:var(--d-text-2)}
  .fg .trk-t b{color:var(--d-text)}

  .fg-pts{font-size:16px;line-height:1.3;color:var(--d-text)}
  .fg-pts th:first-child{width:192px;padding:5px 12px 5px 0}
  .fg-pts tr>:last-child{width:64px;text-align:right;font-weight:600}
  .fg-pts thead{font-size:14px;color:var(--d-text-2)}
  .fg-pts thead tr>:last-child{font-weight:400;padding-bottom:7px}
  .fg-bar{position:relative}
  .fg-bar::before,.fg-bar::after{content:'';position:absolute;top:0;bottom:0;border-left:1px solid rgba(244,245,242,0.32)}
  .fg-bar::before{left:var(--at-mild)}
  .fg-bar::after{left:var(--at-heavy)}
  .fg-pts thead .fg-bar::before,.fg-pts thead .fg-bar::after{top:auto;height:6px}
  .fg-pts thead span:not(.sr-only){position:absolute;bottom:8px;left:var(--at-mild)}
  .fg-pts thead span+span{left:var(--at-heavy) !important}
  .fg-bar i{position:absolute;top:9px;height:14px;background:var(--heavy-dark);border-radius:2px}
  .fg-pts tfoot tr>*{padding:14px 0 0 !important;font-size:18px;font-weight:600}
  .fg-pts tfoot .fg-bar i{top:20px;background:var(--d-text)}

  .fg-drift{table-layout:fixed;font-size:15px;line-height:1.45;color:var(--d-text)}
  .fg-drift th{padding:0 0 10px;color:var(--d-text-2)}
  .fg-drift td{padding:0 0 24px;vertical-align:top}
  .fg-drift tr:last-child td{padding-bottom:0}
  .fg-drift tr>:first-child{padding-right:10px}
  .fg-drift tr>:last-child{padding-left:10px}
  .fg-drift .pic{margin-bottom:9px}

  .fg-read{display:grid;grid-template-columns:1fr 1fr;gap:20px;font-size:16px;line-height:1.4;color:var(--d-text)}
  .fg-read dt{margin-top:11px;font-weight:600}
  .fg-blank{aspect-ratio:1280/1118;padding:7% 8%;font-family:Georgia,'Times New Roman',serif;font-size:clamp(17px,1.9vw,24px);font-weight:700;line-height:1.2;color:var(--text)}

  @media(max-width:640px){
    .fg-pts{font-size:15px}
    .fg-pts th:first-child{width:132px}
    .fg-pts tr>:last-child{width:44px}
    .fg-drift tr>:first-child{padding-right:6px}
    .fg-drift tr>:last-child{padding-left:6px}
    .fg-read{gap:12px}
  }
`;
