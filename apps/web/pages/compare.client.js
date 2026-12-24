/* global document, window, location, history, slopScan */
// Behaviour of /compare, inlined into public/compare/index.html.
//
// "Compare" scans both pages and opens /compare/<scan>/<scan>. A page whose result we
// already have (the one the visitor came from, or the one that worked last time) is not
// scanned again.
//
// Before that, each field says what is on record for its address: the benchmark behind the
// leaderboard (leaderboard.json) names the sites, and /api/opt-in has the scores their
// owners agreed to publish. Nothing else about a third party's score may appear here.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const fields = [$('cmpA'), $('cmpB')];
  const cards = [$('cardA'), $('cardB')];
  const summary = $('cmpDeltaSummary');
  const esc = (s) =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const nameOf = (field) => slopScan.domainOf(field.value.trim()).toLowerCase();
  const plain = (u) => slopScan.stripScheme(u).replace(/\/$/, '');

  // Results we can use as they are: { address, id } per field.
  const have = [null, null];
  const usable = (i) => have[i] && have[i].address === plain(fields[i].value);

  // ── what is on record ──────────────────────────────────────────────────────
  let benchmark = 'loading'; // loading, ready or error
  let sites = {};
  let published = {}; // scores whose owners opted in
  let asked = 0;

  const flagged = (n) =>
    n === 0
      ? '✓ 0 patterns flagged on record'
      : `${n} pattern${n === 1 ? '' : 's'} flagged on record, breakdown unavailable`;

  function describe(name) {
    if (!name) return '';
    if (benchmark === 'loading') return 'Looking it up…';
    if (benchmark === 'error') return 'Corpus unavailable, so we can’t say what is on record.';
    const own = published[name];
    if (own) {
      const count =
        typeof own.patternsFlagged === 'number'
          ? flagged(own.patternsFlagged)
          : 'Pattern count unavailable';
      return (
        `<b class="arena-num">${Number(own.score)}<small>/100</small></b> ` +
        `<span class="arena-grade">${esc(own.grade)}</span>, ${esc(own.tier)}. ${count}. ` +
        `<a class="link" href="/score/${encodeURIComponent(name)}">Open its page</a>`
      );
    }
    const site = sites[name];
    if (!site) return '';
    if (site.scored !== true)
      return (
        `No successful scan on record${site.reason ? ` (${esc(site.reason)})` : ''}. ` +
        'The site turned our browser away, so a new scan may fail too.'
      );
    return `${flagged(site.patternsFlagged)}. Its score is private (opt-in required).`;
  }

  function summarize([a, b]) {
    if (!a || !b || benchmark === 'loading') return '';
    if (benchmark === 'error')
      return 'Corpus unavailable, but you can still scan both pages with Compare.';
    const failed = [a, b].filter((n) => sites[n] && sites[n].scored !== true && !published[n]);
    if (failed.length)
      return `${failed.join(' and ')} ha${failed.length === 1 ? 's' : 've'} no successful scan on record.`;
    if (published[a] && published[b]) {
      const gap = published[b].score - published[a].score;
      if (!gap) return `A tie on record: both score ${published[a].score}.`;
      const [low, high] = gap > 0 ? [a, b] : [b, a];
      return `On record, ${low} comes out cleaner, with ${published[low].score} points against ${published[high].score}.`;
    }
    if (sites[a] || sites[b])
      return 'Public scores are withheld until each domain owner opts in. Press Compare to scan both pages yourself.';
    return '';
  }

  // These notes can come in late. They never take the place of a message: a field we complained
  // about keeps it until it is changed or tried again, and so does the line for trouble that is
  // not about one of the pages.
  let trouble = '';
  function showRecords() {
    const names = fields.map(nameOf);
    const wrong = fields.map((field) => field.hasAttribute('aria-invalid'));
    names.forEach((name, i) => {
      if (wrong[i]) return;
      cards[i].innerHTML = usable(i)
        ? `We already have <a class="link" href="/r/${have[i].id}">its result</a> and will use that.`
        : describe(name);
    });
    summary.textContent = trouble || (wrong.some(Boolean) ? '' : summarize(names));
  }
  function takeBack(i) {
    fields[i].removeAttribute('aria-invalid');
    cards[i].innerHTML = '';
    summary.textContent = trouble = '';
  }

  async function lookUp() {
    showRecords();
    const mine = ++asked;
    const names = fields.map(nameOf).filter(Boolean);
    if (benchmark !== 'ready' || !names.length) return;
    let rows = {};
    try {
      const r = await fetch('/api/opt-in?domains=' + encodeURIComponent(names.join(',')));
      const data = r.ok ? await r.json() : null;
      rows = (data && data.domains) || {};
    } catch (_) {
      // Then nothing is public as far as we know.
    }
    if (mine !== asked) return;
    published = {};
    Object.keys(rows).forEach((name) => {
      const row = rows[name];
      if (row && typeof row.score === 'number' && row.grade) published[name.toLowerCase()] = row;
    });
    showRecords();
  }

  // ── the form ───────────────────────────────────────────────────────────────
  const boxOf = (field) => field.closest('.scan');
  function tidy(field) {
    if (/^https:\/\//i.test(field.value)) field.value = slopScan.stripScheme(field.value);
    const box = boxOf(field);
    if (box) box.classList.toggle('is-http', slopScan.isHttp(field.value));
  }
  function fill(a, b) {
    [a, b].forEach((address, i) => {
      if (address == null) return;
      fields[i].value = slopScan.isHttp(address) ? address : slopScan.stripScheme(address);
      tidy(fields[i]);
    });
  }
  fields.forEach((field, i) => {
    field.addEventListener('input', () => {
      tidy(field);
      takeBack(i);
    });
    field.addEventListener('change', lookUp);
  });
  // Say what is wrong, right under the field it is about.
  function complain(i, what, then) {
    fields[i].setAttribute('aria-invalid', 'true');
    cards[i].innerHTML = `<span class="cmp-bad"><b>${esc(what)}</b> ${esc(then || '')}</span>`;
  }

  // ── scanning both ──────────────────────────────────────────────────────────
  let running = null;
  let clock = null;
  const root = document.documentElement;
  const title = document.title;

  // The server answers once, at the end of a scan, so these lines go by the clock. They
  // name what a scan does in that order, not a measured progress. That one page is done is
  // measured: browsers start 20 seconds apart, so the second page takes longer.
  const STEPS = [
    [0, 'Opening the pages in a real browser.'],
    [4, 'Waiting for their fonts and images.'],
    [8, 'Measuring type, color and layout.'],
    [40, 'Still going. A slow page, or many scans at once, can take a minute.'],
  ];
  let t0 = 0;
  let ask = false; // a box has to be ticked first
  let oneDone = false;
  function tick() {
    const s = Math.floor((Date.now() - t0) / 1000);
    $('waitSec').textContent = s + (s === 1 ? ' second' : ' seconds');
    let line = STEPS.filter(([from]) => s >= from).pop()[1];
    if (oneDone && s < 40) line = 'One page is done. Now the other one.';
    if (ask) line = 'Please tick the box below first.';
    if ($('waitLine').textContent !== line) $('waitLine').textContent = line;
  }
  function startWaiting(names, ready) {
    root.classList.add('is-scanning');
    document.title = 'Comparing…';
    $('waitName').textContent = names.join(' and ');
    names.forEach((name, i) => {
      $('waitOf' + i).textContent = name;
      $('waitAt' + i).textContent = ready[i] ? 'Already scanned' : 'Scanning';
      $('wait' + i).classList.toggle('is-done', ready[i]);
    });
    window.scrollTo(0, 0);
    $('waitName').focus({ preventScroll: true });
    t0 = Date.now();
    ask = false;
    oneDone = false;
    clearInterval(clock);
    tick();
    clock = setInterval(tick, 1000);
  }
  function showForm() {
    if (running) running.abort();
    running = null;
    clearInterval(clock);
    root.classList.remove('is-scanning');
    document.title = title;
  }

  async function compare({ refresh = false } = {}) {
    const urls = fields.map((f) => f.value.trim());
    fields.forEach((f, i) => f.hasAttribute('aria-invalid') && takeBack(i));
    summary.textContent = trouble = '';
    let wrong = -1;
    const stop = (i, what, then) => {
      complain(i, what, then);
      if (wrong < 0) wrong = i;
    };
    urls.forEach((url, i) => {
      if (!url) stop(i, 'Paste the address of a page.', 'For example yourdomain.com.');
      else if (slopScan.isLocal(url))
        stop(i, "We can't reach a page on your own machine.", 'Use the address of a public page.');
    });
    const names = urls.map(plain);
    if (wrong < 0 && names[0].toLowerCase() === names[1].toLowerCase())
      stop(1, 'That is the same page twice.', 'Compare it with a different one.');
    if (wrong >= 0) {
      fields[wrong].focus();
      return;
    }

    const ready = fields.map((_, i) => !refresh && !!usable(i));
    startWaiting(names, ready);
    const mine = (running = new AbortController());
    const scan = async (url, i, pass) => {
      const r = await fetch('/api/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(pass ? { 'X-Turnstile-Token': pass } : {}),
        },
        body: JSON.stringify({
          url,
          axes: ['design', 'copy', 'craft'],
          picture: true,
          ...(refresh ? { refresh: true } : {}),
        }),
        signal: mine.signal,
      });
      const data = await r.json().catch(() => ({ error: '' }));
      const failed = !r.ok || typeof data.error === 'string';
      $('waitAt' + i).textContent = failed ? 'No result' : 'Done';
      $('wait' + i).classList.add('is-done');
      oneDone = true;
      const aboutPage = r.status === 400 || r.status === 422;
      return failed ? { why: slopScan.explain(r.status, data), aboutPage } : { data };
    };
    const lost = () => ({
      why: ["We couldn't reach our server.", 'Check your connection, then try again.'],
    });

    // Each scan needs its own proof that a person asked, so they start one after the other
    // and then run side by side.
    const jobs = [];
    for (const [i, url] of urls.entries()) {
      if (ready[i]) {
        jobs.push({ data: { id: have[i].id } });
        continue;
      }
      const pass = await slopScan.getToken(() => {
        ask = true;
        if (i === ready.indexOf(false)) t0 = Date.now(); // nothing runs yet
        tick();
      });
      ask = false;
      tick();
      if (mine.signal.aborted) return;
      slopScan.renewToken();
      jobs.push(scan(url, i, pass).catch(lost));
    }
    const done = await Promise.all(jobs);
    if (mine.signal.aborted) return;

    done.forEach(({ data }, i) => {
      if (!data || !data.id) return;
      if (data.picture) slopScan.keep(data.id, data);
      have[i] = { address: names[i], id: data.id };
    });
    if (done.every((d) => d.data && d.data.id)) {
      // The Back button should find the form as it was.
      const back = names.map((n, i) => `${'ab'[i]}=${encodeURIComponent(n)}`).join('&');
      history.replaceState(null, '', '/compare?' + back);
      window.location.href = '/compare/' + have.map((h) => h.id).join('/');
      return;
    }

    // At least one is missing. Say so next to its field, and keep what did work. When it is
    // our server that has the trouble, once is enough.
    showForm();
    showRecords();
    const failed = done.map((d) => (d.why ? d.why.join(' ') : ''));
    if (failed[0] && failed[0] === failed[1] && !done[0].aboutPage) trouble = failed[0];
    else done.forEach(({ why }, i) => why && complain(i, ...why));
    if (!failed.some(Boolean)) trouble = 'We could not save both results. Try again in a minute.';
    summary.textContent = trouble;
    done.forEach(({ data }, i) => {
      if (!data || data.score == null) return;
      const link = data.id ? ` <a class="link" href="/r/${esc(data.id)}">See its result</a>` : '';
      cards[i].innerHTML = `This one worked: ${Number(data.score)}/100, ${esc(data.tier)}.${link}`;
    });
    fields[failed[0] ? 0 : 1].focus();
  }

  const form = $('cmpForm');
  form.noValidate = true; // our own message is easier to see than the browser's bubble
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    compare();
  });
  $('waitStop').addEventListener('click', () => {
    showForm();
    fields[0].focus();
  });
  document.querySelectorAll('.examples button').forEach((b) => {
    b.addEventListener('click', () => {
      fill(b.dataset.a, b.dataset.b);
      compare();
    });
  });
  // Coming back with the browser's Back button can restore the page mid-scan.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) showForm();
  });

  // /compare?a=…&b=… fills in the form and stops there: a link from another site must not be
  // able to spend a visitor's scans. "Scan both again" on our own pages starts at once.
  const q = new URLSearchParams(location.search);
  fill(q.get('a'), q.get('b'));
  // A result page adds the id of its scan.
  const from = /^[a-z0-9]{4,16}$/i.exec(q.get('scan') || '');
  if (from && q.get('a')) have[0] = { address: plain(q.get('a')), id: from[0] };
  slopScan.mountTurnstile('#turnstile-host');
  const extra = slopScan.takeNote(q.get('a') + ' ' + q.get('b'));
  if (extra) compare({ refresh: extra.includes('refresh') });
  else if (q.get('a')) (fields[1].value ? $('cmpGo') : fields[1]).focus();

  showRecords();
  fetch('/leaderboard.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data || !Array.isArray(data.sites)) throw new Error('no data');
      benchmark = 'ready';
      sites = {};
      data.sites.forEach((site) => {
        if (!site || !site.domain) return;
        sites[site.domain.toLowerCase()] = site;
        if (site.scored !== true) return;
        const option = document.createElement('option');
        option.value = site.domain;
        $('corpusDomains').appendChild(option);
      });
      return lookUp();
    })
    .catch(() => {
      benchmark = 'error';
      showRecords();
    });
})();
