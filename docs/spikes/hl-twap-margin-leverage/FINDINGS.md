# HL TWAP / 逐仓保证金 / 杠杆实测（SIGLA-1838）

- 日期：2026-10-31，**testnet only**（`api.hyperliquid-testnet.xyz`）；ETH perp（asset 4，szDecimals 4，maxLeverage 25，mark ≈ 2240）、PURR/USDC spot（asset 10000，szDecimals 0，mark ≈ 4.53）
- 账户：一次性 master `0x791f0277f1c915f00677bb543bf22d8886b3855a`（abstraction `default`），资金钱包 `0x7FEA…d824` 经 Core `sendAsset` 入金 $320，结束撤 TWAP + 平仓 + 卖回现货 + 余额退回（终态 spot USDC 1.008、无仓位无挂单）
- 探针 `probe.mts`（`run-spike.sh` 复制到 `packages/shared-kernel/` 跑），原始记录 `result.json`；master 自签 L1（与 agent 签同一 action，签名者不影响下列语义）

## 判官现状

[exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)：

- `twapOrder`：`{type, twap: {a, b, s, r, m, t}}`（m = 分钟、t = randomize），受理回 `{status: {running: {twapId}}}`，拒绝示例 `Invalid TWAP duration: 1 min(s)`；**没有 builder 字段**。spot asset = `10000 + spotMeta.universe 下标`。
- `updateLeverage`：`{asset, isCross, leverage: int}`，回 `default`。
- `updateIsolatedMargin`：`{asset, isBuy, ntli: int（6 位小数，1000000 = $1）}`，回 `default`；文档附注「按目标杠杆调可用另一个 action」，只给了 `{type: "topUpIsolatedOnlyMargin", asset, leverage: "<float 串>"}` 的形状，没有说明。
- `@nktkas/hyperliquid` 0.33.1 的 `twapOrder` schema 把 `m` 卡在 1440（过期），kernel 早已绕开走 `createL1ActionDispatcher` 直发（ADR-0154）。

## W. TWAP

| # | 下单 | 回执 |
|---|---|---|
| W1 | **spot** PURR/USDC 买 $105 / 5 min | `running {twapId: 19795}`，45 s 内子单成交 3.0 PURR（`userTwapSliceFills` 带 twapId） |
| W2 | spot 买 $50 | `error: "TWAP order value too small. Min is 100 USDC."` |
| W3 | spot 买 $105、`r: true` | `error: "Reduce-only is invalid for spot trading."` |
| W4 | spot **卖** $105，账户没有 PURR | **受理**（`running`），子单在有余额时照卖——下单时不校验余额 |
| W5 / W6 | perp `m: 4` / `m: 10081` | `Invalid TWAP duration: 4 min(s)` / `… 10081 min(s)` |
| W7 | perp 买 $105、`m: 10080`、randomize | 受理（7 天上限成立） |
| W8 | perp reduce-only 卖 = 整仓（≈ $60） | `TWAP order value too small. Min is $100.`——**reduce-only 也受 $100 下限** |
| W9 | perp reduce-only 卖 BTC（无仓位） | `Reduce-only TWAP order would increase position.` |
| W10 | perp 买 $95 | `TWAP order value too small. Min is $100.` |

- 拒绝都在 `status: "ok"` 信封里的 `data.status.error`（kernel `parseTwapOrderResponse` 已认这两种形状）。
- `twapHistory` 逐条 `{state: {coin, side, sz, executedSz, executedNtl, minutes, reduceOnly, randomize, timestamp}, status: {status: activated | finished | terminated | error}, twapId}`；spot 的 `coin` 是 `PURR/USDC`。
- 价格保护：TWAP 没有限价（官方 [Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)：子单最大滑点 3%），协议不带 builder → TWAP 成交没有 Sigla builder 收入。

结论：**spot 能跑 TWAP**（与 App 现货 TWAP 一致）；`reduceOnly` 只对 perp 有意义（spot 带了即拒）；$100 下限对 perp / spot / reduce-only 都成立；`m` ∈ [5, 10080]；spot 卖出 HL 不查余额，本层建意图时自己查。

## M. 逐仓保证金

| # | 动作（ETH 逐仓多 0.0268，5x，marginUsed 11.98） | 结果 |
|---|---|---|
| M1 | `ntli +5_000_000` | ok；marginUsed 16.98，`leverage.rawUsd` −48.07 → −43.07（**rawUsd 精确变 Δ**），liq 1830.25 → 1639.88 |
| M2 | `ntli −3_000_000` | ok；marginUsed 13.98，liq 1754.10 |
| M3 / M3b | `ntli −1000 USD` / `−10 USD` | `Position does not have sufficient margin for reduction.` |
| M4 / M5 | `topUpIsolatedOnlyMargin` leverage "3" / "8"（普通币的逐仓仓位） | 两个都 `Invalid leverage value` |
| M6 | 对无仓位的 BTC 加 $1 | `Cannot update margin for empty position.` |
| M7 | `ntli +500_000`（$0.5） | ok |

