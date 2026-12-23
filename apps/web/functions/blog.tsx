/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /blog: every post, newest first. The newest one opens the page with its drawing.
// The posts are in _posts.ts, the drawings in _figures.tsx.

import { raw } from 'hono/html';
import { FIGURE_CSS, Figure } from './_figures.js';
import { byline, newestFirst, unbroken } from './_posts.js';
import { jsonForScript } from './_render.js';
import { Page, ScanEnd } from './_ui.js';

const ORIGIN = 'https://slop-detect.com';
const DESCRIPTION =
  'Notes from building the scan: how the score works, where it falls short, and what changes when the rules do.';

const PAGE_CSS = `
  ${FIGURE_CSS}
  .bl-feature{display:block;margin-top:36px;padding-top:28px;border-top:1px solid var(--border)}
  .bl-feature-title{font-family:var(--serif);font-weight:500;font-size:clamp(24px,2.4vw,30px);line-height:1.2;letter-spacing:-0.012em;color:var(--text)}
  .bl-feature-sum{margin-top:12px;font-size:17px;line-height:1.6;color:var(--text-2)}
  .bl-foot{display:block;margin-top:12px;font-size:15px;line-height:1.5;color:var(--text-4)}
  .bl-feature:hover .bl-feature-title,.bl-link:hover .bl-link-title{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:4px}

  .bl-links{list-style:none;margin-top:28px;border-top:1.5px solid var(--text)}
  .bl-links li{border-bottom:1px solid var(--border)}
  .bl-link{display:grid;grid-template-columns:236px minmax(0,1fr);gap:0 32px;align-items:baseline;padding:26px 0 28px}
  .bl-link .bl-foot{grid-column:1;grid-row:1;margin:0}
  .bl-link-title{grid-column:2;font-family:var(--serif);font-weight:500;font-size:26px;line-height:1.25;letter-spacing:-0.012em;color:var(--text)}
  .bl-link-sum{grid-column:2;margin-top:8px;max-width:62ch;font-size:17px;line-height:1.6;color:var(--text-2)}
  @media(max-width:900px){
    .bl-link{display:flex;flex-direction:column;gap:8px;align-items:stretch}
    .bl-link .bl-foot{order:3}
    .bl-link-sum{margin:0}
    .bl-link-title{font-size:23px}
  }
`;

export async function onRequestGet({ request }) {
  const origin = new URL(request.url).origin;
  const posts = newestFirst();
  const [newest, ...rest] = posts;

  const jsonLd = jsonForScript({
    '@context': 'https://schema.org',
    '@type': 'Blog',
    '@id': `${ORIGIN}/blog`,
    name: 'Slop Detector blog',
    url: `${ORIGIN}/blog`,
    blogPost: posts.map((p) => ({
      '@type': 'BlogPosting',
      headline: p.title,
      datePublished: p.date,
      url: `${ORIGIN}/blog/${p.slug}`,
    })),
  });

  const doc = (
    <Page
      origin={origin}
      current="/blog"
      css={PAGE_CSS}
      head={
        <>
          <title>Blog · slop-detect</title>
          <meta name="description" content={DESCRIPTION} />
          <link rel="canonical" href={`${ORIGIN}/blog`} />
          <meta property="og:title" content="Slop Detector blog" />
          <meta property="og:description" content={DESCRIPTION} />
          <meta property="og:url" content={`${ORIGIN}/blog`} />
          <meta property="og:image" content={`${ORIGIN}/og.png`} />
          <script type="application/ld+json">{raw(jsonLd)}</script>
        </>
      }
    >
      <div class="split bl-research">
        <div class="split-text">
          <h1 class="display-page">Blog</h1>
          <p class="lead">
            Notes from building the scan: how the score works, where it falls short, and what
            changes when the rules do.
          </p>
          <a class="bl-feature" href={`${origin}/blog/${newest.slug}`}>
            <h2 class="bl-feature-title">{raw(unbroken(newest.title))}</h2>
            <p class="bl-feature-sum">{raw(unbroken(newest.summary))}</p>
            <span class="bl-foot">{byline(newest)}</span>
          </a>
        </div>
        <div class="split-field">
          <Figure name={newest.figure} />
        </div>
      </div>

      <section class="wrap sec" aria-labelledby="bl-more">
        <h2 class="h2" id="bl-more">
          Earlier posts
        </h2>
        <ol class="bl-links">
          {rest.map((p) => (
            <li>
              <a class="bl-link" href={`${origin}/blog/${p.slug}`}>
                <h3 class="bl-link-title">{raw(unbroken(p.title))}</h3>
                <p class="bl-link-sum">{raw(unbroken(p.summary))}</p>
                <span class="bl-foot">{byline(p)}</span>
              </a>
            </li>
          ))}
        </ol>
      </section>

      <ScanEnd id="blog-scan" origin={origin} heading="See how your page does">
        <p class="sec-p">It takes about 10 seconds and needs no account.</p>
      </ScanEnd>
    </Page>
  );

  return new Response('<!doctype html>' + doc.toString(), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600' },
  });
}
