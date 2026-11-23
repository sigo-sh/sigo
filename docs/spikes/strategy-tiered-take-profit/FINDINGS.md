# SIG-208 分批止盈 testnet 实测

2026-11-20 UTC 05:00–05:13，Hyperliquid testnet，AVAX 逐仓 2x。各轮从该币空仓、无单开始，用约 36 testnet USDC 名义开多，最后确认该币空仓且无挂单。请求和响应中已脱敏账户地址与 64 位十六进制串。

## 映射与清仓

1. 开多 IOC 成交 5.26 AVAX @ 6.8587。先挂 `grouping: "positionTpsl"` 的卖方市场 SL（`s: "0"`），回执是 `waitingForTrigger`，数量随剩余仓位。
2. 单独提交三张 `grouping: "na"`、`r: true`、`t.trigger: { isMarket: true, tpsl: "tp", triggerPx }` 的卖方单。三张订单的 `s` 分别为 `0.73`、`1.76`、`1.76`，触发价分别为 `8.2254`、`8.5681`、`8.9108`。保护限价按触发价 × 0.9 后向下取整。
3. 三笔提交都回 `resting`、oid 和 cloid。`orderStatus(cloid)` 显示 `isPositionTpsl: false`、`reduceOnly: true`、`orderType: "Take Profit Market"`。它们与整仓 SL 同时挂着。独立单没有父入场单的 OCO 绑定。
4. 用只减仓 IOC 全平 5.26 AVAX。三档在同一交易所时间变成 `reduceOnlyCanceled`，SL 也从 `frontendOpenOrders` 消失。策略按所属 oid / cloid 检查，已经结束的清掉记录，仍在簿上的剩余档发撤单。脱敏记录见 [results.jsonl](./results.jsonl)。

标记价触发，market TP/SL 的滑点容忍为 10%。仓位级 SL 默认跟随整仓，带数量的独立 trigger 是固定数量。父订单绑定的 TP/SL 有满成才激活等额外行为，本映射从已成交仓位生成独立单。[HL TP/SL](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl) · [Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types) · [Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order) · [Info / orderStatus](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)

## 最低名义在触发时检查

- 约 $5 档，`0.74 @ 6.8405` 可挂，触发后 `minTradeNtlRejected`，原 oid 无成交。该轮随后撤保底单并全平。[dust.jsonl](./dust.jsonl)
- 约 $10.4 档，`1.53 @ 6.8365`，保护限价 `6.1528` 对应低于 $10 的名义。触发后按原 oid 成交 `1.53 @ 6.8324`，`userFillsByTime` 的 `startPosition` 为 `5.27`。探针在收尾查询阶段退出，随后用只减仓 IOC 平掉确认仍剩的 3.74 AVAX，核对零仓零单。该轮证明 $10 门槛没有按保护限价计算。[edge.jsonl](./edge.jsonl)
- 产品用共享 BigNumber 计算，以取整后的触发价 × 取整后的档量判断 $10，低于门槛的档跳过，量继续留在仓位。HL 实际执行仍取决于触发时的行情与撮合。[HL Error responses](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses)

## 覆盖边界

Testnet 覆盖协议层：独立 TP 和整仓 SL 并存，IOC 平到零后三档 `reduceOnlyCanceled`，约 $5 档触发被拒、约 $10.4 档按原 oid 成交。三份记录分别对应 `results`、`dust` 和 `edge`。低名义记录用 `dust.lastStatus`，门槛附近记录用 `activation.lastStatus`。

经 Bot `triggerKind: "tp"` 的签名路径、整仓 SL 触发清零、策略主动撤掉剩余档单均未上 testnet。Bot 映射、低名义退避与清仓时主动撤仍活跃的档单由替身集成用例覆盖。

## 复跑

```sh
HL_ENV_FILE=<主检出的测试凭据文件> pnpm exec tsx docs/spikes/strategy-tiered-take-profit/probe.ts AVAX results
HL_ENV_FILE=<主检出的测试凭据文件> pnpm exec tsx docs/spikes/strategy-tiered-take-profit/probe.ts AVAX dust
HL_ENV_FILE=<主检出的测试凭据文件> pnpm exec tsx docs/spikes/strategy-tiered-take-profit/probe.ts AVAX edge
```

探针只连 testnet，从进程内读取并核对测试地址与签名账户。近价档等候约一分钟，能否触发取决于行情。探针直接签名复核交易所映射。Bot 写和策略结算另在 `HlStrategyWrites.integration.test.ts`、`liveTakeProfitTiers.test.ts` 覆盖，包括多空 wire、只减仓归属、同毫秒多档、保底止损和剩余单清理。
