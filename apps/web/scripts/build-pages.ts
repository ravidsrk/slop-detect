// Writes the static pages from their sources in apps/web/pages.
//
//   bun run pages:build
//
// These pages are plain files in production (`wrangler pages deploy public`), so the
// output is committed. Run this after changing anything they use: a page source, a shared
// component or style in functions/, or a rule in @slop-detect/core. static-pages.test.js
// compares the committed files with a fresh build and fails when they differ.

import { writeFileSync } from 'node:fs';
import { staticPages } from '../pages/index.js';

for (const page of staticPages()) {
  writeFileSync(new URL(`../public/${page.path}`, import.meta.url), page.text);
  console.log(`${page.path}: ${(page.text.length / 1024).toFixed(0)} KB`);
}
