# How Peerlyn computes "observed" patterns

This note is for judges, reviewers, and anyone using the product. It explains what every counterparty badge and label actually means. Peerlyn describes **public, indexed activity**. It does not identify people, infer intent, score creditworthiness, or accuse anyone of wrongdoing.

Primary venue: **DreamDEX Event Contracts on Somnia testnet**. Polymarket public fills may appear as a **secondary, read-only** tape. They are not mixed into DreamDEX intelligence badges, books, or trading. Kalshi is out of scope: it has no on-chain maker/taker addresses to attribute.

## Data Peerlyn uses

| What you see | Where it comes from |
| --- | --- |
| Live markets and metadata | Official `@somnia-chain/markets-sdk` (`loadMarkets` / `fetchMarkets`), Event Contract indexer |
| Order book and prices | `fetchOrderBook` on the YES symbol; prices are probabilities |
| Resting maker wallets on a price level | On-chain open orders: `getAllOpenOrdersOnchain` |
| Recent market fills | `fetchTrades` on the YES symbol |
| A selected wallet's public history | `getPortfolio(address)` binary fills (maker via `maker`, taker via the taker-order join) |
| Polymarket public fills (secondary) | `GET https://data-api.polymarket.com/trades` (`takerOnly=false`). Each row is one observed `proxyWallet` plus side, price, and size. BUY/SELL is the trade side, not maker vs taker. |

Peerlyn never invents a fill, a wallet, a book row, or a missing address. If the indexer or chain does not supply a field, the UI says so.

## History windows

There is **no rolling calendar window** (no "last 24 hours") in this version. Each summary is a **count-capped recent snapshot**:

| Summary | Window |
| --- | --- |
| Selected-market fill list | Up to the **50** most recent public trades for that market's YES symbol |
| Wallet profile (fills, average size, markets traded, two-sided flag) | Up to the **100** most recent binary Event Contract fills that wallet participated in, newest first. No `since` timestamp filter. |
| Book concentration, active counterparties, large-trader label | **Current open orders** on the selected market, not historical fills. Bid and ask sides are paged on-chain (up to 10 pages × 100 orders per side). |
| Market catalog | Paged indexer read of currently **Trading**, unfinalized, unexpired Event Contract markets (100 per page, up to **400**). Sorted by recent `lastTradeAt`, then expiry. The catalog is refetched about every 30 seconds so new 15m/1h windows replace expired ones. |

If a wallet has been active for a long time, older fills beyond the 100-trade cap are not in the profile. If a market has more than 50 recent trades, older ones are not in the fill list.

## Fill-count threshold: classified vs unknown

A wallet is **not classified** until it has enough public fills in the 100-trade window.

| Public fills in the window | Badge / treatment |
| --- | --- |
| Fetch failed | **History unavailable** — this is an error, not "unknown". Selected-market data is left as-is and is not mixed into a fake profile. |
| 0 fills, fetch succeeded | **No public Event Contract history indexed** for this wallet. Treat as genuinely unindexed in this window, then confirm on the explorer (see below). |
| 1–4 fills | **Insufficient history**. Counts (fill count, average size, markets traded, maker vs taker counts) are still shown. The wallet is **not** given an activity-pattern badge. |
| 5 or more fills | Wallet is classified: **Observed on YES and NO** if the two-sided test passes, otherwise **Observed public activity**. |

The threshold is **5 public fills**. Below that, Peerlyn will not put a pattern label on the wallet.

Average size is the mean outcome-token quantity across all fills in the window (maker and taker). Markets traded is the count of distinct market addresses in that same window.

## What "two-sided quoting" means here

The code flag is `observedTwoSided`. The UI badge is **Observed on YES and NO**.

**Definition:** among the wallet's **maker** fills in the 100-trade window (fills where `asMaker` is true), at least one fill's side string contains `YES` **and** at least one contains `NO`.

That is **observed maker activity on both YES and NO outcomes** in the indexed window. It is **not**:

