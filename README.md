# Fund Ledger

Local-only fund ownership ledger. React (Vite) frontend, Node backend, JSON-file storage.

## Run

First time only: `cd client && npm install`.

```bash
npm run dev    # from the repo root: API on :3001 + UI on http://localhost:5173. Ctrl+C stops both.
npm test       # all unit tests (server + client)
```

Or run them separately: `cd server && npm start` and `cd client && npm run dev`.
The API creates `server/data/db.json` from `seed.json` on first run; `cd server && npm run reset` restores the dummy data.

## Data model and invariants

### Data model

The whole ledger is one JSON document (`server/data/db.json`):

| Part | Shape | Role |
|---|---|---|
| `funds` | `{ id, name, totalUnits: 100, payoutDeadline }` | What can be owned |
| `investors` | `{ id, name }` | Who can own it (from `seed.json`; no screen to add or edit them yet) |
| `holdings` | `{ [fundId]: { [investorId]: units } }` | **The source of truth for ownership** |
| `transactions` | `{ id, fundId, investorId, type, units, status, submittedAt, startedAt, closedAt, error? }` | Audit trail of every closed trade attempt |

Ownership is a **snapshot of whole units**, not replayed from history. Derived on read, never stored:
Bank (unallocated) units = 100 − units held; ownership % = units ÷ 100; the majority holder; each investor's portfolio.
Open (pending/processing) transactions live only in server memory until they close.

### Invariants (always hold)

**Ownership**
1. Every fund has exactly 100 units, set at creation and not editable.
2. Units held in a fund never total more than 100, so the Bank's share is never negative.
3. Every holding is a whole number ≥ 1. Selling to 0 removes the entry rather than storing a zero.
4. Every holding refers to an existing fund and investor (trades check both; a fund can't be deleted while held;
   investors can't be deleted).

**Trades**

5. Only valid trades apply: whole units, buy or sell, never buy more than unallocated, never sell more than held.
6. A trade submitted inside the lockout window (`LOCKOUT_HOURS` before the payout deadline) is rejected; one
   submitted before the window opened is honoured even if processed after.
7. Every write (trades and fund create/edit/delete) goes through one lock in submission order, and reads, checks
   and writes the whole file as one step: no overselling, no lost updates.
8. Status only moves forward: `pending` → `processing` → `completed` | `rejected` | `failed`. A closed
   transaction is never changed; a rejected one keeps its reason; a `failed` one changed nothing.
9. Timestamps are ordered: `submittedAt` ≤ `startedAt` ≤ `closedAt`, and a trade gets the lock only after the
   one ahead of it has closed.

**Funds**

10. Fund names are unique, ignoring case.
11. A fund can be deleted only if it has no transactions (any status) and no holdings.
12. Fund ids are never reused, so history can't point at the wrong fund.

**Storage**

13. A write never leaves a half-written ledger: it goes to a temp file that is atomically renamed into place.

All of these are covered by unit tests (1–12) or concurrency tests (7, 9, 13). The `failed` path in 8 is tested
by making the ledger folder read-only mid-trade.

### Not guaranteed (by design, or not yet)

- **History doesn't reproduce holdings.** The seed data starts with holdings that have no transactions behind
  them, so replaying the log won't rebuild current ownership.
- **Rejected transactions can carry ids that don't exist** (e.g. a mistyped fund id sent to the API).
  Completed transactions always point at real records.
- **Open transactions don't survive a restart** (they are kept in memory).
- **One server process only.** The lock is in-process; a second server, or hand-editing `db.json`, bypasses
  every rule above.
- **Units, not money.** There's no price per unit, so every unit counts the same.

## Detail pages

Every fund and investor name links to its page (`#/fund/:id`, `#/investor/:id`), and the pages link to each other.

- **Fund page:** the majority holder, plus a pie and table of every investor's stake and the Bank's unallocated units.
- **Investor page:** every fund where they are the majority holder, a pie and table of their units by fund,
  and their full transaction history (completed, rejected and still-open), read from the ledger file.

**Majority holder** = the single investor with the most units in a fund (even under 50%). Unallocated units
sit with the **Bank**, so the Bank is the majority holder when investors tie for the top or when more units
are unallocated than any investor holds. Logic: `client/src/ownership.js`.

## Transactions page

**Transactions** (`#/transactions`, in the header) is where trades are submitted and tracked.

- **New trade** form; the trade appears as `pending` and updates live as it moves through the queue.
- **Filters** by status, fund, investor and buy/sell. They live in the URL (`#/transactions?fund=f2&status=rejected`),
  so fund and investor pages link straight to their own transactions.
- **Detail view** (`#/transaction/:id`, click a row's time): submitted → got the lock → closed, with how long it
  waited for the lock and how long processing took (`startedAt` is recorded when a trade gets the lock).

The home page shows the 5 most recent transactions.

## Managing funds

**Manage funds** (`#/manage`, linked from the header and every fund page) is where funds are created, edited and deleted.

- **Create:** a unique name and any valid payout deadline. Every fund gets 100 units, all unallocated (held by the Bank).
- **Edit:** rename a fund or move its payout deadline. Any real date is allowed, including one inside the
  `LOCKOUT_HOURS` window or in the past, to simulate a payout: trading locks at once (the page warns you), and
  moving the date back out reopens it. Edits wait in the same queue as trades, so trades queued before an edit
  are processed before it takes effect.
- **Delete:** only for a fund that has never been traded (no transactions at all, even rejected or still-open ones)
  and that no investor holds units in. Funds with trading history are kept, so history always points at a real fund.

API: `POST /api/funds`, `PATCH /api/funds/:id` (`{ name?, payoutDeadline? }`), `DELETE /api/funds/:id`.
All of them are written under the same lock as trades.

## Transaction lifecycle

`POST /api/trades` returns `202` right away with the transaction, which then moves through:

`pending` (waiting for the lock) → `processing` (holds the lock) → `completed` or `rejected` (with the reason)

If saving fails unexpectedly (e.g. the ledger file can't be written), the trade is marked `failed` and nothing is saved.

Closed transactions are written to the ledger file; the UI polls `GET /api/state` until every open one closes.
`PROCESSING_MS` (default 1500) adds simulated settlement time so you can watch trades queue behind the lock.
Open transactions are kept in memory, so a server restart drops any that haven't closed yet.

## Layout

Server:
- `server/server.js` – `GET /api/state`, `POST /api/trades`, `POST/PATCH/DELETE /api/funds`
- `server/ledger.js` – pure trade and fund create/edit/delete rules (unit-tested)
- `server/store.js` – JSON file store, mutex and transaction lifecycle (concurrency-tested)
- `server/data/seed.json` – dummy data; `db.json` is the live copy (gitignored)

Client:
- `client/src/App.jsx` – page routing (`#/...`) and the Overview page
- `client/src/Details.jsx` – fund and investor pages, pie chart, shared transactions table
- `client/src/TransactionsPage.jsx` – transactions page, trade form, transaction detail
- `client/src/Manage.jsx` – fund management page
- `client/src/ownership.js` – majority holder and stake breakdowns (unit-tested)
- `client/src/transactions.js` – transaction filters and queue timings (unit-tested)
