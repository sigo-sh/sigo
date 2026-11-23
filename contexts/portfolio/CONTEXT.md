# Portfolio / Account 总览

总览 context(`@sigla/portfolio`)：**不是对等 context,而是纯读投影 / Conformist 视图**。下游消费各产品 context 发布的账户切片读模型做薄聚合,无写、无不变量、不重建数据。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)。

## 出口形态（`. ` 门发布形状，ADR-0129 决策 4 / ADR-0131）

`@sigla/portfolio` 的 `.` 门只发**细粒度读 selector**（`useAccountModeSummary` /
`useAccountSummarySource` / `useAccountHistoryTableRead` 等），**不发巨型对象**。ADR-0323 §5 起 `.` 门不再出纯函数与
常量，`use*` 名只给真订阅数据的读模型。收输入、返回值的纯投影一律是普通函数，走 `/shell`：区间（`rangeSummaryOf` /
`rangeSnapshotOf` / `portfolioHistorySummaryOf` / `PORTFOLIO_RANGE_OPTIONS` / `hasNoTrades`）；账户活动——偏好默认值 /
筛选判据（`DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES` / `hasActiveAccountActivityFilters`）、排序（`ACCOUNT_ACTIVITY_SORT_COLUMNS` /
`sort*Rows`）、各表筛排窗投影（`projectAccountActivityTableRows` / `project*HistoryWindow` / `projectAccount*`）、表格行视图
（`presentAccount*TableRows`）、vault 视角（`projectVaultAccountActivity`），连同偏好 storage 绑定、表头点击换列 / 翻向、
CSV 逐行投影；渲染期与回调里都是普通调用。Worker 壳走 `/server`，测试摆设（`createTestPortfolioRuntime`、
默认偏好 / 排序常量）走 `/testing`。
派生分两层：跨聚合重算归 `application/` 纯投影（`accountSummaryRead` / `accountHistoryRead`，
React-free 可测），实体构造与查表只在快照/身份变化时发生（`SpotUsdcValuation.markFor` O(1)，
`buildAccountModeSummary` 复杂度由 `*.complexity.test.ts` 计数护栏锁死，ADR-0131 决策 1）。

> glossary 待落地时扩充。以下为本次架构会话已确立的种子术语。

## Language

**Portfolio 读投影（Read Projection）**:
跨产品聚合读视图:各产品 context 各自拥有账户切片读模型(Perps 持仓+保证金、Spot 余额、Vaults 权益),Portfolio 顺着 Published Language 组合随账户模式变化、互斥且可加总的当前权益。**不新建订阅**(WS transport 线缆层 refcount)、**不重解码 webData2**、**不重建别人的逐产品持仓**。
[[账户模式摘要]]是同一 Conformist 原则下的窄例外：可组合 Perps 已发布的风险切片与 Spot 已发布的余额/PM 切片，但原始协议解码和单 context 风险语义仍留在供应方。
_Avoid_: 所有账户模式都按 Perps + Spot 简单相加、把 Portfolio 做成持有写模型的对等 context、重新建模 perps/spot 的账户数据、自己订 WS、绕过 Published Language 读取 cross-margin 原始状态

**Trading Equity**:
交易账户的当前权益：Unified / Portfolio Margin 是不可再拆的统一交易余额 USDC 估值，Manual / Standard 是彼此分离的 Perps 与 Spot 权益之和；不含 Vault、Earn 或 Staking。
_Avoid_: Unified Perps Equity、Unified Spot Equity、Trade Portfolio Value

**Total Equity**:
HL Portfolio 摘要的当前总权益，等于 [[Trading Equity]] + Vault Equity + Earn Balance + [[Staking Equity]]（ADR-0170，对齐官方）。**例外（SIGLA-1159）：账户模式为 Portfolio Margin 时不加 Earn Balance**——PM 自动 supply 闲置可借资产，supplied 已含在 spot 余额里（`spotClearinghouseState` 行 `supplied = total`），再加就重复；PM 下 Earn 不是应计切片，缺失 / 报错也不令 Total Equity 未知。Unified 与 Manual 系仍加（supply 不在 spot total 里）。判据唯一落点 `earnCountsTowardTotalEquity`（`domain/PortfolioOverview.ts`），`buildPortfolioOverview` 与 `accountSummaryRead` 共用。出处：官方 bundle `Portfolio-zrbrA3Gw.js` 的 `portfolioMargin` 分支（摘录 `docs/spikes/staking-in-total-equity/raw/official-bundle-excerpt.md`）、[Portfolio margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin)。它是实时当前值，不等同于 [[Account Value History]] 的末点。**mobile 两屏顶部的那个大数字（Home 与 Account）同指此数**（ADR-0138）——「Account Value」只是 Account 屏对它的可见标题，「Net Value」只是 Home 屏对它的可见标题，都不是第二个口径（Net Value 不扣借款、不是「权益 − 负债」）。
_Avoid_: Portfolio Account Value、Trade Portfolio Value、portfolio history latest、漏掉 staking 账户里的 HYPE、拿 [[Trading Equity]] 当 Account 屏顶部大数

