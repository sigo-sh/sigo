# Order submission testnet smoke evidence

Date: 2026-08-12

Issue: #138

## Result

The current `develop` checkout completed the full order-lifecycle matrix against Hyperliquid
testnet: **8/8 passed in one run (1.5 minutes)**. The dedicated wallet address was
`0x7FEA6971Eb1663623690Edbb779a05DD9440d824`; the private key, typed-data payloads, and signatures
were not logged.

The browser ran the current local build at `http://localhost:7001` with `NETWORK=testnet` and
`DEV_AUTO_AUTH=1`. DEV auto-auth only selects the dedicated account locally: every order action was
still signed by that account and sent to `api.hyperliquid-testnet.xyz`. The Playwright safety fixture
blocked every other `/exchange` host and required the explicit write opt-in.

```bash
set -a; source apps/web/.env.local; set +a
E2E_ALLOW_TESTNET_WRITE=1 \
E2E_TESTNET_BASE_URL=http://localhost:7001 \
pnpm --filter web exec playwright test \
  -c playwright.testnet-write.config.ts \
  e2e/testnet-write/order-lifecycle
```

## Signed matrix and cleanup

| Journey | Result | Authoritative identifier and exact cleanup |
| --- | --- | --- |
| Attached TP/SL | passed, 9.8 s | three original cloIDs; child oids first, parent oid last |
| Main limit | passed, 6.0 s | returned resting oid; cancel that oid; verify its Order History events |
| Main market | passed, 10.5 s | returned fill oid; reduce-only close the BTC position |
| Lost exchange ack recovery | passed, 17.6 s | five original cloIDs; recovered oids; cancel each oid |
| Quick Order market | passed, 12.6 s | returned fill oid; reduce-only close the BTC position |
| Scale | passed, 7.7 s | three original cloIDs and three returned oids; cancel every oid |
| Four trigger variants | passed, 14.4 s | one original cloid per variant; resolve and cancel its oid |
| TWAP | passed, 8.3 s | returned twapId; terminate that exact twapId and close any first slice |

Every confirmation test observed the dialog enter `confirming` before accepted cleanup and counted
exactly one matching placement request. The recovery experiment deliberately discarded the direct
ack, queried only the original cloid, and never replayed placement.

After the matrix, direct Hyperliquid `frontendOpenOrders` and `clearinghouseState` reads for the
dedicated wallet returned:

```json
{
  "btcOpenOrders": [],
  "btcPositions": []
}
```

No cancel-all or close-all operation was used. Pre-existing non-BTC testnet objects were left
untouched.

## Recovery visibility measurement

The durable, redacted sample log is
[`order-status-visibility-2026-08-12.json`](./order-status-visibility-2026-08-12.json). All five
placements were initially `unknownOid`, then became authoritative `open` records for the same cloid
within 899–960 ms. Every sample had `exchangePlacementCount=1`, and its recovered oid matched the
oid used for cleanup. Poll interval was 250 ms and deadline was 10 seconds.

## Evidence retention

The table above and the committed sanitized visibility JSON are the durable evidence. Raw Playwright
traces are disabled because their network records would retain signed `/exchange` request bodies;
ephemeral local screenshots are not treated as reviewable evidence.

## Deployment deviation

An earlier run against `https://testnet.sigla.pro` proved successful signed writes for Main Market,
Quick Order, Attached TP/SL, Scale, Trigger, and TWAP, but fresh-context Enable Trading was
intermittent before any placement. The same deployed build also exposed an already-fixed stale-build
`Value is null` recovery crash; it did not reproduce on the current checkout.

The remaining deployment-auth deviation is tracked in
[#139](https://github.com/berthlab/berth/issues/139). It does not change the current branch's order
lifecycle result and must not be hidden by retrying an order placement.

## Protocol grounding

The safety budget follows the official facts: normal orders require at least $10 notional; TWAP
sends a suborder every 30 seconds; Scale expands to multiple independent limit orders. The Scale
case therefore allocates $12 per child, attached TP/SL sizes its lowest trigger leg above $10, and
the five-minute TWAP reserves $10 for each of its 11 scheduled slices. See
[Error responses](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses)
and [Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types).
