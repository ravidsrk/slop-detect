/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// What the pages that run a scan have in common: the drawing shown while one runs, the
// messages under the form, and the script that proves a person asked. The behaviour that
// goes with them is in scan.client.js.

import { readFileSync } from 'node:fs';

export const SCAN_CLIENT = readFileSync(new URL('./scan.client.js', import.meta.url), 'utf8');

export const TurnstileTag = () => (
  <script
    src="https://challenges.cloudflare.com/turnstile/v0/api.js"
    async
    defer
    onerror="window.__noTurnstile=true"
  />
);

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

// The frame stays on a block for most of two seconds, then moves to the next one.
const STOPS = BLOCKS.filter((b) => b[4]);
const LOOK = [...STOPS, STOPS[0]]
  .map(([x, y, w, h], i) => {
    const at = (n: number) => `${((n / STOPS.length) * 100).toFixed(1)}%`;
    const when = i < STOPS.length ? `${at(i)},${at(i + 0.78)}` : '100%';
    return `${when}{left:${(x - 1.4).toFixed(1)}%;top:${(y - 1.6).toFixed(1)}%;width:${(w + 2.8).toFixed(1)}%;height:${(h + 3.2).toFixed(1)}%}`;
  })
  .join('');

export function WaitSheet() {
  return (
    <div class="pic wait-sheet" aria-hidden="true">
      {BLOCKS.map(([x, y, w, h]) => (
        <i style={`left:${x}%;top:${y}%;width:${w}%;height:${h}%`} />
      ))}
      <div class="wait-frame">
        <b />
        <b />
        <b />
        <b />
      </div>
    </div>
  );
}

export const SCAN_CSS = `
  .scan-msg{margin-top:14px;font-size:16px;line-height:1.5;color:var(--heavy-text)}
  .scan-msg:empty{display:none}
  .scan-msg b{display:block;font-weight:600}
  .scan-msg code{font-family:var(--mono);font-size:14px;overflow-wrap:anywhere}
  .scan:has([aria-invalid=true]){border-color:var(--heavy)}
  .is-http .scan-prefix{display:none}
  .is-http .scan-input{padding-left:16px}
  .examples{margin-top:18px;font-size:16px;color:var(--text-4)}
  .examples button{font:inherit;color:var(--text);background:none;border:0;cursor:pointer;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;padding:4px 0}
  .examples button:hover{color:var(--clean-text);text-decoration-thickness:2px}
  #turnstile-host:not(:empty){margin-top:18px}

  .wait-line{margin-top:26px;min-height:1.4em;font-size:20px;line-height:1.4;font-weight:600}
  #waitName{min-height:1.06em}
  #waitName:focus{outline:none}
  .wait-sheet{aspect-ratio:1280/1100}
  .wait-sheet i{position:absolute;background:var(--border);border-radius:3px}
  @keyframes look{${LOOK}}
  .wait-frame{position:absolute;left:3%;top:13.4%;width:44.8%;height:9.6%;animation:look ${STOPS.length * 2}s cubic-bezier(0.3,0,0.2,1) infinite}
  .wait-frame b{position:absolute;width:22px;height:22px;max-width:40%;max-height:40%;border:solid var(--heavy);border-width:3px 0 0 3px;top:0;left:0}
  .wait-frame b:nth-child(2){left:auto;right:0;border-width:3px 3px 0 0}
  .wait-frame b:nth-child(3){top:auto;bottom:0;left:auto;right:0;border-width:0 3px 3px 0}
  .wait-frame b:nth-child(4){top:auto;bottom:0;border-width:0 0 3px 3px}
`;
