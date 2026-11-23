# 逐仓预估强平价 / 风险率改用 entryPriceRaw

## 背景

逐仓持仓在「预估强平价」与「风险率」两列的计算入参 `entryPrice` 当前来自 `Position.entryPrice` getter（`packages/trade-core/src/domain/entities/Position.ts:199-207`）。该 getter 返回的是按 `pricePrecision` 取整后的字符串（多仓 ROUND_CEIL、空仓 ROUND_DOWN），而 PRD §6.1 公式里的「开仓均价」字面定义为 `openValue / openSize`（未取整）。

两者在 `openSize` 不能整除 `openValue` 的仓位（典型如 BTC 加仓后的 1.5、SOL 的 0.3 等分数仓位）下会产生 1 tick 偏差。本地脚本扫描结果（基于 `bignumber.js` 模拟计算器逻辑）显示：

- 在 BTC 多仓 10x 的连续 10 个 `openValue` 输入上，4/10 出现 +0.1（一个 tick）的强平价偏差
- 在 BTC 空仓 10x 上，5/10 出现 -0.1 的偏差
- 偏差方向恒为「保守」（让强平价更接近当前价，更早提示风险）—— 但这并非有意设计，PnL 公式（`wiki/perpetuals/formulas/pnl.md` §二）已经用 `openSize × p − openValue` 避开了同类取整问题，强平价/风险率没跟齐
- ETHUSDC 0.01 ETH 这种整除场景不会触发偏差

PRD §6.1 字面公式以 `openValue / openSize` raw 值为口径。本次改造将前端实现与 PRD 字面对齐，与后端 `positionAsset.liquidatePrice` 字段的对齐由后端独立处理，前端不再以「与后端口径一致」作为设计依据。

### 相关上下文

- 相关代码：
  - `packages/trade-core/src/domain/entities/Position.ts:199-207`（现有 `entryPrice` getter）
  - `packages/trade-core/src/domain/entities/IsolatedMarginCalculator.ts:187-259`（`riskRate` / `estimatedLiqPrice`）
  - `apps/web/src/modules/perpetuals/hooks/useLiqPrice.ts:33-124`
  - `apps/web/src/modules/perpetuals/components/position/components/cells/RiskRateCell.tsx`
  - `apps/web/src/modules/perpetuals/components/position/dialogs/DialogAdjustMargin.tsx`
- 相关 wiki：
  - `wiki/perpetuals/formulas/liquidation-price.md` §1.3（逐仓求解 + 测试覆盖说明）
  - `wiki/perpetuals/formulas/risk-rate.md`
  - `wiki/perpetuals/formulas/pnl.md` §二（已采用 `openSize × p − openValue` 写法的同口径先例）
  - `wiki/perpetuals/concepts/position/position.md`
- 相关 PRD：飞书 `逐仓 - P0` 文档 §6.1「逐仓公式」（block id `VwXzdKKEfoTsXVxSmLRlHnGQgJh`）

---

## 目标 / 非目标

### 目标

1. **修订**现有 `Position.entryPriceRaw` getter（`Position.ts:209-211` 已存在但无守卫、无注释）：增加 `openSize === 0` 守卫，补全 JSDoc，显式标注 `BigNumber` 返回类型
2. 将逐仓**持仓预估强平价**、**持仓风险率**、**调整保证金弹窗（当前 + 调整后）**、**下单预估强平价**四条计算链路的 `entryPrice` 入参切换到 `entryPriceRaw`
3. 修复 `useIsolatedLiqPrice.ts` 加仓 / 减仓分支内部派生 entryPrice 的同构偏差（取整后的 entryPrice 又被乘回 size 当 raw 数据用）
4. 补齐 `IsolatedMarginCalculator.estimatedLiqPrice` / `riskRate` 直接断言单测（消除 wiki `formulas/liquidation-price.md` 顶部「⚠️ 无测试保护」标记）
5. 同步更新 wiki 文件并通过 `lint-docs.py` 校验

### 非目标

