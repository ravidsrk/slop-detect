/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /blog/<slug>     the post
// GET /blog/<slug>.md  the same post as Markdown
//
// Both are written from _posts.ts, so they can't drift apart.

import { raw } from 'hono/html';
import { FIGURE_CSS, Figure } from '../_figures.js';
import { byline, getPost, mdToHtml, newestFirst, unbroken } from '../_posts.js';
import { jsonForScript } from '../_render.js';
import { Frame, Message, Page, ScanEnd } from '../_ui.js';

const ORIGIN = 'https://slop-detect.com';

const PAGE_CSS = `
  ${FIGURE_CSS}
  .bp-back{display:inline-block;margin-bottom:22px;font-size:15px;color:var(--text-3);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
  .bp-back:hover{color:var(--text)}
  .bp-title{font-size:clamp(31px,3.1vw,42px);line-height:1.14}
  .bp-by{margin-top:20px;font-size:15px;color:var(--text-4)}

  .bp-body{display:grid;grid-template-columns:minmax(0,680px) minmax(0,280px);justify-content:space-between;gap:56px;padding-top:64px;align-items:start}
  .bp-note{margin-bottom:34px;border:1px solid var(--border-btn);border-radius:8px;padding:18px 20px;font-size:16px;line-height:1.6;color:var(--text-2)}
  .bp-note strong{display:block;color:var(--text)}
  .bp-note a,.prose a{color:var(--text);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
  .bp-note a:hover,.prose a:hover{color:var(--clean-text);text-decoration-thickness:2px}

  .prose{font-family:var(--sans);font-size:18px;line-height:1.7;color:var(--text-2)}
  .prose h2{font-family:var(--serif);font-weight:500;font-size:30px;line-height:1.2;letter-spacing:-0.014em;color:var(--text);margin:46px 0 14px}
  .prose h3{font-family:var(--sans);font-weight:600;font-size:20px;line-height:1.35;color:var(--text);margin:32px 0 8px}
  .prose h4{font-family:var(--sans);font-weight:600;font-size:18px;line-height:1.35;color:var(--text);margin:26px 0 6px}
  .prose p{margin:0 0 20px}
  .prose ul{margin:0 0 20px;padding-left:22px}
  .prose li{margin:10px 0}
  .prose li::marker{color:var(--text-4)}
  .prose code{font-family:var(--mono);font-size:0.88em;color:var(--text);overflow-wrap:anywhere}
  .prose pre{background:#16170F;border-radius:8px;padding:20px 22px;overflow:auto;margin:0 0 22px;font-size:14px;line-height:1.7}
  .prose pre code{font-size:inherit;color:var(--d-text-2);white-space:pre-wrap;overflow-wrap:anywhere}

  .bp-more{position:sticky;top:96px;padding-top:16px}
  .bp-more h2{font-size:16px;font-weight:600;line-height:1.4;color:var(--text)}
  .bp-more ul{list-style:none;margin-top:4px}
  .bp-more li a{display:block;padding:12px 0;border-bottom:1px solid var(--border);font-size:16px;line-height:1.45;color:var(--text-2)}
  .bp-more li a:hover{color:var(--text);text-decoration:underline;text-underline-offset:3px}
  .bp-list{list-style:none;margin-top:20px;display:grid;gap:12px;font-size:17px;line-height:1.45}
  .bp-md{margin-top:16px;font-size:15px;line-height:1.5;color:var(--text-4)}

  @media(max-width:900px){
    .bp-body{grid-template-columns:minmax(0,1fr);gap:48px;padding-top:40px}
    .bp-more{position:static}
    .prose{font-size:17px}
    .prose h2{font-size:26px;margin-top:38px}
  }
`;

