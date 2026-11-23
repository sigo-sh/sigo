# Market Selector

交易对选择器语义的横向包（`@sigla/market-selector`，ADR-0142）。web 交易对选择器、mobile picker sheet、mobile Markets 屏、mobile 首页行情预览共用这一套：tab 归属、子类派生、Strict、全局搜索、排序预设、列模板、偏好存储。规格见 [`docs/specs/2026-09-24-market-selector-asset-class-ia-spec.md`](../../docs/specs/2026-09-24-market-selector-asset-class-ia-spec.md)。

它**不持有任何市场事实**：本包只定义 [[Selector Entry]] 端口，perps / spot / outcome 各自实现（ADR-0179），壳组合三个 context 的 entries、做 display 投影后把行传进来。本包的 workspace 依赖上限是 `@sigla/shared-kernel`（当前零依赖，第三方只有 `bignumber.js` / `zustand`），不 import 任何 context（lint 12c 块钉死），也不产出显示文本——格式化归壳（ADR-0142 §5）；排序指标是 `number | null`，壳经 `toSelectorMetrics` 从读模型 BigNumber 降下来，只参与排序比较（ADR-0151）。

storage adapter 由各壳注入（web `localStorage`、mobile `expo-sqlite/kv-store`），本包不认识具体平台。

## Language

**Selector Facets（选择器记录）**:
选择器唯一认识的市场记录，按 `kind`（`perp` / `spot` / `outcome`）判别。公共字段：`key`（跨 kind 唯一）、`ticker`、`searchTerms`、`isFavorite`、`metrics`（`volume24h` / `priceChange24h` / `openInterest`，排序用 `number`，`null` = 缺失；只由 `toSelectorMetrics` 从 BigNumber 降来，ADR-0151）。perp 带 `assetClass`（与 perps 的 `PerpAssetClass` 同形，可原样透传；`null` = HIP-3 类别未知）、`isPreLaunch`，以及「是否 HIP-3」「Strict 下是否可见」两个布尔（perps 用 **Strict 可见永续市场** 谓词填，ADR-0143）；spot 带 `quote`、`isStrict`，以及 `isSelectorListed`（`false` ⇒ 任何 tab、Favorites、搜索都不出现，也不派生计价币子类）与 `isHiddenFromAllTab`（只约束 All tab）两个布尔（spot 用 [**选择器上架** / **All tab 隐藏**](../../contexts/spot/CONTEXT.md) 谓词填，与 Strict 无关）；outcome 带 `outcomeCategory`（`null` 归 `other`）。
_Avoid_: 在本包里判资产类别、把展示值（价格 / funding / 市值 / 概率摘要）塞进 facets、跨 kind 共用 null 字段的扁平记录

**Selector Entry（选择器条目端口）**:
`SelectorEntry<Facets, Ticker>` = `{ facets, ticker }`：本包定义、各 context 实现的端口（依赖倒置，ADR-0142 §2 / ADR-0179）。`facets` 是 [[Selector Facets]]；`ticker` 是选择器展示要读的窄行情值（BigNumber，格式化归壳）；各 context 可在其上加自己的字段（市场实体、定位串、卡片）。`use<Kind>SelectorEntries` 统一返回 `SelectorEntries` = `{ entries, isLoading }`。壳拼接三个 kind 后用 `isSelectorEntryKind` 分派 display 投影。
_Avoid_: 本包 import 任何 context 来吞 hook fan-in、壳里给 facets 字段赋值

**Selector Entry 缓存（Selector Entry Cache）**:
`createSelectorEntryCache()`：各 context hook 共用的「按输入把关 + 按行增量 + 失焦冻结」三件套，由调用方持有（`useState(createSelectorEntryCache)`）。`read(deps, entries, frozen)`：未冻结且 deps 有变才组装条目喂 [[增量行缓存（Incremental Rows）]]；冻结交回上一份快照；从未就绪过就冻结交回 `null`（= 仍在加载）。见 ADR-0151 决策 1 / 3。

**一级 tab / 子类**:
`favorites / all / crypto / tradfi / spot / outcome`。类别 tab（后四个）互斥；All 与 Favorites 是跨类别聚合。All 不含 Outcome。Crypto 只含主 DEX 永续，HIP-3 市场不进 Crypto（镜像 HL 官方）。子类只列有市场的那些，`all` 恒在首位；Crypto / TradFi 按固定词表顺序，Spot 计价币与 Outcome 分类从数据派生、字母序、`other` 末尾。偏好里的子类当轮派生不出来时按 `all` 展示，不回写。
_Avoid_: `perps` / `hip-3` / `trending` / `preLaunch` tab（已取消）、切一级 tab 时重置子类、子类禁用态

**Strict 模式（Strict Mode）**:
镜像 HL 官方选择器的「Strict / All」开关：一个全局布尔，默认开，只在 All 与 Spot 两个 tab 露出开关，但同一个值也约束全局搜索。开时隐藏「非策展」市场——spot 看 [**Strict Market**](../../contexts/spot/CONTEXT.md)（spot context），perp 看 [**Strict 可见永续市场**](../../contexts/perps/CONTEXT.md)（perps context）。本包只读 [[Selector Facets]] 上的布尔，不认识 dex / network / delisted。Crypto / TradFi / Outcome / Favorites 不受它约束（与官方一致）。见 [ADR-0143](../../docs/adr/0143-strict-mode-mirrors-hl-official-curation.md)。
界面上开关的两档叫「Strict」/「All tokens」；「All tokens」下露出的非策展市场（spot 与 perp 同一口径）行内标 **Unverified**。
_Avoid_: 按 tab 分别记 Strict、在本包里判定某市场是否策展、把 Strict 说成「只作用于 Spot」、把 Unverified 只用于 spot

