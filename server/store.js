import { readFile, writeFile, rename } from 'node:fs/promises';
import { applyTrade } from './ledger.js';

// JSON-file store. Every trade runs read -> validate -> write inside one mutex,
// so a second trade waits until the first is fully written (no lost updates, no oversell).
export function createStore(file) {
  // ponytail: one in-process lock over the whole file. Correct for a single server process only;
  // for multiple processes or per-fund parallelism, switch to SQLite (built-in node:sqlite) transactions.
  let queue = Promise.resolve();
  const withLock = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };

  const load = async () => JSON.parse(await readFile(file, 'utf8'));
  const save = async (state) => {
    await writeFile(file + '.tmp', JSON.stringify(state, null, 2));
    await rename(file + '.tmp', file); // atomic swap: a crash never leaves a half-written ledger
  };

  return {
    load,
    trade: (input, now) =>
      withLock(async () => {
        const next = applyTrade(await load(), input, now);
        await save(next);
        return next;
      }),
  };
}
