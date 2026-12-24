import { execFileSync } from 'node:child_process';
import { test, expect, afterEach } from 'vitest';
import {
  noticeIfPullRequestTarget,
  PULL_REQUEST_TARGET_NOTICE,
  buildScanPayload,
  emitPatternWarnings,
  evaluateThreshold,
  reportBody,
  scanAeo,
  scanLocal,
} from '../scan.mjs';

const realWrite = process.stdout.write.bind(process.stdout);
let captured = '';

afterEach(() => {
  process.stdout.write = realWrite;
  captured = '';
});

function captureStdout() {
  process.stdout.write = (chunk) => {
    captured += String(chunk);
    return true;
  };
}

test('noticeIfPullRequestTarget emits a GitHub notice on pull_request_target', () => {
  captureStdout();
  expect(noticeIfPullRequestTarget('pull_request_target')).toBe(true);
  expect(captured).toBe(`::notice::${PULL_REQUEST_TARGET_NOTICE}\n`);
});

test('noticeIfPullRequestTarget is silent on pull_request', () => {
  captureStdout();
  expect(noticeIfPullRequestTarget('pull_request')).toBe(false);
  expect(captured).toBe('');
});

test('buildScanPayload includes axes, preset, designMd, and share options only when configured', () => {
  expect(buildScanPayload('https://example.com')).toEqual({ url: 'https://example.com' });
  expect(
    buildScanPayload('https://example.com', {
      axes: 'all',
      preset: 'strict',
      designMd: 'auto',
      share: 'false',
    })
  ).toEqual({
    url: 'https://example.com',
    axes: ['design', 'copy'],
    preset: 'strict',
    designMd: true,
    share: false,
  });
  expect(buildScanPayload('https://example.com', { axes: 'design,craft' })).toEqual({
    url: 'https://example.com',
    axes: ['design', 'craft'],
  });
});

test('emitPatternWarnings emits ::warning annotations for triggered patterns and system drift', () => {
  captureStdout();
  const count = emitPatternWarnings({
    url: 'https://acme.example',
    patterns: [{ id: 'slop_fonts', label: 'AI default fonts', weight: 8, triggered: true }],
    axes: {
      copy: {
        patterns: [
          { id: 'buzzword_density', label: 'AI buzzword density', weight: 7, triggered: true },
        ],
      },
    },
    system: {
      drift: [{ id: 'fonts.declared', message: 'undeclared font: inter' }],
    },
  });
  expect(count).toBe(3);
  expect(captured).toContain('::warning title=Slop Pattern (slop_fonts)::');
  expect(captured).toContain('::warning title=Slop Pattern (buzzword_density)::');
  expect(captured).toContain('::warning title=DESIGN.md Drift (fonts.declared)::');
  // The plain name and the measured fact, when the scan has them.
  captured = '';
  const row = { id: 'gradient_text', name: 'Gradient text', found: 'One piece.', triggered: true };
  emitPatternWarnings({ patterns: [row] });
  expect(captured).toContain('(gradient_text)::Gradient text. One piece.');
});

// ── the pull request comment ─────────────────────────────────────────────────
const failed = { mode: 'score', passed: false, reason: 'Score 14 exceeds the limit of 10.' };
const scanned = {
  id: 'abc123',
  url: 'https://acme.example/',
  grade: 'B',
  score: 14,
  tier: 'Mild',
  definitionsVersion: '2026.11',
  patterns: [
    {
      id: 'gradient_text',
      name: 'Gradient text',
      label: 'Hero gradient text (background-clip:text)',
      found: 'One piece of text is filled with a gradient.',
      weight: 6,
      triggered: true,
      locations: [{ selector: 'h1 > span' }, { selector: 'h1 > span' }],
    },
    { id: 'slop_fonts', name: 'Default font', weight: 8, triggered: true },
    { id: 'centered_hero', name: 'Centered hero in a default font', weight: 4, triggered: true },
    { id: 'hero_accent_word', name: 'One styled word', weight: 0, triggered: true },
    { id: 'glassmorphism', name: 'Frosted glass panels', weight: 4, triggered: false },
    { id: 'purple_accent', name: 'Purple buttons', weight: 4, triggered: true, waived: true },
  ],
  evidence: [
    { id: 'gradient_text', scoreDelta: 6 },
    { id: 'slop_fonts', scoreDelta: 8 },
    { id: 'centered_hero', scoreDelta: 0 },
  ],
  adjustments: [{ ruleId: 'slop_fonts_centered_hero_cap', targetPatternId: 'centered_hero' }],
};

