/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// Shared component library for every page.
//
// Pages embed `UI_CSS` alongside `BRAND_CSS` (from _brand.ts) and compose these
// components, so the nav, footer, scan box, buttons, badges and the monitor card
// exist once. The static pages (index.html, compare/index.html, 404.html) are built from
// the same components: run `bun run pages:build` after changing anything they use. Tier
// and avatar colours come from _theme.ts.
//
// Dogfood by construction: no AI-default faces, no purple CTA (primary is ink, then
// green on hover), no gradient or background-clip text, flat 1px surfaces, and
// labels in the body face. Every surface built from these parts must score Clean.

import { raw } from 'hono/html';
import { BRAND_CSS, BRAND_FONTS_HEAD } from './_brand.js';
import { highlight } from './_highlight.js';
import type { Lang } from './_highlight.js';
import { tierFill, tierText, badgeColors, avatarColor } from './_theme.js';

const GITHUB = 'https://github.com/ravidsrk/slop-detect';

// ── the scan reticle (mark.svg / mark-dark.svg, inlined so the lockup is
// self-contained and renders without a second request). Light: ink brackets +
// Clean-green dot; dark: paper brackets + the brighter on-dark green dot. ───────
function reticle(size: number, dark: boolean) {
  const stroke = dark ? '#F4F5F2' : '#181815';
  const dot = dark ? '#3FBE7A' : '#1FA85E';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">` +
    `<path d="M3 8 V3.5 H7.5" stroke="${stroke}" stroke-width="1.6" stroke-linecap="square"/>` +
    `<path d="M16.5 3.5 H21 V8" stroke="${stroke}" stroke-width="1.6" stroke-linecap="square"/>` +
    `<path d="M21 16 V20.5 H16.5" stroke="${stroke}" stroke-width="1.6" stroke-linecap="square"/>` +
    `<path d="M7.5 20.5 H3 V16" stroke="${stroke}" stroke-width="1.6" stroke-linecap="square"/>` +
    `<circle cx="12" cy="12" r="2.4" fill="${dot}"/></svg>`
  );
}

// Behaviour every page shares. It ships once, inside Footer.
//
// 1. Scan boxes outside the home page. Without this script they GET /score, which
//    only knows domains that were scanned before, so a visitor who pressed "Scan"
//    could land on "nothing here yet" and have to press Scan again. With it, they go
//    to the home page, which starts the scan straight away.
//    The home page must not start a scan because of a URL alone (#389: a third-party
//    link could spend a visitor's quota). So the submit leaves a short-lived note in
//    sessionStorage, which only this origin can write, and the home page starts only
//    when that note matches the URL. See startIfHandedOff() in pages/home.client.js.
//    "Scan again" links (a[data-scan]) leave the same note. Their data-scan-with asks
//    for a fresh scan ("refresh": skip the 10-minute cache, so a fix shows up at once),
//    for the DESIGN.md comparison ("system"), or to save nothing ("private").
// 2. Copy buttons: [data-copy] copies the code block it sits next to.
// 3. The phone menu closes on Escape, on an outside tap, and after a choice.
export const SHELL_SCRIPT = `(function(){
  function handOff(url, extra) {
    try {
      sessionStorage.setItem('slop:scan', JSON.stringify({ url: url, at: Date.now(), extra: extra || '' }));
      return true;
    } catch (_) { return false; }
  }
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (e.defaultPrevented || !f || !f.classList || !f.classList.contains('scan')) return;
    if (!/\\/score$/.test(f.getAttribute('action') || '')) return;
    var input = f.querySelector('.scan-input');
    var v = input ? input.value.trim() : '';
    if (!v || !handOff(v)) return;
    e.preventDefault();
    window.location.href = '/?url=' + encodeURIComponent(v);
  });
  document.addEventListener('click', function (e) {
    var again = e.target && e.target.closest ? e.target.closest('a[data-scan]') : null;
    if (again) { handOff(again.getAttribute('data-scan'), again.getAttribute('data-scan-with')); return; }
    var b = e.target && e.target.closest ? e.target.closest('[data-copy]') : null;
    if (b) {
      var box = b.closest('.cb-box');
      var code = box ? box.querySelector('code') : null;
      if (!code || !navigator.clipboard) return;
      navigator.clipboard.writeText(code.textContent).then(function () {
        b.textContent = 'Copied';
        setTimeout(function () { b.textContent = 'Copy'; }, 1800);
      }, function () { b.textContent = 'Press Ctrl+C'; });
      return;
    }
    var menu = document.querySelector('.nav-menu[open]');
    if (menu && (!menu.contains(e.target) || e.target.closest('a'))) menu.removeAttribute('open');
  });
  document.addEventListener('keydown', function (e) {
    var menu = document.querySelector('.nav-menu[open]');
    if (e.key === 'Escape' && menu) {
      menu.removeAttribute('open');
      menu.querySelector('summary').focus();
    }
  });
})();`;

// Self-contained monitor form script. Posts to /api/watch with ADDITIVE opt-ins
// only: a flag is SENT only when its box is checked, so an unchecked box means
// "leave it as-is" (the watch API preserves omitted flags) rather than an explicit
// `false` that would delist / disable on a resubmit (Bugbot #12: turning a feature
// off is the unsubscribe path, not this form). Defines its own `$`/`esc` so it
// doesn't depend on page globals.
const MONITOR_SCRIPT = `(function(){
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const f = $('watchForm');
  if (!f) return;
  const say = (kind, html) => {
    const msg = $('watchMsg');
    msg.className = 'mon-msg show ' + kind;
    msg.innerHTML = html;
  };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('watchGo');
    const domainEl = $('watchDomain'), emailEl = $('watchEmail');
    const domain = domainEl.value.trim();
    const email = emailEl.value.trim();
    if (!domain) { say('err', 'Enter the domain you want watched.'); domainEl.focus(); return; }
    if (!email || !emailEl.checkValidity()) { say('err', 'Enter an email address we can send alerts to.'); emailEl.focus(); return; }
    btn.disabled = true; btn.textContent = 'Saving…';
    say('', 'Saving your baseline…');
    try {
      const r = await fetch('/api/watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain, email,
          ...($('watchSystem').checked ? { system: true } : {}),
          ...($('watchList').checked ? { list: true } : {})
        })
      }).catch(() => { throw new Error('We could not reach the server. Check your connection and try again.'); });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.error) throw new Error(data.message || data.error || 'That did not save. Try again in a minute.');
      const dom = data.domain || domain;
      const bits = ['<b>' + esc(dom) + '</b> is registered.'];
      if (data.verificationSent) bits.push('Check your inbox and confirm to switch alerts on.');
      bits.push('<a href="/report/' + encodeURIComponent(dom) + '">See its report</a> or <a href="/dashboard">open your dashboard</a>.');
      say('ok', bits.join(' '));
    } catch (err) {
      say('err', esc(err.message));
    } finally {
      btn.disabled = false; btn.textContent = 'Watch this domain';
    }
  });
})();`;

