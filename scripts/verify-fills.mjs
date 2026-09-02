import { getMarket, getMarkets } from '../dreamdex.mjs';
import { getPolymarketTrades } from '../providers.mjs';
import { getPolygonReceipt, decodeOrderFilled } from '../polygon.mjs';

const SHANNON = 'https://shannon-explorer.somnia.network/api/v2';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const USDC = '0x70a86d8842fb63c4ad2b7cdddf530ebf1bb25d8e';

const eqAddr = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const addrFromTopic = topic => topic ? `0x${topic.slice(26).toLowerCase()}` : null;
const word = (data, i) => BigInt(`0x${String(data || '0x').slice(2 + i * 64, 2 + (i + 1) * 64) || '0'}`);

async function json(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 200) }; }
  return { status: res.status, body };
}

function near(a, b, tol = 1e-6) {
  const x = Number(a); const y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return Math.abs(x - y) <= tol || Math.abs(x - y) / Math.max(Math.abs(y), 1e-12) <= 1e-4;
}

async function checkDreamDex(fill) {
  const hash = fill.txHash;
  const row = { venue: 'DreamDEX', hash, peerlyn: { maker: fill.info?.maker, taker: fill.info?.taker, price: fill.price, size: fill.amount } };
  const tx = await json(`${SHANNON}/transactions/${hash}`);
  const logs = await json(`${SHANNON}/transactions/${hash}/logs`);
  row.explorer = {
    status: tx.status,
    from: tx.body?.from?.hash,
    to: tx.body?.to?.hash,
    result: tx.body?.result || tx.body?.status,
    logCount: Array.isArray(logs.body?.items) ? logs.body.items.length : logs.status
  };
  const items = logs.body?.items || [];
  const transfers = items.filter(log => String(log.topics?.[0]).toLowerCase() === TRANSFER && eqAddr(log.address?.hash || log.address, USDC));
  const maker = String(fill.info?.maker || '').toLowerCase();
  const taker = String(fill.info?.taker || '').toLowerCase();
  const toMaker = transfers.find(log => addrFromTopic(log.topics?.[2]) === maker);
  const toTaker = transfers.find(log => addrFromTopic(log.topics?.[2]) === taker);
  const makerUsdc = toMaker ? Number(word(toMaker.data, 0)) / 1e6 : null;
  row.onchain = {
    makerInLogs: Boolean(toMaker),
    takerInLogs: Boolean(toTaker),
    takerIsTxFrom: eqAddr(tx.body?.from?.hash, fill.info?.taker),
    makerUsdc,
    expectedCollateral: Number(fill.price) * Number(fill.amount)
  };
  const addressMatch = row.onchain.makerInLogs && row.onchain.takerInLogs;
  const priceSizeMatch = makerUsdc != null && near(makerUsdc, row.onchain.expectedCollateral, 0.0001);
  row.match = addressMatch && priceSizeMatch ? 'match' : addressMatch ? 'addresses-match-price-unconfirmed' : 'mismatch';
  row.cause = row.match === 'match' ? null : !addressMatch ? 'wallet not found in USDC transfer logs' : 'collateral transfer did not equal price * size';
  row.explorerUrl = `https://shannon-explorer.somnia.network/tx/${hash}`;
  return row;
}