1. 不改 `Position.ts:410`（`getUnrealizedPnlRoe` 内部 `margin = entryPrice × size / lev`）—— ROE 口径与 PnL 公式分母对齐，独立评估
2. 不改 `Position.ts:366`（`getBreakEvenPrice` 的 `entryAvgPrice = BigNumber(entryPrice)`）—— 盈亏平衡价是触发价语义，独立评估
3. 不改 `usePositionMargin.ts:59`（初始保证金计算）—— PRD §6.1「初始保证金」有独立 FLOOR 取整规则，独立评估
4. 不改全仓强平价（`Position.getLiquidationPrice` / `liquidationCalculator.calculateLiquidationPrice`）—— 全仓走不同路径，本次未涉及
5. 不改 TPSL 触发价反算（`TPSLOrder.ts` / `TPSLCalculator.ts`）—— 触发价是用户感知值，保留展示精度更直观
6. 不引入 feature flag —— 1 tick 量级，YAGNI
7. 不前置验证后端 `positionAsset.liquidatePrice` 口径 —— 产品需求按 PRD §6.1 字面 raw 实现，后端口径由后端跟齐

---

## 设计

### 1. API：修订 `Position.entryPriceRaw` getter

**文件**：`packages/trade-core/src/domain/entities/Position.ts`

#### 现状（line 209-211，已存在但无守卫）

```ts
get entryPriceRaw() {
  return BigNumber(this.openValue).div(this.openSize);
}
```

`openSize === 0` 时实测返回 `BigNumber(Infinity)`（`bignumber.js` 9.x 不抛错），会污染下游 `estimatedLiqPrice` 等计算路径，需依赖 calculator 层的 `size <= 0` 守卫兜底。

#### 修订后

```ts
/**
 * 未取整开仓均价 = openValue / openSize（带符号同号相除天然得正值）。
 *
 * 用于参与派生计算（强平价 / 风险率 / withdrawableMargin 等），
 * 避免 entryPrice 因 pricePrecision 取整在分数 openSize 场景下引入 ≤ 1 tick 偏差。
 *
 * 展示场景请用 entryPrice / entryPriceFormatted（已按多 CEIL / 空 FLOOR 取到 pricePrecision）。
 *
 * 守卫：openSize === 0 时返回 BigNumber(0)，与 entryPrice 在僵死仓位上的展示行为对齐，
 * 显式守卫避免触发 BigNumber 除零得到 Infinity。
 *
 * 依据 wiki/perpetuals/formulas/liquidation-price.md §1.3 + risk-rate.md §一。
 */
get entryPriceRaw(): BigNumber {
  const os = new BigNumber(this.openSize);
  if (os.isZero()) return new BigNumber(0);
  return new BigNumber(this.openValue).div(os);
}
```

#### 决策表

| 决策点 | 选择 | 理由 |
|---|---|---|
| 返回类型 | 显式 `BigNumber`（原 implicit） | 类型表达力强；避免推断错位 |
| 命名 | 保持 `entryPriceRaw` | 已有命名，无破坏 |
| 守卫 `openSize=0` | **新增** 返回 `BigNumber(0)` | 与 `entryPrice` 在僵死仓位上的展示行为等价，避免 Infinity 污染下游 |
| 是否带符号 | 不带（恒为正） | `openValue / openSize` 同号相除，下游不需 `.abs()` |
| 现有调用方 | grep 实测无非测试消费方依赖「无守卫」行为 | 修订安全 |

### 2. Calculator 入参类型扩展

**文件**：`packages/trade-core/src/domain/entities/IsolatedMarginCalculator.ts`

要让 BigNumber 入参能贯穿整条调用链（含 calculator 内部链路如 `withdrawableMargin → positionMargin`、`riskRate → unrealizedPnl`），必须**同时**扩展接口字段 + 5 个 static 方法的 `entryPrice` positional 入参。

#### 2.1 接口字段扩展

```diff
export interface IsolatedMarginParams {
- entryPrice: string | number;
+ entryPrice: string | number | BigNumber;
  size: string | number;
  leverage: string | number;
  oraclePrice: string | number;
  adjustedMargin: string | number;
  side: "LONG" | "SHORT";
  takerFeeRate: string | number;
  riskTiers: IsolatedRiskTier[];
}
```

#### 2.2 static 方法 positional 入参扩展

