/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// The picture people see when somebody links to the site itself: the headline of the home
// page next to the marked-up example. build.mjs photographs it into public/og.png and
// public/brand/og-card.png.

import { readFileSync } from 'node:fs';
import { cardFrame } from '../functions/_card.js';
import { Overview } from '../functions/_result.js';
import { example, examplePair } from './example.js';

const CSS = `
  body{grid-template-columns:568px 632px}
  .c-field{padding:0 48px}
  .ov{width:420px;zoom:1.276}
  .s-h{margin-top:62px;font-family:var(--serif);font-weight:500;font-size:64px;line-height:1.06;letter-spacing:-0.022em}
  .s-p{margin-top:26px;font-size:28px;line-height:1.42;color:var(--text-2)}
`;

export function siteCard(): string {
  const { a } = examplePair();
  const { width, height } = example.views.desktop;
  const photo = readFileSync(new URL('../public/specimen/before-desktop.webp', import.meta.url));
  return cardFrame({
    css: CSS,
    text: (
      <>
        <p class="s-h">Does your landing page look like everyone else’s?</p>
        <p class="s-p">Paste a URL. See what gives it away, and how to fix it.</p>
      </>
    ),
    field: (
      <>
        <svg class="sheet" width="0" height="0">
          <defs>
            <g id="photo">
              <image
                href={`data:image/webp;base64,${photo.toString('base64')}`}
                width={width}
                height={height}
              />
            </g>
          </defs>
        </svg>
        <Overview
          slim={a.slim}
          findings={a.findings}
          sheet="photo"
          caption={false}
          numbered={false}
          width={420}
        />
      </>
    ),
    foot: 'slop-detect.com',
  });
}

if (import.meta.main) process.stdout.write(siteCard());
