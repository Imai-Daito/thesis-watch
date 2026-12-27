import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { scoreForecast } from './src/score.ts';
import type { Direction, ForecastScore, Metric } from './src/score.ts';
import { analyzeWithProvider, analysisCacheKey, SessionScopedAnalysisCache, validateAnalysis } from './src/analysis.ts';
import type { AnalysisResult, Evidence } from './src/analysis.ts';

interface MetricFacts {
  current: number;
  prior: number;
  unit: string;
  period: string;
}
interface MarginFacts {
  currentIncome: number;
  currentRevenue: number;
  priorIncome: number;
  priorRevenue: number;
  unit: string;
  resultUnit?: string;
  period: string;
}
interface CaseData {
  caseId: string;
  version: string;
  company: string;
  ticker?: string;
  segment: string;
  fiscalPeriod: string;
  periodEnd: string;
  filingDate: string;
  filingForm: string;
  filingUrl: string;
  facts: { revenueGrowth: MetricFacts; marginChange: MarginFacts };
  evidence: Evidence[];
  caveat?: string;
}
interface RevealResult {
  filing: { fiscalPeriod: string; periodEnd: string; filingDate: string; filingForm: string; filingUrl: string };
  metricLabel: string;
  score: ForecastScore;
  facts: MetricFacts | MarginFacts;
  evidence: Evidence[];
  caveat?: string;
}
interface AttemptRecord {
  id: string;
  caseId: string;
  caseVersion: string;
  sequence: number;
  sessionId: string;
  clientRequestId: string | null;
  metric: Metric;
  direction: Direction;
  threshold: number;
  rationale: string;
  confidence: number | null;
  revisionNote: string;
  lockedAt: string;
  status: 'locked' | 'revealed';
  reveal?: RevealResult;
  revealedAt?: string;
}
interface Recording {
  match: {
    caseVersion: string; sequence: number; metric: Metric; direction: Direction; threshold: number;
    rationale: string; revisionNote: string; confidence: number | null; revealedFilingDate: string; actual: number;
  };
  analysis: unknown;
  metadata: Record<string, unknown>;
}
class HttpError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

const ROOT = dirname(fileURLToPath(import.meta.url));
await loadLocalEnv(resolve(ROOT, '.env.local'));
const PORT = Number(process.env.PORT || 4173);
const DATA_DIR = resolve(ROOT, process.env.THESIS_DATA_DIR || '.data');
const STORE_FILE = resolve(DATA_DIR, 'attempts.ndjson');
const BASE_FILE = resolve(ROOT, 'data/case-base.json');
const REVEAL_FILE = resolve(ROOT, 'data/case-reveal.json');
const RECORDED_ANALYSIS_FILE = resolve(ROOT, 'data/analysis-recorded.json');
const PUBLIC_DIR = resolve(ROOT, 'dist');
const COOKIE_NAME = 'thesis_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const attempts = new Map<string, AttemptRecord>();
const requestLimits = new Map<string, number[]>();
const analysisCache = new SessionScopedAnalysisCache();
let storeQueue = Promise.resolve();
const counters = { liveCalls: 0, cacheHits: 0, liveErrors: 0 };

function loadLocalEnv(path: string): Promise<void> {
  return readFile(path, 'utf8').then((raw) => {
    for (const line of raw.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!match || process.env[match[1]]) continue;
      let value = match[2];
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      process.env[match[1]] = value;
    }
  }).catch(() => {});
}

function json(res: ServerResponse, status: number, value: unknown, extraHeaders: Record<string, string> = {}): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders
  });
  res.end(body);
}

function parseCookies(header = ''): Record<string, string> {
  return Object.fromEntries(header.split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 0) return ['', ''];
    return [part.slice(0, index).trim(), part.slice(index + 1).trim()];
  }).filter(([key]) => key));
}

function sessionFor(req: IncomingMessage, res: ServerResponse): string {
  const cookies = parseCookies(req.headers.cookie);
  const found = cookies[COOKIE_NAME];
  if (found && /^[A-Za-z0-9_-]{40,60}$/.test(found)) return found;
  const sessionId = randomBytes(32).toString('base64url');
  const secure = req.headers['x-forwarded-proto'] === 'https' || ('encrypted' in req.socket && Boolean((req.socket as { encrypted?: boolean }).encrypted));
  const cookie = `${COOKIE_NAME}=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secure ? '; Secure' : ''}`;
  res.setHeader('set-cookie', cookie);
  return sessionId;
}

function checkOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const protocol = forwardedProto || ('encrypted' in req.socket && (req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http');
  try { return new URL(origin).origin === `${protocol}://${req.headers.host}`; }
  catch { return false; }
}

async function readJson(req: IncomingMessage, maximum = 8192): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.length;
    if (total > maximum) throw new HttpError('Request is too large.', 413);
    chunks.push(bytes);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError('Request body must be valid JSON.', 400); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError('Request body must be a JSON object.', 400);
  return parsed as Record<string, unknown>;
}

async function persist(attempt: AttemptRecord): Promise<void> {
  storeQueue = storeQueue.then(async () => {
    await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
    await appendFile(STORE_FILE, `${JSON.stringify(attempt)}\n`, { encoding: 'utf8', mode: 0o600 });
  });
  await storeQueue;
}

async function restore() {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  try {
    const rows = (await readFile(STORE_FILE, 'utf8')).split(/\r?\n/).filter(Boolean);
    for (const row of rows) {
      try {
        const attempt = JSON.parse(row) as AttemptRecord;
        if (attempt?.id && attempt?.sessionId && attempt?.caseId) attempts.set(attempt.id, attempt);
      } catch { /* Ignore a truncated final append; older rows remain usable. */ }
    }
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
}

function takeLimit(sessionId: string, type: string, maximum: number, windowMs: number): boolean {
  const now = Date.now();
  const key = `${sessionId}:${type}`;
  const recent = (requestLimits.get(key) || []).filter((time) => now - time < windowMs);
  if (recent.length >= maximum) return false;
  recent.push(now);
  requestLimits.set(key, recent);
  return true;
}

function selectRelevantEvidence(evidence: Evidence[], metric: Metric, rationale: string): Evidence[] {
  const aliases = metric === 'revenue-growth'
    ? ['revenue', 'sales', 'orders', 'volume', 'growth', 'price', 'buyer', 'demand']
    : ['margin', 'income', 'incentive', 'buydown', 'price', 'cost', 'revenue', 'demand'];
  const terms = new Set([...aliases, ...(rationale.toLowerCase().match(/[a-z]{4,}/g) || [])]);
  const scored = evidence.map((item) => {
    const haystack = `${item.label} ${item.quote} ${item.context}`.toLowerCase();
    return { item, score: [...terms].reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0) };
  });
  return scored.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id)).slice(0, 3).map(({ item }) => item);
}

function metricPair(data: CaseData, metric: Metric, year: number, quarter: number) {
  if (metric === 'revenue-growth') {
    const f = data.facts.revenueGrowth;
    return {
      current: { value: f.current, periodType: 'quarter', periodKey: `FY${year}-Q${quarter}`, scope: 'homebuilding', unit: f.unit },
      prior: { value: f.prior, periodType: 'quarter', periodKey: `FY${year - 1}-Q${quarter}`, scope: 'homebuilding', unit: f.unit }
    };
  }
  const f = data.facts.marginChange;
  return {
    current: { income: f.currentIncome, revenue: f.currentRevenue, periodType: 'quarter', periodKey: `FY${year}-Q${quarter}`, scope: 'homebuilding', unit: f.unit },
    prior: { income: f.priorIncome, revenue: f.priorRevenue, periodType: 'quarter', periodKey: `FY${year - 1}-Q${quarter}`, scope: 'homebuilding', unit: f.unit }
  };
}

function compare(metric: Metric, data: CaseData, year: number, quarter: number): ForecastScore {
  return scoreForecast({ metric, direction: 'at-least', threshold: -1000, ...metricPair(data, metric, year, quarter) });
}

function publicAttempt(attempt: AttemptRecord): Omit<AttemptRecord, 'sessionId' | 'clientRequestId'> {
  const { sessionId, clientRequestId, ...visible } = attempt;
  return visible;
}

function ownerAttempt(id: string, sessionId: string): AttemptRecord | null {
  const attempt = attempts.get(id);
  return attempt?.sessionId === sessionId ? attempt : null;
}

function metricLabel(metric: Metric): string {
  return metric === 'revenue-growth' ? 'Homebuilding revenue growth' : 'Homebuilding pre-tax margin change';
}

function scoreFor(attempt: AttemptRecord, revealData: CaseData): ForecastScore {
  const quarter = 3;
  const year = 2025;
  const metric = attempt.metric;
  return scoreForecast({
    metric,
    direction: attempt.direction,
    threshold: attempt.threshold,
    ...metricPair(revealData, metric, year, quarter)
  });
}

function analysisAllowed() {
  return process.env.THESIS_AI_ENABLED === 'true' && Boolean(process.env.OPENAI_API_KEY);
}

