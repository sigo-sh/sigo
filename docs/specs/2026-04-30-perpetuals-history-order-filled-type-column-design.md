# 合约持仓区历史订单新增「成交类型」列

## 背景

投资组合页（`/portfolio/perpetuals`）的历史订单表格有「成交类型」列，显示订单成交原因（交易 / 强制平仓 / 自动减仓），但合约持仓区（`/perpetuals/:symbol`）底部的历史订单 tab 缺少该列。用户在两个页面之间切换时信息不一致。

## 目标

在合约持仓区历史订单的全部 4 个二级 tab 中补充「成交类型」列，与投资组合页保持一致。

## 设计决策

### 覆盖 tab 范围

全部 4 个二级 tab：市价&限价单、条件单、止盈/止损、移动止盈止损。

理由：强制平仓和自动减仓由系统生成市价单触发，任意订单类型均可能出现，全部 tab 展示才能保证信息完整性。

### 列位置

紧跟「交易类型」列之后，与投资组合页列顺序对齐：

```
合约 / 类型 / 交易类型 / 成交类型 / 均价/价格 / 成交/总数量 / 价值 / ...
```

### 列渲染逻辑

与投资组合页相同，使用 `HistoricalOrder` 实体已有属性：

```tsx
const filledTypeColumn: RenderItem<HistoricalOrder> = {
  id: "filledType",
  i18nKey: "filledType",
  name: t("filledType"),
  render: (item: HistoricalOrder, key: string | number) => (
    <td key={key}>
      <span>
        {t(
          item.isLiquidate
            ? "exitByLiquidation"
            : item.isDeleverage
              ? "exitByADL"
              : "exitByTrade",
        )}
      </span>
    </td>
  ),
};
```

`<span>` 作为样式钩子保留，便于后续对"强制平仓"等值添加颜色。

### 字段来源

- `item.isLiquidate` — `HistoricalOrder` 实体 getter，对应 `raw.isLiquidate`
- `item.isDeleverage` — `HistoricalOrder` 实体 getter，对应 `raw.isDeleverage`（优先使用实体 getter，不用 `item.raw.isDeleverage`）

### i18n

所有 key 已存在于全部语言包，无需新增：

| Key | zh-CN |
|-----|-------|
| `filledType` | 成交类型 |
| `exitByTrade` | 交易 |
| `exitByLiquidation` | 强制平仓 |
| `exitByADL` | 自动减仓 |

## 改动范围

**仅修改一个文件**：

`apps/web/src/modules/perpetuals/components/position/hooks/columns/useHistoricalOrderColumns.tsx`

1. 在列定义区新增 `filledTypeColumn`
2. 在 4 个 tab 的列数组中，`sideColumn` 后插入 `filledTypeColumn`：
   - `marketLimitColumns`
   - `conditionalColumns`
   - `tpSlColumns`
   - `trailingStopColumns`

不涉及 i18n 文件、类型定义、Cell 组件或其他任何文件。
