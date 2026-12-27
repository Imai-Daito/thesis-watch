# Thesis Watch — Can the next filing prove you wrong?

**Track:** Open Innovation  
**Built by:** Daito Imai, solo  
**Elevator pitch:** Lock your thesis before the next SEC filing. Thesis Watch scores your forecast and tests your reasoning against evidence—revealing when the number is right but the rationale is wrong.

## About the project

### Inspiration

After earnings, it is easy to retell a thesis so that almost any outcome sounds like confirmation. I wanted to build a small research exercise that preserves what someone actually expected before the next report is revealed. The most useful result can be a forecast that meets its threshold while the reason behind it turns out to be incomplete.

### What it does

Thesis Watch is a practice tool for student investors, built around official D.R. Horton SEC filings. A guest reads the fiscal Q2 2025 filing, writes a measurable forecast and a reason, then locks the attempt. Only after the lock does the app reveal the Q3 2025 filing and score the number.

In the example, the forecast is that Homebuilding pre-tax margin will fall by at least 3.0 percentage points year over year. The app calculates a change of −3.1873 pp from reported segment income and revenue, before display rounding, so the numeric forecast is met. The rationale expects selling prices to soften and orders to stay flat, but also expects incentives to ease. The later filing reports essentially flat order volume, a 4% lower average selling price, and increased incentives as home-sales gross margin declined. The number can be right even when part of the explanation is wrong. These passages do not establish how much each factor caused the margin change.

### How AI is used

After the filing is revealed, the user can request an optional server-side OpenAI Responses API review. It receives the locked claim, the user’s reason, computed facts and a bounded set of neutral filing excerpts. Structured output assesses evidence for the numeric claim and the written reason separately, with citations restricted to known passage IDs. The model cannot change the deterministic score. If AI review is unavailable, the score and filing evidence remain usable.

### How I built it

I built the app with Codex during the event. The browser UI uses React and TypeScript. A Cloudflare Worker serves the filing snapshots, locks session-owned attempts, calculates scores and requests the optional AI review. Cloudflare D1 stores attempts, persistent quotas and cached reviews. The replay works without an account; old locked forecasts and written reasons are deleted after 30 days.

### Challenges and what we learned

The source table is titled “Homebuilding Operating Margin Analysis,” but the relevant measure is segment pre-tax income divided by segment revenue—not operating income margin. I kept the label precise and calculated the year-over-year change from the reported amounts before rounding. Another challenge was separating evidence about a numerical result from evidence about a person’s explanation. A passage can challenge one premise without proving a full causal story.

I learned that forecast scoring and explanation review need different standards: a number can be graded mechanically, while a rationale often remains uncertain. Preserving the original call makes that uncertainty visible instead of smoothing it away after the fact.

### Limitations

This is one historical replay for one issuer. The later filing snapshot is held back in the guest flow until a forecast is locked, but the snapshot is included in the source project, so this is an educational replay rather than a secure blind trial. This is an educational research exercise, not investment advice. I have not run a user study or independently measured learning outcomes.

### Sources

- [D.R. Horton Q2 FY25 Form 10-Q](https://www.sec.gov/Archives/edgar/data/882184/000088218425000024/dhi-20250331.htm)
- [D.R. Horton Q3 FY25 Form 10-Q](https://www.sec.gov/Archives/edgar/data/882184/000088218425000040/dhi-20250630.htm)

## Devpost fields to finish

**Built with:** Codex, React, TypeScript, Cloudflare Workers, Cloudflare D1, OpenAI Responses API, SEC EDGAR, Financial Literacy, Education

**Try it out links:** [Public source](https://github.com/Imai-Daito/thesis-watch). Add the live app URL after public Site access is approved.

**Video demo link:** Upload [`submission/media/thesis-watch-demo.mov`](media/thesis-watch-demo.mov) to the event’s video host, then paste the public video URL into Devpost. The local recording is 106 seconds with English voiceover.

**Image gallery:** Upload [`submission/media/thesis-watch-screen.png`](media/thesis-watch-screen.png). It is a 236 KB PNG, 1360 × 1416 pixels; it is under the 5 MB limit, though portrait rather than the recommended 3:2 ratio.
