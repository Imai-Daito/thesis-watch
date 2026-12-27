import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function launch(port, dataDir) {
  const child = spawn(process.execPath, ['--experimental-strip-types', 'server.ts'], { cwd: ROOT, env: { ...process.env, PORT: String(port), THESIS_DATA_DIR: dataDir, THESIS_AI_ENABLED: 'false', OPENAI_API_KEY: '' }, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) throw new Error(`Test server exited: ${stderr}`);
    try { const response = await fetch(`${base}/api/health`); if (response.ok) { ready = true; break; } } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!ready) { child.kill('SIGTERM'); throw new Error(`Test server did not start: ${stderr}`); }
  return { child, base, stderr: () => stderr };
}
async function stop(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => child.once('exit', resolve));
}
class Client {
  constructor(base) { this.base = base; this.cookie = ''; }
  async request(path, options = {}) {
    const headers = { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...options.headers };
    const response = await fetch(`${this.base}${path}`, { ...options, headers });
    const cookie = response.headers.getSetCookie?.()[0];
    if (cookie) this.cookie = cookie.split(';')[0];
    return response;
  }
  async json(path, options) { const response = await this.request(path, options); return { response, data: await response.json() }; }
  async get(path) { return this.json(path); }
  async post(path, body) { return this.json(path, { method: 'POST', body: JSON.stringify(body) }); }
}
const thesis = (clientRequestId, rationale = 'Orders stabilize while margins recover.', revisionNote = '') => ({ clientRequestId, metric: 'pretax-margin-change', direction: 'at-least', threshold: -2, rationale, confidence: null, revisionNote });

