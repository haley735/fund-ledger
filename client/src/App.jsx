import { useEffect, useState } from 'react'
import { FundLink, FundPage, InvestorLink, InvestorPage, Transactions } from './Details.jsx'
import { ManageFunds } from './Manage.jsx'
import { TransactionDetail, TransactionsPage } from './TransactionsPage.jsx'

const isLocked = (fund, hours) => Date.now() >= new Date(fund.payoutDeadline) - hours * 3600_000
const held = (state, fundId) => Object.values(state.holdings[fundId] ?? {}).reduce((a, b) => a + b, 0)

export default function App() {
  const [state, setState] = useState(null)

  const refresh = () => fetch('/api/state').then((r) => r.json()).then(setState)
  useEffect(() => { refresh() }, [])

  // Hash routes: #/ (home), #/fund/:id, #/investor/:id, #/manage, #/transactions?filters, #/transaction/:id
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    let path = location.hash.split('?')[0]
    const onChange = () => {
      setHash(location.hash)
      refresh() // fresh data per page
      if (location.hash.split('?')[0] !== path) window.scrollTo(0, 0) // not when only filters change
      path = location.hash.split('?')[0]
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  const [route, query = ''] = hash.split('?')
  const [, page, id] = route.split('/')

  // While any transaction is still open, poll until the server closes it (completed / rejected).
  const hasOpen = state?.transactions.some((t) => t.status === 'pending' || t.status === 'processing')
  useEffect(() => {
    if (!hasOpen) return
    const id = setInterval(refresh, 500)
    return () => clearInterval(id)
  }, [hasOpen])

  if (!state) return <p>Loading…</p>
  const byId = (list, id) => list.find((x) => x.id === id) ?? { id, name: id }

  return (
    <main>
      <header>
        <h1><a href="#/" className="home">Fund Ownership Ledger</a></h1>
        <nav><a href="#/">Overview</a> · <a href="#/transactions">Transactions</a> · <a href="#/manage">Manage funds</a></nav>
      </header>
      {page === 'fund' ? <FundPage state={state} id={id} />
        : page === 'investor' ? <InvestorPage state={state} id={id} />
        : page === 'manage' ? <ManageFunds state={state} refresh={refresh} />
        : page === 'transactions' ? <TransactionsPage state={state} query={query} refresh={refresh} />
        : page === 'transaction' ? <TransactionDetail state={state} id={id} />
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

      <p>Investors: {state.investors.map((i, n) => <span key={i.id}>{n > 0 && ' · '}<InvestorLink investor={i} /></span>)}</p>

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

      <h2>Recent transactions</h2>
      <Transactions state={state} transactions={state.transactions.slice(-5)} />
      <p><a href="#/transactions">All transactions and new trades →</a></p>
      </>}
    </main>
  )
}