| 方法 | 当前 line | 改动 |
|---|---|---|
| `initialMargin(entryPrice, size, leverage, ...)` | 50-51 | `entryPrice: string \| number` → `string \| number \| BigNumber` |
| `positionMargin(entryPrice, size, leverage, adjustedMargin, ...)` | 71-72 | 同上 |
| `unrealizedPnl(entryPrice, oraclePrice, size, side)` | 161-162 | 同上 |
| `marginIncreasedOnLeverageChange(entryPrice, ...)` | 316-317 | 同上 |
| `marginDecreasedOnLeverageChange(entryPrice, ...)` | 342-343 | 同上 |

```diff
- static initialMargin(
-   entryPrice: string | number,
+ static initialMargin(
+   entryPrice: string | number | BigNumber,
    size: string | number,
    leverage: string | number,
    quoteStepDecimals: number = QUOTE_COIN_STEP,
  ): BigNumber {
```

（其余 4 个方法签名按相同方式扩展，方法体内部 `new BigNumber(entryPrice)` / `BigNumber(entryPrice).multipliedBy(...)` 等用法 BigNumber 原生支持，**方法体零改动**。）

#### 决策依据

- BigNumber 构造函数原生接受 BigNumber 实例（直接复用内部数值，零精度损失）。`bignumber.js` 9.x 文档 §Constructor 显式支持 BigNumber 实例入参，复用内部 `c/e/s` 不做字符串往返。
- 联合类型扩展是非破坏性变更：既有传 `string` / `number` 的调用方零改动；既有 `IsolatedMarginCalculator.test.ts` 用例（grep 实测全部用 string 字面量）零改动。
- 类型签名表达「该字段建议传未取整高精度数」，比纯 `string | number` 强语义。

#### 调用链贯穿验证

- `useIsolatedMargin.ts:107` → `IsolatedMarginCalculator.positionMargin(entryPrice, ...)` ：扩展 positionMargin 签名后接受 BigNumber ✓
- `withdrawableMargin` 内部 → 间接调用 `positionMargin` / `unrealizedPnl`：两者签名均扩展 ✓
- `riskRate` / `estimatedLiqPrice` 内部 → 间接调用 `positionMargin` / `unrealizedPnl`：同上 ✓
- 各方法体内部 `new BigNumber(entryPrice)` 路径：BigNumber 原生兼容三种入参 ✓

#### Calculator 方法体零改动

5 个 static 方法的方法体不变，公式逻辑、取整规则、守卫条件全部保持原状。本次扩展仅在**类型签名**层面打开 BigNumber 入口。

### 3. 调用方切换

5 处调用点切换 `entryPrice` 入参 + 1 处加仓分支派生逻辑修复，全部直传 BigNumber，无需 `.toFixed()`：

#### 3.1 持仓预估强平价（`useLiqPrice.ts:95`）

```diff
  const params: IsolatedMarginParams = {
-   entryPrice: position.entryPrice,
+   entryPrice: position.entryPriceRaw,
    size: String(position.size),
    leverage: String(userLeverage),
    ...
  };
```

#### 3.2 持仓风险率（`RiskRateCell.tsx:45`）

```diff
  const params: IsolatedMarginParams = {
-   entryPrice: data.entryPrice,
+   entryPrice: data.entryPriceRaw,
    ...
  };
```

#### 3.3 调整保证金弹窗「调整后」预测（`DialogAdjustMargin.tsx:116`）

```diff
  const params: IsolatedMarginParams = {
-   entryPrice: position.entryPrice,
+   entryPrice: position.entryPriceRaw,
    ...
  };
```

#### 3.4 调整保证金弹窗「当前」展示 + 风险率/可转出聚合（`useIsolatedMargin.ts:77`）

```diff
- const entryPrice = position.entryPrice;
+ const entryPrice = position.entryPriceRaw;
  const size = String(position.size);
  // ... 后续 IsolatedMarginCalculator.positionMargin(entryPrice, ...) /
  //              .riskRate(params) / .estimatedLiqPrice(params) /
  //              .withdrawableMargin(params) 全部受益
```

