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
// `now` is when the trade was submitted: that's the moment the lockout is judged at.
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

// Fund settings shared by create and edit: a unique, non-blank name and a valid payout deadline.
function fundSettings(state, { name, payoutDeadline }, exceptId) {
  name = typeof name === 'string' ? name.trim() : '';
  if (!name) throw new LedgerError('Fund name is required');
  if (state.funds.some((f) => f.id !== exceptId && f.name.toLowerCase() === name.toLowerCase())) {
    throw new LedgerError(`A fund named ${name} already exists`);
  }
  const deadline = new Date(payoutDeadline);
  if (typeof payoutDeadline !== 'string' || Number.isNaN(deadline.getTime())) {
    throw new LedgerError('Payout deadline must be a valid date');
  }
  return { name, payoutDeadline: deadline.toISOString() };
}

const findFund = (state, id) => {
  const fund = state.funds.find((f) => f.id === id);
  if (!fund) throw new LedgerError(`Unknown fund: ${id}`);
  return fund;
};

// Returns a new state with the fund added (100 units, all unallocated), or throws LedgerError.
// Any valid deadline is allowed, even one inside the lockout window or in the past: trading is then
// simply locked, which is useful for simulating a payout.
export function addFund(state, input) {
  const settings = fundSettings(state, input);

  // Ids are never reused, in case history still mentions a deleted fund (possible in data from before deletion
  // required a fund with no transactions).
  const used = new Set([...state.funds.map((f) => f.id), ...state.transactions.map((t) => t.fundId)]);
  let n = state.funds.length + 1;
  while (used.has(`f${n}`)) n++;
  const next = structuredClone(state);
  next.funds.push({ id: `f${n}`, ...settings, totalUnits: FUND_UNITS });
  return next;
}

// Edits a fund's name and/or payout deadline. Omitted (or undefined) fields keep their current value.
// Like addFund, the deadline may be moved into the lockout window (locking trading) or back out of it.
export function updateFund(state, id, { name, payoutDeadline }) {
  const current = findFund(state, id);
  const settings = fundSettings(state, { name: name ?? current.name, payoutDeadline: payoutDeadline ?? current.payoutDeadline }, id);
  const next = structuredClone(state);
  next.funds = next.funds.map((f) => (f.id === id ? { ...f, ...settings } : f));
  return next;
}

// Removes a fund that has never been traded and that nobody holds units in.
// A fund with any transaction (even a rejected one) is kept, so its history always points at a real fund.
export function deleteFund(state, id) {
  const fund = findFund(state, id);
  const traded = state.transactions.filter((t) => t.fundId === id).length;
  if (traded > 0) {
    throw new LedgerError(`Can't delete ${fund.name}: it has ${traded} transaction${traded > 1 ? 's' : ''}. Funds with trading history are kept`);
  }
  const held = fund.totalUnits - unitsAvailable(state, fund);
  if (held > 0) throw new LedgerError(`Can't delete ${fund.name}: investors still hold ${held} units. They must sell first`);
  const next = structuredClone(state);
  next.funds = next.funds.filter((f) => f.id !== id);
  delete next.holdings[id];
  return next;
}