// Two drawings the share card (_card.tsx) uses as well.
export const SCALE_CSS = `
  /* the 0-100 scale: three bands at their true widths. The active band is coloured and
     named in bold; green and amber look alike to red-green colour-blind readers, so
     position and the word always carry the tier. */
  .scale{--off:#D3D5CC;position:relative;display:block;padding-top:13px}
  .sc-track{display:grid;grid-template-columns:minmax(0,10fr) minmax(0,18fr) minmax(0,72fr);gap:2px}
  .sc-track i{display:block;height:12px;background:var(--off)}
  .sc-track i:first-child{border-radius:3px 0 0 3px}
  .sc-track i:last-child{border-radius:0 3px 3px 0}
  .scale-clean i:nth-child(1){background:var(--clean)}
  .scale-mild i:nth-child(2){background:var(--mild)}
  .scale-heavy i:nth-child(3){background:var(--heavy)}
  .sc-pin{position:absolute;top:0;left:calc(var(--at)*1%);width:3px;height:29px;margin-left:-1.5px;background:var(--text);transition:left 600ms cubic-bezier(0.3,0,0.2,1)}
  .sc-pin::before{content:'';position:absolute;top:0;left:-4.5px;border:6px solid transparent;border-top:8px solid var(--text);border-bottom:0}
  .sc-names{display:grid;grid-template-columns:minmax(0,10fr) minmax(0,18fr) minmax(0,72fr);gap:2px;margin-top:9px;font-size:14px;line-height:1.3;color:var(--text-4);white-space:nowrap}
  .sc-names span+span{text-align:center}
  .scale-clean .sc-names span:nth-child(1),.scale-mild .sc-names span:nth-child(2),.scale-heavy .sc-names span:nth-child(3){color:var(--text);font-weight:700}
  .scale-bare .sc-track i{height:8px}
  .scale-bare .sc-pin{height:23px}
  .scale-dark{--off:rgba(244,245,242,0.2)}
  .scale-dark .sc-pin{background:var(--d-text)}
  .scale-dark .sc-pin::before{border-top-color:var(--d-text)}
  .scale-dark .sc-names{color:var(--d-text-3)}
  .scale-dark.scale-clean .sc-names span:nth-child(1),.scale-dark.scale-heavy .sc-names span:nth-child(3){color:var(--d-text)}
  .scale-dark.scale-clean i:nth-child(1){background:var(--clean-dark)}
  .scale-dark.scale-heavy i:nth-child(3){background:#E05A47}
`;
export const MARK_CSS = `
  /* marks: red corner brackets around a place on a page, with the habit's name */
  .pic{position:relative;display:block;background:var(--panel);overflow:hidden;border-radius:4px}
  .pic>svg,.pic>img,.pic>picture>img{display:block;width:100%;height:auto}
  .pic>.mks{position:absolute;inset:0;height:100%}
  .mk-halo,.mk-line{fill:none;vector-effect:non-scaling-stroke;stroke-linecap:square}
  .mk-halo{stroke:#FBFBF9;stroke-width:6}
  .mk-line{stroke:#C9402E;stroke-width:3}
  .mk-tag{position:absolute;display:block;background:#A83223;color:#FBFBF9;font-size:13px;font-weight:600;line-height:19px;padding:3px 8px 2px;border-radius:2px;white-space:nowrap;font-variant-numeric:tabular-nums}
  .mk-tag span{display:block}
  .tags-s{display:none}
  .pic-cap{margin-top:14px;font-size:14px;line-height:1.5}
`;

