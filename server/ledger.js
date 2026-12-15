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

// A new or moved payout deadline can't land inside the lockout window (it would lock trading immediately).
function assertDeadlineOpen(settings, now, lockoutHours) {
  if (isLockedOut(settings, now, lockoutHours)) {
    throw new LedgerError(`Payout deadline must be more than ${lockoutHours}h away, or trading would lock immediately`);
  }
}

const findFund = (state, id) => {
  const fund = state.funds.find((f) => f.id === id);
  if (!fund) throw new LedgerError(`Unknown fund: ${id}`);
  return fund;
};

// Returns a new state with the fund added (100 units, all unallocated), or throws LedgerError.
export function addFund(state, input, now = new Date(), lockoutHours = LOCKOUT_HOURS) {
  const settings = fundSettings(state, input);
  assertDeadlineOpen(settings, now, lockoutHours);

  // Ids are never reused: a deleted fund's id may still appear in transaction history.
  const used = new Set([...state.funds.map((f) => f.id), ...state.transactions.map((t) => t.fundId)]);
  let n = state.funds.length + 1;
  while (used.has(`f${n}`)) n++;
  const next = structuredClone(state);
  next.funds.push({ id: `f${n}`, ...settings, totalUnits: FUND_UNITS });
  return next;
}

// Edits a fund's name and/or payout deadline. Omitted (or undefined) fields keep their current value.
export function updateFund(state, id, { name, payoutDeadline }, now = new Date(), lockoutHours = LOCKOUT_HOURS) {
  const current = findFund(state, id);
  const settings = fundSettings(state, { name: name ?? current.name, payoutDeadline: payoutDeadline ?? current.payoutDeadline }, id);
  const moved = new Date(settings.payoutDeadline).getTime() !== new Date(current.payoutDeadline).getTime();
  if (moved) assertDeadlineOpen(settings, now, lockoutHours);
  const next = structuredClone(state);
  next.funds = next.funds.map((f) => (f.id === id ? { ...f, ...settings } : f));
  return next;
}

// Removes a fund nobody holds units in. Its transactions stay in the history.
export function deleteFund(state, id) {
  const fund = findFund(state, id);
  const held = fund.totalUnits - unitsAvailable(state, fund);
  if (held > 0) throw new LedgerError(`Can't delete ${fund.name}: investors still hold ${held} units. They must sell first`);
  const next = structuredClone(state);
  next.funds = next.funds.filter((f) => f.id !== id);
  delete next.holdings[id];
  return next;
}
