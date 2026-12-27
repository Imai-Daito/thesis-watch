export type Metric = 'revenue-growth' | 'pretax-margin-change';
export type Direction = 'at-least' | 'at-most';

export interface FinancialValue {
  periodType: string;
  periodKey: string;
  scope: string;
  unit: string;
  value?: number;
  income?: number;
  revenue?: number;
}

export interface ForecastScore {
  status: 'met' | 'missed' | 'cannot-score';
  actual: number | null;
  currentMetric?: number | null;
  priorMetric?: number | null;
  threshold?: number;
  gap: number | null;
  reason?: string;
  inequality?: '>=' | '<=';
}

type PairValidation = { ok: true } | { ok: false; reason: string };

export function validateComparablePair(current: FinancialValue | null | undefined, prior: FinancialValue | null | undefined): PairValidation {
  if (!current || !prior) return { ok: false, reason: 'A comparison period is missing.' };
  if (current.periodType !== 'quarter' || prior.periodType !== 'quarter') {
    return { ok: false, reason: 'Both values must be discrete fiscal quarters, not year-to-date totals.' };
  }
  const currentKey = /^FY(\d{4})-Q([1-4])$/.exec(current.periodKey || '');
  const priorKey = /^FY(\d{4})-Q([1-4])$/.exec(prior.periodKey || '');
  if (!currentKey || !priorKey || currentKey[2] !== priorKey[2] || Math.abs(Number(currentKey[1]) - Number(priorKey[1])) !== 1) {
    return { ok: false, reason: 'The values must come from the same fiscal quarter in different years.' };
  }
  if (current.scope !== prior.scope) return { ok: false, reason: 'The entity or segment scope differs.' };
  if (current.unit !== prior.unit) return { ok: false, reason: 'The reported units differ.' };
  return { ok: true };
}

export function scoreForecast({ metric, direction, threshold, current, prior }: { metric: Metric; direction: Direction; threshold: number; current: FinancialValue; prior: FinancialValue }): ForecastScore {
  if (!Number.isFinite(threshold)) return { status: 'cannot-score', actual: null, gap: null, reason: 'The threshold is missing or non-numeric.' };
  const pair = validateComparablePair(current, prior);
  if (!pair.ok) return { status: 'cannot-score', actual: null, gap: null, reason: pair.reason };

  let value;
  let currentMetric;
  let priorMetric;
  if (metric === 'revenue-growth') {
    if (typeof current.value !== 'number' || !Number.isFinite(current.value) || typeof prior.value !== 'number' || !Number.isFinite(prior.value) || prior.value <= 0 || current.value < 0) {
      return { status: 'cannot-score', actual: null, gap: null, reason: 'Revenue growth requires numeric revenue and a positive prior-year denominator.' };
    }
    currentMetric = current.value;
    priorMetric = prior.value;
    value = 100 * (current.value / prior.value - 1);
  } else if (metric === 'pretax-margin-change') {
    if (typeof current.income !== 'number' || typeof current.revenue !== 'number' || typeof prior.income !== 'number' || typeof prior.revenue !== 'number') {
      return { status: 'cannot-score', actual: null, threshold, gap: null, reason: 'Margin comparison requires numeric income and positive revenue denominators.' };
    }
    currentMetric = marginPercent(current.income, current.revenue);
    priorMetric = marginPercent(prior.income, prior.revenue);
    if (currentMetric === null || priorMetric === null) {
      return { status: 'cannot-score', actual: null, gap: null, reason: 'Margin comparison requires numeric income and positive revenue denominators.' };
    }
    value = currentMetric - priorMetric;
  } else {
    throw new Error(`Unsupported metric: ${metric}`);
  }

  // Treat only machine-precision noise as equality; do not round reported values before scoring.
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(value), Math.abs(threshold)) * 8;
  const met = direction === 'at-least' ? value >= threshold - epsilon : direction === 'at-most' ? value <= threshold + epsilon : null;
  if (met === null) throw new Error(`Unsupported direction: ${direction}`);
  return {
    status: met ? 'met' : 'missed',
    actual: value,
    currentMetric,
    priorMetric,
    threshold,
    gap: value - threshold,
    inequality: direction === 'at-least' ? '>=' : '<='
  };
}

export function marginPercent(preTaxIncome: number, revenue: number): number | null {
  if (!Number.isFinite(preTaxIncome) || !Number.isFinite(revenue) || revenue <= 0) return null;
  return 100 * preTaxIncome / revenue;
}

export function compareMarginChange(currentIncome: number, currentRevenue: number, priorIncome: number, priorRevenue: number): number | null {
  const current = marginPercent(currentIncome, currentRevenue);
  const prior = marginPercent(priorIncome, priorRevenue);
  if (current === null || prior === null) return null;
  return current - prior;
}

export function compareRevenueGrowth(currentRevenue: number, priorRevenue: number): number | null {
  if (!Number.isFinite(currentRevenue) || !Number.isFinite(priorRevenue) || priorRevenue <= 0 || currentRevenue < 0) return null;
  return 100 * (currentRevenue / priorRevenue - 1);
}
