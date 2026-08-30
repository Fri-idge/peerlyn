import 'dotenv/config';
import { SomniaMarkets, SOMNIA_TESTNET_ADDRESSES } from '@somnia-chain/markets-sdk';
import { somniaShannon } from '@somnia-chain/markets-sdk/chains';

const TESTNET = {
  network: 'testnet',
  chainId: 50312,
  rpcUrl: process.env.RPC_URL || 'https://dream-rpc.somnia.network',
  indexerUrl: process.env.INDEXER_URL || 'https://dev.smk.somnia.host/v1/graphql',
  wsRpcUrl: process.env.WS_RPC_URL || 'wss://api.infra.testnet.somnia.network/ws'
};

if ((process.env.NETWORK || 'testnet').toLowerCase() !== 'testnet') {
  throw new Error('Peerlyn only supports DreamDEX Event Contract testnet (NETWORK=testnet, chain 50312).');
}

function createExchange({ withSigner = false, account, walletClient } = {}) {
  if (withSigner && !process.env.PRIVATE_KEY && !walletClient && !account) throw new Error('PRIVATE_KEY, account, or a browser wallet client is required for signed DreamDEX operations.');
  return new SomniaMarkets({
    indexerUrl: TESTNET.indexerUrl,
    chain: { ...somniaShannon, rpcUrls: { default: { http: [TESTNET.rpcUrl], webSocket: [TESTNET.wsRpcUrl] } } },
    wsRpcUrl: TESTNET.wsRpcUrl,
    addresses: SOMNIA_TESTNET_ADDRESSES,
    privateKey: withSigner && process.env.PRIVATE_KEY ? process.env.PRIVATE_KEY : undefined,
    account: account || undefined,
    walletClient
  });
}

function venueFilter() {
  const venueId = (process.env.VENUE_ID || '').trim();
  const operatorId = (process.env.OPERATOR_ID || '').trim();
  return venueId ? { venueId } : operatorId ? { operatorId: Number(operatorId) } : {};
}

function discoverVenue(markets) {
  const configured = venueFilter();
  if (configured.venueId || configured.operatorId !== undefined) return { ...configured, source: 'env' };
  const pairs = [...new Map(markets.filter(m => m.info?.marketType === 'BINARY' && m.info?.venueId).map(m => [`${m.info.operatorId}:${m.info.venueId.toLowerCase()}`, { operatorId: m.info.operatorId, venueId: m.info.venueId }])).values()];
  if (pairs.length > 1) throw new Error(`Live Event Contract markets span ${pairs.length} venues. Set VENUE_ID or OPERATOR_ID in .env.`);
  return { ...(pairs[0] || {}), source: pairs.length ? 'inferred' : 'none' };
}

function inVenue(market, venue) {
  if (market.info?.marketType !== 'BINARY') return false;
  if (venue.venueId && String(market.info.venueId).toLowerCase() !== venue.venueId.toLowerCase()) return false;
  if (venue.operatorId !== undefined && market.info.operatorId !== venue.operatorId) return false;
  return true;
}

function sortMarkets(markets) {
  return [...markets].sort((a, b) => Number(a.info?.expiry || 0) - Number(b.info?.expiry || 0));
}