注意：`IsolatedMarginCalculator.positionMargin(entryPrice, size, leverage, adjustedMargin)`（line 107-112）的入参类型也是 `string | number`，本次类型扩展会自动覆盖（详见 §2）。但 `positionMargin` 内部的 FLOOR 取整规则不变 —— 这一行的"切换"目的是让其他三个 calculator（`riskRate` / `estimatedLiqPrice` / `withdrawableMargin`）拿到 raw entryPrice，positionMargin 拿到 raw 后由其内部规则继续走原 FLOOR 路径，结果不变。

#### 3.5 下单预估强平价 — 加仓 / 减仓分支（`useIsolatedLiqPrice.ts:131,145`）

加仓分支（line 131-136）涉及 entryPrice 的"派生重新计算"，是同构偏差的源头：

```diff
  } else if (isSameDirection) {
    // §6.b.i 加仓
    const existingSize = new BigNumber(currentPosition.openSize).abs();
-   const existingEntry = new BigNumber(currentPosition.entryPrice);
+   const existingEntry = currentPosition.entryPriceRaw;
    size = existingSize.plus(orderSize);
    entryPrice = existingEntry
      .multipliedBy(existingSize)
      .plus(orderPrice.multipliedBy(orderSize))
      .div(size);
    ...
  }
```

减仓分支（line 145）保留既有 entryPrice 不变，但改用 raw：

```diff
  } else if (orderSize.lt(existingSize)) {
    // §6.b.ii 减仓
    size = existingSize.minus(orderSize);
-   entryPrice = new BigNumber(currentPosition.entryPrice);
+   entryPrice = currentPosition.entryPriceRaw;
    ...
  }
```

最终传给 calculator 的 `entryPrice: entryPrice.toFixed()`（line 187）保持不变 —— 这里 BigNumber 已是 raw 精度，`.toFixed()` 不带参数无截断。

#### 不动的消费方（精确化）

| 消费方 | 实际位置 | 用途 | 保留原因 |
|---|---|---|---|
| `Position.entryPriceFormatted` | `Position.ts:213` | 展示字段 | 用户感知值，需 pricePrecision 取整 |
| `getBreakEvenPrice` | `Position.ts:366`（`entryAvgPrice = BigNumber(this.entryPrice)`） | 盈亏平衡价 | 触发价语义，独立评估 |
| `getUnrealizedPnlRoe` | `Position.ts:410`（`margin = BN(entryPrice) × size / lev`） | 未实现盈亏率 | ROE 口径与 PnL 公式分母对齐，独立评估 |
| `usePositionMargin.ts:59` | `IsolatedMarginCalculator.positionMargin(entryPrice, ...)` | 初始保证金 | PRD §6.1 初始保证金有独立 FLOOR 规则，独立评估 |
| `TPSLOrder.ts` / `TPSLCalculator.ts` 多处 | TPSL 链路 | 止盈止损触发价反算 | 触发价是用户感知值，保留展示精度 |
| `pnlCalculator.ts:250` | PnL 计算 | 入参 entryPrice | PnL 实际公式用 `openSize × p − openValue`，不依赖 entryPrice |
| `PositionSelector.tsx`、`PriceWithLiquidationCell.tsx`、持仓历史列等 | 渲染层 | 展示 | 渲染用 |

### 4. `useLiqPrice.ts` 注释改写

```diff
// apps/web/src/modules/perpetuals/hooks/useLiqPrice.ts:117-118
- // PDF《Rounding 规则》：多仓强平价 FLOOR tickSize、空仓强平价 CEILING tickSize
- // 与后端 `positionAsset.liquidatePrice` 保持口径一致，避免持仓列与后端末位漂移
+ // PDF《Rounding 规则》：多仓强平价 FLOOR tickSize、空仓强平价 CEILING tickSize
+ // 入参 entryPrice 使用 position.entryPriceRaw（openValue / openSize，未取整），
+ // 依据 PRD §6.1 字面公式：避免分数 openSize 仓位下 entryPrice 取整引入 ≤ 1 tick 偏差。
+ //
+ // 历史遗留：后端 positionAsset.liquidatePrice 当前仍走 entryPrice 取整口径，
+ // 在 ~50% 不整除仓位上会与前端展示差 1 tick。后端后续将独立跟齐 PRD，
+ // 在此期间持仓列以本公式为准（差异是预期，非误差源）。
```

