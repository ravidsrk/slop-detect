// What a visitor reads about one finding: a plain name, why it counts, how to fix it,
// one measured fact about their page, and where it is.
//
// The engine's own labels and recipes are written for the catalogue and for coding
// tools ("Glassmorphism (backdrop-filter blur on translucent layers)"). A result page
// is often opened by someone who has never heard the word, so it uses the texts below
// and keeps the rule id next to them for anyone who wants to look the rule up. The full
// recipe still goes into the prompt they copy.
//
// slimFindings() runs at scan time, while the evidence still exists, and its short
// output is stored with the result (see slimResult in _data.ts). It carries strings
// from the scanned page, so everything here is sanitized and capped.

import { FIXES, sanitizeUntrustedScalar, scorePatterns } from '@slop-detect/core';

type RuleText = { name: string; why?: string; fix?: string };

const RULES: Record<string, RuleText> = {
  // ── design, scored ──────────────────────────────────────────────────────────
  slop_fonts: {
    name: 'Default font',
    why: 'Inter, Geist and a few others come preset in most starter kits, so pages that use them look alike.',
    fix: 'Choose a typeface that suits your brand, at least for the headings. A plain system font works too.',
  },
  purple_accent: {
    name: 'Purple buttons',
    why: 'Indigo and violet are the preset button colors in popular starter kits.',
    fix: 'Use a color from your own brand, or near-black. If purple really is your color, declare it in DESIGN.md and it stops counting.',
  },
  gradient_text: {
    name: 'Gradient text',
    why: 'Gradient lettering is a stock effect, and parts of it are always hard to read.',
    fix: 'Fill the text with one solid color. For emphasis, set one phrase in a heavier weight.',
  },
  gradient_backgrounds: {
    name: 'Gradient backgrounds',
    why: 'Soft color washes behind several sections are standard template decoration.',
    fix: 'Use flat color, and let a real screenshot or photo carry the section.',
  },
  accent_stripe: {
    name: 'Colored stripe on cards',
    why: 'A thick colored edge on one side is a stock card style.',
    fix: 'Remove the stripe. Tell the cards apart with spacing and heading size, or one thin border all round.',
  },
  glassmorphism: {
    name: 'Frosted glass panels',
    why: 'Blurred, see-through panels are a stock effect, and text on top of them is harder to read.',
    fix: 'Make the panels solid and give them a thin border.',
  },
  colored_glows: {
    name: 'Colored glow',
    why: 'A wide colored shadow adds haze without showing what matters.',
    fix: 'Remove the glow. If something has to look raised, use a small grey shadow.',
  },
  centered_hero: {
    name: 'Centered hero in a default font',
    why: 'A headline, a line of text and two buttons stacked in the middle is the standard starter layout.',
    fix: 'Set the text to the left and show the real product beside it.',
  },
  hero_eyebrow_pill: {
    name: 'Pill above the headline',
    why: 'The small rounded badge above the headline comes with most templates and rarely says much.',
    fix: 'Delete it. If you have dated news, put it in plain text under the button.',
  },
  perma_dark_mode: {
    name: 'Dark page with grey text',
    why: "Mid-grey text on a dark page is hard to read, and it's the usual dark starter theme.",
    fix: 'Make the text much lighter, or switch the page to a light background.',
  },
  icon_card_grid: {
    name: 'Row of icon cards',
    why: 'Matching cards with an icon, a title and a sentence are among the most repeated template sections.',
    fix: 'Show the product instead: one screenshot with notes, or a table of what it does.',
  },
  numbered_steps: {
    name: 'Numbered steps',
    why: '"Sign up, connect, launch" fills space without showing how the product works.',
    fix: 'Show the actual screen, command or result for each step.',
  },
  stat_banner: {
    name: 'Row of big numbers',
    why: 'Big round numbers with no source read as filler.',
    fix: 'Link each number to where it comes from, or remove the row.',
  },
  faq_accordion: {
    name: 'FAQ accordion',
    why: 'A long fold-out FAQ at the bottom of the page is standard filler.',
    fix: 'Answer the important questions in the page itself and link the rest to your docs.',
  },
  gradient_letter_avatars: {
    name: 'Letter avatars',
    why: 'Initials on colored circles look like placeholder testimonials.',
    fix: 'Use real photos with names people can look up, or remove the quotes until you have them.',
  },
  bento_grid: {
    name: 'Bento grid',
    why: 'A wall of rounded cards in mixed sizes is a familiar template layout.',
    fix: 'Use the simplest layout that fits: a list, a table or one large example.',
  },
  aurora_mesh_gradient: {
    name: 'Blurred color blobs',
    why: 'Glowing blobs behind the content are stock hero decoration.',
    fix: 'Remove them and use a flat background.',
  },
  ai_sparkle_badges: {
    name: 'Sparkle icons',
    why: 'The sparkle has become a generic badge for AI features and says nothing specific.',
    fix: 'Delete it and say what the feature does.',
  },
  cream_default_bg: {
    name: 'Cream background',
    why: 'Warm off-white has become a common template default.',
    fix: 'Use white or a color you chose on purpose, and record it in DESIGN.md.',
  },
  low_contrast_text: {
    name: 'Text too pale to read',
    why: 'Text this faint falls below the accessibility minimum, so many visitors struggle with it.',
    fix: 'Darken the text until its contrast reaches at least 4.5 to 1, or 3 to 1 for large text.',
  },
  crushed_tracking: {
    name: 'Squeezed headline letters',
    why: 'Letters pulled this close start to touch and get harder to read.',
    fix: 'Set the letter spacing of headings between -0.02em and 0.',
  },
  oversized_hero_h1: {
    name: 'Oversized headline',
    why: 'A full sentence at this size pushes everything else off the first screen.',
    fix: 'Shorten it to a few words, or set it between 44 and 60 pixels.',
  },
  nested_cards: {
    name: 'Cards inside cards',
    why: 'Boxes inside boxes add clutter without adding order.',
    fix: "Keep one outer box, and separate what's inside with space or a thin line.",
  },
  flat_type_hierarchy: {
    name: 'Text sizes too close together',
    why: 'When every size is similar, nothing stands out.',
    fix: 'Make the main heading at least twice the size of the body text.',
  },

  // ── design, watched but not scored yet ──────────────────────────────────────
  slop_fonts_2026: {
    name: 'Newer default font',
    why: 'Fraunces, Outfit, Sora, Syne and a few others are becoming the next round of template picks.',
    fix: 'Pick a typeface for a reason you can name and declare it in DESIGN.md. Keep monospace for code.',
  },
  accent_stripe_2026: {
    name: 'Thin colored edge on cards',
    why: 'A thin colored edge, or one along the bottom, is the same stock card style in a quieter form.',
    fix: 'Remove it, or give every card one thin neutral border.',
  },
  all_caps_labels: {
    name: 'All-caps labels',
    why: 'This rule is retired. The one about small labels above headings took its place.',
    fix: 'Use sentence case and let the headings do the work.',
  },
  eyebrow_label: {
    name: 'Small label above every heading',
    why: 'A tiny label above every heading repeats what the heading already says.',
    fix: 'Delete the labels. Keep one only where it adds a fact.',
  },
  scaffold_defaults_unedited: {
    name: 'Starter-kit defaults left in',
    why: 'A title like "Create Next App" or the stock icon tells visitors the page is unfinished.',
    fix: 'Write your own page title and description, and add your own icon.',
  },
  hero_accent_word: {
    name: 'One styled word in the headline',
    why: 'One word in italics or in a second color is a widely repeated headline ornament.',
    fix: 'Set the whole headline in one style.',
  },
  template_chrome_2026: {
    name: 'Template trimmings',
    why: 'Middle dots, an arrow on every button and tiny monospace labels tend to arrive as a set.',
    fix: 'Drop the ones that carry no information. A button can simply say what it does.',
  },
  uniform_radius_shadow: {
    name: 'Same corners and shadow everywhere',
    why: 'When every box has the same big corners and the same shadow, nothing looks more important than the rest.',
    fix: 'Use small corners by default, and save shadows for things that float, such as menus.',
  },
  editorial_cream_kit: {
    name: 'Warm editorial kit',
    why: 'Cream paper, a serif headline and a brick-red or brass accent have become a ready-made look.',
    fix: 'If it really is your look, declare it in DESIGN.md. Otherwise change the background or the accent.',
  },
  template_page_order: {
    name: 'Standard section order',
    why: 'Headline, logos, features, quotes, numbers, prices, questions, sign-up: countless pages run in this order.',
    fix: 'Start with what your visitors ask first, and leave out sections you have nothing to say in.',
  },
  pulsing_status_badge: {
    name: 'Pulsing status dot',
    why: 'A dot that never stops pulsing pulls the eye away from the text, usually with no live data behind it.',
    fix: 'Use a still dot or a word. Animate it only when it shows a real status.',
  },
  display_mono_heading: {
    name: 'Monospace heading',
    why: 'Big monospace headings borrow the look of a terminal on pages that have nothing to do with code.',
    fix: 'Use a display or text face for headings and keep monospace for code.',
  },
  chip_rainbow: {
    name: 'Rainbow of chips',
    why: 'Many small tags in many colors look busy, and the colors rarely mean anything.',
    fix: 'Use one neutral tag style. Add a color only when it stands for something.',
  },
  fake_macos_terminal: {
    name: 'Fake terminal window',
    why: "Red, yellow and green dots above a code sample suggest a window that isn't there.",
    fix: 'Label the sample with its file name or language, and add a copy button.',
  },
  fake_logo_bar: {
    name: 'Placeholder logo row',
    why: 'Placeholder logos, or one logo repeated, make visitors doubt the rest of the page.',
    fix: 'Show real customers who agreed to it, or remove the row.',
  },
  infinite_marquee_ticker: {
    name: 'Endless scrolling strip',
    why: 'A strip that scrolls forever is hard to read and keeps pulling the eye back.',
    fix: 'Lay the items out in a plain row or list.',
  },
  fade_up_monoculture: {
    name: 'Everything fades up',
    why: 'When everything fades in from below, visitors wait for content that could simply be there.',
    fix: 'Show the content straight away. Animate one thing at most.',
  },
  cursor_spotlight_gradient: {
    name: 'Cursor spotlight',
    why: 'A glow that follows the mouse is a stock effect, and phones never show it.',
    fix: 'Remove it.',
  },
  uniform_card_hover: {
    name: 'Same hover on every card',
    why: 'Cards that all lift the same way look clickable, even when they lead nowhere.',
    fix: 'Keep the effect for cards that are links.',
  },
  section_template_repetition: {
    name: 'Repeated section layout',
    why: 'Three or more sections built the same way blur into each other.',
    fix: 'Give each section the layout its content needs.',
  },
  unthemed_browser_surfaces: {
    name: 'Unstyled browser parts',
    why: 'Light scrollbars and form fields on a dark page look like a mistake, and changing numbers jump about.',
    fix: 'Set color-scheme to dark, and use tabular figures for numbers that change or line up.',
  },

  // ── writing, scored ─────────────────────────────────────────────────────────
  buzzword_density: {
    name: 'Buzzwords',
    why: 'Words like these could describe any product.',
    fix: 'Say what the product literally does, with a number where you have one.',
  },
  em_dash_overload: {
    name: 'Too many em dashes',
    why: 'One in every other sentence flattens the rhythm.',
    fix: 'Turn most of them into full stops, commas or colons.',
  },
  antithesis_construction: {
    name: '"Not just X, it\'s Y"',
    why: 'The setup adds drama but no information.',
    fix: 'Keep the second half and delete the first.',
  },
  filler_openers: {
    name: 'Filler opening lines',
    why: 'They use up the first line without saying anything.',
    fix: 'Start with the problem you solve, or with a fact.',
  },
  formulaic_closers: {
    name: 'Essay-style closing lines',
    why: '"In conclusion" tells the reader nothing.',
    fix: 'End on the next step.',
  },
  rule_of_three: {
    name: 'Adjectives in threes',
    why: '"Fast, reliable and scalable" is easy to write and impossible to check.',
    fix: 'Replace each trio with one fact.',
  },
  whether_youre: {
    name: '"Whether you\'re X or Y"',
    why: "Speaking to everyone makes it hard to tell who it's for.",
    fix: 'Name the reader you built it for.',
  },
  emoji_bullet_headers: {
    name: 'Emoji used as bullets',
    why: 'Emoji in front of every line make a list harder to scan.',
    fix: 'Remove them and let the words lead.',
  },
  fake_bold_math_alnum: {
    name: 'Fake bold letters',
    why: "Screen readers and search can't read these characters.",
    fix: 'Retype the words and use real bold.',
  },

  // ── writing, watched ────────────────────────────────────────────────────────
  unicode_artifacts: {
    name: 'Odd Unicode characters',
    why: 'This rule is retired. Separate rules for invisible characters and fake bold letters took its place.',
    fix: 'Replace odd characters with plain text.',
  },
  hidden_tag_characters: {
    name: 'Hidden instruction characters',
    why: "People can't see these characters, but programs read them. They are a known way to smuggle in instructions.",
    fix: 'Remove them, and find out which tool put them there.',
  },
  invisible_characters: {
    name: 'Invisible characters',
    why: 'They break search, copying and screen readers, and nobody can see why.',
    fix: 'Strip them from the text before you publish.',
  },
  chatbot_markup_leak: {
    name: 'Chatbot markup left in',
    why: 'Citation codes from a chat tool ended up in the page.',
    fix: 'Delete them and link to the real source.',
  },
  chatbot_reply_residue: {
    name: 'Chatbot reply left in',
    why: 'Part of a conversation with a chatbot was pasted along with the text.',
    fix: 'Delete it and check the text around it.',
  },
  ai_referral_utm_links: {
    name: 'Links tagged by a chatbot',
    why: 'The links still say which chat tool they were copied from.',
    fix: 'Remove the tracking part of each address.',
  },
  unfilled_placeholders: {
    name: 'Unfilled placeholders',
    why: 'A gap that still says "insert name here" shows that nobody read the page before it went live.',
    fix: 'Fill it in, or remove the section.',
  },
  leaked_markdown: {
    name: 'Raw Markdown showing',
    why: 'Stars, hashes and brackets show up as text because nothing turned them into formatting.',
    fix: 'Render the Markdown, or take the symbols out.',
  },
  structural_fake_social_proof: {
    name: 'Placeholder testimonials',
    why: 'Stock portraits, repeated faces and quotes without a name make people doubt the rest.',
    fix: 'Use real people who agreed to be named, or remove the quotes.',
  },
  bare_antithesis: {
    name: '"It\'s not X, it\'s Y"',
    why: 'Knocking down a claim nobody made delays the point.',
    fix: 'Say the second half on its own.',
  },
  emoji_heading_ratio: {
    name: 'Emoji in front of headings',
    why: 'When most headings start with an emoji, none of them stands out.',
    fix: 'Take them out of headings and lists.',
  },
  announced_structure: {
    name: '"In this post, we\'ll…"',
    why: 'Telling readers what they are about to read makes them wait for it.',
    fix: 'Cut the announcement and start.',
  },
  restated_thesis_closer: {
    name: 'Ending repeats the opening',
    why: 'The last paragraph says the first one again.',
    fix: 'End on the next step, or stop earlier.',
  },
  context_leak_copy: {
    name: 'Developer text left in',
    why: 'Phrases meant for developers turn up where visitors have no use for them.',
    fix: 'Say what it means for the visitor, or cut it.',
  },
  trailing_participial_clauses: {
    name: 'Trailing "-ing" clauses',
    why: 'Endings such as ", ensuring a smooth experience" add words and no fact.',
    fix: 'Stop the sentence at the comma, or name a real result.',
  },
  sentence_length_uniformity: {
    name: 'Sentences all one length',
    why: 'Sentences of equal length sound mechanical when you read them aloud.',
    fix: 'Mix short ones with long ones.',
  },
  excess_vocabulary_log_odds: {
    name: 'Overused vocabulary',
    why: 'The text leans on words that are far more common in template copy than in other writing.',
    fix: 'Swap them for the words your customers use.',
  },

  // ── usability basics ────────────────────────────────────────────────────────
  gray_on_color: {
    name: 'Grey text on a colored background',
    why: 'Grey sinks into a colored background and is hard to read.',
    fix: 'Use white, near-black or a much darker shade of the background.',
  },
  wide_body_tracking: {
    name: 'Letters spaced too far apart',
    why: 'Widely spaced letters slow down reading.',
    fix: 'Set letter spacing back to normal in body text.',
  },
  viewport_meta_missing: {
    name: 'No mobile viewport tag',
    why: 'Without it, phones show the whole desktop page at a tiny size.',
    fix: 'Add the viewport meta tag so phones show the page at a readable size.',
  },
  zoom_disabled: {
    name: 'Pinch-to-zoom is blocked',
    why: "People who need larger text can't zoom in.",
    fix: 'Remove user-scalable=no and maximum-scale from the viewport tag.',
  },
  mobile_reflow_failure: {
    name: 'Content spills off a phone screen',
    why: "Phone visitors have to scroll sideways, or can't reach part of the page.",
    fix: 'Find the element that is wider than the screen and let it shrink or wrap.',
  },
  focus_indicator_missing: {
    name: 'No visible keyboard focus',
    why: "People who use the keyboard can't see where they are.",
    fix: 'Give links and buttons a clear outline when they are reached with the keyboard.',
  },
  content_stuck_hidden: {
    name: 'Content stuck invisible',
    why: 'If an animation never runs, part of the page never appears.',
    fix: 'Make sure every section ends up visible, even if its animation never runs.',
  },
  dead_cta_controls: {
    name: 'Buttons that do nothing',
    why: 'A button that does nothing loses the visitor at the moment they decide.',
    fix: 'Point each button at a real destination.',
  },
  reduced_motion_ignored: {
    name: 'Ignores the reduce-motion setting',
    why: 'Large movement makes some people dizzy, and browsers have a setting to ask for less.',
    fix: 'Turn off large movement when the visitor asks for less.',
  },
  generic_control_labels: {
    name: 'Vague link text',
    why: 'Screen reader users jump from link to link, and "click here" tells them nothing.',
    fix: 'Say where the link goes, for example "See pricing".',
  },
  form_no_failure_feedback: {
    name: 'Form shows no error message',
    why: "The visitor presses Send, nothing happens, and they don't know why.",
    fix: 'Show a message next to the field when something is missing.',
  },
};

