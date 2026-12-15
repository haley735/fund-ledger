import http from 'node:http';
import { access, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createStore } from './store.js';
import { LOCKOUT_HOURS, TradeError } from './ledger.js';

const PORT = Number(process.env.PORT ?? 3001);
const DB = join(import.meta.dirname, 'data', 'db.json');
await access(DB).catch(() => copyFile(join(import.meta.dirname, 'data', 'seed.json'), DB));
const store = createStore(DB);

const send = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

http
  .createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/api/state') {
        return send(res, 200, { ...(await store.load()), lockoutHours: LOCKOUT_HOURS });
      }
      if (req.method === 'POST' && req.url === '/api/trades') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const state = await store.trade(JSON.parse(body));
        return send(res, 200, { ...state, lockoutHours: LOCKOUT_HOURS });
      }
      send(res, 404, { error: 'Not found' });
    } catch (e) {
      const clientError = e instanceof TradeError || e instanceof SyntaxError;
      send(res, clientError ? 400 : 500, { error: clientError ? e.message : 'Internal error' });
      if (!clientError) console.error(e);
    }
  })
  .listen(PORT, () => console.log(`Ledger API on http://localhost:${PORT}`));
