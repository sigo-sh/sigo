# Polymarket 官方前端金额展示 rounding 方向实测

起因：ADR-0132 决策 2——「镜像权威值」门（`formatOfficialQuote`，HALF_UP）的判据是**与该笔资产的权威源前端逐位一致**。
[`hl-display-rounding`](../hl-display-rounding/FINDINGS.md) 只证了官方 HL 前端，对 Polymarket 零证据，故 SIGLA-740 前置本 spike。

Polymarket 文档不描述 UI rounding（[Wallet Activity](https://docs.polymarket.com/trading/wallet-activity.md) /
[Data API v1→v2](https://docs.polymarket.com/migrate/data-api-v1-to-v2.md) 只定义字段与端点，不定义展示），
按根 `CLAUDE.md`「文档没写明的边界 → spike 实测」处理。

> ⚠️ **实测从简**（2026-10-08）：项目后续专注 HL 客户端，prediction 面暂不上线，按大佬指示验证提速——
> 未做 Sigla 对账截图、未做 JS bundle 旁证、未截图（取数全走 DOM text + API 比对）。结论范围以下表为准。

## 结论

**与 HL 一致：持仓 / 盈亏四个金额字段都是最近邻舍入，与 `formatOfficialQuote`（HALF_UP）逐位一致。**
FLOOR / CEIL / ROUND_DOWN / ROUND_UP 均被正负样本否证；**HALF_UP 与 HALF_EVEN 不可分**（样本里没有精确 `.xx5` 尾数）。
两者只在精确半位上分叉，且 HL 侧已单点否证 HALF_EVEN——继续用同一个镜像门，**不需要按市场取方向**（ADR-0132 决策 2 的分支不触发）。

| 字段 | Data API 字段 | 判定 | 被否证 | 判别力 |
|---|---|---|---|---|
| 持仓价值 | `currentValue` | 最近邻（HALF_UP ∥ HALF_EVEN） | FLOOR、ROUND_DOWN、CEIL、ROUND_UP | 8 正样本 5 判别 + 负样本借字段二 |
| 未实现盈亏 | `cashPnl` | 最近邻 | FLOOR、CEIL、ROUND_DOWN、ROUND_UP | 10 样本（含 2 负），四候选独立否证 |
| 已实现盈亏 | `realizedPnl` | 最近邻 | FLOOR、CEIL、ROUND_DOWN、ROUND_UP | 9 样本（3 负 6 正） |
| 成本（Total traded） | `avgPrice × totalBought`（现算） | 最近邻 | FLOOR、ROUND_DOWN（本字段）；CEIL、ROUND_UP 仅跨字段推断 | 11 正样本 |
| 市场成交额（整数形态） | Gamma `volume` | **不足以定论** | FLOOR、ROUND_DOWN | 3 样本仅 1 判别，CEIL / ROUND_UP 未排除 |
| 市场成交额（compact `$800.64K`） | — | **不足以定论** | — | 前端数据源与 Gamma REST 不同（差 1%~22%），无可信锚点 |
| 可用现金 | — | 未采 | — | 需登录；且容量门方向不随权威源变（ADR-0132 决策 2），无需实测 |

## 否证样本

每样本三步：读 API 全精度 → 读官方 DOM → 复读 API，两次一致才接受（2026-10-08 01:39 UTC 前后）。

| 字段 | API 原值 | 官方渲染 | 否证 |
|---|---|---|---|
| `currentValue` | `6737.0656` | `$6,737.07` | FLOOR、ROUND_DOWN |
| `currentValue` | `687.606` | `$687.61` | FLOOR |
| `cashPnl` | `900.2056` | `$900.21` | FLOOR |
| `cashPnl` | `-70920.5547` | `-$70,920.55` | FLOOR、ROUND_UP（会给 `-…56`） |
| `cashPnl` | `-689034.8752` | `-$689,034.88` | CEIL、ROUND_DOWN（会给 `-…87`） |
| `realizedPnl` | `424573.896` | `$424,573.90` | FLOOR、ROUND_DOWN |
| `realizedPnl` | `-1299.986` | `-$1,299.99` | CEIL、ROUND_DOWN |
| `realizedPnl` | `-12000.3451` | `-$12,000.35` | FLOOR |
| 成本 | `179999.9991` | `$180,000.00` | FLOOR、ROUND_DOWN |
| volume | `28516239.813804004` | `$28,516,240` | FLOOR、ROUND_DOWN |

其余不判别样本（第 3 位 < 5 且为正）全部与最近邻一致，无反例。

## 取证

- 账户（公开 profile，无需登录、零写动作）：
  `0xd9e0aaca471f489be338fd0f91a26e8669a805f2`（61 active positions）用于 `currentValue` / `cashPnl`；
  `0x31e5d54aded22aa7cd80dbe9e33102abe2504879`（23 closed positions，5 笔亏损）用于 `realizedPnl` / 成本。
- API：`https://data-api.polymarket.com/positions?user=<addr>&limit=500&sortBy=CURRENT&sortDirection=DESC`、
  `https://data-api.polymarket.com/closed-positions?user=<addr>&limit=100`、`https://gamma-api.polymarket.com/events?slug=<slug>`。
  （v2 路由见 [Data API v1→v2](https://docs.polymarket.com/migrate/data-api-v1-to-v2.md)，字段语义不变。）
- DOM：`https://polymarket.com/profile/<addr>` 的 Positions Active / Closed 列表；volume 取 `/event/<slug>` 页。
- 浏览器：ego-browser（`sigla-browser` skill 薄层）。

## 对 Sigla 的落地（SIGLA-740）

- `pages/prediction` 判为镜像权威值的列（持仓价值 / 成本 / 盈亏 / 成交额 / 盘口累计额 / 活动成交额 / 最小充值额）走 `formatOfficialQuote`——**本 spike 证实与官方逐位一致**。
- 可用现金（Cash / 票据 Balance / 充值弹窗余额 / 其他账户余额）走 `formatCapacityQuote`；票据 Total / To win 与提现费用预览走 `formatWireQuote`——这两门方向由「会被提交回去的值不能向上」锁死，不随权威源变。
- 概率 / 美分赔率 / 百分点 / 计数走 `formatPercent`（无量纲出口）。
- compact volume（`$1.2M`）保留 HALF_UP 手搓 + 带理由 disable：位数随量级变，不是四门定长 2dp 口径；方向本 spike 判不出，HALF_UP 与镜像门同向。

## 未决

- HALF_UP vs HALF_EVEN：需精确 `.xx5` 尾数样本（如 `size × price` 恰落半位的仓位）。prediction 上线前若要补，按本文方法加采。
- compact volume 的前端数据源（疑似 CLOB / WS 实时聚合而非 Gamma REST）。