export async function onRequestGet({ params, request }) {
  const origin = new URL(request.url).origin;
  const rawSlug = String(params.slug || '');
  const wantsMd = rawSlug.endsWith('.md');
  const post = getPost(wantsMd ? rawSlug.slice(0, -3) : rawSlug);

  if (!post && wantsMd) {
    return new Response('Post not found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  if (!post) {
    const gone = (
      <Page
        head={
          <>
            <title>Post not found · slop-detect</title>
            <meta name="robots" content="noindex" />
          </>
        }
        css={PAGE_CSS}
        origin={origin}
        current="/blog"
        mainClass="is-full"
      >
        <Message
          heading="This post doesn't exist"
          field={
            <Frame>
              <p class="frame-h">Nothing here to read.</p>
              <p class="frame-p">The list has every post we wrote.</p>
            </Frame>
          }
        >
          <p class="lead">The address may be mistyped. Were you looking for one of these?</p>
          <ul class="bp-list">
            {newestFirst().map((p) => (
              <li>
                <a class="link" href={`${origin}/blog/${p.slug}`}>
                  {raw(unbroken(p.title))}
                </a>
              </li>
            ))}
          </ul>
        </Message>
      </Page>
    );
    return new Response('<!doctype html>' + gone.toString(), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  if (wantsMd) {
    const note = post.note ? `**Update:** ${post.note}\n\n` : '';
    return new Response(`# ${post.title}\n\n> ${post.summary}\n\n${note}${post.body}\n`, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=600',
      },
    });
  }

  const url = `${ORIGIN}/blog/${post.slug}`;
  const jsonLd = jsonForScript({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    '@id': url,
    headline: post.title,
    description: post.summary,
    datePublished: post.date,
    dateModified: post.date,
    url,
    isPartOf: { '@type': 'Blog', name: 'Slop Detector blog', url: `${ORIGIN}/blog` },
    author: { '@type': 'Person', name: 'Ravindra Kumar' },
  });

  const doc = (
    <Page
      origin={origin}
      current="/blog"
      css={PAGE_CSS}
      head={
        <>
          <title>{`${post.title} · slop-detect`}</title>
          <meta name="description" content={post.summary} />
          <link rel="canonical" href={url} />
          <link rel="alternate" type="text/markdown" href={`${url}.md`} />
          <meta property="og:type" content="article" />
          <meta property="og:title" content={post.title} />
          <meta property="og:description" content={post.summary} />
          <meta property="og:url" content={url} />
          <meta property="og:image" content={`${ORIGIN}/og.png`} />
          <meta name="twitter:card" content="summary_large_image" />
          <script type="application/ld+json">{raw(jsonLd)}</script>
        </>
      }
    >
      <article>
        <header class="split">
          <div class="split-text">
            <a class="bp-back" href={`${origin}/blog`}>
              All posts
            </a>
            <h1 class="display-page bp-title">{raw(unbroken(post.title))}</h1>
            <p class="lead">{raw(unbroken(post.summary))}</p>
            <p class="bp-by">
              <time datetime={post.date}>{byline(post)}</time>
            </p>
          </div>
          <div class="split-field">
            <Figure name={post.figure} />
          </div>
        </header>
        <div class="wrap bp-body">
          <div>
            {post.note ? (
              <aside class="bp-note" aria-label="Update">
                <strong>Since this was written</strong>
                {raw(mdToHtml(post.note))}
              </aside>
            ) : null}
            <div class="prose">{raw(mdToHtml(post.body))}</div>
          </div>
          <aside class="bp-more ruled" aria-labelledby="bp-more-h">
            <h2 id="bp-more-h">More posts</h2>
            <ul>
              {newestFirst()
                .filter((p) => p.slug !== post.slug)
                .map((p) => (
                  <li>
                    <a href={`${origin}/blog/${p.slug}`}>{raw(unbroken(p.title))}</a>
                  </li>
                ))}
            </ul>
            <p class="bp-md">
              This post is also available as{' '}
              <a class="link" href={`${url}.md`}>
                Markdown
              </a>
              .
            </p>
          </aside>
        </div>
      </article>

      <ScanEnd id="post-scan" origin={origin} heading="See how your page does">
        <p class="sec-p">It takes about 10 seconds and needs no account.</p>
      </ScanEnd>
    </Page>
  );

  return new Response('<!doctype html>' + doc.toString(), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600' },
  });
}