function serializeMarket(market, onchain, book, owners = []) {
  const info = market.info;
  const yes = market.outcomes?.[0]?.symbol || `${market.symbol}#YES`;
  const no = market.outcomes?.[1]?.symbol || `${market.symbol}#NO`;
  const scale = 10 ** Number(info.quoteDecimals || 6);
  const indexedVolume = info.cumulativeQuoteVolume == null ? null : Number(info.cumulativeQuoteVolume) / scale;
  const indexedLiquidityRaw = info.openInterest ?? info.backing;
  const indexedLiquidity = indexedLiquidityRaw == null ? null : Number(indexedLiquidityRaw) / scale;
  return {
    symbol: market.symbol,
    marketId: info.marketId,
    question: market.question || info.question || info.title || info.description || `${info.asset || 'Event'} price at expiry`,
    description: info.oracleQuestion || null,
    pool: info.poolAddress,
    marketAddress: info.marketAddress,
    asset: info.asset,
    strike: info.strike,
    intervalSec: info.intervalSec,
    tradingStart: info.tradingStart,
    expiry: info.expiry,
    status: onchain?.status ?? info.status ?? null,
    statusName: onchain ? ['Listed', 'Trading', 'Locked', 'Settling', 'Resolved', 'Voided'][onchain.status] || String(onchain.status) : String(info.status || 'Indexed'),
    isTradable: onchain ? onchain.status === 1 : market.active && String(info.status).toLowerCase() === 'trading',
    execution: market.execution || (onchain ? (onchain.status === 1 ? 'supported' : 'informational') : 'supported'),
    venueId: info.venueId,
    operatorId: info.operatorId,
    collateral: info.collateral,
    outcomes: { yes, no },
    lastPrice: info.lastPrice == null ? null : Number(info.lastPrice) / scale,
    lastUpdated: info.lastTradeAt || info.updatedAt || null,
    book: book ? { yes: { bids: book.bids, asks: book.asks, owners }, timestamp: book.timestamp } : null,
    yesPrice: book?.asks?.[0]?.[0] == null ? (info.lastPrice == null ? null : Number(info.lastPrice) / scale) : Number(book.asks[0][0]),
    noPrice: book?.bids?.[0]?.[0] == null ? (info.lastPrice == null ? null : 1 - Number(info.lastPrice) / scale) : 1 - Number(book.bids[0][0]),
    volume: Number.isFinite(indexedVolume) ? indexedVolume : null,
    liquidity: Number.isFinite(indexedLiquidity) ? indexedLiquidity : book ? [...(book.bids || []), ...(book.asks || [])].reduce((sum, row) => sum + Number(row[1] || 0), 0) : null
  };
}

async function openOrderOwners(exchange, market) {
  const orders = [];
  for (const isBid of [true, false]) {
    let cursor;
    for (let page = 0; page < 10; page += 1) {
      const result = await exchange.client.getAllOpenOrdersOnchain(market.info.poolAddress, { isBid, maxCount: 100, cursor });
      orders.push(...result.orders.map(order => ({
        id: String(order.orderId),
        owner: order.owner,
        isBid: order.isBid,
        price: Number(order.price) / 1e6,
        quantity: Number(order.quantityRemaining) / 1e6
      })));
      if (!result.hasMore) break;
      cursor = result.nextCursor;
    }
  }
  return orders;
}

async function loadContext({ withSigner = false, account, walletClient } = {}) {
  const exchange = createExchange({ withSigner, account, walletClient });
  await exchange.loadMarkets(true);
  const all = (await exchange.fetchMarkets()).filter(m => m.info?.marketType === 'BINARY' && m.active);
  const venue = discoverVenue(all);
  const markets = sortMarkets(all.filter(m => inVenue(m, venue)));
  return { exchange, venue, markets };
}

