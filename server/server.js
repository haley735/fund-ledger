import http from 'node:http';
import { access, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createStore } from './store.js';
import { LOCKOUT_HOURS, LedgerError } from './ledger.js';

const PORT = 3001; // must match the proxy in client/vite.config.js
const DB = join(import.meta.dirname, 'data', 'db.json');
await access(DB).catch(() => copyFile(join(import.meta.dirname, 'data', 'seed.json'), DB));
const store = createStore(DB, { processingMs: Number(process.env.PROCESSING_MS ?? 1500) });

const send = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function readJson(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  const input = JSON.parse(body);
  if (typeof input !== 'object' || input === null) throw new LedgerError('Body must be a JSON object');
  return input;
}

http
  .createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/api/state') {
        return send(res, 200, { ...(await store.state()), lockoutHours: LOCKOUT_HOURS });
      }
      if (req.method === 'POST' && req.url === '/api/trades') {
        const { txn } = store.submit(await readJson(req)); // accepted now, closes later; poll /api/state
        return send(res, 202, txn);
      }
      if (req.method === 'POST' && req.url === '/api/funds') {
        return send(res, 201, await store.createFund(await readJson(req)));
      }
      const fundId = req.url.match(/^\/api\/funds\/([\w-]+)$/)?.[1];
      if (req.method === 'PATCH' && fundId) {
        const { name, payoutDeadline } = await readJson(req); // only these settings are editable
        return send(res, 200, await store.editFund(fundId, { name, payoutDeadline }));
      }
      if (req.method === 'DELETE' && fundId) {
        await store.removeFund(fundId);
        res.writeHead(204);
        return res.end();
      }
      send(res, 404, { error: 'Not found' });
    } catch (e) {
      const clientError = e instanceof LedgerError || e instanceof SyntaxError;
      send(res, clientError ? 400 : 500, { error: clientError ? e.message : 'Internal error' });
      if (!clientError) console.error(e);
    }
  })
  .listen(PORT, () => console.log(`Ledger API on http://localhost:${PORT}`));
