import { getMarket, getMarkets } from '../dreamdex.mjs';
import { getPolymarketTrades } from '../providers.mjs';

const SHANNON = 'https://shannon-explorer.somnia.network/api/v2';
const POLY_RPC = 'https://polygon-rpc.com';
const ORDER_FILLED = '0xd543adfd945773f1a62f74f0ee55a5e3b9b1a28262980ba90b1a89f2ea84d8ee';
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

async function rpc(url, method, params) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await res.json()).result;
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

async function checkPolymarket(fill) {
  const hash = fill.transactionHash;
  const row = { venue: 'Polymarket', hash, peerlyn: { maker: fill.maker, taker: fill.taker, price: fill.price, size: fill.size } };
  const receipt = await rpc(POLY_RPC, 'eth_getTransactionReceipt', [hash]);
  const filled = (receipt?.logs || []).filter(log => String(log.topics?.[0]).toLowerCase() === ORDER_FILLED);
  const decoded = filled.map(log => {
    const makerAmt = Number(word(log.data, 2));
    const takerAmt = Number(word(log.data, 3));
    const share = Math.max(makerAmt, takerAmt);
    const quote = Math.min(makerAmt, takerAmt);
    return {
      maker: addrFromTopic(log.topics?.[2]),
      taker: addrFromTopic(log.topics?.[3]),
      size: share / 1e6,
      price: share ? quote / share : null,
      txFrom: receipt.from
    };
  });
  const hit = decoded.find(d => eqAddr(d.maker, fill.maker) && eqAddr(d.taker, fill.taker))
    || decoded.find(d => eqAddr(d.maker, fill.taker) && eqAddr(d.taker, fill.maker))
    || decoded[0];
  row.onchain = { txFrom: receipt?.from, orderFilled: decoded, compared: hit || null };
  if (!receipt) {
    row.match = 'mismatch';
    row.cause = 'polygon receipt missing';
  } else if (!hit) {
    row.match = 'mismatch';
    row.cause = 'no OrderFilled log';
  } else {
    const makerMatch = eqAddr(hit.maker, fill.maker) && eqAddr(hit.taker, fill.taker);
    const swapped = eqAddr(hit.maker, fill.taker) && eqAddr(hit.taker, fill.maker);
    const priceMatch = near(hit.price, fill.price, 0.001);
    const sizeMatch = near(hit.size, fill.size, 0.01);
    if (makerMatch && priceMatch && sizeMatch) row.match = 'match';
    else if (swapped) { row.match = 'mismatch'; row.cause = 'wrong field mapped from the API response: BUY/SELL pairing swapped maker and taker vs OrderFilled'; }
    else if (!priceMatch || !sizeMatch) { row.match = 'mismatch'; row.cause = `price/size ${priceMatch ? 'ok' : 'off'} ${sizeMatch ? 'ok' : 'off'} (on-chain price ${hit.price}, size ${hit.size})`; }
    else { row.match = 'mismatch'; row.cause = 'observed proxyWallet did not match OrderFilled maker/taker — possible signer vs funded wallet, not disambiguated'; }
  }
  row.explorerUrl = `https://polygonscan.com/tx/${hash}`;
  return row;
}

const markets = await getMarkets();
const first = (markets.markets || []).find(m => m.symbol);
if (!first) throw new Error('No DreamDEX market to verify');
const detail = await getMarket(first.symbol);
const dreamFills = (detail.fills || []).filter(f => f.txHash && f.info?.maker && f.info?.taker).slice(0, 3);
const poly = await getPolymarketTrades({ limit: 20 });
const polyFills = (poly.trades || []).filter(t => t.transactionHash && t.maker && t.taker).slice(0, 3);

const dreamdex = [];
for (const fill of dreamFills) dreamdex.push(await checkDreamDex(fill));
const polymarket = [];
for (const fill of polyFills) polymarket.push(await checkPolymarket(fill));

console.log(JSON.stringify({
  market: { symbol: first.symbol, marketId: first.marketId },
  catalog: { count: (markets.markets || []).length, uniqueIds: new Set((markets.markets || []).map(m => m.marketId)).size },
  dreamdex,
  polymarket
}, null, 2));
