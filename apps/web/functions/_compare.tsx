/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// Two scanned pages next to each other. Used by /compare/:a/:b (two results) and by the
// example on /compare, so what the example promises is what people get.
//
// The first page is always on the left and above the scale, the second on the right and
// below it. Position says which is which, so no colour has to.

import { longDate, Overview, buildResultView } from './_result.js';
import type { Finding } from './_result.js';

export type Side = { name: string; slim: any; findings: Finding[] };
export type Pair = { a: Side; b: Side; same: boolean; title: string; verdict: string };

export const sideOf = (slim: any, name: string): Side => ({
  name,
  slim,
  // Only what costs points: a habit that overlaps another one separates nothing here.
  findings: buildResultView(slim).findings.filter((f) => f.points),
});

// "example.com/pricing"
export function pageName(slim: any): string {
  let path = '';
  try {
    path = new URL(slim.finalUrl || slim.url).pathname.replace(/\/$/, '');
  } catch {
    // An address we can't read: the domain will do.
  }
  const name = `${slim.domain}${path}`;
  return name.length > 36 ? `${name.slice(0, 35)}…` : name;
}

// The page's address as people type it.
export const addressOf = (slim: any): string =>
  String(slim.finalUrl || slim.url || slim.domain)
    .replace(/^https:\/\//i, '')
    .replace(/\/$/, '');

// Where to compare this result with another page. The form then knows which scan to use and
// only has to run the other one.
export const compareUrl = (slim: any): string =>
  `/compare?a=${encodeURIComponent(addressOf(slim))}&scan=${slim.id}`;

// What to call the two, and which one comes out better. Two scans of one page are its
// before and after, so they go in the order they were made.
export function pairOf(one: any, two: any): Pair {
  const names = [pageName(one), pageName(two)];
  if (names[0] === names[1]) {
    const [first, last] = String(one.createdAt) <= String(two.createdAt) ? [one, two] : [two, one];
    const change = first.score - last.score;
    return {
      a: sideOf(first, 'Earlier'),
      b: sideOf(last, 'Later'),
      same: true,
      title: `What changed on ${names[0]}`,
      verdict: !change
        ? `The score is still ${last.score}.`
        : `The score went ${change > 0 ? 'down' : 'up'} from ${first.score} to ${last.score}. ${
            change > 0 ? 'That is better.' : 'That is worse.'
          }`,
    };
  }
  const a = sideOf(one, names[0]);
  const b = sideOf(two, names[1]);
  const gap = b.slim.score - a.slim.score;
  const [low, high] = gap > 0 ? [a, b] : [b, a];
  return {
    a,
    b,
    same: false,
    title: `${a.name} and ${b.name}`,
    verdict: gap
      ? `${low.name} comes out cleaner, with ${low.slim.score} points against ${high.slim.score}.`
      : `A tie: both score ${a.slim.score}.`,
  };
}

const at = (s: Side) => Math.max(0, Math.min(100, Number(s.slim.score) || 0));

// One 0-100 scale with both pages on it.
export function PairScale({ a, b }: { a: Side; b: Side }) {
  const say = (s: Side) => `${s.name}: ${at(s)} out of 100, ${s.slim.tier}.`;
  const pin = (s: Side, cls: string) => (
    <div class={`ps-row ${cls}${at(s) > 55 ? ' is-far' : ''}`} style={`--at:${at(s)}`}>
      <p class="ps-l">
        <span class="ps-n">{at(s)}</span>
        <span class="ps-w">
          <b>{s.name}</b>
          {s.slim.tier}
        </span>
      </p>
    </div>
  );
  const bands = [a, b].map((s) => `scale-${String(s.slim.tier).toLowerCase()}`).join(' ');
  return (
    <div class={`ps ${bands}`} role="img" aria-label={`${say(a)} ${say(b)} Lower is better.`}>
      {pin(a, 'ps-a')}
      <span class="sc-track">
        <i />
        <i />
        <i />
      </span>
      {pin(b, 'ps-b')}
    </div>
  );
}

// The top of both pages with the habits marked. `sheets` are the PageSheet ids.
export function PairPictures({
  a,
  b,
  sheets,
  link = true,
  as: Heading = 'h2',
}: {
  a: Side;
  b: Side;
  sheets: [string, string];
  /** Link to each page's own result. */
  link?: boolean;
  as?: any;
}) {
  return (
    <div class="pair">
      {[a, b].map((s, i) => {
        const url = link ? `/r/${s.slim.id}` : '';
        return (
          <section class="pair-s">
            <header class="pair-h">
              <Heading class="pair-n">{s.name}</Heading>
              <p>
                <b>{s.slim.score}</b>/100, {s.slim.tier}
              </p>
            </header>
            {s.slim.page ? (
              <Overview
                slim={s.slim}
                findings={s.findings}
                sheet={sheets[i]}
                resultUrl={url}
                caption={false}
              />
            ) : (
              <p class="pair-none">There is no outline of this page: the scan is an older one.</p>
            )}
            {link ? (
              <p class="pair-more">
                <a href={url}>See the full result</a>
                {s.slim.createdAt ? ` from ${longDate(s.slim.createdAt)}` : ''}
              </p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

type Row = { id: string; name: string; a: number; b: number };

// Every habit that either page has, those that separate them most first.
export function habitRows(a: Side, b: Side): Row[] {
  const rows = new Map<string, Row>();
  const add = (s: Side, key: 'a' | 'b') => {
    for (const f of s.findings) {
      const row = rows.get(f.id) || { id: f.id, name: f.name, a: 0, b: 0 };
      row[key] = f.points;
      rows.set(f.id, row);
    }
  };
  add(a, 'a');
  add(b, 'b');
  const gap = (r: Row) => Math.abs(r.a - r.b);
  return [...rows.values()].sort(
    (x, y) =>
      gap(y) - gap(x) || Math.max(y.a, y.b) - Math.max(x.a, x.b) || x.name.localeCompare(y.name)
  );
}

const habits = (n: number) => `${n} ${n === 1 ? 'habit' : 'habits'}`;

// "bolt.new has 2 habits that cal.com doesn't, and cal.com has 5 that bolt.new doesn't."
export function whoHasWhat({ a, b, same }: Pair, rows: Row[]): string {
  const onlyA = rows.filter((r) => r.a && !r.b).length;
  const onlyB = rows.filter((r) => r.b && !r.a).length;
  const both = rows.length - onlyA - onlyB;
  if (same) {
    if (!onlyA && !onlyB) return `Nothing came or went: it still has the same ${habits(both)}.`;
    const parts = [
      onlyA ? `${habits(onlyA)} went away` : '',
      onlyB ? `${onlyA ? onlyB : habits(onlyB)} came in` : '',
      both ? `${both} stayed` : '',
    ].filter(Boolean);
    return `${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
  }
  const only = [
    onlyA ? `${a.name} has ${habits(onlyA)} that ${b.name} doesn't.` : '',
    onlyB ? `${b.name} has ${habits(onlyB)} that ${a.name} doesn't.` : '',
  ];
  return [...only, both ? `They share ${both}.` : ''].filter(Boolean).join(' ');
}

const Columns = () => (
  <colgroup>
    <col />
    <col class="bf-mid" />
    <col />
  </colgroup>
);

// Points per habit, one page to each side of the name.
export function PairHabits({ pair }: { pair: Pair }) {
  const { a, b } = pair;
  const rows = habitRows(a, b);
  const most = Math.max(8, ...rows.flatMap((r) => [r.a, r.b]));
  // Older records, and overlapping rules that the engine counts once.
  const rest = (s: Side) => s.slim.score - s.findings.reduce((n, f) => n + f.points, 0);
  const bar = (n: number, cls: string) => (
    <td>
      <div class={`bf-c ${cls}${n ? '' : ' is-none'}`}>
        <span>{n}</span>
        <i style={`width:${((n / most) * 100).toFixed(1)}%`} />
      </div>
    </td>
  );
  const plain = (n: number) => <td>{n < 0 ? `−${-n}` : n}</td>;
  return (
    <table class="bf">
      <caption class="sr-only">
        Points per habit for {a.name} and {b.name}
      </caption>
      <Columns />
      <thead>
        <tr>
          <th scope="col">{a.name}</th>
          <td />
          <th scope="col">{b.name}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr>
            {bar(r.a, 'is-a')}
            <th scope="row">
              <a href={`/docs#rule-${r.id}`}>{r.name}</a>
            </th>
            {bar(r.b, 'is-b')}
          </tr>
        ))}
      </tbody>
      <tfoot>
        {rest(a) || rest(b) ? (
          <tr class="bf-rest">
            {plain(rest(a))}
            <th scope="row">Overlaps, counted once</th>
            {plain(rest(b))}
          </tr>
        ) : null}
        <tr>
          {plain(a.slim.score)}
          <th scope="row">Slop score</th>
          {plain(b.slim.score)}
        </tr>
      </tfoot>
    </table>
  );
}

// The checks that are not part of the score, for the pages that had them.
export function PairChecks({ pair }: { pair: Pair }) {
  const { a, b } = pair;
  const checks = [
    {
      name: 'Writing',
      better: 'Lower is better',
      of: (s: any) => s.axes?.copy?.score,
    },
    {
      name: 'Usability basics',
      better: 'Higher is better',
      of: (s: any) => s.craft?.score,
    },
    {
      name: 'Their own design rules',
      better: 'Higher is better',
      of: (s: any) => s.system?.score,
    },
  ]
    .map((c) => ({ ...c, a: c.of(a.slim), b: c.of(b.slim) }))
    .filter((c) => typeof c.a === 'number' || typeof c.b === 'number');
  if (!checks.length) return null;
  const cell = (n: unknown) => <td>{typeof n === 'number' ? n : 'Not checked'}</td>;
  return (
    <table class="bf bf-checks">
      <caption>Kept apart from the score, each from 0 to 100</caption>
      <Columns />
      <thead class="sr-only">
        <tr>
          <th scope="col">{a.name}</th>
          <td />
          <th scope="col">{b.name}</th>
        </tr>
      </thead>
      <tbody>
        {checks.map((c) => (
          <tr>
            {cell(c.a)}
            <th scope="row">
              {c.name}
              <small>{c.better}</small>
            </th>
            {cell(c.b)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const COMPARE_CSS = `
  /* both pages on one scale: the first above it, the second below */
  .ps{--off:#D3D5CC}
  .ps .sc-track i{height:16px}
  .ps-row{position:relative}
  .ps-a{padding-bottom:20px}
  .ps-b{padding-top:20px}
  .ps-row::before,.ps-row::after{content:'';position:absolute;left:calc(var(--at)*1%)}
  .ps-row::before{width:3px;height:28px;margin-left:-1.5px;background:var(--text)}
  .ps-a::before{top:calc(100% - 12px)}
  .ps-b::before{bottom:calc(100% - 12px)}
  .ps-row::after{margin-left:-7px;border:7px solid transparent}
  .ps-a::after{bottom:10px;border-top:9px solid var(--text);border-bottom:0}
  .ps-b::after{top:10px;border-bottom:9px solid var(--text);border-top:0}
  .ps-l{display:flex;align-items:center;gap:14px;margin-left:max(0px,calc(var(--at)*1% - 30px));line-height:1.3;color:var(--text-3)}
  .ps-n{font-size:52px;font-weight:600;line-height:1;letter-spacing:-0.045em;color:var(--text);font-variant-numeric:tabular-nums}
  .ps-w{min-width:0;font-size:16px}
  .ps-w b{display:block;font-size:18px;font-weight:600;color:var(--text);overflow-wrap:anywhere}
  .is-far .ps-l{flex-direction:row-reverse;text-align:right;margin-left:0;margin-right:max(0px,calc((100 - var(--at))*1% - 30px))}

  /* both pages on the green table */
  .field-band{--d-text-2:var(--f-text-2);--d-text-3:var(--f-text-3);background:var(--field);color:var(--d-text-2);padding:52px 0 56px}
  .field-band .ps{--off:rgba(244,245,242,0.2);--text:var(--d-text);--text-3:var(--d-text-2);--heavy:#E05A47;--clean:var(--clean-dark)}
  .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:48px}
  .pair-h{display:flex;align-items:baseline;justify-content:space-between;gap:6px 20px;margin-bottom:14px;color:var(--d-text)}
  .pair-n{font-family:var(--sans);font-size:20px;font-weight:600;line-height:1.3;letter-spacing:0;overflow-wrap:anywhere}
  .pair-h p{flex:none;font-size:17px;line-height:1.2}
  .pair-h b{font-size:24px;font-weight:600;letter-spacing:-0.02em}
  .pair .mk-tag [data-n]::before{content:none}
  .pair .tags-s{display:none}
  .pair-more{margin-top:14px;font-size:15px}
  .pair-more a{color:var(--d-text);text-decoration:underline;text-underline-offset:3px;font-weight:600}
  .pair-none{display:grid;place-items:center;aspect-ratio:1280/1100;padding:24px;text-align:center;border:1px solid var(--f-text-3);border-radius:4px}

  /* points per habit, growing outwards from the name */
  .bf{width:100%;margin-top:32px;border-collapse:collapse;table-layout:fixed;font-size:17px;line-height:1.35;font-variant-numeric:tabular-nums}
  .bf td,.bf th{padding:12px 0;border-bottom:1px solid var(--border);font-weight:400;vertical-align:middle}
  .bf-mid{width:290px}
  .bf tr>:nth-child(2){padding-left:16px;padding-right:16px;text-align:center}
  .bf tr>:first-child{text-align:right}
  .bf tr>:last-child{text-align:left}
  .bf thead th{font-size:18px;font-weight:600;padding-top:0;overflow-wrap:anywhere}
  .bf thead th,.bf thead td{border-bottom:1.5px solid var(--text)}
  .bf th a{text-decoration:underline;text-decoration-color:var(--border-btn);text-decoration-thickness:1px;text-underline-offset:4px}
  .bf th a:hover{text-decoration-color:var(--text)}
  .bf-c{display:flex;align-items:center;gap:10px}
  .bf-c.is-a{flex-direction:row;justify-content:flex-end}
  .bf-c.is-b{flex-direction:row-reverse;justify-content:flex-end}
  .bf-c i{display:block;height:14px;max-width:calc(100% - 34px);background:var(--text-4)}
  .is-a i{border-radius:3px 0 0 3px}
  .is-b i{border-radius:0 3px 3px 0}
  .bf-c span{font-weight:600}
  .bf-c.is-none{gap:0}
  .bf-c.is-none span{font-weight:400;color:var(--text-4)}
  .bf tr:hover i{background:var(--text)}
  .bf:not(.bf-checks) tbody tr:last-child>*{border-bottom:1.5px solid var(--text)}
  .bf tfoot td,.bf tfoot th{font-weight:600;border-bottom:0}
  .bf tfoot .bf-rest>*{font-weight:400;color:var(--text-4)}
  .bf-checks{margin-top:44px}
  .bf-checks caption{padding-bottom:12px;font-size:16px;color:var(--text-4)}
  .bf-checks tbody tr:first-child>*{border-top:1px solid var(--border)}
  .bf-checks tbody td{font-weight:600}
  .bf-checks small{display:block;font-size:15px;color:var(--text-4)}

  @media(max-width:900px){
    .pair{grid-template-columns:minmax(0,1fr);gap:40px}
    .field-band{padding:32px 0 36px}
  }
  @media(max-width:640px){
    .ps-l,.is-far .ps-l{flex-direction:row;text-align:left;margin:0}
    .ps-n{font-size:44px}
    .bf{font-size:16px}
    .bf-mid{width:46%}
    .bf tr>:nth-child(2){padding-left:10px;padding-right:10px}
    .bf thead th{font-size:16px}
    .bf-c{gap:7px}
    .bf-c i{max-width:calc(100% - 28px)}
  }
`;
