---
status: accepted
date: 2026-06-19
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0162-outcome-slug-matches-official-client
codified_in: []
---

# Outcome URL 用人类可读 slug + `@sigla/outcome` 持 slug 的 active store

## Status

accepted（2026-06-19，`/grill-with-docs` 会话产出）

**部分 superseded（2026-10-04）**：§1 URL 格式、§2 的 slug 识别与解析由 [ADR-0162](./0162-outcome-slug-matches-official-client.md) 取代（slug 改为与官方客户端逐字一致）；§3 active store 以 slug 为 key 照旧。正文保留为当时的决策记录，不改。

深化 [ADR-0024](./0024-trade-single-coin-namespace-splat-url.md)（ADR-0024 已预留「outcome 落地时按 HL UI 实际市场 slug 形态接」占位）+ [ADR-0025](./0025-classify-market-in-shared-kernel-app-dispatch.md)（outcome active store 对称 perp/spot ADR-0018 同构）。

## 决策

### 1. Outcome URL 格式：人类可读 slug

HL coin `#103950` 的 `#` 是 URL fragment 分隔符，不能直接作路径段。**采用与 HL 官方 UI 一致的 slug 格式**：

```
/trade/{question-name-kebab}-{slot-name-kebab}-yes
```

示例：`/trade/world-cup-saudi-arabia-vs-uruguay-saudi-arabia-yes`

Slug 生成规则（纯函数，`@sigla/outcome` 导出 `outcomeSlug(question, slot)`）：小写、非字母数字替换为 `-`、合并连续 `-`、去首尾 `-`，侧固定为 `yes`。

Slug 识别（`@sigla/outcome` 导出 `isOutcomeSlug(str)`）：`str.endsWith("-yes") && !str.includes("/") && !str.includes(":")`。Perp coin 不含连字符，HIP-3 含 `:`，spot 含 `/`——三类均不误判。

### 2. URL → Coin 解析：universe lookup，由 app 层发起

`classifyMarket` 对 slug 返回 `"perp"`（默认分支，无 `#` 前缀可识别）。`resolveTradeSurface` 在 `classifyMarket` 返回 `"perp"` 后额外调 `isOutcomeSlug` 识别 outcome，返回 `"outcome"` 种类。

Raw coin（`#103950`）的反向解析（`useOutcomeCoinFromSlug`，`@sigla/outcome` 导出）由 outcome trade surface 按需调用——派发阶段不需要 raw coin，surface 层渲染时才需要。这保持 `resolveTradeSurface` 同步。

### 3. Outcome Active Store：slug 为 key，对称 perp/spot

`@sigla/outcome` 发布：
- `selectOutcomeCoin(slug, opts?)`：写入活跃 slug
- `subscribeActiveOutcomeCoin(cb)`：出向订阅（`useTradeUrlSync` 消费）
- `useActiveOutcomeCoin()`：UI 读取

Store 存 slug 而非 raw coin，原因：URL 入向（splat → store）是同步的；slug 已是 `SymbolSelectorTrigger` 和 `rowSelectCoin` 的共同键，行高亮无需额外转换；raw coin 仅 trade surface 渲染时需要，延迟解析更合理（`useOutcomeCoinFromSlug`）。

### 4. SymbolSelector 点击行为：导航到 firstYesCoin 对应 slug

OutcomeQuestion 行点击 → `outcomeSlug(question, question.slots[0])` → navigate。不展开 sub-rows（slots 概率显示在行内子文本）。

## 考虑过的方案

- **URL-encode `#` 为 `%23`（`/trade/%23103950`）**：保持 coin-verbatim 策略，但 URL 完全不可读、分享体验差，与 HL 官方不一致。
- **`/trade/outcome/{slug}` 子路由前缀**：打破单命名空间（ADR-0024），URL 与 HL 不一致。
- **Store 存 raw coin**：inbound 方向需异步 slug→coin 解析，让 URL sync 变异步，且 `SymbolSelectorTrigger` 的行高亮需要额外 coin→slug 转换，复杂度高于收益。
- **无 outcome store，URL 即真值**：与 perp/spot 的 ADR-0018 active store 模式不对称，为后续 outcome trade surface 埋技术债（消费方接入时需重做 sync 逻辑）。
- **SymbolSelector outcome 行展开 sub-rows**：过度复杂，HL 官方 UI 也不展开；slot 切换在 trade surface 内实现。

## Consequences

**`@sigla/outcome` 新增导出：**
- `outcomeSlug(question, slot) → string`
- `isOutcomeSlug(str) → boolean`
- `useOutcomeCoinFromSlug(slug) → { coin: string | undefined, loading: boolean }`
- `selectOutcomeCoin / subscribeActiveOutcomeCoin / useActiveOutcomeCoin`

**`apps/web` 变更：**
- `resolveTradeSurface`：`classifyMarket → "perp"` + `isOutcomeSlug` → 返回 `"outcome"`（不再 throw）
- `useTradeUrlSync`：增 outcome inbound（`selectOutcomeCoin(splat)`）+ outbound（`subscribeActiveOutcomeCoin` → navigate）
- `SymbolSelectorTrigger`：增 `kind: "outcome"`，`currentCoin` 读 `useActiveOutcomeCoin()`，`onSelectCoin` 识别 outcome slug 走 `selectOutcomeCoin`
- `SymbolTable.rowSelectCoin`：outcome 行返回 slug（`outcomeSlug(question, slots[0])`）
- `UnifiedTradeSurface`：增 outcome stub slot（占位 UI，不 throw）
