// Pure ledger rules. No I/O here, so every rule is unit-testable.

// Trading closes this many hours before a fund's payout deadline. Not final yet: tune here or via env.
export const LOCKOUT_HOURS = Number(process.env.LOCKOUT_HOURS ?? 48);

// Every fund is created with this many units.
export const FUND_UNITS = 100;

// A rule was broken by the caller's input (shown to the user; HTTP 400).
export class LedgerError extends Error {}

export const unitsHeld = (state, fundId, investorId) => state.holdings[fundId]?.[investorId] ?? 0;

export function unitsAvailable(state, fund) {
  const held = Object.values(state.holdings[fund.id] ?? {}).reduce((a, b) => a + b, 0);
  return fund.totalUnits - held;
}

export function isLockedOut(fund, now = new Date(), lockoutHours = LOCKOUT_HOURS) {
  return now.getTime() >= new Date(fund.payoutDeadline).getTime() - lockoutHours * 3600_000;
}

// Returns a new state with holdings updated, or throws LedgerError. Never mutates `state`.
// The transaction record itself is written by the store (see store.js lifecycle).
export function applyTrade(state, { fundId, investorId, type, units }, now = new Date(), lockoutHours = LOCKOUT_HOURS) {
  if (!Number.isInteger(units) || units <= 0) throw new LedgerError('Units must be a positive whole number');
  if (type !== 'buy' && type !== 'sell') throw new LedgerError('Type must be "buy" or "sell"');
  const fund = state.funds.find((f) => f.id === fundId);
  if (!fund) throw new LedgerError(`Unknown fund: ${fundId}`);
  if (!state.investors.some((i) => i.id === investorId)) throw new LedgerError(`Unknown investor: ${investorId}`);
  if (isLockedOut(fund, now, lockoutHours)) {
    throw new LedgerError(`${fund.name} is locked: trading closes ${lockoutHours}h before its payout deadline`);
  }

  const held = unitsHeld(state, fundId, investorId);
  if (type === 'buy' && units > unitsAvailable(state, fund)) {
    throw new LedgerError(`Only ${unitsAvailable(state, fund)} units of ${fund.name} are available`);
  }
  if (type === 'sell' && units > held) throw new LedgerError(`Investor holds only ${held} units of ${fund.name}`);

  const next = structuredClone(state);
  const newHeld = held + (type === 'buy' ? units : -units);
  next.holdings[fundId] ??= {};
  if (newHeld === 0) delete next.holdings[fundId][investorId];
  else next.holdings[fundId][investorId] = newHeld;
  return next;
}

// Returns a new state with the fund added (100 units, all unallocated), or throws LedgerError.
export function addFund(state, { name, payoutDeadline }, now = new Date(), lockoutHours = LOCKOUT_HOURS) {
  name = typeof name === 'string' ? name.trim() : '';
  if (!name) throw new LedgerError('Fund name is required');
  if (state.funds.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
    throw new LedgerError(`A fund named ${name} already exists`);
  }
  const deadline = new Date(payoutDeadline);
  if (typeof payoutDeadline !== 'string' || Number.isNaN(deadline.getTime())) {
    throw new LedgerError('Payout deadline must be a valid date');
  }
  const fund = { name, totalUnits: FUND_UNITS, payoutDeadline: deadline.toISOString() };
  if (isLockedOut(fund, now, lockoutHours)) {
    throw new LedgerError(`Payout deadline must be more than ${lockoutHours}h away, or the fund opens already locked`);
  }

  let n = state.funds.length + 1;
  while (state.funds.some((f) => f.id === `f${n}`)) n++;
  const next = structuredClone(state);
  next.funds.push({ id: `f${n}`, ...fund });
  return next;
}
