import { useState } from 'react'
import { FundLink } from './Details.jsx'

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  if (!res.ok) throw new Error((await res.json()).error)
  return res.status === 204 ? null : res.json()
}

// <input type="datetime-local"> works in local time without a zone; the API stores UTC.
const toLocalInput = (iso) => {
  const d = new Date(iso)
  return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
const toIso = (local) => new Date(local).toISOString()
const isLocked = (fund, hours) => Date.now() >= new Date(fund.payoutDeadline) - hours * 3600_000
// Shown next to a deadline input when the chosen date would lock (or already locks) trading.
function LockWarning({ deadline, lockoutHours }) {
  if (!deadline || !isLocked({ payoutDeadline: toIso(deadline) }, lockoutHours)) return null
  return <p><small className="locked">Within {lockoutHours}h of payout: trading will be locked. New trades are rejected; trades already queued still go through.</small></p>
}
const unitsHeld = (state, fundId) => Object.values(state.holdings[fundId] ?? {}).reduce((a, b) => a + b, 0)

export function ManageFunds({ state, refresh }) {
  return (
    <>
      <h2>Manage funds</h2>
      <p><small>Every fund has 100 units. Trading locks {state.lockoutHours}h before a fund's payout deadline; you can set a deadline inside that window to simulate a payout.</small></p>
      <NewFund refresh={refresh} lockoutHours={state.lockoutHours} />
      <h3>Existing funds</h3>
      {state.funds.length === 0 && <p>No funds yet.</p>}
      {state.funds.map((fund) => (
        // Keyed on the saved settings so the row resets to the server's values after every save.
        <FundSettings key={fund.id + fund.name + fund.payoutDeadline} fund={fund} state={state} refresh={refresh} />
      ))}
    </>
  )
}

function NewFund({ refresh, lockoutHours }) {
  const [name, setName] = useState('')
  const [deadline, setDeadline] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function create(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const fund = await api('POST', '/api/funds', { name, payoutDeadline: toIso(deadline) })
      await refresh()
      location.hash = `#/fund/${fund.id}`
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card" onSubmit={create}>
      <strong>New fund</strong>
      <div className="fields">
        <label>Name<input required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Payout deadline<input type="datetime-local" required value={deadline} onChange={(e) => setDeadline(e.target.value)} /></label>
        <button disabled={busy}>Create fund</button>
      </div>
      <LockWarning deadline={deadline} lockoutHours={lockoutHours} />
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

function FundSettings({ fund, state, refresh }) {
  const [name, setName] = useState(fund.name)
  const [deadline, setDeadline] = useState(toLocalInput(fund.payoutDeadline))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const held = unitsHeld(state, fund.id)
  const traded = state.transactions.filter((t) => t.fundId === fund.id).length // includes still-open trades
  const changed = name !== fund.name || deadline !== toLocalInput(fund.payoutDeadline)

  async function run(action) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await refresh() // a saved row remounts with the new values; a deleted one disappears
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const save = (e) => {
    e.preventDefault()
    // Send only what changed, so a rename never nudges the deadline (the input drops seconds).
    const changes = {}
    if (name !== fund.name) changes.name = name
    if (deadline !== toLocalInput(fund.payoutDeadline)) changes.payoutDeadline = toIso(deadline)
    run(() => api('PATCH', `/api/funds/${fund.id}`, changes))
  }
  const remove = () => {
    if (!window.confirm(`Delete ${fund.name}? This can't be undone.`)) return
    run(() => api('DELETE', `/api/funds/${fund.id}`))
  }

  return (
    <form className="card" onSubmit={save}>
      <div>
        <FundLink fund={fund} /> · {held} of {fund.totalUnits} units held
        {isLocked(fund, state.lockoutHours) && <> · <span className="locked">Trading locked</span></>}
      </div>
      <div className="fields">
        <label>Name<input required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Payout deadline<input type="datetime-local" required value={deadline} onChange={(e) => setDeadline(e.target.value)} /></label>
        <button disabled={busy || !changed}>Save changes</button>
        <button type="button" className="danger" disabled={busy || held > 0 || traded > 0} onClick={remove}>Delete</button>
      </div>
      <LockWarning deadline={deadline} lockoutHours={state.lockoutHours} />
      {traded > 0
        ? <p><small>Can't delete: this fund has {traded} transaction{traded > 1 && 's'}, and funds with trading history are kept.</small></p>
        : held > 0 && <p><small>Can't delete while investors hold units: they must sell first.</small></p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}
