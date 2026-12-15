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
- Trades are whole units only; you can't buy more than is unallocated or sell more than you hold.
- Trading locks `LOCKOUT_HOURS` (default 48, env-overridable) before a fund's payout deadline.
- Every trade runs read → validate → write inside one mutex (`server/store.js`), so concurrent trades
  are serialized and can't oversell or lose updates. Writes are atomic (temp file + rename).

## Detail pages

Every fund and investor name links to its page (`#/fund/:id`, `#/investor/:id`), and the pages link to each other.

- **Fund page:** the majority holder, plus a pie and table of every investor's stake and the Bank's unallocated units.
- **Investor page:** every fund where they are the majority holder, a pie and table of their units by fund,
  and their full transaction history (completed, rejected and still-open), read from the ledger file.

## Creating a fund

Use **New fund** on the home page (or `POST /api/funds` with `{ name, payoutDeadline }`). Every fund gets 100 units,
all unallocated (held by the Bank). Names must be unique, and the payout deadline must be more than `LOCKOUT_HOURS`
away, or the fund would open already locked. Fund creation is saved under the same lock as trades.

**Majority holder** = the single investor with the most units in a fund (even under 50%). Unallocated units
sit with the **Bank**, so the Bank is the majority holder when investors tie for the top or when more units
are unallocated than any investor holds. Logic: `client/src/ownership.js`.

## Transaction lifecycle

`POST /api/trades` returns `202` right away with the transaction, which then moves through:

`pending` (waiting for the lock) → `processing` (holds the lock) → `completed` or `rejected` (with the reason)

Closed transactions are written to the ledger file; the UI polls `GET /api/state` until every open one closes.
`PROCESSING_MS` (default 1500) adds simulated settlement time so you can watch trades queue behind the lock.
Open transactions are kept in memory, so a server restart drops any that haven't closed yet.

## Layout

- `server/ledger.js` – pure trade and new-fund rules (unit-tested)
- `server/store.js` – JSON file store + mutex (concurrency-tested)
- `client/src/ownership.js` – majority holder and stake breakdowns (unit-tested)
- `client/src/Details.jsx` – fund and investor pages, pie chart
- `server/server.js` – `GET /api/state`, `POST /api/trades`, `POST /api/funds`
- `client/src/App.jsx` – the UI
