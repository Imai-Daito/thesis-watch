# Judging evidence and release checklist

The [official rules](https://forgehacks-december-2026.devpost.com/rules) and [overview](https://forgehacks-december-2026.devpost.com/) were rechecked on 2026-12-26 UTC. The rules allow AI coding tools, require substantial event-period work, and state that all five judging criteria are weighted equally. Open Innovation welcomes meaningful AI projects. Submission needs a public demo video of no more than three minutes and a GitHub repository that is public or shared privately with organizers; incomplete submissions without the video or code are ineligible. Screenshots and a deployment link are recommended. The deadline shown by Devpost is Dec 27, 2026 at 12:00 PM ET (Dec 28 at 02:00 JST).

The overview also lists a separate Best Prelint Catch prize with its own entry steps: use Prelint on pull requests, capture its biggest caught bug or drift, and post the screenshot on X or LinkedIn tagging Prelint by the deadline. This is separate from the standard Open Innovation submission requirements.

## ForgeHacks judging criteria

| Equally weighted criterion | Thesis Watch evidence | Evidence and boundary |
| --- | --- | --- |
| Social and practical value | Helps student analysts write a falsifiable claim, preserve the reason and compare it with the next filing. | The workflow is implemented. No learner study or behavior-change result has been measured; see [evaluation](evaluation.md). |
| Technical and AI use | SEC filing snapshots and provenance; deterministic scoring; Responses API review with explicit stance labels, strict evidence IDs, prompt isolation, timeout, quotas, model/snapshot-aware cache and request deduplication. A separately labeled Codex GPT-6 recorded example is restricted to the exact default thesis. | Fixture and mocked HTTP integration tests cover these contracts. Four successful `gpt-6-luna` smoke requests include one with the exact current default rationale. That response left numeric passage evidence empty, classified the reason as mixed, and cited the flat-orders passage in support and increased incentives against it. This does not measure model quality; no independent evaluator or blinded review has been completed. The fixed recorded response is not a live app-provider call. |
| Originality | The next filing is hidden behind a server-side lock. After reveal, the numeric outcome is scored separately from the saved reasoning and conflicting evidence. | The reveal API returns the later snapshot only after a session-owned attempt is locked. The repository contains the later source, so this is not a secure blind trial. |
| Completeness | Guest read → forecast → immutable lock → reveal → arithmetic → source passages → revised attempt and history. Responsive layout and accessible keyboard focus. | The earlier local Node API suite passed 21/21 and desktop/mobile browser QA is recorded in [evaluation](evaluation.md). A Cloudflare Worker with D1 is deployed to an owner-only preview; its public access and live request path are not yet approved or verified. |
| Presentation and explanation | A 1:46 English voiceover demo shows a forecast meeting its threshold while the filing contradicts part of its rationale. | The video file is recorded locally but has not been uploaded. The public GitHub repository exists; a public app URL and video URL remain to be added to Devpost. |

## Engineering capability map

This table records the external-service, configuration and resource-control work completed in the Codex build.

| Area | Implemented | Verification or remaining limit |
| --- | --- | --- |
| External services | SEC archive import/cache helper; server-side OpenAI Responses integration. | Both bundled 10-Q sources were retrieved and cached through the SEC importer. A live model response was verified through the app; no independent model-quality estimate was made. |
| App configuration | Environment-based local server, provider switch/model/key, SEC contact User-Agent, Cloudflare Worker environment and D1 migrations. | The Worker has a D1 binding with attempts, quota and analysis-cache tables. The private Site now has the live-AI switch, model and server-side secret configured; no production model request has been made yet. Local persistence remains a single-process append-only file. |
| Resource optimization | Bounded excerpts and output tokens, session-scoped cache, per-session/global quotas, timeout, kill switch, no paid model call on page load. | Limits are code-configured and fixture-tested. Exact token use and provider spend were not inspected; the integration review was explicitly requested after reveal. |

## Release checklist for the owner

Keep credentials in the host’s server-side secret manager; do not put keys in source control or the browser.

Before submitting, verify current-student eligibility, the minimum age rule, and guardian permission if the participant is under 18. Solo entry is allowed; list every team member on Devpost.

1. The private Site has `OPENAI_API_KEY` stored as a secret, `OPENAI_MODEL=gpt-6-luna` and `THESIS_AI_ENABLED=true`. Set or review the provider spending limit before anyone uses live review. Local live integration passed four smoke requests; this is not proof of production billing or model quality.
2. Confirm that the Cloudflare Site should be publicly accessible. The current deployment is owner-only; D1 has the attempts, quota and analysis-cache tables.
3. After public access is approved, verify the health route, HTTPS session cookie, persistent lock/reveal, SEC links, no console errors, keyboard flow and mobile layout in a logged-out browser.
4. Upload the recorded 106-second voiceover demo to YouTube with public visibility, then add its URL to Devpost.
5. The GitHub source repository is public. Verify a logged-out viewer can read it and run the documented setup.
6. Complete and submit the Devpost form for Open Innovation, verify the project link and track, then save the submission receipt.

## Build evidence

- Implementation work began on 2026-12-23 UTC, during the build window. The planning document predates the app and is identified in the README.
- `npm test`: 21 passed, 0 failed, including the mocked provider HTTP integration (local HTTP integration tests require permission to bind to loopback).
- `npm run typecheck`: passed earlier. `npm run build:worker`: passed after the Worker migration and produces a 290 KB Worker bundle with the React client embedded. The Site deployment provisioned D1 and all three tables; no Worker errors were logged. Public request/browser QA remains unverified because the deployed Site is owner-only.
- Case and provenance JSON parsed successfully.
- Browser manual QA: desktop 1326 px and the final React/TypeScript build at 390 px; no horizontal overflow; Tab focus visible; the immutable thesis card remained visible beside the historical filing after reveal and reload; switching a revised forecast to revenue updated the chart, unit, definition and baseline together. Switching metrics cleared the untouched sample rationale, while an entered rationale remained intact. Three Chrome listener-channel errors appeared during an earlier reload pass; their source was not verified and they did not prevent saved attempts from returning.
- One desktop screenshot is included at `docs/thesis-watch-desktop.png` (1360 × 1416, upper portion of the revealed replay page). The mobile layout was tested at 390 px; there is no saved mobile screenshot.
- The final browser flow locked the current exact-default rationale, revealed a **Met** score of −3.1873 pp, requested one live review, revised the thesis to revenue growth ≥ −5.0%, and revealed a **Missed** score of −7.1493%. Both attempts survived reload. The current live response gave insufficient evidence for the numeric passages and mixed evidence for the reason, with the flat-orders and increased-incentives citations resolving to the supplied Q3 filing. Earlier integration work had five successful and five unsuccessful provider attempts while identifying a retired model, increasing the output budget and tightening metric evidence instructions. Exact provider billing was not inspected. The separately labeled recorded example is not a provider API call. No host billing account was inspected.