// Core recipes use backticks and dashes; good enough as a fallback for a rule that has
// no text here yet.
const fallback = (id: string, key: 'problem' | 'fix') =>
  String((FIXES as any)[id]?.[key] || '').replace(/`/g, '');

export function plainName(p: { id?: string; short?: string; label?: string } | null): string {
  if (!p) return '';
  return RULES[p.id || '']?.name || p.short || p.label || p.id || '';
}
export const plainWhy = (id: string): string => RULES[id]?.why || fallback(id, 'problem');
export const plainFix = (id: string): string => RULES[id]?.fix || fallback(id, 'fix');

// The AI readability checks, each as the thing that should be true. The engine's own
// label is the precise version and is shown next to these in the docs.
const AEO_NAMES: Record<string, string> = {
  'html.reachable': 'The page opens',
  'edge.access': 'Your firewall lets automated visitors in',
  'robots.searchAllowed': 'robots.txt lets AI search crawlers in',
  'html.indexable': 'The page isn’t hidden from search engines',
  'ai.previewControls': 'Google, Bing and Apple may quote it',
  'html.serverTextCoverage': 'The text is there before any script runs',
  'md.twin': 'There is a Markdown version',
  'html.linkAlternate': 'The page links to its Markdown version',
  'site.llmsTxt': 'The site has a valid llms.txt',
  'html.vary': 'Caches keep the two versions apart',
  'ai.manipulation': 'It has no hidden instructions for AI',
  'agent.operability': 'Buttons and fields have names, and nothing covers them',
  'agent.discovery': 'Agents can find the files you made for them',
  'ai.usagePolicy': 'The site says how AI may use it',
  'content.dates': 'The publication dates agree with each other',
  'jsonld.hygiene': 'Structured data is valid and matches the page',
};
export const aeoName = (c: { id: string; label?: string }): string =>
  AEO_NAMES[c.id] || c.label || c.id;

// ── measured facts ───────────────────────────────────────────────────────────
const clean = (v: unknown, max = 60) => sanitizeUntrustedScalar(v, max);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const many = (n: number, one: string, more: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const pct = (v: unknown) => Math.round(num(v) * 100);
// "Inter, sans-serif" → "Inter"
const face = (v: unknown) =>
  clean(
    String(v ?? '')
      .split(',')[0]
      .replace(/["'`]/g, ''),
    40
  );

