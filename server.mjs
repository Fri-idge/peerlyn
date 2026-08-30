import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMarkets, getMarket, getUserData, getCounterpartyIntelligence, placeEventContractOrder, buildEventContractOrder } from './dreamdex.mjs';
import { getProviderMarkets, getPolymarketTrades } from './providers.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PEERLYN_PORT || 4173);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.md': 'text/plain; charset=utf-8',
};

async function jsonRoute(path, res) {
  try {
    const url = new URL(`http://peerlyn${path}`);
    let result;
    if (url.pathname === '/api/dreamdex/markets') result = await getMarkets();
    else if (url.pathname === '/api/dreamdex/market') result = await getMarket(url.searchParams.get('symbol') || '');
    else if (url.pathname === '/api/dreamdex/intelligence') result = await getCounterpartyIntelligence(url.searchParams.get('address') || '');
    else if (url.pathname === '/api/dreamdex/user') result = await getUserData(url.searchParams.get('address') || undefined);
    else if (url.pathname === '/api/markets') result = { providers: await getProviderMarkets() };
    else if (url.pathname === '/api/polymarket/trades') result = await getPolymarketTrades({ conditionId: url.searchParams.get('conditionId') || undefined, limit: url.searchParams.get('limit') || 20 });
    else throw new Error(`Unknown DreamDEX route: ${url.pathname}`);
    res.writeHead(200, { 'Content-Type': mime['.json'], 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(result));
  } catch (error) {
    res.writeHead(502, { 'Content-Type': mime['.json'], 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: error.message, network: 'testnet', mainnet: false }));
  }
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body ? JSON.parse(body) : {};
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://peerlyn');
    if (req.method === 'POST' && url.pathname === '/api/dreamdex/orders') {
      try {
        const result = await placeEventContractOrder(await readJson(req));
        res.writeHead(200, { 'Content-Type': mime['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': mime['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ error: error.message, network: 'testnet', mainnet: false }));
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/dreamdex/order-intent') {
      try {
        const result = await buildEventContractOrder(await readJson(req));
        res.writeHead(200, { 'Content-Type': mime['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': mime['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ error: error.message, network: 'testnet', mainnet: false }));
      }
    }
    if (url.pathname.startsWith('/api/dreamdex/') || url.pathname === '/api/markets' || url.pathname.startsWith('/api/polymarket/')) return await jsonRoute(url.pathname + url.search, res);
    const requested = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = normalize(join(root, requested));
    if (!file.startsWith(root)) throw new Error('bad path');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    try {
      const body = await readFile(join(root, '404.html'));
      res.writeHead(404, { 'Content-Type': mime['.html'], 'Cache-Control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  }
}).listen(port, () => console.log(`Peerlyn running at http://localhost:${port}`));
