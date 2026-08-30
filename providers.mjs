import { getMarkets as getDreamDexMarkets } from './dreamdex.mjs';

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
    wallet: raw.proxyWallet || null,
    side: raw.side || null,
    price: raw.price == null ? null : Number(raw.price),
    size: raw.size == null ? null : Number(raw.size),
    outcome: raw.outcome || null,
    title: raw.title || null,
    timestamp: raw.timestamp == null ? null : Number(raw.timestamp),
    transactionHash: raw.transactionHash || null,
    conditionId: raw.conditionId || null
  };
}

function pairPolymarketTrades(trades) {
  // Keep one row per public trade. BUY vs SELL does not mean taker vs maker —
  // an aggressive sell is still a taker. Do not invent maker/taker labels.
  return trades.map(trade => ({
    source: 'Polymarket',
    role: 'secondary',
    transactionHash: trade.transactionHash,
    price: trade.price,
    size: trade.size,
    outcome: trade.outcome,
    title: trade.title,
    timestamp: trade.timestamp,
    side: trade.side,
    wallet: trade.wallet,
    maker: null,
    taker: null
  }));
}

async function getPolymarketTrades({ conditionId, limit = 20 } = {}) {
  const endpoint = process.env.POLYMARKET_TRADES_URL || 'https://data-api.polymarket.com/trades';
  const url = new URL(endpoint);
  url.searchParams.set('limit', String(Math.min(Number(limit) || 20, 50)));
  url.searchParams.set('takerOnly', 'false');
  if (conditionId) url.searchParams.set('market', conditionId);
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Polymarket trades returned HTTP ${response.status}`);
  const raw = await response.json();
  const trades = (Array.isArray(raw) ? raw : []).map(normalizePolymarketTrade).filter(trade => trade.wallet || trade.transactionHash);
  return {
    source: 'Polymarket',
    role: 'secondary',
    endpoint: url.toString(),
    limitation: 'The observed wallet may be the order signer rather than the funded wallet in Safe/deposit-wallet flows. Peerlyn does not disambiguate signer vs funder.',
    trades: pairPolymarketTrades(trades)
  };
}

export { getProviderMarkets, getPolymarketTrades, normalizeDreamDex, normalizePolymarket };