### 5. 边界处理（守卫层级）

新加的 `entryPriceRaw` 不引入新边界路径，所有异常场景已被三层守卫覆盖：

| 层 | 位置 | 处理边界 | 出错时返回 |
|---|---|---|---|
| L1 Entity | `Position.entryPriceRaw` | `openSize === 0`（僵死仓位） | `BigNumber(0)` |
| L2 Calculator | `IsolatedMarginCalculator.estimatedLiqPrice` | `size ≤ 0` / `leverage ≤ 0` / `LONG rate ≥ 1` / 结果 NaN/非有限/≤ 0 | `BigNumber(0)` |
| L2 Calculator | `IsolatedMarginCalculator.maintenanceMargin` | `riskTiers.length === 0` | 零三元组 |
| L2 Calculator | `IsolatedMarginCalculator.riskRate` | 分母 `posMargin + pnl ≤ 0`（资不抵债） | `maintMargin > 0 ? 1 : 0` |
| L3 UI Hook | `useLiqPrice` / `useIsolatedMargin` | `!position` / `!oraclePrice` / `!userLeverage` / 结果 ≤ 0 | `DEFAULT_TXT` 或 `"0"` |

#### 行为等价性证明（旧 `entryPrice` vs 新 `entryPriceRaw`）

僵死仓位 `openSize = 0` 是两者行为差异的唯一可能点：

| 路径 | 旧 | 新 |
|---|---|---|
| Position 取值 | `BigNumber(ov).div(0).toFixed()` → `"Infinity"` | 显式守卫 → `BigNumber(0)` |
| Calculator 收到 | `new BigNumber("Infinity")` → `Infinity` | `new BigNumber(0)` → 0 |
| `size` 同时为 0 | L2 `s.lte(0)` 守卫先触发 → 返回 0 | 同左 |
| 最终展示 | `DEFAULT_TXT` | `DEFAULT_TXT` |

→ 行为等价，新方案路径更稳。

### 6. 测试覆盖

#### 测试矩阵

| 文件 | 用例 | 覆盖目的 |
|---|---|---|
| `tests/Position.test.ts` | `entryPriceRaw` 多仓整除（`ov=50000, os=1`） | 与 entryPrice 一致路径 |
| 同上 | `entryPriceRaw` 多仓不整除（`ov=76000, os=1.5`） | 核心：断言 raw `50666.666...` ≠ entryPrice `50666.7` |
| 同上 | `entryPriceRaw` 空仓（`ov=-23.155, os=-0.01`） | 同号相除恒为正 |
| 同上 | `entryPriceRaw` 守卫（`os=0`） | 返回 `BigNumber(0)`，不抛异常 |
| 同上 | `entryPriceRaw` 守卫（`os=0` 且 `ov=0`） | 返回 `BigNumber(0)` |
| `tests/IsolatedMarginCalculator.test.ts` | `estimatedLiqPrice` 多仓单档（wiki §二 示例 3：`50000/1/10x` → `45226.130...`） | 公式正确性 baseline |
| 同上 | `estimatedLiqPrice` 空仓单档 | 空仓分支 baseline |
| 同上 | **raw vs 取整 多仓差异**（`ov=76001, os=1.5, 多 10x`，BigNumber 直传） | 核心：断言新口径恢复 raw 精度 |
| 同上 | **raw vs 取整 空仓差异**（`ov=-76000, os=-1.5, 空 10x`，本地脚本扫描显示 -0.1 偏差） | 核心：空仓侧也覆盖差异断言 |
| 同上 | `estimatedLiqPrice` 跨档（mmRate 阶梯 + quickCalcAmount > 0） | 多档遍历正确 |
| 同上 | `estimatedLiqPrice` 边界：`rate >= 1`（LONG） | 返回 0 |
| 同上 | `estimatedLiqPrice` 边界：`size <= 0` / `leverage <= 0` | 返回 0 |
| 同上 | `estimatedLiqPrice` 边界：空 riskTiers | 返回 0 |
| 同上 | `riskRate` 多/空基本路径 | 公式正确性 baseline |
| 同上 | **`riskRate` raw vs 取整 差异场景**（构造踩 tick 边界的 BTC 多/空案例） | 核心：断言风险率链路也受益于 raw |
| 同上 | `riskRate` 资不抵债（`posMargin + pnl <= 0`） | `maintMargin > 0 ? 1 : 0` |
| 同上 | `riskRate` 空 riskTiers | 返回 0 |
| 同上 | API 类型联合接受 `string \| number \| BigNumber` 三种入参 entryPrice 等价输出 | 类型扩展不破坏既有 string 入参 |
| 同上 | `withdrawableMargin` smoke test（BigNumber 入参不报错，与 string 入参等价） | 类型扩展对未切换链路也兼容 |