async function buildEventContractOrder({ symbol, outcome, quantity, price, address, timeInForce = 'IOC' }) {
  if (!address || !/^0x[a-fA-F0-9]{40}$/.test(address)) throw new Error('A connected Somnia wallet address is required.');
  // buildPlaceOrder is build-only, but the SDK still requires an external
  // signer identity. This stub never sends; the browser wallet sends the calls.
  const walletClient = { account: { address, type: 'json-rpc' } };
  const exchangeContext = await loadContext({ withSigner: true, walletClient });
  const { exchange, markets } = exchangeContext;
  try {
    const market = markets.find(row => row.symbol === symbol);
    if (!market) throw new Error(`Unknown active Event Contract market: ${symbol}`);
    const onchain = await exchange.client.getMarketOnchain(market.info.marketId);
    if (onchain.status !== 1) throw new Error(`Market ${market.symbol} is not Trading on-chain (status ${onchain.status}).`);
    const outcomeIndex = outcome === 'NO' ? 1 : 0;
    const outcomeSymbol = market.outcomes?.[outcomeIndex]?.symbol;
    if (!outcomeSymbol) throw new Error(`The live market does not expose a ${outcome} outcome symbol.`);
    const tradable = exchange.market(outcomeSymbol);
    const humanPrice = exchange.priceToPrecision(outcomeSymbol, Number(price));
    const humanQuantity = exchange.amountToPrecision(outcomeSymbol, Number(quantity));
    if (!(humanPrice > 0 && humanPrice < 1)) throw new Error('Price must be between 0 and 1 probability.');
    if (!(humanQuantity > 0)) throw new Error('Amount is below the live venue minimum lot.');
    const quoteDecimals = tradable.market.quoteDecimals;
    const baseDecimals = tradable.market.baseDecimals;
    const rawOutcomePrice = BigInt(Math.round(humanPrice * 10 ** quoteDecimals));
    // The raw trader surface always receives the YES-terms price. BUY_NO is
    // represented as the complement (the SDK's unified createOrder applies the
    // same conversion internally).
    const rawPrice = outcomeIndex === 1 ? 10n ** BigInt(quoteDecimals) - rawOutcomePrice : rawOutcomePrice;
    const rawQuantity = BigInt(Math.round(humanQuantity * 10 ** baseDecimals));
    const built = await exchange.trader.buildPlaceOrder({
      pool: market.info.poolAddress,
      side: outcomeIndex === 0 ? 'BUY_YES' : 'BUY_NO',
      price: rawPrice,
      quantity: rawQuantity,
      orderType: timeInForce === 'FOK' ? 1 : timeInForce === 'IOC' ? 2 : 0,
      autoApprove: true
    });
    const encode = call => call ? { to: call.to, data: call.data, value: call.value.toString(), description: call.description } : null;
    return {
      network: TESTNET,
      market: market.symbol,
      marketId: market.info.marketId,
      outcome: outcomeIndex === 0 ? 'YES' : 'NO',
      price: humanPrice,
      quantity: humanQuantity,
      estimatedCollateral: humanPrice * humanQuantity,
      approval: encode(built.approval),
      order: encode(built.order)
    };
  } finally { await exchange.close(); }
}

