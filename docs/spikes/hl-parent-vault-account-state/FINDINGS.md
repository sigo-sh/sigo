# 官方 HL Parent Vault 的 Vault Account State 聚合口径实测（SIGLA-990）

起因：SIGLA-983 要让 vault 详情底部对齐官方。HLP（`0xdfc24b077bc1425ad1dea75bcb6f8158e10df303`）是
**Parent Vault**，自身零仓，仓位全在 7 个 **Component Vault**。官方前端把它们合成一张表，
**HL 官方文档没有描述这个聚合**，所以按根 `CLAUDE.md`「文档没写明的边界 → spike 实测」处理，本文是下游票的判官。

- 文档覆盖到的部分：`vaultDetails.relationship`（[info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)）、
  单账户强平价公式（[Liquidations](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations)）、
  `userFills` 至多 2000 条（info endpoint）、per-user 的 `clearinghouseState` / `openOrders` WS 订阅
  （[Subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)）。
- 文档**没有**覆盖：Parent / Component 的展示聚合、`frontendOpenOrders` 的 100 条截断规则、vault 页各 tab 的行数上限。以下全部是实测。

采样：2026-10-05 10:57–11:25（UTC+8），mainnet，ego-browser 读官方 DOM，同机直连 `api.hyperliquid.xyz/info`。
原始数据在 [`raw/`](./raw/)，Positions / Balances 结论可用 `raw/verify_positions.py` 复跑。

## 结论速览

| 项 | 官方口径 | 证据强度 |
|---|---|---|
| 聚合范围 | parent + `relationship.data.childAddresses` 全部 7 个 | 实测 |
| Size | `Σszi`（净额），按净方向着色 | 55/55 |
| Position Value | `\|Σszi\| × mark` | 55/55（Margin 反推一致） |
| **Entry Price** | **`Σ\|szi\|·entryPx / Σ\|szi\|`（按 gross 加权）**，不是 `mark − ΣuPnL/Σszi` | 最近候选 55/55，逐位 46/55 |
| **PNL** | **`Σszi × (mark − Entry)`**，不是 `ΣuPnL` | 比 ΣuPnL 更近 55/55，±0.02 内 41/55 |
| **ROE 分母** | **`\|Σszi\| × Entry / leverage`** | ±0.06pp 内 44/55 |
| **Margin** | **`Position Value / leverage`**，不是 `ΣmarginUsed`，后缀 `(Cross)` | 55/55 |
| Funding | `−Σ cumFunding.sinceOpen`（收为正、付为负，同单账户） | 55/55 逐分 |
| Funding 悬停 | `All-time: −ΣallTime` / `Since change: −ΣsinceChange` | 1 样本（AERO）逐分 |
| **Liq. Price** | **`mark + parentCrossAccountValue / \|Σszi\| / 1.01`（仅净空头）；净多头恒 `N/A`** | 45/45 · 10/10 |
| 杠杆 | 腿的 `leverage.value`（样本全为 cross 20x，混杠杆不可观测） | — |
| 净 size = 0 | **未观测到**（采样时 177 币净额全非零） | 不可判 |
| 默认排序 | Position Value 降序 | 截图 |
| 实时性 | **只有 Mark 列实时**；其余 7 列 120s 内逐字节不变，切 tab / 重进页面才刷新 | 25 次采样 |
| Balances Total | `Σ marginSummary.accountValue`（8 地址） | 81,210,154 vs API 81,210,503（时差漂移） |
| **Balances Available** | **`Total − Σ(聚合后 Margin 列)`**，不是 `Σwithdrawable` | 19,554.60 vs 19,554.57 |
| Balances spot | component 无非零 spot（`0x469f` 只有 `USDC total 0`）⇒ 只有 `USDC (Perps)` 一行 | 不可判 spot 并列表现 |
| Trade History | **合并** C1+C2；去重键 `tid`（`hash` 不唯一）；Aggregate **默认开** | 30 行逐 hash 归属 |
| Funding History | 每地址每币一行，**不轧差**；是否合并 C1 不可判 | 30 行全是 C2 |
| Open Orders | 来自 component（parent 0 单）；**截断 100、计数 `(100+)`、无翻页** | 实测 |
| Order History | 来自 component；30 行 | 归属不可判 |
| Deposits and Withdrawals | 30 行全部来自 **parent 自身账本**；parent↔child 划转在两边账本**同 hash 各记一次** | 实测 |
| TWAP | 8 地址全空，空态 `No TWAPs Yet` / `No trades yet` | 合并不可判 |
| Depositors | `vaultDetails.followers` 原样（API 恒 100 条，含 `user:"Leader"` 行），按 Vault Amount 降序；**截断 100、`(100+)`、无翻页** | 实测 |

