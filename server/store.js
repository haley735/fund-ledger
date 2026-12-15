import { readFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { addFund, applyTrade, deleteFund, updateFund, LedgerError } from './ledger.js';

// JSON-file store with a transaction lifecycle:
//   pending    – accepted, waiting for the lock
//   processing – holds the lock: read -> validate -> write (`startedAt` = when it got the lock)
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
  // The lockout is judged at `submittedAt`: a trade queued while trading was open is honoured,
  // even if it reaches the front of the queue after the lockout starts. (`now` overrides it in tests.)
  function submit({ fundId, investorId, type, units }, now = new Date()) {
    const txn = { id: crypto.randomUUID(), fundId, investorId, type, units, status: 'pending', submittedAt: now.toISOString() };
    open.set(txn.id, txn);

    const done = withLock(async () => {
      txn.status = 'processing';
      txn.startedAt = new Date().toISOString();
      await sleep(processingMs); // simulated settlement time, so the lock is visible in the UI
      let next = await load();
      try {
        next = applyTrade(next, txn, new Date(txn.submittedAt));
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

  // Fund changes are written under the same lock as trades, so none can overwrite another.
  const write = (change) =>
    withLock(async () => {
      const next = change(await load());
      await save(next);
      return next;
    });
  const createFund = async (input) => (await write((s) => addFund(s, input))).funds.at(-1);
  const editFund = async (id, input) => (await write((s) => updateFund(s, id, input))).funds.find((f) => f.id === id);
  const removeFund = async (id) => { await write((s) => deleteFund(s, id)); };

  return { state, submit, createFund, editFund, removeFund };
}
