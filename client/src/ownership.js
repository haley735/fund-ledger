// Pure ownership views for the detail pages. No React here, so `node --test` can check it.
//
// Majority holder of a fund = the single investor holding the most units.
// Unallocated units sit with the Bank, so the Bank is the majority holder (majority = null) when
// no single investor holds more than every other investor AND more than the unallocated units
// (e.g. two investors tie for the top, or most of the fund is still unsold).

// Every investor's stake in one fund, largest first, plus the Bank's unallocated units and the majority holder.
export function fundBreakdown(state, fundId) {
  const fund = state.funds.find((f) => f.id === fundId)
  if (!fund) return null
  const stakes = Object.entries(state.holdings[fundId] ?? {})
    .map(([investorId, units]) => ({
      investor: state.investors.find((i) => i.id === investorId),
      units,
      share: units / fund.totalUnits,
    }))
    .sort((a, b) => b.units - a.units)
  const unallocated = fund.totalUnits - stakes.reduce((sum, s) => sum + s.units, 0)
  const [top, runnerUp] = stakes
  const majority = top && top.units > unallocated && top.units > (runnerUp?.units ?? 0) ? top : null
  return { fund, stakes, unallocated, majority }
}

// Every fund one investor holds, largest first, and all of the funds where they are the majority holder.
export function investorBreakdown(state, investorId) {
  const investor = state.investors.find((i) => i.id === investorId)
  if (!investor) return null
  const stakes = state.funds
    .filter((fund) => state.holdings[fund.id]?.[investorId])
    .map((fund) => {
      const units = state.holdings[fund.id][investorId]
      return { fund, units, share: units / fund.totalUnits }
    })
    .sort((a, b) => b.units - a.units)
  const majorities = stakes.filter((s) => fundBreakdown(state, s.fund.id).majority?.investor.id === investorId)
  return { investor, stakes, majorities }
}
