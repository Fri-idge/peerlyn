# Peerlyn Product Requirements Document

**Status:** Hackathon prototype / active build  
**Version:** 0.1  
**Network:** DreamDEX Event Contracts on Somnia testnet only  
**Product name:** Peerlyn

## 1. Product Summary

Peerlyn is a counterparty-transparency and market-analysis layer for DreamDEX Event Contracts. It helps a trader understand the observable behavior behind a market level before placing a trade and review the actual fill afterward.

Peerlyn uses public market, order-book, fill, and on-chain account data. It describes patterns, not identity, intent, creditworthiness, or wrongdoing. DreamDEX Event Contracts on Somnia testnet are the primary product. Polymarket public fills may appear as a clearly labeled secondary, read-only comparison source. Polymarket is not an execution venue. Kalshi is not in scope.

## 2. Problem

Event Contract traders can see prices and liquidity, but they have limited context about who is providing that liquidity or how a fill relates to prior public activity. This makes it harder to evaluate market quality, concentration, and execution context.

Peerlyn should make that context legible without claiming knowledge that the underlying public data cannot support.

## 3. Goals

- Discover live DreamDEX Event Contract markets from the official SDK.
- Show real-time market metadata and probability-based order-book data.
- Attribute observable maker activity to wallet addresses where the chain/indexer provides it.
- Summarize public fill patterns by wallet and market.
- Support wallet connection for account-aware reads and future signed actions.
- Provide transparent, cautious language around counterparty patterns.
- Keep the integration testnet-only and avoid invented API-key or mock-data systems.

## 4. Non-goals

- Identity resolution, KYC, deanonymization, or labeling a wallet as malicious.
- Investment advice, trade recommendations, or guaranteed execution outcomes.
- Generic spot trading or perpetual futures analytics.
- Mainnet access, mainnet deployment, or mainnet trading.
- Replacing the existing browser wallet connection.
- Making trading available by default.
- Multi-venue execution (Polymarket, or any venue beyond DreamDEX/Somnia) — out of scope for this submission.
- Kalshi, or any centralized venue with no on-chain maker/taker addresses.
- Polymarket order execution. Read-only Polymarket public fills may be shown as a secondary source, separate from the DreamDEX-native panel. Safe/proxy signer-versus-funder disambiguation is not implemented.

## 5. Primary User

An Event Contract trader using DreamDEX testnet who wants to inspect market depth, liquidity providers, and recent public fills before or after an execution.

## 6. Core User Journeys

### 6.1 Inspect a live market

1. User opens Peerlyn.
2. Peerlyn discovers active Event Contract markets dynamically.
3. User selects a market and time window.
4. Peerlyn displays market metadata, YES/NO outcomes, probability prices, and order-book depth.
5. User selects a book level to inspect the observable maker profile.

### 6.2 Review a counterparty pattern

1. User selects a maker or a recent fill.
2. Peerlyn loads public fills and available portfolio/account data.
3. Peerlyn summarizes frequency, average size, markets traded, and observed two-sided quoting.
4. Peerlyn displays unknown or incomplete fields explicitly when indexing is delayed.

### 6.3 Connect a wallet

1. User selects `Connect wallet`.
2. Existing browser wallet behavior is preserved.
3. Peerlyn reads the connected address and loads account-aware outcome balances where available.
4. No private key is exposed to the browser.

### 6.4 Optional testnet trading

Trading remains disabled unless `ENABLE_TRADING=true` is explicitly configured on the server with a dedicated funded testnet wallet. The server validates testnet configuration, wallet presence, balance, collateral, order parameters, and transaction receipts before reporting success.

## 7. Functional Requirements

### Market discovery and metadata

- Use `SomniaMarkets` from `@somnia-chain/markets-sdk`.
- Load markets with `loadMarkets(true)` / `fetchMarkets()`.
- Filter to Event Contract markets using `market.info.marketType === "BINARY"`.
- Discover the active venue dynamically from market data when `VENUE_ID` is not configured.
- Refuse ambiguous multi-venue results rather than silently selecting one.
- Display `marketId`, pool and market addresses, asset, strike, interval, trading start, expiry, operator, venue, and YES/NO outcomes.

### Market data

- Read order-book snapshots through `fetchOrderBook(yesSymbol, depth)`.
- Support live order-book updates through `watchOrderBook(yesSymbol, depth)`.
- Treat Event Contract prices as probabilities and label the YES/NO outcome lens clearly.
- Read authoritative on-chain market state through `exchange.client.getMarketOnchain(marketId)`.
- Treat on-chain status `1` as Trading when gating actions.

### Fills, orders, and accounts

- Read fills with `fetchTrades(symbol)` and monitor them with `watchTrades(symbol)`.
- Show maker and taker addresses only when supplied by the data source.
- Show `Unknown` when binary taker identity has not yet been indexed; never infer identity.
- Read balances through `fetchBalance()`.
- Read Event Contract outcome holdings through `fetchBalance()` or `exchange.client.getPortfolio(address)`.
- Do not use perp-specific `fetchPositions()` as the Event Contract position API.
- Read open orders through `fetchOpenOrders()` or `watchOrders(symbol)`.
- Expose order placement only through the official SDK surfaces and only when explicitly enabled.

### Settlement

- Support read-only display of market resolution and settlement state.
- Use the SDK's `exchange.redeem()` / `redeemOutcome()` flow for settlement actions when enabled in a later release.
- Use `claimSettled` / `maybeClaim` for finalized markets.
- Explain that winning outcome tokens redeem after resolution, voided markets refund both sides at 0.5, and settlement fees may apply to winners.

### Live updates

- Use the official Event Contract chain WebSocket and SDK live-store watchers.
- Support order-book, trade, order, and own-trade update streams as needed.
- Reconnect cleanly and show stale/disconnected state in the interface.
- Keep the last valid snapshot visible while clearly marking its age.