**Staking Equity**:
staking 账户里 HYPE 的 USD 估值 = `(delegated + undelegated + totalPendingWithdrawal) × HYPE 的 USDC mark`，[[Total Equity]] 的第四个加数（ADR-0170）。三段全算（官方 bundle 逐字一致）：待提取的 HYPE 在 7 天队列里，既不在 spot 也不在委托中，漏算它用户发起提取后会看到总额凭空掉一截。HYPE 价取估 spot 余额的**同一个** `SpotUsdcValuation` 同一帧（HYPE/USDC `markPx`），不另开估值链路。数量来自 `@sigla/staking` 的 `useStakingSummary`（`StakingSummary`）；公式在 `domain/calculators/StakingEquityCalculator.ts`。持有 HYPE 而价格缺帧 ⇒ 未知，不当零（官方此处按 0，本仓有意不照搬）。
_Avoid_: 只算 delegated（"Your Stake" 口径）、用 perp HYPE mark / allMids 另估一个价、为汇总拉整份 `useStakingOverview`

**Staking Account**:
Portfolio 统计卡 Equity Breakdown 末行，staking 账户里的 HYPE **数量**（不是 USD）= [[Staking Equity]] 同一组三段之和（`stakingAccountHype`，与估值共用一个函数，不依赖 HYPE 价）。官方 tooltip 写 "Staking Balance + Total Staked"，但官方代码同样含待提取段（SIGLA-982 bundle 摘录）——按代码对齐。展示整数四舍五入（官方 `toLocaleString` 0 位小数），由 `@sigla/staking` 的 `formatStakingAccountHype` 给出。
_Avoid_: 照 tooltip 字面只加 undelegated + delegated、展示成 USD、取 floor（头部 Total Staked 的口径）

**Current Equity Snapshot**:
同一 read identity 与账户模式下，各权威权益切片（交易余额 / Vault / Earn / Staking）最新成功值组成的当前投影；任一应计切片未知时 [[Total Equity]] 也未知，不输出部分合计。read identity 或账户模式变化会使旧 snapshot 整体失效。
_Avoid_: partial Total Equity、把未知当零、跨钱包或跨模式拼接、只重取快照的一部分来源（手势刷新见 [[账户摘要手势刷新]]）

**账户摘要手势刷新（Account Summary Pull Refresh）**:
由**用户显式手势**（mobile 下拉刷新，SIGLA-618 裁决③ / SIGLA-642）触发的**整份** [[Current Equity Snapshot]] 重取通道（`useAccountSummarySource().refresh` → `refresh` / `isRefreshing`，与读契约同出一份来源接线，SIGLA-909）。与该读的 `retry` 分工同 [[历史表手势刷新]]：retry 只打失败那条来源，手势答的是「这份快照现在是不是最新的」，ready 态也要能问。🔒 刷的来源集与合成快照的那一份**同一份**——账户模式 + 模式输入（spot 余额 / perps 账户风险 / outcome universe）+ 交易余额 + 账户价值历史 + **Vault 权益 + Earn Balance + Staking**（Vault / Earn 随 ADR-0138 把 [[Total Equity]] 并进同一份快照而进入来源集，Staking 随 ADR-0170 进入），少刷一条就会出现「图表与余额一新一旧」的部分快照；壳**不准**自己挑几条来源刷（那等于把「摘要由什么组成」复制进屏，两份必漂）。边界：① 只刷该屏真实消费的这几条，**不扇出**到账户活动（挂单 / 成交 / 三张历史表各有自己的通道）② 单飞与转圈都取「这一发**手势**有没有落地」（`usePullRefreshFlight`），**不是**「任一来源 query 在飞」——后者会被后台轮询（账户在 WS 断线时 5s、spot 余额 60s）顶成静默 no-op，正好在最该能手动刷的时候失灵，也会无端把圈点亮 ③ 手势生命周期覆盖**全部**来源，包括报不出重取标记的那几条（WS 驱动的 perps 账户风险、只发布 refetch 的 outcome universe），故圈不会比请求先停。转圈由 Promise 落地关闭，不自持计时器。
_Avoid_: 在壳里拼来源集、用它做定向 Retry、拿计时器关掉 `isRefreshing`、只刷账户摘要不刷它的模式输入与历史、扇出到账户活动

