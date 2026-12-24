---
specVersion: "alpha"
name: "slop-detect.com"
colors:
  # Paper, the well sunk into it, and the sheet lying on it
  paper: "#F4F5F2"
  well: "#EEF0EB"
  sheet: "#FBFBF9"
  white: "#FFFFFF"
  # Words and lines on paper, strongest first
  ink: "#181815"
  inkSecond: "#3A3B33"
  inkThird: "#46473F"
  inkQuiet: "#565750"
  line: "#DBDDD6"
  lineControl: "#C9CBC3"
  barEmpty: "#D3D5CC"
  # The green table a page lies on while we look at it
  table: "#0C3B22"
  tableText: "#BAD6C4"
  tableTextQuiet: "#A8C8B3"
  # The dark band: footer, code, sign-up
  band: "#16170F"
  bandWell: "#0F0F0B"
  bandRaised: "#28291F"
  bandLine: "#3A3B30"
  bandText: "#C9CABF"
  bandTextQuiet: "#B6B7AC"
  bandTextFaint: "#9A9B8E"
  # The three results. Fill, word, fill on dark ground
  clean: "#1FA85E"
  cleanWord: "#0E6B3A"
  cleanOnDark: "#3FBE7A"
  cleanWash: "#E6F9EE"
  onClean: "#0A2A18"
  mild: "#D89A2E"
  mildWord: "#78520A"
  onMild: "#3A2705"
  heavy: "#C9402E"
  heavyWord: "#A83223"
  heavyOnDark: "#E05A47"
  heavyPressed: "#8E2A1D"
  errorOnDark: "#FFD8D2"
  noScore: "#6E6F63"
  # Accents in code
  codeString: "#E5B05A"
  codeKey: "#7FB5E6"
  codeKeyword: "#C77DBB"
  # Greys for the outline we draw of a scanned page, darkest first
  outline1: "#23241C"
  outline2: "#33342B"
  outline3: "#4A4B41"
  outline4: "#64655A"
  outline5: "#808175"
  outline6: "#9C9D91"
  outline7: "#B7B8AD"
  outline8: "#D0D1C8"
  outline9: "#E6E7E0"
typography:
  display: "Newsreader"
  body: "Libre Franklin"
  mono: "JetBrains Mono"
rounded:
  mark: "2px"
  bar: "3px"
  picture: "4px"
  small: "5px"
  control: "6px"
  block: "8px"
  card: "10px"
spacing:
  s2: "2px"
  s4: "4px"
  s6: "6px"
  s8: "8px"
  s10: "10px"
  s12: "12px"
  s14: "14px"
  s16: "16px"
  s18: "18px"
  s20: "20px"
  s22: "22px"
  s24: "24px"
  s28: "28px"
  s32: "32px"
  s36: "36px"
  s40: "40px"
  s44: "44px"
  s48: "48px"
  s56: "56px"
  s64: "64px"
  s72: "72px"
  s84: "84px"
  s112: "112px"
shadows:
  badge: "0 1px 2px rgba(0,0,0,0.1)"
---

# The design of slop-detect.com

