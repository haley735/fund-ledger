import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createStore } from './store.js';

const NOW = new Date('2027-01-01T00:00:00Z');

async function freshStore(opts) {
  const file = join(await mkdtemp(join(tmpdir(), 'ledger-')), 'db.json');
  await writeFile(file, JSON.stringify({
    funds: [{ id: 'f1', name: 'F', totalUnits: 100, payoutDeadline: '2030-01-01T00:00:00Z' }],
    investors: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    holdings: {},
    transactions: [],
  }));
  return Object.assign(createStore(file, opts), { file });
}
const submit = (store, investorId, type, units) => store.submit({ fundId: 'f1', investorId, type, units }, NOW);

test('concurrent buys cannot oversell: the lock serializes them', async () => {
  const store = await freshStore();
  const a = submit(store, 'a', 'buy', 60);
  const b = submit(store, 'b', 'buy', 60);
  assert.deepEqual([(await a.done).status, (await b.done).status], ['completed', 'rejected']);
  const s = await store.state();
  assert.deepEqual(s.holdings.f1, { a: 60 });
  assert.match(s.transactions[1].error, /Only 40 units/);
});

test('lifecycle: pending -> processing -> completed, second trade waits for the lock', async () => {
  const store = await freshStore({ processingMs: 80 });
  // real clock (no fixed `now`), so the lifecycle timestamps are comparable
  const first = store.submit({ fundId: 'f1', investorId: 'a', type: 'buy', units: 1 });
  const second = store.submit({ fundId: 'f1', investorId: 'b', type: 'buy', units: 1 });
  assert.equal(first.txn.status, 'pending');

  await sleep(20);
  assert.deepEqual((await store.state()).transactions.map((t) => t.status), ['processing', 'pending']);

  await second.done;
  const closed = (await store.state()).transactions;
  assert.deepEqual(closed.map((t) => t.status), ['completed', 'completed']);
  // timestamps are in lifecycle order, and the second trade waited for the first to release the lock
  for (const t of closed) assert.ok(t.submittedAt <= t.startedAt && t.startedAt <= t.closedAt);
  assert.ok(closed[1].startedAt >= closed[0].closedAt);
});

test('many concurrent trades all close, none lost', async () => {
  const store = await freshStore();
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) => submit(store, i % 2 ? 'a' : 'b', 'buy', 5).done),
  );
  assert.ok(results.every((t) => t.status === 'completed'));
  const s = await store.state();
  assert.deepEqual(s.holdings.f1, { a: 50, b: 50 });
  assert.equal(s.transactions.length, 20);
});

test('a rejected trade is recorded with its reason and does not block later trades', async () => {
  const store = await freshStore();
  const bad = await submit(store, 'a', 'sell', 1).done;
  assert.equal(bad.status, 'rejected');
  assert.match(bad.error, /holds only 0/);
  assert.equal((await submit(store, 'a', 'buy', 1).done).status, 'completed');
  assert.equal((await store.state()).holdings.f1.a, 1);
});

test('new funds are saved under the lock alongside trades, and are tradeable', async () => {
  const store = await freshStore();
  const trade = submit(store, 'a', 'buy', 10);
  const fund = await store.createFund({ name: 'Second', payoutDeadline: '2030-01-01T00:00:00Z' });
  await trade.done;
  assert.equal(fund.id, 'f2');
  const buy = await store.submit({ fundId: 'f2', investorId: 'b', type: 'buy', units: 5 }, NOW).done;
  assert.equal(buy.status, 'completed');
  const s = await store.state();
  assert.deepEqual(s.funds.map((f) => f.name), ['F', 'Second']);
  assert.deepEqual(s.holdings, { f1: { a: 10 }, f2: { b: 5 } });
  await assert.rejects(store.createFund({ name: 'second', payoutDeadline: '2030-01-01T00:00:00Z' }), /already exists/);
});

test('fund edits and deletes go through the lock, after queued trades', async () => {
  const store = await freshStore();
  const buy = submit(store, 'a', 'buy', 10);
  // queued behind the still-open buy, so the buy is written first and the delete sees it
  await assert.rejects(store.removeFund('f1'), /it has 1 transaction/);
  await buy.done;
  assert.equal((await store.editFund('f1', { name: 'Renamed' })).name, 'Renamed');
  // selling out doesn't make it deletable: it still has history
  await submit(store, 'a', 'sell', 10).done;
  await assert.rejects(store.removeFund('f1'), /it has 2 transactions/);

  // a fund that was never traded can be deleted
  const spare = await store.createFund({ name: 'Spare', payoutDeadline: '2030-01-01T00:00:00Z' });
  await store.removeFund(spare.id);
  assert.deepEqual((await store.state()).funds.map((f) => f.name), ['Renamed']);
});

test('a trade queued before the lockout is honoured even if processed after it starts', async () => {
  const store = await freshStore({ processingMs: 150 });
  // The cutoff (deadline - 48h) lands ~100ms from now, while trades are still queued.
  const deadline = new Date(Date.now() + 48 * 3600_000 + 100).toISOString();
  await store.editFund('f1', { payoutDeadline: deadline });

  const first = store.submit({ fundId: 'f1', investorId: 'a', type: 'buy', units: 1 }); // processed ~150ms
  const queued = store.submit({ fundId: 'f1', investorId: 'b', type: 'buy', units: 1 }); // processed ~300ms, after cutoff
  await sleep(150);
  const late = store.submit({ fundId: 'f1', investorId: 'a', type: 'buy', units: 1 }); // submitted after cutoff

  assert.equal((await first.done).status, 'completed');
  assert.ok(Date.now() > Date.parse(deadline) - 48 * 3600_000, 'cutoff passed while the trade waited');
  assert.equal((await queued.done).status, 'completed');
  const lateTxn = await late.done;
  assert.equal(lateTxn.status, 'rejected');
  assert.match(lateTxn.error, /locked/);
});

test('a trade whose save fails is marked failed, changes nothing, and does not block the queue', async (t) => {
  const store = await freshStore();
  await submit(store, 'a', 'buy', 10).done;
  const before = await readFile(store.file, 'utf8');
  const logged = t.mock.method(console, 'error', () => {}); // the store logs the I/O error; keep test output clean

  await chmod(dirname(store.file), 0o555); // read-only folder: the temp-file write fails
  let failed;
  try {
    failed = await submit(store, 'a', 'buy', 5).done;
  } finally {
    await chmod(dirname(store.file), 0o755);
  }

  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Internal error'); // no internal detail leaks to the client
  assert.equal(logged.mock.callCount(), 1);
  assert.equal(await readFile(store.file, 'utf8'), before, 'ledger file untouched');

  const s = await store.state();
  assert.deepEqual(s.holdings.f1, { a: 10 }, 'holdings unchanged');
  assert.deepEqual(s.transactions.map((x) => x.status), ['completed', 'failed'], 'failed trade still visible');

  // the lock was released: the next trade goes through normally
  assert.equal((await submit(store, 'a', 'buy', 1).done).status, 'completed');
  assert.deepEqual((await store.state()).holdings.f1, { a: 11 });
});
