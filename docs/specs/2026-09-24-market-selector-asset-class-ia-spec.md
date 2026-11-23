# 交易对选择器：资产类别主导的分类改版

状态：方案已确认；ADR-0143 的 Strict 修订实现未开始（SIGLA-859～862）。架构以 [ADR-0142](../adr/0142-market-selector-package-and-asset-class-facets.md) 为准；Strict 模式、Crypto tab 口径与搜索范围以 [ADR-0143](../adr/0143-strict-mode-mirrors-hl-official-curation.md) 为准（2026-09-24 修订，[SIGLA-857](https://linear.app/forsigner/issue/SIGLA-857)）。

决策来源是 wayfinder map [交易对选择器分类方案（资产类别主导）](https://linear.app/forsigner/issue/SIGLA-836)，各条的一等出处是对应子票的 resolution comment。本文把它们汇成一份实现规格。原型：[选择器新分类原型](https://claude.ai/artifact/H5KZnMrH7VVkV9dxJH7hra)（私有画布，示例数据）。

适用范围：web 交易对选择器、mobile picker sheet、mobile Markets 屏、mobile 首页行情预览。Polymarket（`contexts/prediction`）不进选择器（ADR-0065）。

## 1. 分类

### 1.1 一级 tab（顺序固定）

| key | en | zh-CN | 成员 |
|---|---|---|---|
| `favorites` | ★ Favorites | 自选 | 收藏的 Perps（含 HIP-3）+ Spot + Outcome |
| `all` | All | 全部 | Perps + Spot，不含 Outcome；受 Strict 约束（§7） |
| `crypto` | Crypto | 加密 | 主 DEX 上资产类别为 `crypto` 的 perp（不含 HIP-3） |
| `tradfi` | TradFi | 传统金融 | 资产类别为 `tradfi` 的 perp |
| `spot` | Spot | 现货 | 全部 spot；受 Strict 约束（§7） |
| `outcome` | Outcome | 预测市场 | 全部 outcome |

- 取消原来的 `perps` / `hip-3` / `trending` / `preLaunch` 四个 tab。
- 一个市场在类别 tab（Crypto / TradFi / Spot / Outcome）里只出现一次；All 和 Favorites 是跨类别的聚合视图。
- Crypto / TradFi 只放 perp，spot 不按资产类别再分。
- 没有 tab 能收留的资产只出现在 All 和搜索里：HIP-3 类别未知的（例如 `para:10Y`），以及 HIP-3 的 crypto 类资产（例如 `para:BTCD`，官方 Crypto 无 HIP-3，ADR-0143）。

### 1.2 二级子类

没有市场的子类不渲染（不显示成禁用态）。

| 一级 | 子类 | 来源 |
|---|---|---|
| Crypto | All / AI / DeFi / Gaming / L1 / L2 / Meme | 照抄官方名单，标抄取日期；补齐 `PONS`→DeFi、`USELESS`→Meme；只统计主 DEX 永续 |
| TradFi | All / Stocks / Indices / Commodities / FX / Pre-IPO | HL annotation 归一化（§2）；Pre-IPO 子类顶部加一行说明，文案按部署方文档写 |
| Spot | All / 按计价币（USDC / USDT / USDH…） | 从数据派生 |
| Outcome | All / outcome `categoryKey`（缺失归 Other） | outcome context |

## 2. 资产类别与收录（perps domain）

**资产类别推导**：
- validator 主 dex 的 perp → `crypto`，子类查名单。
- HIP-3 perp 按以下顺序处理 annotation category：
  1. `trim().toLowerCase()`；
  2. 别名表（`stock`→`stocks`）；
  3. 值落在 `stocks | indices | commodities | fx | preipo` → TradFi 对应子类；
  4. 值为 `crypto` → Crypto（仅资产类别；HIP-3 不进 Crypto tab，见 §1.1）；
  5. 其余 → 无类别。
- deployer 的标注语义存疑时不人工纠正。

**可发现 Perp Dex**：validator 主 dex，加上至少有 1 个 live 资产落入 Crypto 或 TradFi 的 HIP-3 dex。
- 这些 dex 的全部 live 资产都进选择器，并拉取 asset ctx；其余 dex 不进、不拉。
- 不变量：选择器里没有无行情的行。

**Pre-launch**：沿用 `isPreLaunchMarket`，这类市场留在 Crypto 里，只加徽章。

数据源：`perpCategories` / `perpConciseAnnotations`（[doc](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perp-categories)）。实测数据与覆盖率见 `docs/spikes/hl-asset-categories/FINDINGS.md`（分支 `research/hl-asset-categories`）。

## 3. 行内徽章

| 徽章 | 出现条件 | 说明 |
|---|---|---|
| 杠杆 `40x` | perp | |
| dex（`xyz` / `para` …） | HIP-3 perp | hover / 长按显示「由 {dex} 部署的 HIP-3 市场」；不设 dex 筛选 |
| `Pre-launch` | `isPreLaunchMarket` | 醒目样式；风险说明文案**必须引自** HL hyperps 官方文档（<https://hyperliquid.gitbook.io/hyperliquid-docs/trading/hyperps>，实现前核对原文） |
| 市场类型（SPOT / 预测） | 仅混排视图（All / Favorites / 搜索） | 类别 tab 内不重复标 |

## 4. 搜索

- 关键词非空即进入**全局搜索态**：范围是 Perps + Spot + Outcome 经 Strict 过滤后的集合（Strict 开时剔除非策展 spot 与 Strict 不可见 perp，Outcome 不受影响），忽略当前 tab。Strict 下搜不到就是空结果，不加提示文案。tab 栏显示「搜索全部 · N 条」；清空后回到原 tab 和原子类。
- 匹配范围：ticker、显示名、annotation keywords、dex 名、spot 全名、outcome 问题文本，大小写不敏感。
- 排序：先按匹配档位（ticker 完全相等 > ticker 前缀匹配 > 其他字段子串匹配），同档按 24h 成交额降序。单列表展示，不按市场类型分段。
- 两壳共用同一个匹配和排序函数。

## 5. 排序预设

- 四个预设：`volume`（默认）/ `gainers` / `losers` / `openInterest`。每个预设是「排序键 + 方向」，在任意 tab 和子类里都能用，只改顺序，不改变列表成员。
- 混排视图（All / Favorites）不提供 `openInterest`，因为没有 OI 列。
- 缺失指标在任何方向下都排在末尾。
- 收藏不在其他 tab 里置顶。
- web：点表头切换预设，「24h 涨跌」表头在 gainers / losers 之间切换。mobile：用排序控件切换。

## 6. 列模板

| 视图 | 列 |
|---|---|
| All / Favorites / 搜索（混排） | Market · Last Price · 24h Change · 24h Volume |
| Crypto / TradFi | Market · Last Price · 24h Change · 8h Funding · 24h Volume · Open Interest |
| Spot | Market · Last Price · 24h Change · 24h Volume · Market Cap |
| Outcome | Market · Chance · 24h Volume · Open Interest · Expiry（读模型没有到期字段就省略这一列） |

- 混排视图里的 Outcome 行：Last Price 格显示领先项的概率，24h Change 显示 `—`。
- Outcome 多选项：单元格显示 `SF 78% · ARI 22%`，超过 2 个选项时追加 `+N`；二元市场显示 Yes 的概率。领先项和前 N 项的派生归 outcome `domain/calculators/`。
- TradFi 不显示交易时段 / 休市状态：HIP-3 规范没有这个概念（[doc](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals)），没有权威源。
- **mobile 两行式**：左上是名称 + 徽章，左下是次指标（默认成交额，预设为 OI 时换成 OI）；右上是价格（Outcome 显示概率），右下是 24h 涨跌。不做横向滚动的表格。

## 7. 收藏、Strict、默认 tab

- **Favorites tab**：常驻，带计数。空状态文案明确说「还没有收藏」，并指引点 ☆；不预置任何收藏。两壳统一可收藏 Perps + Spot + Outcome（mobile 的 Outcome 行补上可选中、可收藏）。收藏存储不变（各 context 的本地 store，ADR-0093）。
- **Strict**（全局策展模式，ADR-0143，镜像 HL 官方）：一个全局布尔，默认开，跨 tab 共享同一个值。
  - 开关只在 **All** 与 **Spot** 两个 tab 露出；Crypto / TradFi / Outcome / Favorites 不露开关，也不受约束。
  - 开时隐藏非策展市场：spot 看 **Strict Market**（base token 在官方白名单内，spot context）；perp 看 **Strict 可见永续市场**（perps context 谓词，判据见 [`contexts/perps/CONTEXT.md`](../../contexts/perps/CONTEXT.md) 与 ADR-0143 决策 2）。
  - 全局搜索遵守 Strict（§4）。
  - 选择器包只读 facets 上的布尔，不认识市场事实（见 [`packages/market-selector/CONTEXT.md`](../../packages/market-selector/CONTEXT.md) **Selector Facets**）。
- **默认 tab**：按设备记住一级 tab、各一级下的子类、排序预设、Strict 开关；首次打开为 All + `volume`。

## 8. 持久化

- 只用一个 key：`sigla.market-selector.v1`，值为 JSON `{ version: 1, mainTab, subTabs: {crypto, tradfi, spot, outcome}, sortPreset, strict }`。读入时做 schema 归一化，不合法就回到首次默认。
- `strict` 由 `spotStrict` 原地改名，version 不变、不写迁移：旧存量读不到 `strict` 时按个别字段非法处理，回到默认（开）。老用户切过的 All 会回到 Strict 一次（ADR-0143）。
- 旧值不做映射。首次加载时对 7 个旧 key 执行一次 `removeItem`：`hl-market-selector-v3`、`hyperliquid.spot_strict_mode`、`hyperliquid.{quote,crypto,tradfi,hip3,predict}_selector.tab`。
- 清理函数单独放一个文件，上线满一个版本周期后删除（有 follow-up 票跟踪）。
- 偏好全局共享，不按网络隔离。

## 9. 入口

- **web**：交易页选择器（Popover）。在交易页任意位置按 `⌘K` / `Ctrl+K` 打开选择器并聚焦搜索，与现有 `useSymbolKeyboardNav` 的快捷键体系合并。
- **mobile**：picker sheet 和 Markets 屏是**同一个列表组件**，只有两处参数不同：
  - 容器：sheet 85% vs 整屏；
  - 选中后的动作：原地切换市场 vs 进入详情。

  两处共享同一份偏好。
- **mobile 首页预览**保留五档：Favorites / 成交额最高 / TradFi / 涨幅最大 / 跌幅最大，每档取前 5 个。「查看全部」跳到 Markets 屏，并带上对应的 tab 和预设。
- 不做全站命令面板，也不做 web 独立 Markets 页。

## 10. 架构落点（ADR-0142）

| 落点 | 内容 |
|---|---|
| `contexts/perps/src/domain/` | Perp 资产类别值对象与推导、别名表、Crypto 子类名单、可发现 Perp Dex 谓词、Strict 可见永续市场谓词（ADR-0143） |
| `contexts/perps/src/infrastructure/` | ctx 取数集合改为可发现 dex；删除手抄 DEX 名单 |
| `contexts/outcome/src/domain/calculators/` | 多选项领先项 / 前 N 派生 |
| `packages/market-selector/` | Selector Facets 端口；tab 归属、子类派生、Strict、搜索、排序预设、列模板语义；偏好 schema + store + 旧 key 清理（从 `@sigla/trade-settings` 迁入）。只依赖 `@sigla/shared-kernel` |
| `apps/web/src/pages/trade/market-selector/` | 适配器 + 格式化 + JSX；删除 `marketCategories.ts` 和旧的 `discovery/` 实现 |
| `apps/mobile/src/` | 统一的市场列表组件 + 适配器；删除 `platform/market-picker/marketCategories.ts` / `marketDiscovery.ts`、`selectMarketRows`、`homeMarketPreview` 里的自定义筛选 |

**文档**：
- ADR-0110 §5、ADR-0107 的两节已标注被 0142 部分取代；`contexts/perps/CONTEXT.md` 的术语已更新。
- ADR-0142 §3 第 4 步（tab 归属）与 §4「删除 HIP-3 strict 逻辑」已标注被 ADR-0143 部分取代；market-selector / perps / spot 三份 `CONTEXT.md` 的 **Strict 模式** / **Strict 可见永续市场** / **Strict Market** 互链。
- 新包要登记进 ADR-0102 的 packages 名单和 arch 闸白名单。

## 11. 验收

- 两壳在同一份 fixture 上：tab 成员、子类可见性、搜索结果顺序、排序结果**逐项一致**。契约测试写在 `@sigla/market-selector`，两壳适配器各自带接口测试。
- mainnet 实测：所有可发现 dex 的 live 资产都有行情；TradFi 各子类的成员与 annotation 归一化结果一致；非可发现 dex 不发任何 ctx 请求。
- 预算：asset ctx 请求数 = 可发现 dex 数（mainnet 约 5，含主 dex）。
- 金融值全程 BigNumber（铁律 3）；UI 层没有派生计算（「派生归读模型」）。
- `pnpm react-doctor --scope changed` 不掉分。
- Pre-launch 与 Pre-IPO 文案附官方文档 URL；新增文案走 i18n，zh-TW 手工填写，不跑 `i18n:seed-zh-tw`。
