---
status: accepted
date: 2026-09-14
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 账户与 spot 读投影下沉 feed store：headless hook 不是计算场

## Status

accepted（2026-09-14，[SIGLA-697](https://linear.app/forsigner/issue/SIGLA-697) 裁定）。实现票 [SIGLA-698](https://linear.app/forsigner/issue/SIGLA-698)（域契约 + 索引）与 [SIGLA-699](https://linear.app/forsigner/issue/SIGLA-699)（帧下沉 + 门收细）。

不 supersede 任何 ADR。**承** [ADR-0015](./0015-state-management-layering.md)：本 ADR 做的就是把那份 ADR 的行情三层（feed store + rAF 合帧 + 叶子 selector + retain/release）从 mids 推广到账户帧与 spot 帧。与 [ADR-0009](./0009-downstream-client-tactical-ddd.md) 及 [`entity-of-ddd.md`](../architecture/entity-of-ddd.md) 的「派生归读模型」同向——本 ADR 补的是那条规则在 **headless 层**的落点（它此前只覆盖「别在 UI 组件里裸算」，没说 hook 函数体也不行）。

事实底座：`diagnose-mobile` 一轮诊断（iPhone 17 simulator + dev build，2026-09-14），完整取证与数字记在 [SIGLA-697](https://linear.app/forsigner/issue/SIGLA-697) 正文。

## 背景

症状是「mobile 切『市场』/『赚币』tab 明显卡顿」。诊断结论：**病根不在这两个屏**。

### 实测

JS 线程阻塞用 CDP 注入 50ms 心跳量（`agent-device cdp runtime eval`，React DevTools 已摘、无插桩开销）：

| 状态 | 15s 窗口 JS 被阻塞 | 最大单次 block |
| --- | --- | --- |
| 冷启只逛 markets | ~0（Hermes CPU profile **97.3% idle**） | 289ms |
| 进过一次 Portfolio tab 之后静置 trade | **10.3s / 10s 窗口** | **3.8s** |
| 同上再切 markets | — | **3.6s** |

Hermes CPU profile（16.6s 窗口，`agent-device cdp profile cpu`）：`BigNumber` 构造 **28.2%** + `GC Young Gen` **27.3%** + `[Native] mapPrototypeSet` **10.7%**。热栈**全部**是同一条：

```
BigNumber → validBigNumber → directUsdcMarks → tokenMarkUsdc
  → aggregateDexValue → buildAccountModeSummary → useAccountModeSummaryRead
```

🔴 **一旦 Portfolio tab 被打开过一次就永久生效**——tab 屏在 headless `Tabs` 下不卸载（[ADR-0119](./0119-mobile-bottom-nav-headless-tabs-height-is-a-design-constant.md)），于是这份重算每个 WS 推送跑一次、每次 2–4s，之后**任何**切 tab 都在排队等它。React DevTools 侧同向：静置 20s，`Forget(PortfolioScreen)` 在**非聚焦态**下渲 9 次、avg 2056ms（max 2453ms），其中 `Forget(AccountSummarySection)` avg 1009ms。

### 三处代码事实

| 位置 | 事实 |
| --- | --- |
| `contexts/portfolio/src/headless/hooks/useAccountModeSummary.ts:105` `:135` | `buildTradePortfolioValue` / `buildAccountModeSummary` 直接写在 hook 函数体，**零 memo**，每次 render 全量重算 |
| 同上 `:105-112` `:146-150` | 入参做 **BigNumber → string → BigNumber 往返**（`balance.total.toFixed()` 再被 `validBigNumber` 解析）——profile 里 `stringPrototypeReplace` + `regExpPrototypeTest` 合计 6.3% 就是它 |
| `contexts/portfolio/src/domain/AccountModeSummary.ts:83` | `tokenMarkUsdc()` **每次调用重建一遍** `directUsdcMarks(markets)`（对全部 USDC 报价 spot 市场各 `new BigNumber`；mainnet spot 327 对）。而 `aggregateDexValue`（`:185`）是 **5 个字段 × 每个 dex** 各调一次，杠杆两处（`:290` `:331`）再按 collateral token 调 ⇒ **O(dex × market)** |
| `contexts/spot/src/headless/hooks/balance/useSpotBalances.ts:81` `:117` `:145` | 每次 render `new SpotAccountState(...)` / 重建整个 `valuationMarkets` 数组 / 重解码 `lendingSupplies`；`:86` `:92` `:115` 三处 `markets.find` 线性扫描；返回 **15 字段巨型对象** |

### 🔴 加 memo 修不掉——这是数据形状问题

`valuationMarkets`（`useSpotBalances.ts:117`）的输入含 `ctxs`（spotAssetCtxs WS 帧），**每个价格 tick 换身份** ⇒ 依赖它的一切缓存**合法失效**。React Compiler 也救不了（它做记忆化，不降复杂度、不切订阅粒度）。

真正的错在于：把**市场拓扑**（低频，随 spot meta 快照变）与**价格帧**（高频，每 tick）揉成了一个每帧重建的扁平数组 `{baseCoin, baseToken, quoteToken, markPx}[]`。索引结构本该只依赖拓扑。

### 🔴 不是 mobile 的病

`apps/web/src/pages/trade/market-data/AccountSummaryView.tsx:80` 同样消费 `useAccountModeSummary`，而 web trade 页恒在 ⇒ **web 一直在付同一份 2–4s block**，只是没人拿秒表量过。故本 ADR 的射程是**两壳 + 三个 context**，不是 mobile 壳内优化。

## 决策

### 决策 1：拓扑与价格帧分离，索引成 VO 落 `contexts/spot/src/domain/`

两件：

- `SpotUsdcMarketIndex`——由**拓扑**建一次：`Map<baseToken, {quoteToken, wsCoin}[]>` + `usdcToken`。只在 spot meta 快照变时重建。
- `SpotUsdcValuation`——`(index, priceFrame)` 的薄包装，构造 **O(1)**；`markFor(token): BigNumber | undefined` 走 O(1) 查表 + **至多一跳** quote 换算（现有两跳估值语义不变）。

`directUsdcMarks` / `tokenMarkUsdc` 两个函数**从代码里消失**。

落点判据（根 CLAUDE.md 落点表 + ADR-0102 四桶）：「spot 市场如何折算 USDC」是 **spot 的领域不变量**，故 VO 归 `contexts/spot/src/domain/`，经 `.` 门发布。portfolio 从此**拿不到市场数组**，只拿 `markFor` ⇒ 结构上不可能再写出 O(dex × market)。`SpotValuationMarket` 这个扁平类型从 `.` 门**删除**。

### 决策 2：域契约全程 BigNumber，域层不再解析字符串

`TradePortfolioBalanceInput.total: string` → `BigNumber`；`markPx: string | null` → `BigNumber | undefined`；删 `validBigNumber`。字符串解析归 infrastructure/ACL，**构造一次**。

🔒 这条同时是金融算术铁律的正向收敛——消掉的正是被明令禁止的中转形态（`toFixed()` 出去、`new BigNumber()` 回来）。**契约类型一改，tsc 把所有往返调用点当场报出来**，迁移清单不靠人盘。

### 决策 3：账户帧与 spot 帧收成 feed store，派生移出 render

照 ADR-0015 的行情三层（`MidsFeed` 是现成模板）：

- **rAF 合帧**：一帧内多条消息只算一次派生（现状每条消息触发一轮 render → 一轮全量派生）
- **retain/release**：没订阅者就不合帧、不派生（与 [ADR-0130](./0130-shell-wide-screen-demand-boundary-screens-stay-mounted-data-detaches.md) 的 demand boundary 咬合）
- `buildAccountModeSummary` 算在 store 的派生层，**输入身份不变就不重算**；`aggregatePerpsAccountRisk` 由 5 趟遍历 dexes 收成**单趟出全部 5 字段**

🔴 动 store 之前**必须先查 HL 官方文档**确认 `webData2` / `spotAssetCtxs` 是全量还是增量推送、频率口径、是否可能同帧分别到达——合帧与 diff 策略取决于这三条，凭印象做默认错（根 CLAUDE.md「Hyperliquid 业务硬规则」）。判官 <https://hyperliquid.gitbook.io/hyperliquid-docs>；文档没写明的边界写 spike 实测 + FINDINGS。结论附 URL 记在 SIGLA-699。

### 决策 4：`.` 门只发细粒度 selector，不发巨型对象

`useSpotBalances` 的 15 字段返回值、`useAccountModeSummaryRead` 的大对象，一律拆成按切片订阅。「一个字段变整屏重渲」从此**结构性不可能**。

**旧门直接删，不留 deprecated 别名**；两壳调用点同轮改完。

### 决策 5：明确不做的四件

| 不做 | 为什么 |
| --- | --- |
| 快速止血（只在 focus 时取数 / 手加 memo） | memo 修不掉（决策 1 的背景）；focus 门只是把病从后台搬到前台 |
| 兼容视图 / deprecated 别名 / 双轨契约 | 这是本轮明确拒绝的债形态；tsc 报红即迁移清单 |
| web 留旧门下轮再收 | web 付的是同一份 block，同轮改 |
| 让 `apps/server` 代算摘要 | 🔒 `apps/server` 永不是金融状态权威源（[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md)） |

## 后果

### 得到

- 单次摘要重算的代价从 O(dex × market) 降到 O(dex + balance)，**与市场数无关**（护栏见 [ADR-0131](./0131-headless-layer-bans-render-path-derivation-complexity-guardrail-shape.md) 决策 1）
- 重算**次数**从「每条 WS 消息 × 每个消费方 render」降到「每合帧一次」
- 两壳同受益：web trade 页与 mobile portfolio 屏同一份修复
- headless 层的职责回到「订阅 + 切片」，与 ADR-0009 的读模型分层一致

### 代价与风险

- 🔴 **决策 3 是本轮唯一的真风险点**：碰「钱在哪」的读路径，且 perps / portfolio / spot 三个 context 同时动。缓解 = 决策 1/2 的计数单测先就位；帧下沉那一票**只搬运行时不改公式**，公式改动单独提票；两壳各自验完才推进。
- `.` 门拆细会让消费点的 import 变多（一个屏可能订阅 4–6 个 selector）。接受：这正是订阅粒度的显式化。
- 决策 2 是**破坏性契约变更**，跨 3 个 context + 2 个壳，一次性大面积改动。这是刻意选择（不留双轨）。

### 复核触发条件

1. HL 把 `webData2` 改成增量推送，或新增一条更细的账户订阅 ⇒ 重审决策 3 的合帧策略。
2. spot 市场数量级从数百涨到数万 ⇒ 重审决策 1 的索引是否要换成按需建（当前全量建一次即可）。
3. 若某个 selector 的订阅粒度被实测证明**过细**（一次交互触发十几个独立 commit，反而更慢）⇒ 重审决策 4 的切分边界，但不得退回巨型对象。
