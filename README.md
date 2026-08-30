# Peerlyn

Peerlyn is a prediction-market interface and counterparty-intelligence layer for DreamDEX Event Contracts on Somnia testnet. It discovers live markets through the official Somnia Markets SDK, reads on-chain market state and books, attaches chain-head maker owners to price levels, reads public fills for behavioral analysis, and lets a connected wallet buy YES or NO with a real testnet order.

## Run

```bash
npm install
npm start
```

Open http://localhost:4173.

## Configuration

Copy `.env.example` to `.env`. Peerlyn refuses any `NETWORK` other than `testnet`.

Public market data works without a key. Signed trading requires a dedicated funded testnet wallet:

```env
PRIVATE_KEY=0x...
ENABLE_TRADING=true
```

Keep `ENABLE_TRADING=false` until the wallet has STT for gas and tUSDC collateral. `.env` and key files are ignored and must never be committed.

## Real prediction flow

1. Connect an injected wallet and switch it to Somnia Testnet (chain `50312`).
2. Choose BUY YES or BUY NO and enter a tUSDC collateral amount. Peerlyn derives the live outcome price, share estimate, and one-share payout from the current DreamDEX book.
3. Click Preview, then Submit. The server uses the official SDK `buildPlaceOrder` surface against the live pool to return exact approval/order calldata; it does not simulate or create a local trade.
4. The browser wallet signs the real approval (when required) and order transactions. Peerlyn polls `eth_getTransactionReceipt` and only displays Confirmed after a successful mined receipt. Wallet rejection, revert, timeout, and failed receipts stay visibly distinct.
5. The My Predictions panel reloads real STT/tUSDC balances, open orders, and outcome holdings from the SDK portfolio/indexer. Resolved holdings can be redeemed through the official SDK settlement flow in the next settlement UI iteration.

Browser wallet signing works for order placement through the SDK's browser `walletClient` architecture; this vanilla client sends the SDK-generated calls through `window.ethereum`. The existing `/api/dreamdex/orders` endpoint is a separate, opt-in server-side signer path and remains gated by `ENABLE_TRADING=true` and a server-only `PRIVATE_KEY`.

Before the first real prediction, fund the connected wallet with Somnia testnet STT for gas and test USDC at `0x70a86D8842FB63C4Ad2b7cdddF530eBf1BB25d8E` for collateral. Leave `NETWORK=testnet`; Peerlyn rejects non-testnet configuration and never uses a mainnet endpoint.

See [docs/integration-report.md](docs/integration-report.md) for the verified SDK flow, endpoints, Event Contract APIs, settlement behavior, and funding requirements.
