# FINDINGS：加仓 + 减仓的 HL 逐仓口径与实盘下单映射（SIG-205）

- 日期：2026-11-20，UTC 00:08–00:31；02:01–02:02 补测 25% 减仓与空头（深审要求）
- 环境：HL testnet，测试账户（unifiedAccount），SOL 逐仓 5x（SOL 最高 10x，维持保证金率 5%），单笔约 $12（0.17 SOL）
- 结论：
  - **加仓**：HL 把新增那笔按「数量 × 价 ÷ 杠杆」划进本仓逐仓保证金，手续费在本仓保证金里扣，均价按量加权。产品账本同一口径，逐仓保证金与强平价和 HL 逐位一致（价取成交价，HL 取成交那一刻的 mark，见第 2 节第 2 条）。
  - **减仓**：HL 先从本仓逐仓保证金扣平仓费，再按剩余比例释放保证金：剩余保证金 =（1 − 减仓比例）×（减仓前保证金 − 平仓费）。产品账本按这条记（`OpenPosition.partialCloseFees`）。
    - 50% 时有别的模型算出同样的数。补测的 25% 减仓（多头、空头各一次）把它们区分开：只有这条对得上 HL，见第 1 节「补测」。
  - **整仓止盈止损跟随**：仓位级止盈止损（`positionTpsl`，`s: "0"`）在加仓、减仓之后原单不动（同 oid，`sz` 仍是 `0.0`），产品不重挂；触发时平掉的是触发那一刻的全部仓位。
  - **最小名义**：名义不到 $10 的部分减仓被 HL 拒（`Order must have minimum value of $10.`，[error responses](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses) 的 `MinTradeNtl`）；整仓只减仓平掉不受这个下限（$8.74 的整仓照收）。
  - 三次签名实测（事实、尾仓、产品链路）收尾都平仓撤单，核对无残留。
- 证据：
  - 只记 HL 行为：[`results/2026-11-20T00-08-22.985Z-facts.jsonl`](./results/2026-11-20T00-08-22.985Z-facts.jsonl)
  - 剩余不到 $10 的整仓平仓：[`results/2026-11-20T00-10-24.168Z-dust.jsonl`](./results/2026-11-20T00-10-24.168Z-dust.jsonl)
  - 产品链路（通过）：[`results/2026-11-20T00-30-39.671Z-run.jsonl`](./results/2026-11-20T00-30-39.671Z-run.jsonl)
  - 产品链路（首跑，加仓那根保证金差 0.001496 断言失败，第 2 节第 2 条）：[`results/2026-11-20T00-28-38.438Z-run.jsonl`](./results/2026-11-20T00-28-38.438Z-run.jsonl)
  - 25% 减仓与空头加减仓（`probe.ts facts2`）：[`results/2026-11-20T02-01-51.360Z-facts2.jsonl`](./results/2026-11-20T02-01-51.360Z-facts2.jsonl)

## 1. 实测了什么

### 事实（`probe.ts facts`，不经产品代码）

逐仓 5x 依次：开多 → 挂整仓止盈止损 → 同向加仓 → 只减仓平一半 → 名义 $3.6 的只减仓 → 另挂一张现价上方的整仓止损让它立即触发。每步读 [`clearinghouseState`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-users-perpetuals-account-summary) 与 [`frontendOpenOrders`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-open-orders-with-additional-frontend-info)。逐仓保证金（不含未实现盈亏）= `leverage.rawUsd` + `szi` × `entryPx`。

| 步 | 成交 | HL 报 | 产品口径复算 |
|---|---|---|---|
| 开多 | 0.17 @ 72.741，手续费 0.005564 | 均价 72.741，保证金 2.46763，强平价 61.2900309598 | 12.36597 ÷ 5 − 0.005564 = 2.46763；强平价 61.2900309598 |
| 整仓止盈止损 | sl 65.466 / tp 80.015，`waitingForTrigger` | 两张 `isPositionTpsl`，`sz` `0.0` | — |
| 加仓 | 0.17 @ 72.7，手续费 0.005561 | 0.34，均价 72.7205，保证金 4.933869，强平价 61.2727585139；止盈止损同 oid、`sz` `0.0` | (12.36597 + 12.359) ÷ 5 − 两笔手续费 = 4.933869；强平价 61.2727585139 |
| 减半（只减仓） | 0.17 @ 72.735，手续费 0.005564 | 0.17，均价不变，保证金 2.464152，强平价 61.2899876161；止盈止损同 oid | (4.933869 − 0.005564) ÷ 2 = 2.4641525（HL 记到 6 位小数）；强平价 61.2899876161 |
| 只减仓 0.05（$3.6） | — | `Order must have minimum value of $10. asset=0` | — |
| 现价上方的整仓止损 | 立即触发，平 0.17 @ 72.709 | 仓位清零，产品那对止盈止损随之没了 | — |