**Earn Balance**:
HL Borrow/Lend **供给头寸**的 USD 估值 = `Σ(supply.value × reserve.oraclePx)`（`useSpotEarnBalance`，公式在 `@sigla/spot` 的 `SpotEarnBalanceCalculator`，即 Spot Earn Summary 的 total supplied），是 [[Total Equity]] 四个加数里的一个（**Portfolio Margin 除外**：该模式下 supply 已在 spot 余额里，不参与求和，本词条的数仍照常读出展示，SIGLA-1159）。HL 的「Earn」就是 Borrow/Lend 供给：USDC / USDT 供给生息，HYPE / BTC 供给作借款抵押、不生息（[Manual borrows FAQ](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/manual-borrows)），两类都计入本余额——它不只是 USDC，也不扣借款。与 Vault 权益、Staking 委托都无关。逐 token 的供给头寸与 Earn 页的表格 / 动作术语归 [`@sigla/lending`](../lending/CONTEXT.md)（LendingAccountState、Earn Tables、Earn Action 等），本词条只指它们汇总进 Total Equity 的那一个数。mobile 的「Explore › Earn」子 tab（`apps/mobile/src/screens/earn/lend/`，SIGLA-1047/1048）就是这个 Borrow/Lend 界面，"Earn" 是用户可见文案；Vault / Staking 是 Explore 里与它并列的子 tab，不属于 Earn。
_Avoid_: 把 Vault / Staking 算进 Earn Balance、只算 USDC 供给（漏掉 Collateral Reserve 供给）、拿供给减借款当 Earn Balance、在 portfolio 重解码 Borrow/Lend DTO、Earn Equity

**Account Value History**:
HL Portfolio 图表中由 `portfolio` 端点发布的采样账户价值序列；它描述历史曲线，不是 [[Total Equity]] 的实时来源。
_Avoid_: Total Equity、live account value

**图表 Tooltip 格式（Chart Tooltip Format）**:
[[Account Value History]] 曲线 hover tooltip 的时间文字粒度随时间窗变（SIGLA-1285，`chartFormat.ts` 的 `formatPortfolioChartTimestamp`）：`day`（24h）只显时刻、`week`（7D）日期+时刻、`month`/`allTime`（30D/All）只显日期。数值行**刻意不对齐**官方：官方取整数且 `$-28` 式负号在 `$` 后（会把 PnL < $0.5 的点抹成 `$0`/`$-0`），本仓保留 2 位小数、符号走全站 `formatSignedUsd`/`formatUsd`（`-$28.14`/`+$22.69`），跟随 Number Formatting 偏好，与 Performance 卡数字口径一致。官方单行 `<日期>: $<值>` 布局与 activeDot 差异纯视觉，不改。
_Avoid_: 把时间粒度写死成一种跨全部窗口、为对齐官方把数值行改整数或改符号位置、照抄官方单行布局

**Range PnL（区间盈亏）**:
某个 HL portfolio 窗口（`day` / `week` / `month` / `allTime`）内 `pnlHistory` 的首尾差（`pnlChangeUsdc`），HL 已净出入金调整，故它是**交易盈亏**而非账户价值变化；百分比分母恒取**同一窗口起点的账户价值**。窗口由用户选的档位决定（ADR-0138），`day` 档与 Home 屏的 24h PnL 是同一个数。分母不可用（起点账户价值 ≤ 0，典型是 `allTime` 从零起步的账户）时**百分比未知**，只出金额。
_Avoid_: `accountValueChangeUsdc`（把入金算成收益）、拿 [[Total Equity]] 当百分比分母、分母为 0 时印 `0.00%`、把徽标锁死在 `day` 档

**Equity Summary**:
HL Portfolio 固定展示 [[Total Equity]]、[[Trading Equity]] 与 Earn Balance；账户模式只改变 Trading Equity 的组成，不改变摘要字段。Vault Equity 与 [[Staking Equity]] 参与 Total Equity，但不是独立摘要 USD 行（web 的 Staking Account 行以 HYPE 计、归 SIGLA-982）。
_Avoid_: Equity Breakdown、按账户模式切换摘要字段、Perps / Spot / Vault 独立摘要行

