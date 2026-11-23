---
status: accepted
date: 2026-10-19
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0180: 交易定位串语法归 kernel、规范化归各 context，两壳共用一条解析

## 状态

Accepted（2026-10-18，[SIGLA-1516](https://linear.app/forsigner/issue/SIGLA-1516) triage grilling 裁定）。

**补充** [ADR-0025](./0025-classify-market-in-shared-kernel-app-dispatch.md)：把「coin 语法分类归 kernel」从 HL wire coin 扩到 URL 层定位串（[ADR-0162](./0162-outcome-slug-matches-official-client.md) 的 OutcomeSlug、[ADR-0167](./0167-spot-url-mirrors-official-display-name-contract.md) 的 Spot Market Locator）。ADR-0025 的三层分工（kernel 同步分类 / 壳派发 / owning context 权威校验）不变。

## 背景

ADR-0162 / 0167 引入 URL 层语法后，web `resolveTradeSurface` 改从 `@sigla/outcome`、`@sigla/spot` 包根取 `isOutcomeSlug` / `isSpotMarketLocator` 拼判定——这正是 ADR-0025 否决过的「app 逐个问 context 的 recognizer」。mobile 则完全没走 `classifyMarket`，自建了一条路径（`resolveCanonicalTradeTarget` + `normalizeCoinParam`），市场类型值还用了 `"perps"`。两壳的判定已经分叉，比如 `#` 前缀的 outcome coin、格式不合法的 spot 串、大小写处理，两边结果不同；按代码读，mobile 会把 deeplink 的 `kPEPE` 大写成 `KPEPE`，而 perps 按大小写精确匹配，结果查不到市场、静默回落默认（未实测）。

## 决策

1. **语法层归 kernel**：`classifyTradeLocator(raw): TradeLocator`（`{ kind: MarketKind; locator: string }`），纯、同步、total、不查数据。outcome slug 语法与 spot 定位串语法的判别部分从 outcome / spot 下沉到 kernel，两个 context 改用 kernel 的谓词。格式不合法的输入照 ADR-0025 按 `"perp"` 派发，语法层从不产出默认市场。
2. **规范化归各 context，三类对称**：每个 context 发布 `resolve<Kind>Locator(raw, 自家数据) → { 规范定位串, isCanonical } | null`。spot（`resolveSpotMarketLocator`）与 outcome（slug 查表）已有；**perps 新增**，负责大小写不敏感匹配 universe、去 `-USD` / `-USDC` 后缀、保留 `dex:` 前缀大小写。查不到就由该 context 的 reconciler 回落默认值（ADR-0018）。mobile 的 `normalizeCoinParam` 删除。
3. **两壳同一解析**：两壳都按「kernel 分类 → 对应 context 规范化」解析，非规范输入一律替换成规范形（web `replace` URL，mobile 写 store）。导航和 store 写入仍留在各壳（ADR-0018 / ADR-0036），但每个壳只有一处按 `kind` 的 exhaustive switch。
4. **市场类型只有一套**：判别市场类型一律用 `MarketKind`（`"perp"`）。产品线 / tab（Perps / Spot）另立类型，不和 `MarketKind` 共用字面量。
5. **当前市场身份由各 context 投影**：各 context 发布 `useActive<Kind>MarketIdentity(demand)`，返回只含展示标识的 `MarketIdentity`（kind、定位串、显示名、logo 标识），端口类型放在 `@sigla/market-selector`，与 [ADR-0179](./0179-selector-entry-port-implemented-by-each-context.md) 的 Selector Entry 同构。壳按 kind 渲染对应子组件，只订阅当前 kind 的 context。`MarketIdentity` 不带行情、不带实体，所以不构成统一 `Market` 实体。

## 取舍

- **否决：抽一个新包，把 context 谓词拼起来给两壳共用。** 这还是 recognizer 拼装，只是换了个住处，ADR-0025 的否决理由依然成立。
- **否决：`resolveTradeTarget(raw, universes)` 一个函数包办分类和规范化。** kernel 不能依赖 `SpotMarket` 等 context 实体；放进 `@sigla/market-selector` 又违反 ADR-0142 §2。
- **否决：大小写和后缀归一只放在 mobile deeplink adapter。** 那样同一个 coin 段在两壳之间仍然不是同一套规则，`kPEPE` 这类大小写敏感的 coin 也只能靠逐条补丁修。放到 perps 规范化后，两壳都能自愈，并都会替换成规范形。
- **否决：产品线也统一成 `"perp"`。** Perps tab 的汇总视图和某一个 perp 市场是两个概念。

## 后果

- web 的 `/trade/btc`、`/trade/BTC-USD` 会替换成 `/trade/BTC`，此前这类输入会落到 reconciler 回落默认市场。
- mobile 的 `TradeTarget` 联合会包含 outcome；outcome 的 deeplink / 通知打开现有的只读 `OutcomeDetailSheet`，解析不到时回落默认 perp。
- `isOutcomeSlug` / `isSpotMarketLocator` 从 context 包根撤下或改为 kernel 转出；web `resolveTradeSurface.ts` 只剩派发。

## 修订（2026-10-19，SIGLA-1516 实现期裁定）

1. **`-USD` / `-USDC` 计价后缀归 perp。** 原「归一后 body 含 `-` 即 OutcomeSlug」会把 `BTC-USD`、`xyz:GOLD-USD` 判成 outcome，与上文「后果」矛盾。语法层加一条：形如 `[dex:]<字母数字>-USD(C)`（大小写不敏感、只有这一个 `-`）的定位串归 `"perp"`，由 perps 规范化去后缀。代价：side 恰名 `usd` / `usdc` 的单段 OutcomeSlug 不可经 URL 直达；官方 slug 恒为 `<slug>-<side>` 多段，实际不存在这种形状。
2. **`TradeLocator` 是按 `kind` 判别的联合**（`{ kind: "perp"; locator } | …`），`switch (target.kind)` 即收窄整个目标；mobile `TradeTarget` 就是它，交易 / 看图面只承载 `Extract<TradeTarget, { kind: "perp" | "spot" }>`。
3. **规范化由各 context 的 reconciler 完成，壳只写原样定位串。** perps reconciler 改用 `resolvePerpLocator`：非规范 → 规范 coin，查不到 → 默认；spot reconciler 本来如此；outcome 的 `useActiveOutcomeMarket` 经 `resolveOutcomeLocator` 解析（含 raw `#` coin），web 的 `OutcomeSlugResolution` 照旧 replace 成规范 slug。所以 mobile deeplink 不再等 universe 再写 store。
4. **两壳的一处派发**：web 是 `writeTradeLocator`（同 kind 切币与 URL 入向共用）；mobile 按 `MarketKind` 的派发在 `MarketRedirectScreen`（deeplink 与通知共用，outcome 走只读详情），交易面 store 写入（`createTradeTargetSelection.select`）只覆盖 perp / spot 两个交易面类型，通知屏另有一处「先校验再进」的渲染分派。三处都以 `never` 兜底，新增 `MarketKind` 值时编译报错。
5. **perp 的 Market Identity 需要 spot token 符号表**（HIP-3 头部名 = base + dex 抵押币符号），与 ADR-0179 同法由壳注入 `tokenSymbolByIndex`，perps 不依赖 spot。

## 修订（2026-10-21，SIGLA-1556）

上文第 2、4 条与「后果」里「交易 / 看图面只承载 perp / spot」「`createTradeTargetSelection.select` 只覆盖 perp / spot」是当时的阶段性限制，历史原文不改，按下列修订读：

1. **mobile 交易面现在承载 outcome。** `TradeTargetKind` = `MarketKind`，`createTradeTargetSelection.select` 对 outcome 写 `@sigla/outcome` 的 active slug（`selectOutcomeCoin`）；交易页 `TradeScreen` 按 kind 在 Perps / Spot / Outcome 三个 surface 间切。
2. **交易选择器直达 Outcome 交易面**：选中 outcome 行 → `openTradeTarget({ kind: "outcome", locator: 主行 slug })`，不再停在只读 `OutcomeDetailSheet`。切结果 / 侧 = 换 active slug（slug 自带 binary side），不另存侧状态。
3. **未变的部分**：看图屏（`keepSurface` 的 picker）、首页 / Markets 入口、deeplink / 通知的 outcome 落地仍是只读 `OutcomeDetailSheet`——完整详情与图表入口由 SIGLA-1554 的详情票闭合，届时再修订本条。看图面 `ChartScreen` 仍只有 perp / spot。