强平价按 [liquidations](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations) 的公式：`liq = 均价 − 方向 × (逐仓保证金 − 维持保证金) ÷ 数量 ÷ (1 − 维持保证金率 × 方向)`，维持保证金率 = 最高杠杆下初始保证金的一半（SOL 10x → 5%）。

### 补测：25% 减仓与空头（`probe.ts facts2`）

50% 减仓时，下面 A、B 两种减仓保证金模型算出同一个数，所以补了 25% 的数据点。r 是减仓比例，f 是平仓费。

- A（产品）：剩余 =（1 − r）×（减仓前 − f）
- B：剩余 =（1 − r）× 减仓前 − r × f
- C：剩余 =（1 − r）× 减仓前 − f

| 样本 | 成交 | 减仓前保证金 | HL 减仓后 | A | B | C |
|---|---|---|---|---|---|---|
| 多头 0.62 减 0.15（r = 24.19%） | 开 @ 71.647，减 @ 71.616，平仓费 0.004834 | 8.864239 | 6.716 | 6.7160006 ✅ | 6.7184955 | 6.7148310 |
| 空头 0.62 减 0.15（r = 24.19%） | 开 0.31 @ 71.588、加 0.31 @ 71.532，减 @ 71.649，平仓费 0.004836 | 8.890676 | 6.73604 | 6.73604 ✅ | 6.738536 | 6.73487 |

只有 A 两次都对上（HL 记到 6 位小数），B、C 各差 0.0025、0.0012。

空头加仓：

- 均价 71.56，等于两笔按量加权。
- 把 HL 报的逐仓保证金代入产品强平价公式（空头），得 81.809333…，与 HL 的 `liquidationPx` 81.8093333333 一致。
- 空头开仓、加仓划进本仓的保证金，比按成交价算的多：开仓折合 71.72（成交 71.588），加仓折合 72.0（成交 71.532）。testnet 盘口薄，卖出的 IOC 一路吃到 mark 下方成交，HL 按 mark 计初始保证金（[margining](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining)：`position_size * mark_price / leverage`）。
- 产品回测按成交价计，所以空头的保证金会少记一点，强平价也就离均价近一点，偏保守。多头几次实测里，成交价都等于折合价。

### 尾仓（`probe.ts dust`）

开 0.27、只减仓平 0.15，剩 0.12（mark 下 $8.74）。整仓 0.12 只减仓 IOC 照常成交。

### 产品链路（`probe.ts run`）

策略侧全走产品代码（[`strategy.ts`](./strategy.ts)）：

1. 结构化定义（开多带 ±10% 的整仓止盈止损；加仓、减半两条规则用参数覆盖决定哪根成立）。
2. 编译 → 信号运行时（`LiveLedger.view`）→ `planLiveWrites`。
3. 回执经 `applyLiveReceipt` 记进 `LiveLedger`，整仓止盈止损按 `frontendOpenOrders` 认领 oid（同分钟对账）。
4. `ensureLiveExitOrders` 算出要不要重挂。

[`run.ts`](./run.ts) 只把写翻成 HL action（IOC 保护价 = mark ± 3%；整仓止盈止损同 Bot 写管线 `quotePositionTpsl` 的 wire），再把 HL 回执翻回契约回执（手续费按 `userFills` 补）。

| 根 | 产品算出的写 | 交易所上 | 核对 |
|---|---|---|---|
| 1 | 买 0.17 IOC（非只减仓）+ `position_tpsl` tp 79.92 / sl 65.389 | 0.17 @ 72.613；两张整仓单 `sz` `0.0` | 保证金 2.463288、强平价 61.1821795666 与账本逐位一致 |
| 2 | 加仓：买 0.17 IOC（非只减仓）；**离场单不重挂** | 0.34 @ 72.613；止盈止损同 oid | 保证金 4.926576、强平价与账本逐位一致 |
| 3 | 减半：卖 0.17 IOC（只减仓）；**离场单不重挂** | 0.17；止盈止损同 oid | (4.926576 − 0.005553) ÷ 2 = 2.4605115，HL 报 2.460511 |
| 4 | （探针另挂现价上方的整仓止损） | 立即触发，平掉剩余 0.17；产品那对止盈止损随之没了 | — |

