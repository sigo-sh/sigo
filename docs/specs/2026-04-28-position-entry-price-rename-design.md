# Position.entryPrice 类型简化与 entryPriceRaw 重命名

## 背景

上一个 PR（commit `b5f51b122..025c53165`）为修复分数 `openSize` 仓位的 1 tick 偏差，新增了 `Position.entryPriceRaw` getter（`BigNumber`，未取整），与原有 `Position.entryPrice`（`string`，按 `pricePrecision` 取整）形成「展示 vs 计算」的双轨表述。

这种双轨表述带来命名认知负担：
- 字段表 / 术语表 / wiki 都要分两条说明
- 调用方需要在「展示用 entryPrice」与「计算用 entryPriceRaw」之间做判断
- TPSL 链路 / 部分调用方目前仍用取整后的 entryPrice 参与计算（潜在 1 tick 偏差仍存在）

本次重构目标：把 `entryPriceRaw` 改名为 `entryPrice`，删除原 `entryPrice`（取整 string）的 getter，让 `Position.entryPrice` 类型从 `string` 升级为 `BigNumber`，统一整个 `entryPrice` 链路的精度口径。展示场景统一改用已存在的 `Position.entryPriceFormatted`（取整 string）。

### 相关上下文

- 相关代码：
  - `packages/trade-core/src/domain/entities/Position.ts:199-227`（当前的 `entryPrice` / `entryPriceRaw` / `entryPriceFormatted`）
  - `packages/trade-core/src/domain/entities/TPSLOrder/TPSLOrder.ts:31,201`（`TPSLOrderContext.entryPrice: number`）
  - `packages/trade-core/src/domain/services/TPSLCalculator.ts:16`（入参 `entryPrice: string | number`）
  - `apps/web/src/modules/perpetuals/hooks/useLiqPrice.ts:95`（已用 entryPriceRaw）
  - `apps/web/src/modules/perpetuals/components/position/dialogs/DialogTPSL/types.ts:8`（`entryPrice: number`）
  - `apps/web/src/modules/perpetuals/components/position/dialogs/DialogTPSL/hooks/utils.ts:34`（`ResetContext.entryPrice: string`）
- 相关 wiki：
  - `wiki/perpetuals/concepts/position/position.md`
  - `wiki/perpetuals/formulas/liquidation-price.md`
  - `wiki/perpetuals/formulas/risk-rate.md`
  - `wiki/perpetuals/glossary.md`
- 上一 PR：commit 范围 `b5f51b122..025c53165`（已推送）

---

## 目标 / 非目标

### 目标

1. 删除 `Position.entryPrice` 旧 getter（按 `pricePrecision` 取整的 `string`）
2. 把 `Position.entryPriceRaw` 改名为 `Position.entryPrice`，类型保留为 `BigNumber`
3. 适配所有 `Position` 实体上的真实调用方（trade-core 内部 + apps/web 大约 20 处）
4. TPSL 链路（`TPSLOrder` / `TPSLOrderContext` / `TPSLCalculator` / `DialogTPSL/types` / `ResetContext`）`entryPrice` 类型同步升级为 `BigNumber`
5. 同步更新 4 个 wiki 文件移除 entryPriceRaw 双轨表述
6. 全部测试通过 + `pnpm check-types` 通过 + `lint-docs.py` 通过

### 非目标

