# Deployment and configuration

## Production architecture

The hosted app runs as a Cloudflare Worker with Cloudflare D1. `worker/index.js` implements the same lock, reveal, history and analysis routes as the local Node server. `drizzle/` contains ordered SQL migrations for attempts, quotas and cached AI reviews. `npm run build:worker` bundles the React client and Worker into the deployable artifact under `dist/`.

Production saves anonymous-session attempts in D1. Locked forecasts and written reasons are deleted after 30 days, analysis cache rows after 24 hours and quota rows after one day. The user-facing app discloses that live AI review sends the locked thesis and selected filing excerpts to OpenAI.

The owner-only Site currently has `THESIS_AI_ENABLED=true`, `OPENAI_MODEL=gpt-6-luna` and `OPENAI_API_KEY` configured in its environment; the key is marked secret. Review the provider spending limit before using live analysis. No production model request has been made yet. Without those values, the numeric scoring and exact-match recorded example still work.

## Local run

```sh
npm ci
npm start
```

The start command type-checks and builds the React/TypeScript client, then runs the Node API server. It binds to `0.0.0.0` and uses `PORT` (default `4173`). `GET /api/health` is the health check. The prototype uses a local append-only file instead of a database migration.

## Optional live model

Create a private `.env.local` from `.env.example` and set:

```text
OPENAI_API_KEY=<server-side provider key>
OPENAI_MODEL=gpt-6-luna
THESIS_AI_ENABLED=true
```

The key remains server-side. A user sees an external-processing notice before the post-reveal analysis action. The API call has a 12-second timeout, a 1,800-token output cap, five uncached calls per session/hour, a 100-call process-wide daily cap, same-request coalescing and a session-scoped result cache keyed by snapshot, model, prompt and thesis. Failed or invalid model output does not affect scoring.

The model endpoint is the OpenAI Responses API. Current behavior must be checked against [OpenAI Responses documentation](https://platform.openai.com/docs/api-reference/responses) before changing the request or model. The current local key was verified against the account's model list and four live structured responses; the latest used the current exact default rationale and checked the explicit evidence stance fields. See `docs/evaluation.md` for measured results. The exact default thesis also has one separately labeled, schema-validated recorded example in `data/analysis-recorded.json`; it is generated in the Codex development session, is not an API response and cannot be reused for changed reasoning.

## SEC archive import

Set `SEC_USER_AGENT` to a product name and monitored contact email, then run:

```sh
npm run import:sec -- https://www.sec.gov/Archives/edgar/data/882184/000088218425000024/dhi-20250331.htm
```

The helper permits only official SEC Archive `.htm` URLs, uses sequential requests and backoff, and caches under `.sec-cache/`. It does not parse or overwrite the checked-in snapshot. Review any imported source before updating `data/` and `data/provenance.json`.

## Rollback

1. Set `THESIS_AI_ENABLED=false` to turn off model calls while keeping filing scoring available.
2. Redeploy a previously saved Worker version from Site version history.
3. Keep applied migrations intact; append a forward migration for schema changes.
4. Verify `/api/health`, then try a fresh lock and reveal on the public Site.