## 8. Transparency and Safety Requirements

- Use language such as `observed`, `public fills`, and `not a verdict`.
- Do not present wallet labels as legal identity.
- Distinguish indexed data from authoritative on-chain state.
- Preserve incomplete, delayed, or unknown data states.
- Do not fabricate market rows, books, fills, balances, or API responses.
- Disable signed trading by default.
- Reject any configuration where `NETWORK` is not `testnet`.
- Never hardcode or expose a private key.
- Never commit `.env`, wallet files, or secrets.

## 9. Technical Requirements

### Official integration

Peerlyn must follow the official `somnia-chain/dreamdex-bot-kit` and `@somnia-chain/markets-sdk` patterns. It must not invent a DreamDEX API-key flow.

### Testnet configuration

```env
NETWORK=testnet
RPC_URL=https://dream-rpc.somnia.network
INDEXER_URL=https://dev.smk.somnia.host/v1/graphql
WS_RPC_URL=wss://api.infra.testnet.somnia.network/ws
PRIVATE_KEY=
VENUE_ID=
OPERATOR_ID=
ENABLE_TRADING=false
```

The Bot Kit's spot REST/SIWE flow is separate from Peerlyn's Event Contract SDK surface. If that REST client is used in a future feature, its authentication must follow `GET /auth/nonce`, locally signed EIP-4361 SIWE with chain ID `50312`, and `POST /auth/login`; no API key should be added without an explicit SDK requirement.

### Network constants

- Somnia testnet chain ID: `50312`
- Testnet RPC: `https://dream-rpc.somnia.network`
- Event Contract indexer: `https://dev.smk.somnia.host/v1/graphql`
- Event Contract WebSocket: `wss://api.infra.testnet.somnia.network/ws`
- Test collateral requirement: native STT for gas and test USDC for collateral.

## 10. Interface Requirements

- First screen is the usable market workspace, not a marketing landing page.
- Header includes Peerlyn branding, testnet status, live-sync state, and wallet connection.
- Market workspace includes market metadata, order book, outcome probability, and pre-trade context.
- Recent activity includes actual public fills and post-trade context.
- Profiles remain compact, scannable, and grounded in observed data.
- Dark operational interface with stable responsive layouts for desktop and mobile.
- Logo asset: `assets/peerlyn-logo.png`; original source retained as `assets/peerlyn-logo-source.jpeg`.

### 10.1 Methodology document and in-product explanation

`docs/methodology.md` is a required deliverable. It must be written in plain language for judges and reviewers, and must explain exactly how "observed" patterns are computed, including at least:

- The fill-count threshold before a wallet is classified versus shown as unknown.
- How "two-sided quoting" is defined.
- What window of history is used for each summary.

The same explanation, or a link or summary of it, must be surfaced directly in the product UI. A user must not have to read source or repo docs to understand what a badge or label means.

## 11. Error and Empty States

Peerlyn must clearly distinguish:

- No live Event Contract markets found.
- Market metadata unavailable.
- Order book unavailable or stale.
- WebSocket disconnected.
- Maker/taker identity not indexed.
- Wallet not connected.
- Private key not configured for signed server actions.
- Insufficient STT gas or test collateral.
- Trading disabled by configuration.
- Market not in on-chain Trading state.
- Settlement unavailable because the market is unresolved or already claimed.

## 12. Acceptance Criteria

- The app runs locally with `npm install` and `npm start`.
- The app serves at `http://localhost:4173`.
- Public read-only market discovery works without a private key.
- At least one live Event Contract market can be discovered when the testnet indexer has live markets.
- Real metadata and order-book data are displayed without mock DreamDEX responses.
- Testnet WebSocket updates can be connected and stale state is handled.
- Browser wallet connection remains functional.
- No mainnet endpoint or chain ID is used.
- Trading remains off unless explicitly enabled.
- `npm run check` passes.
- Secrets remain outside source control.
- Before any demo or submission, at least 3 displayed DreamDEX fills (maker address, taker address, price, size) are manually cross-checked against https://shannon-explorer.somnia.network and confirmed to match exactly. Any discrepancy is treated as a data pipeline bug and blocks submission.
- Before any demo or submission, at least one wallet shown as unindexed/unknown is confirmed to genuinely have no matching on-chain history on the explorer, not a silent fetch failure.
- Before any demo or submission, at least 3 displayed Polymarket fills (maker address, taker address, price, size) are cross-checked against https://polygonscan.com using `POLYGONSCAN_API_KEY` and confirmed to match the `OrderFilled` logs exactly. Maker/taker roles must come from those on-chain logs, never from the BUY/SELL field. `node scripts/verify-fills.mjs` performs this check and exits non-zero on any mismatch; a fallback to a public RPC instead of Polygonscan is reported and does not satisfy this criterion. Any discrepancy is treated as a data pipeline bug and blocks submission.

## 13. Local Setup and Funding

1. Copy `.env.example` to `.env`.
2. Leave `ENABLE_TRADING=false` for read-only use.
3. For signed testnet actions, set `PRIVATE_KEY` locally only.
4. Fund the dedicated wallet with testnet STT for gas and test USDC collateral. The current official test USDC address is `0x70a86D8842FB63C4Ad2b7cdddF530eBf1BB25d8E`.
5. Never paste or commit the private key.

## 14. Future Work

- Improve market selector and event-specific metadata presentation.
- Add richer wallet profile history and concentration analytics.
- Add explicit WebSocket connection diagnostics.
- Add guarded testnet order entry and cancellation UI.
- Add settlement and redemption UI after read-only resolution handling is proven.
- Add automated integration tests against a controlled testnet fixture.
