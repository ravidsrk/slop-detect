/** @jsxRuntime automatic @jsxImportSource hono/jsx */
// GET /dashboard: every domain an address watches, on one page.
//
// Signing in is by emailed link: /api/dashboard/link sends a single-use token, and landing
// here with ?token= trades it for a signed HttpOnly cookie (_session). No cookie shows the
// sign-in form, POST ?logout=1 clears it, and a server without SESSION_SECRET answers 503.
//
// Domains that need a look come first, with the reason in words. Everything an owner can
// change goes through /api/watch, which checks the same session (#382): the directory
// listing, the DESIGN.md check, the webhook, and stopping altogether.
//
// Privacy: only the signed-in address and its own domains, never anyone else's. noindex,
// no-store.

import { listWatchesByEmail, consumeDashboardToken, deferFlowBump } from './_shared.js';
import {
  signSession,
  sessionEmail,
  sessionCookie,
  clearSessionCookie,
  revokeSessionsForEmail,
  isForeignOrigin,
} from './_session.js';
import { longDate } from './_result.js';
import { Button, Frame, Page, Scale } from './_ui.js';

const SETUP_GUIDE =
  'https://github.com/ravidsrk/slop-detect/blob/main/docs/operations/PRODUCTION.md';

const DASH_CSS = `
  /* signing in */
  .d-hero .split-text{padding-top:84px;padding-bottom:84px}
  .d-in{display:flex;gap:10px;margin-top:28px}
  .d-in input,.d-f input{width:100%;min-width:0;font-size:16px;line-height:1.3;padding:12px 14px;background:var(--panel);color:var(--text);border:1px solid var(--border-btn);border-radius:6px}
  .d-in input:hover,.d-f input:hover{border-color:var(--text)}
  .d-in .btn{flex:none}
  .d-note{margin-top:22px;font-size:16px;line-height:1.55;color:var(--text-3)}
  .d-msg{margin-top:14px;font-size:16px;line-height:1.5;color:var(--text-2)}
  .d-msg:empty{display:none}
  .d-msg.ok{color:var(--clean-text)}
  .d-msg.err{color:var(--heavy-text)}
  .d-go{display:flex;flex-wrap:wrap;gap:12px;margin-top:28px}

  /* what it looks like, on the green table */
  .d-pre{list-style:none;color:var(--d-text);font-size:17px;line-height:1.35}
  .d-pre li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 20px;padding:18px 0;border-bottom:1px solid rgba(244,245,242,0.25)}
  .d-pre li:first-child{padding-top:0}
  .d-pre b{font-size:20px;font-weight:600}
  .d-pre b+b{text-align:right;font-variant-numeric:tabular-nums}
  .d-pre .scale,.d-pre span{grid-column:1/-1}
  .d-pre>li>span{margin-top:5px;color:var(--d-text-2)}

  /* signed in */
  .d-page{padding-top:56px}
  .d-top{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:18px 32px}
  .d-who{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;font-size:16px;color:var(--text-3);overflow-wrap:anywhere}
  .d-sum{margin-top:12px;font-size:19px;line-height:1.5;color:var(--text-2)}
  .d-list{list-style:none;margin-top:36px;border-top:1.5px solid var(--text)}
  .d-row{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr) 150px auto;gap:10px 40px;align-items:start;padding:24px 0;border-bottom:1px solid var(--border)}
  .d-name{font-size:20px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}
  .d-name a:hover{text-decoration:underline;text-underline-offset:4px}
  .d-say{margin-top:6px;font-size:16px;line-height:1.5;color:var(--text-3)}
  .d-say.is-bad{color:var(--heavy-text);font-weight:600}
  .d-row .scale{margin-top:-4px}
  .d-num p{margin-top:9px;font-size:16px;color:var(--text-2);font-variant-numeric:tabular-nums}
  .d-num b{color:var(--text)}
  .d-rules{font-size:16px;line-height:1.5;color:var(--text)}
  .d-rules small{display:block;font-size:15px;color:var(--text-3)}
  .d-act{display:flex;flex-direction:column;align-items:flex-end;gap:10px;font-size:16px}
  .d-more{display:inline-flex;align-items:center;gap:8px;font:inherit;color:var(--text);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline;text-decoration-color:var(--border-btn);text-underline-offset:4px}
  .d-more:hover{text-decoration-color:var(--text)}

  .d-panel{grid-column:1/-1;display:grid;gap:14px;max-width:620px;padding-top:14px}
  .d-opt{display:flex;align-items:center;gap:10px;font-size:16px;line-height:1.4;cursor:pointer}
  .d-opt input{width:18px;height:18px;flex:none;accent-color:var(--clean-text)}
  .d-f label{display:block;margin-bottom:6px;font-size:15px;font-weight:600}
  .d-hint{margin-top:6px;font-size:15px;line-height:1.5;color:var(--text-3)}
  .d-panel-go{display:flex;flex-wrap:wrap;align-items:center;gap:12px 22px}
  .d-ask{display:flex;flex-wrap:wrap;align-items:center;gap:12px 22px;font-size:16px;line-height:1.5}
  .d-panel .d-msg{margin-top:0}
  .btn-stop{background:var(--heavy-text);color:#FBFBF9}
  .btn-stop:hover{background:#8E2A1D}

  .d-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:48px 72px;align-items:start}
  .d-add{display:grid;gap:16px;margin-top:22px;max-width:520px}

  @media(max-width:900px){
    .d-hero .split-text{padding-top:44px;padding-bottom:40px}
    .d-page{padding-top:36px}
    .d-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px 32px}
    .d-act{flex-direction:row;justify-content:flex-start;gap:24px}
    .d-two{grid-template-columns:minmax(0,1fr)}
  }
  @media(max-width:640px){
    .d-in{flex-direction:column}
    .d-row{grid-template-columns:minmax(0,1fr)}
  }
`;