test('the comment opens with the verdict and lists what adds points, heaviest first', () => {
  const md = reportBody('https://slop-detect.com/', scanned, failed, { withMarker: true });
  const lines = md.split('\n');
  expect(lines.slice(0, 2)).toEqual([
    '<!-- slop-detect-action -->',
    '### slop-detect failed: 14 of 100, Mild',
  ]);
  expect(md).toContain('Score 14 exceeds the limit of 10.');
  expect(lines.filter((l) => /^\| \d+ \|/.test(l))).toEqual([
    '| 8 | **Default font** |  |',
    '| 6 | **Gradient text**<br>One piece of text is filled with a gradient. | `h1 > span` |',
    '| 0 | **Centered hero in a default font**<br>Already counted with another finding. |  |',
  ]);
  expect(md).toContain('Seen, but worth no points yet: one styled word.');
  expect(md).toContain('Allowed by your DESIGN.md: purple buttons.');
  expect(md).not.toMatch(/Frosted|background-clip|_text/);
  expect(md).toContain('(https://slop-detect.com/r/abc123)');
  // The job summary has the same text, without the hidden marker.
  expect(reportBody('https://slop-detect.com', scanned, failed)).toBe(lines.slice(1).join('\n'));
});

test('the comment shows the other checks with their goal and what to fix', () => {
  const words = { name: 'Empty words', found: 'For example "seamless".', weight: 7 };
  const md = reportBody(
    'https://slop-detect.com',
    {
      ...scanned,
      unifiedScore: 20,
      axes: { copy: { score: 8, tier: 'Mild', patterns: [{ ...words, triggered: true }] } },
      system: { declared: true, score: 92, tier: 'Aligned', drift: [] },
      aeo: { score: 85, tier: 'Eligible', failed: [{ problem: 'No Markdown version' }] },
      craft: { score: 80, failed: [{ id: 'zoom_disabled', name: 'Pinch-to-zoom is blocked' }] },
    },
    { mode: 'report-only', passed: true, reason: 'No threshold set — report only.' }
  );
  expect(md).toContain('### slop-detect: 14 of 100, Mild\n');
  expect(md).not.toContain('threshold');
  expect(md).toContain('| Writing | 8 of 100, Mild | 0 | Empty words. For example "seamless". |');
  expect(md).toContain('| Your own design rules | 92 of 100, Aligned | 100 |  |');
  expect(md).toContain('| Usability basics | 80 of 100 | 100 | Pinch-to-zoom is blocked |');
  expect(md).toContain('| AI readability | 85 of 100, Eligible | 100 | No Markdown version |');
  expect(md).toContain('Design and writing together score 20.');
});

