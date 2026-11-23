---
status: accepted
date: 2026-06-18
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0027 MarketStatCell 落 packages/widgets，perps/spot 各自组装行情头

**状态**: 已接受  
**日期**: 2026-06-18  
**背景**: spot 行情头（`SpotMarketHeaderView`）与 perps 行情头（`MarketHeaderView`）视觉风格不一致，且 spot 缺字段（Market Cap）、高度/class 不对。

---

## 决策

**不合并为一个共享组件**，而是：

1. 将 `MarketStatCell`（label/value/tooltip 双行竖排单元格）提取到 `packages/widgets` 作为共享原语。
2. `features/perps` 和 `features/spot` 各自维护自己的 header 组件，但都使用同一个 `MarketStatCell`。

---

## 理由

**为何不合并为一个组件**：两个 header 的字段集本质上不重叠——

| 字段 | perps | spot |
|---|---|---|
| Last Price（实时 tick 着色）| ✓ | — |
| Mark | ✓ | — |
| Oracle | ✓ | — |
| Open Interest | ✓ | — |
| Funding / Countdown | ✓ | — |
| 24h Change / Volume | ✓ | ✓ |
| Market Cap | — | ✓ |

合并的代价是：共享组件背满可选 props，ViewModel 同时覆盖两套字段；perps-only 字段对 spot 是永远 undefined 的死权重，反之亦然。一个 ViewModel 不能比两套独立组件更清晰地表达这个字段集分叉。

**为何 `packages/widgets` 而非复制 CSS**：两个 context 直接互引是架构铁律禁止的。`widgets` 是「横向产品组件」的专设包，`MarketStatCell` 是跨 context 共用的产品 UI 原语，正好符合其定位。

---

## 影响

- `packages/widgets` 新增 `MarketStatCell` export（`@sigla/widgets`）。
- `features/perps/MarketHeaderView` 移除本地私有 `MarketStatCell` 定义，改 import `@sigla/widgets`。
- `features/spot/SpotMarketHeaderView` 字段对齐 HL 官方（Price / 24h Change / 24h Volume / Market Cap），视觉与 perps 一致（`h-[64px]` + `trade-card`）。
- Contract 地址字段延后（数据链路待调研）。