// Shared by both scripts below: send JSON, and turn any failure into a sentence.
const SEND = `
  function send(path,body){
    return fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      .catch(function(){throw new Error('We could not reach the server. Check your connection and try again.');})
      .then(function(r){return r.json().catch(function(){return {};}).then(function(d){
        if(!r.ok)throw new Error(d.message||d.error||'That did not work. Try again in a minute.');
        return d;});});
  }
  function say(el,text,kind){el.textContent=text;el.className='d-msg'+(kind?' '+kind:'');}
`;

// The answer is the same whether or not the address watches anything (anti-enumeration),
// so the message comes from the server and says nothing more.
const LOGIN_SCRIPT = `(function(){${SEND}
  var f=document.getElementById('loginForm'),b=document.getElementById('loginGo'),m=document.getElementById('loginMsg');
  if(!f)return;
  f.addEventListener('submit',function(e){
    e.preventDefault();b.disabled=true;say(m,'Sending the link.');
    send('/api/dashboard/link',{email:document.getElementById('loginEmail').value.trim()})
      .then(function(d){say(m,d.message,'ok');},function(err){say(m,err.message,'err');})
      .then(function(){b.disabled=false;});
  });
})();`;

const OWNER_SCRIPT = `(function(){${SEND}
  var list=document.querySelector('[data-email]'),email=list?list.getAttribute('data-email'):'';

  // Settings of one domain.
  document.querySelectorAll('.d-more[aria-controls]').forEach(function(b){
    b.addEventListener('click',function(){
      var p=document.getElementById(b.getAttribute('aria-controls')),open=p.hidden;
      p.hidden=!open;b.setAttribute('aria-expanded',String(open));
    });
  });
  document.querySelectorAll('.d-panel').forEach(function(f){
    var domain=f.getAttribute('data-domain'),m=f.querySelector('.d-msg'),go=f.querySelector('[type=submit]');
    f.addEventListener('submit',function(e){
      e.preventDefault();go.disabled=true;say(m,'Saving.');
      send('/api/watch',{domain:domain,email:email,list:f.elements.list.checked,system:f.elements.system.checked,webhookUrl:f.elements.webhook.value.trim()})
        .then(function(d){
          var row=f.closest('.d-row'),rules=row.querySelector('[data-rules]');
          row.querySelector('[data-listed]').hidden=!d.listed;
          rules.textContent=d.systemMonitoring?rules.getAttribute('data-rules'):'Not checked';
          say(m,'Saved.','ok');
        },function(err){say(m,err.message,'err');})
        .then(function(){go.disabled=false;});
    });
    ask(f.querySelector('.d-stop'),f.querySelector('.d-ask'),m,function(){
      return send('/api/watch',{domain:domain,email:email,unsubscribe:true}).then(function(){location.reload();});
    });
  });

  // Something that can't be undone: the first press asks, the second does it.
  function ask(btn,box,m,run){
    if(!btn||!box)return;
    var yes=box.querySelector('[data-yes]'),no=box.querySelector('[data-no]');
    btn.addEventListener('click',function(){btn.hidden=true;box.hidden=false;no.focus();});
    no.addEventListener('click',function(){box.hidden=true;btn.hidden=false;btn.focus();});
    yes.addEventListener('click',function(){
      yes.disabled=true;
      run().catch(function(err){say(m,err.message,'err');yes.disabled=false;});
    });
  }
  ask(document.getElementById('dashEraseBtn'),document.getElementById('dashEraseAsk'),document.getElementById('dashEraseMsg'),function(){
    return send('/api/me/erase',{email:email}).then(function(){location.href='/dashboard';});
  });

  // One more domain.
  var a=document.getElementById('dashAddForm'),am=document.getElementById('dashAddMsg');
  if(a)a.addEventListener('submit',function(e){
    e.preventDefault();
    var go=a.querySelector('[type=submit]'),hook=document.getElementById('dashAddHook').value.trim();
    var body={domain:document.getElementById('dashAddDom').value.trim(),email:email,system:document.getElementById('dashAddSys').checked};
    if(hook)body.webhookUrl=hook;
    go.disabled=true;say(am,'Adding it.');
    send('/api/watch',body).then(function(d){
      if(d.verified)return location.reload();
      a.reset();
      say(am,d.verificationSent?'We sent a link to '+email+'. '+d.domain+' shows up here once you open it.':d.domain+' is recorded. It shows up here once its address is confirmed.','ok');
    }).catch(function(err){say(am,err.message,'err');}).then(function(){go.disabled=false;});
  });
})();`;

