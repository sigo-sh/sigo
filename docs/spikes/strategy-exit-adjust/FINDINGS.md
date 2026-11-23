# FINDINGS：离场单管理规则调整交易所上的仓位级止盈止损（SIG-199）

- 日期：2026-11-19，UTC 11:54–12:01（先撤后挂两次）；14:10–14:11（深审后改成先挂后撤，再跑一次）
- 环境：HL testnet，SIG-199 测试账户（unifiedAccount），SOL 逐仓 5x，每次开约 $12.6（0.17 SOL）
- 结论：
  - 规则把止损或止盈挪动后，产品现在算出「先挂新的 position_tpsl、挂上后再撤旧的」（深审后改的顺序，见第 2 节第 4 条）。
  - 撤旧的之前，交易所上新旧两对并存（4 张仓位级单子）；撤完只剩新的一对，按调整后的触发价挂着，数量是 `0.0`（跟随整仓）。
  - 没有变化的根不发单。
  - 三次完整实测结果一致。每次收尾都平仓撤单，核对无残留。
- 证据：
  - 先挂后撤（现行顺序）：[`results/2026-11-19T14-10-51.861Z-run.jsonl`](./results/2026-11-19T14-10-51.861Z-run.jsonl)
  - 先撤后挂（改顺序之前）跑通的两次：[`results/2026-11-19T11-56-32.391Z-run.jsonl`](./results/2026-11-19T11-56-32.391Z-run.jsonl)、[`results/2026-11-19T12-00-22.923Z-run.jsonl`](./results/2026-11-19T12-00-22.923Z-run.jsonl)
  - 被外部打断的首跑：[`results/2026-11-19T11-54-48.053Z-run.jsonl`](./results/2026-11-19T11-54-48.053Z-run.jsonl)，见第 4 节

## 1. 实测了什么

策略侧不另写逻辑，直接用产品代码（[`strategy.ts`](./strategy.ts)）。定义用的是一份带离场单管理组的结构化定义：

- 开多：止损 3%、止盈 5%，以信号收盘价为基准。
- 管理规则 1：浮盈 ≥ −100% 时，止损收紧到持仓均价下方 1%（`moveStop`，`side: "loss"`）。
- 管理规则 2：止盈改到持仓均价上方 2%（`moveTakeProfit`）。

每一根都把当前 mark 当收盘，依次经过：

1. 编译后的脚本
2. `createSignalRuntime`，传入的 `LiveLedger.view` 带当前仓位的 `entryId` 与离场单
3. `LiveLedger.declare`
4. `ensureLiveExitOrders`

最后算出的写，按 Bot 写管线 `quotePositionTpsl` 的口径翻成 HL action，见 [exchange endpoint · place an order](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)：

- 触发腿 `s: "0"`、`r: true`、`isMarket: true`。
- 保护价 = 触发价 × 0.9，向不利方向取到 tick。
- `grouping: "positionTpsl"`；撤单走 [cancel](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-order-s)。

核对用 [`frontendOpenOrders`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-open-orders-with-additional-frontend-info) 中该币 `isPositionTpsl` 的单子。

| 根 | 发生的事 | 产品算出的写 | 交易所上（第二次实测） |
|---|---|---|---|
| 1 | 空仓开多：IOC 成交 0.17 @ 74.381 | `position_tpsl` tp 78.1 / sl 72.149 | Take Profit Market 78.1、Stop Market 72.149，sz `0.0` |
| 2 | 规则 1 成立：止损收紧到 74.381 × 0.99 = 73.637 | `cancel` [两个旧 oid] + `position_tpsl` tp 78.1 / sl 73.637 | 旧单没了，新的 Stop Market 73.637；止盈仍是 78.1，但换了新 oid |
| 3 | 规则 1 用参数关掉，规则 2 成立：止盈改到 74.381 × 1.02 = 75.868 | `cancel` [两个旧 oid] + `position_tpsl` tp 75.868 / sl 73.637 | 新的 Take Profit Market 75.868、Stop Market 73.637 |
| 4 | 规则 1 再次成立，但止损已在 73.637（只收紧） | 不发单 | 不变 |

第一次完整实测（成交价 74.399）结果相同：sl 72.167 → 73.655，tp 78.118 → 75.886。

## 2. 结论与产品口径

1. **调整改的是交易所上的仓位级止盈止损。**
   - 改止损或止盈都会整对重挂、再撤掉整对旧单，所以没改的那条腿也会换新 oid。
   - 原因是 `ensureLiveExitOrders` 按「声明签名」比对：调整落成同 id 的 `exit` 意图，签名一变就挂新撤旧。新挂的仍是 `s: "0"` 跟随整仓的仓位级单子（[TP/SL](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl)）。
   - 这条路径不需要新 HL 单型，也不需要改 Bot 接缝。
