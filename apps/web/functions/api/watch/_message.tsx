/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// The page behind a link in an email: what happened, and what to do next. Shared by
// confirm.tsx and unsubscribe.tsx.
//
// The address of such a page contains a token. So it is never cached or indexed, and the
// browser passes it on to no other site.

import { Button, Frame, Message, Page } from '../../_ui.js';

export function messagePage({
  title,
  status = 200,
  heading,
  field,
  domain,
  children,
}: {
  title: string;
  status?: number;
  heading: string;
  field: any;
  domain?: string;
  children: any;
}) {
  const doc = (
    <Page
      mainClass="is-full"
      domain={domain}
      head={
        <>
          <title>{`${title} · slop-detect`}</title>
          <meta name="robots" content="noindex" />
        </>
      }
    >
      <Message heading={heading} field={field}>
        {children}
      </Message>
    </Page>
  );
  return new Response('<!doctype html>' + doc.toString(), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

// The green table: a site inside the corners is a site we watch.
export function Watched({
  domain,
  clean,
  children,
}: {
  domain: string;
  clean?: boolean;
  children: any;
}) {
  return (
    <Frame clean={clean}>
      <p class="frame-h frame-name" style={`--n:${domain.length}`}>
        {domain}
      </p>
      {children}
    </Frame>
  );
}

export const nothing = (heading: string, text: string) => (
  <Frame>
    <p class="frame-h">{heading}</p>
    <p class="frame-p">{text}</p>
  </Frame>
);

export const offline = () =>
  messagePage({
    title: 'Try again later',
    status: 503,
    heading: 'Try again in a few minutes',
    field: nothing('Nothing was changed.', 'Your link still works. It has not been used up.'),
    children: (
      <>
        <p class="lead">
          We can't reach our records right now, so we can't do what you asked. Open the link again
          in a little while.
        </p>
        <p class="go">
          <Button variant="outline" href="/" label="Go to the home page" />
        </p>
      </>
    ),
  });
