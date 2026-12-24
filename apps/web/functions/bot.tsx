/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /bot: who "SlopDetector" is (A-08). Its user agent links here, so the reader is
// somebody who found it in a server log and wants to know what it did and how to stop it.
//
// The page says what the code does. When one of these changes, change the words too:
// functions/api/scan.ts and packages/cli/src/detector.ts (the browser visit), core's aeo.ts
// (the plain requests), and the schedules in .github/workflows.

import { AEO_SCANNER_USER_AGENT, SCANNER_USER_AGENT } from '@slop-detect/core';
import { Button, CodeBlock, Frame, Page, ScanEnd } from './_ui.js';

const ORIGIN = 'https://slop-detect.com';
const ISSUES = 'https://github.com/ravidsrk/slop-detect/issues';

const PAGE_CSS = `
  .bot-ua{display:grid;gap:26px}
  .bot-ua code{display:block;font-size:15px;line-height:1.5;color:var(--d-text);overflow-wrap:anywhere}
  .bot-ua dd{margin-top:7px;font-size:17px;line-height:1.5}
  .bot-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:48px 72px;align-items:start}
  .bot-code{display:grid;grid-template-columns:minmax(0,1fr);gap:22px}
  .bot-code p{margin-bottom:8px;font-size:16px;font-weight:600}
  @media(max-width:900px){.bot-two{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:560px){.bot-ua code{font-size:14px}}
`;

export async function onRequestGet({ request }: { request?: { url: string } } = {}) {
  const origin = request?.url ? new URL(request.url).origin : ORIGIN;
  const doc = (
    <Page
      origin={origin}
      css={PAGE_CSS}
      head={
        <>
          <title>SlopDetector in your logs · slop-detect</title>
          <link rel="canonical" href={`${ORIGIN}/bot`} />
          <meta
            name="description"
            content="SlopDetector is the scanner behind slop-detect. What it does on a page, when it comes, the user agents it sends, and how to keep it out."
          />
        </>
      }
    >
      <div class="split">
        <div class="split-text">
          <h1 class="display-page">SlopDetector opened one of your pages</h1>
          <p class="lead">
            It is the scanner behind slop-detect. Somebody wanted to know how much a page looks like
            a template, so it opened that page, measured it and left.
          </p>
          <p class="go">
            <Button variant="primary" href={`${origin}/`} label="Scan the page yourself" />
            <Button variant="outline" href="#keep-out" label="Keep it out" />
          </p>
        </div>
        <div class="split-field">
          <Frame>
            <dl class="bot-ua">
              <div>
                <dt>
                  <code>{SCANNER_USER_AGENT}</code>
                </dt>
                <dd>A browser that opens the page once and measures how it looks.</dd>
              </div>
              <div>
                <dt>
                  <code>{AEO_SCANNER_USER_AGENT}</code>
                </dt>
                <dd>A few plain requests that check whether AI tools can read the page.</dd>
              </div>
            </dl>
          </Frame>
          <p class="pic-cap">These are the names it sends, so this is what your log shows.</p>
        </div>
      </div>

      <section class="wrap sec">
        <div class="bot-two">
          <div>
            <h2 class="h2">What it does on the page</h2>
            <p class="sec-p">
              The browser loads the page with its styles, fonts and images, like any visitor's
              would, measures it at desktop width and for some checks at phone width, and closes. It
              clicks nothing, signs in nowhere, follows no links and keeps no cookies.
            </p>
            <p class="sec-p">
              The check for AI tools asks for the page itself, <code>/robots.txt</code>,{' '}
              <code>/llms.txt</code> and a Markdown copy of the page. A scan that compares a page
              with its design rules also asks for <code>/DESIGN.md</code>.
            </p>
            <p class="sec-p">
              It does not pretend to be Googlebot, GPTBot or anybody else's crawler.
            </p>
          </div>
          <div>
            <h2 class="h2">When it comes</h2>
            <p class="sec-p">
              When a person, or a program they run, asks about a page. They can do that here,
              through the API, or from their own computer, where the tool sends the same names.
            </p>
            <p class="sec-p">
              Some visits are scheduled. Once a month we open a short list of well-known sites, for
              the leaderboard and to test the scanner. When monitoring launches, we will also open
              each watched page once a day.
            </p>
            <p class="sec-p">
              What we keep, and for how long, is in the{' '}
              <a class="link" href={`${origin}/privacy.md`}>
                privacy policy
              </a>
              .
            </p>
          </div>
        </div>
      </section>

      <section class="wrap sec" id="keep-out" aria-labelledby="keep-out-h">
        <div class="bot-two">
          <div>
            <h2 class="h2" id="keep-out-h">
              How to keep it out
            </h2>
            <p class="sec-p">
              Refuse requests whose user agent contains <code>SlopDetector</code>. The scan then
              ends without a score.
            </p>
            <p class="sec-p">
              A rule in <code>robots.txt</code> does not stop it. That file is meant for crawlers,
              and a scan is a visit to one page that somebody asked for. We read the file only to
              report what it tells AI tools.
            </p>
            <p class="sec-p">
              Did it do something it shouldn't?{' '}
              <a class="link" href={ISSUES}>
                Tell us on GitHub
              </a>
              .
            </p>
          </div>
          <div class="bot-code">
            <div>
              <p>In nginx, inside the server block</p>
              <CodeBlock
                label="nginx rule"
                copy
                code={'if ($http_user_agent ~ SlopDetector) {\n  return 403;\n}'}
              />
            </div>
            <div>
              <p>In a Cloudflare rule with the action Block</p>
              <CodeBlock
                label="Cloudflare rule"
                copy
                wrap
                code={'(http.user_agent contains "SlopDetector")'}
              />
            </div>
          </div>
        </div>
      </section>

      <ScanEnd id="bot-scan" heading="See what it found" origin={origin}>
        <p class="sec-p">
          Enter the address from your log. You get the marks, the reasons and the score, the way the
          person who asked saw them.
        </p>
      </ScanEnd>
    </Page>
  );

  return new Response('<!doctype html>' + doc.toString(), {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
