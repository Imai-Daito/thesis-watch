import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreForecast, validateComparablePair, compareMarginChange } from '../src/score.ts';

const revenuePair = (current, prior, extra = {}) => ({
  current: { value: current, periodType: 'quarter', periodKey: 'FY2025-Q3', scope: 'homebuilding', unit: 'USD millions', ...extra.current },
  prior: { value: prior, periodType: 'quarter', periodKey: 'FY2024-Q3', scope: 'homebuilding', unit: 'USD millions', ...extra.prior }
});

test('revenue growth scores an equal at-least threshold as met', () => {
  const result = scoreForecast({ metric: 'revenue-growth', direction: 'at-least', threshold: 10, ...revenuePair(110, 100) });
  assert.equal(result.status, 'met');
  assert.ok(Math.abs(result.actual - 10) < 1e-12);
  assert.ok(Math.abs(result.gap) < 1e-12);
});

test('at-most includes equality and both directions compare the signed value', () => {
  const met = scoreForecast({ metric: 'revenue-growth', direction: 'at-most', threshold: -10, ...revenuePair(90, 100) });
  const missed = scoreForecast({ metric: 'revenue-growth', direction: 'at-least', threshold: -10, ...revenuePair(89.9, 100) });
  assert.equal(met.status, 'met');
  assert.equal(missed.status, 'missed');
});

test('margin change uses each quarter income divided by its own revenue', () => {
  const result = scoreForecast({ metric: 'pretax-margin-change', direction: 'at-least', threshold: -2, current: { income: 13, revenue: 100, periodType: 'quarter', periodKey: 'FY2025-Q3', scope: 'homebuilding', unit: 'USD millions' }, prior: { income: 15, revenue: 100, periodType: 'quarter', periodKey: 'FY2024-Q3', scope: 'homebuilding', unit: 'USD millions' } });
  assert.equal(result.status, 'met');
  assert.equal(result.actual, -2);
});

test('negative margins are valid and can be compared', () => {
  const result = scoreForecast({ metric: 'pretax-margin-change', direction: 'at-most', threshold: -1, current: { income: -5, revenue: 100, periodType: 'quarter', periodKey: 'FY2025-Q3', scope: 'homebuilding', unit: 'USD millions' }, prior: { income: -4, revenue: 100, periodType: 'quarter', periodKey: 'FY2024-Q3', scope: 'homebuilding', unit: 'USD millions' } });
  assert.equal(result.status, 'met');
  assert.equal(result.actual, -1);
});

test('a zero denominator abstains instead of scoring', () => {
  const result = scoreForecast({ metric: 'pretax-margin-change', direction: 'at-least', threshold: 0, current: { income: 2, revenue: 0, periodType: 'quarter', periodKey: 'FY2025-Q3', scope: 'homebuilding', unit: 'USD millions' }, prior: { income: 1, revenue: 10, periodType: 'quarter', periodKey: 'FY2024-Q3', scope: 'homebuilding', unit: 'USD millions' } });
  assert.equal(result.status, 'cannot-score');
  assert.equal(result.actual, null);
});

test('scoring uses the unrounded value at a display-rounding edge', () => {
  const result = scoreForecast({ metric: 'revenue-growth', direction: 'at-least', threshold: 0.5, ...revenuePair(1.004999999999, 1) });
  assert.ok(result.actual < 0.5);
  assert.equal(result.status, 'missed');
});

test('wrong fiscal quarter abstains', () => {
  const pair = revenuePair(100, 90, { prior: { periodKey: 'FY2024-Q2' } });
  assert.equal(scoreForecast({ metric: 'revenue-growth', direction: 'at-least', threshold: 0, ...pair }).status, 'cannot-score');
});

test('year-to-date totals abstain', () => {
  const pair = revenuePair(100, 90, { current: { periodType: 'ytd' } });
  assert.equal(scoreForecast({ metric: 'revenue-growth', direction: 'at-least', threshold: 0, ...pair }).status, 'cannot-score');
});

test('missing facts abstain', () => {
  const result = scoreForecast({ metric: 'revenue-growth', direction: 'at-least', threshold: 0, current: null, prior: null });
  assert.equal(result.status, 'cannot-score');
});

test('conflicting units or segment scopes abstain', () => {
  const wrongUnit = revenuePair(100, 90, { prior: { unit: 'USD thousands' } });
  const wrongScope = revenuePair(100, 90, { prior: { scope: 'consolidated' } });
  assert.equal(scoreForecast({ metric: 'revenue-growth', direction: 'at-least', threshold: 0, ...wrongUnit }).status, 'cannot-score');
  assert.equal(scoreForecast({ metric: 'revenue-growth', direction: 'at-least', threshold: 0, ...wrongScope }).status, 'cannot-score');
});

test('same-year and nonconsecutive-year comparisons are rejected', () => {
  const pair = revenuePair(100, 90, { prior: { periodKey: 'FY2022-Q3' } });
  assert.equal(validateComparablePair(pair.current, pair.prior).ok, false);
});

test('the demo margin calculation matches the source amounts before display rounding', () => {
  const result = compareMarginChange(1186.3, 8580.8, 1572.2, 9241.5);
  assert.ok(Math.abs(result - (-3.18733848629634)) < 1e-12);
});