function matchesRecordedAnalysis(attempt: AttemptRecord, recording: Recording): boolean {
  const match = recording.match;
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

async function recordedExampleAvailable(attempt: AttemptRecord): Promise<boolean> {
  try { return matchesRecordedAnalysis(attempt, JSON.parse(await readFile(RECORDED_ANALYSIS_FILE, 'utf8')) as Recording); }
  catch { return false; }
}

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const sessionId = sessionFor(req, res);
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return json(res, 200, { status: 'ok', liveAnalysisEnabled: analysisAllowed(), counters: { ...counters } });
  }
  if (req.method === 'GET' && url.pathname === '/api/case') {
    const base = JSON.parse(await readFile(BASE_FILE, 'utf8')) as CaseData;
    return json(res, 200, { ...base, initialComparisons: {
      revenueGrowth: compare('revenue-growth', base, 2025, 2).actual,
      marginChange: compare('pretax-margin-change', base, 2025, 2).actual
    } });
  }
  if (req.method === 'GET' && url.pathname === '/api/history') {
    const rows = [...attempts.values()].filter((attempt) => attempt.sessionId === sessionId).sort((a, b) => a.sequence - b.sequence);
    return json(res, 200, { attempts: rows.map(publicAttempt) });
  }
  if (!checkOrigin(req)) return json(res, 403, { error: 'Cross-origin request rejected.' });

  if (req.method === 'POST' && url.pathname === '/api/attempts') {
    const body = await readJson(req);
    const clientRequestId = typeof body.clientRequestId === 'string' && /^[a-z0-9-]{12,80}$/i.test(body.clientRequestId) ? body.clientRequestId : null;
    if (clientRequestId) {
      const previous = [...attempts.values()].find((row) => row.sessionId === sessionId && row.clientRequestId === clientRequestId);
      if (previous) return json(res, 200, { attempt: publicAttempt(previous), duplicate: true });
    }
    const metric = body.metric;
    const direction = body.direction;
    const threshold = Number(body.threshold);
    const rationale = typeof body.rationale === 'string' ? body.rationale.trim() : '';
    const confidence = body.confidence === '' || body.confidence == null ? null : Number(body.confidence);
    if (metric !== 'revenue-growth' && metric !== 'pretax-margin-change') return json(res, 400, { error: 'Choose a supported metric.' });
    if (direction !== 'at-least' && direction !== 'at-most') return json(res, 400, { error: 'Choose a supported inequality.' });
    if (!Number.isFinite(threshold) || threshold < -100 || threshold > 100) return json(res, 400, { error: 'Threshold must be a number between -100 and 100.' });
    if (rationale.length < 12 || rationale.length > 600) return json(res, 400, { error: 'Reasoning must be between 12 and 600 characters.' });
    if (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 100)) return json(res, 400, { error: 'Confidence must be from 0 to 100.' });
    const revisionNote = typeof body.revisionNote === 'string' ? body.revisionNote.trim() : '';
    if (revisionNote.length > 400) return json(res, 400, { error: 'Revision note must be 400 characters or fewer.' });
    const priorAttempts = [...attempts.values()].filter((row) => row.sessionId === sessionId);
    if (priorAttempts.length && revisionNote.length < 8) return json(res, 400, { error: 'A revision note of at least 8 characters is required for a revised attempt.' });
    if (!takeLimit(sessionId, 'lock', 12, 60 * 60 * 1000) || !takeLimit('global', 'lock', 1000, 24 * 60 * 60 * 1000)) return json(res, 429, { error: 'The forecast lock quota has been reached.' });
    const seq = priorAttempts.length + 1;
    const attempt: AttemptRecord = {
      id: randomBytes(18).toString('base64url'),
      caseId: 'dhi-fy25-q2', caseVersion: '2025-03-31-filed-2025-04-23-v1',
      sequence: seq, sessionId, clientRequestId, metric, direction, threshold,
      rationale, confidence, revisionNote, lockedAt: new Date().toISOString(), status: 'locked'
    };
    attempts.set(attempt.id, attempt);
    await persist(attempt);
    return json(res, 201, { attempt: publicAttempt(attempt) });
  }

  const match = url.pathname.match(/^\/api\/attempts\/([A-Za-z0-9_-]+)\/(reveal|analyze|recorded-example)$/);
  if (req.method === 'POST' && match) {
    const attempt = ownerAttempt(match[1], sessionId);
    if (!attempt) return json(res, 404, { error: 'Attempt was not found for this session.' });
    if (match[2] === 'reveal') {
      if (attempt.status === 'revealed') return json(res, 200, { attempt: publicAttempt(attempt), reveal: attempt.reveal });
      const revealData = JSON.parse(await readFile(REVEAL_FILE, 'utf8')) as CaseData;
      const score = scoreFor(attempt, revealData);
      const result = {
        filing: { fiscalPeriod: revealData.fiscalPeriod, periodEnd: revealData.periodEnd, filingDate: revealData.filingDate, filingForm: revealData.filingForm, filingUrl: revealData.filingUrl },
        metricLabel: metricLabel(attempt.metric),
        score,
        facts: revealData.facts[attempt.metric === 'revenue-growth' ? 'revenueGrowth' : 'marginChange'],
        evidence: selectRelevantEvidence(revealData.evidence, attempt.metric, attempt.rationale),
        caveat: revealData.caveat
      };
      attempt.reveal = result;
      attempt.status = 'revealed';
      attempt.revealedAt = new Date().toISOString();
      await persist(attempt);
      return json(res, 200, { attempt: publicAttempt(attempt), reveal: result });
    }
    if (attempt.status !== 'revealed' || !attempt.reveal) return json(res, 409, { error: 'Lock the forecast and reveal the filing first.' });
    const revealed = attempt.reveal;
    if (match[2] === 'recorded-example') {
      const recording = JSON.parse(await readFile(RECORDED_ANALYSIS_FILE, 'utf8')) as Recording;
      if (!matchesRecordedAnalysis(attempt, recording)) return json(res, 404, { error: 'No recorded example matches this exact thesis.' });
      const validated = validateAnalysis(recording.analysis, revealed.evidence);
      const { source, ...analysis } = validated;
      return json(res, 200, { analysis: { status: 'recorded', ...recording.metadata, ...analysis } });
    }
    if (!analysisAllowed()) return json(res, 200, { analysis: { status: 'unavailable', reason: 'Live analysis is disabled or no provider key is configured. The arithmetic and source passages remain available.', recordedExampleAvailable: await recordedExampleAvailable(attempt) } });
    const model = process.env.OPENAI_MODEL || 'gpt-6-luna';
    const cacheKey = createHash('sha256').update(analysisCacheKey(attempt, model)).digest('hex');
    if (analysisCache.get(sessionId, cacheKey)) {
      counters.cacheHits += 1;
      return json(res, 200, { analysis: { status: 'cached', ...analysisCache.get(sessionId, cacheKey) } });
    }
    const inFlight = analysisCache.getPending(sessionId, cacheKey);
    if (inFlight) {
      counters.cacheHits += 1;
      try {
        const analysis = await inFlight;
        const { source, ...data } = analysis;
        return json(res, 200, { analysis: { status: 'cached', ...data } });
      } catch {
        return json(res, 200, { analysis: { status: 'unavailable', reason: 'The live model did not return a valid analysis. Use the filing passages below; the numeric score is unchanged.' } });
      }
    }
    if (!takeLimit(sessionId, 'analysis', 5, 60 * 60 * 1000) || !takeLimit('global', 'analysis', 100, 24 * 60 * 60 * 1000)) return json(res, 429, { error: 'The live-analysis quota has been reached.' });
    let pending: Promise<AnalysisResult> | undefined;
    try {
      counters.liveCalls += 1;
      pending = analyzeWithProvider({ attempt, evidence: revealed.evidence, apiKey: process.env.OPENAI_API_KEY || '', model });
      analysisCache.setPending(sessionId, cacheKey, pending);
      const analysis = await pending;
      const { source, ...data } = analysis;
      analysisCache.set(sessionId, cacheKey, data);
      return json(res, 200, { analysis: { status: source, ...data } });
    } catch {
      counters.liveErrors += 1;
      return json(res, 200, { analysis: { status: 'unavailable', reason: 'The live model did not return a valid analysis. Use the filing passages below; the numeric score is unchanged.' } });
    } finally {
      if (pending) analysisCache.deletePending(sessionId, cacheKey);
    }
  }
  return json(res, 404, { error: 'API route not found.' });
}

const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };
async function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const requested = url.pathname === '/' ? '/index.html' : url.pathname;
  const path = resolve(PUBLIC_DIR, `.${requested}`);
  if (!path.startsWith(PUBLIC_DIR + sep)) return json(res, 404, { error: 'Not found.' });
  try {
    const body = await readFile(path);
    res.writeHead(200, {
      'content-type': mime[extname(path)] || 'application/octet-stream',
      'content-length': body.length,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()',
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    });
    res.end(body);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return json(res, 404, { error: 'Not found.' });
    return json(res, 500, { error: 'Could not read the requested file.' });
  }
}

await restore();
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') await serveStatic(req, res, url);
    else json(res, 405, { error: 'Method not allowed.' }, { allow: 'GET, HEAD' });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    if (!res.headersSent) json(res, status, { error: error instanceof HttpError ? error.message : 'The request could not be completed.' });
    else res.end();
  }
});
server.listen(PORT, '0.0.0.0', () => process.stdout.write(`Thesis Watch listening on ${PORT}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
