// Read-only Polygon receipt access for the Polymarket secondary source.
// Polymarket's data API exposes each participant as its own row with no
// maker/taker labeling. The CTF Exchange `OrderFilled` log on the receipt is
// the only public source that labels roles, so Peerlyn reads it and never
// guesses from BUY/SELL.

const POLYGON_CHAIN_ID = 137;
const ETHERSCAN_V2 = 'https://api.etherscan.io/v2/api';
const FALLBACK_RPCS = ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org', 'https://1rpc.io/matic'];
// keccak256("OrderFilled(bytes32,address,address,uint256,uint256,uint256,uint256,uint256)")
const ORDER_FILLED_TOPIC = '0xd543adfd945773f1a62f74f0ee55a5e3b9b1a28262980ba90b1a89f2ea84d8ee';

const receiptCache = new Map();
const RECEIPT_TTL_MS = 10 * 60 * 1000;

const addrFromTopic = topic => topic ? `0x${String(topic).slice(26).toLowerCase()}` : null;
const word = (data, index) => BigInt(`0x${String(data || '0x').slice(2 + index * 64, 2 + (index + 1) * 64) || '0'}`);

async function rpcReceipt(url, hash) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }),
    signal: AbortSignal.timeout(10000)
  });
  const payload = await response.json();
  if (payload.error) throw new Error(payload.error.message || 'RPC error');
  return payload.result || null;
}

async function polygonscanReceipt(hash, apiKey) {
  const url = new URL(ETHERSCAN_V2);
  url.searchParams.set('chainid', String(POLYGON_CHAIN_ID));
  url.searchParams.set('module', 'proxy');
  url.searchParams.set('action', 'eth_getTransactionReceipt');
  url.searchParams.set('txhash', hash);
  url.searchParams.set('apikey', apiKey);
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  const payload = await response.json();
  if (payload.status === '0' || payload.error) throw new Error(payload.result || payload.error?.message || 'Polygonscan error');
  return payload.result || null;
}

// Returns { receipt, provider, error }. Polygonscan (Etherscan V2, chainid 137)
// is used when POLYGONSCAN_API_KEY is set; public RPCs are the fallback.
async function getPolygonReceipt(hash) {
  const cached = receiptCache.get(hash);
  if (cached && Date.now() - cached.at < RECEIPT_TTL_MS) return cached.value;
  const apiKey = (process.env.POLYGONSCAN_API_KEY || '').trim();
  const attempts = apiKey ? [['polygonscan', () => polygonscanReceipt(hash, apiKey)]] : [];
  for (const url of FALLBACK_RPCS) attempts.push([url, () => rpcReceipt(url, hash)]);
  let lastError = null;
  for (const [provider, run] of attempts) {
    try {
      const receipt = await run();
      const value = { receipt, provider, error: receipt ? null : 'receipt not found' };
      receiptCache.set(hash, { at: Date.now(), value });
      return value;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return { receipt: null, provider: apiKey ? 'polygonscan+rpc' : 'rpc', error: lastError || 'no provider responded' };
}

// Decode every OrderFilled log on a receipt into { maker, taker, size, price }.
// Amounts are 6-decimal: the larger of maker/taker amount is the share
// quantity, the smaller is the USDC quote, so price = quote / shares.
function decodeOrderFilled(receipt) {
  return (receipt?.logs || [])
    .filter(log => String(log.topics?.[0]).toLowerCase() === ORDER_FILLED_TOPIC)
    .map(log => {
      const makerAmount = Number(word(log.data, 2));
      const takerAmount = Number(word(log.data, 3));
      const shares = Math.max(makerAmount, takerAmount);
      const quote = Math.min(makerAmount, takerAmount);
      return {
        maker: addrFromTopic(log.topics?.[2]),
        taker: addrFromTopic(log.topics?.[3]),
        size: shares / 1e6,
        price: shares ? quote / shares : null,
        logIndex: Number(log.logIndex)
      };
    });
}

export { getPolygonReceipt, decodeOrderFilled, ORDER_FILLED_TOPIC, POLYGON_CHAIN_ID };