// ── component styles ───────────────────────────────────────────────────────────
// Light-first; references the BRAND_CSS tokens so there is one source of truth.
// Literal hexes appear only where a token does not exist (the translucent nav
// fill, the live-badge segments, and the code-block syntax accents).
export const UI_CSS = `
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
  .skip{position:absolute;left:-9999px;top:0;z-index:60;background:var(--text);color:var(--d-text);padding:12px 18px}
  .skip:focus{left:0}
  .flash{position:fixed;left:50%;bottom:28px;transform:translate(-50%,16px);z-index:80;background:var(--text);color:var(--d-text);font-size:15px;font-weight:600;padding:11px 18px;border-radius:6px;opacity:0;pointer-events:none;transition:opacity var(--t),transform var(--t)}
  .flash.show{opacity:1;transform:translate(-50%,0)}

  /* logo lockup: lowercase, hyphenated, monospace, because it's a command you type */
  .logo{display:inline-flex;align-items:center;gap:9px;white-space:nowrap}
  .logo-mark{display:inline-flex;line-height:0}
  .logo-word{font-family:var(--mono);font-weight:700;font-size:16px;letter-spacing:-0.01em;color:var(--text);white-space:nowrap}
  .logo-word-dark{color:var(--d-text)}

  /* navigation */
  .nav{position:sticky;top:0;z-index:50;background:rgba(244,245,242,0.97);border-bottom:1px solid var(--border)}
  .nav-inner{max-width:var(--maxw);margin:0 auto;padding:0 var(--pad-x);min-height:64px;display:flex;align-items:center;gap:20px}
  .nav-links{display:flex;align-items:center;gap:2px;margin-left:auto}
  .nav-link{font-size:15px;font-weight:500;color:var(--text-2);padding:8px 12px;border-radius:6px}
  .nav-link:hover{color:var(--text);background:var(--bg-2)}
  .nav-link-active{color:var(--text);text-decoration:underline;text-decoration-color:var(--clean);text-decoration-thickness:2px;text-underline-offset:7px}
  .nav-gh{font-size:15px;font-weight:600;color:var(--text);border:1px solid var(--border-btn);padding:7px 14px;border-radius:6px;margin-left:10px}
  .nav-gh:hover{border-color:var(--text)}
  .nav-menu{display:none;margin-left:auto}
  .nav-menu summary{list-style:none;cursor:pointer;font-size:15px;font-weight:600;padding:10px 16px;border:1px solid var(--border-btn);border-radius:6px}
  .nav-menu summary::-webkit-details-marker{display:none}
  .nav-menu[open] summary{background:var(--text);border-color:var(--text);color:var(--d-text)}
  .nav-sheet{position:absolute;left:0;right:0;top:100%;background:var(--panel);border-bottom:1px solid var(--border);padding:8px var(--pad-x) 20px}
  .nav-sheet a{display:block;padding:14px 0;font-size:18px;font-weight:500;color:var(--text);border-bottom:1px solid var(--row)}
  .nav-sheet a:last-child{border-bottom:0}
  .nav-sheet a[aria-current]{color:var(--clean-text)}

  /* footer */
  .ft{margin-top:auto;background:var(--ink-deep);color:var(--d-text-3);padding:56px 0 48px;font-size:15px}
  .ft-inner{max-width:var(--maxw);margin:0 auto;padding:0 var(--pad-x);display:grid;grid-template-columns:minmax(0,1.7fr) repeat(3,minmax(0,1fr));gap:40px 32px}
  .ft-fp{margin-top:18px;font-family:var(--serif);font-size:21px;line-height:1.3;color:var(--d-text)}
  .ft-repro{margin-top:10px;font-family:var(--mono);font-size:13px;color:var(--d-text-4);overflow-wrap:anywhere}
  .ft-meta{margin-top:22px;font-size:14px;color:var(--d-text-4)}
  .ft-h{font-weight:600;color:var(--d-text);margin-bottom:6px}
  .ft-links a{display:block;padding:5px 0;color:var(--d-text-3)}
  .ft-links a:hover{color:var(--d-text);text-decoration:underline;text-underline-offset:3px}

  /* scan box: the primary action on the site */
  .scan{display:flex;align-items:stretch;background:var(--panel);border:1.5px solid var(--text);border-radius:8px}
  .scan:focus-within{outline:2px solid var(--clean);outline-offset:3px}
  .scan-prefix{display:inline-flex;align-items:center;font-family:var(--mono);font-size:16px;color:var(--text-5);padding-left:16px}
  .scan-input{flex:1;min-width:0;border:0;background:transparent;font-family:var(--mono);font-size:16px;color:var(--text);padding:15px 12px 15px 2px}
  .scan-input::placeholder{color:var(--text-5);opacity:1}
  .scan-input:focus-visible{outline:none}
  .scan-go{border:0;cursor:pointer;background:var(--text);color:var(--d-text);font-family:var(--sans);font-size:16px;font-weight:600;padding:0 26px;white-space:nowrap;border-radius:0 6px 6px 0;transition:background-color var(--t)}
  .scan-go:hover{background:var(--clean-text)}
  .scan-rescan{border-width:1px;border-color:var(--border-btn);border-radius:6px}
  .scan-rescan .scan-prefix{font-size:14px;padding-left:12px}
  .scan-rescan .scan-input{font-size:14px;padding:9px 8px 9px 2px}
  .scan-rescan .scan-go{font-size:14px;padding:0 16px;border-radius:0 5px 5px 0}
  .scan-monitor{background:var(--ink-deeper);border-color:var(--d-border-2)}
  .scan-monitor .scan-input{color:var(--d-text)}
  .scan-monitor .scan-prefix{color:var(--d-text-4)}
  .scan-monitor .scan-go{background:var(--clean);color:#0A2A18}
  .scan-monitor .scan-go:hover{background:var(--clean-dark)}
  .nav .scan-rescan{width:min(340px,34vw)}

  /* buttons */
  .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;font-family:var(--sans);font-size:16px;font-weight:600;line-height:1.2;border:1px solid transparent;border-radius:6px;padding:13px 22px;cursor:pointer;text-align:center;transition:background-color var(--t),border-color var(--t)}
  .btn-primary{background:var(--text);color:var(--d-text)}
  .btn-primary:hover{background:var(--clean-text)}
  .btn-outline{background:transparent;color:var(--text);border-color:var(--border-btn)}
  .btn-outline:hover{border-color:var(--text)}
  .btn-monitor{background:var(--clean);color:#0A2A18}
  .btn-monitor:hover{background:var(--clean-dark)}
  .btn-sm{font-size:14px;padding:9px 14px}
  .btn-full{width:100%}

  /* sample chip */
  .chip{display:inline-flex;align-items:center;gap:7px;white-space:nowrap;font-size:14px;color:var(--text-2);border:1px solid var(--border-chip);border-radius:var(--r-pill);padding:5px 13px}
  .chip:hover{border-color:var(--text)}
  .chip-dot{width:7px;height:7px;border-radius:var(--r-round);flex:none}

  /* stats strip */
  .stats{border-top:1px solid var(--border);border-bottom:1px solid var(--border);padding:18px var(--pad-x);display:flex;justify-content:center;align-items:baseline;flex-wrap:wrap;gap:10px;font-size:15px;color:var(--text-3);font-variant-numeric:tabular-nums}
  .stats-num{font-weight:600;color:var(--text);font-variant-numeric:tabular-nums}
  .stats-mid{color:var(--text-4)}

  /* letter-avatar chip */
  .av{display:inline-flex;align-items:center;justify-content:center;flex:none;color:var(--panel);font-weight:600;border-radius:5px}

  /* leaderboard row */
  .lr{display:grid;grid-template-columns:16px 1fr auto;align-items:center;gap:10px;padding:10px 8px;border-bottom:1px solid var(--row)}
  a.lr:hover{background:var(--bg-2)}
  .lr-rank{font-size:14px;color:var(--text-6);text-align:right;font-variant-numeric:tabular-nums}
  .lr-name{display:flex;align-items:center;gap:9px;min-width:0}
  .lr-dom{overflow-wrap:anywhere;line-height:1.3;color:var(--text)}
  .lr-score{display:inline-flex;align-items:baseline;gap:10px;font-size:15px;color:var(--text-3);white-space:nowrap;font-variant-numeric:tabular-nums}
  .lr-grade{font-weight:600;min-width:24px;text-align:center}

  /* score-tier readout */
  .stb{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--border);border-radius:6px;background:var(--panel);padding:5px 11px;font-size:14px;font-variant-numeric:tabular-nums}
  .stb-dot{width:8px;height:8px;border-radius:var(--r-round);flex:none}
  .stb-tier{font-weight:700}
  .stb-meta{color:var(--text-3)}

  ${SCALE_CSS}
  /* a histogram standing on the same 0-100 scale */
  .hist{--off:#D3D5CC;position:relative}
  .hist.is-marked{padding-top:26px}
  .hist.has-counts .hist-bars{margin-top:22px}
  .hist-bars{display:flex;align-items:flex-end;gap:2px;height:120px;margin-bottom:3px}
  .hist-bars i{position:relative;flex:1;min-width:0;background:#9A9B8E;border-radius:3px 3px 0 0}
  .hist-bars b{position:absolute;left:0;right:0;bottom:100%;margin-bottom:5px;text-align:center;font-style:normal;font-size:15px;font-weight:600;line-height:1}
  .hist-bars i:hover{background:var(--text)}
  .hist .sc-track i{height:8px}
  .hist .sc-names{margin-top:7px}
  .hist-pin{position:absolute;top:0;bottom:29px;left:calc(var(--at)*1%);width:2px;margin-left:-1px;background:var(--text)}
  .hist-pin b{position:absolute;top:-2px;left:8px;font-size:14px;line-height:1.2;white-space:nowrap}
  .hist-pin.is-far b{left:auto;right:8px}
  .hist-dark{--off:rgba(244,245,242,0.2)}
  .hist-dark .hist-bars i{background:var(--f-text-3)}
  .hist-dark .hist-bars i:hover{background:var(--d-text)}
  .hist-dark .hist-bars b{color:var(--d-text)}
  .hist-dark .sc-names{color:var(--d-text-3)}

  /* sections of a page */
  .sec{padding-top:var(--section)}
  .sec:last-child{padding-bottom:var(--section)}
  .sec-p{margin-top:14px;max-width:62ch;font-size:17px;line-height:1.6;color:var(--text-2)}

  .scan-end{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,560px);gap:28px 64px;align-items:center}
  .scan-end .sec-p,.scan-end .cta-manifesto{margin-top:12px}

  /* split: words on paper, and on the right a deep-green table that runs to the edge of
     the screen. A page under inspection always lies on the green table. */
  .split{display:grid;grid-template-columns:minmax(var(--pad-x),1fr) minmax(0,500px) minmax(0,636px) minmax(var(--pad-x),1fr)}
  .split-text{grid-column:2;min-width:0;padding:56px 48px 56px 0}
  .split-text .lead{margin-top:20px}
  .split-field{--d-text-2:var(--f-text-2);--d-text-3:var(--f-text-3);grid-column:3/-1;min-width:0;background:var(--field);color:var(--d-text-2);padding:48px 0 36px 48px;display:grid;grid-template-columns:minmax(0,588px) minmax(var(--pad-x),1fr);align-content:center}
  .split-field>*{grid-column:1;min-width:0}
  .is-full{display:grid} /* a page that is only a split: it reaches the footer on tall screens */
  .is-full .split-text{align-self:center;padding-top:84px;padding-bottom:84px}
  .split-text .scan,.go{margin-top:28px}
  .go{display:flex;flex-wrap:wrap;gap:12px}
  .note{margin-top:22px;font-size:16px;line-height:1.55;color:var(--text-3)}

  /* the four corners of the mark, around whatever stands inside them */
  .frame{position:relative;padding:44px 48px;color:var(--d-text)}
  .frame::before,.frame::after,.frame-in::before,.frame-in::after{content:'';position:absolute;width:44px;height:44px;border:0 solid var(--d-text)}
  .frame::before{top:0;left:0;border-width:5px 0 0 5px}
  .frame::after{top:0;right:0;border-width:5px 5px 0 0}
  .frame-in::before{bottom:0;left:0;border-width:0 0 5px 5px}
  .frame-in::after{bottom:0;right:0;border-width:0 5px 5px 0}
  .frame.is-clean::before,.frame.is-clean::after,.is-clean>.frame-in::before,.is-clean>.frame-in::after{border-color:var(--clean-dark)}
  .frame-h{font-family:var(--serif);font-weight:500;font-size:clamp(30px,3.4vw,46px);line-height:1.12;letter-spacing:-0.02em;overflow-wrap:anywhere}
  /* an address, in one line where that leaves it readable; --n is how many letters it has */
  .frame-name{font-size:clamp(21px,calc((min(100vw,650px) - 140px)/(var(--n)*0.5)),46px)}
  .frame .scale{margin-top:26px}
  .frame-p{margin-top:16px;font-size:17px;line-height:1.55;color:var(--d-text-2)}

  ${MARK_CSS}
  /* live badge: the only element with a shadow */
  .live-badge{display:inline-flex;font-family:var(--mono);font-weight:700;font-size:12px;border-radius:4px;overflow:hidden;box-shadow:var(--shadow-badge);font-variant-numeric:tabular-nums}
  .lb-l{background:#16170F;color:#F4F5F2;padding:3px 8px}
  .lb-r{padding:3px 8px}

  /* monitor card: dark panel, pitch on the left and the form on the right */
  .mon{background:var(--ink-deep);color:var(--d-text-3);border-radius:10px;padding:48px}
  .mon-inner{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px 56px;align-items:start}
  .mon-h{font-family:var(--serif);font-weight:500;font-size:var(--fs-h2-b);line-height:1.14;letter-spacing:-0.018em;color:var(--d-text)}
  .mon-body{margin-top:14px;font-size:16px;line-height:1.6;color:var(--d-text-2)}
  .mon-form{display:grid;gap:14px}
  .mon-field label{display:block;font-size:14px;font-weight:600;color:var(--d-text);margin-bottom:6px}
  .mon-field input{width:100%;background:var(--ink-deeper);border:1px solid var(--d-border-2);border-radius:6px;color:var(--d-text);font-size:16px;padding:12px 14px}
  .mon-field input::placeholder{color:var(--d-text-4);opacity:1}
  .mon-field input:hover{border-color:var(--d-text-4)}
  .mon-opts{display:grid;gap:8px;font-size:15px;color:var(--d-text-2)}
  .mon-opt{display:flex;align-items:center;gap:10px;cursor:pointer}
  .mon-opt input{width:18px;height:18px;accent-color:var(--clean);flex:none}
  .mon-msg{font-size:15px;line-height:1.5}
  .mon-msg:empty{display:none}
  .mon-msg.ok{color:var(--clean-dark)}
  .mon-msg.err{color:#FFD8D2}
  .mon-msg a{color:var(--d-text);text-decoration:underline;text-underline-offset:3px}
  .mon-fine{margin-top:22px;font-size:14px;line-height:1.55;color:var(--d-text-3)}
  .mon-fine a{color:var(--d-text);text-decoration:underline;text-underline-offset:3px}

  /* code block: dark, with the named syntax accents and a copy button */
  .cb-box{position:relative}
  .cb-copy{position:absolute;top:10px;right:10px;font-family:var(--sans);font-size:13px;font-weight:600;line-height:1;color:var(--d-text-2);background:#28291F;border:1px solid var(--d-border-2);border-radius:5px;padding:8px 11px;cursor:pointer}
  .cb-copy:hover{color:var(--d-text);border-color:var(--d-text-4)}
  .cb{background:#16170F;border-radius:8px;padding:20px 22px;overflow:auto}
  .cb code{font-family:var(--mono);font-size:14px;line-height:1.7;color:#C9CABF;white-space:pre}
  pre,code{font-variant-ligatures:none}
  .cb-box .cb{padding-right:84px}
  .cb-lang{position:absolute;top:16px;left:22px;z-index:1;font-size:13px;line-height:1;color:var(--d-text-4)}
  .has-lang .cb{padding:48px 22px 20px}
  .cb-wrap code{white-space:pre-wrap;overflow-wrap:anywhere}
  @media (max-width:640px){.lang-bash code{white-space:pre-wrap;overflow-wrap:anywhere}}
  .t-cmt{--legacy-cmt:#6E6F63;color:#949688}
  .t-cmt2{color:#9E9F91}
  .t-cmd{color:#3FBE7A}
  .t-str{color:#E5B05A}
  .t-key{color:#7FB5E6}
  .t-kw{color:#C77DBB}

  /* section ledger tag */
  .ledger-tag{font-family:var(--sans);font-size:14px;font-weight:600;color:var(--clean-text);margin-right:10px}

  /* closing call to action */
  .cta-h{font-family:var(--serif);font-weight:500;font-size:var(--fs-h2);line-height:1.12;letter-spacing:-0.018em;color:var(--text)}
  .cta-body{margin:14px 0 24px;max-width:60ch}
  .cta-row{display:flex;gap:12px;flex-wrap:wrap}
  .cta-manifesto{font-family:var(--serif);font-style:italic;font-size:var(--fs-quote-lg);line-height:1.4;color:var(--text-3);margin-top:28px}

  @media(max-width:900px){
    .split,.scan-end{grid-template-columns:minmax(0,1fr)}
    .split-text{grid-column:1;padding:40px var(--pad-x) 36px}
    .is-full .split-text{padding-top:44px;padding-bottom:40px}
    .split-field{grid-column:1;grid-template-columns:minmax(0,1fr);padding:28px var(--pad-x) 26px}
    .nav-links{display:none}
    .nav-menu{display:block}
    .nav .scan-rescan{display:none}
    .ft-inner{grid-template-columns:repeat(3,minmax(0,1fr))}
    .ft-id{grid-column:1/-1}
    .mon{padding:36px 28px}
    .mon-inner{grid-template-columns:1fr}
  }
  @media(max-width:560px){
    .frame{padding:34px 28px}
    .cb-box:not(.has-lang)>.cb{padding-top:56px} /* the copy button gets its own line */
    .frame-name{font-size:clamp(21px,calc((100vw - 100px)/(var(--n)*0.5)),46px)}
    .tags-l{display:none}
    .tags-s{display:block}
    .mk-tag{font-size:12px;line-height:17px;padding:2px 6px 1px}
    .nav-inner{min-height:60px}
    .ft-inner{grid-template-columns:1fr 1fr}
    .ft-links a{padding:8px 0}
    .mon{padding:30px 20px;border-radius:8px}
    .scan-hero,.scan-leaderboard{flex-wrap:wrap}
    .scan-hero .scan-go,.scan-leaderboard .scan-go{flex:1 0 100%;padding:15px;border-radius:0 0 6px 6px}
  }
`;