## Positions（同帧对账）

### 取证方法与一个坑

先按 [`hl-display-rounding`](../hl-display-rounding/FINDINGS.md) 的三步法（API → DOM → API）采了 3 轮，
结果 177 行里 size 对上的不到 1/3。排查发现**官方 vault 页的 Positions 只有 Mark 列实时**，Size / Value /
Entry / PNL / Liq / Margin / Funding 冻结在页面加载那一刻（`raw/dom2_positions_refresh.json`：
每 5s 读一次、连读 120s，这 7 列逐字节没变，Mark 每次都在变）。所以同帧锚必须是**页面加载时刻**的 API，
不是读 DOM 时的 API。

改用页面加载前约 40s 采的 8 地址 `clearinghouseState`（`raw/api_clearinghouse_at_load.json`）做锚。
HLP 一直在成交，这 40s 里 122 个币的净 size 变了，只纳入**净 size 与 DOM 逐位相等**的 55 个币。
Mark 取 `DOM Position Value / |Σszi|`，即 DOM 自己用的那个加载时刻 mark。

### 各列

样本结构：HLP 的 177 个币**每个都恰好两条腿**，在 `0x0104…`（C1）与 `0x31ca…`（C2）上方向相反
（另 5 个 component 零仓），全部 cross 20x。

**Entry Price**：三个候选对 55 个币逐一比距离。

| 候选 | 离 DOM 最近 | 舍位后逐位相等 |
|---|---|---|
| `Σ\|szi\|·entryPx / Σ\|szi\|`（gross 加权） | **55** | **46** |
| `mark − ΣuPnL / Σszi`（SIGLA-983 的候选） | 0 | 0 |
| `Σszi·entryPx / Σszi`（净额加权） | 0 | 3 |

9 个不逐位相等的都只差末位一个单位（如 GRIFFAIN 算得 `0.0109987` 显示 `0.010998`）。这是 40s 时差：
净 size 没变，但两条腿可能各成交了同样的量，gross 权重就变了。GRIFFAIN 实例：
`(3,153,057×0.011065 + 2,558,791×0.010917) / 5,711,848 = 0.0109987`，官方 `0.010998`；
SIGLA-983 的候选给 `0.011702`，差 6%。

**PNL / ROE**：`PNL = Σszi × (mark − Entry)`，`ROE = PNL / (|Σszi| × Entry / leverage)`。
GRIFFAIN 官方 `+$3,736.15 (+1,143.3%)`，本式 `3,735.74 / 1,143.1%`；`ΣuPnL` 给 `3,321.17`，差了 415。
55/55 都是本式比 `ΣuPnL` 更接近 DOM。没进 ±0.02 的 14 个，残差都可以用上面同一个 gross 权重漂移解释，
用 DOM 显示的 Entry 回代时 PNL 一致（GRIFFAIN `594,266 × (0.0172851 − 0.010998) = 3,736.2`）。

⚠️ 这个 PNL **不是**两条腿真实未实现盈亏之和，它把两条腿当成一笔「均价开在 gross 均价的净仓位」。
官方就是这么显示的，结果是把对冲腿的价差损益抹掉了。

**Margin**：`Position Value / leverage`，55/55 在 ±0.005 内。`ΣmarginUsed` 是它的 5–10 倍
（GRIFFAIN `ΣmarginUsed = 4,936.62`，官方 `$513.59`），已否证。

**Funding**：`−Σ cumFunding.sinceOpen`，55/55 逐分相等（GRIFFAIN `Σ = 323.307110` → `-$323.31`）。
符号约定和单账户一致：HL 正值是已付，UI 取负，与仓内 `positionCellSelectors` 相同。
悬停明细：AERO `ΣallTime = −1,581.12`（加载时刻 −1,581.13）→ `All-time: $1,581.13`；`ΣsinceChange = 0` → `Since change: $-0.00`
（官方把 −0 印成了 `$-0.00`，见 `raw/funding_cell_tooltip.png`）。

**Liq. Price**：净空头 45/45 满足（相对误差 < 2e-4）：

```
liq = mark + A / |Σszi| / (1 + 0.01)        A = parent 自身 crossMarginSummary.accountValue (42,024,905)
```

