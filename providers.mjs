import { getMarkets as getDreamDexMarkets } from './dreamdex.mjs';
import { getPolygonReceipt, decodeOrderFilled } from './polygon.mjs';

const POLYMARKET_MARKETS_URL = process.env.POLYMARKET_MARKETS_URL || 'https://gamma-api.polymarket.com/markets';

const unavailable = (source, error) => ({ source, status: 'unavailable', markets: [], error: error instanceof Error ? error.message : String(error) });

function normalizeDreamDex(payload) {
  return (payload.markets || []).map(market => ({
    source: 'DreamDEX', sourceMarketId: market.marketId || market.symbol, question: market.question,
    description: market.description || null, yesPrice: market.lastPrice == null ? null : Number(market.lastPrice), noPrice: market.lastPrice == null ? null : 1 - Number(market.lastPrice), volume: market.volume ?? null, liquidity: market.liquidity ?? null,
    status: market.statusName || 'Unavailable', expiry: market.expiry || null, tradingStart: market.tradingStart || null, intervalSec: market.intervalSec || null, resolutionTime: market.expiry || null,
    sourceUrl: null, lastUpdated: new Date().toISOString(), execution: market.execution || 'supported', symbol: market.symbol,
    dreamdex: market
  }));
}

function parseJson(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.markets)) return value.markets;
  return [];
}

function normalizePolymarket(raw) {
  let outcomes = raw.outcomes;
  let prices = raw.outcomePrices;
  try { outcomes = typeof outcomes === 'string' ? JSON.parse(outcomes) : outcomes; } catch { outcomes = []; }
  try { prices = typeof prices === 'string' ? JSON.parse(prices) : prices; } catch { prices = []; }
  const yesIndex = Array.isArray(outcomes) ? outcomes.findIndex(outcome => String(outcome).toLowerCase() === 'yes') : 0;
  const noIndex = Array.isArray(outcomes) ? outcomes.findIndex(outcome => String(outcome).toLowerCase() === 'no') : 1;
  return {
    source: 'Polymarket', sourceMarketId: String(raw.id || raw.conditionId || raw.slug), question: raw.question || null,
    description: raw.description || null, yesPrice: prices?.[yesIndex >= 0 ? yesIndex : 0] == null ? null : Number(prices[yesIndex >= 0 ? yesIndex : 0]),
    noPrice: prices?.[noIndex >= 0 ? noIndex : 1] == null ? null : Number(prices[noIndex >= 0 ? noIndex : 1]),
    volume: raw.volumeNum == null ? (raw.volume == null ? null : Number(raw.volume)) : Number(raw.volumeNum),
    liquidity: raw.liquidityNum == null ? (raw.liquidity == null ? null : Number(raw.liquidity)) : Number(raw.liquidityNum),
    status: raw.closed ? 'Closed' : raw.active ? 'Open' : 'Unavailable', expiry: raw.endDateIso || raw.endDate || null,
    resolutionTime: raw.endDateIso || raw.endDate || null, sourceUrl: raw.slug ? `https://polymarket.com/event/${raw.slug}` : null,
    lastUpdated: raw.updatedAt || new Date().toISOString(), execution: 'informational',
    conditionId: raw.conditionId || null
  };
}

function isLivePolymarket(raw) {
  if (raw.closed || raw.active === false) return false;
  const end = Date.parse(raw.endDateIso || raw.endDate || '');
  if (Number.isFinite(end) && end <= Date.now()) return false;
  return true;
}

function rotate(rows) {
  if (rows.length <= 1) return rows;
  const start = Math.floor(Date.now() / 900000) % rows.length;
  return rows.slice(start).concat(rows.slice(0, start));
}