- liq 位移与公式一致：Δliq = −side × Δmargin ÷ (|szi| × (1 − side × mmr))，mmr = 1 ÷ (2 × maxLeverage)（perps `MarginService.previewIsolatedMarginAdjustment` 同口径）。M1：−5 ÷ (0.0268 × 0.98) ≈ −190.4，实测 −190.37。
- `marginUsed` 随 mark 浮动（含未实现盈亏），`leverage.rawUsd` 只随保证金划转变——回读判「这次加 / 减有没有生效」用 rawUsd。

结论：`targetLeverage` **不走 `topUpIsolatedOnlyMargin`**（对普通币拒、语义文档未写），统一换算成 `updateIsolatedMargin` 的金额：Δ = |szi| × mark ÷ 目标杠杆 − marginUsed，建意图时算一次、批准时按现价重算（确认卡写预估金额）。

## L. 杠杆

| # | 动作 | 结果 |
|---|---|---|
| L1 | 无仓位 isolated 5x | ok（`activeAssetData.leverage = {type: isolated, value: 5}`） |
| L2 | isolated 26x（> maxLeverage 25） | `Invalid leverage value` |
| L3 | leverage 0 | SDK schema 拒（≥ 1） |
| L4 | 有逐仓仓位 5x → 10x | ok；**marginUsed 不变**（升杠杆不自动退保证金，只改设置值） |
| L5 / L6 | 10x → 2x / 1x | `Isolated position does not have sufficient margin available to decrease leverage. To decrease leverage, add margin to the position.` |
| L7 | 有逐仓仓位时切 cross | `Cannot switch leverage type with open position.` |
| L8 | 10x → 5x（保证金够） | ok |

结论：有仓位时**不能切保证金模式**（建意图时按仓位拒）；降杠杆要仓位里已有足够保证金（交 HL 判，拒单原句映射成「先加保证金」）；杠杆上限 = 该币 `maxLeverage`（建意图时拒）∧ 所有者 `maxLeverage`（策略闸）。

## 对 SIGLA-1838 的落地口径

- `hl__place_twap`：perp / spot 都给；`reduceOnly` 只限 perp；总额（建意图按 mark、批准时按现 mark 重算）≥ $100；`minutes` ∈ [5, 10080]；spot 建意图时查余额（买查 USDC、卖查基础币）；经 `createL1ActionDispatcher` 直发（不经 SDK 的 1440 schema），无 cloid → 驱逐收口按 `twapHistory` 里同币 / 同方向 / 同量 / 同分钟、`timestamp ≥ 提交时刻` 的那条回读。
- `hl__adjust_isolated_margin`：只发 `updateIsolatedMargin`；`targetLeverage` 换算成金额；回读看 `rawUsd`。
- `hl__set_leverage`：`updateLeverage`；有仓位切模式即拒；回读 `activeAssetData.leverage`。

## 管线实测（SIGLA-1838 AC4，委托 key 签名）

`contexts/bot/src/application/write/HlTwapMarginLeverage.testnet.test.ts`，一次性 master `0x3367f8c1d5bc924005437e60dd25ea516c162b50`，委托 key
`0x5c70ba5234b3b246113c035a4d30504e25f0487a`，证据 `pipeline-live-evidence.json`（全部经审批，审计 `intent_created > quoted > gated > approved >
requoted > submitted > settled`）：

| 段 | 结果 |
|---|---|
| `hl__set_leverage` ETH isolated 5x（无仓位） | executed；`activeAssetData.leverage = {type: isolated, value: 5}` |
| 开逐仓多 $60 | filled 0.0267 @ 2241.0 |
| `hl__adjust_isolated_margin` +5 / −2 / 目标 3x | 三笔 executed；rawUsd 逐笔变 +5 / −2 / +5.01；目标 3x 后实际杠杆 59.87 ÷ 19.95 ≈ 3.00；**预估强平价 1525.44 vs HL 权威 1525.4377** |
| 有仓位时 `hl__set_leverage` 换 cross | 建意图即拒 `margin_mode_locked`，不建审批、不发 |
| `hl__place_twap` perp ETH $105 / 5 min | running twapId 19799（子单估算 11 片） |
| `hl__place_twap` spot PURR/USDC $105 / 5 min | running twapId 19800 |
| `hl__cancel_orders` 两个 twapId | 两个都 `terminated`（撤前已执行 0.0104 ETH / 6 PURR） |
| 平仓 + 余额退回 | filled；终态无仓位、无挂单，USDC 退回资金钱包 |
