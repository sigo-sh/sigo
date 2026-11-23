# 强平价 Rounding 规则变更设计

**日期**：2026-05-06
**范围**：全仓 + 逐仓预估强平价（前端显示层）
**状态**：待实现

## 背景

现有规则（LONG=FLOOR / SHORT=CEIL）给用户展示比实际更宽松的强平价：

- 多仓：显示值低于实际触发价 → 用户以为有更多缓冲 → 被强平时感到意外
- 空仓：显示值高于实际触发价 → 同理

导致两个问题：用户客诉（意外强平）+ 平台风险（用户未及时补仓）。

## 变更目标

将取整方向改为**保守估计**（对用户和平台双赢）：

| 方向 | 新规则 | 语义 |
|---|---|---|
| 多仓（LONG） | **CEIL** | 显示值 ≥ 实际触发价，用户预警更早 |
| 空仓（SHORT） | **FLOOR** | 显示值 ≤ 实际触发价，用户预警更早 |

## 设计

### §1 领域规则函数（单一真相源）

**位置**：`packages/trade-core/src/domain/calculators/liquidationCalculator.ts`（追加导出）

```ts
/**
 * 强平价取整方向：多仓 CEIL / 空仓 FLOOR
 * 保守估计——用户看到的强平价总是比实际触发价更靠近当前市价，
 * 促使用户提前补仓或减仓，降低平台强平风险和用户客诉。
 */
export function liqPriceRoundMode(side: 'LONG' | 'SHORT'): 'ceil' | 'floor' {
  return side === 'LONG' ? 'ceil' : 'floor';
}
```

同时从 `packages/trade-core/src/domain/index.ts` re-export。

### §2 改动文件清单

**`packages/trade-core/src/domain/calculators/liquidationCalculator.ts`**

共 4 处 rounding 需要翻转，追加导出 `liqPriceRoundMode`，更新注释：

| 位置 | 函数 | 当前 | 改后 |
|---|---|---|---|
| `calculateLiquidatePriceInternal` LONG 分支（~line 214） | 内部核心公式 | `ROUND_FLOOR` | `ROUND_CEIL` |
| `calculateLiquidatePriceInternal` SHORT 分支（~line 219） | 内部核心公式 | `ROUND_CEIL` | `ROUND_FLOOR` |
| `calculateLiquidationPrice` LONG 边界钳制（line 380） | 多档位遍历：强平仓位价值超出当前档上限时钳制到档位边界 | `ROUND_FLOOR` | `ROUND_CEIL` |
| `calculateLiquidationPrice` SHORT 边界钳制（line 424） | 多档位遍历：强平仓位价值低于当前档下限时钳制到档位边界 | `ROUND_CEIL` | `ROUND_FLOOR` |

**`apps/web/src/modules/perpetuals/hooks/useLiqPrice.ts`**

- 逐仓路径（line 124）：`const roundMode = position.side === "LONG" ? "floor" : "ceil"` → `liqPriceRoundMode(position.side as 'LONG' | 'SHORT')`
- 新增 import：`import { liqPriceRoundMode } from "@sigla/trade-core/domain"`

**`apps/web/src/modules/perpetuals/hooks/useIsolatedLiqPrice.ts`**

- line 204：`const roundMode = side === "LONG" ? "floor" : "ceil"` → `liqPriceRoundMode(side)`
- `side` 已是 `'LONG' | 'SHORT'` 类型（Hook 内部映射），无需类型断言
- 新增 import：同上

**`apps/web/src/modules/perpetuals/hooks/useIsolatedMargin.ts`**

- line 120：`const liqRoundMode = side === "LONG" ? "floor" : "ceil"` → `const liqRoundMode = liqPriceRoundMode(side)`
- 新增 import：同上

**`apps/web/src/modules/perpetuals/components/position/dialogs/DialogAdjustMargin.tsx`**

- line 131：`const roundMode = position.side === "LONG" ? "floor" : "ceil"` → `liqPriceRoundMode(position.side as 'LONG' | 'SHORT')`
- 新增 import：同上

### §3 Facts 更新（配套义务）

| 文件 | 变更内容 |
|---|---|
| `packages/facts-perpetuals/facts/liquidation-price.mdx` | frontmatter `output.constraints` 改为 LONG CEIL / SHORT FLOOR；正文「取整方向：多仓 FLOOR、空仓 CEIL」注释也要翻转 |
| `packages/facts-perpetuals/facts/isolated-margin.mdx` | estimatedLiqPrice 小节末尾新增 rounding 规则说明段落 |
| `packages/facts-perpetuals/facts/liquidation-price.test.ts` | 更新 examples 期望输出（方向翻转后数值变化） |
| `packages/facts-perpetuals/facts/isolated-margin.test.ts` | 同上 |

改完运行：
```bash
pnpm -F @sigla/facts-toolkit run facts check --repo-root . --deep
```

### §4 边界（不动项）

| 位置 | 原因 |
|---|---|
| `calculateWorstClosePrice` 内的 FLOOR/CEIL（共 4 处，lines 275/287/297/309） | 独立公式（最差平仓价），与强平价规则无关，语义不同 |
| 全仓 `useLiqPrice.ts:171` `formatPriceFormatted(liqPrice)` 无 roundMode | 全仓已在 calculator 层完成取整，此处仅加千分位，不二次取整 |
| `formatPriceFormatted` 内部默认 roundingMode | SymbolEntity 格式化层，不承载业务规则 |
| 后端 `positionAsset.liquidatePrice` | 后端独立改动，不在本次范围 |

## 实现顺序

1. `liquidationCalculator.ts`：改 BigNumber 常量 + 追加 `liqPriceRoundMode` 导出
2. `domain/index.ts`：re-export `liqPriceRoundMode`
3. 3 个 UI 文件：import + 替换 roundMode 字面量
4. Facts MDX 更新
5. Facts test 更新
6. `facts check --deep` 验证通过
