import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countByStatus, filterTransactions, filtersToQuery, formatDuration, parseFilters, timings } from './transactions.js'

const txns = [
  { id: '1', fundId: 'f1', investorId: 'a', type: 'buy', status: 'completed' },
  { id: '2', fundId: 'f1', investorId: 'b', type: 'sell', status: 'rejected' },
  { id: '3', fundId: 'f2', investorId: 'a', type: 'buy', status: 'pending' },
]
const ids = (list) => list.map((t) => t.id)

test('filters combine, and empty filters match everything', () => {
  assert.deepEqual(ids(filterTransactions(txns, parseFilters(''))), ['1', '2', '3'])
  assert.deepEqual(ids(filterTransactions(txns, { fund: 'f1' })), ['1', '2'])
  assert.deepEqual(ids(filterTransactions(txns, { fund: 'f1', type: 'buy' })), ['1'])
  assert.deepEqual(ids(filterTransactions(txns, { investor: 'a', status: 'pending' })), ['3'])
  assert.deepEqual(ids(filterTransactions(txns, { status: 'failed' })), [])
})

test('filters round-trip through the URL query, ignoring unknown keys and blanks', () => {
  const filters = parseFilters('fund=f1&status=rejected&bogus=1')
  assert.deepEqual(filters, { status: 'rejected', fund: 'f1', investor: '', type: '' })
  assert.equal(filtersToQuery(filters), 'status=rejected&fund=f1')
  assert.equal(filtersToQuery(parseFilters('')), '')
})

test('countByStatus counts every status, including zeros', () => {
  assert.deepEqual(countByStatus(txns), { pending: 1, processing: 0, completed: 1, rejected: 1, failed: 0 })
})

test('timings for a closed transaction', () => {
  const t = { status: 'completed', submittedAt: '2027-01-01T00:00:00.000Z', startedAt: '2027-01-01T00:00:03.000Z', closedAt: '2027-01-01T00:00:04.500Z' }
  assert.deepEqual(timings(t), { waited: 3000, processing: 1500, total: 4500 })
})

test('timings count up to now for steps in progress, and are null when not started or not recorded', () => {
  const now = Date.parse('2027-01-01T00:00:10.000Z')
  const pending = { status: 'pending', submittedAt: '2027-01-01T00:00:00.000Z' }
  assert.deepEqual(timings(pending, now), { waited: 10000, processing: null, total: 10000 })
  const processing = { ...pending, status: 'processing', startedAt: '2027-01-01T00:00:08.000Z' }
  assert.deepEqual(timings(processing, now), { waited: 8000, processing: 2000, total: 10000 })
  // older transactions were saved before startedAt existed
  const legacy = { status: 'completed', submittedAt: '2027-01-01T00:00:00.000Z', closedAt: '2027-01-01T00:00:02.000Z' }
  assert.deepEqual(timings(legacy, now), { waited: null, processing: null, total: 2000 })
})

test('formatDuration', () => {
  assert.equal(formatDuration(null), '—')
  assert.equal(formatDuration(320), '320ms')
  assert.equal(formatDuration(1500), '1.5s')
  assert.equal(formatDuration(125_000), '2m 5s')
})
