import baseCase from '../data/case-base.json';
import revealCase from '../data/case-reveal.json';
import recordedExample from '../data/analysis-recorded.json';
import { scoreForecast } from '../src/score.ts';
import { analyzeWithProvider, analysisCacheKey, validateAnalysis } from '../src/analysis.ts';
import { CLIENT_HTML } from './client.generated.js';

const COOKIE_NAME = 'thesis_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const COOKIE_RE = /^[A-Za-z0-9_-]{40,60}$/;
const ID_RE = /^[A-Za-z0-9_-]{20,60}$/;

function makeToken(bytes = 32) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return btoa(String.fromCharCode(...value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function cookieSession(request) {
  const cookies = Object.fromEntries((request.headers.get('cookie') || '').split(';').map((part) => {
    const index = part.indexOf('=');
    return index < 0 ? ['', ''] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
  }).filter(([key]) => key));
  const existing = cookies[COOKIE_NAME];
  if (existing && COOKIE_RE.test(existing)) return { sessionId: existing, cookie: null };
  const sessionId = makeToken();
  return {
    sessionId,
    cookie: `${COOKIE_NAME}=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${SESSION_MAX_AGE}`
  };
}

function json(value, status = 200, cookie = null, extraHeaders = {}) {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders
  });
  if (cookie) headers.set('set-cookie', cookie);
  return new Response(JSON.stringify(value), { status, headers });
}

function checkOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

async function readJson(request, maximum = 8192) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > maximum) throw Object.assign(new Error('Request is too large.'), { status: 413 });
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maximum) throw Object.assign(new Error('Request is too large.'), { status: 413 });
  let value;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('Request body must be a JSON object.'), { status: 400 });
  return value;
}

function metricPair(data, metric, year, quarter) {
  if (metric === 'revenue-growth') {
    const facts = data.facts.revenueGrowth;
    return {
      current: { value: facts.current, periodType: 'quarter', periodKey: `FY${year}-Q${quarter}`, scope: 'homebuilding', unit: facts.unit },
      prior: { value: facts.prior, periodType: 'quarter', periodKey: `FY${year - 1}-Q${quarter}`, scope: 'homebuilding', unit: facts.unit }
    };
  }
  const facts = data.facts.marginChange;
  return {
    current: { income: facts.currentIncome, revenue: facts.currentRevenue, periodType: 'quarter', periodKey: `FY${year}-Q${quarter}`, scope: 'homebuilding', unit: facts.unit },
    prior: { income: facts.priorIncome, revenue: facts.priorRevenue, periodType: 'quarter', periodKey: `FY${year - 1}-Q${quarter}`, scope: 'homebuilding', unit: facts.unit }
  };
}

function compare(metric, data, year, quarter) {
  return scoreForecast({ metric, direction: 'at-least', threshold: -1000, ...metricPair(data, metric, year, quarter) }).actual;
}

function metricLabel(metric) {
  return metric === 'revenue-growth' ? 'Homebuilding revenue growth' : 'Homebuilding pre-tax margin change';
}

function scoreFor(attempt) {
  return scoreForecast({
    metric: attempt.metric,
    direction: attempt.direction,
    threshold: attempt.threshold,
    ...metricPair(revealCase, attempt.metric, 2025, 3)
  });
}

