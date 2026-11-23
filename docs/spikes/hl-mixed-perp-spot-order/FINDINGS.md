# FINDINGS：一个 `order` action 混合 perp + spot（SIGLA-2194）

testnet 实测，2026-11-09 12:49Z，master `0x7FEA6971Eb1663623690Edbb779a05DD9440d824`（DEV 钱包，`unifiedAccount`，builder `0x1924…e5` 已授权 50）。脚本 [`probe.mts`](./probe.mts)，原始回包 [`result.json`](./result.json)。

## 官方口径

- [exchange-endpoint「Place an order」](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)：`orders` 数组每笔各带 `a`（asset），`grouping: "na" | "normalTpsl" | "positionTpsl"`，`builder` 可选；**没写**一个 action 能否同时含 perp 与 spot。
- [asset-ids](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids)：perp = `meta.universe` 下标；spot = `10000 + spotMeta.universe` 下标（PURR/USDC = `10000`）。
- [builder-codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)：perp 上限 0.1%、spot 上限 1%，spot 只收卖方；同样没写混合。

## 实验

都是 grouping `na`、Gtc 限价买单，买价 = 参考价 × 0.8（不会成交）。perp 腿 BTC（`a: 3`）0.00019 @ 60614 ≈ $11.5；spot 腿 PURR/USDC（`a: 10000`）4 @ 3.6454 ≈ $14.6。

| 组 | `orders` | builder | `statuses` |
|---|---|---|---|
| A | perp, spot | `f: 50` | `[{"error":"Order action has different asset classes."}]` |
| B | spot, perp | `f: 50` | 同上 |
| C | perp, spot（$3.6，低于 $10 最小名义） | `f: 50` | 同上 |
| D | perp, spot | 无 | 同上 |

外层恒为 `{"status":"ok","response":{"type":"order","data":{"statuses":[…]}}}`。前后快照（`result.json`）：两笔都没挂上，`frontendOpenOrders` 始终为空，原有 ETH 逐仓仓位 `szi` / `entryPx` / `rawUsd` 不变。

旁证（一次性查询，未落 `result.json`）：
- 12:40Z 起 `userNonFundingLedgerUpdates` / `userFunding` / `userFillsByTime` 均为空数组。
- 快照里 USDC `total` 与 `hold` 同步下降（如 −0.02）。实验结束后不发任何 action 再读两次（12:50:07Z、12:50:10Z），`total` 与 `hold` 同步 +0.1，第二次读数里 `hold` 与 ETH 仓位 `marginUsed` 相等。判断是 unified 账户下逐仓保证金随 mark 浮动，与实验无关。

## 结论

1. **不可行。** HL 在 action 层拒绝混合 asset class：整个 action 不执行，换顺序、去掉 builder 结果相同。C 组里低于最小名义的 spot 腿没有报自己的错，只回同一条 action 级错误，说明这条校验先于逐笔校验（只测了这一种非法腿）。
2. **整批拒绝时 `statuses` 只有 1 条，不是逐笔 N 条**，外层 `status` 仍是 `"ok"`。`hl__place_orders` 回执映射不能假设 `statuses.length === orders.length`；其他 action 级拒绝是否同形，留给实现票的 testnet QA。
3. `hl__place_orders` 维持「同一批限同一 `marketType`」，由入参校验在建意图前拦住，不必等 HL 拒。

## 未覆盖

- 主 DEX perp 与 HIP-3 builder DEX perp（`dex:COIN`）是否算同一 asset class：bot MVP 不开放 HIP-3（`docs/bot/tool-architecture.md` §3），未测。
- 同为 perp 或同为 spot 的多笔正常批量（逐笔 `statuses` 形态）不在本票，HL 文档示例已覆盖，实现票的 testnet QA 照常验。
- 撤单 action（`cancel`）混合 perp + spot 未测：本次没有挂上的单可撤。
