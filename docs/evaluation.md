# Evaluation and verification

## Automated checks

Run with Node.js 26.9.0 in this workspace:

```text
npm test
```

The suite covers threshold equality and both inequality directions; negative margin; zero denominators; a display-rounding edge; wrong fiscal quarters; year-to-date data; missing facts; conflicting units and segment scopes; the SEC case arithmetic; neutral model evidence IDs and prompt-injection handling; provider timeout behavior; initial future-data isolation; idempotent locking; session ownership; score stability on repeated reveal; lock and AI quotas; disabled-provider behavior; revision-note requirements; and persisted attempts after a server restart. A mocked provider HTTP integration also rejects forged evidence IDs and invalid stance values, keeps injected user text inside structured input, checks exact-thesis cache hits and changed-rationale misses, returns graceful errors for provider failure and timeout, and verifies that five live-path requests exhaust the session quota without calling a real provider.

Final recorded result before the Cloudflare Worker migration: **21 tests passed, 0 failed**. These automated tests use local fixtures and mocked provider responses. Separate live smoke runs are described below; they do not measure model accuracy, external data import, the migrated Worker request path, public deployment, or user impact.

The strict TypeScript check (`npm run typecheck`) and production client build (`npm run build`) passed before the Worker migration. The Worker build (`npm run build:worker`) now bundles the React client and server into `dist/server/index.js`; the Node API remains available for local development. The private Site deployment created D1 tables, but a public browser request flow has not been verified.

## Labeled evidence set

Labels below were authored before any model evaluation. They are expected labels for a future evaluation, with the SEC document and passage rationale recorded here. The first three live sample-thesis checks used earlier rationale wording; a fourth check used the current exact-default rationale. These were integration smoke tests, not a comparison against this six-claim set.

| ID | Claim | Expected label | Source justification |
| --- | --- | --- | --- |
| C1 | “Net sales order count was roughly stable in Q3 FY25.” | Supports | Q3 10-Q MD&A says 23,071 orders were essentially flat; SEC filing, MD&A Key Results, same-quarter section. |
| C2 | “Homebuilding pre-tax margin decline narrowed to no worse than 2 pp.” | Contradicts | Segment pre-tax margins computed from Note B fell from 17.0124% to 13.8251%, a 3.1873 pp decline. |
| C3 | “Higher incentives protected the home-sales margin.” | Contradicts | Q3 10-Q MD&A states home-sales gross margin decreased as sales incentives increased. The passage supports a pressure mechanism, not a complete causal estimate. |
| C4 | “The full 220 bp home-sales gross-margin decline was caused by incentives.” | Insufficient evidence | The filing says the decline was primarily due to average home costs increasing and average selling price decreasing, while separately noting higher incentives. It does not quantify each driver’s contribution. |
| C5 | “The company’s consolidated revenue grew in Q3 FY25.” | Contradicts | Consolidated statements show $9,225.7M in Q3 FY25 versus $9,965.7M in Q3 FY24. |
| C6 | “Flat order count proves the next quarter’s margin will recover.” | Insufficient evidence | Flat Q3 order count and the reported margin decline coexist. One quarter’s orders do not establish a future causal relationship. |

The model-ready set contains six self-authored claims across support, contradiction and insufficient evidence. It is not an independent or blinded evaluation set.

## Actual model measurements

| Measure | Actual | Denominator | Result |
| --- | ---: | ---: | --- |
| Live integration smoke runs | 4 | 3 earlier sample-thesis requests plus 1 request with the current exact-default rationale | All four lock, reveal and `gpt-6-luna` reviews succeeded across two prompt versions; the latest run verified the explicit-stance schema and current rationale. |
| Recorded model examples | 1 | 1 exact default thesis | Codex GPT-6 generated the fixed example in this development session. It is labeled non-live and cannot be served for changed claims or rationales. |
| Recorded evidence IDs recognized by the snapshot validator | 2 | 2 cited IDs | Both IDs resolve to exact Q3 passages. This checks ID membership, not semantic entailment. |
| Live evidence reference validity | 8 | 8 returned evidence-ID assignments across four runs | All returned IDs resolved to one of the two supplied Q3 filing passages. No passage was assigned to the numeric metric because neither directly states that same measure. The current response assigned flat orders to support and increased incentives to counter the stated reason. |
| Current-schema explicit stance fields | 2 | 2 live v4-schema outputs | Both returned insufficient evidence for the numeric passages and mixed evidence for the stated reason. The two earlier v3-schema outputs did not include explicit stance fields. |
| Live stance agreement | N/A | 2 explicit-stance outputs | No independent rater scored the outputs, so agreement is not estimated. |