这就是 [Liquidations 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations)的
`liq_price = price − side × margin_available / position_size / (1 − l × side)`，其中 side=−1，
`margin_available` 取 **parent 自己**的账户价值（parent `crossMaintenanceMarginUsed = 0`），`l` 是常数 0.01，
不随币种的 maxLeverage 变化（EIGEN maxLev 5、ETH 25 都吻合）。净多头代入后是负数，10/10 显示 `N/A`。
后果是数字荒谬：ETH mark 2,730，官方 Liq `76,167,516`。这是官方前端拿 parent 自己的保证金套单账户公式
算出来的，和 component 的真实强平价（腿上的 `liquidationPx`，如 ETH C2 腿 `276,048`）没有关系。

**Size / 杠杆 / 排序**：Size 是净额绝对值加币种后缀，颜色按净方向（截图里 GRIFFAIN 绿、W 红）。
Market 列 `GRIFFAIN 20x`，杠杆取腿的 `leverage.value`；所有腿都是 cross 20x，混杠杆时取哪条腿观测不到。
默认按 Position Value 降序（列头带 chevron）。计数 `Positions (177)` 等于聚合后的行数。

**净 size = 0**：采样时 177 个币的净额全不为零，**观测不到**官方隐不隐藏。

## Balances

DOM：`USDC (Perps)`，Total `81,210,154.11`，Available `81,190,599.51`，USDC Value `$81,210,154.11`，PNL / Contract 为空。

- **Total = Σ accountValue**：8 地址 `marginSummary.accountValue` 合计 81,210,503（加载前 40s）/ 81,210,723（加载后 4 分钟），
  DOM 落在漂移范围内。`crossMarginSummary` 合计少 478（parent 自身两个口径差 478），和时间漂移同量级，**分不出两者**；
  SIGLA-983 的锚点用的是 `marginSummary`，沿用它。
- **Available = Total − Σ(Positions 的 Margin 列)**：`81,210,154.11 − 81,190,599.51 = 19,554.60`，
  Margin 列 177 行求和 `19,554.57`（差 0.03 来自 177 个两位小数的舍入）。**不是 `Σwithdrawable`**，
  后者是 80,320,482，比 Total 少约 89 万。
- **spot**：只有 `0x469f…` 有 spot 记录，而且是 `USDC total 0.0`，官方没给它出行，`Balances (1)`。
  component 持有**非零** spot 时会怎样，这次观测不到。

## 流水类 tab

前提：parent 自身的 open orders / fills / funding / historical orders / TWAP 全是 0 条，
所以这些 tab 里只要有行，就一定来自 component。

**行数上限**：Trade History / Funding History / Order History / Deposits and Withdrawals 都只渲 **30 行**
（滚到底不加载更多、没有翻页控件），计数不带数字；Open Orders 与 Depositors 渲 100 行，计数 `(100+)`。

| tab | 合并 component？ | 去重键 | 依据 |
|---|---|---|---|
| Trade History | **是**，C1 与 C2 都有 | `tid` | 30 行按 explorer 链接里的 tx hash 归属：C2 15 / C1 9 / 两边都有该 hash 6。`hash` 不唯一：同一笔 tx 里 C1 和 C2 各成交一笔（如 PUMP C1 `Open Long 28,852` 与 C2 `Close Short 32,153` 同 hash），全零 hash `0x000…0` 下有上百笔 fill；`tid` 在 8 地址 × 2000 条里零重复 |
| Funding History | 推定是（Trade History 已证明官方会拉 component），**不可判** | `(address, time, coin)` | 30 行都是 C2 在 11:00:00 那一刻的记录（顺序是 API 倒序）。C1 同一时刻也有 177 条，但 30 行上限被 C2 占满。**每行是单条腿，不按币轧差**：USELESS 行 `64,342 Short 0.1924` 就是 C2 那条腿，净额应是 10,705 Long |
| Open Orders | 是（parent 0 单） | `oid` | 100 行全部来自 component；按 C1 / C2 归属**不可判**，见下 |
| Order History | 是（parent 0 单） | `oid` | DOM 带 Order ID，但 `orderStatus` 对全部 9 个地址（parent、leader、7 component）都回 `unknownOid`，归属不可判 |
| Deposits and Withdrawals | **只看到 parent** | `hash` | 30 行全部在 parent 的 `userNonFundingLedgerUpdates` 里命中（depositor 的 `vaultDeposit` / `vaultWithdraw`）。parent 往 C2 划转的 `vaultDeposit`（30,085.29，10/04 23:29）在 **parent 和 C2 两边账本里同 hash、同 delta 各记一次**，这次的 30 行窗口没覆盖到它，官方怎么展示观测不到 |
| TWAP | 不可判 | — | 8 地址 `twapHistory` / `userTwapSliceFills` 全空；三个子 tab 空态：Active / History = `No TWAPs Yet`，Fill History = `No trades yet` |