1. 不改 `PositionTransaction.entryPrice` getter（`PositionTransaction.ts:249`）—— 独立实体，自有取整逻辑
2. 不改 `PositionTerm.entryPrice` getter（`PositionTerm.ts:134`）—— 独立实体，自有取整逻辑
3. 不强化 `useTableColumnsV2.tsx` / `useTableColumns.tsx` 中 `item: any` 弱类型路径（运行时 BigNumber 隐式转换兼容，独立项评估）
4. 不动 `OrderLineService.ts` / `useGenLineListMap.tsx` / `line-formatters.ts`（订单/订单线数据 entryPrice 来自后端字段）
5. 不动 `usePositionHistoryColumns.tsx` / `usePortfolioPositionHistoryColumns.tsx`（item 是 PositionTerm）
6. 不动现货 `spotData.entryPrice` / `DialogShare/index.tsx:192`（现货数据流独立）
7. 不扩展 `TPSLValidationService` 入参 `oraclePrice/indexPrice/lastPrice` 类型为 BigNumber（本次用 `.toNumber()` 在边界转换；service 入参类型升级是独立项）
8. 不动 `usePositionMargin.ts:59` 行为（上 PR 已明确「非目标」；本次类型从 string 升级为 BigNumber，但 calculator 已扩展接受 BigNumber，行为不变）

---

## 设计

### 1. Position.ts API 改动

**文件**：`packages/trade-core/src/domain/entities/Position.ts`

#### 删除旧 entryPrice（line 199-207）

```ts
// 删除整个 getter
get entryPrice() {
  const avgEntryPrice = BigNumber(this.openValue)
    .div(this.openSize)
    .toFixed(
      this.symbol.pricePrecision,
      this.isLong ? BigNumber.ROUND_CEIL : BigNumber.ROUND_DOWN,
    );
  return avgEntryPrice;
}
```

#### 改名 entryPriceRaw → entryPrice（保留守卫与 JSDoc）

```diff
- get entryPriceRaw(): BigNumber {
+ get entryPrice(): BigNumber {
    const os = new BigNumber(this.openSize);
    if (os.isZero()) return new BigNumber(0);
    return new BigNumber(this.openValue).div(os);
  }
```

JSDoc 同步调整（删除「展示用 entryPrice / 计算用 entryPriceRaw」的双轨表述）：

```ts
/**
 * 开仓均价 = openValue / openSize（带符号同号相除天然得正值，未取整）。
 *
 * 用于参与派生计算（强平价 / 风险率 / withdrawableMargin / TPSL 等）。
 *
 * 展示场景请用 entryPriceFormatted（按 pricePrecision 取整为 string）。
 *
 * 守卫：openSize === 0 时返回 BigNumber(0)，避免触发 BigNumber 除零得到 Infinity。
 *
 * 依据 wiki/perpetuals/formulas/liquidation-price.md §1.3 + risk-rate.md §一。
 */
```

#### entryPriceFormatted（line 228-231）保留不动

```ts
get entryPriceFormatted() {
  const round = this.isLong ? "ceil" : "floor";
  return this.symbol.formatPriceFormatted(this.entryPrice, round);
}
```

`Symbol.formatPriceFormatted` 入参类型已是 `string | number | BigNumber`（`Symbol.ts:290-292`），原生兼容。round 方向保留不动（多仓 ceil / 空仓 floor，与原 `entryPrice` getter 取整方向一致）。

#### Position 内部自调用 2 处简化

```diff
// line 382 getBreakEvenPrice
- const entryAvgPrice = BigNumber(this.entryPrice);
+ const entryAvgPrice = this.entryPrice;  // 已是 BigNumber

// line 426 getUnrealizedPnlRoe
- const margin = BigNumber(this.entryPrice).multipliedBy(this.size).div(safeLeverage).abs();
+ const margin = this.entryPrice.multipliedBy(this.size).div(safeLeverage).abs();
```

### 2. trade-core 内部影响

#### 2.1 PositionTransaction.ts / PositionTerm.ts（不动）

它们各自有 `entryPrice` getter（自己取整为 string），与 Position 解耦。

#### 2.2 TPSLCalculator.ts 入参类型扩展

```diff
// TPSLCalculator.ts:16
- entryPrice: string | number;
+ entryPrice: string | number | BigNumber;
```

方法体零改动（`new BigNumber(entryPrice).multipliedBy(...)` 兼容 BigNumber 入参，与上 PR 的 `IsolatedMarginCalculator` 模式一致）。