const FACTS: Record<string, (e: any) => string | null> = {
  slop_fonts: (e) => {
    const share = pct(e.ratio);
    if (e.heroIsSlop && e.heroFam) {
      const rest = share >= 10 ? `, and so is ${share > 99 ? 'all' : `${share}%`} of the text` : '';
      return `The headline is set in ${face(e.heroFam)}${rest}.`;
    }
    return share ? `${share}% of the text uses a default font.` : null;
  },
  purple_accent: (e) =>
    num(e.filledCtas) ? `${many(e.filledCtas, 'button is', 'buttons are')} purple.` : null,
  gradient_text: (e) =>
    num(e.count) > 1
      ? `${num(e.count)} pieces of text are filled with a gradient.`
      : 'One piece of text is filled with a gradient.',
  gradient_backgrounds: (e) =>
    num(e.bgElements)
      ? `${many(e.bgElements, 'gradient', 'gradients')} across ${many(num(e.sections), 'section', 'sections')}.`
      : null,
  accent_stripe: (e) =>
    num(e.stripeCards)
      ? `${many(e.stripeCards, 'card has', 'cards have')} a thick colored edge.`
      : null,
  glassmorphism: (e) =>
    num(e.glassCount) ? `${many(e.glassCount, 'see-through panel', 'see-through panels')}.` : null,
  colored_glows: (e) =>
    num(e.glowCount)
      ? `${many(e.glowCount, 'element has', 'elements have')} a colored shadow.`
      : null,
  centered_hero: (e) =>
    e.fontSize
      ? `A centered ${Math.round(num(e.fontSize))}px headline in ${face(e.family) || 'a default font'}.`
      : null,
  hero_eyebrow_pill: (e) => (e.text ? `It says "${clean(e.text, 60)}".` : null),
  perma_dark_mode: (e) =>
    num(e.totalParas)
      ? `${num(e.greyParas)} of ${num(e.totalParas)} paragraphs are mid-grey.`
      : null,
  icon_card_grid: (e) =>
    num(e.maxGroupSize) ? `${num(e.maxGroupSize)} matching cards, each with an icon.` : null,
  numbered_steps: (e) => (num(e.bestRun) ? `${num(e.bestRun)} numbered steps in a row.` : null),
  stat_banner: (e) =>
    num(e.clusterSize) ? `${num(e.clusterSize)} oversized numbers side by side.` : null,
  faq_accordion: (e) =>
    num(e.detailsCount)
      ? `${many(e.detailsCount, 'fold-out question', 'fold-out questions')}.`
      : null,
  gradient_letter_avatars: (e) =>
    num(e.count) ? `${num(e.count)} people are shown as initials on a circle.` : null,
  bento_grid: (e) => (num(e.children) ? `${num(e.children)} rounded cards in mixed sizes.` : null),
  aurora_mesh_gradient: (e) =>
    num(e.blobs) ? `${many(e.blobs, 'blurred shape', 'blurred shapes')} behind the content.` : null,
  ai_sparkle_badges: (e) => {
    const n = num(e.emojiHits) + num(e.svgHits);
    return n ? `${many(n, 'sparkle', 'sparkles')} on the page.` : null;
  },
  cream_default_bg: (e) => (e.surface ? `The page background is ${clean(e.surface, 24)}.` : null),
  low_contrast_text: (e) =>
    num(e.fails)
      ? `${num(e.fails)} of ${num(e.checked)} text blocks miss the minimum contrast.`
      : null,
  crushed_tracking: (e) =>
    num(e.count)
      ? `${many(e.count, 'heading has its', 'headings have their')} letters pulled together.`
      : null,
  oversized_hero_h1: (e) =>
    e.fontSize ? `${num(e.chars)} characters set at ${Math.round(num(e.fontSize))}px.` : null,
  nested_cards: (e) =>
    num(e.nested) ? `${many(e.nested, 'card sits', 'cards sit')} inside another card.` : null,
  flat_type_hierarchy: (e) =>
    e.ratio ? `Every size falls between ${num(e.min)}px and ${num(e.max)}px.` : null,
};

