import { readFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { addFund, applyTrade, LedgerError } from './ledger.js';

// JSON-file store with a transaction lifecycle:
//   pending    – accepted, waiting for the lock
//   processing – holds the lock: read -> validate -> write
//   completed | rejected – closed and written to the ledger file (rejected keeps its reason)
// Only one transaction is ever processing, so trades can't oversell or lose updates.
export function createStore(file, { processingMs = 0 } = {}) {
  // ponytail: one in-process lock over the whole file. Correct for a single server process only;
  // for multiple processes or per-fund parallelism, switch to SQLite (built-in node:sqlite) transactions.
  let queue = Promise.resolve();
  const withLock = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };

  // ponytail: open (pending/processing) transactions live in memory and are dropped on restart.
  // Persist them on submit if trades must survive a server crash.
  const open = new Map();

  const load = async () => JSON.parse(await readFile(file, 'utf8'));
  const save = async (state) => {
    await writeFile(file + '.tmp', JSON.stringify(state, null, 2));
    await rename(file + '.tmp', file); // atomic swap: a crash never leaves a half-written ledger
  };

  // Ledger plus still-open transactions, so callers can watch a transaction until it closes.
  async function state() {
    const s = await load();
    const closed = new Set(s.transactions.map((t) => t.id));
    s.transactions.push(...[...open.values()].filter((t) => !closed.has(t.id)));
    return s;
  }

  // Accepts a trade immediately. `txn` is updated in place as it moves through the lifecycle;
  // `done` resolves with the closed transaction (it never rejects).
  function submit({ fundId, investorId, type, units }, now) {
    const txn = { id: crypto.randomUUID(), fundId, investorId, type, units, status: 'pending', submittedAt: new Date().toISOString() };
    open.set(txn.id, txn);

    const done = withLock(async () => {
      txn.status = 'processing';
      await sleep(processingMs); // simulated settlement time, so the lock is visible in the UI
      let next = await load();
      try {
        next = applyTrade(next, txn, now ?? new Date());
        txn.status = 'completed';
      } catch (e) {
        if (!(e instanceof LedgerError)) throw e;
        txn.status = 'rejected';
        txn.error = e.message;
      }
      txn.closedAt = new Date().toISOString();
      next.transactions.push({ ...txn });
      await save(next);
      open.delete(txn.id);
      return txn;
    }).catch((e) => {
      console.error(e);
      txn.status = 'failed'; // left in `open` so the UI shows it; nothing was written to the ledger
      txn.error = 'Internal error';
      return txn;
    });

    return { txn, done };
  }

  // New funds are written under the same lock as trades, so neither can overwrite the other.
  const createFund = (input, now) =>
    withLock(async () => {
      const next = addFund(await load(), input, now ?? new Date());
      await save(next);
      return next.funds.at(-1);
    });

  return { state, submit, createFund };
}
