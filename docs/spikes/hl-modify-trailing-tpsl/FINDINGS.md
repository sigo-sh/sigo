# HL trailingStop activationPx / modify / positionTpsl 实测（SIGLA-1837）

- 日期：2026-10-31，**testnet only**（`api.hyperliquid-testnet.xyz`），ETH perp（asset 4，szDecimals 4，mark ≈ 2237）
- 账户：一次性 master `0xc89e4d27bbdb315c2f01bd89b3ba5535128efdfe`（第一段）、`0x17aaaa4608d35725cdbfc7ad17fd4295cfab722a`（第二段），资金钱包 `0x7FEA…d824` 经 Core `sendAsset` 入金，结束撤单 + 平仓 + 余额退回
- 探针：`probe.mts`（T / M 段）、`probe-position-tpsl.mts`（P 段 + positionTpsl 的 modify），原始记录 `result.json` / `result-position-tpsl.json`
- master 自签 L1（与 agent 签同一 action，签名者不影响下列语义）

## 判官现状

官方文档已发布 `trailingStop` action（2026-09-05 [SIGLA-540 FINDINGS](../../../.scratch/hl-trailing-stop/FINDINGS.md) 时还没有）：
[Place a trailing stop order](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order)

```
{ "type": "trailingStop", "asset": Number, "isBuy": Boolean, "sz": String, "reduceOnly": Boolean,
  "retracement": {"pct": "1.234%"} or {"px": String}, "activationPx": String | null }
```

[Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)：「A market order that is activated when the mark price retraces from its best level by the selected distance or percentage. For trailing stops that close long positions, or open shorts, the trigger price follows the highest mark price reached since activation …」。**`activationPx` 的语义文档没写**，以下为实测。modify 见 [Modify an order](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order) / [Modify multiple orders](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-multiple-orders)。

## T. trailingStop

| # | 下单 | 回执 | `frontendOpenOrders.triggerCondition` | triggerPx |
|---|---|---|---|---|
| T1 | 卖、reduceOnly、activationPx null | ok oid | `Activation immediate, retracement 5%, best 2237.1` | 2125.25 = best × 0.95 |
| T2 | 卖、activationPx = mark × 1.05（2349） | ok | `Activation above 2349, retracement 5%, best waiting` | 0.0 |
| T3 | 卖、activationPx = mark × 0.95（2125.2，**已越过**） | ok | `Activation above 2125.2, retracement 5%, best 2237.1` | 2125.25（**下单即激活**） |
| T4 | 买（开仓）、activationPx = mark × 0.95 | ok | `Activation below 2125.2, retracement 5%, best waiting` | 0.0 |
| T5 | 买、activationPx = mark × 1.05（**已越过**） | ok | `Activation below 2349, retracement 5%, best 2237` | 2348.85（下单即激活） |
| T6 | 卖、reduceOnly、`sz: "0"` | `err` `Order has zero size.` | — | — |
| T7 | 卖、reduceOnly、sz = 2 × 仓位 | ok（挂 0.0224，不截到仓位） | immediate | — |
| T8 | **买**、reduceOnly，账户是多仓（只会加仓的方向） | **ok**（下单时不校验 reduce-only 方向） | immediate | — |
| T9 | `retracement: {px: "44.74"}` | ok | `Activation immediate, retracement 44.74, best 2237.1` | 2192.36 = best − 44.74 |
| T11 | 对 trailing 的 oid 发 `batchModify`（改成普通 sl 触发单） | 逐笔 `Attempted to modify to invalid new order` | — | — |

结论（`activationPx` 语义）：

1. **方向由 `isBuy` 决定，与下单时 mark 的相对位置无关**：卖（平多 / 开空）= 「mark **≥** activationPx 才开始追踪」（`Activation above X`），买（平空 / 开多）= 「mark **≤** activationPx」（`Activation below X`）。
2. **下单时已满足条件即立即激活**（T3 / T5）：水位线 `best` 从下单时的 mark 开始，与 `activationPx: null` 等价，条件串仍印 `above / below X`。
3. 激活前 `triggerPx = "0.0"`、`best waiting`；激活后 `triggerPx` = best × (1 ∓ pct) 或 best ∓ px，服务端持续更新（20 s 轮询可见 best 2237.1 → 2236.8 跟着走，买单跟最低价）。
4. `limitPx` 是触发后市价单的保护价 ≈ 触发价 × (1 ∓ 10%)（未激活时按 activationPx 推算），与 HL market TP/SL 的 10% 惯例一致。
5. reduce-only trailing **不跟仓位变**：`sz` 必须 > 0、不会被截到仓位、方向也不校验——「仓位全量」只能由调用方在下单那一刻按 |仓位| 填、方向按仓位反向定。
6. **trailing 不能 modify**，只能撤了重下（撤单走标准 `cancel`，SIGLA-540 已证）。