This is the design system of [slop-detect.com](https://slop-detect.com), in the form we ask other
sites to publish theirs. Our own pages are scanned against it, and a test fails when a color or a
corner turns up in the styles that is not listed above.

## Overview

A page lies on a green table and somebody marks it up with a red pen. That is the picture behind
the whole site. Paper and ink everywhere else, so the page under inspection is the loudest thing in
view.

Two devices carry it. Use them before you invent a third.

1. **The marked-up page.** The real page, on the table, with red corner brackets around what a scan
   found and the plain name of the habit on a red tag. A tag stands next to its mark, is never cut
   off, and covers neither another tag nor the headline of the page; a mark can go without a name
   for that. When the picture is small the names get smaller, and on a phone the number of the
   finding stands in for the name. Red corners never stand around nothing: what was hidden during
   the scan is named in words. When there is nothing to mark, the same four corners stand empty,
   in white, or in green if that is good news.
2. **The scale.** One bar from 0 to 100 with a pin at the score. It is drawn the same way for a
   result, a histogram, a comparison and a share card, so a visitor learns it once.

## Colors

Mostly paper and ink. Color is information: green, amber and red stand for a result and nothing
else, and there is always a word next to them. The one large area of color is the table.

| Role | Color | Used for |
| --- | --- | --- |
| Paper | `#F4F5F2` | The page. An off-white on the cool side |
| Sheet, well | `#FBFBF9`, `#EEF0EB` | Input fields and menus, and a row under the pointer |
| Ink | `#181815` | Headings, main buttons, the rule above a section |
| Second to quiet ink | `#3A3B33`, `#46473F`, `#565750` | Body text, then notes, then captions |
| Lines | `#DBDDD6`, `#C9CBC3` | Between rows, and around controls |
| Table | `#0C3B22` | What a page lies on. Text on it is `#BAD6C4` |
| Band | `#16170F` | Footer, code and the sign-up card |
| Clean, mild, heavy | `#1FA85E`, `#D89A2E`, `#C9402E` | Fills: bars, badges, brackets |
| The same as words | `#0E6B3A`, `#78520A`, `#A83223` | Tier names, grades and red tags |

- Text reaches 4.5:1 on whatever is behind it. The three fills do not, which is why each has a
  darker twin for words.
- Green also shows what you are about to press: the hover of a main button, the focus ring.
- No purple. A purple button is one of the habits we count.

## Typography

Three faces with one job each.

- **Newsreader**, weight 500: headings and scores. Page titles run from 34 to 62px, section
  headings from 28 to 40px, with tracking around `-0.02em`.
- **Libre Franklin**, weights 400 to 700: everything people read or press. Body text is 16 or 17px,
  a lead 18px, notes 14 or 15px. Nothing goes below 12px.
- **JetBrains Mono**: what a machine wrote or will read, so code, selectors, addresses and our own
  name. It is not a label style. Inside a sentence it is set at 0.9em.

Labels are written like sentences, without capitals or wide tracking. Numbers in a column use
tabular figures.

## Layout

- One column of 1200px, side padding included, so the nav, the content and the footer share a left
  edge. The padding is 32px, and 20px on phones.
- A main page opens with the split: words on paper to the left, the table to the right, running to
  the edge of the screen. It stacks below 900px.
- The top bar stays one line. Its links fold into a menu below 900px, and below 1100px where the
  bar also holds a scan box.
- Sections are 64 to 112px apart. A long page puts a 1.5px ink rule where a part begins.
- A list is rows with a 1px line between them, not a grid of cards.
- Every page ends with a next step, usually the scan box.

## Shape and depth

- Flat. The badge has a shadow, because it has to hold up on somebody else's background. Nothing
  else does.
- Corners: 2px on marks and tags, 3px on bars, 4px on pictures, 6px on buttons and fields, 8px on
  the scan box and code, 10px on the sign-up card. No pills.

## Components

- **Scan box.** An address field and an ink button in one outline. It is the main action of the
  site and looks the same wherever it stands.
- **Buttons.** Ink for the one main action, an outline for the rest. Green only on the dark band.
  They say what happens: "Scan", "Copy fix prompt", "Stop watching".
- **Finding.** The habit's plain name, what we measured, why it reads as a template and what to do
  instead, all visible without a click. The rule ID comes last, in mono.
- **Message.** The page for "not found", "nothing yet" and "did not work": what happened, why, and
  the way on.
- **Code.** On the dark band with a copy button that never covers the code.

## Voice

Plain, dry and specific. Name the thing we measured and leave out praise and blame. A score
describes the page, never the people behind it or the tool they used.

## Do's and don'ts

- Do show the real page, the real score and the real file.
- Do leave a section empty when there is nothing to put in it, and say so.
- Do give every error a reason and a way on.
- Do not use `gradient_text` or `gradient_backgrounds`.
- Do not use `purple_accent`.
- Do not use `glassmorphism` or `colored_glows`.
- Do not use `icon_card_grid` or `stat_banner` to fill a section.
- Do not use `all_caps_labels`, or mono as a label style.
