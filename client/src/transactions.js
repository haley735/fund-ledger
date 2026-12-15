// Pure helpers for the transactions page. No React here, so `node --test` can check it.

export const STATUSES = ['pending', 'processing', 'completed', 'rejected', 'failed']
export const isOpen = (t) => t.status === 'pending' || t.status === 'processing'

// Filters live in the URL (#/transactions?fund=f1&status=rejected) so they can be linked to.
const FILTER_KEYS = ['status', 'fund', 'investor', 'type']
export function parseFilters(query = '') {
  const params = new URLSearchParams(query)
  return Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? '']))
}
export const filtersToQuery = (filters) =>
  new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString()

export function filterTransactions(transactions, { status, fund, investor, type }) {
  return transactions.filter(
    (t) =>
      (!status || t.status === status) &&
      (!fund || t.fundId === fund) &&
      (!investor || t.investorId === investor) &&
      (!type || t.type === type),
  )
}

export function countByStatus(transactions) {
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]))
  for (const t of transactions) counts[t.status] = (counts[t.status] ?? 0) + 1
  return counts
}

// How long a transaction waited for the lock, held it, and took overall (ms).
// A step still in progress counts up to `now`; a step that hasn't started (or wasn't recorded) is null.
export function timings(t, now = Date.now()) {
  const at = (iso) => (iso ? Date.parse(iso) : null)
  const [submitted, started, closed] = [at(t.submittedAt), at(t.startedAt), at(t.closedAt)]
  const span = (from, to, inProgress) => (from == null ? null : to != null ? to - from : inProgress ? now - from : null)
  return {
    waited: span(submitted, started, t.status === 'pending'),
    processing: span(started, closed, t.status === 'processing'),
    total: span(submitted, closed, isOpen(t)),
  }
}

export function formatDuration(ms) {
  if (ms == null) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
}
