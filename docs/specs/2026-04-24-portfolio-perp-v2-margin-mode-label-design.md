# 投资组合合约 V2 表格全仓 / 逐仓标识补齐

## 背景

合约 V2 交易页面（`/zh-CN/perpetuals/:symbol`）持仓区的「当前委托」「历史订单」「持仓历史」三个 tab 在合约列下方已经展示了 `全仓 3x` / `逐仓 3x` 标识，帮助用户快速识别订单的保证金模式。

而投资组合合约 V2 页面（`/zh-CN/portfolio/perpetuals`）的「当前委托」「条件单」「历史订单」「持仓历史」四个 tab 虽然数据源已经是带 `marginMode` 的领域对象，但列渲染里没有接入标识，用户只能看到合约名，无法一眼区分全仓 / 逐仓。

本次任务是**仅在 UI 层**补齐这四个 tab 的全仓 / 逐仓标识，使投资组合与交易页面的信息呈现一致。

### 相关上下文

- 数据源：投资组合四个 hook 均已通过领域工厂产出带 `marginMode` / `leverage` 的领域对象（`Order` / `HistoricalOrder` / `PositionTerm`）。
- 视觉组件：`apps/web/src/modules/perpetuals/components/position/components/cells/MarginModeLabel.tsx` 已经存在，支持 `mode + leverage + withBrackets` 三种入参，`mode` 为 `null` / `undefined` 时不渲染任何内容。
- 列定义：交易页面持仓区走新拆分的 `useActiveOrderColumns` / `useHistoricalOrderColumns` / `PositionHistoryMarketCell`；**投资组合四个 tab 走旧版大一统 hook `useTableColumnsV2.tsx`（1382 行），这正是当前缺失标识的根因**。

---

## 目标 / 非目标

### 目标

1. 在投资组合合约 V2 的四个 tab（当前委托 / 条件单 / 历史订单 / 持仓历史）的「合约」列接入 `MarginModeLabel`，视觉与交易页面一致。
2. 字段缺失场景（后端未下发 `marginMode`）不渲染标签，避免误标为全仓。
3. 改动范围可控，不影响 `useTableColumnsV2.tsx` 的其他消费方（合约 V1、现货、预测、资金历史等）。

### 非目标

1. 不改动数据层、API、领域模型 —— 完全复用既有数据。
2. 不迁移 `useTableColumnsV2.tsx` 到新的按功能拆分的列 hooks —— 不在本次范围内。
3. 不扩展 CSV 导出的列结构 —— 若要独立"保证金模式"列属于二期。
4. 不涉及合约 V1（不支持逐仓）、不涉及投资组合合约 V2 的「持仓」tab（与本次截图诉求无关）。

---

## 设计

### 1. 改造策略（方案 B）

不动现有的 `contract()` / `contractDirection()`，在 `useTableColumnsV2.tsx` 新增两个列函数并在投资组合的四个列定义里做 1:1 替换。这样旧列函数保留给所有其他消费方，本次改动仅集中在五个文件内。

### 2. `useTableColumnsV2.tsx` 新增两个列函数

**文件**：`apps/web/src/modules/perpetuals/hooks/useTableColumnsV2.tsx`

#### 2.1 `contractWithMarginMode()` —— 用于订单类表格

给「当前委托 / 条件单 / 历史订单」三个 tab 使用，对应交易页面 `useActiveOrderColumns` 合约列的样式：合约名一行，下方小字 `全仓 3x` / `逐仓 3x`。

```tsx
const contractWithMarginMode = () => ({
  name: t("market"),
  sticky: true,
  render: (item: any, key: string | number) => {
    const symbolName =
      typeof item.symbol === "object"
        ? item.symbol?.symbol
        : item.symbol || item?.contractName || item.raw?.contractName;

    return (
      <td key={key}>
        <Link to={`/perpetuals/${symbolName}`}>
          <div className="flex flex-col">
            <div className="item-contract leading-4">{symbolName}</div>
            <MarginModeLabel mode={item.marginMode} leverage={item.leverage} />
          </div>
        </Link>
      </td>
    );
  },
});
```

注意：
- `symbolName` 解析逻辑与既有 `contract()` 完全一致，保留对 `item.symbol` 可能为 string / object / raw 多态的兼容，以防止四个列文件数据形态差异。
- `item.marginMode` / `item.leverage` 由领域对象直接暴露，类型为 `MarginMode | undefined` / `string | number`。
- `MarginModeLabel` 内部已对 `mode == null` 返回 `null`，天然满足字段缺失时不渲染。

#### 2.2 `contractDirectionWithMarginMode()` —— 用于持仓历史

给「持仓历史」（`openPnL` tab）使用，对应交易页面 `PositionHistoryMarketCell` 的样式：合约名一行，方向（多 / 空）与 `全仓 3x` / `逐仓 3x` 同一行。