## P. positionTpsl（`grouping: "positionTpsl"`）

- 回执逐腿是 `"waitingForTrigger"` 字符串，**不带 oid**；要回读得在腿上带 `c`（cloid）。
- **重复下不替换**：同一仓位连下两次 tp（size 0）后 `frontendOpenOrders` 里两张 `Take Profit Market`（`sz: "0.0"`、`isPositionTpsl: true`）并存；再下 sl、tp+sl 组也全部并存。「设置」语义必须由调用方先撤旧的。
- 固定数量（`s` ≠ 0）的 positionTpsl 腿读回来 `isPositionTpsl: false`，就是一张普通 reduce-only 触发单。
- 第一段 P4（tp 触发价低于多仓 mark）下单即触发、整仓市价平掉，其余 reduce-only 单全部变 `reduceOnlyCanceled`——触发价在错误一侧 HL **不拒**，直接成交。
- 平仓后整仓 TP/SL 全部 `reduceOnlyCanceled`。

## M. modify / batchModify

| # | 动作 | 回执 / 结果 |
|---|---|---|
| M4 | `batchModify` 改价，带原 `c` | `{resting:{oid: 新, cloid: 原}}`——**oid 换新**，cloid 保留；挂单 `tif` 从 `Gtc` 变成 **`Alo`** |
| M4' | `orderStatus` 按原 cloid | 返回**旧** oid（`canceled`）——cloid 复用后按 cloid 单查拿不到新单 |
| M5 | 单笔 `modify`（按 cloid），省略 `c` | 回执 `{"type":"default"}`（**无逐笔状态、无新 oid**）；新单 `cloid: null`（省略 `c` 即丢 cloid） |
| M6 | 改成越过盘口的买价，不带 `a` | 逐笔 `Error placing new order during modify: Post only order would have immediately matched, bbo was …`，且**原单已被撤掉**（之后挂单为空） |
| M8 | 普通（非 position）reduce-only 止损触发单改 triggerPx，不带 `a` | 成功，新 oid（文档「`always_place = false` 时新单必须是非触发单」与实测不符） |
| M9 | 对 M8 **已被替换掉**的旧 oid 再改，`a: true` | **成功，凭空多挂一张**止损单（两张并存） |
| M11 | 改已撤 oid，不带 `a` | 逐笔 `Cannot modify canceled or filled order` |
| M12 | 同上，`a: true` | 成功，**凭空下出新单**（且保留 `Gtc`） |
| M13 | `batchModify` 两笔：一笔有效 + 一笔已撤 | 外层 `status: ok`，`statuses: [{resting:{oid}}, {error: "Cannot modify canceled or filled order"}]`——逐笔回执，SDK 抛 `ApiRequestError` 但 `error.response` 里仍有完整 statuses |
| M14 | 改 size ×2 | 成功，新 oid、新 size |
| M15 | 单笔 `modify` 已撤 oid | 整单 `status: err`，`response` 是错误原句 |
| P-M1 | 整仓 TP（`s: "0"`）改 triggerPx | 成功，新 oid，**仍是 `isPositionTpsl: true`、`sz 0.0`** |

结论：