async function fetchPolymarketPage(offset) {
  const url = new URL(POLYMARKET_MARKETS_URL);
  if (![...url.searchParams.keys()].length) {
    url.searchParams.set('active', 'true');
    url.searchParams.set('closed', 'false');
  }
  url.searchParams.set('limit', '100');
  url.searchParams.set('offset', String(offset));
  url.searchParams.set('order', 'volume24hr');
  url.searchParams.set('ascending', 'false');
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Polymarket returned HTTP ${response.status}`);
  return parseJson(await response.json());
}

async function fetchPolymarketMarkets() {
  const pages = await Promise.all([0, 100, 200].map(offset => fetchPolymarketPage(offset)));
  const seen = new Set();
  const live = [];
  for (const row of pages.flat()) {
    const id = String(row.id || row.conditionId || row.slug || '');
    if (!id || seen.has(id) || !isLivePolymarket(row)) continue;
    seen.add(id);
    const market = normalizePolymarket(row);
    if (market.question) live.push(market);
  }
  return {
    source: 'Polymarket',
    status: 'available',
    markets: rotate(live).slice(0, 120),
    endpoint: `${POLYMARKET_MARKETS_URL}?active=true&closed=false&limit=100&order=volume24hr&offset=0,100,200`,
    poolSize: live.length
  };
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    promise.then(value => { clearTimeout(id); resolve(value); }, error => { clearTimeout(id); reject(error); });
  });
}

async function getProviderMarkets() {
  const results = await Promise.allSettled([
    withTimeout(getDreamDexMarkets().then(normalizeDreamDex).then(markets => ({ source: 'DreamDEX', status: 'available', markets, endpoint: 'Somnia indexer GraphQL catalog, paged' })), 20000, 'DreamDEX'),
    withTimeout(fetchPolymarketMarkets(), 20000, 'Polymarket')
  ]);
  return results.map((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    return unavailable(['DreamDEX', 'Polymarket'][index], result.reason);
  });
}

function normalizePolymarketTrade(raw) {
  return {
    source: 'Polymarket',
    role: 'secondary',
    wallet: raw.proxyWallet ? String(raw.proxyWallet).toLowerCase() : null,
    side: raw.side || null,
    price: raw.price == null ? null : Number(raw.price),
    size: raw.size == null ? null : Number(raw.size),
    outcome: raw.outcome || null,
    title: raw.title || null,
    timestamp: raw.timestamp == null ? null : Number(raw.timestamp),
    transactionHash: raw.transactionHash ? String(raw.transactionHash).toLowerCase() : null,
    conditionId: raw.conditionId || null
  };
}

const eqAddr = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
const near = (a, b, tol) => Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) <= tol;

// The data API returns one row per participant with no maker/taker field.
// BUY vs SELL does not mean taker vs maker (an aggressive sell is still a
// taker), so roles come only from the CTF Exchange OrderFilled logs on the
// Polygon receipt. The exchange emits one log per maker order matched
// (maker = resting order, taker = aggressor) plus one aggregate log for the
// taker order whose `taker` field is the exchange operator, not a trader.
function resolveRoles(rows, decoded) {
  const wallets = new Set(rows.map(row => row.wallet).filter(Boolean));
  const takerCandidates = decoded.map(log => log.taker).filter(addr => wallets.has(addr));
  const taker = takerCandidates.length ? takerCandidates[0] : null;
  const makerLogs = taker ? decoded.filter(log => eqAddr(log.taker, taker)) : [];
  const aggregate = taker ? decoded.find(log => eqAddr(log.maker, taker) && !wallets.has(log.taker)) : null;
  return rows.map(row => {
    if (!row.wallet || !taker) return { ...row, walletRole: null, maker: null, taker: null, roleSource: 'unresolved', roleNote: 'OrderFilled logs did not include this wallet' };
    if (eqAddr(row.wallet, taker)) {
      const makers = makerLogs.map(log => log.maker);
      return {
        ...row,
        walletRole: 'taker',
        taker,
        maker: makers.length === 1 ? makers[0] : null,
        makers,
        fillCount: makerLogs.length,
        onchain: aggregate ? { price: aggregate.price, size: aggregate.size } : null,
        roleSource: 'onchain',
        roleNote: makers.length > 1 ? `Aggressor row: API price/size are the VWAP across ${makers.length} maker fills.` : null
      };
    }
    const hit = makerLogs.find(log => eqAddr(log.maker, row.wallet) && near(log.size, row.size, 0.01) && near(log.price, row.price, 0.001))
      || makerLogs.find(log => eqAddr(log.maker, row.wallet));
    if (!hit) return { ...row, walletRole: null, maker: null, taker: null, roleSource: 'unresolved', roleNote: 'Wallet not present as maker or taker in OrderFilled logs' };
    return { ...row, walletRole: 'maker', maker: row.wallet, taker, fillCount: 1, onchain: { price: hit.price, size: hit.size }, roleSource: 'onchain', roleNote: null };
  });
}

async function attachPolymarketRoles(trades, { maxReceipts = 8 } = {}) {
  const byTx = new Map();
  for (const trade of trades) {
    if (!trade.transactionHash) continue;
    if (!byTx.has(trade.transactionHash)) byTx.set(trade.transactionHash, []);
    byTx.get(trade.transactionHash).push(trade);
  }
  const hashes = [...byTx.keys()].slice(0, maxReceipts);
  const receipts = new Map(await Promise.all(hashes.map(async hash => [hash, await getPolygonReceipt(hash)])));
  const out = [];
  let receiptProvider = null;
  const receiptErrors = [];
  for (const [hash, rows] of byTx) {
    const lookup = receipts.get(hash);
    if (!lookup) {
      out.push(...rows.map(row => ({ ...row, walletRole: null, maker: null, taker: null, roleSource: 'unresolved', roleNote: 'Receipt not fetched (per-request receipt cap reached)' })));
      continue;
    }
    receiptProvider = receiptProvider || lookup.provider;
    if (!lookup.receipt) {
      receiptErrors.push(`${hash.slice(0, 10)}: ${lookup.error}`);
      out.push(...rows.map(row => ({ ...row, walletRole: null, maker: null, taker: null, roleSource: 'unresolved', roleNote: `Polygon receipt unavailable: ${lookup.error}` })));
      continue;
    }
    out.push(...resolveRoles(rows, decodeOrderFilled(lookup.receipt)));
  }
  out.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  return { trades: out, receiptProvider, receiptErrors };
}

async function getPolymarketTrades({ conditionId, limit = 20 } = {}) {
  const endpoint = process.env.POLYMARKET_TRADES_URL || 'https://data-api.polymarket.com/trades';
  const url = new URL(endpoint);
  url.searchParams.set('limit', String(Math.min(Number(limit) || 20, 50)));
  url.searchParams.set('takerOnly', 'false');
  if (conditionId) url.searchParams.set('market', conditionId);
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Polymarket trades returned HTTP ${response.status}`);
  const raw = await response.json();
  const normalized = (Array.isArray(raw) ? raw : []).map(normalizePolymarketTrade).filter(trade => trade.wallet || trade.transactionHash);
  const { trades, receiptProvider, receiptErrors } = await attachPolymarketRoles(normalized);
  return {
    source: 'Polymarket',
    role: 'secondary',
    endpoint: url.toString(),
    roleSource: receiptProvider ? `Polygon OrderFilled logs via ${receiptProvider}` : 'unresolved',
    receiptErrors,
    limitation: 'Roles come from on-chain OrderFilled logs, not from BUY/SELL. The observed wallet may be the order signer rather than the funded wallet in Safe/deposit-wallet flows. Peerlyn does not disambiguate signer vs funder.',
    trades
  };
}

export { getProviderMarkets, getPolymarketTrades, attachPolymarketRoles, normalizeDreamDex, normalizePolymarket };