test('HTTP flow isolates future data, locks immutably, scores reveal, and survives restart', async (t) => {
  const port = await freePort();
  const dataDir = await mkdtemp(join(tmpdir(), 'thesis-watch-test-'));
  let server = await launch(port, dataDir);
  t.after(async () => { await stop(server.child); await rm(dataDir, { recursive: true, force: true }); });
  const first = new Client(server.base);
  const second = new Client(server.base);

  const { data: initial } = await first.get('/api/case');
  const initialText = JSON.stringify(initial);
  assert.equal(initial.caseId, 'dhi-fy25-q2');
  assert.match(initialText, /2025-03-31/);
  assert.doesNotMatch(initialText, /June 30, 2025|2025-06-30|8580\.8|1186\.3|orders of 23,071/i);
  assert.equal((await first.get('/api/history')).data.attempts.length, 0);

  const clientRequestId = 'lock-request-0001';
  const { response: lockResponse, data: locked } = await first.post('/api/attempts', thesis(clientRequestId, 'A local <img src=x onerror=alert(1)> marker; buyers may stabilize.'));
  assert.equal(lockResponse.status, 201);
  assert.equal(locked.attempt.status, 'locked');
  assert.equal(locked.attempt.sequence, 1);
  assert.equal(locked.attempt.reveal, undefined);
  const duplicate = await first.post('/api/attempts', thesis(clientRequestId, 'Changed duplicate content is ignored.'));
  assert.equal(duplicate.data.duplicate, true);
  assert.equal(duplicate.data.attempt.id, locked.attempt.id);

  assert.equal((await second.get('/api/history')).data.attempts.length, 0);
  const foreignReveal = await second.post(`/api/attempts/${locked.attempt.id}/reveal`, {});
  assert.equal(foreignReveal.response.status, 404);
  const stillBlind = await first.get('/api/case');
  assert.doesNotMatch(JSON.stringify(stillBlind.data), /8580\.8|1186\.3|June 30, 2025/);

  const { response: revealResponse, data: revealed } = await first.post(`/api/attempts/${locked.attempt.id}/reveal`, {});
  assert.equal(revealResponse.status, 200);
  assert.equal(revealed.attempt.status, 'revealed');
  assert.equal(revealed.reveal.score.status, 'missed');
  assert.ok(Math.abs(revealed.reveal.score.actual - (-3.18733848629634)) < 1e-12);
  assert.ok(Math.abs(revealed.reveal.score.priorMetric - 17.01238976356652) < 1e-12);
  assert.ok(Math.abs(revealed.reveal.score.currentMetric - 13.825051277270186) < 1e-12);
  assert.ok(Math.abs(revealed.reveal.score.gap - (-1.18733848629634)) < 1e-12);
  assert.equal(revealed.reveal.evidence.find((item) => item.id === 'orders-flat').sourceLocation, 'MD&A, Key Results and Homebuilding Sales Orders');
  assert.match(revealed.reveal.evidence.find((item) => item.id === 'orders-flat').context, /4% lower average selling price/);
  const repeated = await first.post(`/api/attempts/${locked.attempt.id}/reveal`, {});
  assert.deepEqual(repeated.data.reveal, revealed.reveal);
  const unavailable = await first.post(`/api/attempts/${locked.attempt.id}/analyze`, {});
  assert.equal(unavailable.data.analysis.status, 'unavailable');
  const nonmatchingRecorded = await first.post(`/api/attempts/${locked.attempt.id}/recorded-example`, {});
  assert.equal(nonmatchingRecorded.response.status, 404);
  assert.equal((await first.post(`/api/attempts/${locked.attempt.id}`, {})).response.status, 404);

  const recordedClient = new Client(server.base);
  const recordedLock = await recordedClient.post('/api/attempts', {
    clientRequestId: 'recorded-sample-0001', metric: 'pretax-margin-change', direction: 'at-most', threshold: -3,
    rationale: 'The Q2 filing expects incentives to stay elevated and rise further. I predict prices keep softening and orders stay flat; despite that outlook, I expect incentives to ease, so homebuilding pre-tax margin falls at least 3 pp.',
    confidence: null, revisionNote: ''
  });
  const recordedReveal = await recordedClient.post(`/api/attempts/${recordedLock.data.attempt.id}/reveal`, {});
  const recordedUnavailable = await recordedClient.post(`/api/attempts/${recordedLock.data.attempt.id}/analyze`, {});
  assert.equal(recordedUnavailable.data.analysis.status, 'unavailable');
  assert.equal(recordedUnavailable.data.analysis.recordedExampleAvailable, true);
  const recorded = await recordedClient.post(`/api/attempts/${recordedLock.data.attempt.id}/recorded-example`, {});
  assert.equal(recorded.response.status, 200);
  assert.equal(recorded.data.analysis.status, 'recorded');
  assert.deepEqual(recorded.data.analysis.reasonCounterEvidenceIds, ['incentives-up']);
  assert.match(recorded.data.analysis.followUp, /next filing/i);
  assert.equal(recordedReveal.data.reveal.score.status, 'met');
  const missingRevision = await first.post('/api/attempts', thesis('revision-without-note'));
  assert.equal(missingRevision.response.status, 400);
  const revision = await first.post('/api/attempts', thesis('revision-with-note', 'The margin mechanism was weaker than I expected.', 'The filing showed incentives increased; I now require evidence that concessions ease.'));
  assert.equal(revision.response.status, 201);
  assert.equal(revision.data.attempt.sequence, 2);
  assert.equal(revision.data.attempt.revisionNote, 'The filing showed incentives increased; I now require evidence that concessions ease.');

  const revenueThesis = { ...thesis('revenue-baseline-check', undefined, 'I am switching to the revenue measure.'), metric: 'revenue-growth', direction: 'at-most', threshold: -5 };
  const revenueLock = await first.post('/api/attempts', revenueThesis);
  assert.equal(revenueLock.response.status, 201);
  const revenueResult = await first.post(`/api/attempts/${revenueLock.data.attempt.id}/reveal`, {});
  assert.equal(revenueResult.data.reveal.score.status, 'met');
  assert.equal(revenueResult.data.reveal.score.priorMetric, 9241.5);
  assert.equal(revenueResult.data.reveal.score.currentMetric, 8580.8);

  for (let i = 0; i < 12; i += 1) {
    const result = await second.post('/api/attempts', thesis(`rate-limit-${String(i).padStart(4, '0')}`, undefined, i ? 'Adjusting the prior forecast.' : ''));
    assert.equal(result.response.status, 201);
  }
  const limited = await second.post('/api/attempts', thesis('rate-limit-beyond', undefined, 'Adjusting the prior forecast.'));
  assert.equal(limited.response.status, 429);

  await stop(server.child);
  server = await launch(port, dataDir);
  const restored = await first.get('/api/history');
  assert.equal(restored.data.attempts.length, 3);
  assert.equal(restored.data.attempts[0].status, 'revealed');
  assert.equal(restored.data.attempts[0].reveal.score.status, 'missed');
  assert.equal(restored.data.attempts[1].status, 'locked');
  assert.match(restored.data.attempts[1].revisionNote, /incentives increased/);
  assert.equal(restored.data.attempts[2].metric, 'revenue-growth');
  assert.equal(restored.data.attempts[2].status, 'revealed');
});
