# Fund Ledger

Local-only fund ownership ledger. React (Vite) frontend, Node backend, JSON-file storage.

## Run

First time only: `cd client && npm install`.

```bash
npm run dev    # from the repo root: API on :3001 + UI on http://localhost:5173. Ctrl+C stops both.
npm test       # unit tests
```

Or run them separately: `cd server && npm start` and `cd client && npm run dev`.
The API creates `server/data/db.json` from `seed.json` on first run; `cd server && npm run reset` restores the dummy data.

## Rules

- Each fund has 100 units. Investors and funds are many-to-many.
- Trades are whole units only; you can't buy more than is unallocated or sell more than you hold.
- Trading locks `LOCKOUT_HOURS` (default 48, env-overridable) before a fund's payout deadline.
- Every trade runs read → validate → write inside one mutex (`server/store.js`), so concurrent trades
  are serialized and can't oversell or lose updates. Writes are atomic (temp file + rename).

## Transaction lifecycle

`POST /api/trades` returns `202` right away with the transaction, which then moves through:

`pending` (waiting for the lock) → `processing` (holds the lock) → `completed` or `rejected` (with the reason)

Closed transactions are written to the ledger file; the UI polls `GET /api/state` until every open one closes.
`PROCESSING_MS` (default 1500) adds simulated settlement time so you can watch trades queue behind the lock.
Open transactions are kept in memory, so a server restart drops any that haven't closed yet.

## Layout

- `server/ledger.js` – pure trade rules (unit-tested)
- `server/store.js` – JSON file store + mutex (concurrency-tested)
- `server/server.js` – `GET /api/state`, `POST /api/trades`
- `client/src/App.jsx` – the UI