// ── components ───────────────────────────────────────────────────────────────

// The document every server-rendered page sits in: head, nav, main, footer and the
// status toast. `css` is the page's own styles, `script` its progressive enhancement.
export function Page({
  head,
  css = '',
  origin = '',
  current = '',
  rescan = false,
  domain,
  script,
  mainClass,
  children,
}: {
  head?: any;
  css?: string;
  origin?: string;
  current?: string;
  rescan?: boolean;
  domain?: string;
  script?: string | null;
  mainClass?: string;
  children?: any;
}) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {head}
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        {raw(BRAND_FONTS_HEAD)}
        <style>{raw(BRAND_CSS + UI_CSS + css)}</style>
      </head>
      <body>
        <a class="skip" href="#main">
          Skip to content
        </a>
        <Nav origin={origin} current={current} rescan={rescan} />
        <main id="main" class={mainClass}>
          {children}
        </main>
        <Footer origin={origin} domain={domain} />
        <div class="flash" id="flash" role="status" aria-live="polite" />
        {script ? <script>{raw(script)}</script> : null}
      </body>
    </html>
  );
}

// The 0-100 scale with a marker at `score`. The one drawing used for every slop score
// on the site, so a visitor only has to learn it once.
// `bare` leaves out the names of the bands, for rows of a table that explains them once.
export function Scale({
  score,
  tier,
  dark,
  bare,
}: {
  score: number;
  tier: string;
  dark?: boolean;
  bare?: boolean;
}) {
  const at = Math.max(0, Math.min(100, Number(score) || 0));
  const bands = 'Lower is better: Clean is 0 to 9, Mild is 10 to 27, Heavy is 28 and up.';
  return (
    <div
      class={`scale scale-${String(tier).toLowerCase()}${dark ? ' scale-dark' : ''}${bare ? ' scale-bare' : ''}`}
      style={`--at:${at}`}
      role="img"
      aria-label={`${at} out of 100, ${tier}.${bare ? '' : ` ${bands}`}`}
    >
      <span class="sc-track">
        <i />
        <i />
        <i />
      </span>
      <span class="sc-pin" />
      {bare ? null : (
        <span class="sc-names" aria-hidden="true">
          <span>Clean</span>
          <span>Mild</span>
          <span>Heavy</span>
        </span>
      )}
    </div>
  );
}

