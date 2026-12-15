import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFund, applyTrade, deleteFund, updateFund, isLockedOut, unitsAvailable, LedgerError } from './ledger.js';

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

test('buy adds units', () => {
  assert.equal(trade(state(), { type: 'buy', units: 20 }).holdings.f1.a, 50);
});

test('one investor can hold many funds, one fund many investors', () => {
  let s = trade(state(), { type: 'buy', units: 10, investorId: 'b' });
  s = applyTrade(s, { fundId: 'f2', investorId: 'a', type: 'buy', units: 5 }, NOW, 0);
  assert.deepEqual(s.holdings, { f1: { a: 30, b: 10 }, f2: { a: 5 } });
});

test('cannot buy more than the 100-unit allotment', () => {
  assert.equal(unitsAvailable(state(), state().funds[0]), 70);
  assert.throws(() => trade(state(), { type: 'buy', units: 71 }), LedgerError);
  assert.equal(trade(state(), { type: 'buy', units: 70 }).holdings.f1.a, 100);
});

test('sell removes units; selling everything clears the holding', () => {
  assert.equal(trade(state(), { type: 'sell', units: 10 }).holdings.f1.a, 20);
  assert.deepEqual(trade(state(), { type: 'sell', units: 30 }).holdings.f1, {});
});

test('cannot sell more than held', () => {
  assert.throws(() => trade(state(), { type: 'sell', units: 31 }), LedgerError);
  assert.throws(() => trade(state(), { type: 'sell', units: 1, investorId: 'b' }), LedgerError);
});

test('only whole, positive units', () => {
  for (const units of [0, -1, 1.5, '5', NaN]) {
    assert.throws(() => trade(state(), { type: 'buy', units }), LedgerError, `units=${units}`);
  }
});

