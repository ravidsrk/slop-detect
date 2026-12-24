// What a reviewer reads on the pull request, and in the job summary: did it pass and why,
// what adds points and where, the other checks, and where to go next. The names and the
// measured facts come with the scan result (`name`, `found` and `problem`).

// How the action finds its own comment again.
export const STICKY_MARKER = '<!-- slop-detect-action -->';

// Parts of this text come from the scanned page. None of it may turn into a link, a
// picture, HTML, a mention, an issue reference or a table cell of its own.
const entity = (c) => `&#${c.charCodeAt(0)};`;
const plain = (v, max = 220) =>
  String(v ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/[@#](?=\w)|:\/\/|\bwww\.|[&<>\\`*_{}[\]()|~]/gi, (m) => {
      if (m === '@' || m === '#') return `${m}\u200b`;
      return m.length > 1 ? m.replace(/[:.]/, entity) : entity(m);
    });

const code = (v, max = 80) => {
  const text = String(v ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f`]+/g, ' ')
    .trim();
  const short = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  return `\`${short.replace(/\|/g, '\\|')}\``;
};

// One argument for a shell, ready for a code span. The address is the page's own, so it can
// hold anything, also what a shell would run.
const shellArg = (v) => {
  const text = String(v ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ')
    .trim()
    .replace(/`/g, '%60');
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
};

const counted = (list) => (list || []).filter((p) => p.triggered && !p.waived);
const named = (p) => plain(p.name || p.label || p.id);
// Names start with a capital. In the middle of a sentence only acronyms keep it.
const midSentence = (text) =>
  /^[A-Z]{2}/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1);

// The points a finding really adds. Two rules that see the same thing don't both count.
function pointsOf(p, axis) {
  const row = (axis?.evidence || []).find((e) => e?.id === p.id);
  return typeof row?.scoreDelta === 'number' ? row.scoreDelta : p.weight || 0;
}

// Why a finding can add nothing.
function whyNothing(p, result) {
  const rule = (result.adjustments || []).find((a) => a?.targetPatternId === p.id)?.ruleId || '';
  return /co_signal|co_occurrence/.test(rule)
    ? 'On its own this adds no points.'
    : 'Already counted with another finding.';
}

function placesOf(p) {
  const places = (p.locations || p.evidence?.locations || [])
    .map((l) => (typeof l === 'string' ? l : l?.selector))
    .filter((s) => typeof s === 'string' && s.trim());
  return [...new Set(places)].slice(0, 2).map((s) => code(s));
}

function findings(result) {
  const all = counted(result.patterns);
  const rows = all
    .filter((p) => p.weight > 0)
    .map((p) => ({ p, points: pointsOf(p, result) }))
    .sort((a, b) => b.points - a.points);
  const watched = all.filter((p) => !(p.weight > 0));
  const out = [];
  if (rows.length) {
    out.push(
      '| Points | Found on the page | Where |',
      '| ---: | :--- | :--- |',
      ...rows.map(({ p, points }) => {
        const says = [p.found ? plain(p.found) : '', points ? '' : whyNothing(p, result)];
        const what = [`**${named(p)}**`, says.filter(Boolean).join(' ')].filter(Boolean);
        return `| ${points} | ${what.join('<br>')} | ${placesOf(p).join('<br>')} |`;
      }),
      ''
    );
  } else {
    out.push('None of the design rules that add points found anything.', '');
  }
  if (watched.length) {
    const names = watched.map((p) => midSentence(named(p))).join(', ');
    out.push(`Seen, but worth no points yet: ${names}.`, '');
  }
  return out;
}

// One row per extra check, with what there is to fix.
function otherChecks(result) {
  const rows = [];
  const row = (name, says, goal, fixes = []) => {
    const shown = fixes.slice(0, 5);
    if (fixes.length > 5) shown.push(`and ${fixes.length - 5} more`);
    rows.push(`| ${name} | ${says} | ${goal} | ${shown.join('<br>')} |`);
  };
  const copy = result.axes?.copy;
  if (copy?.thin) {
    row('Writing', 'Too little text to judge', '');
  } else if (copy) {
    const found = counted(copy.patterns).filter((p) => p.weight > 0);
    const says = (p) => [`${named(p)}.`, p.found ? plain(p.found) : ''].join(' ').trim();
    row('Writing', `${copy.score} of 100, ${copy.tier}`, 0, found.map(says));
  }
  const system = result.system;
  if (system?.declared) {
    const drift = (system.drift || []).map((d) => plain(d.message));
    row('Your own design rules', `${system.score} of 100, ${system.tier}`, 100, drift);
  }
  const craft = result.craft || result.axes?.craft;
  if (craft && typeof craft.score === 'number') {
    row('Usability basics', `${craft.score} of 100`, 100, (craft.failed || []).map(named));
  }
  const aeo = result.aeo;
  if (aeo && typeof aeo.score === 'number') {
    const problems = (aeo.failed || []).map((c) => plain(c.problem || c.label || c.id));
    row('AI readability', `${aeo.score} of ${aeo.maxScore || 100}, ${aeo.tier}`, 100, problems);
  }
  if (!rows.length) return [];
  return [
    '| Other checks | Result | Goal | To fix |',
    '| :--- | :--- | ---: | :--- |',
    ...rows,
    '',
  ];
}

// Rules that matched, but that the site's own files allow.
function allowed(result) {
  const list = (result.patterns || []).filter((p) => p.waived);
  const files = { config: 'your .sloprc.json', inline: 'a slop-ignore mark in the page' };
  const by = (p) => files[p.waiverSource] || 'your DESIGN.md';
  return [...new Set(list.map(by))].flatMap((file) => {
    const names = list.filter((p) => by(p) === file).map((p) => midSentence(named(p)));
    return [`Allowed by ${file}: ${names.join(', ')}.`, ''];
  });
}

function nextStep(result, link, folder) {
  const found = counted(result.patterns).length > 0;
  if (link) {
    return found
      ? [
          `[**See each finding marked on the page**](${link}), with a prompt your coding agent can use to fix them.`,
          '',
        ]
      : [`[See the full result](${link})`, ''];
  }
  // A folder is scanned through a local address that is gone when someone reads this.
  const page = folder || result.finalUrl || result.url;
  if (!found || !page || page.length > 1000) return [];
  const command = `\`npx slop-detect ${shellArg(page)} --fix-prompt\``;
  const first = folder ? 'build the site and ' : '';
  return [`For a prompt your coding agent can use, ${first}run ${command}`, ''];
}

export function reportBody(apiBase, result, gate, { withMarker, folder } = {}) {
  const base = apiBase.replace(/\/+$/, '');
  const link = result.resultUrl || (result.id ? `${base}/r/${result.id}` : null);
  const verb = gate.mode === 'report-only' ? '' : gate.passed ? ' passed' : ' failed';
  const why = gate.mode === 'report-only' ? '' : `${plain(gate.reason, 600)} `;
  const together =
    typeof result.unifiedScore === 'number' && result.unifiedScore !== result.score
      ? ` Design and writing together score ${result.unifiedScore}${verb ? ', and a limit looks at that number' : ''}.`
      : '';

  const lines = [
    withMarker ? STICKY_MARKER : null,
    `### slop-detect${verb}: ${result.score} of 100, ${result.tier}`,
    '',
    `${why}Lower is better. Clean is 0 to 9, Mild is 10 to 27, Heavy is 28 and up.${together}`,
    '',
    ...findings(result),
    ...allowed(result),
    ...otherChecks(result),
    ...nextStep(result, link, folder),
    `<sub>[slop-detect](https://slop-detect.com), rules ${plain(result.definitionsVersion)}. A match with common template habits, not a verdict on who made the page.</sub>`,
  ];
  return lines.filter((l) => l !== null).join('\n');
}
