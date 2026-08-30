# Peerlyn DreamDEX Testnet Integration Report

Source of truth: the official `somnia-chain/dreamdex-bot-kit`, especially `packages/ec-core`, `docs/getting-started.md`, `docs/event-contracts.md`, and the `ec-*` strategies. Peerlyn is scoped to Event Contracts, not generic spot trading.

## Environment and endpoints

Required for the official Event Contract SDK:

```env
NETWORK=testnet
PRIVATE_KEY=0x...                 # only for signed account reads/trading
```

Peerlyn uses the official testnet defaults:

- Chain: `50312`
- RPC: `https://dream-rpc.somnia.network`
- Event Contract indexer: `https://dev.smk.somnia.host/v1/graphql`
- Event Contract chain WebSocket: `wss://api.infra.testnet.somnia.network/ws`

The REST/SIWE endpoints supplied in the brief (`https://stg.api.dreamdex.io/v0` and `wss://stg.api.dreamdex.io/v0/ws/public`) belong to the Bot Kit's spot `packages/core` client. That client authenticates with `GET /auth/nonce`, a locally signed EIP-4361 SIWE message whose Chain ID is `50312`, then `POST /auth/login` for a JWT. The Event Contract SDK does not use a DreamDEX API key or that REST JWT flow for its market/book/trading surface.

## Event Contract SDK surface

- Discovery: `new SomniaMarkets({ indexerUrl, chain, wsRpcUrl, addresses, privateKey? })`, then `loadMarkets(true)` / `fetchMarkets()`. Binary rows are identified by `market.info.marketType === "BINARY"`.
- Metadata: `market.info.marketId`, `poolAddress`, `marketAddress`, `asset`, `strike`, `intervalSec`, `tradingStart`, `expiry`, `operatorId`, and `venueId`; outcomes are `market.outcomes` with YES/NO symbols.
- Venue: `ec-core.activeMarkets()` scopes by `VENUE_ID` or `OPERATOR_ID`; if unset it infers one venue only when live rows agree and throws on ambiguity. Peerlyn follows that dynamic discovery behavior.
- Book: `fetchOrderBook(yesSymbol, depth)` for a snapshot, or `watchOrderBook(yesSymbol, depth)` for live updates. Event Contract prices are probabilities; use the YES symbol and the SDK's outcome lens.
- State: `exchange.client.getMarketOnchain(marketId)`; gate writes on status `1` (`Trading`), not lagging indexer status.
- Fills: `fetchTrades(symbol)` / `watchTrades(symbol)`; underlying fill rows contain maker and taker addresses, but binary taker identity can lag until the taker-order bridge is indexed, so Peerlyn must show unknown rather than infer it.
- Balances: `fetchBalance()`; binary outcome balances are keyed by YES/NO tradable symbols. Open orders: `fetchOpenOrders()` or `watchOrders(symbol)`.
- Positions: Event Contracts are outcome-token holdings, not perp positions. Read portfolio/outcome balances through `fetchBalance()` or `exchange.client.getPortfolio(address)`; `fetchPositions()` is for perps and is not the Event Contract position API.
- Orders: `createOrder(outcomeSymbol, "limit"|"market", "buy"|"sell", amount, price, params)` for the unified surface, or official `ec-core.placeLimit()` for exact tick/lot integer handling, expiry, funding checks, and receipt validation. Peerlyn leaves trading opt-in with `ENABLE_TRADING=false`.
- Updates: `watchOrderBook`, `watchTrades`, `watchOrders`, and `watchMyTrades` use the SDK live store and chain WebSocket with reconnect behavior. Peerlyn's adapter exposes orderbook and trade watches.
- Settlement: `exchange.redeem()` / raw `ec-core.redeemOutcome()`, with `claimSettled` / `maybeClaim` for finalized markets. Winning tokens redeem after resolution; voided markets refund both sides at 0.5; settlement fees apply to winners.

## Testnet setup

Use Node 20+, a funded EVM wallet, native STT for gas, and test collateral (the official kit identifies test USDC at `0x70a86D8842FB63C4Ad2b7cdddF530eBf1BB25d8E`). The Bot Kit supports a faucet through its raw SDK tier. Start read-only/dry-run; do not set `ENABLE_TRADING=true` until the wallet and collateral are verified. Never commit `.env` or a private key.