// How scores are spread, drawn as columns standing on the 0-100 scale. `bins` are counts
// for equal steps of `binSize` points from 0. Pass `score` to mark one page on it, or
// `counts` to write each number on its column.
export function ScoreHistogram({
  bins,
  binSize,
  score = null,
  tier = null,
  noun = 'sites',
  counts = false,
  dark = false,
}: {
  bins: number[];
  binSize: number;
  score?: number | null;
  tier?: string | null;
  noun?: string;
  counts?: boolean;
  dark?: boolean;
}) {
  const most = Math.max(1, ...bins);
  const range = (i: number) => `${i * binSize} to ${Math.min(100, (i + 1) * binSize - 1)}`;
  const marked = typeof score === 'number' && Number.isFinite(score);
  const shown = bins.map((n, i) => (n ? `${range(i)}: ${n}` : '')).filter(Boolean);
  return (
    <div
      class={`hist${marked ? ' is-marked' : ''}${counts ? ' has-counts' : ''}${dark ? ' hist-dark' : ''}${marked && tier ? ` scale-${tier.toLowerCase()}` : ''}`}
    >
      <div
        class="hist-bars"
        role="img"
        aria-label={`Number of ${noun} by score. ${shown.join(', ')}.`}
      >
        {bins.map((n, i) => (
          <i
            style={`height:${n ? Math.max(3, Math.round((n / most) * 100)) : 0}%`}
            title={`Score ${range(i)}: ${n} ${noun}`}
          >
            {counts && n ? <b>{n}</b> : null}
          </i>
        ))}
      </div>
      <span class="sc-track" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span class="sc-names" aria-hidden="true">
        <span>Clean</span>
        <span>Mild</span>
        <span>Heavy</span>
      </span>
      {marked ? (
        <span class={`hist-pin${(score as number) > 60 ? ' is-far' : ''}`} style={`--at:${score}`}>
          <b>This page: {score}</b>
        </span>
      ) : null}
    </div>
  );
}

