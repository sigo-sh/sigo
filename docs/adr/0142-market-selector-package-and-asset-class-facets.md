---
status: accepted
date: 2026-09-24
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0151-market-list-incremental-rows-numeric-sort-keys-frozen-when-unfocused
  - 0152-all-dexs-asset-ctxs-via-ws-batch-subscription
  - 0179-selector-entry-port-implemented-by-each-context
codified_in: []
---

# ADR-0142: 市场选择器语义进 `@sigla/market-selector`，资产类别由 perps domain 按 HL annotation 推导

状态：Accepted（2026-09-24，wayfinder [SIGLA-836](https://linear.app/forsigner/issue/SIGLA-836)；决策出处 SIGLA-837 / 838 / 839 / 840 / 841 / 842 / 846 的 resolution comment）。

取代 [ADR-0110](./0110-market-discovery-as-selector-projection-interface.md) §5（落点）并收窄其 §3（格式化只在壳）；取代 [ADR-0107 `perps-universe-spans-perp-dex-multiverse`](./0107-perps-universe-spans-perp-dex-multiverse.md) 的「分类表」与「有界 ctx 集合」两节。其余条文不变。配套规格：[`docs/specs/2026-09-24-market-selector-asset-class-ia-spec.md`](../specs/2026-09-24-market-selector-asset-class-ia-spec.md)。

> **2026-09-24 · Superseded in part by [ADR-0143](./0143-strict-mode-mirrors-hl-official-curation.md)**（部分取代）：§3 第 4 步在 tab 归属上被取代——HIP-3 的 crypto 类资产不再进 Crypto tab，资产类别推导不变；§4 末条「以及按 mainnet / testnet 区别对待 HIP-3 的 strict 逻辑」被取代——Strict 改为全局策展模式，perp 判据见 ADR-0143 决策 2。「可发现 Perp Dex」规则与其余条文不变。

> **2026-09-28 · Superseded in part by [ADR-0151](./0151-market-list-incremental-rows-numeric-sort-keys-frozen-when-unfocused.md)**（部分取代）：§2 / §5 中「排序指标为 BigNumber」「新包只输出 BigNumber」改为——**仅用于排序比较**的指标降为 `number | null`。金融计算留 BigNumber、格式化归壳不变。

> **2026-09-28 · Superseded in part by [ADR-0152](./0152-all-dexs-asset-ctxs-via-ws-batch-subscription.md)**（部分取代）：§4 中「逐可发现 dex 取 ctx」改为 WS `allDexsAssetCtxs` 单订阅覆盖全部 dex。「可发现 Perp Dex」作为展示集合的判据不变。

> **2026-10-18 · Superseded in part by [ADR-0179](./0179-selector-entry-port-implemented-by-each-context.md)**（部分取代）：§1 分工表中「壳把 context 读模型适配成 Selector Facets」改为——各 context 的 application + headless 层实现 Selector Entry 端口，壳只做三 hook 组合 + display 投影。§2（包不依赖任何 context）与 §5（格式化归壳）不变。

## 背景

选择器一级 tab 原先照抄 HL 官方 CoinSelector 的 10 个：`favorites / all / perps / spot / outcome / crypto / tradfi / hip-3 / trending / preLaunch`。这 10 个 tab 混着四根互不相干的轴：市场类型、资产类别、部署机制、行情动态。同一个市场会出现在多个 tab 里（`xyz:NVDA` 同时在 All / Perps / HIP-3 / TradFi）。产品决定改为「资产类别主导」的 6 tab（SIGLA-838）。

同时暴露三个结构问题：

1. **两壳各一份，已漂移。** 分类名单与 `matchesMainTab()` 在 web（`apps/web/src/pages/trade/market-selector/`）和 mobile（`apps/mobile/src/platform/market-picker/`）各写一份。mobile 的 Markets 屏和首页预览又各自复用、各自改动。已知漂移：HIP-3 子 tab 来源、Favorites 范围、排序、outcome 可选性。ADR-0110 §5 定的是「出现第二个消费者再抽出来」，这个条件已经满足。
2. **「HL 无分类 API」的前提失效。** 实测（SIGLA-837，`docs/spikes/hl-asset-categories/FINDINGS.md`，分支 `research/hl-asset-categories`）：
   - `perpCategories` / `perpConciseAnnotations` 覆盖 mainnet 99% 的 live HIP-3 资产（[doc](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perp-categories)），官方前端的 TradFi 也已改为 API 驱动。
   - 手抄的 `TRADFI_CATEGORIES` 74 项只剩 33 项 live，`flx / vntl / km / cash / hyna` 五个 dex 已全部下架。
3. **手抄 DEX 名单框定 ctx 取数，同样过期。** ADR-0107 用名单限制 asset ctx 的请求数（守 1200/min IP 预算，SIGLA-364）。名单一过期，就会漏拉在线的 dex，还会白拉已下架的 dex。

## 决策

### 1. 三层分工

| 层 | 拥有什么 | 不拥有什么 |
|---|---|---|
| `contexts/perps` domain | **Perp 资产类别**（`crypto` / `tradfi` + 子类）判定、HIP-3 category 归一化与别名表、Crypto 子类名单、**可发现 Perp Dex** 谓词、`isPreLaunchMarket`（已有） | tab、排序、搜索 |
| `contexts/spot` / `contexts/outcome` | 计价币 facet；outcome `categoryKey` 与多选项派生（领先项 / 前 N）进 `domain/calculators/` | 同上 |
| **新包 `packages/market-selector`**（`@sigla/market-selector`） | 中性的 **Selector Facets** 记录；tab 归属、子 tab 派生（空子类隐藏）、Strict、全局搜索匹配与相关度排序、排序预设、各视图列模板语义；偏好 schema 与持久化 store（从 `@sigla/trade-settings` 整体迁入） | 任何 context 的 import；显示文本 |
| `apps/web` / `apps/mobile` | 把 context 读模型适配成 Selector Facets；格式化（沿用 SIGLA-745 系展示门）；JSX | 分类与筛选规则 |

### 2. `@sigla/market-selector` 不依赖任何 context

包内定义端口，也就是 Selector Facets 记录：`kind`、`assetClass`、`subClass`、`quote`、`outcomeCategory`、`isFavorite`、`isPreLaunch`、`isStrict`、`searchTerms`，以及 BigNumber 排序指标（缺失值显式表示）。两壳负责适配（依赖倒置）。依赖只到 `@sigla/shared-kernel`。

理由：`packages/*` 至今没有任何包 import `contexts/*`，`@sigla/widgets` 也是靠 props 注入。开「packages → contexts」这条依赖方向，会让横向包沦为全局 `Market` 聚合点。ADR-0024 / 0025 否决了这种做法，这里维持。

### 3. 资产类别由 annotation 推导，名单只剩 Crypto 子类

HIP-3 category 投影顺序：

1. `trim().toLowerCase()`；
2. 别名表：`stock` → `stocks`；
3. 值落在 `stocks | indices | commodities | fx | preipo` → TradFi 对应子类；
4. 值为 `crypto` → Crypto；（tab 归属已被 [ADR-0143](./0143-strict-mode-mirrors-hl-official-curation.md) 取代：HIP-3 不进 Crypto tab）
5. 其余 → 无类别，只进 All 和搜索。

validator 主 dex 的 perp 一律归 Crypto（它们没有 annotation）。Crypto 子类（AI / DeFi / Gaming / L1 / L2 / Meme）照抄官方名单，标注抄取日期，全仓只此一处。deployer 标注语义存疑时不人工纠正（如 ETF 被标成 stocks）。

### 4. 可发现 Perp Dex 取代手抄 DEX 名单

定义：至少有 1 个 live 资产按 §3 归入 Crypto 或 TradFi 的 HIP-3 dex，外加恒在的 validator 主 dex。

- 可发现 dex 的**全部** live 资产进选择器，其余 dex 不进选择器。
- asset ctx 取数集合 = 可发现 dex 集合，请求数由数据自然限定：mainnet 约 4 个 HIP-3 dex，testnet 的测试 dex 被挡在外面。
- 不变量：选择器里不存在没有行情的行。
- 删除 `HIP3_DEXES` / `ASSET_CTX_DEXES` / `TRADFI_CATEGORIES` / `expandTradfiCategories`，以及按 mainnet / testnet 区别对待 HIP-3 的 strict 逻辑（后半已被 [ADR-0143](./0143-strict-mode-mirrors-hl-official-curation.md) 取代）。

### 5. 格式化归壳

新包只输出 BigNumber 和缺失标记。ADR-0110 §3 的「金融计算与格式化留在纯投影」，收窄为：金融计算留在纯投影（BigNumber），格式化在壳内完成。两壳的数字密度与缩写规则本来就不同。

## 后果

- web 选择器、mobile picker sheet、mobile Markets 屏、mobile 首页预览四个消费点共用一套语义。两壳里的 `marketCategories.ts` / `marketDiscovery.ts` 以及 mobile 的 `selectMarketRows` / `homeMarketPreview` 自定义筛选全部删除。
- `@sigla/trade-settings` 失去 market-selector 模块。新包需要在 ADR-0102 的 packages 名单和 arch 闸白名单里登记。
- 与官方前端不再逐字对拍（tab 集合已分叉）。「对齐官方名单」只保留在 Crypto 子类这一处。
- deployer 写入异常 category 的风险由别名表 + 白名单吸收。新拼写变体只追加到别名表。
- `contexts/perps/CONTEXT.md` 的「永续市场选择器」条目改为「Perp 资产类别」与「可发现 Perp Dex」两个术语。跨产品选择器按该条目原本预留的路径实现：由壳组合各 context 发布的 facet。