#### 2.2a PositionCalculationService.ts 入参类型扩展

`TPSLOrder.ts` 内部 `this.entryPrice` 传给 `PositionCalculationService` 的 5 个方法（line 36/72/107/139/173）。这些方法当前 `entryPrice: string | number`，必须扩展为 `string | number | BigNumber`：

```diff
// PositionCalculationService.ts: calculateTpPriceFromRatio (line 36)
// PositionCalculationService.ts: calculateSlPriceFromRatio (line 72)
// PositionCalculationService.ts: calculateRatioFromPrice (line 107)
// PositionCalculationService.ts: calculatePnLAmountFromPrice (line 139)
// PositionCalculationService.ts: calculatePriceFromPnLAmount (line 173)
- entryPrice: string | number;
+ entryPrice: string | number | BigNumber;
```

方法体零改动：内部 `String(entryPrice)` / `new BigNumber(entryPrice)` 已天然兼容 BigNumber 入参（BigNumber 的 `.toString()` / 构造函数都接受 BigNumber 实例）。

调用点（升级后零改动）：
- `TPSLOrder.ts:356/382/406/429/452/1066`（6 处 `entryPrice: this.entryPrice`）
- `tpslFormReset.ts:64/81`（2 处通过 `context.entryPrice` 调用 `calculateRatioFromPrice` / `calculatePnLAmountFromPrice`）

#### 2.2b TPSLDescriptionService.ts 入参类型扩展

`TPSLOrder.ts:969` 把 `this.entryPrice` 传给 `TPSLDescriptionService.generate()`。该 service 当前 `entryPrice: number`（line 32 + 内部 `calculatePnL` line 160 + `calculatePnLRate` 同样），需要扩展：

```diff
// TPSLDescriptionService.ts:32 (interface)
- entryPrice: number;
+ entryPrice: number | BigNumber;

// TPSLDescriptionService.ts:160 (calculatePnL 私有方法签名)
- entryPrice: number,
+ entryPrice: number | BigNumber,

// TPSLDescriptionService.ts:184 (calculatePnLRate 私有方法签名)
- entryPrice: number,
+ entryPrice: number | BigNumber,

// TPSLDescriptionService.ts:188 (calculatePnLRate 内部比较)
- if (entryPrice <= 0 || ...) return 0;
+ if (new BigNumber(entryPrice).lte(0) || ...) return 0;

// TPSLDescriptionService.ts:92 (generate 内部比较)
- if (!entryPrice || entryPrice <= 0) return null;
+ if (!entryPrice || new BigNumber(entryPrice).lte(0)) return null;
```

方法体其余零改动（内部 `new BigNumber(entryPrice)` 兼容三种入参）。

**统一守卫策略**（响应 N2）：所有 `entryPrice <= 0` 比较运算统一写为 `new BigNumber(entryPrice).lte(0)`，避免 `instanceof BigNumber` 分支判断引入复杂度。BigNumber 9.x 构造函数对 number / BigNumber 入参都是 O(1) 复制，性能开销可忽略。

#### 2.3 TPSLOrderContext 类型升级

```diff
// TPSLOrder.ts:31
- entryPrice: number;
+ entryPrice: BigNumber;
```

#### 2.4 TPSLOrder.ts 内部 17 处 this.entryPrice 适配