// Logo lockup: reticle mark + the `slop-detect` wordmark. Light or dark variant.
export function LogoLockup({ href = '/', dark = false, size = 24, label = 'slop-detect home' }) {
  return (
    <a class="logo" href={href} aria-label={label}>
      <span class="logo-mark">{raw(reticle(size, dark))}</span>
      <span class={dark ? 'logo-word logo-word-dark' : 'logo-word'}>slop-detect</span>
    </a>
  );
}

// The links a visitor is likely to want next. Everything else lives in the footer
// (and in the phone menu, which has room for it).
const NAV_LINKS = [
  { href: '/leaderboard', label: 'Leaderboard' },
  { href: '/compare', label: 'Compare' },
  { href: '/docs', label: 'Docs' },
  { href: '/blog', label: 'Blog' },
  { href: '/dashboard', label: 'Dashboard' },
];
const MENU_LINKS = [
  { href: '/', label: 'Scan a page' },
  ...NAV_LINKS,
  { href: '/directory', label: 'Directory' },
  { href: '/brand', label: 'Brand' },
];

// Navigation bar. `current` is the active path (e.g. '/leaderboard'); its link is
// marked aria-current. `rescan` adds the compact scan box (the result pages).
// `origin` prefixes the hrefs. Below 900px the links move into a <details> menu, so
// the bar stays one line and works without JavaScript.
export function Nav({ origin = '', current = '', rescan = false }) {
  const link = (l: { href: string; label: string }, cls?: string) => {
    const active = current === l.href;
    return (
      <a
        class={cls ? (active ? `${cls} ${cls}-active` : cls) : undefined}
        href={`${origin}${l.href}`}
        aria-current={active ? 'page' : undefined}
      >
        {l.label}
      </a>
    );
  };
  return (
    <nav class="nav" aria-label="Primary">
      <div class="nav-inner">
        <LogoLockup href={`${origin}/`} />
        {rescan ? <ScanInput variant="rescan" id="nav-rescan" label="Scan" /> : null}
        <div class="nav-links">
          {NAV_LINKS.map((l) => link(l, 'nav-link'))}
          <a class="nav-gh" href={GITHUB} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
        </div>
        <details class="nav-menu">
          <summary>Menu</summary>
          <div class="nav-sheet">
            {MENU_LINKS.map((l) => link(l))}
            <a href={GITHUB} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          </div>
        </details>
      </div>
    </nav>
  );
}

const FOOTER_GROUPS = [
  {
    label: 'Use it',
    links: [
      { href: '/', label: 'Scan a page' },
      { href: '/compare', label: 'Compare two pages' },
      { href: '/leaderboard', label: 'Leaderboard' },
      { href: '/directory', label: 'Directory' },
      { href: '/dashboard', label: 'Dashboard' },
    ],
  },
  {
    label: 'Build with it',
    links: [
      { href: '/docs', label: 'Docs' },
      { href: '/docs#api', label: 'API' },
      { href: '/openapi.json', label: 'OpenAPI spec' },
      { href: '/llms.txt', label: 'llms.txt' },
      { href: GITHUB, label: 'GitHub', external: true },
    ],
  },
  {
    label: 'About',
    links: [
      { href: '/blog', label: 'Blog' },
      { href: '/brand', label: 'Brand' },
      { href: '/pricing.md', label: 'Pricing' },
      { href: '/privacy.md', label: 'Privacy' },
      { href: '/terms.md', label: 'Terms' },
    ],
  },
];

// Footer: the dark band. Keeps the two framing lines (MNR-27): the fingerprint
// disclaimer and the reproduce-it-yourself command. Also carries SHELL_SCRIPT.
export function Footer({
  origin = '',
  domain = '<domain>',
  meta = '© 2026 slop-detect. MIT licensed.',
}) {
  return (
    <footer class="ft">
      <div class="ft-inner">
        <div class="ft-id">
          <LogoLockup href={`${origin}/`} dark={true} />
          <p class="ft-fp">A fingerprint, not a verdict.</p>
          <p class="ft-repro">Reproduce: npx slop-detect {domain}</p>
          <p class="ft-meta">{meta}</p>
        </div>
        {FOOTER_GROUPS.map((g) => (
          <div class="ft-links">
            <p class="ft-h">{g.label}</p>
            {g.links.map((l: { href: string; label: string; external?: boolean }) =>
              l.external ? (
                <a href={l.href} target="_blank" rel="noopener noreferrer">
                  {l.label}
                </a>
              ) : (
                <a href={`${origin}${l.href}`}>{l.label}</a>
              )
            )}
          </div>
        ))}
      </div>
      <script>{raw(SHELL_SCRIPT)}</script>
    </footer>
  );
}