test('rejects unknown fund, investor, or type', () => {
  assert.throws(() => trade(state(), { type: 'buy', units: 1, fundId: 'x' }), LedgerError);
  assert.throws(() => trade(state(), { type: 'buy', units: 1, investorId: 'x' }), LedgerError);
  assert.throws(() => trade(state(), { type: 'gift', units: 1 }), LedgerError);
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

const newFund = (s, input) => addFund(s, { name: 'New Fund', payoutDeadline: '2027-06-01T00:00:00Z', ...input });

test('addFund creates a 100-unit fund with nothing allocated', () => {
  const next = newFund(state(), { name: '  New Fund  ' });
  const fund = next.funds.at(-1);
  assert.deepEqual(fund, { id: 'f3', name: 'New Fund', payoutDeadline: '2027-06-01T00:00:00.000Z', totalUnits: 100 });
  assert.equal(unitsAvailable(next, fund), 100);
  assert.equal(state().funds.length, 2, 'input state not mutated');
});

test('addFund ids never collide', () => {
  const s = state();
  s.funds[1].id = 'f3';
  assert.equal(newFund(s).funds.at(-1).id, 'f4');
});

test('addFund rejects missing or duplicate names', () => {
  for (const name of ['', '   ', undefined, 42]) assert.throws(() => newFund(state(), { name }), /name is required/);
  assert.throws(() => newFund(state(), { name: 'open' }), /already exists/);
});

test('addFund rejects invalid deadlines, but allows any real date', () => {
  for (const payoutDeadline of ['not a date', undefined, 123]) {
    assert.throws(() => newFund(state(), { payoutDeadline }), /valid date/);
  }
  // Inside the lockout window or in the past is allowed (for simulation): the fund just starts locked.
  for (const payoutDeadline of ['2027-01-02T00:00:00Z', '2026-12-01T00:00:00Z']) {
    assert.equal(isLockedOut(newFund(state(), { payoutDeadline }).funds.at(-1), NOW, 48), true);
  }
});

test('ids of deleted funds are never reused while history references them', () => {
  const s = state();
  s.transactions.push({ fundId: 'f3' }); // a deleted fund f3 still appears in history
  assert.equal(newFund(s).funds.at(-1).id, 'f4');
});

test('updateFund renames and moves the payout deadline', () => {
  const next = updateFund(state(), 'f1', { name: 'Renamed', payoutDeadline: '2027-09-01T00:00:00Z' });
  assert.deepEqual(next.funds[0], { id: 'f1', name: 'Renamed', totalUnits: 100, payoutDeadline: '2027-09-01T00:00:00.000Z' });
  assert.equal(state().funds[0].name, 'Open', 'input state not mutated');
});

test('updateFund keeps omitted fields and allows keeping its own name', () => {
  const next = updateFund(state(), 'f1', { name: 'OPEN' });
  assert.equal(next.funds[0].name, 'OPEN');
  assert.equal(next.funds[0].payoutDeadline, '2027-06-01T00:00:00.000Z');
  // explicitly undefined (as an API body without the field gives) also keeps the current value
  const moved = updateFund(state(), 'f1', { name: undefined, payoutDeadline: '2027-08-01T00:00:00Z' });
  assert.equal(moved.funds[0].name, 'Open');
});

test('updateFund validates like create', () => {
  assert.throws(() => updateFund(state(), 'nope', { name: 'X' }), /Unknown fund/);
  assert.throws(() => updateFund(state(), 'f1', { name: ' ' }), /name is required/);
  assert.throws(() => updateFund(state(), 'f1', { name: 'closing' }), /already exists/);
  assert.throws(() => updateFund(state(), 'f1', { payoutDeadline: 'soon' }), /valid date/);
});

test('a deadline can be moved into the lockout window (locking trading) and back out', () => {
  const locked = updateFund(state(), 'f1', { payoutDeadline: '2027-01-02T00:00:00Z' });
  assert.equal(isLockedOut(locked.funds[0], NOW, 48), true);
  assert.throws(() => trade(locked, { type: 'buy', units: 1 }), /locked/);
  const reopened = updateFund(locked, 'f1', { payoutDeadline: '2027-06-01T00:00:00Z' });
  assert.equal(trade(reopened, { type: 'buy', units: 1 }).holdings.f1.a, 31);
});

test('a locked fund can be renamed, or have its deadline pushed out of the window', () => {
  assert.equal(updateFund(state(), 'f2', { name: 'Still closing' }).funds[1].name, 'Still closing');
  const moved = updateFund(state(), 'f2', { payoutDeadline: '2027-03-01T00:00:00Z' });
  assert.equal(isLockedOut(moved.funds[1], NOW, 48), false);
});

test('deleteFund removes a fund nobody holds units in', () => {
  const next = deleteFund(state(), 'f2');
  assert.deepEqual(next.funds.map((f) => f.id), ['f1']);
  assert.equal(state().funds.length, 2, 'input state not mutated');
});

test('deleteFund refuses a fund with any transaction, even a rejected one', () => {
  const s = state();
  s.transactions.push({ id: 't1', fundId: 'f2', status: 'rejected' });
  assert.throws(() => deleteFund(s, 'f2'), /it has 1 transaction\. Funds with trading history are kept/);
  s.transactions.push({ id: 't2', fundId: 'f2', status: 'completed' });
  assert.throws(() => deleteFund(s, 'f2'), /2 transactions/);
  s.transactions = [{ id: 't3', fundId: 'f1', status: 'completed' }]; // another fund's history doesn't block
  assert.deepEqual(deleteFund(s, 'f2').funds.map((f) => f.id), ['f1']);
});

test('deleteFund refuses while investors hold units, or for an unknown fund', () => {
  assert.throws(() => deleteFund(state(), 'f1'), /investors still hold 30 units/);
  const sold = trade(state(), { type: 'sell', units: 30 });
  assert.deepEqual(deleteFund(sold, 'f1').holdings, {});
  assert.throws(() => deleteFund(state(), 'nope'), /Unknown fund/);
});