```tsx
const contractDirectionWithMarginMode = () => ({
  name: t("market"),
  sticky: true,
  render: (item: any, key: string | number) => {
    const symbolName =
      typeof item.symbol === "object" ? item.symbol?.symbol : item.symbol || item?.contractName;
    const isLong = BigNumber(item.cumOpenSize).gt(0);

    return (
      <td key={key}>
        <Link
          to={`/perpetuals/${symbolName}`}
          className={"flex flex-col h-10 items-start justify-center"}
          onClick={(e) => {
            if (item.enableDisplay === false) {
              e.preventDefault();
            }
          }}
        >
          <div className="flex items-center gap-2 mb-1">
            <div className="item-contract leading-4 font-semibold">{symbolName}</div>
          </div>
          <div className="inline-flex gap-1 items-center">
            <span
              className={`h-4 leading-4 ${isLong ? "text-(--long)" : "text-(--short)"}`}
            >
              {t(isLong ? "crossLong" : "crossShort")}
            </span>
            <MarginModeLabel mode={item.marginMode} leverage={item.leverage} />
          </div>
        </Link>
      </td>
    );
  },
});
```

注意：
- 完整保留 `contractDirection()` 的 `Link` / `enableDisplay` / `h-10 items-start justify-center` 等布局类名，仅在方向同一行追加 `MarginModeLabel`，确保跟现有行高一致。
- 使用 `inline-flex items-center` 让方向与保证金模式标签在基线上对齐。
- 文案使用 `crossLong` / `crossShort` 的 i18n key，与原 `contractDirection()` 一致（**命名历史遗留**，含义是"多 / 空"，不涉及全仓 / 逐仓，不要混淆）。

### 3. 四个 portfolio 列 hook 的替换

每个文件都需要三处改动：(1) 解构名替换；(2) `list` 数组中的调用点替换；(3) `useMemo` 依赖数组替换。

| 文件 | 原调用 | 新调用 | `useMemo` 依赖数组替换 |
| --- | --- | --- | --- |
| `usePortfolioPerpetualsActiveOrderColumns.tsx` | `contract()` | `contractWithMarginMode()` | `contract` → `contractWithMarginMode` |
| `usePortfolioPerpetualsConditionalColumns.tsx` | `contract()` | `contractWithMarginMode()` | `contract` → `contractWithMarginMode` |
| `usePortfolioPerpetualsHistoricalOrderColumns.tsx` | `contract()` | `contractWithMarginMode()` | `contract` → `contractWithMarginMode` |
| `usePortfolioPerpetualsOpenPNLColumns.tsx` | `contractDirection()` | `contractDirectionWithMarginMode()` | `contractDirection` → `contractDirectionWithMarginMode` |

示例（`usePortfolioPerpetualsActiveOrderColumns.tsx`）：

```diff
   const {
-    contract,
+    contractWithMarginMode,
     price,
     ...
   } = useTableColumnsV2();

   const renderList = useMemo(
     () =>
       (useShortenedDisplay: boolean = true) => {
         const list = [
-          contract(),
+          contractWithMarginMode(),
           price("orderPrice"),
           ...
         ];
         ...
       },
-    [cancelAction, contract, createdTime, filledTotal, goodTil, orderNo, price, tpOSL, tradeType],
+    [cancelAction, contractWithMarginMode, createdTime, filledTotal, goodTil, orderNo, price, tpOSL, tradeType],
   );
```

**务必同步更新依赖数组**，否则会因为 `contract` 被解构但未使用、而 `contractWithMarginMode` 未在依赖里出现，导致 stale closure 风险（实际可能不会触发 bug，但会让 ESLint `react-hooks/exhaustive-deps` 报 warning）。

### 4. 导入

`useTableColumnsV2.tsx` 顶部新增：

```tsx
import { MarginModeLabel } from "@/modules/perpetuals/components/position/components/cells/MarginModeLabel";
```

（文件内已导入 `BigNumber` 和 `Link`，不需要再加。）

---

## 影响面

### 改动的文件

1. `apps/web/src/modules/perpetuals/hooks/useTableColumnsV2.tsx` —— 新增两个列函数 + 一条 import
2. `apps/web/src/modules/portfolio/components/PerpetualsTable/hooks/columns/usePortfolioPerpetualsActiveOrderColumns.tsx`
3. `apps/web/src/modules/portfolio/components/PerpetualsTable/hooks/columns/usePortfolioPerpetualsConditionalColumns.tsx`
4. `apps/web/src/modules/portfolio/components/PerpetualsTable/hooks/columns/usePortfolioPerpetualsHistoricalOrderColumns.tsx`
5. `apps/web/src/modules/portfolio/components/PerpetualsTable/hooks/columns/usePortfolioPerpetualsOpenPNLColumns.tsx`

### 不改动的文件（明确隔离）

- `useTableColumnsV2.tsx` 的 `contract()` / `contractDirection()`：保留给合约 V1、现货、预测、资金历史等复用。
- 交易页面的 `useActiveOrderColumns` / `useHistoricalOrderColumns` / `PositionHistoryMarketCell`：原本就带标识，无需调整。
- `MarginModeLabel.tsx`：直接复用，无修改。
- 领域工厂 / 领域实体：`Order` / `HistoricalOrder` / `PositionTerm` 已暴露 `marginMode` 与 `leverage`。

