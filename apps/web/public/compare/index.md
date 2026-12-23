# Compare two pages

> Give Slop Detector two addresses. It opens both pages in a real browser, marks the
> template habits each one repeats, and puts them on one scale from 0 to 100. Lower is
> better. The form is at https://slop-detect.com/compare

A finished comparison has its own link, https://slop-detect.com/compare/<scan>/<scan>, made from the ids of
two scan results (the last part of https://slop-detect.com/r/<scan>). Like those results it is kept for 90
days. Two scans of the same page show what changed between them.

From a terminal, scan each page and read the two scores:

```bash
npx slop-detect https://your-site.com
npx slop-detect https://competitor.com
```

## How it differs from other tools

People often take Slop Detector for an AI detector. It answers a different question.

|  | Slop Detector | AI detectors | Lighthouse and axe |
| --- | --- | --- | --- |
| The question it answers | Does this page look like every other template? | Did a model make this? | Is this page fast, accessible and easy to find? |
| What comes back | Points for each habit, added up to a score from 0 to 100 | A probability | Scores and a list of failed checks |
| Same page, same answer | Yes. When a rule changes, the version number does too | Until the model is trained again | Mostly. Speed varies from run to run |
| Rules you can read | Every rule and its points | None | Every check is documented |
| Can AI crawlers read the page? | Tells you, as a separate check | Does not look | Partly, with its search checks |
| Price | Free, open source (MIT) | Often paid, usually closed | Free, open source |

### What fixed rules are good for

You can fail a build on the score (`--fail-on heavy`) and know the bar stays where it is.
You can compare this year's page with last year's. And you can argue with any point,
because it names the rule that put it there.

A high score says that a page repeats many habits of ready-made templates. Who or what made
it stays an open question.

### Where the rules come from

The first ones come from [Adrian Krebs](https://www.adriankrebs.ch/blog/design-slop/), who checked
1,590 Show HN pages for 16 such patterns in April 2026, and from
[Meng To's notes](https://x.com/MengTo/status/2058893181740359863) on template
design. We have added to them since. The points are our own judgment and still an
[uncalibrated beta](https://github.com/ravidsrk/slop-detect/blob/main/CALIBRATION.md).
Every rule, with its weight: https://slop-detect.com/api/patterns

## Try it

- Web: https://slop-detect.com/compare
- Terminal: `npx slop-detect <url>`
- Coding agents: `slop-detect-mcp`
- API: https://slop-detect.com/openapi.json
- Source: https://github.com/ravidsrk/slop-detect
