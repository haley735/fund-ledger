// Pure ledger rules. No I/O here, so every rule is unit-testable.

// Trading closes this many hours before a fund's payout deadline. Not final yet: tune here or via env.
export const LOCKOUT_HOURS = Number(process.env.LOCKOUT_HOURS ?? 48);

export class TradeError extends Error {}

export const unitsHeld = (state, fundId, investorId) => state.holdings[fundId]?.[investorId] ?? 0;

export function unitsAvailable(state, fund) {
  const held = Object.values(state.holdings[fund.id] ?? {}).reduce((a, b) => a + b, 0);
  return fund.totalUnits - held;
}

export function isLockedOut(fund, now = new Date(), lockoutHours = LOCKOUT_HOURS) {
  return now.getTime() >= new Date(fund.payoutDeadline).getTime() - lockoutHours * 3600_000;
}

// Returns a new state with the trade applied, or throws TradeError. Never mutates `state`.
export function applyTrade(state, { fundId, investorId, type, units }, now = new Date(), lockoutHours = LOCKOUT_HOURS) {
  if (!Number.isInteger(units) || units <= 0) throw new TradeError('Units must be a positive whole number');
  if (type !== 'buy' && type !== 'sell') throw new TradeError('Type must be "buy" or "sell"');
  const fund = state.funds.find((f) => f.id === fundId);
  if (!fund) throw new TradeError(`Unknown fund: ${fundId}`);
  if (!state.investors.some((i) => i.id === investorId)) throw new TradeError(`Unknown investor: ${investorId}`);
  if (isLockedOut(fund, now, lockoutHours)) {
    throw new TradeError(`${fund.name} is locked: trading closes ${lockoutHours}h before its payout deadline`);
  }

  const held = unitsHeld(state, fundId, investorId);
  if (type === 'buy' && units > unitsAvailable(state, fund)) {
    throw new TradeError(`Only ${unitsAvailable(state, fund)} units of ${fund.name} are available`);
  }
  if (type === 'sell' && units > held) throw new TradeError(`Investor holds only ${held} units of ${fund.name}`);

  const next = structuredClone(state);
  const newHeld = held + (type === 'buy' ? units : -units);
  next.holdings[fundId] ??= {};
  if (newHeld === 0) delete next.holdings[fundId][investorId];
  else next.holdings[fundId][investorId] = newHeld;
  next.transactions.push({ id: crypto.randomUUID(), fundId, investorId, type, units, at: now.toISOString() });
  return next;
}