**Open Orders 的数据源不是 `frontendOpenOrders`**：info 的 `frontendOpenOrders` 每个地址恰好返回 100 条，
集中在低 asset index 的币上（DYDX 40 / SOL 36 / BTC 36 / ETH 36 / ATOM 34），时间跨度 2 小时以上；
官方 DOM 的 100 行却是 INIT / AR / HEMI / KAS 等币，**时间戳全部等于页面加载那一秒**（两轮都是：10:58:41、11:14:59）。
Order History 也一样。推测是页面加载后 WS 推来的订单流（文档有 per-user 的 `openOrders` / `orderUpdates` 订阅），
截到 100。所以「100+」的真实含义是**只展示前 100 条，不翻页**，不能拿 info 的 100 条去对官方的 100 行。

**Trade History 其他事实**：Time 单元格链接 `/explorer/tx/<hash>`；右侧有 Type / Side / Role / Market 下拉
和 Aggregate 勾选框，**默认勾选**（同一订单的多笔子成交合并，与 SIGLA-726 在交易页看到的一致）。

## Depositors

- 数据就是 `vaultDetails.followers`：API 本身恒返回 **100** 条，其中一条 `user` 字段是字面量 `"Leader"`
  （单元格显示 `Leader`），其余 99 条 depositor 与 DOM 一一对应。
- 按 Vault Amount（`vaultEquity`）降序；API 返回的顺序是乱的，排序是前端做的。
- 截断 100、计数 `(100+)`、无翻页。Depositor 单元格是截断地址纯文本（`0x8350...2855`），没有链接也没有 title。
- 列：Depositor / Vault Amount / Unrealized PNL（`pnl`）/ All-time PNL（`allTimePnl`）/ Days Following。

## Deposits and Withdrawals / Depositors 补测（SIGLA-988，2026-10-05）

取证：`raw/dom3_deposits_depositors.json` + `raw/dom3_*.png`，普通 vault Enjoyooor V3
（`0x7178…0854`，账本 40 条）与 HLP 同时刻读 DOM，对照 `userNonFundingLedgerUpdates` 原值。

- **Account Value Change 以 vault 为视角**：提款行印 `-125,074.47 USDC` = `requestedUsd`（`netWithdrawnUsd`
  是 122,845.18，差额是 leader 佣金）；`vaultDistribution` 印 `Vault Distribution` / `-981,171.089997 USDC`；
  金额是 wire 全精度 + 千分位，不舍到 2dp。只有这一列着色（正绿负红），Status / Action / Fee 不着色；
  Source / Destination 恒 `Trading Account`；Fee 恒 `--`（本次样本内）。
- **官方 D&W 只渲最近 25~30 行**（tab 内 30、`View All` 页 25），`vaultCreate`（2026-04）在窗口外，展示文案
  观测不到；HLP 的 parent → component 划转（30,085.29 存往 `0x31ca…`）同样不在窗口内。
- **HL 账本单页 2000 条、按 startTime 升序截**：HLP 查 90 天回 2000 条，覆盖 07-07 ~ 07-30，最近两个月全丢；
  必须反向回看取最近的（HLP 约每天 90 条出入金）。
- **Depositors**：PnL 两列**不着色**（正负同色）；负值 `-$0.19`、极小负值 `-$0.00`；正值不带 `+`。
  Depositor 是 `0xfaab...a5d2`（ASCII 三点）纯文本，`Leader` 原样。普通 vault 的 Leader 排第一只因金额最大，
  HLP 的 Leader 按金额排在第 95 位——即纯按 Vault Amount 降序，没有置顶规则。只有 Vault Amount 列可排序，
  列头无 tooltip。
- **普通 vault 官方只有 6 个 tab**（Balances / Positions / Trade History / Funding History / D&W / Depositors），
  没有 Open Orders / TWAP / Order History；Parent Vault 才是 9 个。700px 宽 6 个 tab 刚好不溢出。

## tab 与控件

