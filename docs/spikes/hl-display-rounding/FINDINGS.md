# 官方 HL UI 金额展示 rounding 方向实测

起因：本地 Sigla 与官方 testnet 的持仓 `Margin` 列差一分（我们 `$7.79` / 官方 `$7.80`）。
需要判定的是**展示 rounding 方向**，不是数据源——两端都直接采信 HL 权威快照的 `marginUsed`，
没有任何一端自算（见「取证方式对账」节）。

官方文档不描述 UI rounding，故按根 `CLAUDE.md`「文档没写明的边界 → 写 spike 实测」处理，
本文是终审依据。

## 结论

**官方 HL 前端全线 `ROUND_HALF_UP`**，已否证 `FLOOR` / `CEIL` / `HALF_EVEN` / `ROUND_DOWN` / `ROUND_UP`。

| 字段 | 判定 | 否证依据 |
|---|---|---|
| `Margin`（`marginUsed`, 2dp） | HALF_UP | FLOOR 0/3；见「持仓列」 |
| `Liq. Price`（`liquidationPx`, 1dp） | HALF_UP | FLOOR 0/3 |
| `Funding`（`cumFunding.sinceOpen`, 2dp） | HALF_UP | FLOOR 0/3 |
| `Oracle`（`oraclePx`, 1dp） | HALF_UP | CEIL / HALF_EVEN / FLOOR 全否证；见「行情头」 |
| `24h Volume`（`dayNtlVlm`, 2dp） | HALF_UP | FLOOR 1/19、DOWN 1/19 |
| `Open Interest`（`openInterest × markPx`, 2dp） | HALF_UP | CEIL 7/19、FLOOR 12/19 |

`Position Value` 与 `PNL` **无法从快照判别**：HL info API 返回的 `positionValue` / `unrealizedPnl`
本身已是 2dp（样本 `["242.73", "-4.09"]`），没有待舍位。我们这两列是用实时 mark **自己重算**的
（`MarginService` → 逐 tick 平滑），所以我们的待舍值有完整精度，rounding 方向仍然由我们决定——
这两列现行已是 HALF_UP（`formatPositionQuoteValue`），与本结论一致。

## 取证方式对账（两端都不自算）

`marginUsed` 是 HL 的**逐仓权益**，恒等式由快照直接验证为精确相等：

```
marginUsed = rawUsd + szi × markPx
250.487796 + (−0.1 × 2423.61) = 8.126796   // == 快照 marginUsed，逐位相等
```

两端都直读该字段，无派生。差异**只**来自展示层舍位。

## 实验方法

浏览器侧用 **ego-browser**（自带官方 HL testnet 登录态，零 setup，见
[`docs/agents/hl-comparison-browser.md`](../../agents/hl-comparison-browser.md)）；每个样本三步：
读 API 全精度 → 读官方 DOM → 再读 API，两次 API 一致才接受该样本，
以排除 WS 推送造成的时序偏差。

🔴 **本节原先写的免登录只读视图 `?address=<addr>` 已失效**（2026-09-17 实测更正，SIGLA-732）。
三条实证：拿**已知有仓**的地址走未登录浏览器渲 `No open positions yet`；在**已登录 A** 的浏览器里
请求 `?address=B` **仍渲 A 自己的仓位**（参数被完全忽略）；leaderboard 行已改指
`/explorer/address/`，该页只有交易流水、无 Margin 列。⇒ **官方页只能看你登录的那个账户**，
要验某种仓位形态得那个账户名下恰好有。（mainnet 站另有 `restricted jurisdiction` geo 拦截。）
**本文结论不受影响**——采样当时拿到的官方 DOM 数据本身有效，失效的只是复跑路径。

- 持仓列：14 样本，取「官方 `positionValue` == API 快照 `positionValue`」的 3 个零偏差样本
- 行情头：20 样本，19 个通过稳定性门

### 持仓列（判别力受限，只能否证 FLOOR）

| API 原值 | 官方渲染 | FLOOR | HALF_UP |
|---|---|---|---|
| `marginUsed 7.757796` | `$7.76` | 7.75 ✗ | 7.76 ✓ |
| `liquidationPx 2455.7627058824` | `2,455.8` | 2455.7 ✗ | 2455.8 ✓ |
| `cumFunding.sinceOpen −0.027004` | `$0.03` | 0.02 ✗ | 0.03 ✓ |

⚠️ **持仓列样本判别力为零，不足以单独定论**：仓位不变期间这三个值的尾数是常量
（`marginUsed` 恒 `…796`、`liquidationPx` 恒 `.7627`、funding 恒 `.027004`），
永远落在 ≥ 半位一侧，所以 HALF_UP / CEIL / HALF_EVEN 在此全部存活。
要否证后两者必须换尾数随机的字段 → 行情头。

### 行情头（尾数随机，完成否证）

`oraclePx` 每秒变、2dp 输入渲 1dp，两侧样本齐全：

| `oraclePx` | 官方 | HALF_UP | HALF_EVEN | CEIL | FLOOR |
|---|---|---|---|---|---|
| `2425.25`（精确半位） | `2,425.3` | 2425.3 ✓ | 2425.2 ✗ | 2425.3 ✓ | 2425.2 ✗ |
| `2425.23` | `2,425.2` | 2425.2 ✓ | 2425.2 ✓ | 2425.3 ✗ | 2425.2 ✓ |
| `2425.02` | `2,425.0` | 2425.0 ✓ | 2425.0 ✓ | 2425.1 ✗ | 2425.0 ✓ |
| `2424.88` | `2,424.9` | 2424.9 ✓ | 2424.9 ✓ | 2424.9 ✓ | 2424.8 ✗ |

