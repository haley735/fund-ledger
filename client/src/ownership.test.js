import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fundBreakdown, investorBreakdown } from './ownership.js'

const state = {
  funds: [
    { id: 'f1', name: 'One', totalUnits: 100 },
    { id: 'f2', name: 'Two', totalUnits: 100 },
    { id: 'f3', name: 'Three', totalUnits: 100 },
    { id: 'tie', name: 'Tie', totalUnits: 100 },
    { id: 'unsold', name: 'Mostly unsold', totalUnits: 100 },
    { id: 'empty', name: 'Empty', totalUnits: 100 },
  ],
  investors: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }],
  holdings: {
    f1: { a: 40, b: 25 }, // a is largest (40 > 25 and > 35 unallocated), under 50% still counts
    f2: { a: 60, b: 20 },
    f3: { b: 30, a: 70 },
    tie: { a: 40, b: 40 }, // tie for the top -> Bank
    unsold: { a: 20, b: 10 }, // 70 unallocated beats every investor -> Bank
  },
}
const majorityOf = (fundId) => fundBreakdown(state, fundId).majority?.investor.id ?? 'bank'

test('fund breakdown: stakes largest first, unallocated units', () => {
  const f3 = fundBreakdown(state, 'f3')
  assert.deepEqual(f3.stakes.map((s) => [s.investor.id, s.units, s.share]), [['a', 70, 0.7], ['b', 30, 0.3]])
  assert.equal(f3.unallocated, 0)
  assert.equal(fundBreakdown(state, 'f1').unallocated, 35)
})

test('majority holder is the single largest investor, even under 50%', () => {
  assert.equal(majorityOf('f1'), 'a')
  assert.equal(majorityOf('f3'), 'a')
})

test('Bank is the majority holder on a tie, when unallocated units are largest, or with no investors', () => {
  assert.equal(majorityOf('tie'), 'bank')
  assert.equal(majorityOf('unsold'), 'bank')
  assert.equal(majorityOf('empty'), 'bank')
})

test('investor breakdown lists every fund where they are the majority holder', () => {
  const a = investorBreakdown(state, 'a')
  assert.deepEqual(a.stakes.map((s) => s.fund.id), ['f3', 'f2', 'f1', 'tie', 'unsold'])
  assert.deepEqual(a.majorities.map((s) => s.fund.id), ['f3', 'f2', 'f1'])
})

test('investor with no holdings or no majorities', () => {
  assert.deepEqual(investorBreakdown(state, 'c').stakes, [])
  assert.deepEqual(investorBreakdown(state, 'b').majorities, [])
})

test('unknown ids return null', () => {
  assert.equal(fundBreakdown(state, 'nope'), null)
  assert.equal(investorBreakdown(state, 'nope'), null)
})
