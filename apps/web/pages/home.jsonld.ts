// Structured data for the home page: one @graph, so a crawler can read who makes this,
// what it is and the common questions in a single pass. The rule count and the version
// come from the engine and package.json.

import { readFileSync } from 'node:fs';
import { MCP_TOOL_NAMES, PATTERNS } from '@slop-detect/core';
import { jsonForScript } from '../functions/_render.js';

const { version } = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
);

const question = (name: string, text: string) => ({
  '@type': 'Question',
  name,
  acceptedAnswer: { '@type': 'Answer', text },
});

export function homeJsonLd({ site, title }: { site: string; title: string }): string {
  const org = { '@id': `${site}/#org` };
  return jsonForScript({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${site}/#org`,
        name: 'Slop Detector',
        alternateName: 'slop-detect',
        url: site,
        logo: `${site}/favicon-512.png`,
        description:
          'Open-source tool that scores any landing page against the AI-design slop fingerprint: deterministic 0 to 100 scoring in real Chromium, plus an AI-readability check.',
        email: 'ravidsrk@gmail.com',
        foundingDate: '2026-03',
        founder: {
          '@type': 'Person',
          name: 'Ravindra Kumar',
          url: 'https://github.com/ravidsrk',
          sameAs: ['https://github.com/ravidsrk', 'https://x.com/ravidsrk'],
        },
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'technical support',
          email: 'ravidsrk@gmail.com',
          url: 'https://github.com/ravidsrk/slop-detect/issues',
        },
        address: {
          '@type': 'PostalAddress',
          addressLocality: 'Bengaluru',
          addressRegion: 'KA',
          addressCountry: 'IN',
        },
        sameAs: [
          'https://github.com/ravidsrk/slop-detect',
          'https://www.npmjs.com/package/slop-detect',
          'https://x.com/ravidsrk',
        ],
      },
      {
        '@type': 'WebSite',
        '@id': `${site}/#website`,
        url: site,
        name: 'Slop Detector',
        publisher: org,
        inLanguage: 'en',
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${site}/#app`,
        name: 'Slop Detector',
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory: 'Web design quality analysis',
        operatingSystem: 'Web, Node.js (CLI), MCP',
        url: site,
        downloadUrl: 'https://www.npmjs.com/package/slop-detect',
        softwareVersion: version,
        license: 'https://opensource.org/licenses/MIT',
        isAccessibleForFree: true,
        publisher: org,
        description:
          'Score any landing page against the AI-design fingerprint. Deterministic, weighted 0 to 100 slop scoring of the CSS and copy tells that Cursor, v0, Lovable and Bolt converged on, run in real headless Chromium. Ships as a web app, a CLI (npx slop-detect), and an MCP server.',
        featureList: [
          `${PATTERNS.length}-pattern deterministic design-slop fingerprint`,
          'Copy-slop axis (prose tells + copy-paste hygiene)',
          'AEO axis: technical crawler eligibility (robots.txt, indexability, server HTML text, Markdown twin)',
          'System axis: DESIGN.md compliance, does a page honor its own declared design system',
          'Craft floor: separate rendering and accessibility hygiene checks',
          'Domain monitoring waitlist: baselines recorded now, regression and design-drift email alerts (double opt-in) activate at launch',
          'Real headless Chromium (Cloudflare Browser Rendering)',
          'CLI with --fail-on for CI gating and --design-md for system checks',
          `MCP server: ${MCP_TOOL_NAMES.join(', ')}`,
        ],
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
          description:
            'Free and open source (MIT). Web app is free to use; CLI and MCP run locally.',
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${site}/#faq`,
        mainEntity: [
          question(
            'What does Slop Detector do?',
            'It scores any landing page against the AI-design slop fingerprint: a deterministic, weighted 0 to 100 measure of the CSS and copy tells that AI page builders (Cursor, v0, Lovable, Bolt) converge on. Paste a URL and get a score in about ten seconds, run in real headless Chromium.'
          ),
          question(
            'Is the score deterministic?',
            'Yes. There is no model and no randomness. Each triggered pattern adds a fixed weight, so the same page always yields the same score. Tiers: Clean 0–9, Mild 10–27, Heavy 28+.'
          ),
          question(
            'How do AI agents and developers use it?',
            'Via the CLI (npx slop-detect <url>, add --aeo for the AEO axis, --design-md auto for the system axis, --fail-on heavy to gate CI), the MCP server slop-detect-mcp (tools scan_page, check_aeo, check_design_system, fix_prompt), or the HTTP API at https://slop-detect.com/api/scan. An OpenAPI spec is published at /openapi.json.'
          ),
          question(
            'What is the AEO axis?',
            'A complementary axis that scores whether AI engines (ChatGPT, Claude, Perplexity, Google AI Overviews) can fetch, read and cite a page. It checks AI-crawler access, robots.txt, indexability, a markdown twin, llms.txt, and content-negotiation headers. Higher AEO is better, the inverse polarity of the slop score.'
          ),
          question(
            'Can it monitor a domain over time?',
            "Monitoring is in waitlist. POST /api/watch with a domain and email records your baseline score today; the daily sweep and regression emails (double opt-in) switch on at launch, and the API reports alertsActive honestly until then. Add system: true and, at launch, each sweep also checks the page against the site's own DESIGN.md, alerting when the design drifts off its declared system. Every monitored domain already gets a print-friendly client report at slop-detect.com/report/<domain>."
          ),
          question(
            'Is it free and open source?',
            'Yes. Slop Detector is MIT-licensed and open source on GitHub at github.com/ravidsrk/slop-detect. The web app is free to use; the CLI and MCP server run locally.'
          ),
        ],
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${site}/#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${site}/` },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Pattern catalogue',
            item: `${site}/api/patterns`,
          },
          { '@type': 'ListItem', position: 3, name: 'API reference', item: `${site}/openapi.json` },
        ],
      },
      {
        '@type': 'WebPage',
        '@id': `${site}/#webpage`,
        url: `${site}/`,
        name: title,
        isPartOf: { '@id': `${site}/#website` },
        about: { '@id': `${site}/#app` },
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['.hero h1', '.hero-reassure'],
        },
      },
    ],
  });
}
