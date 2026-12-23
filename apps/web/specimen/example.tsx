/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// The example on the home page: the landing page of a made-up product, marked up by the
// real scanner, and the same page after the fixes. Everything it says (labels, points,
// positions, both scores, the finding and the prompt) comes from specimen.json, which
// build.mjs writes from a real scan. Rendered into public/index.html by
// `bun run pages:build`.

import { readFileSync } from 'node:fs';
import { sideOf } from '../functions/_compare.js';
import type { Side } from '../functions/_compare.js';
import { slimResult } from '../functions/_data.js';
import { bracketPath, nameWidth } from '../functions/_pagemap.js';
import type { Rect } from '../functions/_pagemap.js';
import { FindingItem, assembleFixPrompt, buildResultView } from '../functions/_result.js';
import { Scale } from '../functions/_ui.js';

const spec = JSON.parse(readFileSync(new URL('./specimen.json', import.meta.url), 'utf8'));
export const example = spec;

type View = { width: number; height: number; marks: any[] };

// Where a label sits next to its frame, in percent of the picture. `gap` is in pixels.
function tagAt(m: any): string {
  const right = 100 - m.left - m.width;
  const below = m.top + m.height;
  switch (m.tag) {
    case 'below-start':
      return `left:${m.left}%;top:${below}%;margin:8px 0 0`;
    case 'below-end':
      return `right:${right}%;top:${below}%;margin:8px 0 0`;
    case 'after':
      return `left:${m.left + m.width}%;top:${m.top}%;margin:0 0 0 8px`;
    case 'before':
      return `right:${100 - m.left}%;top:${m.top}%;margin:0 8px 0 0`;
    case 'above-end':
      return `right:${right}%;bottom:${100 - m.top}%;margin:0 0 8px`;
    case 'inside-start':
      return `left:${m.left}%;top:${m.top}%;margin:12px 0 0 12px`;
    default:
      return `left:${m.left}%;bottom:${100 - m.top}%;margin:0 0 8px`;
  }
}

// Habits in one place share a label: side by side where that fits next to the frame, else
// one below the other. `from` is the narrowest the picture is shown, in pixels.
function lineClass(m: any, from: number): string {
  if (m.habits.length < 2) return '';
  const end = m.left + m.width;
  const room =
    m.tag === 'before'
      ? m.left
      : m.tag === 'after'
        ? 100 - end
        : m.tag.endsWith('-end')
          ? end
          : 100 - m.left;
  const line = m.habits.map((h: any) => `${h.label} ${h.points}`).join('');
  const needs = nameWidth(line) + (m.habits.length - 1) * 17 + 8;
  const fits = (width: number) => (room / 100) * width >= needs;
  return fits(from) ? 'is-line' : fits(560) ? 'is-line-560' : '';
}