#### `useIsolatedLiqPrice` 加仓分支验证（不补 hook 单测）

加仓分支保持原 `existingEntry × existingSize` 加权均价写法（最小改动），仅把 `existingEntry` 从 `entryPrice`（取整后）改为 `entryPriceRaw`（未取整）。改动语义：

- 多仓 / 空仓**均**用 raw 正值 entryPrice × `existingSize`（`Position.size` 取绝对值）做加权均价 —— 与原代码方向一致，仅消除 entryPrice 取整偏差
- 多仓场景下，`entryPriceRaw × existingSize === existingOpenValue`（同号相除 × 绝对值 = 原值），新写法等价于「openValue 累加再除以总 size」更简洁的语义

不补 hook 层单测，但要求 PR description 附**手算 worked example**（BTC pricePrecision = 2，多仓加仓）：

- 输入：`existingOpenValue = 76000, existingSize = 1.5, orderSize = 0.5, orderPrice = 52000`
- 旧逻辑：`existingEntry = 50666.67`（pricePrecision=2 CEIL） → `(50666.67 × 1.5 + 26000) / 2 = (76000.005 + 26000) / 2 = 51000.0025`
- 新逻辑：`existingEntry = 50666.666...` → `(76000 + 26000) / 2 = 51000`
- 加权均价偏差：`0.0025`，在最终强平价上经公式系数（`1 - 1/lev` 或 `1 + 1/lev`）/ `(1 ± rate)` 放大/缩小后 ≤ 1 tick

#### 不补的层

- **Hook / Component 层不补单测**（`useLiqPrice` / `RiskRateCell` / `DialogAdjustMargin` / `useIsolatedMargin` / `useIsolatedLiqPrice`）—— 数据装配层，calculator 单测覆盖到位即可
- **E2E 不补** —— 1 tick 漂移用 E2E 验证成本太高，calculator 数值断言更精准

#### 数据来源

- 公式正确性 baseline 数据：引用 `wiki/perpetuals/formulas/liquidation-price.md` §二 示例 3，保证 wiki worked example 与单测互锚
- raw vs 取整差异场景：来自本地脚本扫描结果（如 BTC 多仓 10x `ov=76001/76004/76007/76009`、空仓 10x `ov=-76000/-76003/-76006/-76009` 等差异样本）
- 跨档场景：使用 `wiki/perpetuals/formulas/maintenance-margin-ratio.md` 的速算额示例

#### 现有测试回归（audit）

grep `apps/web/**/*.test.ts` 与 `packages/trade-core/src/tests/*.test.ts` 中的 `entryPrice:` 字面量：

- 既有用例几乎全部使用整除值（如 `entryPrice: "30000"`、`"50000"`、`"2300"`），新类型联合 `string | number | BigNumber` 仍接受 string 入参，零改动
- 实现 PR 中需逐个用例核对 entryPrice 是否「恰好整除」，若否则重算预期值。规格阶段已经 grep 但未逐个手算，作为实现 PR 的 step 1 任务列入

#### 实现 PR 的 audit 检查

- [ ] 跑 `pnpm test -F @sigla/trade-core` 确认 0 失败用例
- [ ] grep 既有 `IsolatedMarginCalculator.test.ts` 中 `entryPrice:` 字面量，列出所有 entryPrice + size 组合
- [ ] 标记其中 `openValue / openSize` 不整除的用例（如有）
- [ ] 重算这些用例的预期 `liqPrice` / `riskRate`

### 7. Wiki 同步

