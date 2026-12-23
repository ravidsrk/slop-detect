// Writes functions/_card-fonts.ts: the brand typefaces, cut down to the letters the share
// cards need. The cards are photographed without network access (#381), so the fonts have
// to travel with them.
//
//   bun apps/web/scripts/card-fonts.ts
//
// Only needed again when a card starts using another weight or other characters.

import { writeFileSync } from 'node:fs';

const latin = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '’‘“”–…';
const FACES = [
  { family: 'Newsreader', axes: 'opsz,wght@72,500', weight: 500, text: latin },
  { family: 'Libre Franklin', axes: 'wght@400', weight: 400, text: latin },
  { family: 'Libre Franklin', axes: 'wght@600', weight: 600, text: latin },
  { family: 'JetBrains Mono', axes: 'wght@700', weight: 700, text: 'slop-detect' },
];
// Google Fonts answers with woff2 only when the browser says it can read it.
const headers = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
};

const rules: string[] = [];
for (const f of FACES) {
  const query = `family=${f.family.replace(/ /g, '+')}:${f.axes}&text=${encodeURIComponent(f.text)}`;
  const css = await (await fetch(`https://fonts.googleapis.com/css2?${query}`, { headers })).text();
  const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\) format\('woff2'\)/.exec(css)?.[1];
  if (!url) throw new Error(`no woff2 for ${f.family} ${f.weight}`);
  const file = Buffer.from(await (await fetch(url, { headers })).arrayBuffer());
  rules.push(
    `@font-face{font-family:'${f.family}';font-weight:${f.weight};src:url(data:font/woff2;base64,${file.toString('base64')}) format('woff2')}`
  );
  console.log(`${f.family} ${f.weight}: ${(file.length / 1024).toFixed(1)} KB`);
}

writeFileSync(
  new URL('../functions/_card-fonts.ts', import.meta.url),
  `// Written by scripts/card-fonts.ts. Do not edit.
//
// Subsets of three typefaces under the SIL Open Font License 1.1
// (https://openfontlicense.org):
//   Newsreader       Copyright 2020 The Newsreader Project Authors
//                    (http://github.com/productiontype/Newsreader)
//   Libre Franklin   Copyright (c) 2015, Impallari Type (www.impallari.com)
//   JetBrains Mono   Copyright 2020 The JetBrains Mono Project Authors
//                    (https://github.com/JetBrains/JetBrainsMono)

export const CARD_FONTS = \`
${rules.join('\n')}
\`;
`
);
