// Shared brand identity: the tokens and base styles every page embeds.
//
// Type has three jobs and one face for each:
//   Newsreader      headings only
//   Libre Franklin  everything people read or press (nav, buttons, labels, prose)
//   JetBrains Mono  things a machine wrote or will read (code, selectors, URLs)
// Mono is not a label style. Setting labels in it is one of the habits our own
// detector looks for (template_chrome_2026, slop_fonts_2026).
//
// One source of truth: every page embeds BRAND_FONTS_HEAD and BRAND_CSS. The static ones
// (index.html, compare/index.html, 404.html) are built from the same components, so run
// `bun run pages:build` after a change here. static-pages.test.js fails when they lag.
//
// Dogfood by construction: no AI-default faces, no purple CTA, no gradient text or
// gradient surfaces, and flat 1px-bordered panels. Every page must itself score
// Clean on the detector.

export const BRAND_FONTS_HEAD = `
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400;1,6..72,500&family=Libre+Franklin:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet">`;

export const BRAND_CSS = `
  :root{
    color-scheme:light;
    /* paper, the well sunk into it and the sheet lying on it */
    --bg:#F4F5F2; --bg-2:#EEF0EB; --panel:#FBFBF9;
    /* the green table a marked-up page lies on: the one large area of colour */
    --field:#0C3B22; --f-text-2:#BAD6C4; --f-text-3:#A8C8B3;
    /* the dark band: footer, code, sign-up */
    --ink-deep:#16170F; --ink-deeper:#0F0F0B; --ink-raised:#28291F; --d-border:#3A3B30;
    /* lines, then the part of a bar that is not filled */
    --border:#DBDDD6; --border-btn:#C9CBC3; --off:#D3D5CC;
    /* text on light, strongest first. All of them clear 4.5:1 on the paper and on the
       tinted panels, because our own low-contrast rule looks at every page here. */
    --text:#181815; --text-2:#3A3B33; --text-3:#46473F; --text-4:#565750;
    /* text on the dark band, strongest first */
    --d-text:#F4F5F2; --d-text-2:#C9CABF; --d-text-3:#B6B7AC; --d-text-4:#9A9B8E;
    /* the three tiers: fills, darker shades for words, lighter fills for dark ground */
    --clean:#1FA85E; --mild:#D89A2E; --heavy:#C9402E;
    --clean-text:#0E6B3A; --mild-text:#78520A; --heavy-text:#A83223;
    --clean-dark:#3FBE7A; --heavy-dark:#E05A47;
    /* words on the green fill, and the wash behind a good result */
    --on-clean:#0A2A18; --clean-wash:#E6F9EE;
    --serif:'Newsreader',Georgia,'Times New Roman',serif;
    --sans:'Libre Franklin',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
    --mono:'JetBrains Mono',ui-monospace,'SF Mono',Menlo,Consolas,monospace;
    /* one page width. --maxw includes the side padding, so nav, content and footer
       share the same left edge on every page. */
    --maxw:1200px; --pad-x:32px;
    --section:clamp(64px,8vw,112px);
    /* type sizes */
    --fs-display-hero:clamp(38px,4.6vw,62px);
    --fs-display-1:clamp(34px,4.2vw,54px);
    --fs-h2:clamp(28px,3.1vw,40px);
    --fs-h2-b:clamp(24px,2.8vw,34px);
    --fs-lead:18px; --fs-score:120px;
    --t:140ms ease;
    /* the only shadow, on the live badge */
    --shadow-badge:0 1px 2px rgba(0,0,0,0.1);
  }

  *{margin:0;padding:0;box-sizing:border-box}
  [hidden]{display:none!important}
  html{-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
  body{background:var(--bg);color:var(--text);font-family:var(--sans);line-height:1.6;min-height:100vh;display:flex;flex-direction:column}
  main{flex:1;width:100%}
  h1,h2,h3,h4{text-wrap:balance}
  p,li,dd{text-wrap:pretty}
  a{color:inherit;text-decoration:none}
  input,textarea{outline:none;font-family:inherit;caret-color:var(--clean)}
  /* The mono face runs wide, so code inside a sentence is set a little smaller. */
  code,pre,kbd,samp{font-family:var(--mono);font-variant-ligatures:none}
  code,kbd,samp{font-size:0.9em}
  pre code{font-size:inherit}
  ::selection{background:var(--clean);color:var(--on-clean)}

  /* ── the page column ────────────────────────────────────────────────────── */
  .wrap{width:100%;max-width:var(--maxw);margin-left:auto;margin-right:auto;padding-left:var(--pad-x);padding-right:var(--pad-x)}

  /* ── type ───────────────────────────────────────────────────────────────── */
  .display-hero{font-family:var(--serif);font-weight:500;font-size:var(--fs-display-hero);line-height:1.08;letter-spacing:-0.022em;color:var(--text);text-wrap:balance}
  .display-page{font-family:var(--serif);font-weight:500;font-size:var(--fs-display-1);line-height:1.1;letter-spacing:-0.022em;word-spacing:0.04em;color:var(--text);text-wrap:balance}
  .h2{font-family:var(--serif);font-weight:500;font-size:var(--fs-h2);line-height:1.12;letter-spacing:-0.018em;word-spacing:0.04em;color:var(--text)}
  .h3{font-family:var(--sans);font-weight:600;font-size:18px;line-height:1.35;color:var(--text)}
  .lead{font-size:var(--fs-lead);line-height:1.65;color:var(--text-2);text-wrap:pretty}
  .link{color:var(--text);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
  .link:hover{color:var(--clean-text);text-decoration-thickness:2px}
  .nowrap{white-space:nowrap}

  /* The ink rule: where a part begins on a long page, and on top of a list. */
  .ruled{border-top:1.5px solid #181815}

  /* ── focus, press and disabled states ───────────────────────────────────── */
  /* Never a bare outline:none: everything that takes focus gets a ring. */
  :focus-visible{outline:2px solid #1FA85E;outline-offset:2px}
  button:active,a.btn:active{filter:brightness(0.92)}
  button:disabled,button[disabled],input:disabled,input[disabled]{
    opacity:0.5;cursor:not-allowed;filter:saturate(0.7);
  }

  /* ── motion ─────────────────────────────────────────────────────────────── */
  @media (prefers-reduced-motion: reduce){
    *,*::before,*::after{
      animation-duration:0.001ms !important;animation-iteration-count:1 !important;
      transition-duration:0.001ms !important;scroll-behavior:auto !important;
    }
  }

  /* ── small screens ──────────────────────────────────────────────────────── */
  @media (max-width:900px){
    .stack-900{grid-template-columns:1fr !important}
  }
  @media (max-width:640px){
    :root{--pad-x:20px}
    .stack-640{grid-template-columns:1fr !important}
  }
`;