---

## 边界 / 验证

### `marginMode` 字段缺失

`MarginModeLabel` 内部有守卫：`if (mode == null) return null`。后端未下发 `marginMode` 时，整个标签不渲染；与交易页面的持仓历史行为一致。

### `leverage` 字段兜底（已知视觉噪音，刻意保留）

三个领域对象的 `leverage` getter 行为如下：

| 领域对象 | getter 实现 | 字段全缺失时的值 |
| --- | --- | --- |
| `Order` | `raw.maxLeverage \|\| DEFAULT_MAX_LEVERAGE` | `"20"` |
| `HistoricalOrder` | `raw.maxLeverage` | `undefined` → 标签只显示 `全仓` / `逐仓`，不带数字 |
| `PositionTerm` | `raw.currentLeverage \|\| symbol?.defaultLeverage \|\| "1"` | `"1"` → 标签显示 `全仓 1x` |

这意味着 `Order` 类列永远会显示杠杆（最坏情况显示 `全仓 20x`），`PositionTerm` 列在字段完全缺失时会显示 `全仓 1x` 的视觉噪音。

**决策：本次保持现状，与交易页面行为一致**。
- 交易页面 `PositionHistoryMarketCell` 与 `useHistoricalOrderColumns` 都直接传 `item.leverage`，也存在同样的 `1x` / `20x` 兜底噪音。
- 如果要修，应该改 `PositionTerm.leverage` getter 本身（让它在字段缺失时返回 `undefined`），让所有消费点统一受益。这属于领域层改动，不在本次 UI 补齐任务范围内。
- 提交后如果产品侧对视觉噪音敏感，可独立立一个领域层的小改动单。

### CSV 导出（轻微行为变更，需用户知情）

导出逻辑位于 `apps/web/src/modules/portfolio/components/PerpsTable/DialogExport.tsx:114-119`（投资组合合约 V2 复用此组件），通过 `td.textContent` 读取单元格 DOM 文本：

```ts
[...n.querySelectorAll("td,th")].map((n: any) => n.textContent)
```

接入 `MarginModeLabel` 后，合约列单元格内新增 `<span>全仓 3x</span>` 子节点，`textContent` 会把两段文本无分隔拼接，导出的 CSV 合约列单元格会从 `ETHUSDC` 变成 `ETHUSDC全仓 3x`（或 `ETHUSDC逐仓 3x`）。

**决策：接受此行为变更**。理由：
- 这是 UI 一致性的附带产物，不是 bug；用户能在 CSV 里看出保证金模式信息。
- 若要干净分列，需要新增独立"保证金模式"列 + 扩展 `exportRenderList`，工作量明显超出"补齐标识"的单一职责，属于二期。
- 验证步骤里必须导出一份 CSV 实测观察（见下方验证点 6），若产品侧拒绝合并，立刻转向"独立列"方案。

### 合约 V1 / 持仓 tab

- 合约 V1 页面不支持逐仓，本次不同步改动。
- 投资组合合约 V2 的「持仓」tab（`positions`）不在本次需求范围内。

### 验证点（手工）

1. 切到投资组合 → 合约 V2 → 当前委托：合约列下方应显示 `全仓 Nx` 或 `逐仓 Nx`。
2. 切到条件单 / 历史订单：同上。
3. 切到持仓历史：合约名一行，下一行是 `多/空` + `全仓 Nx` / `逐仓 Nx`。
4. 构造一条 `marginMode` 为 `null` 的 mock 数据（或直接找老历史数据），确认标签整段不渲染、不崩溃、不误标为全仓。
5. 视觉比对：与 `/zh-CN/perpetuals/ETHUSDC` 页面持仓区的对应 tab 对照，行高、字号、颜色一致。
6. **CSV 导出实测**：四个 tab 分别导出 CSV，确认合约列变成 `ETHUSDC全仓 3x` 这样的拼接文本，产品侧可接受再合并；若不可接受，立即转"独立列"方案（超出本次范围，需单独立项）。

---

## 风险

- **低风险**。不改数据层、不改领域模型、不改既有列函数；`MarginModeLabel` 已有单测（`MarginModeLabel.test.ts`）覆盖 leverage 归一化。
- 新列函数与旧列函数并存，旧列仍服务于合约 V1 / 现货 / 预测等表格，隔离清晰。

---

## 附：Tab 名称与代码 key 映射（防止读代码时混淆）

| UI 文案 | Tab key (代码) | 对应文件 |
| --- | --- | --- |
| 当前委托 | `activeOrder` | `ActiveOrders.tsx` |
| 条件单 | `conditional` | `Conditional.tsx` |
| 历史订单 | `tradeHistory` | `TradeHistory.tsx` |
| 持仓历史 | `openPnL` | `OpenPNL.tsx`（注意：文件名是 OpenPNL，UI 展示是"持仓历史"，两边命名不一致） |