## 2. 结论与产品口径

1. **加仓 = 同向、非只减仓的下单；减仓 = 只减仓下单**（[exchange endpoint · place an order](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)）。
   - 两者都是收盘后的 IOC，同开仓 / 平仓的市价路径。
   - Bot 闸按 `reduceOnly` 分：kill switch 只放行策略来源的只减仓写，所以加仓被拦、减仓放行；每分钟 action 额度只算开仓类写，加仓排队、减仓不排（SIGLA-2042 / 2051 / 2342）。
2. **加仓的逐仓保证金**：HL 按新增那笔划入初始保证金，手续费从本仓保证金里扣（[margining](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining)）。
   - 产品账本：均价按量加权、开仓手续费累加，保证金公式「均价 × 数量 ÷ 杠杆 − 手续费 + 资金费」不用改。
   - 文档写的是 `position_size * mark_price / leverage`。首跑那次加仓按 72.667 成交，HL 划入的保证金折合 72.711（差 0.001496 = 0.17 ×（72.711 − 72.667）÷ 5），应是成交那一刻的 mark。另三次 mark 与成交价相同，逐位一致。
   - 回测与模拟没有 mark 历史，按成交价计，和开仓一样。差额是「新增数量 × (mark − 成交价) ÷ 杠杆」，量级在万分之几。
3. **减仓的逐仓保证金**：剩余保证金 =（1 − 减仓比例）×（减仓前保证金 − 平仓费），两次实测都对上（HL 记到 6 位小数）。
   - 手续费按比例分进减仓那笔交易，平仓费整笔记在它上面，同实盘账本的部分平仓。
   - 剩余仓位多记一项 `partialCloseFees`（留在本仓保证金里扣的那份平仓费），只影响逐仓保证金与强平价，不进交易记录的手续费。
4. **强平价**按 liquidations 文档公式，加仓、减仓之后照常用新的数量、均价、逐仓保证金重算。四个时点与 HL 的 `liquidationPx` 差小于 1e-6（产品链路把 HL 报的保证金代入产品公式）。
5. **整仓止盈止损跟随**（[TP/SL](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl)）：
   - `positionTpsl`（`s: "0"`）在加仓、减仓后原单不动，触发时按那一刻的仓位全平。
   - `ensureLiveExitOrders` 的止盈止损签名不含数量，所以加减仓之后不重挂。
   - 保底止损按新的数量与均价重算，价位变了才整对先挂新的再撤旧的（替身用例）。
   - 追踪止损的签名含数量，加减仓后会重挂（沿用 SIGLA-2041），追踪极值随之重置。Bot 按 `|仓位|` 全量挂追踪止损（`HlPositionTpslPipeline`），不重挂的话加的那部分没有保护。
   - 重挂时激活价若已越过，就不带激活价（深审修正）。判断依据：收盘价已越过，或 Bot 上次以 `price_would_cross` 拒过这张（mark 已越过）。否则 Bot 会拒（`hlPositionTpsl.ts` 的 `activationAlreadyReached`），每分钟推一次被拒、连拒还会暂停部署。激活价已满足时，下单即激活，与不给等价（同一处 Bot 注释）。替身用例覆盖：激活后加仓、减半、mark 越过而收盘没越过。
6. **数量取整**：减仓数量 = 仓位 × 百分比，向下截到 `szDecimals`（[tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)）；截成 0 就跳过并记 `size_below_lot`。
7. **最小名义**：实盘规划里，部分减仓的名义（按收盘价）不到 $10 就跳过、记 `notional_below_minimum`；整仓平掉不检查。加仓与开仓同样检查。回测与模拟不检查 $10，同开仓（口径差）。

## 3. 没测的

- 加仓之后整仓止盈止损在行情里真实触发：没等行情，用「现价上方的整仓止损立即触发」代替，平掉的是全部剩余仓位。
- 追踪止损跟随加减仓：没测（产品会重挂，沿用 SIGLA-2041 的追踪止损映射）。
- builder fee、Bot 审批与执行账本没测：本实验直接签名，没经过 Bot 写管线。手续费与回执口径同 SIG-199 实测。
- mark 与成交价不同时的保证金：首跑多头加仓一次，补测空头开仓、加仓各一次，都按 mark（或更高的那个价）划入，没有刻意造。
