# How the scan works

> We open the page in a real browser and read the styles it computed. Every template habit we find costs a fixed number of points. No AI model takes part, so the same page always gets the same score.

This is the Markdown version of https://slop-detect.com/docs. The rules are also available as JSON:
https://slop-detect.com/api/patterns

Rules version 2026.11: 45 design, 26 writing, 11 usability, 9 design system and 16 AI readability rules.

## The five checks

A scan can look at five things, and each gets its own result from 0 to 100. The command line and the API use the short names below, and call the first two design slop and copy slop.

| Check | Short name | What it looks at | Better | Aim for | Runs |
| --- | --- | --- | --- | --- | --- |
| Design | `design` | The fonts, colors, effects and layouts that page builders pick by default. This is the score on results, badges and the leaderboard. | lower is better | Clean, 0 to 9 | In every scan |
| Writing | `copy` | Buzzwords, stock phrases, leftover placeholder text and anything pasted straight from a chatbot. | lower is better | Clean, 0 to 7 | In every scan |
| Usability basics | `craft` | Text you can read, focus you can see, buttons that do something, a layout that fits a phone. | higher is better | 100, nothing wrong | In every scan |
| Your own design rules | `system` | Publish a DESIGN.md and we compare the page with the fonts, colors, corners and spacing you declared. | higher is better | Aligned, 80 to 100 | When you ask for it |
| AI readability | `aeo` | Whether ChatGPT, Claude, Perplexity and search engines can fetch and read the page without running its scripts. | higher is better | Eligible, 80 to 100 | When you ask for it |

## Points and grades