// Quoted examples for the writing checks ("leverage", "seamless").
function quoted(e: any): string | null {
  const list: unknown[] = Array.isArray(e?.topWords)
    ? e.topWords.map((w: any) => w?.word)
    : Array.isArray(e?.samples)
      ? e.samples.map((s: any) => (typeof s === 'string' ? s : s?.text))
      : [];
  const words = list
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .slice(0, 3)
    .map((s) => `"${clean(s, 40)}"`);
  return words.length ? `For example ${words.join(', ')}.` : null;
}

// One short measured sentence about this page, or null when there is nothing concrete
// to say. Never throws: evidence comes from someone else's page.
export function foundText(p: { id?: string; evidence?: any } | null): string | null {
  if (!p || !p.evidence || typeof p.evidence !== 'object') return null;
  try {
    const fact = FACTS[p.id || ''];
    const out = fact ? fact(p.evidence) : quoted(p.evidence);
    return out ? clean(out, 160) : null;
  } catch {
    return null;
  }
}

// ── places on the page ───────────────────────────────────────────────────────
// s: selector · r: [x, y, width, height] in page pixels at the scan's 1280px width.
export type Spot = { s: string; r?: [number, number, number, number] };

const int = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.round(num(v))));

// Up to five places on the page.
export function whereFound(p: { locations?: any[]; evidence?: any } | null): Spot[] {
  const list = Array.isArray(p?.locations)
    ? p.locations
    : Array.isArray(p?.evidence?.locations)
      ? p.evidence.locations
      : [];
  const out: Spot[] = [];
  for (const loc of list) {
    if (out.length >= 5) break;
    const s = typeof loc === 'string' ? loc : loc?.selector;
    if (typeof s !== 'string' || !s.trim()) continue;
    const spot: Spot = { s: clean(s, 120) };
    const r = loc?.rect;
    if (r && num(r.width) > 0 && num(r.height) > 0) {
      spot.r = [int(r.x, 20000), int(r.y, 200000), int(r.width, 20000), int(r.height, 200000)];
    }
    out.push(spot);
  }
  return out;
}

