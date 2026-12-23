/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// 404.html, which Cloudflare Pages serves for every address that does not exist.

import { Button, Frame, Message, Page } from '../functions/_ui.js';

export function renderNotFound(): string {
  return (
    '<!doctype html>' +
    (
      <Page
        mainClass="is-full"
        head={
          <>
            <title>Page not found · slop-detect</title>
            <meta name="robots" content="noindex" />
          </>
        }
      >
        <Message
          heading="This page doesn't exist"
          field={
            <Frame>
              <p class="frame-h">Nothing here to mark.</p>
              <p class="frame-p">All the pages we do have are listed below.</p>
            </Frame>
          }
        >
          <p class="lead">The address may be mistyped, or the page has moved.</p>
          <p class="go">
            <Button variant="primary" href="/" label="Scan a page" />
            <Button variant="outline" href="/docs" label="Docs" />
            <Button variant="outline" href="/leaderboard" label="Leaderboard" />
          </p>
        </Message>
      </Page>
    ).toString()
  );
}