// The frames and labels for one version of the picture.
export function Marked({
  view,
  cls,
  arm,
  from,
}: {
  view: View;
  cls: string;
  arm: number;
  from: number;
}) {
  // Frames sit just outside what they mark, but never leave the picture.
  const pad = arm * 0.22;
  const d = view.marks
    .map((m) => {
      const x = Math.max(4, (m.left / 100) * view.width - pad);
      const y = Math.max(4, (m.top / 100) * view.height - pad);
      const right = Math.min(view.width - 4, ((m.left + m.width) / 100) * view.width + pad);
      const bottom = Math.min(view.height - 4, ((m.top + m.height) / 100) * view.height + pad);
      return bracketPath([x, y, right - x, bottom - y] as Rect, arm);
    })
    .join('');
  return (
    <div class={`ex-marks ${cls}`} aria-hidden="true">
      <svg class="mks" viewBox={`0 0 ${view.width} ${view.height}`}>
        <path class="mk-halo" d={d} />
        <path class="mk-line" d={d} />
      </svg>
      {view.marks.map((m) => (
        <span class={`mk-tag ${lineClass(m, from)}`.trim()} style={tagAt(m)}>
          {m.habits.map((h: any) => (
            <span>
              {h.label} {h.points}
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}

function Picture({ name, alt, lazy }: { name: string; alt: string; lazy?: boolean }) {
  const { desktop, phone } = spec.views as { desktop: View; phone: View };
  return (
    <picture class={`ex-${name}`}>
      <source
        media="(max-width:640px)"
        srcset={`/specimen/${name}-phone.webp`}
        width={phone.width}
        height={phone.height}
      />
      <img
        src={`/specimen/${name}-desktop.webp`}
        width={desktop.width}
        height={desktop.height}
        alt={alt}
        loading={lazy ? 'lazy' : undefined}
        decoding="async"
      />
    </picture>
  );
}

// The hero's green table. Two radio buttons switch the page before and after, so it works
// from the keyboard and without a script.
export function HeroExample() {
  const { before, after, views } = spec;
  const list = views.desktop.marks
    .flatMap((m: any) => m.habits)
    .map((h: any) => `${h.label.toLowerCase()} (${h.points})`)
    .join(', ');
  return (
    <fieldset class="ex" id="example">
      <legend class="sr-only">An example page, before and after the fixes</legend>
      <input class="sr-only" type="radio" name="example" id="exBefore" checked />
      <input class="sr-only" type="radio" name="example" id="exAfter" />
      <div class="pic ex-pic">
        <Picture
          name="before"
          alt={`An example landing page with ${before.habits} habits marked: ${list}.`}
        />
        <Picture
          name="after"
          lazy
          alt="The same product after the fixes: its own typeface, one flat color, and the product itself instead of icon cards."
        />
        <Marked view={views.desktop} cls="is-wide" arm={26} from={430} />
        <Marked view={views.phone} cls="is-narrow" arm={15} from={280} />
      </div>
      <div class="ex-bar">
        <div class="ex-seg">
          <label for="exBefore">Before</label>
          <label for="exAfter">After the fixes</label>
        </div>
        <p class="ex-num ex-before">
          <b>{before.score}</b>/100, {before.tier}
        </p>
        <p class="ex-num ex-after">
          <b>{after.score}</b>/100, {after.tier}
        </p>
      </div>
      {/* The number is in words just above, so the drawing needs no second reading. */}
      <div class="ex-scale" aria-hidden="true">
        <Scale score={before.score} tier={before.tier} dark />
      </div>
      <p class="pic-cap ex-before">
        We made this page up to show the marks. Its {before.habits} habits add up to {before.score}{' '}
        points.
      </p>
      <p class="pic-cap ex-after">
        The same product with those habits gone. Nothing left to count.
      </p>
    </fieldset>
  );
}

// The example's result, built by the code that builds every result page.
function exampleResult() {
  const slim: any = slimResult(spec.scan, 'example');
  return { slim, view: buildResultView(slim) };
}

// One finding from the example, exactly as a result page shows it.
export function ExampleFinding({ rule }: { rule: string }) {
  const { view } = exampleResult();
  const f = view.findings.find((x) => x.id === rule);
  if (!f) throw new Error(`the example page has no finding for ${rule}`);
  const { width, height } = spec.views.desktop;
  return (
    <>
      <svg class="sheet" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <g id="pg-example">
            <image href="/specimen/before-desktop.webp" width={width} height={height} />
          </g>
        </defs>
      </svg>
      <FindingItem as="div" f={f} page={{ width, height }} sheet="pg-example" />
    </>
  );
}

// The same product before and after, as the two sides of a comparison.
export const exampleSheets: [string, string] = ['pg-before', 'pg-after'];
export function examplePair(): { a: Side; b: Side } {
  const { before, after } = spec.outlines;
  return {
    a: sideOf({ ...exampleResult().slim, page: before }, 'Before'),
    b: sideOf({ ...spec.after, triggered: [], page: after }, 'After'),
  };
}
export function ExampleSheets() {
  const { width, height } = spec.views.desktop;
  return (
    <svg class="sheet" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        {['before', 'after'].map((name, i) => (
          <g id={exampleSheets[i]}>
            <image href={`/specimen/${name}-desktop.webp`} width={width} height={height} />
          </g>
        ))}
      </defs>
    </svg>
  );
}

// The part of the example's fix prompt that deals with one finding.
export function examplePrompt(rule: string): string {
  const { slim, view } = exampleResult();
  const n = view.fixes.findIndex((f) => f.id === rule) + 1;
  const parts = assembleFixPrompt(slim, view).split(/^(?=### )/m);
  const part = parts.find((p) => p.startsWith(`### ${n}. `));
  if (!n || !part) throw new Error(`the example's prompt says nothing about ${rule}`);
  return part.trim();
}

export const EXAMPLE_CSS = `
  .ex{border:0;min-width:0;position:relative}
  .ex-pic{container-type:inline-size;aspect-ratio:${spec.views.desktop.width}/${spec.views.desktop.height}}
  .ex-pic picture{position:absolute;inset:0}
  .ex-pic img{display:block;width:100%;height:100%;object-fit:cover}
  .ex-marks{position:absolute;inset:0}
  .ex-marks .mks{position:absolute;inset:0;width:100%;height:100%}
  .ex-marks.is-narrow{display:none}
  .is-line span,.is-line-560 span{display:inline}
  .is-line span+span,.is-line-560 span+span{margin-left:8px;padding-left:8px;border-left:1px solid rgba(251,251,249,0.45)}
  @container (max-width:559px){
    .is-line-560 span{display:block}
    .is-line-560 span+span{margin-left:0;padding-left:0;border-left:0}
  }
  .ex-after{visibility:hidden}
  p.ex-after{display:none}
  .ex-bar{display:flex;align-items:center;justify-content:space-between;gap:12px 20px;flex-wrap:wrap;margin-top:18px}
  .ex-seg{display:flex;border:1px solid rgba(244,245,242,0.4);border-radius:6px}
  .ex-seg label{padding:9px 15px;font-size:15px;font-weight:600;line-height:1.2;color:var(--d-text);border-radius:5px;cursor:pointer}
  .ex-seg label:hover{text-decoration:underline;text-underline-offset:3px}
  .ex-num{font-size:18px;line-height:1.2;color:var(--d-text)}
  .ex-num b{font-size:30px;font-weight:600;letter-spacing:-0.02em}
  .ex-scale{margin-top:10px}
  #exBefore:checked~.ex-bar [for=exBefore],#exAfter:checked~.ex-bar [for=exAfter]{background:var(--d-text);color:var(--text)}
  #exBefore:focus-visible~.ex-bar [for=exBefore],#exAfter:focus-visible~.ex-bar [for=exAfter]{outline:2px solid var(--clean-dark);outline-offset:3px}
  #exAfter:checked~.ex-pic .ex-before,#exAfter:checked~.ex-pic .ex-marks{visibility:hidden}
  #exAfter:checked~.ex-pic .ex-after{visibility:visible}
  #exAfter:checked~p.ex-before,#exAfter:checked~.ex-bar p.ex-before{display:none}
  #exAfter:checked~p.ex-after,#exAfter:checked~.ex-bar p.ex-after{display:block;visibility:visible}
  #exAfter:checked~.ex-scale .scale{--at:${spec.after.score} !important}
  #exAfter:checked~.ex-scale .scale .sc-track i:nth-child(3){background:var(--off)}
  #exAfter:checked~.ex-scale .scale .sc-track i:nth-child(1){background:var(--clean-dark)}
  #exAfter:checked~.ex-scale .scale .sc-names span:nth-child(3){font-weight:400;color:var(--d-text-3)}
  #exAfter:checked~.ex-scale .scale .sc-names span:nth-child(1){font-weight:700;color:var(--d-text)}
  @media(max-width:640px){
    .ex-pic{aspect-ratio:${spec.views.phone.width}/${spec.views.phone.height}}
    .ex-marks.is-wide{display:none}
    .ex-marks.is-narrow{display:block}
  }
`;
