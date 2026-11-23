---
status: accepted
date: 2026-09-14
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 壳级 demand boundary 统一：屏常驻不卸载，失焦只断数据

## Status

accepted（2026-09-14，[SIGLA-697](https://linear.app/forsigner/issue/SIGLA-697) 裁定）。实现票 [SIGLA-700](https://linear.app/forsigner/issue/SIGLA-700)。

不 supersede 任何 ADR。**承 [ADR-0115](./0115-trading-runtime-independent-of-display-scheduling.md) 并扩面**：那份 ADR 把「展示需求」与「数据需求」分成两根轴，但射程只到 Trade 屏一处（`TradeDisplayBoundary`）；本 ADR 把同一套轴变成**壳级唯一闸**，覆盖所有屏。与 [ADR-0119](./0119-mobile-bottom-nav-headless-tabs-height-is-a-design-constant.md)（tab 屏 lazy 但不卸载）交界：本 ADR 把「不卸载」从容器行为抬成**一条壳内不变量**。与 [ADR-0124](./0124-mobile-list-layer-flashlist-v2-as-single-virtualization-primitive.md) 决策 6-4 交界见「复核触发条件」。

事实底座：`diagnose-mobile` 一轮诊断（iPhone 17 simulator + dev build，2026-09-14），完整取证与数字记在 [SIGLA-697](https://linear.app/forsigner/issue/SIGLA-697) 正文。

## 背景

同一件事（失焦了该少干点活）在壳里有**三种并存做法**，这本身就是债：

| 屏 | 现状 | 后果 |
| --- | --- | --- |
| trade | `TradeDisplayBoundary.tsx`（ADR-0115 的 display/data 双轴，三信号：focus × AppState × sheet） | **正解形态，但只此一处** |
| markets | `PerpMarketsTab.tsx:97` / `SpotMarketsTab.tsx:100` 的 `isFocused ? … : null` | **失焦即卸载整棵列表** |
| earn / portfolio | **一道闸都没有** | 后台全速跑 |

### markets 的卸载门量到了什么

切回 markets 是**冷启**：519 个市场（主 dex 234 + 10 个 builder DEX，[ADR-0107](./0107-perps-universe-spans-perp-dex-multiverse.md) 的 multiverse）重建 Ticker map + 重排序 + FlashList 从零布局 + 可见行重订 mid、重取 logo。

| 动作 | React commit 数 / 累计渲染时长 |
| --- | --- |
| 切进 markets | **25–32 commit / 292–546ms**，全树 `causes:first-mount` |
| 切进已挂载的 tab（对照） | **3 commit / ~15ms** |

铁证：站在别的 tab 上 `agent-device react-devtools find PerpMarketsList` → `No components found`。

副作用还有两个：切回丢滚动位置（`useMarketListScroll` 那个 `scrollOffsetRef` 是为了补救它才存在的）、丢搜索输入态。

### earn / portfolio 无闸的代价

静置 20s、人在 trade tab：`Forget(VaultTab)` 渲 10 次 avg 11.0ms、`Forget(PortfolioScreen)` 渲 9 次 avg 2056ms、`Forget(AccountSummarySection)` 渲 9 次 avg 1009ms——**全部发生在非聚焦态**。后者的重算代价由 [ADR-0129](./0129-account-read-projection-descends-into-feed-store-headless-hooks-are-not-compute-sites.md) 治，**但「后台还在订阅、还在算」这件事本身要由本 ADR 治**。

## 决策

### 决策 1：`ScreenDemandBoundary` 是壳级唯一闸

`apps/mobile/src/platform/navigation/` 下一件横切原语：focus × AppState × sheet 三信号 → `{ display, data }`（= `TradeDisplayBoundary` 的泛化版，语义逐字沿用 ADR-0115：sheet 只盖住屏幕不改数据需求，真正撤订阅的是失焦与进后台）。

铺到所有 tab 屏；**`TradeDisplayBoundary` 退役并入**，不留两份。

> **修订（2026-09-27，[ADR-0148](./0148-mobile-sheet-occlusion-is-measured-coverage-not-open-state.md)）**：sheet 信号由「有 sheet 开着」改为「sheet 实际盖满」（gorhom `animatedPosition` 顶边抵到 `topInset`）。半高 sheet 背后的屏保持 `ACTIVE`。

### 决策 2：数据 hook 的签名收 demand

contexts 侧把 `MarketDataDemand` 模式（perps 的 `useMarketMid` 已在收）推广到账户层。失焦 ⇒ WS release + React Query `subscribed: false` + 派生跳过（后者与 ADR-0129 决策 3 的 retain/release 是同一个机制）。

🔒 **签名收 demand ⇒ 忘了接闸 tsc 当场报错**。这条刻意不做成 ESLint 闸也不靠 review——类型系统能表达的约束就交给类型系统。

web 壳传恒真常量。**不得为 web 留「demand 可选」的双轨签名**——可选参数就是给「以后谁忘了接」留的口子。

> **修订（2026-09-28，[ADR-0149](./0149-refocus-shows-last-snapshot-account-data-survives-detach.md)）**：React Query 一侧由 `subscribed: false` 改为 `enabled: false`（observer 仍挂 cache，失焦期间不进 gc）；账户维 feed 退订后保留最后一份载荷。失焦仍然只断数据，不再顺带丢数据。

### 决策 3：禁用「失焦卸载子树」这种做法

屏与其子树**常驻**，失焦只断数据。理由三条：

1. 卸载重挂的代价是**真金白银**（背景表 25–32 commit vs 3 commit），而它省下的只是内存里一棵已布局好的树。
2. 卸载会丢用户状态（滚动位置 / 输入 / 展开态），补救代码（ref 存 offset 再恢复）是纯粹的自造复杂度。
3. 「断数据」才是真正想要的语义。用卸载来断数据是**用结果的副作用去实现意图**。

markets 的 `isFocused ? … : null` 删除。

### 决策 4：不做的两件

| 不做 | 为什么 |
| --- | --- |
| 按屏各自决定要不要接闸 | 那就是回到三种并存 |
| 用 `activityState` / `display:none` 之外再加一层自定义可见性状态机 | 容器已经给了路由状态（ADR-0119），壳不再造第二份真相源 |

## 后果

### 得到

- markets 切回不再冷启，滚动位置与搜索词天然保留（补救用的 offset ref 可以删）
- earn / portfolio 失焦后真的停下来：WS 撤订阅、query 不轮询、派生不跑
- 「失焦了该干什么」在壳里只有一个答案、一处实现
- 省电：失焦撤订阅是 [SIGLA-582](https://linear.app/forsigner/issue/SIGLA-582) 口径里唯一由本轮直接改善的项（但本轮**不拿它填 582 的绿**，见 ADR-0131 决策 3）

### 代价与风险

- 所有屏常驻 ⇒ 内存占用上升（原本 markets 失焦后那棵树会被回收）。可接受：FlashList v2 始终回收行视图，常驻的是壳与已布局的容器，不是 519 行。若实测 iOS 内存告警频率上升，走复核条件 2。
- 🔴 **markets 从「卸载」改成「常驻 + 断数据」后，FlashList 的 `maintainVisibleContentPosition` 行为口径变了**：原先每次进屏都是新列表，现在是长期常驻 + 实时重排。ADR-0124 决策 6-4 明令该 prop 的默认值**不得未验证就照抄**，故 `PerpMarketsTab` / `SpotMarketsTab` 两面必须各自重测，结论更新进 `apps/mobile/AGENTS.md` 的已实测清单。
- demand 进签名是**破坏性契约变更**，跨 contexts + 两壳。刻意选择。

### 复核触发条件

1. 屏数量级上涨（比如 tab 下再嵌栈、每个 tab 挂 3–5 个常驻子屏）⇒ 重审「全部常驻」是否仍成立，可能需要按 LRU 逐出，但逐出策略要由容器统一做，**不退回各屏自己 `return null`**。
2. iOS 内存告警（`perf memory`）在常驻后显著上升 ⇒ 同上。
3. Android 侧首次实测（当前 ADR 的全部数据来自 iPhone 17 simulator）⇒ 若行为分叉，补分档说明。

## 修订（2026-09-27）：`activeAssetData` 前台常驻租约 + 行情 hook 全量收 demand

**一、登记的例外。** 当前交易对 + 全部持仓币的 `(user, coin)` `activeAssetData` 不随 tab 焦点释放：mobile 根部 `TradeCapacityLease`（`src/platform/trade-capacity/`）在 App 前台期间经 `@sigla/perps` 的 `useTradeCapacityLease` 持有，只有 App 进 `background` 才释放——iOS `inactive`（Face ID / 系统弹窗 / 控制中心 / 来电横幅）是短暂打断，不释放，否则 graceMs 为 0 的帧当场被擦、回来又要等。持仓币集合由租约自己按同一份需求持有账户快照（账户 WS + 断线轮询），不依赖交易屏恰好在场。

为什么破本 ADR「失焦撤订阅」的默认：调整杠杆 / 保证金模式的面只认这份权威帧（`tradingModePolicy`），缺帧就得在弹出前等一轮往返。大佬裁定入口「不得有任何延迟」，从别的 tab 切回交易页马上点也不例外。代价是前台期间每个币多挂一路 WS 订阅（持仓数量级，HL 单连接订阅上限远大于此），外加账户 WS 在前台全程常驻（refcount 共享，交易页 / 首页本就会订）。原先持仓面板内的 `TradeCapacityWarmup` 由此收编：它挂在常驻的交易屏里、根本不看 demand，等于一直在订，现在收成一处、并在后台时释放。

**二、补齐决策 2。** 首轮落地时，交易页行情 hook（perps `useAssetCtx` / `useMarkPrice` / `useRecentTrades` / `useLastPriceChange` / `useHourlyFundingCountdown`，spot `useSpotAssetCtx` / `useSpotBbo` / `useSpotRecentTrades` / `useSpotLastPriceChange`）和两个下单票据仍是 ADR-0115 首轮的 `displayActive = true` 布尔形态：sheet 一开就退订，且默认值让漏接闸不报错。现全部改为必填 `demand: MarketDataDemand`；壳侧 `useScreenDisplayActive` 随之删除，只留 `useScreenDemand` 一个读口。web 壳无屏级边界，显式传 `ACTIVE_MARKET_DATA_DEMAND`。