```diff
// line 201 getter 返回类型
- get entryPrice(): number {
+ get entryPrice(): BigNumber {
    return this.context.entryPrice;
  }

// line 353/379/403/425/446/961 - 真值检查（6 处）
//   BigNumber 实例永远 truthy（除 null/undefined），原 !this.entryPrice 永远不会短路。
//   语义改变：原本防 null/undefined/空字符串，升级后须补数值检查
- if (!this.entryPrice || !this.leverage) return null;
+ if (!this.entryPrice || this.entryPrice.lte(0) || !this.leverage) return null;

// line 905 - 比较运算
- if (!this.entryPrice || this.entryPrice <= 0) return null;
+ if (!this.entryPrice || this.entryPrice.lte(0)) return null;

// line 916-918 - 传给 TPSLValidationService 的 oraclePrice/indexPrice/lastPrice (number 类型)
- oraclePrice: this.entryPrice,
- indexPrice: this.entryPrice,
- lastPrice: this.entryPrice,
+ oraclePrice: this.entryPrice.toNumber(),
+ indexPrice: this.entryPrice.toNumber(),
+ lastPrice: this.entryPrice.toNumber(),

// line 356/382/406/429/452/1066 - 传给 PositionCalculationService (已扩展接受 BigNumber，§2.2a)
  entryPrice: this.entryPrice,  // 零改动

// line 969 - 传给 TPSLDescriptionService.generate (已扩展接受 BigNumber，§2.2b)
  entryPrice: this.entryPrice,  // 零改动
```

**真值检查语义变化提醒**：

`if (!this.entryPrice)` 在原 `entryPrice: number` 时，`0` 会触发短路；升级为 `BigNumber` 后，`BigNumber(0)` 是 truthy，永远不会短路 —— 必须配合 `.lte(0)` 守卫。这 6 处全部受影响：

| line | 方法 | 处理 |
|---|---|---|
| 353 | `getRatioFromPrice` | 加 `.lte(0)` 守卫 |
| 379 | `getPriceFromRatio` | 加 `.lte(0)` 守卫 |
| 403 | `getPnLFromPrice` | 加 `.lte(0)` 守卫 |
| 425 | `getPriceFromPnL` | 加 `.lte(0)` 守卫 |
| 446 | `estimatedPnL` getter | 加 `.lte(0)` 守卫 |
| 961 | `getDescriptionInfo` | 加 `.lte(0)` 守卫 |

### 3. apps/web 调用方适配（按类别）

| 类别 | 描述 | 处数 | 是否本次改 |
|---|---|---|---|
| A | `entryPriceRaw` → `entryPrice`（5 个调用点） | 5 | ✅ |
| B | 删 `BigNumber()` 包装 | 2-4 | ✅ |
| C | 展示场景改用 `entryPriceFormatted`（PositionSelector + DialogTPSL/index + DialogPositionTPSL） | 3 | ✅ |
| D | 传给已扩展类型的 calculator（零改动） | 2-3 | ⚠️ 视具体函数签名 |
| E | DialogTPSL 链路适配（usePositionTPSLForm） | ~5 | ✅ |
| F | TPSL 类型同步（types.ts / utils.ts / tpslFormReset.ts） | 3 个文件 | ✅ |
| G | `item: any` 弱类型路径（useTableColumnsV2 / useTableColumns 现货） | 8+ | ❌ 运行时兼容，不动 |
| H | spotData / 现货 entryPrice | 2 | ❌ 独立，不动 |
| I | tradingview / 订单线（OrderLineService + line-formatters 是 Position；useGenLineListMap 是订单数据） | 8+ | ❌ 运行时兼容，不动（详见 §3.7） |
| J | PositionTerm 历史列 | 3 | ❌ 独立，不动 |

#### 3.1 类别 A：entryPriceRaw → entryPrice（5 处）

```diff
// useLiqPrice.ts:95
- entryPrice: position.entryPriceRaw,
+ entryPrice: position.entryPrice,

// RiskRateCell.tsx:45
- entryPrice: data.entryPriceRaw,
+ entryPrice: data.entryPrice,

// DialogAdjustMargin.tsx:116
- entryPrice: position.entryPriceRaw,
+ entryPrice: position.entryPrice,

// useIsolatedMargin.ts:77
- const entryPrice = position.entryPriceRaw;
+ const entryPrice = position.entryPrice;

// useIsolatedLiqPrice.ts:131,145
- currentPosition.entryPriceRaw
+ currentPosition.entryPrice
```

#### 3.2 类别 B：删 BigNumber 包装

