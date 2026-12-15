# Fund Ledger

Local-only fund ownership ledger. React (Vite) frontend, Node backend, JSON-file storage.

## Run

```bash
cd server && npm start          # API on :3001 (creates data/db.json from seed.json on first run)
cd client && npm install && npm run dev   # UI on :5173, proxies /api to :3001
```

`cd server && npm test` runs the unit tests. `npm run reset` restores the dummy data.

## Rules

- Each fund has 100 units. Investors and funds are many-to-many.
- Trades are whole units only; you can't buy more than is unallocated or sell more than you hold.
- Trading locks `LOCKOUT_HOURS` (default 48, env-overridable) before a fund's payout deadline.
- Every trade runs read → validate → write inside one mutex (`server/store.js`), so concurrent trades
  are serialized and can't oversell or lose updates. Writes are atomic (temp file + rename).

## Layout

- `server/ledger.js` – pure trade rules (unit-tested)
- `server/store.js` – JSON file store + mutex (concurrency-tested)
- `server/server.js` – `GET /api/state`, `POST /api/trades`
- `client/src/App.jsx` – the UI
