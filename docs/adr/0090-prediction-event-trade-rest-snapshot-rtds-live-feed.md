---
status: accepted
date: 2026-08-07
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Prediction Event Trade uses REST snapshots with RTDS live reconciliation

Prediction detail `Activity` is an event-scoped public all-participant `PredictionEventTrade` feed, not the account-scoped `PredictionActivity` history. Its initial and reconciliation snapshots come from the documented public Data API `GET /trades?eventId=…&takerOnly=false`: the protocol spike proved that Polymarket's first-party-used but undocumented RTDS `activity` / `trades` stream emits maker, taker, complementary-outcome, and multi-maker-fill rows, so the earlier `takerOnly=true` snapshot was not isomorphic with the live increment. The first page contains ten rows and an in-view bottom sentinel fetches further ten-row pages by offset; a rolling-series window owns its own feed and switching windows replaces it.

The client installs the current `event_slug` RTDS subscription before fetching its REST snapshot, buffering frames whenever the socket becomes available, then reconciles by lowercase `transactionHash`: once REST indexes a transaction, its complete `takerOnly=false` transaction group replaces that transaction's optimistic RTDS group. Neither source exposes a unique row id; a normalized transaction/hash + participant + side + asset + price + size fingerprint may suppress exact duplicates and provide deterministic order only, never claim fill identity or discard distinguishable rows. Decoder/schema mismatch, an unexpected event slug, or an identity collision degrades the feed instead of constructing a partially trusted domain row. The runnable evidence and current compatibility boundary are recorded in `.scratch/prediction-activity/FINDINGS.md`.

RTDS reconnect does not replay missed transactions and REST indexing is eventually consistent, so disconnect immediately removes the `Live` claim and enters recovering/degraded state while retaining confirmed rows. Reconnect closes and reopens the keyed socket, buffers new frames, and polls a bounded set of overlapping leading REST pages to reconcile rows that do become visible. The upstream exposes no completion watermark, so a disconnected mount cannot prove that every unknown gap transaction has indexed: it remains delayed/stale instead of using an unchanged snapshot or an elapsed timeout to falsely restore `Live`. Polling-only was rejected because its observed indexing delay cannot support the reference interaction's live promise, while the existing CLOB `last_trade_price` stream lacks the profile and transaction data required by the row contract.

This feature is the third RTDS keyed-channel lifecycle alongside comments and underlying prices, so duplicated refcount, heartbeat, reconnect, and resubscribe machinery is extracted into one context-private lifecycle module; comment, crypto-price, and event-trade transports retain their own keys, subscription builders, and frame decoders. The extraction keeps one socket per active subscription key: the spike proved that a later same-topic subscription replaces the earlier filter, a same-topic batch activates only its first key, and the undocumented stream ignores the attempted unsubscribe shape. Switching keys therefore marks the old generation stale, closes its socket, and opens a new socket instead of relying on multiplex or unsubscribe acknowledgement.