**全局搜索态**:
关键词 trim 后非空即进入，忽略当前 tab、**遵守 Strict 模式**，范围 = Perps + Spot + Outcome 经 Strict 过滤后的集合。三档相关度（ticker 相等 > ticker 前缀 > 其他子串），同档按 24h 成交额降序，单列表不分段。

**排序预设**:
`volume`（默认）/ `gainers` / `losers` / `openInterest`，每个 = 排序键 + 方向，只改顺序不改成员。缺失指标在任何方向都沉底；同值按成交额、再按 `key` 兜底（与输入顺序无关）。混排视图（All / Favorites / 搜索）不提供 `openInterest`，偏好为 OI 时当轮按 `volume` 排、不回写。收藏不置顶。
_Avoid_: 自由的「排序字段 + 方向」组合、按 `lastPrice` / `symbol` 排

**涨跌榜（Top Movers）**:
mobile 统一搜索空态的榜单（SIGLA-2080），`selectTopMovers(rows, { mode, strict, limit })`。成员 = All tab（Perps + Spot、遵守 Strict、无 Outcome）。四档：Gainers / Losers 只收涨 / 跌（0 与缺失不上榜）、排序同对应排序预设；Volume 按成交额；New 按 [[上架顺序]]。不是排序预设，不进偏好。
_Avoid_: 把 New 做成第五个排序预设、跨 universe 直接比下标

**上架顺序（Listing Order）**:
perp / spot facets 上的 `listingOrder = { universe, ordinal }`。HL 的 universe 只追加，同一 universe 内 asset id 越大越新；主 DEX perp、每个 HIP-3 dex、spot 各是一个 universe，下标互不可比。New 档先在各 universe 内排新旧名次（最新 = 0），再按名次交错、同名次成交额高的在前。Outcome 没有。
_Avoid_: 拿主 DEX 下标与 HIP-3 asset id 混排

**最近市场（Recent Markets）**:
从统一搜索打开过的市场键（facets `key`），新的在前、去重、封顶 8；同偏好的 storage 端口注入（`configureRecentMarketsStorage`），按设备记、不按网络隔离，当前网络没有的键由壳拼行时跳过。

**增量行缓存（Incremental Rows）**:
`createIncrementalRows()` 返回一个由调用方持有的缓存（每个 hook 实例一份，无单例）。每轮按顺序喂 `{ key, compareInputs, project }`：比较输入与上一轮逐项 `Object.is` 相等就复用上一轮的行对象、不调 `project`；整表数组只在成员、顺序或任一行变化时换新引用。比较输入取 wire 原值（ctx 原始字符串、收藏布尔……），在构造 Ticker 之前判断，没变的行零 BigNumber 分配。见 ADR-0151 决策 1。
_Avoid_: 用对象身份当比较输入（每轮轮询都是新对象，永不命中）、跨屏共享同一个缓存实例（ADR-0025 否决的全局 market store）

**可冻结派生（Frozen Derivation）**:
`createFrozenDerivation()` 返回一个由调用方持有的派生缓存（`useState(createFrozenDerivation)`，每实例一份）。`read(deps, compute, frozen)`：`frozen=false` 时 `deps` 逐项 `Object.is` 不变就复用上一份值；`frozen=true` 时原样交回快照、不看 `deps`（从未算过则先算一次）。两个用途：按行情输入把关增量缓存的条目组装（决策 1——`IncrementalRows.update` 会改动缓存对象，React Compiler 不缓存这类调用）；失焦 / 横滑邻页冻结（决策 3）。见 ADR-0151。
_Avoid_: 漏列 `compute` 读到的输入（没有 exhaustive-deps 闸，漏了就是静默陈旧）、跨屏共享同一个实例

**列模板（Column Template）**:
`selectMarkets` 交回的 `columns` 是按视图的模块级常量：同一视图每次同一引用。web 的行组件据此跳过重渲（ADR-0151 决策 1），改列模板别改回每次新建数组（`views.test.ts` 守）。

**偏好**:
单 key `sigla.market-selector.v1`，值 `{ version: 1, mainTab, subTabs: {crypto, tradfi, spot, outcome}, sortPreset, strict }`（`strict` 由 `spotStrict` 原地改名、不迁移，旧存量按个别字段非法回默认，ADR-0143）。不是对象或 version 不对 → 首次默认（All + volume，Strict 开）；个别字段非法 → 该字段回默认。按设备记住，不按网络隔离。新 key 不存在时对 7 个旧 key 做一次 `removeItem`（`preferences/legacyKeyCleanup.ts`，SIGLA-854 删除）。

## 迁移期

旧 10 tab 选择器的 `./legacy` 门已随 SIGLA-852（mobile picker sheet + Markets 屏切到新分类，最后一个消费者）删除。仅剩旧 key 一次性清理（`preferences/legacyKeyCleanup.ts`），由 SIGLA-854 在新选择器上线满一个版本周期后删除。