Automated schema-contract tests let the model classify each neutral passage independently for the numeric claim and the rationale. They reject unknown IDs and duplicates within a group. Those fixture checks show validator behavior only; they are not model quality measurements. The recorded example was reviewed against the exact source excerpts. It identifies the sample thesis as a deliberate disagreement with the Q2 incentive outlook, then states that the Q3 incentives passage contradicts the easing premise while declining to attribute the entire segment-margin change to incentives. No independent reviewer has assessed it.

## Manual product QA status

The HTTP integration tests exercised a guest session, lock, reveal, result calculation, repeated reveal, separate session, disabled AI state, exact-match recorded example, rejection of a nonmatching recorded example, revision note, rate limit and restart persistence. The mocked provider HTTP integration exercises a valid analysis response, score invariance, injection isolation, forged evidence rejection, exact cache hit, changed-rationale cache miss, timeout degradation and the five-call session quota without real provider requests. On 2026-12-26 the production React build was tested in a fresh browser session: the default `≤ −3.0 pp` claim scored **Met** at **−3.1873 pp**; the live `gpt-6-luna` review reported **Insufficient evidence** for the numeric passages and **Mixed evidence** for the stated reason; a revised revenue-growth claim scored **Missed** at **−7.1493%**; and both attempts remained visible after reload. The first result showed FY24 Q3 baseline and FY25 Q3 actual margin values, both filing links and the immutable original thesis. The second showed the matching revenue values and saved revision note. The AI left metric evidence empty because the passages do not directly report the claimed metric, while both rationale references resolved to supplied passage IDs. At the 390 px mobile viewport, the initial page, revealed result, arithmetic disclosure, explicit stance cards and revised claim were inspected; `documentWidth` remained 390 px with no horizontal overflow, the evidence section labels fit, both attempts returned after reload, and the filing links remained in the result. Three Chrome listener channel errors appeared during an earlier reload pass; their source was not verified and they did not prevent the saved attempts from returning. The first Tab stop had a visible 2 px focus outline. The SEC importer successfully retrieved both official Q2 and Q3 10-Q documents into the ignored local cache using the configured contact User-Agent. The cache is a source archive, not an automatic parser or update to the hand-checked compact snapshots.

The desktop screenshot at `docs/thesis-watch-desktop.png` is a 1360 × 1416 capture of the upper portion of the revealed D.R. Horton replay page. The mobile layout was inspected at 390 px; no separate mobile screenshot is included.

### Final source and interface cross-check

On 2026-12-26, the official [Q2 FY25 10-Q](https://www.sec.gov/Archives/edgar/data/882184/000088218425000024/dhi-20250331.htm) and [Q3 FY25 10-Q](https://www.sec.gov/Archives/edgar/data/882184/000088218425000040/dhi-20250630.htm) were rechecked. Note B and the Homebuilding margin analysis support the stored one-decimal segment revenue and pre-tax income amounts. The Q3 MD&A reports 23,071 versus 23,001 net sales orders, attributes lower order value to a 4% lower average selling price, and says volume increased slightly. In the final browser pass, the current exact-default rationale locked and scored **Met** at **−3.1873 pp**. One live `gpt-6-luna` request then returned **Insufficient evidence** for the numeric claim and **Mixed evidence** for the rationale, cited flat orders in support and increased incentives against the rationale, and did not change the score. A revised revenue-growth claim of at least −5.0% scored **Missed** at **−7.1493%**; both attempts remained visible after reload. The current post-review health counters were one live call, zero cache hits and zero live errors. At the 390 px mobile viewport, the revealed result and replay history fit with no horizontal overflow; page console errors were zero. The SEC importer previously retrieved both official Q2 and Q3 10-Q documents into the ignored local cache using the configured contact User-Agent. The cache is a source archive, not an automatic parser or update to the hand-checked compact snapshots. The desktop screenshot is included at `docs/thesis-watch-desktop.png`; a separate mobile capture was not saved.
