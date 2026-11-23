---
status: accepted
date: 2026-10-04
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Outcome 浏览分类由客户端派生，判据逐条对齐官方前端

Status: accepted（2026-10-04，SIGLA-971）

## 背景

Outcomes 浏览页（`/[locale]/outcomes`）原先按 `Crypto (15m) · Crypto (1d) · Economics · Sports` 分类，判据是 wire description 的 keyword（`sport` / `competition` / `institution`）加问题名正则兜底。2026-10-04 用 mainnet `outcomeMeta` 实跑：204 张卡里 110 张落进 Other——全部 `xyz:` Tradfi 市场、模板系加密价格市场、公司 IPO 市场都没被认出来。根因之一是 standalone outcome 用人类化后的名字判分类，模板市场全掉到最后的兜底分支。

协议事实：

- HL 文档没有任何 outcome 分类定义，`outcomeMeta` 的 outcome / question 上也没有分类字段（<https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets>）。
- 模板市场的 wire `name` 是 `template:<id>`；`{"type": "outcomeTemplates"}` 返回全部模板（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/hip-4-deployer-actions>）。文档没有描述模板 description 的结构，但 mainnet 上每个顶层模板的 description 都以 `metadata=category:<c>|subCategory:…|semanticRestriction:…` 结尾，`c ∈ {price, economics, sports, culture, technology}`。
- `perpCategories` 返回 perp coin → 类别（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perp-categories>）。

官方前端的分类函数（SIGLA-970 spike，`.scratch/outcomes-hl-parity/FINDINGS.md` §4，`bundle-excerpts/category.js.txt`）：

1. 取渲染后 description 的 `metadata=` 段。模板市场的这一段来自模板 description；非模板市场来自自身 wire description。
2. `category = price` → 看 `perp` keyword：主 dex perp（无 `<dex>:` 前缀）→ crypto；HIP-3 perp 查 `perpCategories`，`crypto` → crypto，`stocks / indices / commodities / fx / preipo` → tradfi，其余 → others。
3. `category = economics` → economics；`category = sports` → sports。
4. 展示名命中 `/\b(cpi|fed)\b/i` → economics。
5. Recurring → crypto。
6. 其余（含 `culture` / `technology`）→ others。

tab 顺序 `All · Crypto · Economics · Tradfi · Sports`，All 下分组 crypto → economics → tradfi → sports → others。

## 决策

1. **`OutcomeCategory` 固定五值 `crypto | economics | tradfi | sports | other`**，删除 `crypto-15m` / `crypto-1d`。`period` 仍是市场属性，不参与分类。domain 只发布 key，文案由壳经 i18n 映射。
2. **判据逐条照搬官方前端（上面 1–6）**，实现为 `domain/outcomeCategory.ts` 的 `resolveOutcomeCategory`，只吃 wire 原始 `name` / `description`，外加模板类别表与 `perpCategories`。正则只用官方那一条 `\b(cpi|fed)\b`，对展示名跑（与官方一致）；删掉旧的宽正则（`inflation|interest|rate|gdp|jobs|payrolls`）和 `sport` / `competition` / `institution` keyword 启发式。
3. **`OutcomeInfoRepository` 在同一快照里多读两份输入**：`outcomeTemplates`（SDK 0.33 无具名方法，借 InfoClient 自身 transport 发裸请求，同一条并发去重 / 429 背压）与 `perpCategories`。两份都只影响分组：读失败降级为空表，Recurring 仍归 crypto，其余归 other，不让整页失败。
4. **Other 没有 tab**，只在 All 下成组；tab 与分组标题不带计数。

## 考虑过的替代

- **父票原案：price 模板「perp 带 dex 前缀就算 Tradfi」，economics / sports 靠 wire keyword 与模板 id 判**。零额外请求，但和官方结果不一致：`perpCategories` 里已经有 `flx:BTC` 等 dex 上的 crypto 标的（官方归 crypto），还有 `rates` 等五类以外的类别（官方归 others）；新模板要等 Sigla 改代码才能归类。spike 已证明官方读的是模板 metadata，按官方实现即可同时得到「判据单一来源」与「新模板零改动」。否决。
- **保留 `metadata=category` 之外的 keyword 启发式作兜底**：官方没有，会让 Sigla 与官方分组不同。否决。
- **问题名宽正则**：误判率高（`rate` / `jobs` 等词出现在体育、文化标题里），官方只用 `cpi|fed`。否决。

## 后果

- 2026-10-04 mainnet 夹具全量 204 张卡：crypto 67 / economics 10 / tradfi 40 / sports 87 / other 0，Crypto 与 Sports 计数和官方页实测一致。
- 浏览数据多两个 `/info` 请求（`outcomeTemplates` 约 53 KB、`perpCategories` 约 5 KB），与 `outcomeMeta` 并行。
- **这是对官方客户端行为的观察，不是协议不变量。** 官方改版时以 bundle 复核（FINDINGS 记有 bundle 文件名），只改 `resolveOutcomeCategory` 一处。已知与官方同步保留的怪癖：`perpCategories` 的类别是大小写敏感比较，wire 上的 `FX`（大写）与 `stock`（单数）当前都归 other。若官方修正，跟随修正。
- 仓储测试改用 mainnet 录制夹具（`contexts/outcome/src/infrastructure/__fixtures__/`）覆盖每种模板与 venue 的分类。
