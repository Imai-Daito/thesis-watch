# Thesis Watch — Can the next filing prove you wrong?

Thesis Watch is a historical filing replay for student analysts. Read a past quarter, state a measurable forecast and the reason behind it, lock the attempt, then reveal the next filing. The app grades the number with explicit arithmetic and separates that result from passages that support or challenge the explanation.

It is an educational research exercise, not investment advice and not a secure blind trial. The later snapshot is kept behind the server API until a session has locked a forecast; its source file is present in the repository.

![Desktop capture of the Thesis Watch D.R. Horton replay](docs/thesis-watch-desktop.png)

## Run locally

Requires Node.js 22.12 or newer.

```sh
npm ci
npm start
```

Open the URL printed by the server (default: [http://localhost:4173](http://localhost:4173)). The default route works without an account. Live AI review uses the server-side key in `.env.local`. Forecasts are stored in `.data/attempts.ndjson`, a private local append-only file. Use `THESIS_DATA_DIR` to move that folder.

The local run does not need an API key for scoring or source review. To enable live AI review in a fresh checkout, copy `.env.example` to `.env.local`, add your server-side `OPENAI_API_KEY`, and keep `.env.local` out of source control. The example file also documents the optional model and feature switch. If live analysis is unavailable, the numeric result and filing evidence still work.

For development, run `npm run dev:api` and `npm run dev` in separate terminals. Vite serves the React and TypeScript UI at port 5173 and proxies `/api` to the Node server at port 4173.

To verify the implementation:

```sh
npm test
npm run typecheck
npm run build
```

The tests use local fixtures and a loopback HTTP server. They do not call a paid model or the SEC. See [evaluation notes](docs/evaluation.md) for the exact results and limits.

## The demo case

The initial view uses D.R. Horton’s fiscal Q2 2025 Form 10-Q, filed April 23, 2025. The next snapshot is the fiscal Q3 2025 Form 10-Q, filed July 23, 2025. Each filing’s homebuilding segment values are compared with the same fiscal quarter one year earlier.

The app calls the forecast measure **Homebuilding pre-tax margin change**. D.R. Horton’s table is titled “Homebuilding Operating Margin Analysis,” but the value available here is segment income before income taxes divided by segment revenue, not a textbook operating-income margin. The UI and formulas preserve that distinction.

The worked forecast is `next-quarter margin change ≤ −3.0 pp`. From statement values, the later quarter changes from 17.0124% to 13.8251%, or **−3.1873 percentage points**, so the numeric forecast is met; the signed actual-minus-threshold gap is **−0.1873 pp**. The saved explanation knowingly takes the other side of management’s Q2 outlook that incentives may stay elevated or rise; the later filing says they increased. Those values are computed from USD-million amounts before display rounding.

## Evidence and provenance

Both snapshots were manually checked against SEC filing tables and MD&A. The stored amounts, accession numbers, filing dates, URLs, table locations, extraction notes, excerpt locations and calculation scope are in [`data/provenance.json`](data/provenance.json).

- Base filing: [D.R. Horton 10-Q for March 31, 2025](https://www.sec.gov/Archives/edgar/data/882184/000088218425000024/dhi-20250331.htm)
- Reveal filing: [D.R. Horton 10-Q for June 30, 2025](https://www.sec.gov/Archives/edgar/data/882184/000088218425000040/dhi-20250630.htm)

The app does not scrape SEC pages at page load. `npm run import:sec -- <SEC-archive-url>` provides a manual, server-side SEC archive downloader with an allowlisted host, required contact User-Agent, sequential backoff and a local cache. The shipped case itself is a hand-checked compact snapshot; the downloader was not used to generate it.

## Architecture

```mermaid
flowchart LR
  B[Browser: historical snapshot] -->|GET /api/case| A[Cloudflare Worker]
  B -->|POST lock: metric, threshold, reason| L[Session-bound immutable attempt]
  L -->|POST reveal after lock| R[Next filing snapshot]
  R --> S[Deterministic score + indexed passages]
  S --> B
  B -->|explicit post-reveal request| M[Optional OpenAI Responses API]
  M -->|schema-checked evidence IDs| B
  L --> F[Cloudflare D1]
```

The production Worker issues an anonymous `Secure`, `HttpOnly`, `SameSite=Lax` session cookie. Attempts are owned by that session and saved in D1; old attempts are deleted after 30 days. Idempotency keys prevent a retried lock from creating a second attempt. Scoring and evidence access remain available if the model is disabled or fails. The Node server remains available for local development and stores attempts under `.data/`.

### Scoring

- Revenue growth: `100 × (quarter revenue / prior-year same-quarter revenue − 1)`.
- Homebuilding pre-tax margin change: `100 × (current pre-tax income / current revenue − prior-year pre-tax income / prior-year revenue)` percentage points.
- Both inequalities include equality. Only machine-precision noise is tolerated in the comparison; values are not rounded before scoring.
- Missing facts, non-quarter/YTD data, a mismatched fiscal quarter, segment scope or units, and invalid denominators return **Cannot score**.

## AI role

After reveal, the user may explicitly request an optional AI review. If enabled, the server sends the locked claim, user rationale, calculated score, filing period and a small set of neutral filing passages to the OpenAI Responses API. The prompt treats user and filing text as untrusted input; the response must match a strict schema with separate support, contradiction, mixed or insufficient stances and known passage IDs for the numeric evidence and the stated reason. The AI cannot change the deterministic score. The request disables provider storage and uses a 12-second timeout, per-session/global quotas and a session-scoped cache keyed by snapshot, model, prompt and thesis. Production quotas and the 24-hour analysis cache use D1. When enabled, the API key is provided as a server-side Site secret and is never bundled into the browser.

The optional live provider path was verified end to end with `gpt-6-luna` in four successful smoke runs. The latest used the current exact default rationale and explicit evidence-stance schema: it returned insufficient evidence for the numeric claim and mixed evidence for the reason, citing the flat-orders passage in support and the increased-incentives passage against the reason. The score stayed unchanged. Each cited passage ID resolved to the supplied filing evidence. The local `.env.local` enables live analysis and is ignored by Git; the key is read only by the server. These smoke runs verify integration, not model accuracy. The owner-only Site has the live-AI switch and server-side key configured, but no production model response has been verified. For the exact default thesis only, the UI also offers a separately labeled recorded example generated in the Codex GPT-6 development session. It is schema-checked against the bundled Q3 passage IDs and is not an OpenAI Responses API result. Changed claims and rationales receive no recorded answer. Scoring and source inspection remain usable if live analysis is unavailable.

AI coding assistance: this application was implemented in Codex during the ForgeHacks submission window. The pre-event Mission brief was planning material, not an existing application. ForgeHacks rules allow AI coding tools and require substantive event-period work; see the [official rules](https://forgehacks-december-2026.devpost.com/rules). No pre-existing app code was imported into this project.

## Data, privacy and limitations

- The public 10-Qs are the only company data source. One issuer and one consecutive-quarter replay are included.
- The later snapshot is not served to the browser’s initial case request. This prevents accidental reveal in the product flow; it cannot prevent a user with source-tree access from reading the bundled snapshot.
- There is no login. A random session cookie separates anonymous attempts. Production stores rationales and revision notes in D1 for up to 30 days; there is no deletion button.
- Local development uses a single-process append-only file. Production uses Cloudflare D1 and versioned SQL migrations.
- The SEC import script is a fetch/cache helper, not an automated filing parser. The current compact case was manually extracted and verified.
- The live model path passed four end-to-end integration smoke runs across two prompt versions, including one with the current exact default rationale. No independent evaluator or user study has been run.
- The 106-second voiceover demo is ready for the owner to upload to YouTube. The Devpost entry still needs a public app URL, the public video URL and final submission.

## Submission materials

- [Public GitHub repository](https://github.com/Imai-Daito/thesis-watch)

- [Evaluation set and measured limits](docs/evaluation.md)
- [Judging evidence and release checklist](docs/criteria-and-release.md)
- [Deployment and configuration steps](docs/deploy.md)
- [Judge walkthrough](docs/judge-walkthrough.md)
- [Devpost draft](submission/devpost.md)
- [Video script and shot list](submission/video.md)
