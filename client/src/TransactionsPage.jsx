import { useState } from 'react'
import { FundLink, InvestorLink, Transactions } from './Details.jsx'
import { STATUSES, countByStatus, filterTransactions, filtersToQuery, formatDuration, isOpen, parseFilters, timings } from './transactions.js'

const byId = (list, id) => list.find((x) => x.id === id)

// #/transactions?status=&fund=&investor=&type=  (filters live in the URL so other pages can link to them)
export function TransactionsPage({ state, query, refresh }) {
  const filters = parseFilters(query)
  const setFilter = (key) => (e) => {
    const q = filtersToQuery({ ...filters, [key]: e.target.value })
    location.hash = `#/transactions${q ? `?${q}` : ''}`
  }
  const shown = filterTransactions(state.transactions, filters)
  const counts = countByStatus(shown)

  return (
    <>
      <h2>Transactions</h2>
      <TradeForm state={state} refresh={refresh} defaultFund={filters.fund} />

      <form className="fields filters" onSubmit={(e) => e.preventDefault()}>
        <label>Status
          <select value={filters.status} onChange={setFilter('status')}>
            <option value="">All</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label>Fund
          <select value={filters.fund} onChange={setFilter('fund')}>
            <option value="">All</option>
            {state.funds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label>Investor
          <select value={filters.investor} onChange={setFilter('investor')}>
            <option value="">All</option>
            {state.investors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
        <label>Action
          <select value={filters.type} onChange={setFilter('type')}>
            <option value="">All</option>
            <option value="buy">Buy</option>
            <option value="sell">Sell</option>
          </select>
        </label>
        {query && <a href="#/transactions">Clear filters</a>}
      </form>

      <p>
        {shown.length} of {state.transactions.length} transactions
        {STATUSES.filter((s) => counts[s]).map((s) => <span key={s}> · {counts[s]} {s}</span>)}
      </p>
      <Transactions state={state} transactions={shown} />
    </>
  )
}

// Submits a trade; it then shows up in the list as pending and updates live until it closes.
function TradeForm({ state, refresh, defaultFund }) {
  const [form, setForm] = useState({
    investorId: state.investors[0]?.id ?? '',
    fundId: defaultFund || state.funds[0]?.id || '',
    type: 'buy',
    units: 1,
  })
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState(null)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    setSending(true)
    setMessage(null)
    try {
      const res = await fetch('/api/trades', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, units: Number(form.units) }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      await refresh()
      setMessage({ ok: true, text: 'Submitted: it appears below as pending and updates as it moves through the queue' })
    } catch (err) {
      setMessage({ ok: false, text: err.message })
    } finally {
      setSending(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <strong>New trade</strong>
      <div className="fields">
        <label>Investor
          <select value={form.investorId} onChange={set('investorId')}>
            {state.investors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
        <label>Fund
          <select value={form.fundId} onChange={set('fundId')}>
            {state.funds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label>Action
          <select value={form.type} onChange={set('type')}>
            <option value="buy">Buy</option>
            <option value="sell">Sell</option>
          </select>
        </label>
        <label>Units
          <input type="number" min="1" step="1" required value={form.units} onChange={set('units')} />
        </label>
        <button disabled={sending}>Submit</button>
      </div>
      {message && <p className={message.ok ? 'ok' : 'error'} role="status">{message.text}</p>}
      <p><small>Trading locks {state.lockoutHours}h before a fund's payout deadline (judged when the trade is submitted).</small></p>
    </form>
  )
}

const when = (iso) => (iso ? new Date(iso).toLocaleString() : '—')

// #/transaction/:id: one transaction's journey through the queue.
export function TransactionDetail({ state, id }) {
  const t = state.transactions.find((x) => x.id === id)
  if (!t) return <p>Transaction not found. <a href="#/transactions">All transactions</a></p>
  const fund = byId(state.funds, t.fundId)
  const investor = byId(state.investors, t.investorId)
  const time = timings(t)
  const closed = !isOpen(t)

  return (
    <>
      <p><a href="#/transactions">← All transactions</a></p>
      <h2>
        {t.type === 'buy' ? 'Buy' : 'Sell'} {t.units} unit{t.units === 1 ? '' : 's'}{' '}
        <span className={`status ${t.status}`}>{t.status}</span>
      </h2>
      {t.error && <p className="callout error">{t.error}</p>}
      <dl className="facts">
        <dt>Investor</dt><dd>{investor ? <InvestorLink investor={investor} /> : t.investorId}</dd>
        <dt>Fund</dt><dd>{fund ? <FundLink fund={fund} /> : <em>Deleted fund</em>}</dd>
        <dt>Transaction id</dt><dd><code>{t.id}</code></dd>
      </dl>

      <h3>Lifecycle</h3>
      <ol className="lifecycle">
        <li className="done"><strong>Submitted</strong> {when(t.submittedAt)}</li>
        <li className={t.startedAt ? 'done' : 'todo'}>
          <strong>Got the lock</strong> {t.startedAt ? when(t.startedAt) : t.status === 'pending' ? 'waiting in the queue…' : 'not recorded'}
          {time.waited != null && <> · waited {formatDuration(time.waited)}</>}
        </li>
        <li className={closed ? 'done' : 'todo'}>
          <strong>{closed ? `Closed as ${t.status}` : 'Close'}</strong> {closed ? when(t.closedAt) : 'processing…'}
          {time.processing != null && <> · processing took {formatDuration(time.processing)}</>}
        </li>
      </ol>
      <p>Total time: {formatDuration(time.total)}{!closed && ' so far'}</p>
    </>
  )
}