1. **只用 `batchModify`**（1 笔也用）：它逐笔回执、带新 oid；单笔 `modify` 成功只回 `default`，拿不到新单号。
2. **永不带 `a`（always_place）**：`a: true` 在原单已成交 / 已撤 / 已被改走时照样下新单（M9 / M12），会凭空加仓或多挂。代价：不带 `a` 时 GTC 被改成 ALO（对已挂着的单无实际差别），**新价越过盘口会「原单撤了、新单没下」**（M6）——改价必须在建意图时就挡掉会立即成交的价格，回执要把「原单已被撤掉」单独说出来。
3. oid 一定换新；要保留身份就把原 cloid 放进 `c`（没有原 cloid 时可以给新单配一个，按它回读）；按复用的 cloid 单查只会查到旧单，回读新单要扫挂单。
4. 整仓 TP/SL 可以改 triggerPx（`s` 保持 `"0"`）；trailing 不可改；TWAP 不在 modify 范围。
5. **modify / batchModify 协议没有 `builder` 字段**（[文档 schema](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-multiple-orders) 只有 `oid` + `order`）：改后的新单不带 builder fee，`trailingStop` 同样没有 builder 字段。这是协议形状决定的、不是入参；改单 / trailing 的成交不产生 Sigla builder 收入。
6. 越盘口预判按 `l2Book` 最优价（买 ≥ 卖一 / 卖 ≤ 买一），读不到盘口才退回按 mark——只用 mark 会放过「低于 mark 但够到卖一」的买价，原单照样被撤。

## 对 SIGLA-1837 的落地口径

- `hl__set_position_tpsl`：tp / 触发 sl 发一个 `order`（`positionTpsl`、`s: "0"` 整仓跟随、腿带 cloid）；trailing sl 发 `trailingStop`（`reduceOnly: true`、`sz` = 执行那一刻的 |仓位|、方向 = 仓位反向）。「设置」= 替换：建意图时把该币现有的整仓 TP（设 tp 时）/ 整仓 SL + reduce-only trailing（设 sl 时）快照进意图，**先下新的、新的成功了再撤旧的**（不留无保护窗口）。触发价在错误一侧（会立即成交）建意图时即拒；`activationPx` 必须在盈利一侧（多仓高于 mark、空仓低于），已越过的拒掉、让模型省略它（越过即立即激活，与不给等价）。
- `hl__modify_order`：一律 `batchModify`、不带 `a`；新价会立即成交（买 ≥ mark / 卖 ≤ mark）的限价改单、会立即触发的触发价改单建意图时即拒，批准时按现价重判；trailing / TWAP / 父单未成交时的附带 TP/SL 腿不可改；整仓 TP/SL 只能改 triggerPx。回执逐笔：改成功（新 oid）/ 改前已成交或已撤 / 被拒且原单仍在 / 被拒且原单已被撤掉 / 未知。

## 写管线真 testnet 实测（2026-10-31，`HlModifyPositionTpsl.testnet.test.ts`）

一次性 master `0xdcb4dfca5893bca302913fd7ff7676e38f697dfc`、委托 key `0xfecacdba7265441503d66e53269be023c0d72c87`，全部经审批 + 委托 key 签名，证据 `pipeline-live-evidence.json`：

- `batchModify` 两笔：A 改价 → `modified`（oid 64164528162 → 64164532170，沿用原 cloid，tif 变 `Alo`）；B 改数量 5 ETH → 逐笔 `Error placing new order during modify: Insufficient margin to place order.`，回读原单 `canceled` → `rejected_cancelled`。**新发现：不只 post-only，任何新单被拒（含保证金不足）原单都已被撤掉**——回执必须单独说出来（已做）。
- 按 cloid 改 A 数量 → `modified`（→ 64164534642）。
- `hl__set_position_tpsl` tp + 固定 sl → 两腿 `placed`（oid 由腿 cloid 回读：64164590593 / 64164590594，`isPositionTpsl: true`、`sz 0.0`）。
- 再设 trailing sl（2%、激活 +5%）→ trailing `placed`（64164592857，`sz 0.0107` = 仓位、`Activation above 2353.8, retracement 2%, best waiting`），旧整仓 sl 64164590594 `cancelled`，tp 不动。
- 改整仓 TP 触发价 → `modified`（→ 64164595248，仍 `isPositionTpsl: true`）；对 trailing 改单建意图即拒 `order_not_modifiable`。
- 收尾 `all` 撤 3 笔 + 全平 0.0107 ETH，最终挂单 `[]`、仓位 0。
- code review 修订后（越价改按盘口最优价判、批准时重读要替换的旧单）复跑一次：一次性 master `0xa7f14e79abc677df3ba002e62eed8ea79a594d70`、委托 key `0x7a4a5c4c8c89f397b812384e3a348574a756992f`，结论逐项一致（B 仍是 `Insufficient margin` → `rejected_cancelled`；trailing `Activation above 2351.3, retracement 2%`；最终挂单 0、仓位 0）。`pipeline-live-evidence.json` 是这一次的。