function selectRelevantEvidence(evidence, metric, rationale) {
  const aliases = metric === 'revenue-growth'
    ? ['revenue', 'sales', 'orders', 'volume', 'growth', 'price', 'buyer', 'demand']
    : ['margin', 'income', 'incentive', 'buydown', 'price', 'cost', 'revenue', 'demand'];
  const terms = new Set([...aliases, ...(rationale.toLowerCase().match(/[a-z]{4,}/g) || [])]);
  return evidence.map((item) => ({ item, score: [...terms].reduce((n, term) => n + (`${item.label} ${item.quote} ${item.context}`.toLowerCase().includes(term) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id)).slice(0, 3).map(({ item }) => item);
}

function publicAttempt(attempt) {
  const { sessionId, clientRequestId, ...visible } = attempt;
  return visible;
}

function matchesRecorded(attempt) {
  const match = recordedExample.match;
  return attempt.status === 'revealed'
    && attempt.caseVersion === match.caseVersion
    && attempt.sequence === match.sequence
    && attempt.metric === match.metric
    && attempt.direction === match.direction
    && attempt.threshold === match.threshold
    && attempt.rationale === match.rationale
    && attempt.revisionNote === match.revisionNote
    && attempt.confidence === match.confidence
    && attempt.reveal?.filing?.filingDate === match.revealedFilingDate
    && typeof attempt.reveal?.score?.actual === 'number'
    && Math.abs(attempt.reveal.score.actual - match.actual) < 1e-12;
}

async function ownsAttempt(db, id, sessionId) {
  const row = await db.prepare('SELECT data FROM attempts WHERE id = ? AND session_id = ?').bind(id, sessionId).first();
  return row?.data ? JSON.parse(row.data) : null;
}

async function saveAttempt(db, attempt) {
  await db.prepare('INSERT INTO attempts (id, session_id, client_request_id, sequence, created_at, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data')
    .bind(attempt.id, attempt.sessionId, attempt.clientRequestId, attempt.sequence, Date.parse(attempt.lockedAt), JSON.stringify(attempt)).run();
}

async function takeLimit(db, sessionId, type, maximum, windowMs) {
  const now = Date.now();
  await db.prepare('DELETE FROM rate_limits WHERE created_at < ?').bind(now - 24 * 60 * 60 * 1000).run();
  const inserted = await db.prepare(`
    INSERT INTO rate_limits (id, session_id, type, created_at)
    SELECT ?, ?, ?, ?
    WHERE (SELECT COUNT(*) FROM rate_limits WHERE session_id = ? AND type = ? AND created_at > ?) < ?
    RETURNING id
  `).bind(makeToken(18), sessionId, type, now, sessionId, type, now - windowMs, maximum).first();
  return Boolean(inserted);
}

async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function handleApi(request, url, sessionId, cookie, env) {
  const db = env.DB;
  const now = Date.now();
  await db.prepare('DELETE FROM attempts WHERE created_at < ?').bind(now - 30 * 24 * 60 * 60 * 1000).run();
  await db.prepare('DELETE FROM analysis_cache WHERE created_at < ?').bind(now - 24 * 60 * 60 * 1000).run();
  if (request.method === 'GET' && url.pathname === '/api/health') {
    return json({ status: 'ok', liveAnalysisEnabled: env.THESIS_AI_ENABLED === 'true' && Boolean(env.OPENAI_API_KEY) }, 200, cookie);
  }
  if (request.method === 'GET' && url.pathname === '/api/case') {
    return json({ ...baseCase, initialComparisons: {
      revenueGrowth: compare('revenue-growth', baseCase, 2025, 2),
      marginChange: compare('pretax-margin-change', baseCase, 2025, 2)
    } }, 200, cookie);
  }
  if (request.method === 'GET' && url.pathname === '/api/history') {
    const rows = await db.prepare('SELECT data FROM attempts WHERE session_id = ? ORDER BY sequence').bind(sessionId).all();
    return json({ attempts: (rows.results || []).map((row) => publicAttempt(JSON.parse(row.data))) }, 200, cookie);
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, cookie, { allow: 'GET, POST' });
  if (!checkOrigin(request)) return json({ error: 'Cross-origin request rejected.' }, 403, cookie);

  if (url.pathname === '/api/attempts') {
    const body = await readJson(request);
    const clientRequestId = typeof body.clientRequestId === 'string' && /^[a-z0-9-]{12,80}$/i.test(body.clientRequestId) ? body.clientRequestId : null;
    if (clientRequestId) {
      const previous = await db.prepare('SELECT data FROM attempts WHERE session_id = ? AND client_request_id = ?').bind(sessionId, clientRequestId).first();
      if (previous?.data) return json({ attempt: publicAttempt(JSON.parse(previous.data)), duplicate: true }, 200, cookie);
    }
    const metric = body.metric;
    const direction = body.direction;
    const threshold = Number(body.threshold);
    const rationale = typeof body.rationale === 'string' ? body.rationale.trim() : '';
    const confidence = body.confidence === '' || body.confidence == null ? null : Number(body.confidence);
    if (metric !== 'revenue-growth' && metric !== 'pretax-margin-change') return json({ error: 'Choose a supported metric.' }, 400, cookie);
    if (direction !== 'at-least' && direction !== 'at-most') return json({ error: 'Choose a supported inequality.' }, 400, cookie);
    if (!Number.isFinite(threshold) || threshold < -100 || threshold > 100) return json({ error: 'Threshold must be a number between -100 and 100.' }, 400, cookie);
    if (rationale.length < 12 || rationale.length > 600) return json({ error: 'Reasoning must be between 12 and 600 characters.' }, 400, cookie);
    if (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 100)) return json({ error: 'Confidence must be from 0 to 100.' }, 400, cookie);
    const revisionNote = typeof body.revisionNote === 'string' ? body.revisionNote.trim() : '';
    if (revisionNote.length > 400) return json({ error: 'Revision note must be 400 characters or fewer.' }, 400, cookie);
    const prior = await db.prepare('SELECT COUNT(*) AS count FROM attempts WHERE session_id = ?').bind(sessionId).first();
    if (prior?.count && revisionNote.length < 8) return json({ error: 'A revision note of at least 8 characters is required for a revised attempt.' }, 400, cookie);
    if (!await takeLimit(db, 'global', 'lock', 1000, 24 * 60 * 60 * 1000) || !await takeLimit(db, sessionId, 'lock', 12, 60 * 60 * 1000)) {
      return json({ error: 'The forecast lock quota has been reached.' }, 429, cookie);
    }
    const attempt = {
      id: makeToken(18), caseId: 'dhi-fy25-q2', caseVersion: '2025-03-31-filed-2025-04-23-v1',
      sequence: Number(prior?.count || 0) + 1, sessionId, clientRequestId, metric, direction, threshold,
      rationale, confidence, revisionNote, lockedAt: new Date().toISOString(), status: 'locked'
    };
    await saveAttempt(db, attempt);
    return json({ attempt: publicAttempt(attempt) }, 201, cookie);
  }

  const match = url.pathname.match(/^\/api\/attempts\/([A-Za-z0-9_-]+)\/(reveal|analyze|recorded-example)$/);
  if (!match || !ID_RE.test(match[1])) return json({ error: 'API route not found.' }, 404, cookie);
  const attempt = await ownsAttempt(db, match[1], sessionId);
  if (!attempt) return json({ error: 'Attempt was not found for this session.' }, 404, cookie);

  if (match[2] === 'reveal') {
    if (attempt.status === 'revealed') return json({ attempt: publicAttempt(attempt), reveal: attempt.reveal }, 200, cookie);
    const score = scoreFor(attempt);
    const result = {
      filing: { fiscalPeriod: revealCase.fiscalPeriod, periodEnd: revealCase.periodEnd, filingDate: revealCase.filingDate, filingForm: revealCase.filingForm, filingUrl: revealCase.filingUrl },
      metricLabel: metricLabel(attempt.metric), score,
      facts: revealCase.facts[attempt.metric === 'revenue-growth' ? 'revenueGrowth' : 'marginChange'],
      evidence: selectRelevantEvidence(revealCase.evidence, attempt.metric, attempt.rationale),
      caveat: revealCase.caveat
    };
    attempt.reveal = result;
    attempt.status = 'revealed';
    attempt.revealedAt = new Date().toISOString();
    await saveAttempt(db, attempt);
    return json({ attempt: publicAttempt(attempt), reveal: result }, 200, cookie);
  }
  if (attempt.status !== 'revealed' || !attempt.reveal) return json({ error: 'Lock the forecast and reveal the filing first.' }, 409, cookie);

  if (match[2] === 'recorded-example') {
    if (!matchesRecorded(attempt)) return json({ error: 'No recorded example matches this exact thesis.' }, 404, cookie);
    const validated = validateAnalysis(recordedExample.analysis, attempt.reveal.evidence);
    const { source, ...analysis } = validated;
    return json({ analysis: { status: 'recorded', ...recordedExample.metadata, ...analysis } }, 200, cookie);
  }

  if (env.THESIS_AI_ENABLED !== 'true' || !env.OPENAI_API_KEY) {
    return json({ analysis: { status: 'unavailable', reason: 'Live analysis is disabled or no provider key is configured. The arithmetic and source passages remain available.', recordedExampleAvailable: matchesRecorded(attempt) } }, 200, cookie);
  }
  const model = env.OPENAI_MODEL || 'gpt-6-luna';
  const cacheKey = await sha256(analysisCacheKey(attempt, model));
  const cached = await db.prepare('SELECT data FROM analysis_cache WHERE session_id = ? AND cache_key = ? AND created_at > ?').bind(sessionId, cacheKey, Date.now() - 24 * 60 * 60 * 1000).first();
  if (cached?.data) return json({ analysis: { status: 'cached', ...JSON.parse(cached.data) } }, 200, cookie);
  if (!await takeLimit(db, 'global', 'analysis', 100, 24 * 60 * 60 * 1000) || !await takeLimit(db, sessionId, 'analysis', 5, 60 * 60 * 1000)) {
    return json({ error: 'The live-analysis quota has been reached.' }, 429, cookie);
  }
  try {
    const result = await analyzeWithProvider({ attempt, evidence: attempt.reveal.evidence, apiKey: env.OPENAI_API_KEY, model });
    const { source, ...data } = result;
    await db.prepare('INSERT OR REPLACE INTO analysis_cache (session_id, cache_key, created_at, data) VALUES (?, ?, ?, ?)').bind(sessionId, cacheKey, Date.now(), JSON.stringify(data)).run();
    return json({ analysis: { status: source, ...data } }, 200, cookie);
  } catch {
    return json({ analysis: { status: 'unavailable', reason: 'The live model did not return a valid analysis. Use the filing passages below; the numeric score is unchanged.' } }, 200, cookie);
  }
}

function staticHeaders() {
  return {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  };
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const { sessionId, cookie } = cookieSession(request);
      if (url.pathname.startsWith('/api/')) return await handleApi(request, url, sessionId, cookie, env);
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405, cookie, { allow: 'GET, HEAD' });
      const headers = new Headers(staticHeaders());
      if (cookie) headers.set('set-cookie', cookie);
      return new Response(request.method === 'HEAD' ? null : CLIENT_HTML, { status: 200, headers });
    } catch (error) {
      const status = Number(error?.status) || 500;
      return json({ error: status < 500 ? error.message : 'The request could not be completed.' }, status);
    }
  }
};