| 文件 | 行范围 | 改动 |
|---|---|---|
| `wiki/perpetuals/concepts/position/position.md` | line 36 字段表 `entryPrice` 行 | 描述改为「展示字段（多 CEIL / 空 FLOOR 取到 pricePrecision）」，新增 `entryPriceRaw` 行：「未取整高精度版本，参与派生计算（强平价 / 风险率 / withdrawableMargin）」 |
| 同上 | line 49 「Position 僵死」段 | 增补：「`entryPriceRaw` 显式守卫 openSize=0 返回 BigNumber(0)，避免下游 Infinity 污染」 |
| 同上 | line 88-103 worked example §1（加仓后的 entryPrice） | 在最终结果 `50666.67` 之外加一行 raw 对照：「raw entryPrice = `50666.666...`，参与派生计算时使用此值」 |
| 同上 | line 300 术语回流段 `entryPrice` 条目 | 同字段表同步：分展示 / 计算两条目 |
| `wiki/perpetuals/formulas/liquidation-price.md` | §1.3 公式段（line ~80-105 之间） | 公式中的 `entryPrice` 标注为「= `Position.entryPriceRaw`，依据 PRD §6.1 字面：避免 entryPrice 取整在分数 openSize 下引入 ≤ 1 tick 偏差」 |
| 同上 | 顶部「测试覆盖」段（line 14） | 移除 `IsolatedMarginCalculator.estimatedLiqPrice` 的 ⚠️ 无测试保护标记，改为 ✅ 已覆盖（含 raw 一致性、跨档、全部边界守卫） |
| 同上 | §1.7 变量表（line ~169-185 之间） | `entryPrice` 行的「代码字段」从 `Position.entryPrice` 改为 `Position.entryPriceRaw` |
| 同上 | §四反查表（line ~298-307 之间） | 调用入口路径扩展：`useLiqPrice.ts:95` / `RiskRateCell.tsx:45` / `DialogAdjustMargin.tsx:116` / **`useIsolatedMargin.ts:77`** / **`useIsolatedLiqPrice.ts:131,145`** |
| 同上 | §假设/待验证段（line ~322-326 之间） | 移除 `IsolatedMarginCalculator.estimatedLiqPrice` 无测试保护的 ⚠️ 标记 |
| `wiki/perpetuals/formulas/risk-rate.md` | 公式段（line ~30-55 之间） | 公式中 `entryPrice` 同步标注为 `Position.entryPriceRaw`；测试覆盖段更新（移除无测试保护标记） |
| `wiki/perpetuals/glossary.md` | 「Entry Price」条目（grep 实际位置） | 改为分展示 / 计算两条交叉引用：展示用 `entryPrice`（取整 string）/ 计算用 `entryPriceRaw`（raw BigNumber） |

> 注：上表的精确行号在实现 PR 时按当前代码状态再核对一次（lint-docs.py 会捕获 file:line 漂移）。规格层面给出的是 "line 36 附近 / §1.3" 等定位锚点。

#### Lint 校验

```bash
python3 .claude/skills/generating-module-knowledge-base/scripts/lint-docs.py
```

退出码非 0 = 修改无效。常见失败：broken-links（行号漂移）、orphan（未索引）、code-drift（wiki 引用与代码不符）。

#### 不动的 wiki

- `wiki/perpetuals/formulas/pnl.md` —— 本来就用 raw 写法，无需更新
- `wiki/perpetuals/concepts/account/collateral.md`、`flows/` 系列 —— 不涉及该改动
- 全仓强平价相关段落（liquidation-price.md §1.2 / §二 示例 1&2）—— 全仓走不同链路

---

## 落地步骤

| 步骤 | commit type | 文件 | 备注 |
|---|---|---|---|
| 1 | `fix(trade-core)` | `Position.ts:209-211` 修订 `entryPriceRaw` getter（加守卫 + JSDoc + 显式返回类型） | 独立可 review |
| 2 | `feat(trade-core)` | `IsolatedMarginCalculator.ts` 扩展 `IsolatedMarginParams.entryPrice` 类型 | 非破坏性扩展 |
| 3 | `fix(perpetuals)` | 5 个调用点切换 + `useIsolatedLiqPrice.ts` 加仓/减仓分支派生逻辑修复 + `useLiqPrice.ts` 注释改写 | UI 行为变更落点 |
| 4 | `test(trade-core)` | `Position.test.ts` + `IsolatedMarginCalculator.test.ts` 新增用例 | 与代码改动同 PR |
| 5 | `docs(wiki)` | wiki 文件同步（4+ 处改动） | lint pass |

