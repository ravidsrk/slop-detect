/* global document, window, location, history, slopScan */
// The home page's behaviour, inlined into public/index.html by scripts/build-pages.ts.
//
// One scan has three outcomes. Saved: go to /r/<id>. Not saved (a private scan, or
// storage is down): show the same result here, from the HTML the server sent. Failed:
// come back to the form with the address still in it and say what went wrong.
(function () {
  'use strict';
  const { stripScheme, domainOf, isHttp, explain, keep, drop } = slopScan;
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const form = $('form'),
    urlInput = $('url'),
    goBtn = $('go'),
    statusEl = $('status'),
    resultEl = $('result');
  const TITLE = document.title;

  // ── the address field ──────────────────────────────────────────────────────
  const showScheme = () => form.classList.toggle('is-http', isHttp(urlInput.value));
  urlInput.addEventListener('input', () => {
    if (/^https:\/\//i.test(urlInput.value)) urlInput.value = stripScheme(urlInput.value);
    showScheme();
    if (statusEl.textContent) say();
  });
  // "Paste a URL" works anywhere on the page, not only inside the field.
  document.addEventListener('paste', (e) => {
    if (root.classList.contains('is-scanning') || root.classList.contains('has-result')) return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;
    const text = ((e.clipboardData && e.clipboardData.getData('text')) || '').trim();
    if (!/^(https?:\/\/)?[^\s/]+\.[a-z]{2,}([/?#:]\S*)?$/i.test(text)) return;
    e.preventDefault();
    urlInput.value = isHttp(text) ? text : stripScheme(text);
    showScheme();
    window.scrollTo(0, 0);
    urlInput.focus();
  });

  // ── messages under the form ────────────────────────────────────────────────
  function say(what, then, command) {
    statusEl.textContent = '';
    if (what) urlInput.setAttribute('aria-invalid', 'true');
    else urlInput.removeAttribute('aria-invalid');
    if (!what) return;
    const line = document.createElement('b');
    line.textContent = what;
    statusEl.append(line, then || '');
    if (command) {
      const code = document.createElement('code');
      code.textContent = command;
      statusEl.append(' ', code);
    }
  }
  function flash(text) {
    const el = $('flash');
    el.textContent = text;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2400);
  }

  // ── the waiting state ──────────────────────────────────────────────────────
  // The server sends one answer at the end, so these lines go by the clock. They name what
  // a scan does in that order, not a measured progress.
  const STEPS = [
    [0, 'Opening the page in a real browser.'],
    [3, 'Waiting for its fonts and images.'],
    [6, 'Measuring type, color and layout.'],
    [20, 'Still going. A slow page, or many scans at once, can take a minute.'],
  ];
  let running = null;
  let clock = null;
  let t0 = 0;
  let ask = false; // a box has to be ticked first

  function tick() {
    const s = Math.floor((Date.now() - t0) / 1000);
    $('waitSec').textContent = s + (s === 1 ? ' second' : ' seconds');
    const line = ask
      ? 'Please tick the box below first.'
      : STEPS.filter(([from]) => s >= from).pop()[1];
    if ($('waitLine').textContent !== line) $('waitLine').textContent = line;
  }
  function startWaiting(url) {
    const name = domainOf(url);
    root.classList.add('is-scanning');
    document.title = 'Scanning ' + name + '…';
    $('waitName').textContent = name;
    window.scrollTo(0, 0);
    $('waitName').focus({ preventScroll: true });
    t0 = Date.now();
    ask = false;
    clearInterval(clock);
    tick();
    clock = setInterval(tick, 1000);
  }

  function showForm() {
    if (running) running.abort();
    running = null;
    clearInterval(clock);
    root.classList.remove('is-scanning', 'has-result');
    document.title = TITLE;
    goBtn.disabled = false;
  }
  $('waitStop').addEventListener('click', () => {
    showForm();
    urlInput.focus();
  });
  // Coming back with the browser's Back button can restore the page mid-scan.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) showForm();
  });

  slopScan.mountTurnstile('#turnstile-host');

  // ── a scan ─────────────────────────────────────────────────────────────────
  async function scan({ refresh = false } = {}) {
    const url = urlInput.value.trim();
    if (!url) {
      say('Paste the address of a page first.', 'For example yourdomain.com.');
      urlInput.focus();
      return;
    }
    if (slopScan.isLocal(url)) {
      const local = 'http://' + stripScheme(url);
      say(
        "We can't reach a page on your own machine.",
        'Run this there instead:',
        'npx slop-detect ' + local
      );
      urlInput.focus();
      return;
    }

    const isPrivate = $('optPrivate').checked;
    const preset = $('optPreset').value;
    const payload = {
      url,
      axes: [
        'design',
        ...($('optCopy').checked ? ['copy'] : []),
        ...($('optCraft').checked ? ['craft'] : []),
      ],
      picture: true,
      ...(isPrivate ? { share: false } : {}),
      ...($('optSystem').checked ? { designMd: true } : {}),
      ...(preset !== 'full' ? { preset } : {}),
      ...(refresh ? { refresh: true } : {}),
    };

    say();
    goBtn.disabled = true;
    startWaiting(url);
    const mine = (running = new AbortController());
    const post = (path, body, headers) =>
      fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: mine.signal,
      });

    try {
      const pass = await slopScan.getToken(() => {
        ask = true;
        t0 = Date.now(); // nothing runs yet
        tick();
      });
      ask = false;
      tick();
      if (mine.signal.aborted) return;
      const aeoReq = $('optAeo').checked
        ? post('/api/aeo', { url })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        : null;
      const r = await post('/api/scan', payload, pass ? { 'X-Turnstile-Token': pass } : {});
      const data = await r.json().catch(() => ({ error: '' }));
      const aeoData = await aeoReq;
      if (mine.signal.aborted) return;
      if (!r.ok || typeof data.error === 'string') {
        showForm();
        say(...explain(r.status, data));
        urlInput.focus();
        return;
      }
      if (data.id && !isPrivate) {
        keep(data.id, data, aeoData);
        window.location.href = '/r/' + encodeURIComponent(data.id);
        return;
      }
      render(data, Date.now() - t0, aeoData);
    } catch (_) {
      if (mine.signal.aborted) return;
      showForm();
      say("We couldn't reach our server.", 'Check your connection, then try again.');
      urlInput.focus();
    } finally {
      slopScan.renewToken();
    }
  }

  // A result with no address of its own: shown in place of the form.
  function render(data, ms, aeoData) {
    const { id, html, script } = data.unsaved || {};
    showForm();
    if (!html) {
      say('The scan finished, but we could not show its result.', 'Try again in a minute.');
      return;
    }
    keep(id, data, aeoData);
    resultEl.innerHTML = html;
    const run = document.createElement('script');
    run.textContent = script;
    resultEl.append(run);
    drop(id); // the script has read them; a private scan leaves nothing behind
    root.classList.add('has-result');
    history.pushState({ result: true }, '', '#result');
    openResult(data, ms);
  }
  function openResult(data, ms) {
    const domain = domainOf(data.finalUrl || data.url);
    document.title = domain + ' · Slop Detector';
    window.scrollTo(0, 0);
    const h1 = resultEl.querySelector('h1');
    h1.setAttribute('tabindex', '-1');
    h1.focus({ preventScroll: true });
    flash('Done in ' + (ms / 1000).toFixed(1) + ' seconds');
    $('newScan').addEventListener('click', () => {
      history.back();
    });
    $('monitorNudgeLink').addEventListener('click', (e) => {
      e.preventDefault();
      $('watchDomain').value = domain;
      $('monitor').scrollIntoView({ block: 'center' });
      $('watchEmail').focus({ preventScroll: true });
    });
  }
  window.addEventListener('popstate', () => {
    if (location.hash === '#result' && resultEl.firstChild) {
      root.classList.add('has-result');
      return;
    }
    if (!root.classList.contains('has-result')) return;
    showForm();
    window.scrollTo(0, 0);
    urlInput.focus({ preventScroll: true });
    urlInput.select();
  });

  // ── ways to start one ──────────────────────────────────────────────────────
  form.noValidate = true; // our own message is easier to see than the browser's bubble
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    scan();
  });
  document.querySelectorAll('.examples button').forEach((b) => {
    b.addEventListener('click', () => {
      urlInput.value = stripScheme(b.dataset.url);
      showScheme();
      scan();
    });
  });

  // /?url=… fills in the address and stops there: a link from another site must not be
  // able to spend a visitor's scans (#389).
  (function prefillFromQuery() {
    const q = new URLSearchParams(location.search).get('url');
    if (!q) return;
    urlInput.value = stripScheme(q);
    if (isHttp(q)) urlInput.value = 'http://' + urlInput.value;
    showScheme();
    urlInput.focus();
  })();

  (function startIfHandedOff() {
    const extra = slopScan.takeNote(new URLSearchParams(location.search).get('url'));
    if (!extra) {
      root.classList.remove('is-scanning');
      return;
    }
    if (extra.includes('system')) $('optSystem').checked = true;
    if (extra.includes('private')) $('optPrivate').checked = true;
    scan({ refresh: extra.includes('refresh') });
  })();
  if (location.hash === '#result')
    history.replaceState(null, '', location.pathname + location.search);

  // ── the rest of the page ───────────────────────────────────────────────────
  // How the leaderboard's sites are spread over the scale. The numbers change when that
  // list is refreshed, so they are read here and not written into the page.
  (async () => {
    const box = $('spread');
    try {
      const r = await fetch('/leaderboard.json');
      const d = await r.json();
      const bins = d.scoreDistribution;
      const most = Math.max(...bins);
      if (!(d.scored > 0) || bins.length !== 10 || !(most > 0)) return;
      const range = (i) => i * 10 + ' to ' + (i === 9 ? 100 : i * 10 + 9);
      box.querySelectorAll('.hist-bars i').forEach((bar, i) => {
        bar.style.height = bins[i] ? Math.max(3, Math.round((bins[i] / most) * 100)) + '%' : 0;
        bar.title = 'Score ' + range(i) + ': ' + bins[i] + (bins[i] === 1 ? ' site' : ' sites');
      });
      const spread = bins.map((n, i) => (n ? range(i) + ': ' + n : '')).filter(Boolean);
      box
        .querySelector('.hist-bars')
        .setAttribute('aria-label', 'Number of sites by score. ' + spread.join(', ') + '.');
      const link = box.querySelector('a');
      link.textContent = 'See the leaderboard';
      $('spreadText').replaceChildren(
        d.scored +
          ' well-known sites, by score. The average is ' +
          Math.round(d.stats.avgScore) +
          '. ',
        link,
        '.'
      );
      box.classList.add('is-in');
    } catch (_) {
      // The plain scale stays.
    }
  })();

  // Only once there are enough scans for the number to say something.
  (async () => {
    try {
      const s = await (await fetch('/api/stats')).json();
      if (!(s.count >= 50)) return;
      const el = $('hubStats');
      el.textContent =
        ' People have scanned ' +
        s.count.toLocaleString('en-US') +
        ' pages here so far. The average score is ' +
        Math.round(s.avgScore) +
        '.';
      el.hidden = false;
    } catch (_) {}
  })();

  // Tabs for the other ways to run it. Without this script the panels are simply stacked.
  (function () {
    const list = $('tabs');
    const tabs = [...list.children];
    const show = (tab) => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute('aria-selected', on);
        t.tabIndex = on ? 0 : -1;
        $(t.dataset.tab).hidden = !on;
      });
    };
    list.setAttribute('role', 'tablist');
    list.setAttribute('aria-label', 'Ways to run it');
    tabs.forEach((t, i) => {
      const panel = $(t.dataset.tab);
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', t.id);
      t.addEventListener('click', () => show(t));
      t.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const next = tabs[(i + step + tabs.length) % tabs.length];
        show(next);
        next.focus();
      });
    });
    $('tools').classList.add('is-tabbed');
    list.hidden = false;
    show(tabs[0]);
  })();
})();