// ── points ───────────────────────────────────────────────────────────────────
// Why a finding can count for less than its full weight. Keyed by the engine's
// adjustment rule ids (packages/core/src/design-score.ts).
const DISCOUNTS: Record<string, (other: string) => string> = {
  slop_fonts_co_signal: () => 'On its own this adds no points.',
  purple_accent_co_signal: () => 'On its own this adds no points.',
  slop_fonts_centered_hero_cap: () => 'Counted together with the default font, 8 points at most.',
  overlapping_evidence_dedup: (other) =>
    other
      ? `Same elements as "${other}", so it isn't counted twice.`
      : "It overlaps another finding, so it isn't counted twice.",
};

export function discountText(d: unknown): string | null {
  if (!Array.isArray(d) || typeof d[0] !== 'string') return null;
  const say = DISCOUNTS[d[0]];
  return say ? say(typeof d[1] === 'string' ? plainName({ id: d[1] }) : '') : null;
}

// Heaviest first. Ties keep the catalogue's order, so the list, the numbers on the
// picture and `path` below always agree.
export function heaviestFirst<T extends { points?: number; weight?: number }>(list: T[]): T[] {
  const worth = (t: T) => t.points ?? t.weight ?? 0;
  return list
    .map((t, i) => ({ t, i }))
    .sort((a, b) => worth(b.t) - worth(a.t) || (b.t.weight || 0) - (a.t.weight || 0) || a.i - b.i)
    .map(({ t }) => t);
}

