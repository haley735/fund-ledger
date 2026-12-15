import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTrade, isLockedOut, unitsAvailable, TradeError } from './ledger.js';

const NOW = new Date('2027-01-01T00:00:00Z');
const state = () => ({
  funds: [
    { id: 'f1', name: 'Open', totalUnits: 100, payoutDeadline: '2027-06-01T00:00:00Z' },
    { id: 'f2', name: 'Closing', totalUnits: 100, payoutDeadline: '2027-01-02T00:00:00Z' }, // 24h away
  ],
  investors: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
  holdings: { f1: { a: 30 } },
  transactions: [],
});
const trade = (s, t) => applyTrade(s, { fundId: 'f1', investorId: 'a', ...t }, NOW, 48);

test('buy adds units and logs a transaction', () => {
  const next = trade(state(), { type: 'buy', units: 20 });
  assert.equal(next.holdings.f1.a, 50);
  assert.equal(next.transactions.length, 1);
});

test('one investor can hold many funds, one fund many investors', () => {
  let s = trade(state(), { type: 'buy', units: 10, investorId: 'b' });
  s = applyTrade(s, { fundId: 'f2', investorId: 'a', type: 'buy', units: 5 }, NOW, 0);
  assert.deepEqual(s.holdings, { f1: { a: 30, b: 10 }, f2: { a: 5 } });
});

test('cannot buy more than the 100-unit allotment', () => {
  assert.equal(unitsAvailable(state(), state().funds[0]), 70);
  assert.throws(() => trade(state(), { type: 'buy', units: 71 }), TradeError);
  assert.equal(trade(state(), { type: 'buy', units: 70 }).holdings.f1.a, 100);
});

test('sell removes units; selling everything clears the holding', () => {
  assert.equal(trade(state(), { type: 'sell', units: 10 }).holdings.f1.a, 20);
  assert.deepEqual(trade(state(), { type: 'sell', units: 30 }).holdings.f1, {});
});

test('cannot sell more than held', () => {
  assert.throws(() => trade(state(), { type: 'sell', units: 31 }), TradeError);
  assert.throws(() => trade(state(), { type: 'sell', units: 1, investorId: 'b' }), TradeError);
});

test('only whole, positive units', () => {
  for (const units of [0, -1, 1.5, '5', NaN]) {
    assert.throws(() => trade(state(), { type: 'buy', units }), TradeError, `units=${units}`);
  }
});

test('rejects unknown fund, investor, or type', () => {
  assert.throws(() => trade(state(), { type: 'buy', units: 1, fundId: 'x' }), TradeError);
  assert.throws(() => trade(state(), { type: 'buy', units: 1, investorId: 'x' }), TradeError);
  assert.throws(() => trade(state(), { type: 'gift', units: 1 }), TradeError);
});

test('trading locks inside the window before payout deadline', () => {
  const fund = state().funds[1];
  assert.equal(isLockedOut(fund, NOW, 48), true);
  assert.equal(isLockedOut(fund, NOW, 12), false);
  assert.throws(() => trade(state(), { type: 'buy', units: 1, fundId: 'f2' }), /locked/);
  // boundary: exactly at the cutoff is locked
  assert.equal(isLockedOut(fund, new Date('2027-01-01T00:00:00Z'), 24), true);
  assert.equal(isLockedOut(fund, new Date('2026-12-31T23:59:59Z'), 24), false);
});

test('does not mutate the input state', () => {
  const s = state();
  trade(s, { type: 'buy', units: 5 });
  assert.deepEqual(s, state());
});
