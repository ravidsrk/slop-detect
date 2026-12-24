// Pure builders for the four emails we send: confirm, two alerts, sign-in. Kept
// dependency-free so they're trivially testable and the wording lives in one place. They use
// the words the pages use. No PII beyond the recipient's own domain; plain text only (best
// deliverability).

// CAN-SPAM footer, shared by all four mails: physical postal address (from
// MAIL_POSTAL_ADDRESS), one-click unsubscribe for recurring alerts, privacy
// link. Returns footer LINES; callers spread them at the end of the body.
// `postal` missing ⇒ the Slop Detector line ships without an address and the
// caller reports mail_postal_missing (owner must set it — see docs/EMAIL.md).
export function mailFooter({ postal, unsubUrl }: { postal?: string; unsubUrl?: string }) {
  const lines = ['—', postal ? `Slop Detector · ${postal}` : 'Slop Detector'];
  if (unsubUrl) lines.push(`Stop these alerts (one click, immediate): ${unsubUrl}`);
  lines.push('Privacy: https://slop-detect.com/privacy.md');
  return lines;
}

const points = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`;

// Double-opt-in confirmation. We never send alerts to an address until the owner
// clicks this — it's the consent gate (and stops anyone attaching a victim's
// email to a domain).
export function buildVerificationEmail(domain, confirmUrl, opts: any = {}) {
  const subject = `Confirm alerts for ${domain}`;
  const text = [
    `You, or somebody using this address, asked slop-detect to watch ${domain}.`,
    `We check the page every day and email you only when its design gets worse.`,
    ``,
    `Switch the alerts on here (the link works once, for 7 days):`,
    confirmUrl,
    ``,
    `Not you? Ignore this email. No alerts start, and your address is removed`,
    `automatically. We never share or sell it.`,
    ...(opts.footer ? ['', ...opts.footer] : [`Privacy: https://slop-detect.com/privacy.md`]),
  ].join('\n');
  return { subject, text };
}

const RANK = { Clean: 0, Mild: 1, Heavy: 2 };
function tierDrop(from, to) {
  return (RANK[to] ?? 0) > (RANK[from] ?? 0);
}

// The regression alert: the page got worse. What it was, what it is, where to look.
export function buildRegressionAlert(domain, baseline, current, opts: any = {}) {
  const dropped = tierDrop(baseline.tier, current.tier);
  const by = Math.abs(current.score - baseline.score);
  const subject = dropped
    ? `${domain} slipped from ${baseline.tier} to ${current.tier}`
    : `${domain} is ${points(by)} worse`;
  const line = (r) => `${r.score} out of 100, ${r.tier}, grade ${r.grade}`;
  const lines = [
    `${domain} looks more like a template than it did.`,
    ``,
    `  Before:  ${line(baseline)}`,
    `  Now:     ${line(current)}`,
    ``,
    `That is ${points(by)} worse${dropped ? ` (${baseline.tier} → ${current.tier})` : ''}. On this scale, lower is better.`,
  ];
  if (opts.resultUrl) lines.push('', 'What we found, and how to fix it:', opts.resultUrl);
  lines.push('', 'We write about this once. You hear from us again only if it recovers and');
  lines.push('then slips again.');
  // The footer carries the one-click unsubscribe URL. There is no other way to stop the
  // alerts by email, so nothing here may promise one.
  if (opts.footer) lines.push('', ...opts.footer);
  return { subject, text: lines.join('\n') };
}

// Design-system drift alert (Roadmap v2 P2a): the page stopped following its own DESIGN.md.
// Named items the owner can check, never a verdict.
export function buildDriftAlert(domain, baseline, current, driftItems = [], opts: any = {}) {
  const subject = `${domain} no longer follows its design rules (${baseline.tier} → ${current.tier})`;
  const line = (r) => `${r.tier}${typeof r.score === 'number' ? `, ${r.score} out of 100` : ''}`;
  const lines = [
    `${domain} no longer follows the rules in its own DESIGN.md.`,
    ``,
    `  Before:  ${line(baseline)}`,
    `  Now:     ${line(current)}`,
    ``,
    `On this scale, higher is better.`,
    ``,
  ];
  if (driftItems.length) {
    lines.push('What differs:');
    for (const d of driftItems.slice(0, 5)) lines.push(`  - ${d.message}`);
    lines.push('');
  }
  lines.push(
    'We compare the page with the values your DESIGN.md lists. That is a',
    'fingerprint, not a verdict on the design.'
  );
  if (opts.resultUrl) lines.push('', 'The full result:', opts.resultUrl);
  if (opts.footer) lines.push('', ...opts.footer);
  return { subject, text: lines.join('\n') };
}

// Dashboard magic-link login email (P2b). Single-use, 15-minute link; ignoring
// it is always safe.
export function buildDashboardLinkEmail(loginUrl, domainCount, opts: any = {}) {
  const subject = 'Your slop-detect dashboard link';
  const text = [
    `Open your dashboard (${domainCount} watched ${domainCount === 1 ? 'domain' : 'domains'}):`,
    loginUrl,
    '',
    'The link is single-use and expires in 15 minutes.',
    'Not you? Ignore this email. Nobody gets in without the link.',
    ...(opts.footer ? ['', ...opts.footer] : ['Privacy: https://slop-detect.com/privacy.md']),
  ].join('\n');
  return { subject, text };
}

// Webhook payload builder (#335): Slack/Discord/generic JSON compatible.
export function buildWatchWebhookPayload(
  watch: any,
  eventType: 'slop_regression' | 'system_drift' = 'slop_regression'
) {
  const domain = watch?.domain || 'unknown';
  const text =
    eventType === 'system_drift'
      ? `slop-detect: ${domain} drifted off its DESIGN.md (${watch?.baselineSystemTier || 'Aligned'} → ${watch?.lastSystemTier || 'Drifting'}, score ${watch?.lastSystemScore ?? '?'}/100)`
      : `slop-detect: ${domain} regressed (${watch?.baselineGrade || '?'} ${watch?.baselineScore ?? '?'} → ${watch?.lastGrade || '?'} ${watch?.lastScore ?? '?'}, tier ${watch?.lastTier || '?'})`;
  return {
    event: eventType,
    domain,
    text,
    content: text,
    baseline: {
      score: watch?.baselineScore ?? null,
      grade: watch?.baselineGrade ?? null,
      tier: watch?.baselineTier ?? null,
      systemScore: watch?.baselineSystemScore ?? null,
      systemTier: watch?.baselineSystemTier ?? null,
    },
    current: {
      score: watch?.lastScore ?? null,
      grade: watch?.lastGrade ?? null,
      tier: watch?.lastTier ?? null,
      systemScore: watch?.lastSystemScore ?? null,
      systemTier: watch?.lastSystemTier ?? null,
      id: watch?.lastId ?? null,
    },
    checkedAt: watch?.lastCheckedAt || new Date().toISOString(),
  };
}