```diff
// PriceWithLiquidationCell.tsx:23（仅当 data 是 Position 类型）
- BigNumber(data.entryPrice)
+ data.entryPrice  // 已是 BigNumber

// DialogCrossValue.tsx:167,203 - 看具体上下文调整
```

#### 3.3 类别 C：展示场景改用 entryPriceFormatted（3 处）

```diff
// PositionSelector.tsx:134
- {position.symbol.formatPriceFormatted(position.entryPrice)}
+ {position.entryPriceFormatted}

// DialogTPSL/index.tsx:105 (item: Position)
- item.symbol.formatPriceFormatted(entryPrice)
+ item.entryPriceFormatted

// DialogPositionTPSL.tsx:221 (类似)
- item.symbol.formatPriceFormatted(entryPrice)
+ item.entryPriceFormatted
```

注：以上 3 处运行时虽然兼容（`formatPriceFormatted` 接受 BigNumber），但语义上应使用已封装的 `entryPriceFormatted` getter，避免重复 round 方向判断。

#### 3.4 类别 D：传给已扩展类型的 calculator（零改动）

```ts
// usePositionMargin.ts:59
position.entryPrice,  // 类型自动从 string 升级为 BigNumber，calculator 已扩展接受

// PositionSelector.tsx:63 - openPrice 给现货计算器，看下游函数签名
```

#### 3.5 类别 E：DialogTPSL 链路适配

```diff
// usePositionTPSLForm.ts:49
const { symbol, size, side, entryPrice, contractId } = item;  // entryPrice 自动是 BigNumber

// line 178/202
- fixedBasePrice: Number(entryPrice),
+ fixedBasePrice: entryPrice.toNumber(),

// line 297 ResetContext 构造（ResetContext.entryPrice 类型已升级）
const resetContext: ResetContext = {
  entryPrice,  // 直接传 BigNumber
  ...
};

// line 358 类似处理
```

#### 3.6 类别 F：TPSL 类型同步

```diff
// DialogTPSL/types.ts:8
- entryPrice: number;
+ entryPrice: BigNumber;

// DialogTPSL/hooks/utils.ts:34
- entryPrice: string;
+ entryPrice: BigNumber;

// DialogTPSL/hooks/utils.ts:91/107（透传，零改动）
entryPrice: context.entryPrice,

// DialogTPSL/hooks/helpers/tpslFormReset.ts:23
- entryPrice: string | number;
+ entryPrice: BigNumber;
```

#### 3.7 类别 I 详解：tradingview 调用归类修正

| 位置 | item 类型 | 处理 |
|---|---|---|
| `OrderLineService.ts:28` `MovePositionParams.item: Position` | **Position 实体** | line 128/131/139/142 `BigNumber(item.entryPrice)`，运行时兼容（BN 接受 BN 实例），本次不动（属可选清理） |
| `line-formatters.ts:33` `item: Position` | **Position 实体** | line 85 `toPrecisionString(item.entryPrice, ...)` 运行时兼容；本次不动（理想改为 `item.entryPriceFormatted` 但属可选） |
| `useGenLineListMap.tsx:189/241/244/252/255` | **订单/订单线数据**（item 类型独立于 Position） | entryPrice 来自后端订单字段，**完全不受影响** |

**结论**：上 PR 评审误把 OrderLineService / line-formatters 归为「订单数据」实际上 item 是 Position。运行时仍然兼容，本次不强制改写为更优雅形式（属可选清理项）。

### 4. 边界处理

#### 4.1 BigNumber truthy 陷阱

`BigNumber(0)` 仍然是 truthy（JS Object 真值），与原 string `"0"`（也是 truthy）行为一致。但 BigNumber 可能为 NaN 或 Infinity。

修订原则：所有 `if (!this.entryPrice)` 类真值检查保留，但同时增加 `this.entryPrice.lte(0)` 数值守卫，避免 `BigNumber(0)` 通过真值检查后参与下游公式产生 NaN / Infinity。