// Scan box. Variants: 'hero' (default), 'rescan' (compact, in the result nav),
// 'leaderboard' (closing calls to action), and 'monitor' (inverted for a dark card).
// Without JavaScript it GETs /score; with it, SHELL_SCRIPT starts a scan directly.
export function ScanInput({
  variant = 'hero',
  action = '/score',
  method = 'get',
  name = 'domain',
  value = '',
  placeholder = 'yourdomain.com',
  label = 'Scan',
  id,
  formId,
  buttonId,
  describedBy,
}: {
  variant?: string;
  action?: string;
  method?: string;
  name?: string;
  value?: string;
  placeholder?: string;
  label?: string;
  id?: string;
  /** Hooks for a page that runs the scan itself (the home page). */
  formId?: string;
  buttonId?: string;
  describedBy?: string;
}) {
  const inputId = id || `scan-${variant}`;
  return (
    <form
      id={formId}
      class={`scan scan-${variant}`}
      action={action}
      method={method as 'get'}
      role="search"
      aria-label="Scan a domain for default-template habits"
    >
      <span class="scan-prefix" aria-hidden="true">
        https://
      </span>
      <label class="sr-only" for={inputId}>
        Page to scan
      </label>
      <input
        id={inputId}
        class="scan-input"
        name={name}
        type="text"
        value={value}
        placeholder={placeholder}
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck={false}
        inputmode="url"
        aria-describedby={describedBy}
        required
      />
      <button class="scan-go" type="submit" id={buttonId}>
        {label}
      </button>
    </form>
  );
}

// How a page made for reading ends: what to do next, with the scan box beside it.
export function ScanEnd({
  id,
  heading,
  origin = '',
  children,
}: {
  id: string;
  heading: string;
  origin?: string;
  children?: any;
}) {
  return (
    <section class="wrap sec" aria-labelledby={`${id}-h`}>
      <div class="scan-end">
        <div>
          <h2 class="h2" id={`${id}-h`}>
            {heading}
          </h2>
          {children}
        </div>
        <ScanInput variant="hero" action={`${origin}/score`} id={id} label="Scan" />
      </div>
    </section>
  );
}

// The corners of the mark around something, on the green table. Empty, or around a clean
// page: the red ones (MARK_CSS) are for what a scan found.
export function Frame({ children, clean = false }: { children: any; clean?: boolean }) {
  return (
    <div class={clean ? 'frame is-clean' : 'frame'}>
      <div class="frame-in">{children}</div>
    </div>
  );
}

// A page that says one thing: what happened and what to do next on paper, and on the green
// table what stands there now. Goes with <Page mainClass="is-full">.
export function Message({
  heading,
  field,
  busy,
  children,
}: {
  heading: any;
  field: any;
  busy?: boolean;
  children?: any;
}) {
  return (
    <div class="split" aria-busy={busy ? 'true' : undefined}>
      <div class="split-text">
        <h1 class="display-page">{heading}</h1>
        {children}
      </div>
      <div class="split-field">{field}</div>
    </div>
  );
}

// Button. `primary` (ink, green on hover), `outline`, or `monitor` (green CTA on
// dark). Renders an <a> when `href` is given, else a <button>.
export function Button({
  variant = 'primary',
  href,
  label,
  type = 'button',
  id,
  full = false,
  small = false,
  target,
  rel,
  children,
}: {
  variant?: string;
  href?: string;
  label?: any;
  type?: string;
  id?: string;
  full?: boolean;
  small?: boolean;
  target?: string;
  rel?: string;
  children?: any;
}) {
  const cls = `btn btn-${variant}${small ? ' btn-sm' : ''}${full ? ' btn-full' : ''}`;
  const content = children ?? label;
  const relAttr = rel || (target === '_blank' ? 'noopener noreferrer' : undefined);
  if (href) {
    return (
      <a class={cls} href={href} id={id} target={target} rel={relAttr}>
        {content}
      </a>
    );
  }
  return (
    <button class={cls} type={type as 'button'} id={id}>
      {content}
    </button>
  );
}

// Sample chip: a pill with a tier dot + a `domain · grade` label, linking to a
// Result. Pass an explicit `label` to override the composed one.
export function SampleChip({ href = '#', domain, grade, tier = 'Clean', label }) {
  return (
    <a class="chip" href={href}>
      <span class="chip-dot" style={`background:${tierFill(tier)}`} aria-hidden="true" />
      <span>{label || `${domain} · ${grade}`}</span>
    </a>
  );
}

// Stats strip: one line of real, singular stats (never an invented 4-up banner).
// `segments` is an array of clauses; a clause is a string or an array of tokens,
// where a token is a string (plain) or `{ n, color }` (a coloured numeral).
export function StatsStrip({ segments = [] }: { segments?: any[] }) {
  const clauses = segments.map((s) => (Array.isArray(s) ? s : [s]));
  return (
    <div class="stats">
      {clauses.map((tokens, i) => (
        <>
          {i > 0 ? (
            <span class="stats-mid" aria-hidden="true">
              ·
            </span>
          ) : null}
          <span>
            {tokens.map((t) =>
              typeof t === 'object' && t !== null ? (
                <b class="stats-num" style={t.color ? `color:${t.color}` : undefined}>
                  {t.n}
                </b>
              ) : (
                t
              )
            )}
          </span>
        </>
      ))}
    </div>
  );
}