// PRD §12: cross-check displayed Polymarket fills (maker, taker, price, size)
// against polygonscan.com. Uses POLYGONSCAN_API_KEY when set (Etherscan V2,
// chainid 137); otherwise falls back to a public RPC and flags that the check
// did not go through Polygonscan.
async function checkPolymarket(fill) {
  const hash = fill.transactionHash;
  const row = {
    venue: 'Polymarket',
    hash,
    peerlyn: { wallet: fill.wallet, walletRole: fill.walletRole, maker: fill.maker, taker: fill.taker, makers: fill.makers || null, price: fill.price, size: fill.size }
  };
  const lookup = await getPolygonReceipt(hash);
  row.explorer = { provider: lookup.provider, viaPolygonscan: lookup.provider === 'polygonscan', txFrom: lookup.receipt?.from || null, status: lookup.receipt?.status || null };
  if (!lookup.receipt) { row.match = 'mismatch'; row.cause = `polygon receipt unavailable: ${lookup.error}`; row.explorerUrl = `https://polygonscan.com/tx/${hash}`; return row; }
  const decoded = decodeOrderFilled(lookup.receipt);
  row.onchain = { orderFilledCount: decoded.length };
  if (!decoded.length) { row.match = 'mismatch'; row.cause = 'no OrderFilled log on receipt'; row.explorerUrl = `https://polygonscan.com/tx/${hash}`; return row; }
  let hit = null;
  if (fill.walletRole === 'maker') {
    hit = decoded.find(d => eqAddr(d.maker, fill.maker) && eqAddr(d.taker, fill.taker));
  } else if (fill.walletRole === 'taker') {
    // The aggressor's API row is the aggregate: matched by the exchange's aggregate log (maker = taker wallet).
    hit = decoded.find(d => eqAddr(d.maker, fill.taker));
    const makersOnchain = decoded.filter(d => eqAddr(d.taker, fill.taker)).map(d => d.maker);
    row.onchain.makersOnchain = makersOnchain;
    row.onchain.makersMatch = Array.isArray(fill.makers) ? fill.makers.every(m => makersOnchain.some(x => eqAddr(x, m))) && makersOnchain.length === fill.makers.length : eqAddr(makersOnchain[0], fill.maker);
  }
  row.onchain.compared = hit || null;
  if (!hit) { row.match = 'mismatch'; row.cause = `displayed ${fill.walletRole || 'wallet'} ${fill.wallet} not found in OrderFilled logs in that role`; }
  else {
    const priceMatch = near(hit.price, fill.price, 0.001);
    const sizeMatch = near(hit.size, fill.size, 0.01);
    const rolesOk = fill.walletRole === 'maker' ? true : row.onchain.makersMatch !== false;
    if (priceMatch && sizeMatch && rolesOk) row.match = 'match';
    else { row.match = 'mismatch'; row.cause = `price ${priceMatch ? 'ok' : 'off'} size ${sizeMatch ? 'ok' : 'off'} counterparties ${rolesOk ? 'ok' : 'off'} (on-chain price ${hit.price}, size ${hit.size})`; }
  }
  row.explorerUrl = `https://polygonscan.com/tx/${hash}`;
  return row;
}

if (!process.env.POLYGONSCAN_API_KEY) console.error('warning: POLYGONSCAN_API_KEY is not set; Polymarket receipts will come from a public RPC, not Polygonscan. PRD §12 requires the Polygonscan check before submission.');

let market = null; let catalog = null; const dreamdex = []; let dreamdexError = null;
try {
  const markets = await getMarkets();
  const first = (markets.markets || []).find(m => m.symbol);
  if (!first) throw new Error('No DreamDEX market to verify');
  market = { symbol: first.symbol, marketId: first.marketId };
  catalog = { count: (markets.markets || []).length, uniqueIds: new Set((markets.markets || []).map(m => m.marketId)).size };
  const detail = await getMarket(first.symbol);
  const dreamFills = (detail.fills || []).filter(f => f.txHash && f.info?.maker && f.info?.taker).slice(0, 3);
  for (const fill of dreamFills) dreamdex.push(await checkDreamDex(fill));
} catch (error) { dreamdexError = error.message; }

const poly = await getPolymarketTrades({ limit: 30 });
// Prefer maker rows (one OrderFilled log each) and take distinct wallets so the 3 checks are independent.
const seenWallets = new Set();
const polyFills = (poly.trades || [])
  .filter(t => t.transactionHash && t.roleSource === 'onchain' && t.walletRole)
  .sort((a, b) => (a.walletRole === 'maker' ? 0 : 1) - (b.walletRole === 'maker' ? 0 : 1))
  .filter(t => !seenWallets.has(t.wallet) && seenWallets.add(t.wallet))
  .slice(0, 3);
const polymarket = [];
for (const fill of polyFills) polymarket.push(await checkPolymarket(fill));

const summary = {
  dreamdex: { checked: dreamdex.length, matched: dreamdex.filter(r => r.match === 'match').length, error: dreamdexError },
  polymarket: { checked: polymarket.length, matched: polymarket.filter(r => r.match === 'match').length, viaPolygonscan: polymarket.every(r => r.explorer?.viaPolygonscan), roleSource: poly.roleSource }
};
console.log(JSON.stringify({ summary, market, catalog, dreamdex, polymarket }, null, 2));
if (summary.polymarket.checked < 3 || summary.polymarket.matched < summary.polymarket.checked) process.exitCode = 1;