#### 4.2 隐式 number 转换

在边界处（如 `TPSLValidationService.validate` 的 `oraclePrice/indexPrice/lastPrice` 入参）使用 `.toNumber()` 显式转换，避免依赖 `BigNumber.valueOf()` 的隐式转换。

#### 4.3 弱类型 `any` 路径运行时兼容性

`useTableColumnsV2.tsx:266+` 等路径中 `item: any`，TS 不会报错。运行时：

- `Number(BigNumber)` → 调用 `BigNumber.valueOf()` / `Symbol.toPrimitive`，返回 number（兼容）
- `BigNumber(BigNumber)` → 直接复用内部数值，零精度损失（兼容）
- `<PriceCell data={BigNumber}>` → 取决于组件入参类型；本次不动，由视觉冒烟测试覆盖

### 5. 测试覆盖

#### 5.1 Position.test.ts 用例命名同步

```diff
- it("多仓整除：raw === entryPrice", ...)
+ it("多仓整除：openValue / openSize === entryPrice", ...)

- it("多仓不整除：raw 保留高精度，与 pricePrecision 取整值不同", ...)
+ it("多仓不整除：entryPrice 保留高精度（不再被 pricePrecision 截断）", ...)

// 其余 3 个用例（空仓 / 守卫 ×2）只需把测试文本中 entryPriceRaw 改 entryPrice
```

断言全部保留（数学语义不变）。

#### 5.2 IsolatedMarginCalculator.test.ts raw vs 取整差异用例命名调整

上 PR 任务 4 加的「raw vs 取整 entryPrice 差异」用例（多仓 / 空仓 / riskRate 共 3 个），语义不变（断言「BigNumber raw 入参 vs string 取整入参」差异），仅命名优化：

```diff
- it("多仓 BigNumber 入参产出 raw 精度结果，与 string 取整入参差异方向恒为正且 ≤ 1 tick", ...)
+ it("多仓 BigNumber raw 入参 vs string 取整入参的差异方向 + 量级断言", ...)
```

#### 5.3 TPSL 测试（如有）

- 检查 `TPSLOrder.test.ts` / `TPSLValidationService.test.ts` / `TPSLParamsBuildingService.test.ts` 等是否传 entryPrice
- 若传 number 字面量，改为 `new BigNumber(...)` 实例

#### 5.4 类型联合测试不变

上 PR 加的「string / number / BigNumber 三种入参等价输出」测试保留，仍然有效。

### 6. Wiki 同步

| 文件 | 改动 |
|---|---|
| `wiki/perpetuals/concepts/position/position.md` | 字段表删除 `entryPriceRaw` 行；`entryPrice` 行类型从 `string` 改 `BigNumber`，描述「未取整开仓均价」；Worked example §1 raw 对照说明删除（已是默认）；术语回流双条目合并回单条 |
| `wiki/perpetuals/formulas/liquidation-price.md` | §1.3 公式段「entryPrice = entryPriceRaw」改为「entryPrice = openValue / openSize（未取整 BigNumber）」；§1.7 变量表 `Position.entryPriceRaw` 改回 `Position.entryPrice`；§四反查表更新 |
| `wiki/perpetuals/formulas/risk-rate.md` | 公式段 `entryPriceRaw` 标注改回 `entryPrice` |
| `wiki/perpetuals/glossary.md` | Entry Price 双条目合并回单条 |

跑 `python3 .claude/skills/generating-module-knowledge-base/scripts/lint-docs.py` 必须 PASS。

---

## 落地步骤