- proof the wallet quoted both sides at the same time
- a market-maker or professional-trader label
- a statement about bids and asks on one book
- a verdict about strategy or intent

Taker fills do not count toward this flag. If maker-side is missing on a row, that row does not count.

## Book-level labels (selected market)

These use **current resting orders**, grouped by owner address, on the YES book.

Let `top share` = largest owner's remaining size ÷ total remaining size of owners Peerlyn can see.

| Label | Rule |
| --- | --- |
| **Ownership incomplete** / concentration **Unknown** | No owner quantities available. Peerlyn does not infer owners from the book. |
| **High concentration** | Top share ≥ 50% |
| **Moderate concentration** | Top share ≥ 25% and < 50% |
| **Distributed makers** | Top share < 25% |
| **Large trader activity: Observed** | Top share ≥ 25% |
| **Large trader activity: Limited** | Owners are known and top share < 25% |
| **owner unknown** (a price level) | No on-chain open-order owner matched that price |

Active counterparties is the number of distinct owner addresses on that snapshot, not unique traders over time.

## Unknown vs a silent fetch failure

Peerlyn must keep these apart.

**Unknown / unindexed** (data arrived, field missing or empty):

- Maker or taker address not supplied on a fill. Binary taker identity often lags: `OrderFilled` is indexed before the taker's `OrderPlaced` is bridged, so `taker` can be null even though the fill is real. Peerlyn shows **Unknown** and does not guess.
- Wallet profile returned successfully with **zero** fills.
- Book level with no matching on-chain owner.

**Fetch failure** (do not treat as unknown):

- Intelligence request errors (`Cross-market history unavailable: …`).
- Market detail, book, or trade request errors.
- Disconnected or stale live sync.

Before a demo or submission:

1. Pick at least **3 displayed DreamDEX fills** and confirm maker address, taker address, price, and size against [Shannon explorer](https://shannon-explorer.somnia.network). They must match exactly. Any mismatch is a data-pipeline bug and blocks submission.
2. Pick at least **one** wallet shown as unindexed / unknown and confirm on the explorer that it has **no matching on-chain history** — not a request that failed quietly.

## Polymarket secondary fills — known limitation

Polymarket rows use the public data-api `proxyWallet` field. Peerlyn does **not** call authenticated CLOB L2 `/data/trades` and does **not** disambiguate order signer vs funded wallet.

In Safe, proxy, and some deposit-wallet flows those can be two different addresses. The observed wallet on a Polymarket fill **may be the order signer rather than the funded maker wallet**. Do not treat that label as the on-chain funder. Revisit if this affects a meaningful share of displayed fills.

BUY vs SELL is not maker vs taker. An aggressive sell is still a taker. Peerlyn therefore does not label Polymarket rows as maker/taker.

Never use a Polygon transaction's `from` address as the counterparty. Relayers submit many Polymarket matches.

## Event Contract windows

DreamDEX catalogs often show several BTC or ETH cards with the same question text. Those are **different `marketId`s** (15m / 1h / 4h / 24h windows), not a duplicate-row bug. The UI labels each card with cadence and expiry so windows stay distinct. Peerlyn lists currently **active** Trading windows only. Settled, voided, and already-expired windows are excluded from discovery. The indexer can still hold hundreds of unfinalized older windows; those stay out of the main catalog.

## Language we use on purpose

- **Observed** — seen in public indexed data in the window above.
- **Public fills** — Event Contract trades the indexer returned; not private flow, not identity.
- **Not a verdict** — a pattern description, not a judgment.

Peerlyn does not present a wallet label as a legal identity, a person, or a finding of misconduct.

## Where this appears in the product

The market workspace intelligence panel shows a short version of these rules (what **observed** means, the 5-fill threshold, YES/NO maker activity, and the **not a verdict** disclaimer), with a link to this file for the full definitions. If a badge is visible, its meaning is one of the rows in this document.
