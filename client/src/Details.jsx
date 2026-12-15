import { fundBreakdown, investorBreakdown } from './ownership.js'

// Categorical palette, validated for colour-blind separation in this fixed order.
const PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const BANK = '#d6d6d6' // unallocated units, held by the Bank
// Colour follows the entity (its position in the full list), never its rank, so it's the same on every page.
// ponytail: colours repeat past 8 funds/investors; fold the tail into "Other" if the lists grow.
const colorOf = (list, id) => PALETTE[list.findIndex((x) => x.id === id) % PALETTE.length]
const pct = (share) => `${Math.round(share * 100)}%`
const Swatch = ({ color }) => <span className="swatch" style={{ background: color }} />
export const FundLink = ({ fund }) => <a href={`#/fund/${fund.id}`}>{fund.name}</a>
export const InvestorLink = ({ investor }) => <a href={`#/investor/${investor.id}`}>{investor.name}</a>

// SVG pie. Slices get a 2px white gap; hovering a slice shows its figures. The table beside it is the legend.
function Pie({ slices, label }) {
  const total = slices.reduce((sum, s) => sum + s.value, 0)
  let angle = -Math.PI / 2 // start at 12 o'clock
  return (
    <svg className="pie" viewBox="-1 -1 2 2" role="img" aria-label={label}>
      {slices.map((s) => {
        const title = <title>{`${s.label}: ${s.value} units (${pct(s.value / total)})`}</title>
        if (s.value === total) return <circle key={s.key} r="1" fill={s.color}>{title}</circle>
        const a0 = angle
        const a1 = (angle += (s.value / total) * 2 * Math.PI)
        const large = a1 - a0 > Math.PI ? 1 : 0
        const d = `M0 0 L${Math.cos(a0)} ${Math.sin(a0)} A1 1 0 ${large} 1 ${Math.cos(a1)} ${Math.sin(a1)} Z`
        return (
          <path key={s.key} d={d} fill={s.color} stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke">
            {title}
          </path>
        )
      })}
    </svg>
  )
}

const byId = (list, id) => list.find((x) => x.id === id) ?? { id, name: id }

// Newest first. Includes open (pending/processing) transactions, so it updates live as they close.
export function Transactions({ state, transactions }) {
  if (transactions.length === 0) return <p>No transactions yet.</p>
  return (
    <table>
      <thead><tr><th>Submitted</th><th>Investor</th><th>Fund</th><th>Action</th><th>Units</th><th>Status</th></tr></thead>
      <tbody>
        {[...transactions].reverse().map((t) => (
          <tr key={t.id}>
            <td><a href={`#/transaction/${t.id}`}>{new Date(t.submittedAt).toLocaleString()}</a></td>
            <td><InvestorLink investor={byId(state.investors, t.investorId)} /></td>
            <td>{state.funds.some((f) => f.id === t.fundId) ? <FundLink fund={byId(state.funds, t.fundId)} /> : <em>Deleted fund</em>}</td>
            <td>{t.type}</td>
            <td>{t.units}</td>
            <td>
              <span className={`status ${t.status}`}>{t.status}</span>
              {t.error && <div className="error"><small>{t.error}</small></div>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const NotFound = ({ what }) => <p>{what} not found. <a href="#/">Back to all funds</a></p>

export function FundPage({ state, id }) {
  const b = fundBreakdown(state, id)
  if (!b) return <NotFound what="Fund" />
  const { fund, stakes, unallocated, majority } = b
  const slices = [
    ...stakes.map((s) => ({ key: s.investor.id, label: s.investor.name, value: s.units, color: colorOf(state.investors, s.investor.id) })),
    { key: '_bank', label: 'Bank (unallocated)', value: unallocated, color: BANK },
  ].filter((s) => s.value > 0)

  return (
    <>
      <h2>{fund.name}</h2>
      <p>{fund.totalUnits} units · payout deadline {new Date(fund.payoutDeadline).toLocaleString()} · <a href={`#/transactions?fund=${fund.id}`}>Transactions</a> · <a href="#/manage">Edit settings</a></p>
      <p className="callout">
        {majority
          ? <>Majority stake: <InvestorLink investor={majority.investor} /> owns {pct(majority.share)}</>
          : <>Majority stake: Bank. No single investor holds the most units</>}
      </p>
      <div className="split">
        <Pie slices={slices} label={`Ownership of ${fund.name}`} />
        <table>
          <thead><tr><th>Investor</th><th>Units</th><th>Ownership</th></tr></thead>
          <tbody>
            {stakes.map((s) => (
              <tr key={s.investor.id}>
                <td><Swatch color={colorOf(state.investors, s.investor.id)} /><InvestorLink investor={s.investor} />{s === majority && <span className="badge">Majority</span>}</td>
                <td>{s.units}</td>
                <td>{pct(s.share)}</td>
              </tr>
            ))}
            {unallocated > 0 && (
              <tr><td><Swatch color={BANK} />Bank (unallocated){!majority && <span className="badge">Majority</span>}</td><td>{unallocated}</td><td>{pct(unallocated / fund.totalUnits)}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}

export function InvestorPage({ state, id }) {
  const b = investorBreakdown(state, id)
  if (!b) return <NotFound what="Investor" />
  const { investor, stakes, majorities } = b
  const totalUnits = stakes.reduce((sum, s) => sum + s.units, 0)

  return (
    <>
      <h2>{investor.name}</h2>
      <p className="callout">
        {majorities.length
          ? <>Majority stake in {majorities.length} fund{majorities.length > 1 && 's'}: {majorities.map((s, i) => <span key={s.fund.id}>{i > 0 && ', '}<FundLink fund={s.fund} /> ({pct(s.share)})</span>)}</>
          : 'No majority stakes.'}
      </p>
      {stakes.length === 0 ? (
        <p>No holdings yet.</p>
      ) : (
        <div className="split">
          <Pie
            slices={stakes.map((s) => ({ key: s.fund.id, label: s.fund.name, value: s.units, color: colorOf(state.funds, s.fund.id) }))}
            label={`${investor.name}'s units by fund`}
          />
          <table>
            <thead><tr><th>Fund</th><th>Units</th><th>Share of portfolio</th><th>Ownership of fund</th></tr></thead>
            <tbody>
              {stakes.map((s) => (
                <tr key={s.fund.id}>
                  <td><Swatch color={colorOf(state.funds, s.fund.id)} /><FundLink fund={s.fund} />{majorities.includes(s) && <span className="badge">Majority</span>}</td>
                  <td>{s.units}</td>
                  <td>{pct(s.units / totalUnits)}</td>
                  <td>{pct(s.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3>Transactions <small>(<a href={`#/transactions?investor=${investor.id}`}>filter and trade</a>)</small></h3>
      <Transactions state={state} transactions={state.transactions.filter((t) => t.investorId === investor.id)} />
    </>
  )
}
