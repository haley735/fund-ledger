import { useEffect, useState } from 'react'
import { FundLink, FundPage, InvestorLink, InvestorPage, Transactions } from './Details.jsx'

const isLocked = (fund, hours) => Date.now() >= new Date(fund.payoutDeadline) - hours * 3600_000
const held = (state, fundId) => Object.values(state.holdings[fundId] ?? {}).reduce((a, b) => a + b, 0)

export default function App() {
  const [state, setState] = useState(null)
  const [form, setForm] = useState({ investorId: 'i1', fundId: 'f1', type: 'buy', units: 1 })
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState(null)

  const refresh = () => fetch('/api/state').then((r) => r.json()).then(setState)
  useEffect(() => { refresh() }, [])

  // Hash routes: #/ (home), #/fund/:id, #/investor/:id
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const onChange = () => { setHash(location.hash); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  const [, page, id] = hash.split('/')

  // While any transaction is still open, poll until the server closes it (completed / rejected).
  const hasOpen = state?.transactions.some((t) => t.status === 'pending' || t.status === 'processing')
  useEffect(() => {
    if (!hasOpen) return
    const id = setInterval(refresh, 500)
    return () => clearInterval(id)
  }, [hasOpen])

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
      setState((s) => ({ ...s, transactions: [...s.transactions, body] }))
      setMessage({ ok: true, text: 'Submitted, track it under Transactions' })
    } catch (err) {
      setMessage({ ok: false, text: err.message })
    } finally {
      setSending(false)
    }
  }

  if (!state) return <p>Loading…</p>
  const byId = (list, id) => list.find((x) => x.id === id) ?? { id, name: id }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  return (
    <main>
      <h1><a href="#/" className="home">Fund Ownership Ledger</a></h1>
      {page === 'fund' ? <FundPage state={state} id={id} />
        : page === 'investor' ? <InvestorPage state={state} id={id} />
        : <>
      <h2>Funds</h2>
      <table>
        <thead><tr><th>Fund</th><th>Payout deadline</th><th>Units held / total</th><th>Available</th><th>Trading</th></tr></thead>
        <tbody>
          {state.funds.map((f) => (
            <tr key={f.id}>
              <td><FundLink fund={f} /></td>
              <td>{new Date(f.payoutDeadline).toLocaleString()}</td>
              <td>{held(state, f.id)} / {f.totalUnits}</td>
              <td>{f.totalUnits - held(state, f.id)}</td>
              <td>{isLocked(f, state.lockoutHours) ? <span className="locked">Locked</span> : 'Open'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <NewFund lockoutHours={state.lockoutHours} onCreated={refresh} />

      <p>Investors: {state.investors.map((i, n) => <span key={i.id}>{n > 0 && ' · '}<InvestorLink investor={i} /></span>)}</p>

      <h2>Trade</h2>
      <form onSubmit={submit}>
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
      </form>
      {message && <p className={message.ok ? 'ok' : 'error'} role="status">{message.text}</p>}
      <p><small>Trading locks {state.lockoutHours}h before a fund's payout deadline.</small></p>

      <h2>Ownership</h2>
      <table>
        <thead><tr><th>Investor</th><th>Fund</th><th>Units</th><th>Ownership</th></tr></thead>
        <tbody>
          {state.funds.flatMap((f) =>
            Object.entries(state.holdings[f.id] ?? {}).map(([inv, units]) => (
              <tr key={f.id + inv}>
                <td><InvestorLink investor={byId(state.investors, inv)} /></td>
                <td><FundLink fund={f} /></td>
                <td>{units}</td>
                <td>{((units / f.totalUnits) * 100).toFixed(0)}%</td>
              </tr>
            )),
          )}
        </tbody>
      </table>

      <h2>Transactions</h2>
      <Transactions state={state} transactions={state.transactions} />
      </>}
    </main>
  )
}

// 100 units, all unallocated (held by the Bank) until investors buy in. Opens the new fund's page on success.
function NewFund({ lockoutHours, onCreated }) {
  const [name, setName] = useState('')
  const [deadline, setDeadline] = useState('')
  const [error, setError] = useState(null)
  const [sending, setSending] = useState(false)

  async function create(e) {
    e.preventDefault()
    setSending(true)
    setError(null)
    try {
      const res = await fetch('/api/funds', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, payoutDeadline: new Date(deadline).toISOString() }), // local time -> UTC
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      await onCreated()
      location.hash = `#/fund/${body.id}`
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <details className="new-fund">
      <summary>New fund</summary>
      <form onSubmit={create}>
        <label>Name
          <input required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>Payout deadline
          <input type="datetime-local" required value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
        <button disabled={sending}>Create fund (100 units)</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <p><small>The deadline must be more than {lockoutHours}h away, or the fund would open already locked.</small></p>
    </details>
  )
}