| 步骤 | commit type | 文件 | 备注 |
|---|---|---|---|
| 1 | `fix(trade-core)` | `Position.ts`：删旧 entryPrice + 改名 entryPriceRaw → entryPrice + 内部 2 处简化；`Position.test.ts` 用例命名同步 | API 改动核心 |
| 2 | `feat(trade-core)` | `TPSLOrder.ts` 类型 + 17 处适配；`TPSLCalculator.ts` + `PositionCalculationService.ts` (5 个方法) + `TPSLDescriptionService.ts` 入参类型扩展 | TPSL 链路类型升级 |
| 3 | `fix(perpetuals)` | UI 调用方按 A-F 类别适配；DialogTPSL/types.ts + utils.ts + tpslFormReset.ts 类型同步 | UI 行为变更落点 |
| 4 | `test(trade-core)` | calculator + Position 测试用例命名同步；TPSL 测试入参从 number 改 BigNumber（如有） | 测试同步 |
| 5 | `docs(wiki)` | 4 个 wiki 文件同步移除 entryPriceRaw 双轨表述 | wiki + lint pass |

**单 PR 合并**，commit 拆分便于 reviewer 分段看。

---

## 验证

### PR 自检清单

```bash
# 1. trade-core 单元测试
pnpm test -F @sigla/trade-core

# 2. web 类型检查（关键 — TS 编译器是变更的最强保险）
pnpm check-types

# 3. web 单测
pnpm test -F web

# 4. wiki lint
python3 .claude/skills/generating-module-knowledge-base/scripts/lint-docs.py
```

### 视觉冒烟测试（PR description 附截图）

找一个不整除的真实持仓（BTC 1.5 / SOL 0.3 等）：

- 持仓列预估强平价 / 风险率（与上 PR 的 raw 精度等价）
- 调整保证金弹窗（当前 + 调整后）
- 下单预估强平价（加仓 / 减仓）
- TPSL 弹窗（关键：本次 TPSL 链路类型改了，但行为应该等价）
- 持仓历史 / 投资组合页（item: any 路径，确认运行时无回归）

---

## 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| TPSLOrder.ts 真值检查 BigNumber truthy 陷阱 | `if (!this.entryPrice)` 在 BigNumber=0 时不再短路（BigNumber(0) truthy） | 6 处统一加 `this.entryPrice.lte(0)` 数值守卫 |
| `item: any` 弱类型路径运行时漂移 | useTableColumnsV2 / useTableColumns 中 `Number(item.entryPrice)` 隐式调用 BigNumber.valueOf | 视觉冒烟测试覆盖；若有差异，临时 `.toString()` 兜底 |
| TPSL `oraclePrice/indexPrice/lastPrice = entryPrice.toNumber()` 精度损失 | line 916-918 把 BigNumber 截断为 number，与上 PR raw 精度初衷部分冲突 | 短期接受（TPSL 触发价语义本就是 number）；长期评估 TPSLValidationService 入参类型升级 |
| PR 范围大（~30+ 处改动） | review 困难、回归面广 | 5 个 commit 严格拆分；TS 编译器作为强力保险；visual smoke 覆盖 any 路径 |
| Wiki lint 行号漂移 | Position.ts 改名导致 file:line 失效 | 任务 5 步骤先 grep 实际行号再写 |

---

## 不在范围

1. `PositionTransaction.entryPrice` getter 不动（独立实体）
2. `PositionTerm.entryPrice` getter 不动（独立实体）
3. `useTableColumnsV2.tsx` / `useTableColumns.tsx` 中 `item: any` 强类型化（独立重构项）
4. `OrderLineService.ts` / `useGenLineListMap.tsx` / `line-formatters.ts`（订单数据，独立）
5. `usePositionHistoryColumns.tsx` / `usePortfolioPositionHistoryColumns.tsx`（PositionTerm，独立）
6. 现货 `spotData.entryPrice` / `DialogShare/index.tsx:192`（现货数据流，独立）
7. `TPSLValidationService` 入参 `oraclePrice/indexPrice/lastPrice` 类型扩展为 BigNumber（独立项）
8. `usePositionMargin.ts:59` 切换到独立 FLOOR 规则（上 PR 已明确「非目标」）
9. 后端字段 / 接口变更
10. Feature flag / 灰度发布