**账户模式摘要（Account Mode Summary）**:
交易页对齐 HL 官方、随账户抽象模式变化的账户风险摘要族：Unified 与 Portfolio Margin 组合 [[Trade Portfolio Value]] 和 Perps cross 风险，Manual/Standard 则拆为 Account Equity 与 Perps Overview；它由本 context 顺着 Perps 与 Spot 的 Published Language 做纯读投影，不把 cross-margin 健康度的原始语义迁入 Portfolio context。上面的分段说的是**交易页右栏**的版式；同一份投影在 mobile Account · Perps 子视图（SIGLA-1064）按设计稿另排：Manual 出 Perps Equity 大数 + Available Margin / Margin Used / Maintenance Margin / Margin Ratio / Account Leverage（Spot 权益归 Assets 子视图），Unified / Portfolio Margin 大数 = [[Trade Portfolio Value]]——字段与口径不变，只是壳的版式不同。
_Avoid_: 用一套 Unified Account Summary 覆盖所有模式、Trading Account Summary、拿主 DEX 近似全 DEX 风险、在 React 中重算账户风险

**Trade Portfolio Value**:
HL Trade 右栏对 unified/spot balances 按 USDC mark 估值后的总额，包含可估值的 spot/outcome token，**不包含 Vault equity**；它不同于 Portfolio 页面图表中包含 Vault balances 的 Account value。
_Avoid_: PortfolioOverview.totalEquityUsdc、Account value、把 Vault equity 加进 Trade 右栏、只取 USDC balance

**账户级聚合历史（HL portfolio 端点例外）**:
HL `/info type:portfolio` 返回的是 **HL 自己预聚合**的账户级 PnL/价值历史,按 `day` / `week` / `month` / `allTime` 以及 `perp*` 范围分组,每组包含 `accountValueHistory` / `pnlHistory` / `vlm`。这是 Portfolio 唯一允许的薄 InfoRepository 调用——读的是 HL 发布的聚合,不算重建别人的逐产品数据。官方说明 Portfolio graphs 是按出入金和约 15 分钟样本生成,不建议用于精确记账;因此本仓只把它作为图表历史读模型,不作为实时总权益精算来源。来源: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-portfolio + https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-graphs
_Avoid_: 把它当成「Portfolio 可以随便调 /info」的口子、用它绕过各 context 的 published 读模型

**Portfolio 下钻视图（Drill-down View）**:
Portfolio 页面内围绕账户聚合结果展开的产品明细视图,例如 Balances、Positions、Open Orders、TWAP、Trade History、Funding History、Order History、Interest、Deposits & Withdrawals。它是同一个 Portfolio 读投影页面的 tab / modal 下钻,不是 `/portfolio/perpetuals` 或 `/portfolio/spot` 这类独立产品账户页面。Portfolio 宿主首屏默认 tab = Positions（对齐官方，SIGLA-1288，覆盖稿 PFActivity 默认 Balances）；交易页底部同一面板首屏默认仍 Balances，两者由 `defaultActivityTabFor(host)` 分流，不是同一个常量。
_Avoid_: 为每个产品账户切片新增独立 Portfolio 子页面、让 Portfolio 重新拥有 Perps/Spot/Vaults 的领域模型

**账户活动投影（Account Activity Projection）**:
同一账户在 Perps、Spot 与 Outcome 三个产品 context 的挂单、成交、订单历史和资金费所组成的统一时间线读模型；保留来源市场的判别身份与金融值，由各壳决定表格、卡片和本地化展示。
_Avoid_: Web Account Activity、Mobile History、把格式化字符串当活动事实、在各壳分别拼跨市场历史

**Closed PnL**:
单笔成交的 HL 原生 `closedPnl`：平仓成交为该笔兑现的盈亏，开仓成交为负手续费。展示名与 HL 官方一致叫 Closed PnL；成交行只在平仓方向突出它，开仓方向不作为盈亏读数展示。
_Avoid_: Realized PnL（暗示只含平仓兑现、不含开仓手续费）、在壳里按方向或手续费重算它

**转账动作类（Transfer Action Kind）**:
Deposits & Withdrawals 行的稳定分类令牌 `deposit` / `withdrawal` / `transfer`，Action 筛选只认它。跨链入账归 `deposit`、跨链出账归 `withdrawal`，账户内 / 账户间其余一切变动（`internalTransfer` / `spotTransfer` / `send` / `subAccountTransfer` / `accountClassTransfer` / `cStakingTransfer` / `borrowLend` / vault 系等）一律归 `transfer`，三档构成完整划分（SIGLA-833 大佬裁决，SIGLA-1286 把原 `send` 改名为 `transfer` 并补全 HL 官方 `userNonFundingLedgerUpdates` 的全部非 funding delta 类型）。Action 列本身与 Source / Destination 列另发更细的稳定令牌（`PortfolioTransferActionToken` / `PortfolioTransferLocation`），壳按令牌查本地化表，domain/infrastructure 不拼英文文案。
_Avoid_: 反向解析 `action` 展示串做筛选、让某类转账只能在 All 下看到、把非 USDC 资产的转账折成美元显示

