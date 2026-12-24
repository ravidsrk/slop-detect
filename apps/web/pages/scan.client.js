/* global window, location */
// What every page that runs a scan shares: reading an address, proving that a person
// asked, saying what went wrong, and keeping the picture for the result page. The page
// sources put this in front of their own script, inside the same <script> tag.
// eslint-disable-next-line no-unused-vars -- used by the script that follows it
const slopScan = (function () {
  'use strict';

  // ── addresses ──────────────────────────────────────────────────────────────
  // The field shows a fixed "https://", so an address put into it must not bring its own.
  function stripScheme(u) {
    return String(u == null ? '' : u)
      .trim()
      .replace(/^https?:\/\//i, '');
  }
  function domainOf(u) {
    try {
      return new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, '');
    } catch (_) {
      return u;
    }
  }
  // An address with http:// keeps it, since that site may not have https. The fixed part in
  // front of the field then steps aside.
  const isHttp = (u) => /^http:\/\//i.test(u.trim());
  // A page on the visitor's own machine or network. Our browser can't open it.
  function isLocal(u) {
    const host = domainOf(u).toLowerCase();
    return (
      /^(localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|\[::1\])/.test(host) || /\.local$/.test(host)
    );
  }

  // ── what to say when the server says no ────────────────────────────────────
  function explain(status, d) {
    if (status === 429)
      return ['That was a lot of scans in a short time.', 'Wait a minute, then try again.'];
    if (d.error === 'turnstile_required')
      return ["We couldn't confirm that you're a person.", 'Reload the page and try again.'];
    if (d.code === 'scanner_busy')
      return ['Too many people are scanning right now.', 'Wait a minute, then try again.'];
    if (d.code === 'browser_quota_exhausted') {
      const start = new Date(Date.now() + d.retryAfter * 1000);
      const time = start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return [
        "We're out of scans for today.",
        `New ones start at ${time} your time. Or run it on your own machine with npx slop-detect.`,
      ];
    }
    if (status === 400)
      return [
        d.error || "That address didn't work.",
        'Use the address of a public page, like yourdomain.com.',
      ];
    const later = status >= 500 ? 'Nothing was saved. Try again in a minute.' : '';
    return [d.message || d.error || 'Something went wrong on our side.', d.hint || later];
  }

  // ── proof that a person asked (Cloudflare Turnstile) ───────────────────────
  // A token is used once, so ask for a new one after each scan.
  let token = null;
  let widget = null;
  let asking = false; // the widget is waiting for a click
  let failedAt = 0;
  function mount(host) {
    if (widget !== null || !window.turnstile || window.__noTurnstile) return;
    widget = window.turnstile.render(host, {
      sitekey: window.__TURNSTILE_SITEKEY || '0x4AAAAAADWirXpm1gXBhB5E', // public
      theme: 'light',
      appearance: 'interaction-only', // stays invisible unless a person has to act
      callback: (t) => {
        token = t;
        asking = false;
      },
      'before-interactive-callback': () => {
        asking = true;
      },
      'error-callback': () => {
        token = null;
        asking = false;
        failedAt = Date.now();
      },
      'expired-callback': () => {
        token = null;
      },
    });
  }
  function mountTurnstile(host) {
    // Our key only works on our own domain, so a local copy of the site goes without.
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !window.__TURNSTILE_SITEKEY)
      window.__noTurnstile = true;
    if (window.__noTurnstile) return;
    const mounting = setInterval(() => {
      mount(host);
      if (widget !== null || window.__noTurnstile) clearInterval(mounting);
    }, 100);
    setTimeout(() => clearInterval(mounting), 15000);
  }
  // Resolves to a token, or to null when there is none to be had; the server decides
  // whether that is good enough. `onAsk` runs while the widget waits for a click.
  function getToken(onAsk) {
    return new Promise((resolve) => {
      const start = Date.now();
      const look = () => {
        // After an error the widget tries again by itself, so give it a moment.
        const limit = asking ? 60000 : failedAt ? 2500 : 7000;
        if (token) return resolve(token);
        if (window.__noTurnstile || Date.now() - start > limit) return resolve(null);
        if (asking && onAsk) onAsk();
        setTimeout(look, 100);
      };
      look();
    });
  }
  function renewToken() {
    token = null;
    if (window.turnstile && widget !== null) {
      try {
        window.turnstile.reset(widget);
      } catch (_) {}
    }
  }

  // ── what this tab keeps ────────────────────────────────────────────────────
  // The picture of the page and the raw data never reach our storage. They wait here, in
  // this tab, for the result page to pick up. Only the last three scans are kept.
  const KEPT = ['pic', 'aeo', 'raw'];
  const drop = (id) => KEPT.forEach((k) => sessionStorage.removeItem('slop:' + k + ':' + id));
  function keep(id, data, aeo) {
    const { picture, starterDesignMd } = data;
    const rest = { ...data, ...(aeo ? { aeo } : {}) };
    ['picture', 'outline', 'unsaved', 'starterDesignMd'].forEach((k) => delete rest[k]);
    const json = JSON.stringify(rest, null, 2);
    const put = () => {
      if (picture) sessionStorage.setItem('slop:pic:' + id, JSON.stringify({ parts: picture }));
      if (aeo) sessionStorage.setItem('slop:aeo:' + id, JSON.stringify(aeo));
      sessionStorage.setItem('slop:raw:' + id, JSON.stringify({ json, designMd: starterDesignMd }));
    };
    try {
      let ids = JSON.parse(sessionStorage.getItem('slop:kept') || '[]').filter((x) => x !== id);
      while (ids.length > 2) drop(ids.shift());
      try {
        put();
      } catch (_) {
        // Full: make room, then try once more. The result page works without all this.
        ids.forEach(drop);
        ids = [];
        put();
      }
      sessionStorage.setItem('slop:kept', JSON.stringify([...ids, id]));
    } catch (_) {
      try {
        drop(id);
      } catch (__) {}
    }
  }

  // A scan box or a "Scan again" link on this site leaves a note in sessionStorage before
  // it comes here (SHELL_SCRIPT in _ui.tsx). Only our own pages can write one, so a scan
  // may start at once when the note is about `address`. Returns its extras, or null.
  function takeNote(address) {
    let note = null;
    try {
      note = JSON.parse(sessionStorage.getItem('slop:scan') || 'null');
      // Reloading, or coming back here later, should show the form.
      sessionStorage.removeItem('slop:scan');
    } catch (_) {}
    const fresh = note && address && note.url === address && Date.now() - note.at < 15000;
    return fresh ? String(note.extra || '').split(' ') : null;
  }

  return {
    stripScheme,
    domainOf,
    isHttp,
    isLocal,
    explain,
    mountTurnstile,
    getToken,
    renewToken,
    keep,
    drop,
    takeNote,
  };
})();