export type SlimFinding = {
  id: string;
  label: string;
  short: string;
  weight: number;
  points?: number;
  discount?: [string, string?];
  found?: string;
  where?: Spot[];
};

// The stored form of a scan's triggered design rules.
export function slimFindings(data: any): SlimFinding[] {
  const points = new Map<string, number>();
  for (const e of data?.evidence || []) {
    if (e && typeof e.id === 'string') points.set(e.id, num(e.scoreDelta));
  }
  const discounts = new Map<string, [string, string?]>();
  for (const a of data?.adjustments || []) {
    if (!a || !(num(a.delta) < 0) || typeof a.targetPatternId !== 'string') continue;
    const other = (a.patternIds || []).find((id: any) => id !== a.targetPatternId);
    discounts.set(
      a.targetPatternId,
      other ? [String(a.ruleId), String(other)] : [String(a.ruleId)]
    );
  }
  return (data?.patterns || [])
    .filter((p: any) => p && p.triggered)
    .map((p: any) => {
      const out: SlimFinding = { id: p.id, label: p.label, short: p.short, weight: p.weight };
      if (points.has(p.id)) out.points = points.get(p.id);
      const discount = discounts.get(p.id);
      if (discount) out.discount = discount;
      const found = foundText(p);
      if (found) out.found = found;
      const where = whereFound(p);
      if (where.length) out.where = where;
      return out;
    });
}

// What the page would score after fixing the first finding, the first two, and so on.
// Rescored by the engine rather than subtracted, because removing one finding can bring
// back points another one was discounted for.
export function fixPath(data: any): number[] {
  const order = heaviestFirst(slimFindings(data)).filter((f) => f.weight > 0);
  const fixed = new Set<string>();
  const out: number[] = [];
  for (const f of order.slice(0, 24)) {
    fixed.add(f.id);
    const left = (data.patterns || []).map((p: any) =>
      fixed.has(p?.id) ? { ...p, triggered: false } : p
    );
    out.push(scorePatterns(left).score);
  }
  return out;
}