- 9 个 tab，顺序：`Balances (1)` · `Positions (177)` · `Open Orders (100+)` · `TWAP` · `Trade History` ·
  `Funding History` · `Order History` · `Deposits and Withdrawals` · `Depositors (100+)`；**默认 Positions**。
- 表格容器高 350px，内部滚动。Positions 没有虚拟滚动，177 行一次全渲。
- Positions 右侧：Side（All / Long / Short）+ Market（All / Active / 177 个币，可搜索）。Trade History 右侧：Type / Side / Role / Market + Aggregate。
- 列头 tooltip 原文：Margin `For isolated positions, margin includes unrealized pnl.`；PNL (ROE %) `Mark price is used to estimate unrealized PNL. Only trade prices are used for realized PNL.`；
  Funding `Net funding payments since the position was opened. Hover for all-time and since changed.`
- 页面顶部一直有 restricted jurisdiction 横幅，但**底部表格照常有数据**，和交易页「持仓恒空」的旧记录不同。

## 与 SIGLA-983 聚合规则冲突的结论

| SIGLA-983 原规则 | 实测 | 影响 |
|---|---|---|
| Entry 候选 `mark − ΣuPnL/Σszi` | gross 加权 `Σ\|szi\|·entryPx/Σ\|szi\|` | calculator 公式换掉 |
| 按币轧差含 `ΣuPnL`，PNL 用它 | `PNL = Σszi × (mark − Entry)`，`ΣuPnL` 不参与 | 同上；PNL 跟着 mark 走 |
| Margin 候选 `ΣmarginUsed` | `\|Σszi\|·mark / leverage` | 同上 |
| ROE 分母未定 | `\|Σszi\| × Entry / leverage` | 定了 |
| Liq. Price 未定 | parent 自身账户价值套单账户公式，l=0.01；净多头 `N/A` | 数值荒谬，要不要照抄需要裁决 |
| Balances Available 未定（候选 Σwithdrawable） | `Total − ΣMargin 列` | Balances 依赖聚合后的 Positions |
| US28「仓位 / 挂单 / 成交 / 资金费随 WS 实时更新」 | 官方只有 Mark 实时，其余冻结到切 tab 或重进页面 | 我们做实时就和官方的冻结快照对不上数 |
| 「Depositors 截断 100」 | 一致，但截断在 API 侧：`followers` 本身就只有 100 条（含 Leader） | 前端无需截断逻辑，计数规则 `=100 → (100+)` |
| Open Orders `(100+)` 由前端截断 | 一致；但 info `frontendOpenOrders` 每地址自带 100 截断且偏向低 index 币 | 合并后再截 100，数据和官方不会是同一批 |
| Funding History 合并 | 每腿一行、不轧差；C1 是否合并不可判 | 合并但不轧差 |
| 流水类 tab 行数 | 官方只渲 30 行（D&W / Trade / Funding / Order History） | 要不要学这个上限需要裁决 |
| Deposits and Withdrawals 合并 component | 只观测到 parent 账本；parent↔child 划转两边同 hash 各记一次 | 合并就必须按 `hash` 去重，或者只取 parent |
| 净 size 为 0 剔除 | 观测不到 | 无反证，按原规则 |

## 采样原始数据

`raw/`：

- `api_clearinghouse_at_load.json`：8 地址 `clearinghouseState` + `spotClearinghouseState`，页面加载前约 40s
- `dom_positions_sample1.json`：Positions 177 行（冻结快照）
- `dom_balances.json`、`dom_tabs.json`、`dom_tooltips.json`、`dom_twap.json`
- `dom_{open_orders,order_history,funding_history,deposits_and_withdrawals,trade_history}.json`：第一轮流水 tab 的前 30 行 + 末 5 行
- `dom2_trade_history_with_fills.json`：第二轮 Trade History 30 行（带 tx 链接）+ 同时刻 C1/C2 `userFills` 前 300 条
- `dom2_funding.json` + `api_userFunding_1100.json`：Funding History 30 行 + 两个 component 11:00 那一刻的 funding
- `dom2_deposits.json` + `api_ledger_dw_window.json`：D&W 30 行 + 同窗口 8 地址账本
- `dom2_depositors_with_vaultDetails.json`：Depositors 100 行 + 同时刻 `vaultDetails`
- `dom2_positions_refresh.json`：120s 刷新节奏采样
- `screenshot_positions.png`、`screenshot_balances.png`、`funding_cell_tooltip.png`
- `verify_positions.py`：复跑 Positions / Balances 各列口径