type Watch = {
  domain: string;
  verified?: boolean;
  listed?: boolean;
  system?: boolean;
  webhookUrl?: string | null;
  webhookDisabled?: boolean;
  regressed?: boolean;
  systemRegressed?: boolean;
  baselineScore?: number | null;
  baselineAt?: string | null;
  lastScore?: number | null;
  lastGrade?: string | null;
  lastTier?: string | null;
  lastSystemTier?: string | null;
  lastCheckedAt?: string | null;
};

function page(
  origin,
  title,
  inner,
  { status = 200, headers = {}, script = null, mainClass = 'is-full' } = {} as any
) {
  const doc = (
    <Page
      origin={origin}
      current="/dashboard"
      css={DASH_CSS}
      mainClass={mainClass}
      script={script}
      head={
        <>
          <title>{`${title} · slop-detect`}</title>
          <meta name="robots" content="noindex, nofollow" />
        </>
      }
    >
      {inner}
    </Page>
  );
  return new Response('<!doctype html>' + doc.toString(), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

// What the page looks like with something on it, for people who are not signed in.
const SAMPLE = [
  { name: 'shop.loafbook.example', score: 31, tier: 'Heavy', say: 'Slipped from 8 since Tuesday' },
  { name: 'docs.loafbook.example', score: 4, tier: 'Clean', say: 'Drifted from its DESIGN.md' },
  { name: 'loafbook.example', score: 0, tier: 'Clean', say: 'No change since March' },
];
function Preview() {
  return (
    <figure>
      <ul class="d-pre">
        {SAMPLE.map((s) => (
          <li>
            <b>{s.name}</b>
            <b>{s.score}</b>
            <Scale score={s.score} tier={s.tier} dark bare />
            <span>{s.say}</span>
          </li>
        ))}
      </ul>
      <figcaption class="pic-cap">What you see once you are in, with made-up sites.</figcaption>
    </figure>
  );
}

function Hero({ heading, field, children }: { heading: string; field?: any; children: any }) {
  return (
    <div class="split d-hero">
      <div class="split-text">
        <h1 class="display-page">{heading}</h1>
        {children}
      </div>
      <div class="split-field">{field || <Preview />}</div>
    </div>
  );
}

function NotConfiguredView({ origin }) {
  return (
    <Hero
      heading="No dashboard on this server"
      field={
        <Frame>
          <p class="frame-h">Nothing to show here.</p>
          <p class="frame-p">Scanning, comparing and the leaderboard work as usual.</p>
        </Frame>
      }
    >
      <p class="lead">Signing in is not configured on this copy of slop-detect.</p>
      <p class="d-go">
        <Button variant="primary" href={`${origin}/`} label="Scan a page" />
        <Button variant="outline" href={`${origin}/#monitor`} label="Watch a domain" />
      </p>
      <p class="d-note">
        Is this your server? The{' '}
        <a class="link" href={SETUP_GUIDE}>
          setup guide
        </a>{' '}
        says what to add.
      </p>
    </Hero>
  );
}

function LoginView({
  origin,
  heading = 'Sign in to your dashboard',
  lead = 'Every domain you watch on one page: what it scores, whether it got worse, and a report you can hand to a client.',
}: {
  origin: string;
  heading?: string;
  lead?: string;
}) {
  return (
    <Hero heading={heading}>
      <p class="lead">{lead}</p>
      <form class="d-in" id="loginForm">
        <label class="sr-only" for="loginEmail">
          Email address
        </label>
        <input
          id="loginEmail"
          type="email"
          placeholder="you@company.com"
          autocomplete="email"
          inputmode="email"
          spellcheck={false}
          required
        />
        <button class="btn btn-primary" type="submit" id="loginGo">
          Email me a link
        </button>
      </form>
      <p class="d-msg" id="loginMsg" role="status" aria-live="polite" />
      <p class="d-note">
        There is no password. The link goes to addresses that watch at least one domain, so if you
        are new here,{' '}
        <a class="link" href={`${origin}/#monitor`}>
          start with one domain
        </a>
        .
      </p>
    </Hero>
  );
}

function ConfirmView({ origin, token }) {
  return (
    <Hero heading="Continue to your dashboard">
      <p class="lead">One more press and you are in. The link in the email works once.</p>
      <form
        class="d-go"
        method="post"
        action={`${origin}/dashboard?token=${encodeURIComponent(token)}`}
      >
        <button type="submit" class="btn btn-primary">
          Sign in
        </button>
      </form>
    </Hero>
  );
}

const needsLook = (w: Watch) => Boolean(w.regressed || w.systemRegressed);
const pts = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`;

// What happened to a domain, in words, worst first.
function news(w: Watch): { text: string; bad?: boolean }[] {
  const out: { text: string; bad?: boolean }[] = [];
  const since = longDate(w.baselineAt, false);
  const from = w.baselineScore;
  const now = w.lastScore;
  if (w.regressed) {
    const by = from != null && now != null && now > from ? ` from ${from} to ${now}` : '';
    out.push({ text: `Slipped${by}${since ? ` since ${since}` : ''}`, bad: true });
  }
  if (w.systemRegressed) out.push({ text: 'Its design drifted from its DESIGN.md', bad: true });
  if (!w.verified) out.push({ text: 'Waiting for you to confirm it by email' });
  if (!out.length) {
    if (now == null) out.push({ text: 'Not scanned yet' });
    else if (from != null && now !== from) {
      const than = since ? ` than on ${since}` : '';
      out.push({
        text:
          now < from
            ? `${pts(from - now)} better${than}`
            : `${pts(now - from)} worse${than}, too little for an alert`,
      });
    } else out.push({ text: `No change${since ? ` since ${since}` : ''}` });
  }
  return out;
}

function Row({ w, i, origin }: { w: Watch; i: number; origin: string }) {
  const path = encodeURIComponent(w.domain);
  const checked = longDate(w.lastCheckedAt, false);
  return (
    <li class="d-row">
      <div>
        <h2 class="d-name">
          <a href={`${origin}/score/${path}`}>{w.domain}</a>
        </h2>
        {news(w).map((n) => (
          <p class={n.bad ? 'd-say is-bad' : 'd-say'}>{n.text}</p>
        ))}
        {checked ? <p class="d-say">Checked on {checked}</p> : null}
        <p class="d-say" data-listed hidden={!w.listed}>
          {w.verified ? 'Listed in the directory' : 'Joins the directory once confirmed'}
        </p>
      </div>
      <div class="d-num">
        {w.lastScore == null ? (
          <a class="link" href={`${origin}/?url=${path}`}>
            Scan it now
          </a>
        ) : (
          <>
            <Scale score={w.lastScore} tier={w.lastTier || ''} bare />
            <p>
              <b>{w.lastScore}</b>/100, {w.lastTier}
              {w.lastGrade ? `, grade ${w.lastGrade}` : ''}
            </p>
          </>
        )}
      </div>
      <p class="d-rules">
        <small>Own design rules</small>
        <span data-rules={w.lastSystemTier || 'First check to come'}>
          {!w.system ? 'Not checked' : w.lastSystemTier || 'First check to come'}
        </span>
      </p>
      <div class="d-act">
        {w.lastScore == null ? null : (
          <a class="link" href={`${origin}/report/${path}`}>
            Client report
          </a>
        )}
        <button class="d-more" type="button" aria-expanded="false" aria-controls={`set-${i}`}>
          Settings<span class="sr-only"> of {w.domain}</span>
        </button>
      </div>
      <form class="d-panel" id={`set-${i}`} data-domain={w.domain} hidden>
        <label class="d-opt">
          <input type="checkbox" name="list" checked={w.listed} />
          Show it with its score in the public directory
        </label>
        <label class="d-opt">
          <input type="checkbox" name="system" checked={w.system} />
          Check it against its own DESIGN.md every day
        </label>
        <div class="d-f">
          <label for={`hook-${i}`}>Webhook (optional)</label>
          <input
            id={`hook-${i}`}
            name="webhook"
            type="url"
            value={w.webhookUrl || ''}
            placeholder="https://hooks.example.com/slop"
            autocomplete="off"
            spellcheck={false}
          />
          <p class="d-hint">
            {w.webhookDisabled
              ? 'We stopped calling this address after five failed attempts. Save a different one to start again.'
              : 'We call it when the domain gets worse, in addition to the email.'}
          </p>
        </div>
        <div class="d-panel-go">
          <button class="btn btn-primary btn-sm" type="submit">
            Save
          </button>
          <button class="d-more d-stop" type="button">
            Stop watching
          </button>
          <div class="d-ask" hidden>
            <span>
              Stop watching {w.domain}? We delete its starting score
              {w.listed ? ' and take it off the directory' : ''}.
            </span>
            <button class="btn btn-stop btn-sm" type="button" data-yes>
              Stop
            </button>
            <button class="btn btn-outline btn-sm" type="button" data-no>
              Keep it
            </button>
          </div>
        </div>
        <p class="d-msg" role="status" aria-live="polite" />
      </form>
    </li>
  );
}

function DashboardView({ origin, email, watches }: any) {
  const n = watches.length;
  const look = watches.filter(needsLook).length;
  const waiting = watches.filter((w: Watch) => !w.verified).length;
  const domains = `${n} ${n === 1 ? 'domain' : 'domains'}`;
  return (
    <div class="wrap d-page" data-email={email}>
      <div class="d-top">
        <div>
          <h1 class="display-page">Your domains</h1>
          <p class="d-sum">
            {!n
              ? 'Nothing is being watched yet. Add the first domain below.'
              : look
                ? `${domains}. ${look} ${look === 1 ? 'needs' : 'need'} a look.`
                : waiting
                  ? `${domains}. ${waiting} ${waiting === 1 ? 'waits' : 'wait'} for your confirmation.`
                  : `${domains}. Nothing needs a look today.`}
          </p>
        </div>
        <form class="d-who" method="post" action={`${origin}/dashboard?logout=1`}>
          <span>{email}</span>
          <button type="submit" class="btn btn-outline btn-sm">
            Sign out
          </button>
        </form>
      </div>
      {n ? (
        <ul class="d-list" role="list">
          {watches.map((w: Watch, i: number) => (
            <Row w={w} i={i} origin={origin} />
          ))}
        </ul>
      ) : null}

      <div class="sec d-two">
        <section aria-labelledby="add-h">
          <h2 class="h2" id="add-h">
            {n ? 'Watch another domain' : 'Watch a domain'}
          </h2>
          <p class="sec-p">
            We scan it once a day and write to you when it gets worse, once per change.
          </p>
          <form class="d-add" id="dashAddForm">
            <div class="d-f">
              <label for="dashAddDom">Domain</label>
              <input
                id="dashAddDom"
                type="text"
                placeholder="yourdomain.com"
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                inputmode="url"
                required
              />
            </div>
            <div class="d-f">
              <label for="dashAddHook">Webhook (optional)</label>
              <input
                id="dashAddHook"
                type="url"
                placeholder="https://hooks.example.com/slop"
                autocomplete="off"
                spellcheck={false}
              />
            </div>
            <label class="d-opt">
              <input id="dashAddSys" type="checkbox" checked />
              Check it against its own DESIGN.md every day
            </label>
            <div>
              <button type="submit" class="btn btn-primary">
                Watch it
              </button>
            </div>
            <p class="d-msg" id="dashAddMsg" role="status" aria-live="polite" />
          </form>
        </section>
        <section aria-labelledby="data-h">
          <h2 class="h2" id="data-h">
            Your data
          </h2>
          <p class="sec-p">
            We keep this address and a record of each domain you watch. Take a copy whenever you
            like, or have everything deleted. The{' '}
            <a class="link" href="/privacy.md">
              privacy policy
            </a>{' '}
            has the details.
          </p>
          <div class="d-go">
            <Button variant="outline" href={`${origin}/api/me/export`} label="Download my data" />
            <button type="button" class="btn btn-outline" id="dashEraseBtn">
              Delete everything
            </button>
            <div class="d-ask" id="dashEraseAsk" hidden>
              <span>
                This stops watching {n ? domains : 'every domain'} and removes your address.
              </span>
              <button class="btn btn-stop btn-sm" type="button" data-yes>
                Delete everything
              </button>
              <button class="btn btn-outline btn-sm" type="button" data-no>
                Keep it
              </button>
            </div>
          </div>
          <p class="d-msg" id="dashEraseMsg" role="status" aria-live="polite" />
        </section>
      </div>
    </div>
  );
}

async function exchangeMagicToken(origin, token, env, waitUntil) {
  const email = env.RESULTS ? await consumeDashboardToken(env.RESULTS, token) : null;
  if (!email) {
    return page(
      origin,
      'Link expired',
      <LoginView
        origin={origin}
        heading="That link no longer works"
        lead="It has expired or was already used. Enter your address and we will send you a new one."
      />,
      { script: LOGIN_SCRIPT }
    );
  }
  const session = await signSession(email, env.SESSION_SECRET);
  deferFlowBump(env, 'dashboard', 'session_minted', 1, waitUntil);
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${origin}/dashboard`,
      'Set-Cookie': sessionCookie(session),
      'Cache-Control': 'no-store',
    },
  });
}

