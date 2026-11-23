---
status: accepted
date: 2026-10-18
supersedes: []
amends:
  - 0142-market-selector-package-and-asset-class-facets
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0179: 选择器 Selector Entry 端口由各 context 实现，两壳只留组合与 display 投影

## 状态

Accepted（2026-10-18，[SIGLA-1515](https://linear.app/forsigner/issue/SIGLA-1515) triage grilling 裁定）。

**部分取代** [ADR-0142](./0142-market-selector-package-and-asset-class-facets.md) §1 三层分工表中「`apps/web` / `apps/mobile` 把 context 读模型适配成 Selector Facets」一格：Selector Facets 的适配者从「壳」改为「各 context 的 application + headless 层」。ADR-0142 §2（`@sigla/market-selector` 不依赖任何 context）、§5（格式化归壳）不变；ADR-0151 的增量缓存 / 排序键 / 失焦冻结三条决策不变，只是挪了住处。

## 背景

ADR-0142 / 0151 落地后，市场选择器的行投影与 hook 装配在两壳各写一份：web `useSymbolSelector` + `selectorRows.ts`，mobile `useMarketListRows` + `selectorRows.ts`。两份几乎逐行相同——同名的 `projectPerpRow` / `projectSpotRow` / `projectOutcomeRow`、三个增量缓存条目构造器、同序调用同一组 11 个 headless hook、各自手维护 14–15 项派生依赖清单。架构评审（2026-10-18）确认已经漂出用户可见差异：

1. web 把 HIP-3 计价硬编码成 `USDC`，mobile 按 SIGLA-595 解析 dex 抵押币；
2. outcome 卡片没有主行时，只有 web 丢弃；
3. 现货市值的 override / 官方隐藏名单 / `1e11` 上限只在 web。

票面原方向是在 `@sigla/market-selector` 里出一个 `useMarketSelectorRows` 吞掉 hook fan-in。这需要该包 import perps / spot / outcome，违反 ADR-0142 §2（横向包会沦为全局 Market 聚合点，ADR-0024 / 0025 否决过）。

## 决策

### 1. 端口留在 `@sigla/market-selector`，实现下沉到各 context

- 包内新增端口类型 `SelectorEntry<Facets, Ticker>`（`{ facets; ticker }`）与返回形 `SelectorEntries<Entry>`（`{ entries; isLoading }`），以及按嵌套判别字段收窄联合的 `isSelectorEntryKind`。
- 包内新增 `createSelectorEntryCache()`：「按输入把关 + 按行增量 + 失焦冻结」三件套（ADR-0151 决策 1 / 3），从未就绪过的冻结读交回 `null`。三个 context 的 hook 共用它。
- 包依赖方向不变：仍只到 `@sigla/shared-kernel`；contexts → packages 是合法方向。

### 2. 每个 context 拥有自己 kind 的投影

| context | application（纯函数） | headless |
|---|---|---|
| perps | `toPerpSelectorEntry` / `perpSelectorCacheEntry` / `perpSelectorCacheEntries`：可发现 Perp Dex 过滤、资产类别、Strict 可见、Pre-launch、dex 抵押币计价 | `usePerpSelectorEntries(demand, { tokenSymbolByIndex })` |
| spot | `toSpotSelectorEntry` / `spotSelectorCacheEntry` / `spotSelectorCacheEntries` / `spotTokenSymbolByIndex`；domain calculator `displayedSpotMarketCap`；infrastructure 取 CoinGecko 覆盖表（经自家 BFF） | `useSpotSelectorEntries(demand)`（含计价币 chip 文案）· `useSpotTokenSymbolByIndex(demand)` · `useSpotMarketCapOverrides(enabled)` |
| outcome | `toOutcomeSelectorEntry`（无主行 ⇒ `null`）/ `outcomeSelectorCacheEntry` / `outcomeSelectorCacheEntries` | `useOutcomeSelectorEntries(demand)` |

- **cache key 口径**：entry 暴露哪些字段，比较输入就比哪些字段的 wire 原值。perp 含 markPx / prevDayPx / funding / dayNtlVlm / openInterest + 计价币；spot 含 markPx / prevDayPx / dayNtlVlm / circulatingSupply。
- **派生依赖结构上不漏**：每个 hook 把本轮输入收成一个 `<Kind>SelectorInputs` 对象，组装函数只读它，依赖 = `Object.values(inputs)`。没有 exhaustive-deps 闸也漏不了项。
- **网络**：perp 的 Strict 可见按 perps runtime 的 `network` 判（runtime 与网络同寿，ADR-0019），不再读壳的 `networkConfig` 单例。
- **perps 不依赖 spot**：HIP-3 计价要 spot token 符号表，由壳从 `@sigla/spot` 包根取 `useSpotTokenSymbolByIndex` 注入 `usePerpSelectorEntries`。

### 3. 漂移按以下口径统一

1. HIP-3 计价 = 该 dex 抵押币符号（SIGLA-595 口径），查不到就不显示，不臆造 `USDC`；两壳同源。
2. outcome 无主行（无导航目标）⇒ 两壳都不出行。
3. 现货市值口径（override 优先 → 官方隐藏名单 → `1e11` 上限）是 spot domain calculator。mobile 选择器无市值列，规则由 calculator 单测覆盖。

### 4. 壳只剩组合 + display

两壳各调三个 `use*SelectorEntries`、拼接，再用 `createIncrementalRows` 做 display 投影。比较输入只有 `[entry]`（web spot 行额外比本行命中的覆盖项）。壳里不再有 facets 字段赋值，也不再有跨 context 的依赖清单。web 继续传 `ACTIVE_MARKET_DATA_DEMAND`；`outcomeAllowed=false` 时 outcome hook 收 `IDLE_MARKET_DATA_DEMAND`、拼接时跳过。mobile 传屏 demand，`resolveMobilePreferences` 留壳。

## 取舍

- **否决：`@sigla/market-selector` 出 `useMarketSelectorRows` 吞 fan-in。** 需要 packages → contexts 依赖，违反 ADR-0142 §2。
- **否决：新 ADR 取代 ADR-0142 §2、开放 packages → contexts。** 横向包会变成全局 Market 聚合点，ADR-0024 / 0025 的否决理由不变。
- **否决：perps 直接依赖 spot 解析抵押币符号。** 会多一条 context 间耦合边；注入一个 `ReadonlyMap<number, string>` 就够。
- **否决：市值 override 也进 spot entry。** override 是 web 选择器展开时才懒取的装饰数据，进 entry 会让 mobile 也承担取数；entry 只带自算值，展示口径交给 calculator，由 web 壳调用。

## 后果

- 两壳的 `selectorRows.ts` 只剩展示门与 display 形状；`useSymbolSelector` / `useMarketListRows` 只剩组合。web `useSpotMarketCapOverrides` 迁入 spot。
- 壳侧不再消费 `derivePerpAssetClass` / `isStrictVisiblePerpMarket` / `isDiscoverablePerpMarket` / `useDiscoverablePerpDexes` / `usePerpCategories` / `outcomeLeadingChance`，这几项从包根撤下（仍在各 context 内部使用）。
- wire 字段级增量与失焦冻结的测试从壳挪到各 context（`*SelectorEntry.test.ts` / `use*SelectorEntries.test.tsx`），壳测试只守 display 层的行身份与组合。
- web 选择器在 Outcome 关闭时不再订 outcome universe（之前照样取数、只在拼接时跳过）。