let catalogCache = { at: 0, value: null };
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function expiryCode(expirySec) {
  const d = new Date(Number(expirySec) * 1000);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const date = `${day}${MONTHS[d.getUTCMonth()]}${String(d.getUTCFullYear() % 100).padStart(2, '0')}`;
  if (Number(expirySec) % 86400 === 0) return date;
  return `${date}-${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

async function indexerQuery(query, variables) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(TESTNET.indexerUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(12000)
      });
      const payload = await response.json();
      if (!response.ok || payload.errors) throw new Error(payload.errors?.[0]?.message || `Indexer HTTP ${response.status}`);
      return payload.data;
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw lastError;
}

const CATALOG_QUERY = `query Catalog($where: Market_bool_exp!, $limit: Int, $offset: Int) { Market(where: $where, order_by: { expiry: asc }, limit: $limit, offset: $offset) { marketId asset strike intervalSec expiry tradingStart venueId operatorId question oracleQuestion lastPrice quoteDecimals poolAddress marketAddress collateral lastTradeAt openInterest backing cumulativeQuoteVolume clobStatus } }`;

async function fetchCatalogPages(where) {
  const pageSize = 100;
  const maxRows = 400;
  const rows = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const data = await indexerQuery(CATALOG_QUERY, { where, limit: pageSize, offset });
    const batch = data.Market || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
}

async function getMarkets({ fresh = false } = {}) {
  if (!fresh && catalogCache.value && Date.now() - catalogCache.at < 12000) return catalogCache.value;
  const configured = venueFilter();
  const now = Math.floor(Date.now() / 1000);
  const where = { marketType: { _eq: 'BINARY' }, finalized: { _eq: false }, clobStatus: { _eq: 'Trading' }, expiry: { _gte: String(now) } };
  const raw = (await fetchCatalogPages(where))
    .filter(row => Number(row.expiry || 0) >= now && String(row.clobStatus) === 'Trading')
    .sort((a, b) => {
      const tradeDelta = Number(b.lastTradeAt || 0) - Number(a.lastTradeAt || 0);
      if (tradeDelta) return tradeDelta;
      return Number(a.expiry || 0) - Number(b.expiry || 0);
    });
  const venue = configured.venueId || configured.operatorId !== undefined ? { ...configured, source: 'env' } : discoverVenue(raw.map(row => ({ info: { marketType: 'BINARY', venueId: row.venueId, operatorId: row.operatorId } })));
  const rows = raw.map(row => {
    const strike = String(row.strike || '0').replace(/\.?0+$/, '') || '0';
    const symbol = `${String(row.asset || 'MKT').replace(/[^A-Za-z0-9.]+/g, '')}-${strike}-${expiryCode(row.expiry)}/tUSDC`;
    const inConfiguredVenue = (!venue.venueId || String(row.venueId).toLowerCase() === String(venue.venueId).toLowerCase())
      && (venue.operatorId === undefined || row.operatorId === venue.operatorId);
    return serializeMarket({
      symbol,
      question: row.question,
      active: true,
      execution: inConfiguredVenue ? 'supported' : 'informational',
      info: {
        marketId: row.marketId,
        question: row.question,
        oracleQuestion: row.oracleQuestion,
        poolAddress: row.poolAddress,
        marketAddress: row.marketAddress,
        asset: row.asset,
        strike: row.strike,
        intervalSec: row.intervalSec,
        tradingStart: row.tradingStart,
        expiry: row.expiry,
        status: row.clobStatus,
        venueId: row.venueId,
        operatorId: row.operatorId,
        collateral: row.collateral,
        lastPrice: row.lastPrice,
        lastTradeAt: row.lastTradeAt,
        quoteDecimals: row.quoteDecimals,
        openInterest: row.openInterest,
        backing: row.backing,
        cumulativeQuoteVolume: row.cumulativeQuoteVolume
      },
      outcomes: [{ symbol: `${symbol}#YES` }, { symbol: `${symbol}#NO` }]
    }, null, null);
  });
  const value = { network: TESTNET, venue, markets: rows };
  catalogCache = { at: Date.now(), value };
  return value;
}

function humanBookRows(levels, scale) {
  return (levels || []).map(level => [Number(level.price) / scale, Number(level.quantity) / scale]);
}

function humanFills(rows, symbol, scale) {
  return (rows || []).map(fill => ({
    id: fill.id,
    symbol,
    price: Number(fill.fillPrice) / scale,
    amount: Number(fill.quantity) / scale,
    side: fill.takerIsBid == null ? fill.makerSide || fill.takerOrder?.side || undefined : fill.takerIsBid ? 'buy' : 'sell',
    txHash: fill.txHash,
    timestamp: Number(fill.timestamp) * (Number(fill.timestamp) < 1e12 ? 1000 : 1),
    maker: fill.maker || null,
    taker: fill.taker || fill.takerOrder?.owner || null,
    info: fill
  }));
}

