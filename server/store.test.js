import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.js';

const NOW = new Date('2027-01-01T00:00:00Z');

async function freshStore() {
  const file = join(await mkdtemp(join(tmpdir(), 'ledger-')), 'db.json');
  await writeFile(file, JSON.stringify({
    funds: [{ id: 'f1', name: 'F', totalUnits: 100, payoutDeadline: '2030-01-01T00:00:00Z' }],
    investors: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    holdings: {},
    transactions: [],
  }));
  return createStore(file);
}

test('concurrent buys cannot oversell: the lock serializes them', async () => {
  const store = await freshStore();
  const results = await Promise.allSettled([
    store.trade({ fundId: 'f1', investorId: 'a', type: 'buy', units: 60 }, NOW),
    store.trade({ fundId: 'f1', investorId: 'b', type: 'buy', units: 60 }, NOW),
  ]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected']);
  assert.deepEqual((await store.load()).holdings.f1, { a: 60 });
});

test('many concurrent trades all land, none lost', async () => {
  const store = await freshStore();
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      store.trade({ fundId: 'f1', investorId: i % 2 ? 'a' : 'b', type: 'buy', units: 5 }, NOW)),
  );
  const s = await store.load();
  assert.deepEqual(s.holdings.f1, { a: 50, b: 50 });
  assert.equal(s.transactions.length, 20);
});

test('a failed trade does not block later trades', async () => {
  const store = await freshStore();
  await assert.rejects(store.trade({ fundId: 'f1', investorId: 'a', type: 'sell', units: 1 }, NOW));
  await store.trade({ fundId: 'f1', investorId: 'a', type: 'buy', units: 1 }, NOW);
  assert.equal((await store.load()).holdings.f1.a, 1);
});