`2425.25 → 2,425.3` 单点否证 `HALF_EVEN`（banker's rounding 会给 2425.2）；
向下的三个样本否证 `CEIL` / `UP`；向上的样本否证 `FLOOR` / `DOWN`。**HALF_UP 唯一存活。**

### 两处 miss 不是反证

19 个行情头样本里 HALF_UP 有 2 处不命中，均为时序偏差，偏差量级超出任何 rounding 差：

- `#4`：DOM `vol 1502752.87` vs API `1502792.85`——差 **40 USD**，DOM 落后一次推送
- `#18`：`oraclePx 2423.5` 本身就是 1dp，**所有 mode 同值 2423.5**，DOM 读到 `2423.6`
  说明 DOM 当时持有另一个 oraclePx

没有 rounding mode 能解释这两条，故不构成对 HALF_UP 的反证。

## 仓内现状与缺口

- `PerpMarket.formatQuoteValue*` 默认 `ROUND_FLOOR`，rounding 是**可选参数**；
  64 处非测试 callsite 中仅 8 处显式传 mode，**56 处静默吃 FLOOR**
- SIGLA-224（`152cbd28d fix(perps): align position display rounding`）已建**具名契约**
  `formatPositionQuoteValue` = HALF_UP（无 enum 参数）并接上 entry / liq / value / PnL；
  **`Margin` 列是那次漏接的一列**——本次 bug 的直接成因
- 成交历史列已在 SIGLA-726 验完并收口，见下节；`formatPnL` 随之退役
- 仍在 FLOOR 上的展示位（本 spike 未覆盖，需另验官方）：
  - spot / outcome 成交行的 `Trade Value`（`formatQuoteValue`，`accountActivityPresentation`）
  - ~~`apps/mobile` 持仓卡的 Margin 渲的是 `view.initialMargin`（MarginService 派生），
    **不是权威 `marginUsed`**——与 web 和官方都不同源，属另一类偏差，不是 rounding~~
    ✅ **已修**（SIGLA-725，commit `6cd79d8a9`）：换源 `position.marginUsed` + `formatPositionQuoteValueFormatted`
- `contexts/portfolio` 的 `formatUsd` 用 `toFormat(2)` = BigNumber 默认 HALF_UP →
  同一个 `marginUsed` 在 portfolio 页渲 `$7.80`、trade 页渲 `$7.79`，**我们自己两页不一致**

## 追加：成交历史三列（SIGLA-726，2026-09-17）

同账户 `0x7FEA…d824`，官方 testnet `历史成交` vs 本地 Sigla 交易页 Trade History，
原值取 HL `userFills`（`fee` / `closedPnl` 在 info API 里是**全精度**，不像 `positionValue`
那样预舍到 2dp，所以这三列的 rounding 方向由我们自己决定）：

| 列 | 原值 | 官方 | FLOOR | HALF_UP |
|---|---|---|---|---|
| Trade Value | `2438.5 × 0.0594 = 144.8469` | `144.85` | 144.84 ✗ | 144.85 ✓ |
| Trade Value | `2425.7 × 1.4069 = 3412.71733` | `3,412.72` | 3,412.71 ✗ | 3,412.72 ✓ |
| Fee | `0.226708` | `0.23` | 0.22 ✗ | 0.23 ✓ |
| Closed PNL | `0.78414 − 3.012384 = −2.228244` | `-2.23` | -2.22 ✗ | -2.23 ✓ |
| Closed PNL | `−3.93 − 3.24208 = −7.17208` | `-7.17` | -7.17 ✓ | -7.17 ✓ |

结论与本文主结论一致：**HALF_UP**，FLOOR 在半位样本上全数否证。

附带确认（与 SIGLA-726 正文同）：官方 `已关闭盈亏` = `closedPnl − fee`（净额），
我们的 `Fill.netClosedPnl` 口径本来就对，错的只有舍位。

⚠️ **实验方法改了**：本文「实验方法」节那条免登录 `?address=` 只读视图**已失效**，
本次改用带登录态的 ego-browser 直接读官方 DOM（同一账户 0x7FEA，零 setup）。

⚠️ 官方默认开 `汇总`（同一订单的多笔子成交合并成一行），我们不合并；
对账时按「合并后金额 = 各子成交之和」核（`449.33 + 36.44 = 485.77`，逐位相符）。

官方 `费用` / `已关闭盈亏` 渲 **2dp**，我们的活路径（`AccountFillsTable`）渲 **4dp**——
精度选型差异，非舍位差异，SIGLA-726 按大佬裁决保留 4dp（方向已是 HALF_UP）。

截图：`sigla-726/official-trade-history.png`（官方）· `sigla-726/sigla-trade-history.png`（本地）。

## 采样原始数据

`hl-rounding-samples.json`（持仓列 14 样本）· `hl-header-samples.json`（行情头 20 样本），
均为一次性证据，未入库。复跑按「实验方法」节即可重现。