// Letter-avatar chip: a rounded square whose background is chosen deterministically
// from the six-color chip palette by name hash (avatarColor). Decorative: the
// name is always rendered as text alongside it.
export function LetterAvatar({ name = '', size = 20 }) {
  const initial = String(name).trim().charAt(0).toUpperCase() || '·';
  return (
    <span
      class="av"
      style={`background:${avatarColor(name)};width:${size}px;height:${size}px;font-size:${Math.max(12, Math.round(size * 0.6))}px`}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

// Leaderboard row: a `16px 1fr auto` grid link: rank, name (avatar + domain),
// score then grade in its tier text color.
export function LeaderboardRow({ rank, domain, score, grade, tier = 'Clean', href = '#' }) {
  return (
    <a class="lr" href={href}>
      <span class="lr-rank">
        {rank == null ? (
          '·'
        ) : (
          <>
            <span class="sr-only">#</span>
            {rank}
          </>
        )}
      </span>
      <span class="lr-name">
        <LetterAvatar name={domain} size={20} />
        <span class="lr-dom">{domain}</span>
      </span>
      <span class="lr-score">
        <span>{score}</span>{' '}
        <span class="lr-grade" style={`color:${tierText(tier)}`}>
          {grade}
        </span>
      </span>
    </a>
  );
}

// Score-tier readout: a bordered label with a tier dot, the uppercase TIER in its
// text color, and `score grade`. The word carries the tier; green and amber look
// alike to red-green colour-blind readers, so the dot is never the only cue.
export function ScoreTierBadge({ tier = 'Clean', score, grade }) {
  return (
    <span class="stb" title="uncalibrated beta">
      <span class="stb-dot" style={`background:${tierFill(tier)}`} aria-hidden="true" />
      <span class="stb-tier" style={`color:${tierText(tier)}`}>
        {String(tier).toUpperCase()}
      </span>
      <span class="stb-meta">
        {score} {grade}
      </span>
      <span class="sr-only"> (uncalibrated beta)</span>
    </span>
  );
}

// Live badge (the inline-flex HTML pill): dark "slop" segment + a tier-colored
// `grade · score` segment. The SVG twin lives in _badge.tsx. Colors from _theme.
export function LiveBadge({ tier = 'Clean', grade, score }) {
  const c = badgeColors(tier);
  return (
    <span
      class="live-badge"
      role="img"
      aria-label={`slop-detect: ${grade} · ${score} (uncalibrated beta)`}
      title="uncalibrated beta"
    >
      <span class="lb-l">slop</span>
      <span class="lb-r" style={`background:${c.bg};color:${c.ink}`}>
        {grade} · {score}
      </span>
    </span>
  );
}

// Monitor card: the dark sign-up panel. Posts to /api/watch with additive opt-ins
// (see MONITOR_SCRIPT). Says plainly that alerts are not switched on yet.
export function MonitorCard({ domain }: { domain?: string }) {
  return (
    <section class="mon" id="monitor" aria-labelledby="mon-h">
      <div class="mon-inner">
        <div>
          <h2 id="mon-h" class="mon-h">
            Get an email if {domain || 'your site'} starts to look like a template.
          </h2>
          <p class="mon-body">
            Join the waitlist and we record the current score as your baseline. When monitoring
            launches, a daily re-scan compares against it and emails you when the score gets worse
            or the page drifts from its own DESIGN.md. Scanning stays free either way.
          </p>
          <p class="mon-fine">
            Double opt-in: nothing is sent until you confirm. Watching is free during validation,
            and the engine stays MIT. Read about <a href="/pricing.md">pricing</a> and{' '}
            <a href="/privacy.md">privacy</a>.
          </p>
        </div>
        <form class="mon-form" id="watchForm" novalidate>
          <div class="mon-field">
            <label for="watchDomain">Domain</label>
            <input
              id="watchDomain"
              type="text"
              value={domain || ''}
              placeholder="your-site.com"
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
              inputmode="url"
              required
            />
          </div>
          <div class="mon-field">
            <label for="watchEmail">Email</label>
            <input
              id="watchEmail"
              type="email"
              placeholder="you@company.com"
              autocomplete="email"
              required
            />
          </div>
          <div class="mon-opts">
            <label class="mon-opt" for="watchSystem">
              <input type="checkbox" id="watchSystem" checked />
              Also watch for drift from my DESIGN.md
            </label>
            <label class="mon-opt" for="watchList">
              <input type="checkbox" id="watchList" />
              List my site in the public directory
            </label>
          </div>
          <button id="watchGo" class="btn btn-monitor" type="submit">
            Watch this domain
          </button>
          <p class="mon-msg" id="watchMsg" role="status" aria-live="polite" />
        </form>
      </div>
      <script>{raw(MONITOR_SCRIPT)}</script>
    </section>
  );
}

// Code block: dark surface, JetBrains Mono. `code` is the plain snippet. With `lang` it is
// coloured and the language is named above it; `html` is for markup that is already
// tokenized. `wrap` switches from horizontal scroll to wrapping. `copy` adds a copy
// button (wired by SHELL_SCRIPT).
export function CodeBlock({
  html,
  code = '',
  lang,
  label,
  wrap = false,
  copy = false,
}: {
  html?: string;
  code?: string;
  lang?: Lang;
  label?: string;
  wrap?: boolean;
  copy?: boolean;
}) {
  const markup = html || (lang ? highlight(code, lang) : '');
  const block = (
    <pre class={wrap ? 'cb cb-wrap' : 'cb'} aria-label={label} tabindex={wrap ? undefined : 0}>
      <code>{markup ? raw(markup) : code}</code>
    </pre>
  );
  if (!copy && !lang) return block;
  return (
    <div class={lang ? `cb-box has-lang lang-${lang}` : 'cb-box'}>
      {lang ? <span class="cb-lang">{lang}</span> : null}
      {block}
      {copy ? (
        <button class="cb-copy" type="button" data-copy aria-label={`Copy ${label || 'code'}`}>
          Copy
        </button>
      ) : null}
    </div>
  );
}

// Section ledger: the 1.5px ink rule above a plain label, for long reference pages
// (structural hierarchy, never a decorative pill). The rule lives in BRAND_CSS.
export function SectionLedger({ tag, label }: { tag?: string; label: string }) {
  return (
    <div class="section-ledger">
      {tag ? <span class="ledger-tag">{tag}</span> : null}
      <span class="ledger-label">{label}</span>
    </div>
  );
}

// CTA section: a serif heading, a body line, a primary + outline button row, and an
// optional closing quote. `primary`/`secondary` are `{ href, label }`.
export function Cta({
  heading,
  body,
  primary,
  secondary,
  manifesto,
}: {
  heading: string;
  body?: string;
  primary?: { href: string; label: string };
  secondary?: { href: string; label: string };
  manifesto?: string;
}) {
  return (
    <section class="cta">
      <h2 class="cta-h">{heading}</h2>
      {body ? <p class="cta-body lead">{body}</p> : null}
      {primary || secondary ? (
        <div class="cta-row">
          {primary ? <Button variant="primary" href={primary.href} label={primary.label} /> : null}
          {secondary ? (
            <Button variant="outline" href={secondary.href} label={secondary.label} />
          ) : null}
        </div>
      ) : null}
      {manifesto ? <blockquote class="cta-manifesto">{manifesto}</blockquote> : null}
    </section>
  );
}