**历史表读状态（History Table Read）**:
Order / Trade / Funding History 每张表**各自**的读状态判别联合（loading / ready / degraded / error / unavailable）与只打中该表来源 query 的 retry。零行只有在 ready 下才表示真实空历史；查询失败与「从未有过历史」在审计数据上必须可区分。与 [[Current Equity Snapshot]] 的账户摘要读同构，两者共用同一套 kind 名与 Recovery 形状。
同一个判别联合（SIGLA-1229）也给 **Open Orders**（`useAccountActivity().openOrdersRead`，权威来源 = perps 挂单 query，spot / outcome 纯 WS 槽不进判别）与 **Positions**（`useAccountPositionsRead`）。持仓行来自 WS `allDexsClearinghouseState`，**那条没有失败通道**，故失败信号取账户快照 REST（仅在还没有 WS 帧时算）与全 multiverse 市场目录；WS 断而 REST 正常时持仓仍停在 loading（REST 不带 `dex` 只回主 DEX，补不全 HIP-3）。
_Avoid_: 用 rows.length === 0 反推空态、用一个聚合 isLoading/isError 代表三张表、扇出到全部账户活动来源的 refetch、把底层 error message 透传给用户

**余额手势刷新（Balances Pull Refresh）**:
由**用户显式手势**（mobile Account 屏 Assets 子视图下拉刷新，SIGLA-1060）触发的余额列表重取通道（`usePortfolioBalancesRefresh` → `refresh` / `isRefreshing`）。余额行由 spot 账户帧（数量）+ spot mark（估值）合成，后者是 WS 推价、无可刷之物，故只刷前者（`useRefreshSpotAccount`，WS 在推帧时不打 HTTP）。边界同 [[账户摘要手势刷新]]：① **不扇出**到账户活动其余来源 ② 单飞与转圈取手势生命周期（`usePullRefreshFlight`）③ 刷新失败不外抛，成败由余额读自己的状态说。

**资金动作写后回读（Funds Write Refresh）**:
提现 / Unit 提现 / Perps⇄Spot 划转 / Core token send 落地后的唯一回读入口 `useRefreshAccountBalances(address)`：perps 账户摘要（全部地址射程，同旧前缀 invalidate）+ 该地址 spot 余额 + 本 context 的资金历史投影（`["portfolio"]` 命名空间）。「这笔资金动作影响哪几份读」归这里，不归 funds（funds 不依赖 perps / spot），也不归壳（此前两壳 ~12 处各拼一份，web 提现与 web Core token send 的 perps 腿漏刷）。一条来源失败不挡其余、不外抛。
_Avoid_: 壳内自拼 perps + spot 回读组合、在壳里裸写 `["portfolio"]` query key、把它当手势刷新用（它不单飞、不管转圈）

**历史表手势刷新（History Table Pull Refresh）**:
由**用户显式手势**（mobile 下拉刷新，SIGLA-618 裁决③ / SIGLA-642）触发的**整表**重取通道，逐表一份、彼此独立（`refreshOrderHistory` / `isRefreshingOrderHistory` · `refreshTradeHistory` / `isRefreshingTradeHistory`）。与 [[历史表读状态]] 里的 retry 分工不同：retry 修的是「某条来源失败了」，只打失败那条、任何状态下都不整批刷；手势答的是「这张表的行现在是不是最新的」，ready 态也要能问，而行由该表**全部**权威来源共同投影 ⇒ 只刷 perps 那条会把 spot / outcome 的旧行留在屏上且零提示。故它是上一条 _Avoid_「扇出到全部账户活动来源的 refetch」的**受限例外**，三条边界钉死：① 只刷当前展示那张表自己的权威来源（不跨表、不扇出整个账户活动）② 单飞与转圈同样取手势生命周期（`usePullRefreshFlight`，口径与 [[账户摘要手势刷新]] 同一份）③ 非权威来源（无 query 在跑、WS 喂缓存）不打。预算上成立的理由：非轮询、由手势封顶、单飞去重，且资金费表不开此通道（它有 WS + 60s 自动通道）。
_Avoid_: 用它做定向 Retry、刷不在当前 tab 的表、拿计时器关掉 `isRefreshing*`、给 WS 驱动的表开这个通道