export async function onRequestPost({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const origin = url.origin;
  if (!env.SESSION_SECRET) {
    return page(origin, 'Dashboard', <NotConfiguredView origin={origin} />, { status: 503 });
  }
  if (isForeignOrigin(request)) {
    return new Response('Forbidden', { status: 403 });
  }
  if (url.searchParams.get('logout') === '1') {
    const authed = await sessionEmail(request, env.SESSION_SECRET, env.RESULTS);
    if (authed && env.RESULTS) {
      await revokeSessionsForEmail(env.RESULTS, authed);
    }
    return page(
      origin,
      'Signed out',
      <LoginView
        origin={origin}
        lead="You are signed out. Enter your address whenever you want back in."
      />,
      {
        script: LOGIN_SCRIPT,
        headers: { 'Set-Cookie': clearSessionCookie(), 'Referrer-Policy': 'no-referrer' },
      }
    );
  }
  const token = url.searchParams.get('token');
  if (token) {
    return exchangeMagicToken(origin, token, env, waitUntil);
  }
  return new Response(null, { status: 303, headers: { Location: `${origin}/dashboard` } });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const origin = url.origin;

  // Configured-off: no session secret ⇒ the dashboard can't mint sessions. 503,
  // same safe-off contract as /api/dashboard/link (MNR-17, floor states).
  if (!env.SESSION_SECRET) {
    return page(origin, 'Dashboard', <NotConfiguredView origin={origin} />, { status: 503 });
  }

  // Magic-link exchange is POST-only so mail security scanners and cross-site
  // GET navigations cannot burn tokens or perform Login CSRF (#382).
  const token = url.searchParams.get('token');
  if (token) {
    return page(origin, 'Confirm sign-in', <ConfirmView origin={origin} token={token} />, {
      headers: { 'Referrer-Policy': 'no-referrer' },
    });
  }

  // Cookie session (checks KV revocation timestamp on logout/erase, #382).
  const email = await sessionEmail(request, env.SESSION_SECRET, env.RESULTS);
  if (!email) {
    return page(origin, 'Sign in', <LoginView origin={origin} />, { script: LOGIN_SCRIPT });
  }

  // Strict ownership isolation: only the domains owned by this email.
  const watches = env.RESULTS ? await listWatchesByEmail(env.RESULTS, email) : [];
  watches.sort(
    (a, b) =>
      Number(needsLook(b)) - Number(needsLook(a)) ||
      String(a.domain).localeCompare(String(b.domain))
  );
  return page(
    origin,
    'Dashboard',
    <DashboardView origin={origin} email={email} watches={watches} />,
    { script: OWNER_SCRIPT, mainClass: undefined }
  );
}
