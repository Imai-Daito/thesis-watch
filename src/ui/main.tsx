import React, { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../public/styles.css';

type Metric = 'pretax-margin-change' | 'revenue-growth';
type Direction = 'at-least' | 'at-most';
type EvidenceStance = 'supports' | 'contradicts' | 'mixed' | 'insufficient';
type AttemptStatus = 'locked' | 'revealed';

interface Evidence {
  id: string;
  label: string;
  quote: string;
  context: string;
  sourceLocation?: string;
  sourceLine: number;
}

interface CaseData {
  caseId: string;
  version: string;
  company: string;
  ticker: string;
  segment: string;
  fiscalPeriod: string;
  periodEnd: string;
  filingDate: string;
  filingForm: string;
  filingUrl: string;
  facts: {
    revenueGrowth: { current: number; prior: number; unit: string; period: string };
    marginChange: { currentIncome: number; currentRevenue: number; priorIncome: number; priorRevenue: number; unit: string; resultUnit: string; period: string };
  };
  chart: { label: string; unit: string; periods: Array<{ label: string; value: number }> };
  excerpt: { id: string; text: string; context: string; sourceLine: number };
  initialComparisons: { revenueGrowth: number; marginChange: number };
}

interface Score {
  status: 'met' | 'missed' | 'cannot-score';
  actual: number | null;
  currentMetric?: number | null;
  priorMetric?: number | null;
  threshold: number;
  gap: number | null;
  reason?: string;
}

interface Reveal {
  filing: { fiscalPeriod: string; periodEnd: string; filingDate: string; filingForm: string; filingUrl: string };
  metricLabel: string;
  score: Score;
  facts: Record<string, number>;
  evidence: Evidence[];
  caveat: string;
}

interface Attempt {
  id: string;
  caseId: string;
  caseVersion: string;
  sequence: number;
  metric: Metric;
  direction: Direction;
  threshold: number;
  rationale: string;
  confidence: number | null;
  revisionNote: string;
  lockedAt: string;
  status: AttemptStatus;
  reveal?: Reveal;
}

type Analysis =
  | {
      status: 'live' | 'cached' | 'recorded';
      metricEvidenceStance: EvidenceStance;
      reasonEvidenceStance: EvidenceStance;
      interpretation: string;
      reasonAssessment: string;
      metricSupportEvidenceIds: string[];
      metricCounterEvidenceIds: string[];
      reasonSupportEvidenceIds: string[];
      reasonCounterEvidenceIds: string[];
      limitations: string[];
      followUp: string;
      recordedBy?: string;
      recordedAt?: string;
      runType?: string;
    }
  | { status: 'unavailable'; reason: string; recordedExampleAvailable?: boolean };

const SAMPLE_REASON = 'The Q2 filing expects incentives to stay elevated and rise further. I predict prices keep softening and orders stay flat; despite that outlook, I expect incentives to ease, so homebuilding pre-tax margin falls at least 3 pp.';

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: { ...(options.body ? { 'content-type': 'application/json' } : {}), ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data as T;
}

function moneyM(value: number): string {
  return `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`;
}

function signed(value: number, digits = 1): string {
  const number = Number(value);
  return `${number > 0 ? '+' : number < 0 ? '−' : ''}${Math.abs(number).toFixed(digits)}`;
}

function formatMetric(value: number | null | undefined, metric: Metric, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return 'N/A';
  return metric === 'revenue-growth' ? `${signed(value, digits)}%` : `${signed(value, digits)} pp`;
}

function formatThreshold(value: number, metric: Metric): string {
  const number = Number(value);
  return `${number < 0 ? '−' : number > 0 ? '+' : ''}${Math.abs(number).toFixed(1)}${metric === 'revenue-growth' ? '%' : ' pp'}`;
}

function directionSymbol(direction: Direction): string {
  return direction === 'at-least' ? '≥' : '≤';
}

function metricName(metric: Metric): string {
  return metric === 'revenue-growth' ? 'homebuilding revenue growth' : 'homebuilding pre-tax margin change';
}

function attemptClaim(attempt: Attempt): string {
  return `Next fiscal Q3 year-over-year ${metricName(attempt.metric)} ${directionSymbol(attempt.direction)} ${formatThreshold(attempt.threshold, attempt.metric)}`;
}

function dateLabel(value: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${value}T12:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
}

function HistoricalChart({ data, metric }: { data: CaseData; metric: Metric }) {
  const revenue = metric === 'revenue-growth';
  const points = revenue
    ? [
        { label: 'FY24 Q2', value: data.facts.revenueGrowth.prior },
        { label: 'FY25 Q2', value: data.facts.revenueGrowth.current },
      ]
    : data.chart.periods;
  const describeValue = (value: number) => revenue ? moneyM(value) : `${value.toFixed(1)}%`;
  const valueName = revenue ? 'Homebuilding revenue' : 'Homebuilding pre-tax margin';
  const top = 18;
  const bottom = 156;
  const left = 54;
  const right = 532;
  const values = points.map((point) => point.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const padding = Math.max((rawMax - rawMin) * 0.16, revenue ? 100 : 1);
  const min = rawMin - padding;
  const max = rawMax + padding;
  const rawStep = (max - min) / 3;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const ratio = rawStep / magnitude;
  const step = (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * magnitude;
  const y = (value: number) => bottom - ((value - min) / (max - min)) * (bottom - top);
  const ticks: number[] = [];
  for (let tick = Math.ceil(min / step) * step; tick <= max; tick += step) ticks.push(tick);
  const xs = [left + 118, right - 118];
  const coords = points.map((point, index) => ({ ...point, x: xs[index], y: y(point.value) }));

  return <svg className="margin-chart" viewBox="0 0 560 206" role="img" aria-labelledby="chart-title chart-desc">
    <title id="chart-title">{valueName} in fiscal Q2 2024 and fiscal Q2 2025</title>
    <desc id="chart-desc">{valueName} was {describeValue(points[0].value)} in fiscal Q2 2024 and {describeValue(points[1].value)} in fiscal Q2 2025.</desc>
    {ticks.map((tick) => <g key={tick}>
      <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} stroke="#e7eae4" strokeWidth="1" />
      <text x="4" y={y(tick) + 3} fill="#8a9592" fontSize="9" fontFamily="DM Mono, monospace">{revenue ? `$${Math.round(tick).toLocaleString('en-US')}M` : `${Math.round(tick)}%`}</text>
    </g>)}
    <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="#cfd6d1" strokeWidth="1" />
    <line x1={coords[0].x} y1={coords[0].y} x2={coords[1].x} y2={coords[1].y} stroke="#8caeb0" strokeWidth="2" strokeDasharray="4 4" />
    {coords.map((point, index) => <g key={point.label}>
      <circle cx={point.x} cy={point.y} r="6" fill={index === 1 ? '#176273' : '#fffefa'} stroke="#176273" strokeWidth="2" />
      <text x={point.x} y={point.y - 13} textAnchor="middle" fill="#1e282c" fontSize="14" fontFamily="DM Mono, monospace" fontWeight="500">{describeValue(point.value)}</text>
      <text x={point.x} y="178" textAnchor="middle" fill="#586568" fontSize="10" fontFamily="DM Sans, sans-serif">{point.label}</text>
    </g>)}
  </svg>;
}

function EvidencePassage({ item, url }: { item: Evidence; url: string }) {
  return <div className="evidence-passage">
    <div className="evidence-source"><strong>{item.label}</strong>{item.sourceLocation && <span>{item.sourceLocation}</span>}</div>
    <blockquote>“{item.quote}”</blockquote>
    <p>{item.context}</p>
    <a href={url} target="_blank" rel="noreferrer">Open the SEC filing ↗</a>
  </div>;
}

function AnalysisPanel({ analysis, evidence, url, onRecorded }: { analysis: Analysis; evidence: Evidence[]; url: string; onRecorded: () => void }) {
  const statusLabel = analysis.status === 'live' ? 'Live model response'
    : analysis.status === 'cached' ? 'Cached response for this session'
      : analysis.status === 'recorded' ? 'Recorded example · not a live provider response'
        : 'Analysis unavailable';

  if (analysis.status === 'unavailable') return <article className="analysis-result paper-card">
    <p className="analysis-label">{statusLabel}</p>
    <p>{analysis.reason || 'The AI review is not available. The mechanical score and filing evidence remain usable.'}</p>
    {analysis.recordedExampleAvailable && <button className="recorded-example-button" type="button" onClick={onRecorded}>Show recorded example for this exact thesis ↗</button>}
  </article>;

  const evidenceMap = new Map(evidence.map((item) => [item.id, item]));
  const groups: Array<[string, string[]]> = [
    ['Evidence for the numeric result', analysis.metricSupportEvidenceIds],
    ['Evidence against the numeric result', analysis.metricCounterEvidenceIds],
    ['Evidence for the stated reason', analysis.reasonSupportEvidenceIds],
    ['Evidence against the stated reason', analysis.reasonCounterEvidenceIds],
  ];
  const stanceLabel: Record<EvidenceStance, string> = {
    supports: 'Supports',
    contradicts: 'Contradicts',
    mixed: 'Mixed evidence',
    insufficient: 'Insufficient evidence'
  };

  return <article className="analysis-result paper-card">
    <p className="analysis-label">{statusLabel}</p>
    {analysis.status === 'recorded' && <p className="recorded-provenance">{analysis.recordedBy} · {analysis.recordedAt}. {analysis.runType}</p>}
    <h4>{analysis.interpretation}</h4>
    <p>{analysis.reasonAssessment}</p>
    <p className="analysis-label">Evidence stance</p>
    <div className="analysis-stance-grid">
      <div><span>Numeric claim</span><strong className={`stance-${analysis.metricEvidenceStance}`}>{stanceLabel[analysis.metricEvidenceStance]}</strong></div>
      <div><span>Stated reason</span><strong className={`stance-${analysis.reasonEvidenceStance}`}>{stanceLabel[analysis.reasonEvidenceStance]}</strong></div>
    </div>
    <div className="analysis-evidence-grid">
      {groups.map(([label, ids]) => <section className="analysis-evidence-group" key={label}>
        <p className="analysis-label">{label}</p>
        {!ids.length && <p className="empty-history">No supplied passage was assigned here; the excerpts may be insufficient.</p>}
        {ids.map((id) => {
          const item = evidenceMap.get(id);
          return item ? <EvidencePassage key={`${label}-${id}`} item={item} url={url} /> : null;
        })}
      </section>)}
    </div>
    {analysis.limitations.length > 0 && <>
      <p className="analysis-label">Limitations</p>
      <ul>{analysis.limitations.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
    </>}
    <p className="analysis-label">Next question</p>
    <p>{analysis.followUp}</p>
  </article>;
}

function App() {
  const [data, setData] = useState<CaseData | null>(null);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [metric, setMetric] = useState<Metric>('pretax-margin-change');
  const [direction, setDirection] = useState<Direction>('at-most');
  const [threshold, setThreshold] = useState('-3.0');
  const [rationale, setRationale] = useState(SAMPLE_REASON);
  const [revisionNote, setRevisionNote] = useState('');
  const [confidenceIncluded, setConfidenceIncluded] = useState(false);
  const [confidence, setConfidence] = useState(60);
  const [isRevising, setIsRevising] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [loadError, setLoadError] = useState('');
  const [analysisState, setAnalysisState] = useState('Live analysis status not checked');
  const [followUp, setFollowUp] = useState('Track incentive intensity alongside average selling prices and homebuilding margin.');
  const resultsRef = useRef<HTMLElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const caseResponse = await api<CaseData>('/api/case');
        const history = await api<{ attempts: Attempt[] }>('/api/history');
        if (!active) return;
        setData(caseResponse);
        setAttempts(history.attempts);
        const last = history.attempts.at(-1) || null;
        setAttempt(last);
        if (last) {
          setMetric(last.metric);
          setDirection(last.direction);
          setThreshold(String(last.threshold));
          setRationale(last.rationale);
        }
        if (last?.status === 'revealed' && last.reveal) setReveal(last.reveal);
      } catch (error) {
        if (active) setLoadError(error instanceof Error ? error.message : 'Case data could not be loaded.');
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  const claimPreview = useMemo(() => {
    const name = metric === 'revenue-growth' ? 'revenue growth' : 'margin change';
    const numericThreshold = Number(threshold || 0);
    return `Next fiscal Q3 year-over-year ${name} ${directionSymbol(direction)} ${formatThreshold(numericThreshold, metric)}`;
  }, [direction, metric, threshold]);

  const historyAttempts = useMemo(() => [...attempts].sort((a, b) => a.sequence - b.sequence), [attempts]);
  const currentYear = reveal ? Number(reveal.filing.fiscalPeriod.match(/\d{4}/)?.[0]) : null;
  const currentPeriod = reveal?.filing.fiscalPeriod.replace(/^Fiscal /, '') || '';
  const priorPeriod = currentYear ? currentPeriod.replace(String(currentYear), String(currentYear - 1)) : '';
  const score = reveal?.score;
  const scoreMetric = attempt?.metric || metric;
  const factValueLabel = scoreMetric === 'revenue-growth' ? 'revenue' : 'pre-tax margin';

  function syncAttempts(nextAttempt: Attempt) {
    setAttempts((previous) => [...previous.filter((item) => item.id !== nextAttempt.id), nextAttempt].sort((a, b) => a.sequence - b.sequence));
    setAttempt(nextAttempt);
  }

  async function handleLock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFormError('');
    try {
      const result = await api<{ attempt: Attempt }>('/api/attempts', {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: crypto.randomUUID(), metric, direction, threshold: Number(threshold), rationale: rationale.trim(),
          confidence: confidenceIncluded ? confidence : null, revisionNote: isRevising ? revisionNote.trim() : '',
        }),
      });
      syncAttempts(result.attempt);
      setReveal(null);
      setAnalysis(null);
      setAnalysisState('Provider status is checked when you request a review.');
      setIsRevising(false);
      setAnnouncement(`Forecast locked as attempt ${result.attempt.sequence}.`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'The forecast could not be locked.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReveal() {
    if (!attempt || busy) return;
    setBusy(true);
    try {
      const result = await api<{ attempt: Attempt; reveal: Reveal }>(`/api/attempts/${encodeURIComponent(attempt.id)}/reveal`, { method: 'POST', body: '{}' });
      syncAttempts(result.attempt);
      setReveal(result.reveal);
      setAnalysis(null);
      setAnalysisState('Provider status is checked when you request a review.');
      setAnnouncement('Next filing revealed. The forecast result and source passages are now visible.');
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      setAnnouncement(error instanceof Error ? error.message : 'The filing could not be opened.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalysis() {
    if (!attempt || !reveal || busy) return;
    setBusy(true);
    setAnalysisState('Checking live analysis availability…');
    try {
      const result = await api<{ analysis: Analysis }>(`/api/attempts/${encodeURIComponent(attempt.id)}/analyze`, { method: 'POST', body: '{}' });
      setAnalysis(result.analysis);
      if (result.analysis.status === 'unavailable') {
        setAnalysisState(result.analysis.recordedExampleAvailable
          ? 'Live analysis is unavailable. A fixed recorded example matches this exact default thesis.'
          : 'No live analysis was returned. Score is unchanged.');
      } else if (result.analysis.status === 'live') setAnalysisState('Live review complete · score unchanged.');
      else if (result.analysis.status === 'cached') setAnalysisState('Cached review · score unchanged.');
      else if (result.analysis.status === 'recorded') {
        setAnalysisState('Recorded Codex example · exact default thesis · not a live provider call.');
        setFollowUp(result.analysis.followUp);
      }
      if (result.analysis.status === 'live' || result.analysis.status === 'cached') setFollowUp(result.analysis.followUp);
    } catch (error) {
      setAnalysis({ status: 'unavailable', reason: error instanceof Error ? error.message : 'The AI review is not available.' });
      setAnalysisState('No live analysis was returned. Score is unchanged.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordedExample() {
    if (!attempt || busy) return;
    setBusy(true);
    try {
      const result = await api<{ analysis: Analysis }>(`/api/attempts/${encodeURIComponent(attempt.id)}/recorded-example`, { method: 'POST', body: '{}' });
      setAnalysis(result.analysis);
      if (result.analysis.status !== 'unavailable') setFollowUp(result.analysis.followUp);
      setAnalysisState('Recorded Codex example · exact default thesis · not a live provider call.');
    } catch (error) {
      setAnalysis({ status: 'unavailable', reason: error instanceof Error ? error.message : 'The recorded example could not be opened.' });
      setAnalysisState('No live analysis was returned. Score is unchanged.');
    } finally {
      setBusy(false);
    }
  }

  function beginRevision() {
    setAttempt(null);
    setReveal(null);
    setAnalysis(null);
    setIsRevising(true);
    setRevisionNote('');
    setRationale('');
    setFormError('');
    setThreshold(metric === 'revenue-growth' ? '-10.0' : '-3.0');
    setConfidenceIncluded(false);
    setAnnouncement('Write a revised thesis and explain what changed.');
    window.setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.querySelector<HTMLTextAreaElement>('#rationale')?.focus();
    }, 0);
  }

  function loadExample() {
    setMetric('pretax-margin-change');
    setDirection('at-most');
    setThreshold('-3.0');
    setRationale(SAMPLE_REASON);
    setFormError('');
    document.querySelector<HTMLTextAreaElement>('#rationale')?.focus();
  }

  if (!data) return <>
    <Header />
    <main className="loading-shell"><p className="eyebrow">Investment research, with a memory</p><h1>Can the next filing prove you wrong?</h1><p role={loadError ? 'alert' : 'status'}>{loadError || 'Loading the historical filing…'}</p></main>
  </>;

  const chartChange = metric === 'revenue-growth' ? data.initialComparisons.revenueGrowth : data.initialComparisons.marginChange;
  const metricLabel = metric === 'revenue-growth' ? 'Homebuilding revenue' : 'Homebuilding pre-tax margin';

  return <>
    <Header />
    <main>
      <div className="screen-reader" role="status" aria-live="polite">{announcement}</div>
      <section className="intro" aria-labelledby="page-title">
        <div className="intro-copy">
          <p className="eyebrow">Investment research, with a memory</p>
          <h1 id="page-title">Can the next filing<br className="desktop-break" /> prove you wrong?</h1>
          <p className="intro-deck">Make a forecast from an earlier quarter. Lock it. Then let the next filing challenge your number <em>and</em> your reasoning.</p>
        </div>
        <div className="sequence" aria-label="Three steps">
          <div className={`sequence-step ${attempt ? '' : 'active'}`}><span>01</span><b>Read</b><small>Past filing</small></div>
          <div className="sequence-rule" aria-hidden="true" />
          <div className={`sequence-step ${attempt && !reveal ? 'active' : ''}`}><span>02</span><b>Lock</b><small>Your forecast</small></div>
          <div className="sequence-rule" aria-hidden="true" />
          <div className={`sequence-step ${reveal ? 'active' : ''}`}><span>03</span><b>Reveal</b><small>Next filing</small></div>
        </div>
      </section>

      <section className="case-strip" aria-label="Selected company and filing">
        <div className="company-lockup"><span className="ticker">{data.ticker}</span><div><strong>{data.company}</strong><small>{data.segment} · United States</small></div></div>
        <div className="case-meta"><span className="meta-label">READING AS OF</span><strong>{dateLabel(data.filingDate, { month: 'short', day: 'numeric', year: 'numeric' })}</strong><small>{data.fiscalPeriod} · ended {dateLabel(data.periodEnd, { month: 'long', day: 'numeric', year: 'numeric' })}</small></div>
        <div className="blind-badge"><span className="lock-icon" aria-hidden="true">▣</span><div><strong>{reveal ? 'Next filing revealed' : attempt ? 'Next filing is hidden' : 'Next filing is hidden'}</strong><small>{reveal ? `${reveal.filing.fiscalPeriod} · opened in this session` : 'Until your forecast is locked'}</small></div></div>
      </section>

      <div className="workspace">
        <section className="reading-column" aria-labelledby="reading-title">
          <div className="section-heading"><div><p className="eyebrow">01 / The information set</p><h2 id="reading-title">What did you know then?</h2></div><a className="source-link" href={data.filingUrl} target="_blank" rel="noreferrer">Open original 10-Q <span aria-hidden="true">↗</span></a></div>
          <article className="paper-card chart-card">
            <div className="card-topline"><div><span className="card-kicker">SAME QUARTER · YEAR OVER YEAR</span><h3 id="chart-metric-label">{metricLabel}</h3></div><span className="unit-tag">{metric === 'revenue-growth' ? 'USD millions' : 'percent of revenue'}</span></div>
            <div className="chart-wrap"><HistoricalChart data={data} metric={metric} /></div>
            <div className="chart-caption"><span><i className="legend-dot" aria-hidden="true" />From the filing available on {dateLabel(data.filingDate, { month: 'long', day: 'numeric', year: 'numeric' })}</span><span>Year-over-year change: {formatMetric(chartChange, metric)}</span></div>
            <p className="definition-note">{metric === 'revenue-growth'
              ? <>Revenue is the homebuilding segment’s quarterly net sales, compared with the same fiscal quarter one year earlier.</>
              : <>The filing’s “Operating Margin Analysis” reports homebuilding <strong>pre-tax income</strong> as a share of segment revenue. This replay uses that precise measure.</>}</p>
          </article>
          <article className="paper-card excerpt-card">
            <div className="excerpt-header"><span className="card-kicker">FROM MANAGEMENT’S DISCUSSION</span><span className="page-ref">Filing excerpt</span></div>
            <blockquote>“{data.excerpt.text}”</blockquote><p className="quote-context">{data.excerpt.context}</p>
            <details className="source-details"><summary>Source details</summary><p>{data.filingForm}, {data.fiscalPeriod}; Management’s Discussion and Analysis. Snapshot filed {data.filingDate}.</p><a href={data.filingUrl} target="_blank" rel="noreferrer">Open the SEC filing ↗</a></details>
          </article>
          <div className="data-note"><span aria-hidden="true">i</span><p>Fiscal quarters are compared with the same fiscal quarter one year earlier. The initial view contains only the March 2025 filing snapshot. This is a learning exercise, not a secure blind trial.</p></div>
        </section>

        <section className="forecast-column" aria-labelledby="forecast-title">
          {!attempt && <>
            <div className="section-heading forecast-heading"><div><p className="eyebrow">02 / {isRevising ? 'Your revision' : 'Your call'}</p><h2 id="forecast-title">{isRevising ? 'Revise your prediction' : 'Make a prediction'}</h2></div>{!isRevising && <button className="text-button" type="button" onClick={loadExample}>Load example ↻</button>}</div>
            <form ref={formRef} className="paper-card forecast-card" onSubmit={handleLock}>
              <label className="field-label" htmlFor="metric">Choose a measure</label>
              <select id="metric" name="metric" value={metric} onChange={(event) => { const value = event.target.value as Metric; setMetric(value); setThreshold(value === 'revenue-growth' ? '-10.0' : '-3.0'); if (rationale === SAMPLE_REASON) setRationale(''); }}>
                <option value="pretax-margin-change">Homebuilding pre-tax margin change</option><option value="revenue-growth">Homebuilding revenue growth</option>
              </select>
              <p className="field-hint">{metric === 'revenue-growth' ? 'Quarterly homebuilding revenue growth versus the same fiscal quarter one year earlier.' : 'Change in homebuilding pre-tax margin, in percentage points, versus the same quarter last year.'}</p>
              <label className="field-label" htmlFor="direction">My threshold</label>
              <div className="threshold-row"><select id="direction" name="direction" aria-label="Threshold direction" value={direction} onChange={(event) => setDirection(event.target.value as Direction)}><option value="at-least">At least · ≥</option><option value="at-most">At most · ≤</option></select><input id="threshold" name="threshold" type="number" step="0.1" min="-100" max="100" value={threshold} onChange={(event) => setThreshold(event.target.value)} required /><span className="unit-suffix">{metric === 'revenue-growth' ? '%' : 'pp'}</span></div>
              <div className="inequality-preview" aria-live="polite"><span className="preview-label">YOU ARE PREDICTING</span><strong>{claimPreview}</strong><small>Comparison: Fiscal Q3 2024 versus Fiscal Q3 2025 · same quarter, one year apart.</small><small>The FY25 Q2 {metric === 'revenue-growth' ? 'revenue growth' : 'margin change'} was {formatMetric(metric === 'revenue-growth' ? data.initialComparisons.revenueGrowth : data.initialComparisons.marginChange, metric)}.</small></div>
              <label className="field-label" htmlFor="rationale">Why do you believe this?</label><textarea id="rationale" name="rationale" rows={4} maxLength={600} required value={rationale} onChange={(event) => setRationale(event.target.value)} />
              <div className="text-count"><span>Use a reason you can revisit later.</span><span>{rationale.length} / 600</span></div>
              {isRevising && <div>
                <label className="field-label" htmlFor="revision-note">What changed in this revision?</label><textarea id="revision-note" name="revision-note" rows={2} maxLength={400} minLength={8} placeholder="Name the evidence or assumption you changed." value={revisionNote} onChange={(event) => setRevisionNote(event.target.value)} required />
                <div className="text-count"><span>This note is saved with the new attempt.</span><span>{revisionNote.length} / 400</span></div>
              </div>}
              <label className="field-label confidence-label" htmlFor="confidence">Confidence <span className="optional">optional</span></label>
              <div className="confidence-row"><label className="confidence-toggle"><input type="checkbox" checked={confidenceIncluded} onChange={(event) => setConfidenceIncluded(event.target.checked)} /> Include</label><input id="confidence" name="confidence" type="range" min={0} max={100} value={confidence} disabled={!confidenceIncluded} onChange={(event) => setConfidence(Number(event.target.value))} /><output htmlFor="confidence">{confidenceIncluded ? `${confidence}%` : '—'}</output></div>
              <p className="consent-note">After reveal, you can ask the live AI to review your locked reasoning against short filing passages. If enabled, that text is sent to the configured model provider.</p>
              <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Locking…' : 'Lock this forecast'} <span aria-hidden="true">→</span></button>
              <p className="lock-note"><span aria-hidden="true">▣</span> Once locked, this attempt cannot be edited. A revision creates a new attempt.</p>
              {formError && <p className="form-error" role="alert">{formError}</p>}
            </form>
          </>}
          {attempt?.status === 'locked' && <>
            <div className="section-heading forecast-heading"><div><p className="eyebrow">02 / Locked call</p><h2 id="forecast-title">Forecast locked</h2></div></div>
            <div className="after-lock paper-card">
              <div className="locked-stamp"><span aria-hidden="true">✓</span><span><b>Forecast locked</b><small>Attempt {attempt.sequence} · locked {new Date(attempt.lockedAt).toLocaleString()}</small></span></div>
              <p className="locked-claim">{attemptClaim(attempt)}</p><p className="locked-rationale">{attempt.revisionNote ? `Revision note: ${attempt.revisionNote} · ` : ''}Reason: {attempt.rationale}</p>
              <button className="primary-button reveal-button" type="button" onClick={handleReveal} disabled={busy}>{busy ? 'Opening filing…' : 'Reveal next filing'} <span aria-hidden="true">↓</span></button>
              <p className="lock-note">The saved forecast stays fixed while the later filing opens.</p>
            </div>
          </>}
          {attempt?.status === 'revealed' && reveal && <article className="revealed-thesis paper-card" aria-labelledby="revealed-thesis-title">
            <div className="locked-stamp"><span aria-hidden="true">✓</span><span><b>Locked before reveal</b><small>Attempt {attempt.sequence} · locked {new Date(attempt.lockedAt).toLocaleString()}</small></span></div>
            <p className="eyebrow revealed-thesis-eyebrow">02 / Your thesis</p><h3 id="revealed-thesis-title" className="revealed-claim">{attemptClaim(attempt)}</h3><p className="revealed-rationale">{attempt.rationale}</p>
            {attempt.revisionNote && <p className="revealed-revision">Revision note: {attempt.revisionNote}</p>}
            {attempt.confidence != null && <p className="revealed-confidence">Confidence recorded before reveal: {attempt.confidence}%</p>}
            <p className="lock-note">This attempt is immutable. A revision starts a new attempt.</p>
          </article>}
        </section>
      </div>

      {attempt?.status === 'revealed' && reveal && score && <section ref={resultsRef} className="results-section" aria-labelledby="results-title">
        <div className="reveal-divider"><span /><div><small>03 / THE NEXT FILING</small><strong>Answer revealed</strong></div><span /></div>
        <div className="results-heading"><div><p className="eyebrow">NEXT FILING · {reveal.filing.fiscalPeriod.toUpperCase()} · FILED {reveal.filing.filingDate}</p><h2 id="results-title">The number. Then the reason.</h2></div><a className="source-link" href={reveal.filing.filingUrl} target="_blank" rel="noreferrer">Open next 10-Q <span aria-hidden="true">↗</span></a></div>
        <div className={`score-card is-${score.status}`}>
          <div className="score-status"><span className="score-symbol" aria-hidden="true">{score.status === 'met' ? '✓' : score.status === 'missed' ? '×' : '…'}</span><div><span className="score-verdict">{score.status === 'met' ? 'Met' : score.status === 'missed' ? 'Missed' : 'Cannot score'}</span><small>{score.status === 'cannot-score' ? score.reason : `${reveal.filing.fiscalPeriod} · same fiscal quarter comparison`}</small></div></div>
          <div className="score-number"><span>{formatMetric(score.actual, scoreMetric, 4)}</span><small>{attempt.metric === 'revenue-growth' ? 'Quarterly revenue growth' : 'Margin change'}</small></div>
          <div className="score-threshold"><span>{directionSymbol(attempt.direction)} {formatThreshold(attempt.threshold, attempt.metric)}</span><small>Locked threshold</small></div>
          <div className="score-gap"><span>{formatMetric(score.gap, scoreMetric, 4)}</span><small>Signed gap to threshold</small></div>
        </div>
        <div className="period-comparison" aria-label="Reported values used in the comparison"><span>{priorPeriod} baseline {factValueLabel}: {score.priorMetric == null ? 'N/A' : attempt.metric === 'revenue-growth' ? moneyM(score.priorMetric) : `${score.priorMetric.toFixed(4)}%`}</span><span className="comparison-arrow" aria-hidden="true">→</span><span>{currentPeriod} actual {factValueLabel}: {score.currentMetric == null ? 'N/A' : attempt.metric === 'revenue-growth' ? moneyM(score.currentMetric) : `${score.currentMetric.toFixed(4)}%`}</span></div>
        <div className="calculation-row"><details id="calculation"><summary>Show the arithmetic</summary><p>{attempt.metric === 'revenue-growth'
          ? `100 × (${moneyM(reveal.facts.current)} / ${moneyM(reveal.facts.prior)} − 1) = ${formatMetric(score.actual, attempt.metric, 8)}`
          : `100 × (${moneyM(reveal.facts.currentIncome)} / ${moneyM(reveal.facts.currentRevenue)} − ${moneyM(reveal.facts.priorIncome)} / ${moneyM(reveal.facts.priorRevenue)}) = ${formatMetric(score.actual, attempt.metric, 8)}`}</p><small>Calculated from the filing’s unrounded one-decimal USD-million statement amounts; display rounding happens after scoring.</small></details></div>
        <article className="paper-card evidence-card"><div className="evidence-title"><div><span className="card-kicker">PASSAGES FROM THE REVEALED FILING</span><h3>Read the source before the story</h3></div></div><p className="evidence-method">These excerpts are neutral inputs. If live AI review is enabled, it classifies their relevance to the numeric claim and the stated reason separately.</p><div>{reveal.evidence.map((item) => <EvidencePassage key={item.id} item={item} url={reveal.filing.filingUrl} />)}</div><p className="evidence-caveat">{reveal.caveat}</p></article>
        <div className="analysis-row"><div><p className="eyebrow">AI evidence review</p><h3>Did the explanation hold up?</h3><p>Scoring is mechanical. If enabled, the model reviews only the locked claim and indexed passages; it cannot change the result.</p></div><div className="analysis-action"><button className="secondary-button" type="button" onClick={handleAnalysis} disabled={busy}>{busy ? 'Reviewing…' : 'Review my reasoning with AI'} <span aria-hidden="true">↗</span></button><span className="analysis-state">{analysisState}</span></div></div>
        {analysis && <AnalysisPanel analysis={analysis} evidence={reveal.evidence} url={reveal.filing.filingUrl} onRecorded={handleRecordedExample} />}
        <section className="revision-card"><div><p className="eyebrow">A better next question</p><h3>What would change your mind next quarter?</h3><p>{followUp}</p></div><button className="secondary-button" type="button" onClick={beginRevision}>Write a revised thesis <span aria-hidden="true">→</span></button></section>
      </section>}

      <section className="history-section" aria-labelledby="history-title"><div className="section-heading"><div><p className="eyebrow">Your session</p><h2 id="history-title">Replay history</h2></div><span className="history-private">Anonymous session · 30-day retention</span></div><p className="history-retention">Locked forecasts and written reasons are stored with your session cookie and deleted after 30 days. If you request live AI review, the locked thesis and selected filing excerpts are sent to OpenAI.</p><div className="history-list">
        {!historyAttempts.length && <p className="empty-history">Your locked attempts will appear here.</p>}
        {historyAttempts.map((item) => {
          const status = item.status === 'revealed' ? item.reveal?.score.status || 'revealed' : 'locked';
          return <div className="history-row" key={item.id}><span>TRY {String(item.sequence).padStart(2, '0')}</span><span className="history-claim">{metricName(item.metric)} {directionSymbol(item.direction)} {formatThreshold(item.threshold, item.metric)}</span><span className="history-reason">{item.revisionNote ? `Revision: ${item.revisionNote} · ` : ''}{item.rationale || 'Reason not available'}</span><span className={`history-status ${status}`}>{status.replaceAll('-', ' ')}</span></div>;
        })}
      </div></section>
    </main>
    <footer><span>THESIS WATCH</span><p>For learning and research practice. Not investment advice.</p><a href="/api/health" target="_blank" rel="noreferrer">System status</a></footer>
  </>;
}

function Header() {
  return <header className="topbar"><a className="brand" href="/" aria-label="Thesis Watch home"><span className="brand-mark">TW</span><span>THESIS WATCH</span></a><div className="topbar-right"><span className="privacy-dot" aria-hidden="true" /><span>Historical replay</span><span className="top-sep">·</span><span>Educational use</span></div></header>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
