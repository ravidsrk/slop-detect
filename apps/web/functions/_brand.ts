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
    /* surfaces + dark register */
    --bg:#F4F5F2; --bg-2:#EEF0EB; --panel:#FBFBF9; --panel-2:#FBFBF9;
    --ink-deep:#16170F; --ink-deeper:#0F0F0B;
    /* the calibration-green field: the one large area of colour on the site */
    --field:#0C3B22; --field-2:#124A2C; --f-text-2:#BAD6C4; --f-text-3:#A8C8B3;
    /* borders + hairlines (light) */
    --border:#DBDDD6; --border-2:#E4E6DF; --row:#E7E8E2; --row-inner:#EDEEE8;
    --border-btn:#C9CBC3; --border-chip:#D7D9D2; --track:#E2E4DD; --neutral:#CDCFC8;
    /* ink tints on light, high contrast first. text-4/5 darkened to clear WCAG
       AA (4.5:1) on the paper AND the tinted code-panel backgrounds, where the
       old values measured 3.5-3.7:1 — the slop detector's own low-contrast-text
       axis flags that. text-6 stays as the single faint, decorative-only tone. */
    --text:#181815; --text-2:#3A3B33; --text-3:#46473F; --text-4:#565750;
    --text-5:#595A52; --text-6:#595A52;
    /* verdict core hues (fills + dots) */
    --clean:#1FA85E; --mild:#D89A2E; --heavy:#C9402E;
    /* verdict text hues — calibrated to clear AA 5.5:1+ on paper and tinted callouts */
    --clean-text:#0E6B3A; --mild-text:#78520A; --heavy-text:#A83223;
    --system-text:#1F5E7D; --clean-dark:#3FBE7A;
    /* ink tints on the dark register */
    --d-text:#F4F5F2; --d-text-2:#C9CABF; --d-text-3:#B6B7AC; --d-text-4:#9A9B8E;
    --d-border:#2A2B22; --d-border-2:#3A3B30;
    /* families: serif display, grotesque body, mono data voice */
    --serif:'Newsreader',Georgia,'Times New Roman',serif;
    --sans:'Libre Franklin',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
    --mono:'JetBrains Mono',ui-monospace,'SF Mono',Menlo,Consolas,monospace;
    /* legacy aliases so pre-rebuild pages keep resolving until their restyle task */
    --accent:#1FA85E; --accent-soft:rgba(31,168,94,0.10); --accent-ink:#0A2A18;
    --muted:#595A52; --dim:#595A52;
    --green:#1FA85E; --yellow:#D89A2E; --red:#C9402E;
    /* spacing scale (GAP-FILL): named 4px-based steps quantizing the export's set */
    --sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px; --sp-5:20px; --sp-6:24px;
    --sp-7:28px; --sp-8:32px; --sp-10:40px; --sp-12:48px; --sp-14:56px;
    --sp-16:64px; --sp-20:80px; --sp-24:96px;
    /* one page width. --maxw includes the side padding, so nav, content and footer
       share the same left edge on every page. */
    --maxw:1200px; --pad-x:32px;
    --section:clamp(64px,8vw,112px);
    /* radii */
    --r-1:2px; --r-2:3px; --r-3:4px; --r-4:5px; --r-5:6px; --r-6:8px; --r-7:10px;
    --r-pill:999px; --r-round:50%;
    /* type sizes — disciplined editorial scale (12px strict floor, <=62px hero ceiling) */
    --fs-display-hero:clamp(38px,4.6vw,62px);
    --fs-display-1:clamp(34px,4.2vw,54px);
    --fs-display-2:clamp(32px,3.8vw,48px);
    --fs-display-3:clamp(30px,3.5vw,44px);
    --fs-h2-a:clamp(26px,3.1vw,38px);
    --fs-h2-b:clamp(24px,2.8vw,34px);
    --fs-h2-c:clamp(22px,2.4vw,30px);
    --fs-h2:clamp(28px,3.1vw,40px);
    --fs-h2-static:28px; --fs-h3:22px; --fs-serif-row:20px;
    --fs-score:120px; --fs-quote-lg:clamp(19px,2.2vw,24px);
    --fs-lead:18px; --fs-body:16px; --fs-body-sm:14px; --fs-body-xs:13px;
    --fs-wordmark:15px; --fs-mono:13px; --fs-mono-label:12px; --fs-code:13px;
    /* one subtle motion token (GAP-FILL) */
    --t:140ms ease;
    /* the only allowed shadow — the live badge */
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
  ::selection{background:#1FA85E;color:#fff}

  /* ── the page column ────────────────────────────────────────────────────── */
  .wrap{width:100%;max-width:var(--maxw);margin-left:auto;margin-right:auto;padding-left:var(--pad-x);padding-right:var(--pad-x)}

  /* ── type scale ─────────────────────────────────────────────────────────── */
  .h2{font-family:var(--serif);font-weight:500;font-size:var(--fs-h2);line-height:1.12;letter-spacing:-0.018em;word-spacing:0.04em;color:var(--text)}
  .h3{font-family:var(--sans);font-weight:600;font-size:18px;line-height:1.35;color:var(--text)}
  .link{color:var(--text);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
  .link:hover{color:var(--clean-text);text-decoration-thickness:2px}
  .nowrap{white-space:nowrap}
  .serif{font-family:var(--serif)}
  .mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
  .display-hero{font-family:var(--serif);font-weight:500;font-size:var(--fs-display-hero);line-height:1.08;letter-spacing:-0.022em;color:var(--text);text-wrap:balance}
  .display-page{font-family:var(--serif);font-weight:500;font-size:var(--fs-display-1);line-height:1.1;letter-spacing:-0.022em;word-spacing:0.04em;color:var(--text);text-wrap:balance}
  .display{font-family:var(--serif);font-weight:500;line-height:1.12;letter-spacing:-0.02em;color:var(--text);text-wrap:balance}
  .score-numeral{font-family:var(--serif);font-weight:500;font-size:var(--fs-score);line-height:0.9;letter-spacing:-0.03em;font-variant-numeric:tabular-nums}
  .voice{font-family:var(--serif);font-style:italic;line-height:1.4}
  .mono-eyebrow{font-family:var(--sans);font-size:15px;font-weight:600;color:var(--clean-text)}
  .mono-label{font-family:var(--sans);font-size:14px;color:var(--text-4);font-variant-numeric:tabular-nums}
  .lead{font-size:var(--fs-lead);line-height:1.65;color:var(--text-2);text-wrap:pretty}

  /* ── section rule ───────────────────────────────────────────────────────── */
  /* A 1.5px ink rule above a plain label, for long reference pages where a reader
     scans for a section. Not for marketing pages: there it becomes an eyebrow. */
  .section-ledger{border-top:1.5px solid #181815;padding-top:14px}
  .section-ledger .mono-label,.ledger-label{font-family:var(--sans);font-size:14px;font-weight:600;color:var(--text-4)}

  /* ── focus, press, and disabled states (GAP-FILL: a11y) ─────────────────── */
  /* Never ship a bare outline:none. A keyboard focus ring on every focusable. */
  :focus-visible{outline:2px solid #1FA85E;outline-offset:2px}
  button:active,a.btn:active{filter:brightness(0.92)}
  button:disabled,button[disabled],input:disabled,input[disabled]{
    opacity:0.5;cursor:not-allowed;filter:saturate(0.7);
  }

  /* ── motion (GAP-FILL) ──────────────────────────────────────────────────── */
  @media (prefers-reduced-motion: reduce){
    *,*::before,*::after{
      animation-duration:0.001ms !important;animation-iteration-count:1 !important;
      transition-duration:0.001ms !important;scroll-behavior:auto !important;
    }
  }

  /* ── responsive helpers (GAP-FILL: the export ships no @media) ───────────── */
  /* Opt-in stacking classes the rebuilt screens apply to their grids. */
  @media (max-width:900px){
    .stack-900{grid-template-columns:1fr !important}
    .axes-900{grid-template-columns:1fr 1fr !important}
  }
  @media (max-width:640px){
    :root{--pad-x:20px}
    .stack-640{grid-template-columns:1fr !important}
    .bars-640{grid-template-columns:repeat(2,1fr) !important}
    .pad-640{padding-left:20px !important;padding-right:20px !important}
  }
`;