**单 PR 合并**，commit 拆分便于 reviewer 分段看。

---

## 验证

### PR 自检清单

```bash
# 1. trade-core 单元测试（含新增用例）
pnpm test -F @sigla/trade-core

# 2. web 应用类型检查
pnpm check-types

# 3. web 应用单元测试
pnpm test -F web

# 4. wiki lint
python3 .claude/skills/generating-module-knowledge-base/scripts/lint-docs.py
```

### 人工验证（PR description 附截图）

找一个 `openSize` 不整除的真实持仓做对比（避开 ETH 0.01 这种整除案例）：

- 截图改前：`liqPriceFormatted` + `RiskRateCell` 数值
- 截图改后：同一仓位的对应数值
- 备注：差 1 tick 是预期；与后端 `positionAsset.liquidatePrice` 字段从对齐 → 1 tick 漂移，作为后端待跟齐的提醒（不阻塞合并）

---

## 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 后端 `positionAsset.liquidatePrice` 仍走取整 entryPrice 口径 | 持仓列前端值与后端字段在 ~50% 仓位差 1 tick | PR description 附前后端差异截图；推动后端独立跟齐；`useLiqPrice.ts` 新注释明确「历史遗留 + 前端以本公式为准」 |
| 既有 `IsolatedMarginCalculator.test.ts` 用例的 entryPrice 是不整除值 | 单测可能因新口径变化而失败 | 实现 PR 第一步 grep audit；标记非整除用例并重算预期值（grep 实测既有用例几乎全为整除值，预计无影响） |
| `useIsolatedLiqPrice` 加仓分支派生 entryPrice 改用 raw 后，下单预估强平价数值有变化 | 用户在加仓场景下看到的"预估强平价"可能与上一版有 ≤ 1 tick 差异 | 这是预期变更，与切换主旨一致；PR description 说明并附 worked example |
| `usePositionMargin.ts:59`（初始保证金）仍用 `entryPrice` 取整后值 | `positionMargin` 内部值与 `entryPriceRaw × size / lev` 微差 | 本次不动，PRD §6.1 初始保证金有 FLOOR 规则；单独评估列入下一轮 |
| `Position.ts:366`（`getBreakEvenPrice`）/ `Position.ts:410`（`getUnrealizedPnlRoe`）仍用 `entryPrice` | 盈亏平衡价 / 未实现盈亏率与新口径不一致 | 这两个属于不同语义簇（触发价 / ROE），独立评估，本次保持原行为 |
| Wiki lint 失败（行号漂移） | 阻塞合并 | 提交前必跑 `lint-docs.py`；行号变化处主动修订 |
| `bignumber.js` 在 `IsolatedMarginParams.entryPrice` 联合类型扩展后内部行为变化 | 既有 string 入参链路异常 | 测试矩阵已增加「三种入参等价输出」断言；`bignumber.js` 9.x 文档 §Constructor 显式支持 BigNumber 实例入参，复用内部 `c/e/s` 不做字符串往返 |

---

## 不在范围

1. 全仓强平价 / 风险率（`Position.getLiquidationPrice` / `liquidationCalculator.ts`）
2. `usePositionMargin.ts:59` → `IsolatedMarginCalculator.positionMargin` 初始保证金链路
3. `Position.ts:366` `getBreakEvenPrice` 盈亏平衡价（触发价语义）
4. `Position.ts:410` `getUnrealizedPnlRoe` 未实现盈亏率（ROE 分母 margin 计算）
5. TPSL 触发价反算（`TPSLOrder.ts` / `TPSLCalculator.ts`）
6. 后端 `positionAsset.liquidatePrice` / `positionAsset.riskRate` 字段口径调整
7. Feature flag / 灰度发布机制
8. CSV 导出列结构调整