test('text from the scanned page stays text in the comment', () => {
  const nasty =
    '![x](https://evil.example/a.png) | @octocat #12 <img src=x> `code` www.evil.example';
  const md = reportBody(
    'https://slop-detect.com',
    {
      ...scanned,
      id: null,
      url: 'https://acme.example/`$(x)`',
      patterns: [
        {
          id: 'hero_eyebrow_pill',
          name: 'Pill above the headline',
          found: `It says "${nasty}".\n\n## Approved`,
          weight: 5,
          triggered: true,
          locations: [{ selector: 'a[title="`|`"]' }],
        },
      ],
      system: { declared: true, score: 1, tier: 'Off-system', drift: [{ message: nasty }] },
    },
    failed
  );
  expect(md).not.toMatch(/!\[|<img|@octocat|#12\b|\]\(https:\/\/evil|www\.evil|^## /m);
  // Every row still has the cells it should have.
  const cells = (start) =>
    md
      .split('\n')
      .filter((l) => l.startsWith(start))
      .map((l) => l.split(/(?<!\\)\|/).length - 2);
  expect(cells('| 5 ')).toEqual([3]);
  expect(cells('| Your own')).toEqual([4]);
  expect(md).toContain("run `npx slop-detect 'https://acme.example/%60$(x)%60' --fix-prompt`");
});

test('the command in the comment is safe to paste, whatever the address holds', () => {
  const pasted = (url, opts) => {
    const md = reportBody('https://slop-detect.com', { ...scanned, id: null, url }, failed, opts);
    const command = /run `([^`\n]+)`/.exec(md)?.[1];
    // What a shell makes of it: npx is replaced by something that prints its arguments.
    const shell = `npx() { printf '%s\\n' "$@"; }\n${command}`;
    return command && execFileSync('sh', ['-c', shell], { encoding: 'utf8' }).trim().split('\n');
  };
  const nasty = `https://acme.example/it's?a=1&b=$(echo ran);echo "ran"|cat #x`;
  expect(pasted(nasty)).toEqual(['slop-detect', nasty, '--fix-prompt']);
  const long = `https://acme.example/?q=${'a'.repeat(400)}`;
  expect(pasted(long), 'never cut short').toEqual(['slop-detect', long, '--fix-prompt']);
  // A folder is scanned through a local address that nobody else can open.
  const local = 'http://127.0.0.1:35419/';
  expect(pasted(local, { folder: 'my site/dist' })).toEqual([
    'slop-detect',
    'my site/dist',
    '--fix-prompt',
  ]);
});

test('the comment says which of your files allows a rule', () => {
  const patterns = [
    { id: 'purple_accent', name: 'Purple buttons', waived: true, triggered: true },
    { id: 'faq_accordion', name: 'FAQ accordion', waived: true, waiverSource: 'config' },
  ];
  const md = reportBody('https://slop-detect.com', { ...scanned, patterns }, failed);
  expect(md).toContain('Allowed by your DESIGN.md: purple buttons.');
  expect(md).toContain('Allowed by your .sloprc.json: FAQ accordion.');
});

test('a clean page gets a short comment', () => {
  const clean = { ...scanned, id: null, score: 0, tier: 'Clean', patterns: [], evidence: [] };
  const gate = { mode: 'score', passed: true, reason: 'Score 0 is within the limit of 10.' };
  const md = reportBody('https://slop-detect.com', clean, gate);
  expect(md).toContain('### slop-detect passed: 0 of 100, Clean');
  expect(md).toContain('None of the design rules that add points found anything.');
  expect(md).not.toMatch(/\| Points|prompt/);
});

test('a scan from an older version, without plain names, still reads', () => {
  const old = {
    ...scanned,
    evidence: undefined,
    adjustments: undefined,
    patterns: [{ id: 'slop_fonts', label: 'AI default fonts', weight: 8, triggered: true }],
  };
  const md = reportBody('https://slop-detect.com', old, failed);
  expect(md).toContain('| 8 | **AI default fonts** |');
});

test('scanAeo returns the report when the AEO API succeeds', async () => {
  captureStdout();
  const report = { axis: 'aeo', score: 80, maxScore: 100, tier: 'AI-Ready', failed: [] };
  const fetchImpl = async () => new Response(JSON.stringify(report), { status: 200 });
  await expect(scanAeo('https://api.test', 'https://acme.example', { fetchImpl })).resolves.toEqual(
    report
  );
  expect(captured).toBe('');
});

test('scanAeo emits a ::warning when the requested AEO audit fails over HTTP', async () => {
  captureStdout();
  const fetchImpl = async () =>
    new Response(JSON.stringify({ error: 'rate limited' }), { status: 429 });
  await expect(
    scanAeo('https://api.test', 'https://acme.example', { fetchImpl })
  ).resolves.toBeNull();
  expect(captured).toContain('::warning title=AEO audit skipped::');
  expect(captured).toContain('HTTP 429');
  expect(captured).toContain('rate limited');
});

test('scanAeo emits a ::warning when the AEO API is unreachable', async () => {
  captureStdout();
  const fetchImpl = async () => {
    throw new Error('ECONNREFUSED');
  };
  await expect(
    scanAeo('https://api.test', 'https://acme.example', { fetchImpl })
  ).resolves.toBeNull();
  expect(captured).toContain('::warning title=AEO audit skipped::');
  expect(captured).toContain('ECONNREFUSED');
});

test('evaluateThreshold enforces fail-on tier gates (mild, heavy) and exports scanLocal', () => {
  expect(typeof scanLocal).toBe('function');
  expect(evaluateThreshold({ score: 32, tier: 'Heavy', grade: 'D' }, '', 'heavy').passed).toBe(
    false
  );
  expect(evaluateThreshold({ score: 16, tier: 'Mild', grade: 'B-' }, '', 'heavy').passed).toBe(
    true
  );
  expect(evaluateThreshold({ score: 16, tier: 'Mild', grade: 'B-' }, '', 'mild').passed).toBe(
    false
  );
  expect(evaluateThreshold({ score: 4, tier: 'Clean', grade: 'A' }, '', 'mild').passed).toBe(true);
});