async function getMarket(symbol) {
  let catalog = await getMarkets();
  let listed = catalog.markets.find(row => row.symbol === symbol || String(row.marketId).toLowerCase() === String(symbol).toLowerCase());
  if (!listed) {
    catalog = await getMarkets({ fresh: true });
    listed = catalog.markets.find(row => row.symbol === symbol || String(row.marketId).toLowerCase() === String(symbol).toLowerCase());
  }
  if (!listed) throw new Error(`Unknown active Event Contract market: ${symbol}`);
  const exchange = createExchange();
  const scale = 1e6;
  try {
    const settled = reason => ({ value: null, error: reason });
    const [onchainR, nativeR, ownersR, fillsR] = await Promise.all([
      listed.marketId ? exchange.client.getMarketOnchain(listed.marketId).then(value => ({ value, error: null })).catch(error => ({ value: null, error: error.message })) : Promise.resolve(settled(null)),
      listed.pool ? exchange.client.getBinaryOrderBook(listed.pool, { depth: 20, decimals: 6 }).then(value => ({ value, error: null })).catch(error => ({ value: null, error: error.message })) : Promise.resolve(settled('No pool address on this catalog row')),
      listed.pool ? openOrderOwners(exchange, { info: { poolAddress: listed.pool } }).then(value => ({ value, error: null })).catch(error => ({ value: [], error: error.message })) : Promise.resolve({ value: [], error: 'No pool address on this catalog row' }),
      listed.pool ? exchange.client.getFills(listed.pool, { limit: 50 }).then(value => ({ value, error: null })).catch(error => ({ value: [], error: error.message })) : Promise.resolve({ value: [], error: 'No pool address on this catalog row' })
    ]);
    const onchain = onchainR.value;
    const native = nativeR.value;
    const owners = ownersR.value || [];
    const fillRows = fillsR.value || [];
    const book = native ? { bids: humanBookRows(native.yesBids, scale), asks: humanBookRows(native.yesAsks, scale), timestamp: Date.now() } : null;
    return {
      network: TESTNET,
      venue: catalog.venue,
      market: {
        ...listed,
        status: onchain?.status ?? listed.status,
        statusName: onchain ? ['Listed', 'Trading', 'Locked', 'Settling', 'Resolved', 'Voided'][onchain.status] || String(onchain.status) : listed.statusName,
        isTradable: onchain ? onchain.status === 1 : listed.isTradable,
        book: book ? { yes: { bids: book.bids, asks: book.asks, owners }, timestamp: book.timestamp } : listed.book,
        yesPrice: book?.asks?.[0]?.[0] ?? listed.yesPrice,
        noPrice: book?.bids?.[0] ? 1 - book.bids[0][0] : listed.noPrice
      },
      fills: humanFills(fillRows, listed.outcomes?.yes, scale),
      fillsError: fillsR.error,
      ownersError: ownersR.error,
      bookError: nativeR.error,
      onchainError: onchainR.error
    };
  } finally { await exchange.close(); }
}

async function getCounterpartyIntelligence(address) {
  if (!address || !/^0x[a-fA-F0-9]{40}$/.test(address)) throw new Error('A valid maker wallet address is required.');
  const { exchange } = await loadContext();
  try {
    const portfolio = await exchange.client.getPortfolio(address, { ordersLimit: 0, tradesLimit: 100 });
    const trades = (portfolio.trades || []).map(trade => {
      const decimals = Number(trade.market?.quoteDecimals || 6);
      return {
        id: trade.id,
        price: Number(trade.fillPrice) / 10 ** decimals,
        quantity: Number(trade.quantity) / 10 ** decimals,
        timestamp: trade.timestamp,
        txHash: trade.txHash,
        side: trade.side,
        asMaker: Boolean(trade.asMaker),
        counterparty: trade.counterparty,
        market: {
          address: trade.market?.marketAddress,
          asset: trade.market?.asset,
          interval: trade.market?.interval,
          expiry: trade.market?.expiry
        }
      };
    });
    const makerTrades = trades.filter(trade => trade.asMaker);
    const averageSize = trades.length ? trades.reduce((sum, trade) => sum + trade.quantity, 0) / trades.length : 0;
    const marketsTraded = new Set(trades.map(trade => trade.market.address).filter(Boolean)).size;
    const sides = new Set(makerTrades.map(trade => trade.side).filter(Boolean));
    return {
      network: TESTNET,
      address,
      summary: {
        fills: trades.length,
        makerFills: makerTrades.length,
        takerFills: trades.length - makerTrades.length,
        averageSize,
        marketsTraded,
        observedTwoSided: [...sides].some(side => String(side).includes('YES')) && [...sides].some(side => String(side).includes('NO'))
      },
      trades
    };
  } finally { await exchange.close(); }
}