Every rule that finds something adds its points once. The design score is their sum, and it stops at 100. This is how the example page from the [home page](https://slop-detect.com/) gets to 41.

| Habit | What the scan measured | Points |
| --- | --- | --- |
| Default font | The headline is set in Inter, and so is all of the text. | 8 |
| Gradient text | One piece of text is filled with a gradient. | 6 |
| Pill above the headline | It says "Now in beta". | 5 |
| Purple buttons | 1 button is purple. | 4 |
| Gradient backgrounds | 3 gradients across 2 sections. | 4 |
| Colored glow | 1 element has a colored shadow. | 4 |
| Row of icon cards | 3 matching cards, each with an icon. | 4 |
| Row of big numbers | 3 oversized numbers side by side. | 3 |
| Sparkle icons | 1 sparkle on the page. | 3 |
| Centered hero in a default font | Counted together with the default font, 8 points at most. | 0 |

That makes 41: Heavy, grade F.

Some habits come as a pair, and we don’t charge for them twice. A default font or purple buttons cost nothing when they are all we find. When two rules point at mostly the same elements, only the heavier one counts.

- Clean (0 to 9). Few template habits, or none. `A+` (`0–2`), `A` (`3–5`), `A-` (`6–9`)
- Mild (10 to 27). A handful of them. `B+` (`10–14`), `B` (`15–19`), `B-` (`20–23`), `C` (`24–27`)
- Heavy (28 to 100). It looks like many other pages. `D+` (`28–33`), `D` (`34–39`), `F` (`40–100`)

The score can’t tell you who built a page, or whether it sells. How much each habit costs is our own judgment and still an [uncalibrated beta](https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md).

## Every rule

All 82 rules for design, writing and usability. The exact conditions are in the [specification](https://github.com/ravidsrk/slop-detect/blob/main/spec/patterns.md), and the whole list is available as [JSON](https://slop-detect.com/api/patterns).

### Design

These make up the main score. A rule adds its points once, however often it finds the habit.

| Rule | Id | Points | Why it counts | What to do instead |
| --- | --- | --- | --- | --- |
| Default font | `slop_fonts` | 8 | Inter, Geist and a few others come preset in most starter kits, so pages that use them look alike. | Choose a typeface that suits your brand, at least for the headings. A plain system font works too. |
| Cream background | `cream_default_bg` | 7 | Warm off-white has become a common template default. | Use white or a color you chose on purpose, and record it in DESIGN.md. |
| Text too pale to read | `low_contrast_text` | 7 | Text this faint falls below the accessibility minimum, so many visitors struggle with it. | Darken the text until its contrast reaches at least 4.5 to 1, or 3 to 1 for large text. |
| Gradient text | `gradient_text` | 6 | Gradient lettering is a stock effect, and parts of it are always hard to read. | Fill the text with one solid color. For emphasis, set one phrase in a heavier weight. |
| Colored stripe on cards | `accent_stripe` | 6 | A thick colored edge on one side is a stock card style. | Remove the stripe. Tell the cards apart with spacing and heading size, or one thin border all round. |
| Pill above the headline | `hero_eyebrow_pill` | 5 | The small rounded badge above the headline comes with most templates and rarely says much. | Delete it. If you have dated news, put it in plain text under the button. |
| Letter avatars | `gradient_letter_avatars` | 5 | Initials on colored circles look like placeholder testimonials. | Use real photos with names people can look up, or remove the quotes until you have them. |
| Blurred color blobs | `aurora_mesh_gradient` | 5 | Glowing blobs behind the content are stock hero decoration. | Remove them and use a flat background. |
| Squeezed headline letters | `crushed_tracking` | 5 | Letters pulled this close start to touch and get harder to read. | Set the letter spacing of headings between -0.02em and 0. |
| Purple buttons | `purple_accent` | 4 | Indigo and violet are the preset button colors in popular starter kits. | Use a color from your own brand, or near-black. If purple really is your color, declare it in DESIGN.md and it stops counting. |
| Gradient backgrounds | `gradient_backgrounds` | 4 | Soft color washes behind several sections are standard template decoration. | Use flat color, and let a real screenshot or photo carry the section. |
| Frosted glass panels | `glassmorphism` | 4 | Blurred, see-through panels are a stock effect, and text on top of them is harder to read. | Make the panels solid and give them a thin border. |
| Colored glow | `colored_glows` | 4 | A wide colored shadow adds haze without showing what matters. | Remove the glow. If something has to look raised, use a small grey shadow. |
| Centered hero in a default font | `centered_hero` | 4 | A headline, a line of text and two buttons stacked in the middle is the standard starter layout. | Set the text to the left and show the real product beside it. |
| Dark page with grey text | `perma_dark_mode` | 4 | Mid-grey text on a dark page is hard to read, and it's the usual dark starter theme. | Make the text much lighter, or switch the page to a light background. |
| Row of icon cards | `icon_card_grid` | 4 | Matching cards with an icon, a title and a sentence are among the most repeated template sections. | Show the product instead: one screenshot with notes, or a table of what it does. |
| Bento grid | `bento_grid` | 4 | A wall of rounded cards in mixed sizes is a familiar template layout. | Use the simplest layout that fits: a list, a table or one large example. |
| Oversized headline | `oversized_hero_h1` | 4 | A full sentence at this size pushes everything else off the first screen. | Shorten it to a few words, or set it between 44 and 60 pixels. |
| Cards inside cards | `nested_cards` | 4 | Boxes inside boxes add clutter without adding order. | Keep one outer box, and separate what's inside with space or a thin line. |
| Numbered steps | `numbered_steps` | 3 | "Sign up, connect, launch" fills space without showing how the product works. | Show the actual screen, command or result for each step. |
| Row of big numbers | `stat_banner` | 3 | Big round numbers with no source read as filler. | Link each number to where it comes from, or remove the row. |
| Sparkle icons | `ai_sparkle_badges` | 3 | The sparkle has become a generic badge for AI features and says nothing specific. | Delete it and say what the feature does. |
| Text sizes too close together | `flat_type_hierarchy` | 3 | When every size is similar, nothing stands out. | Make the main heading at least twice the size of the body text. |
| FAQ accordion | `faq_accordion` | 2 | A long fold-out FAQ at the bottom of the page is standard filler. | Answer the important questions in the page itself and link the rest to your docs. |

On trial. These show up in a result but cost nothing until we have measured them.

| Rule | Id | Why it counts | What to do instead |
| --- | --- | --- | --- |
| Newer default font | `slop_fonts_2026` | Fraunces, Outfit, Sora, Syne and a few others are becoming the next round of template picks. | Pick a typeface for a reason you can name and declare it in DESIGN.md. Keep monospace for code. |
| Thin colored edge on cards | `accent_stripe_2026` | A thin colored edge, or one along the bottom, is the same stock card style in a quieter form. | Remove it, or give every card one thin neutral border. |
| Small label above every heading | `eyebrow_label` | A tiny label above every heading repeats what the heading already says. | Delete the labels. Keep one only where it adds a fact. |
| Starter-kit defaults left in | `scaffold_defaults_unedited` | A title like "Create Next App" or the stock icon tells visitors the page is unfinished. | Write your own page title and description, and add your own icon. |
| One styled word in the headline | `hero_accent_word` | One word in italics or in a second color is a widely repeated headline ornament. | Set the whole headline in one style. |
| Template trimmings | `template_chrome_2026` | Middle dots, an arrow on every button and tiny monospace labels tend to arrive as a set. | Drop the ones that carry no information. A button can simply say what it does. |
| Same corners and shadow everywhere | `uniform_radius_shadow` | When every box has the same big corners and the same shadow, nothing looks more important than the rest. | Use small corners by default, and save shadows for things that float, such as menus. |
| Warm editorial kit | `editorial_cream_kit` | Cream paper, a serif headline and a brick-red or brass accent have become a ready-made look. | If it really is your look, declare it in DESIGN.md. Otherwise change the background or the accent. |
| Standard section order | `template_page_order` | Headline, logos, features, quotes, numbers, prices, questions, sign-up: countless pages run in this order. | Start with what your visitors ask first, and leave out sections you have nothing to say in. |
| Pulsing status dot | `pulsing_status_badge` | A dot that never stops pulsing pulls the eye away from the text, usually with no live data behind it. | Use a still dot or a word. Animate it only when it shows a real status. |
| Monospace heading | `display_mono_heading` | Big monospace headings borrow the look of a terminal on pages that have nothing to do with code. | Use a display or text face for headings and keep monospace for code. |
| Rainbow of chips | `chip_rainbow` | Many small tags in many colors look busy, and the colors rarely mean anything. | Use one neutral tag style. Add a color only when it stands for something. |
| Fake terminal window | `fake_macos_terminal` | Red, yellow and green dots above a code sample suggest a window that isn't there. | Label the sample with its file name or language, and add a copy button. |
| Placeholder logo row | `fake_logo_bar` | Placeholder logos, or one logo repeated, make visitors doubt the rest of the page. | Show real customers who agreed to it, or remove the row. |
| Endless scrolling strip | `infinite_marquee_ticker` | A strip that scrolls forever is hard to read and keeps pulling the eye back. | Lay the items out in a plain row or list. |
| Everything fades up | `fade_up_monoculture` | When everything fades in from below, visitors wait for content that could simply be there. | Show the content straight away. Animate one thing at most. |
| Cursor spotlight | `cursor_spotlight_gradient` | A glow that follows the mouse is a stock effect, and phones never show it. | Remove it. |
| Same hover on every card | `uniform_card_hover` | Cards that all lift the same way look clickable, even when they lead nowhere. | Keep the effect for cards that are links. |
| Repeated section layout | `section_template_repetition` | Three or more sections built the same way blur into each other. | Give each section the layout its content needs. |
| Unstyled browser parts | `unthemed_browser_surfaces` | Light scrollbars and form fields on a dark page look like a mistake, and changing numbers jump about. | Set color-scheme to dark, and use tabular figures for numbers that change or line up. |
| All-caps labels (retired) | `all_caps_labels` | This rule is retired. The one about small labels above headings took its place. | Use sentence case and let the headings do the work. |

### Writing

Rules about style need at least 150 words of English to go on, and count half below 300 words.

| Rule | Id | Points | Why it counts | What to do instead |
| --- | --- | --- | --- | --- |
| Buzzwords | `buzzword_density` | 7 | Words like these could describe any product. | Say what the product literally does, with a number where you have one. |
| "Not just X, it's Y" | `antithesis_construction` | 6 | The setup adds drama but no information. | Keep the second half and delete the first. |
| Filler opening lines | `filler_openers` | 5 | They use up the first line without saying anything. | Start with the problem you solve, or with a fact. |
| Essay-style closing lines | `formulaic_closers` | 4 | "In conclusion" tells the reader nothing. | End on the next step. |
| Adjectives in threes | `rule_of_three` | 4 | "Fast, reliable and scalable" is easy to write and impossible to check. | Replace each trio with one fact. |
| Fake bold letters | `fake_bold_math_alnum` | 4 | Screen readers and search can't read these characters. | Retype the words and use real bold. |
| "Whether you're X or Y" | `whether_youre` | 3 | Speaking to everyone makes it hard to tell who it's for. | Name the reader you built it for. |
| Emoji used as bullets | `emoji_bullet_headers` | 3 | Emoji in front of every line make a list harder to scan. | Remove them and let the words lead. |
| Too many em dashes | `em_dash_overload` | 2 | One in every other sentence flattens the rhythm. | Turn most of them into full stops, commas or colons. |

On trial. These show up in a result but cost nothing until we have measured them.

| Rule | Id | Why it counts | What to do instead |
| --- | --- | --- | --- |
| Hidden instruction characters | `hidden_tag_characters` | People can't see these characters, but programs read them. They are a known way to smuggle in instructions. | Remove them, and find out which tool put them there. |
| Invisible characters | `invisible_characters` | They break search, copying and screen readers, and nobody can see why. | Strip them from the text before you publish. |
| Chatbot markup left in | `chatbot_markup_leak` | Citation codes from a chat tool ended up in the page. | Delete them and link to the real source. |
| Chatbot reply left in | `chatbot_reply_residue` | Part of a conversation with a chatbot was pasted along with the text. | Delete it and check the text around it. |
| Links tagged by a chatbot | `ai_referral_utm_links` | The links still say which chat tool they were copied from. | Remove the tracking part of each address. |
| Unfilled placeholders | `unfilled_placeholders` | A gap that still says "insert name here" shows that nobody read the page before it went live. | Fill it in, or remove the section. |
| Raw Markdown showing | `leaked_markdown` | Stars, hashes and brackets show up as text because nothing turned them into formatting. | Render the Markdown, or take the symbols out. |
| Placeholder testimonials | `structural_fake_social_proof` | Stock portraits, repeated faces and quotes without a name make people doubt the rest. | Use real people who agreed to be named, or remove the quotes. |
| "It's not X, it's Y" | `bare_antithesis` | Knocking down a claim nobody made delays the point. | Say the second half on its own. |
| Emoji in front of headings | `emoji_heading_ratio` | When most headings start with an emoji, none of them stands out. | Take them out of headings and lists. |
| "In this post, we'll…" | `announced_structure` | Telling readers what they are about to read makes them wait for it. | Cut the announcement and start. |
| Ending repeats the opening | `restated_thesis_closer` | The last paragraph says the first one again. | End on the next step, or stop earlier. |
| Developer text left in | `context_leak_copy` | Phrases meant for developers turn up where visitors have no use for them. | Say what it means for the visitor, or cut it. |
| Trailing "-ing" clauses | `trailing_participial_clauses` | Endings such as ", ensuring a smooth experience" add words and no fact. | Stop the sentence at the comma, or name a real result. |
| Sentences all one length | `sentence_length_uniformity` | Sentences of equal length sound mechanical when you read them aloud. | Mix short ones with long ones. |
| Overused vocabulary | `excess_vocabulary_log_odds` | The text leans on words that are far more common in template copy than in other writing. | Swap them for the words your customers use. |
| Odd Unicode characters (retired) | `unicode_artifacts` | This rule is retired. Separate rules for invisible characters and fake bold letters took its place. | Replace odd characters with plain text. |

### Usability basics

The result starts at 100 and drops by the share of each rule the page fails. Rules that have nothing to look at are left out.

| Rule | Id | Points | Why it counts | What to do instead |
| --- | --- | --- | --- | --- |
| Content spills off a phone screen | `mobile_reflow_failure` | 20 | Phone visitors have to scroll sideways, or can't reach part of the page. | Find the element that is wider than the screen and let it shrink or wrap. |
| No mobile viewport tag | `viewport_meta_missing` | 15 | Without it, phones show the whole desktop page at a tiny size. | Add the viewport meta tag so phones show the page at a readable size. |
| Pinch-to-zoom is blocked | `zoom_disabled` | 15 | People who need larger text can't zoom in. | Remove user-scalable=no and maximum-scale from the viewport tag. |
| No visible keyboard focus | `focus_indicator_missing` | 12 | People who use the keyboard can't see where they are. | Give links and buttons a clear outline when they are reached with the keyboard. |
| Grey text on a colored background | `gray_on_color` | 10 | Grey sinks into a colored background and is hard to read. | Use white, near-black or a much darker shade of the background. |
| Content stuck invisible | `content_stuck_hidden` | 10 | If an animation never runs, part of the page never appears. | Make sure every section ends up visible, even if its animation never runs. |
| Buttons that do nothing | `dead_cta_controls` | 10 | A button that does nothing loses the visitor at the moment they decide. | Point each button at a real destination. |
| Vague link text | `generic_control_labels` | 10 | Screen reader users jump from link to link, and "click here" tells them nothing. | Say where the link goes, for example "See pricing". |
| Form shows no error message | `form_no_failure_feedback` | 10 | The visitor presses Send, nothing happens, and they don't know why. | Show a message next to the field when something is missing. |
| Letters spaced too far apart | `wide_body_tracking` | 8 | Widely spaced letters slow down reading. | Set letter spacing back to normal in body text. |

On trial. These show up in a result but cost nothing until we have measured them.

| Rule | Id | Why it counts | What to do instead |
| --- | --- | --- | --- |
| Ignores the reduce-motion setting | `reduced_motion_ignored` | Large movement makes some people dizzy, and browsers have a setting to ask for less. | Turn off large movement when the visitor asks for less. |

## Rule sets

Not every page should be judged by every rule. A smaller set changes the design score only. Pick one under “Scan options” on the [home page](https://slop-detect.com/), add `--preset strict` in the terminal, or send `"preset": "strict"` to the API.

| Set | Id | What it does | Rules with points |
| --- | --- | --- | --- |
| Every rule | `full` | The default, and the score on results, badges and the leaderboard. | 24 |
| Only the heaviest rules | `strict` | Rules worth 5 points or more. A good limit for a build. | 9 |
| What a marketer can change | `marketing` | Fonts, colors, pictures and the top of the page. | 14 |
| Only fonts, purple and gradient text | `minimal` | The three best-known habits. | 3 |
| A magazine or publication | `editorial` | Allows a cream background. | 23 |
| A developer tool or its docs | `devtool` | Allows dark pages and monospace headings. | 23 |

If a single rule doesn’t suit your site, tell the command line in a file called `.sloprc.json`, and say why. The rule stops costing points, and your reason is printed with every result.

```json
{
  "waivers": {
    "faq_accordion": "Our support team asked for it"
  }
}
```

## Your own design rules

A [DESIGN.md](https://github.com/google-labs-code/design.md) is a file that lists your fonts, colors, corners and spacing, in an open format from Google Labs. A `tokens.json` in the W3C format works too.

It changes two things. Whatever you declared stops costing points: fonts, purple, dark pages, cream backgrounds, monospace headings and corner sizes. And the page gets a second result, which shows where it strays from your own rules.

```bash
# Draft one from a page you like, then edit it
npx slop-detect https://your-site.com --init-design-md > DESIGN.md

# Compare the page with it, and fail when they drift apart
npx slop-detect https://your-site.com --design-md ./DESIGN.md --fail-on drift
```

| What we compare | Id | Points |
| --- | --- | --- |
| Every font on the page is one you declared | `fonts.declared` | 25 |
| Button colors come from your palette | `colors.cta` | 20 |
| The page background comes from your palette | `colors.surface` | 10 |
| Heading colors come from your palette | `colors.headings` | 10 |
| Rounded corners use your sizes, give or take 2 pixels | `radii.scale` | 10 |
| Gaps and padding use your steps, give or take 1 pixel | `spacing.scale` | 10 |
| Text sizes come from your scale, give or take half a pixel | `typography.scale` | 10 |
| Font, size, weight and line height together match one of your text styles | `typography.styles` | 5 |
| Your declared text and background pairs reach a contrast of 4.5 to 1 | `contrast.componentPairs` | Reported only |

The result is the share of points the page earns. 80 or more is Aligned, 50 to 79 is Drifting, and below 50 is Off-system. Anything your file doesn’t mention is left out.

## AI readability

Assistants such as ChatGPT, Claude and Perplexity can only quote a page they can fetch. This check, called AEO in the API, asks for your page the way they do, without running its scripts, and looks at what comes back.

Required rules hold 85 of the 100 points, recommended ones 15. A result of 80 or more is Eligible, 50 to 79 is Partially Eligible, and below 50 is Restricted.

| What should be true | Id | Kind | Points |
| --- | --- | --- | --- |
| The page opens. Page is reachable over HTTP (HTML 2xx) | `html.reachable` | Required | 10 |
| Your firewall lets automated visitors in. Edge/WAF allows automated retrieval without challenge or block | `edge.access` | Required | 20 |
| robots.txt lets AI search crawlers in. robots.txt permits AI search & citation crawlers (RFC 9309) | `robots.searchAllowed` | Required | 20 |
| The page isn’t hidden from search engines. Page is indexable (no global noindex directive) | `html.indexable` | Required | 12 |
| Google, Bing and Apple may quote it. Snippet & preview controls permit quoting across Google, Bing, and Apple | `ai.previewControls` | Required | 8 |
| The text is there before any script runs. Server-rendered HTML contains primary page prose without JS | `html.serverTextCoverage` | Required | 15 |
| There is a Markdown version. Validated Markdown twin served via negotiation or .md route | `md.twin` | Recommended | 6 |
| The page links to its Markdown version. HTML advertises a valid Markdown twin (Link rel=alternate) | `html.linkAlternate` | Recommended | 3 |
| The site has a valid llms.txt. Valid /llms.txt published at site root (H1 + links, non-HTML) | `site.llmsTxt` | Recommended | 2 |
| Caches keep the two versions apart. Negotiated responses send Vary: Accept | `html.vary` | Recommended | 4 |
| It has no hidden instructions for AI. No prompt injection, hidden instructions, or AI manipulation links | `ai.manipulation` | Reported only | 0 |
| Buttons and fields have names, and nothing covers them. Interactive controls have accessible names and no blocking overlays | `agent.operability` | Reported only | 0 |
| Agents can find the files you made for them. Agent discovery endpoints (ARD, Agentmap, A2A agent-card, WebMCP) | `agent.discovery` | Reported only | 0 |
| The site says how AI may use it. Machine-readable AI usage preferences (AIPREF Content-Usage, Content-Signal, TDMRep) | `ai.usagePolicy` | Reported only | 0 |
| The publication dates agree with each other. Publication and modification dates are valid and consistent across signals | `content.dates` | Reported only | 0 |
| Structured data is valid and matches the page. JSON-LD structured data parses cleanly and matches visible text | `jsonld.hygiene` | Reported only | 0 |

We are eating our own cooking here. This site has an [llms.txt](https://slop-detect.com/llms.txt), lets AI crawlers in, and offers this page as [Markdown](https://slop-detect.com/docs.md).

## Terminal

The command opens the page in a browser on your own machine, so it works on localhost too. It downloads that browser the first time, about 150 MB.

```bash
# Nothing to install
npx slop-detect https://your-site.com

# Or keep it around
npm install --global slop-detect
```

| Command | What it does |
| --- | --- |
| `slop-detect <url>` | Scan one page, or several |
| `slop-detect verify <url or folder>` | Check the site you are working on, and compare it with `.slop/baseline.json` when there is one |
| `slop-detect init` | Set up the agent tools, hooks and CI in a project |
| `slop-detect doctor` | Find out why a scan won’t start |
| `slop-detect rules` | List every rule with its ID and points |
| `slop-detect diff <a> <b>` | Compare two saved scans |

| Add | To |
| --- | --- |
| `--verbose` | Show where each finding is and how to fix it |
| `--fix` | Print a prompt for your coding tool |
| `--axes all` | Check the writing and the usability basics too |
| `--aeo` | Check AI readability too |
| `--design-md <file or url>` | Compare the page with a DESIGN.md. `auto` finds the one on the site |
| `--preset <name>` | Use a smaller set of rules |
| `--skip <ids>` | Leave out rules by their id |
| `--format <name>` | Write `json`, `agent`, `github`, `gitlab`, `junit` or `sarif` |
| `--fail-on <tier>` | Fail at `mild`, `heavy` or `drift` |
| `--fail-under <grade or number>` | Fail when the page does worse than this |
| `--save-baseline <file>` | Keep this scan to compare the next one with |
| `--compare-to <file>` | Compare with a saved scan. Add `--fail-on-regression` to fail when it got worse |
| `--remote` | Scan from our server, without a browser on your machine |

### When it runs in a script

The exit code says how it went. With the writing check on, a limit looks at both scores together: the higher one, plus 6 points when neither is Clean.

| Exit code | Meaning |
| --- | --- |
| `0` | The scan ran, and the page is within the limits you set |
| `1` | The page is over a limit |
| `2` | The scan could not run. This is not a clean result |

## Pull requests

A GitHub Action scans the page, comments on the pull request and fails the check when the page is over your limit. Leave the limit out to get only the comment.

```yaml
# .github/workflows/slop.yml
name: Slop check
on: pull_request
permissions:
  pull-requests: write # to post the comment
jobs:
  slop:
    runs-on: ubuntu-latest
    steps:
      - uses: ravidsrk/slop-detect@v0.9.2
        with:
          url: https://preview.your-site.com
          fail-on: heavy
```

| Input | What it does |
| --- | --- |
| `url` | The page to scan, usually the preview of the pull request |
| `mode: local` | Scan the files your build made, with `static-dir: ./dist` instead of `url` |
| `fail-on` | Fail at `mild`, `heavy` or `drift` |
| `fail-under` | Fail when the page does worse than a grade such as `B`, or a number such as `15` |
| `baseline-url` | The live page. With `fail-on-regression: true`, only getting worse fails |
| `axes, aeo, design-md` | Run the other checks too: set them to `all`, `true` and `auto` |
| `share, comment` | Set to `false` for no public result page, or no comment |
| `upload-sarif` | Show the findings under code scanning |

Take the address from your own hosting setup, never from the text of a pull request, and don’t use `mode: local` with `pull_request_target`: that would run someone else’s code with your token. [All inputs and outputs](https://github.com/ravidsrk/slop-detect/blob/main/packages/action/README.md) are in the README of `ravidsrk/slop-detect/packages/action`.

## Coding agents

Add this to Claude Code, Cursor or Windsurf, and your agent can check its own work before it tells you it is done. It runs on your machine and can open localhost.

```json
{
  "mcpServers": {
    "slop-detect": {
      "command": "npx",
      "args": ["-y", "-p", "slop-detect", "-p", "slop-detect-mcp", "slop-detect-mcp", "--local"]
    }
  }
}
```

It has 7 tools:

| Tool | What your agent can do |
| --- | --- |
| `scan_page` | Scan a page: the score, what was found and where |
| `check_aeo` | Find out whether search engines and AI assistants can read a page |
| `check_design_system` | Compare a page with its DESIGN.md |
| `fix_prompt` | Get the fix for every finding, as one prompt |
| `lint_design_md` | Check a DESIGN.md for broken references and unreadable color pairs |
| `diff_design_md` | List what changed between two versions of a DESIGN.md |
| `extract_design_system` | Draft a DESIGN.md from a live page |

A tool that asks for a server address, such as claude.ai, ChatGPT, v0 or Lovable, can use `https://slop-detect.com/mcp`. It has the same tools but only sees public pages.

## HTTP API

Send a URL and get the score, the grade and every finding. No key needed. With `"share": false` nothing is saved.

```bash
curl -X POST https://slop-detect.com/api/scan \
  -H 'content-type: application/json' \
  -d '{"url": "https://your-site.com", "axes": ["design", "copy"]}'
```

```json
{
  "score": 41,
  "tier": "Heavy",
  "grade": "F",
  "patterns": [
    {
      "id": "gradient_text",
      "name": "Gradient text",
      "found": "One piece of text is filled with a gradient.",
      "weight": 6,
      "triggered": true,
      "locations": [{ "selector": "span.grad" }]
    }
  ],
  "definitionsVersion": "2026.11",
  "resultUrl": "https://slop-detect.com/r/ab12cd34"
}
```

| Address | What it does |
| --- | --- |
| `POST /api/scan` | Scan a page. It also takes `axes`, `preset`, `designMd` and `share` |
| `POST /api/aeo` | Check whether search engines and AI assistants can read a page |
| `POST /api/fix-prompt` | Turn a result, or a URL, into a prompt for a coding tool |
| `GET /api/patterns` | Every rule with its points and status |
| `GET /api/health` | Whether the service is up |
| `GET /?mode=agent` | What the service can do, for programs |

Every field is described in the [OpenAPI file](https://slop-detect.com/openapi.json).

| Who is asking | Scans |
| --- | --- |
| No key, on this site | 6/min |
| No key, from a script | 3/min |
| A free key | 10/min |
| A pro key | 60/min |
| An unlimited key | No limit |

| Status | What went wrong |
| --- | --- |
| `400` | The address is missing or not valid |
| `422` | The page did not open, blocked us or was almost empty. `hint` says what to try |
| `429` | Too many scans. Wait a minute, or use a key |
| `500` | Something broke on our side. Try again in a minute |
| `503` | Scanning is paused or at capacity. Try again later |

Send a key as `X-API-Key` or `Authorization: Bearer`. To get one, [open an issue on GitHub](https://github.com/ravidsrk/slop-detect/issues).

### The engine on its own

`slop-detect-core` holds the rules and the scoring. You bring the browser.

```javascript
import { chromium } from 'playwright';
import { assembleScanResult, buildPageEvaluateScript } from 'slop-detect-core';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto('https://your-site.com');

const raw = await page.evaluate(buildPageEvaluateScript());
const result = assembleScanResult(raw, { url: page.url() });
console.log(result.score, result.grade);
await browser.close();
```

## Watch a domain

The next change can bring a habit back. [Leave a domain and an email address](https://slop-detect.com/#monitor) and we keep its current score as the baseline. When monitoring launches, we scan the page every day and write to you when it gets worse. Nothing is sent until you confirm the address.

With `list: true` your site also appears in the public [directory](https://slop-detect.com/directory), with a link to it.

| Address | What it does |
| --- | --- |
| `POST /api/watch` | Watch a domain. Send `domain` and `email`, and `system: true` to include its DESIGN.md |
| `GET /api/watch?domain=` | Its baseline, its latest score and its history |
| `GET /api/watch/confirm` | The link in the confirmation email |
| `GET /api/watch/unsubscribe` | The link that stops the emails |
| `POST /api/dashboard/link` | Email a sign-in link for the dashboard |
| `GET /api/sites` | The sites whose owners listed them in the directory |
| `GET /api/stats` | Totals over all scans |
| `GET /api/me/export` | Everything we keep about you, as JSON |
| `POST /api/me/erase` | Delete it |
