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

## Rules

- Each fund has 100 units. Investors and funds are many-to-many.
- Investors come from `server/data/seed.json`; there's no screen to add or edit them yet.
- Trades are whole units only; you can't buy more than is unallocated or sell more than you hold.
- Trading locks `LOCKOUT_HOURS` (default 48, env-overridable) before a fund's payout deadline. The lock is judged
  at **submission time**: a trade queued while trading was open is processed even if the lockout starts while it waits.
- Every trade runs read → validate → write inside one mutex (`server/store.js`), so concurrent trades
  are serialized and can't oversell or lose updates. Writes are atomic (temp file + rename).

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