async function getUserData(address) {
  const exchange = createExchange();
  try {
    const owner = address || exchange.walletAddress;
    if (!owner) throw new Error('A wallet address or PRIVATE_KEY is required for positions and balances.');
    const collateral = SOMNIA_TESTNET_ADDRESSES.collateral;
    const [portfolio, nativeRaw, collateralRaw] = await Promise.all([
      exchange.client.getPortfolio(owner, { ordersLimit: 50, tradesLimit: 0 }).catch(() => ({ positions: [], openOrders: [] })),
      exchange.client.getNativeBalance(owner),
      collateral ? exchange.client.getErc20Balance(collateral, owner) : Promise.resolve(0n)
    ]);
    return {
      network: TESTNET,
      address: owner,
      balance: { STT: Number(nativeRaw) / 1e18, tUSDC: Number(collateralRaw) / 1e6 },
      positions: (portfolio.positions || []).map(position => ({ marketId: position.market?.id, asset: position.market?.asset, outcomeIndex: position.outcomeIndex, balance: String(position.balance), expiry: position.market?.expiry, status: position.market?.status })),
      openOrders: (portfolio.openOrders || []).map(order => ({ id: order.orderId, side: order.side, price: String(order.price), quantityRemaining: String(order.quantityRemaining), marketId: order.market?.id })),
      fills: []
    };
  } finally { await exchange.close(); }
}

async function placeEventContractOrder({ symbol, side, amount, price, timeInForce = 'IOC' }) {
  if ((process.env.NETWORK || 'testnet').toLowerCase() !== 'testnet') throw new Error('Peerlyn trading is testnet-only.');
  if (process.env.ENABLE_TRADING !== 'true') throw new Error('Trading is disabled. Set ENABLE_TRADING=true only after funding and reviewing the order parameters.');
  const { exchange, markets } = await loadContext({ withSigner: true });
  try {
    const market = markets.find(row => row.symbol === symbol);
    if (!market) throw new Error(`Unknown active Event Contract market: ${symbol}`);
    const onchain = await exchange.client.getMarketOnchain(market.info.marketId);
    if (onchain.status !== 1) throw new Error(`Market ${symbol} is not Trading on-chain (status ${onchain.status}).`);
    const result = await exchange.createOrder(symbol, 'limit', 'buy', Number(amount), Number(price), { timeInForce });
    return { network: TESTNET, market: symbol, order: result };
  } finally { await exchange.close(); }
}

async function watchMarket(symbol, onUpdate) {
  const { exchange, markets } = await loadContext();
  const market = markets.find(m => m.symbol === symbol) || markets[0];
  if (!market) throw new Error('No active Event Contract market available to watch.');
  const yes = market.outcomes?.[0]?.symbol;
  let open = true;
  (async () => { while (open) { const book = await exchange.watchOrderBook(yes, 20); onUpdate({ type: 'orderbook', market: market.symbol, book }); } })().catch(error => onUpdate({ type: 'error', error: error.message }));
  (async () => { while (open) { const trades = await exchange.watchTrades(yes, 50); onUpdate({ type: 'trades', market: market.symbol, trades }); } })().catch(error => onUpdate({ type: 'error', error: error.message }));
  return () => { open = false; exchange.close(); };
}

export { TESTNET, createExchange, loadContext, getMarkets, getMarket, getUserData, getCounterpartyIntelligence, watchMarket, placeEventContractOrder, buildEventContractOrder };

if (process.argv[1]?.endsWith('dreamdex.mjs')) {
  getMarkets().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => { console.error(error); process.exitCode = 1; });
}