2. **价位按 HL 规则取整。**
   - 产品按 5 位有效数字、最多 `6 − szDecimals` 位小数，向对用户不利的方向取整（平多向下）。HL 全部收下了（[tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)）。
   - 例如 73.63719 → 73.637，75.86862 → 75.868，78.10005 → 78.1。
3. **回执不带 oid。** `positionTpsl` 下单回执的 `statuses` 是 `"waitingForTrigger"`，没有 oid，只能读 `frontendOpenOrders` 才拿得到。这与 spec §11.2 记的已知缺口一致：仓位级止损的回执不带 oid，要等下一次分钟对账才认领。
4. **替换顺序改成先挂后撤，不再有没有止盈止损的窗口。**
   - 原先的「先撤旧单再挂新单」实测有 0.83–0.85 秒仓位没有止盈止损（4 次替换：0.829、0.846、0.831、0.853 秒）。更糟的是新的一对被拒时（例如收盘后 mark 越过了新价位，Bot 以 `price_would_cross` 拒），旧的一对已撤，连并进去的保底止损也没了。
   - 深审后改成先挂新的、挂上之后才撤旧的。新的一对被拒、被闸拒时撤单不发，旧的一对（含保底止损）留在交易所与账本上，下一分钟对账再试。依据：HL 上同一仓位的仓位级止盈止损重复下单会并存，先触发的那张平掉整仓、其余随之 `reduceOnlyCanceled`（[`hl-modify-trailing-tpsl` FINDINGS §P](../hl-modify-trailing-tpsl/FINDINGS.md)）。改单（modify）不更安全。
   - 14:11 那次实测：第 2、3 根在撤旧单之前，`frontendOpenOrders` 里有 4 张 `isPositionTpsl` 的单子（新的一对 + 旧的一对，比如 Stop Market 73.95 与 72.432 并存）；撤单回执两条都是 `success`，之后只剩新的一对。
   - 两对并存时，分钟对账认领单号不认账本里已有的旧单号，只认新出现的（替身用例覆盖）。
5. **止损只收紧、没变化不发单。** 规则 1 在第 4 根再次成立，但止损已在原位，不发单。这说明重复成立的管理规则不会每根都撤换一次。

## 3. 没测的

- **调整到会立即触发的价位**（多头止损 ≥ 现价等）：没测。产品在信号层按收盘价跳过这类调整（`signal/adjustExits.ts`）；Bot 写管线也会以 `price_would_cross` 拒掉这种 `position_tpsl`（`quotePositionTpsl`）。
  - 余量一：收盘之后、挂单之前，mark 越过了新价位，新的一对被 Bot 拒。改成先挂后撤之后，这次只是没调成，旧的一对（含保底止损）还在，下一分钟重试；被拒与重试由替身用例覆盖，没在 testnet 上造这种行情。
  - 余量二：信号层用未取整的价位判断，离收盘不到一个 tick 的调整，取整后可能落到收盘上。
- **保底止损并进止损**（取离现价近的）：没上 testnet，由替身用例覆盖（`application/liveExitManagement.test.ts`）。testnet 上用了 `floor = null`。
- **两对并存时触发**：没在 testnet 上触发，依据 [`hl-modify-trailing-tpsl` FINDINGS §P](../hl-modify-trailing-tpsl/FINDINGS.md)（先触发的平整仓，其余 `reduceOnlyCanceled`）。
- 空仓位，以及止盈止损的实际触发：没测。触发语义仍按 [TP/SL 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl)与 [strategy-live-orders FINDINGS](../strategy-live-orders/FINDINGS.md)。
- builder fee、Bot 审批与执行账本没测：本实验直接签名，没经过 Bot 写管线。

## 4. 共用测试账户的干扰（首跑，BTC）

首跑用的是 BTC。

1. 11:54:51 记下基线：BTC 没有仓位，也没有挂单。
2. 0.2 秒后，账户上出现一张不是本实验挂的 BTC Stop Market 买单（非 reduceOnly，触发价 62382）。
3. 本实验 11:54:54 开的 0.0002 BTC 多仓，在 11:54:57 之前被外部平掉，交易所随之自动撤掉本实验的仓位级止盈止损。
4. 清理期间又出现一张外部的 Stop Market 卖单。

处理与影响：

- 探针清理只撤本实验的单号，没动外部的两张单，核对本实验无残留后退出。
- 之后改用 SOL 重跑，加了「每步之后仓位仍在」的检查。
- 对产品没有影响。实盘部署遇到这种情况，会按仓位偏差暂停（spec §11.5）。
- 建议：共用测试账户的各会话分币种，或者各用各的账户。
