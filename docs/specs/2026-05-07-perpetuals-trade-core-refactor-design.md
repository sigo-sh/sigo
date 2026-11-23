# perpetuals UI ↔ trade-core 分层重构设计

> 日期：2026-05-07
> 范围：把 `apps/web/src/modules/perpetuals/`（v2 永续）中违反 [`docs/architecture/layering.md`](../architecture/layering.md) 边界的业务逻辑迁回 `packages/trade-core/`，**不修改任何业务行为**。
> **明确不在范围内**：`apps/web/src/modules/trade/`（v1 永续，由 `DISABLE_V2` 控制，计划下线，详见 §1.2 / §8.3）。
> 配套：[`docs/architecture/layering.md`](../architecture/layering.md)、[`packages/trade-core/CLAUDE.md`](../../packages/trade-core/CLAUDE.md)、[`apps/web/src/modules/perpetuals/CLAUDE.md`](../../apps/web/src/modules/perpetuals/CLAUDE.md)、`packages/facts-perpetuals/`（详细计数以 `facts_list` 实际返回为准）。

---

## 0 / 摘要

- 越界代码集中在 **仓位 / 保证金 / 强平价 / PnL / 资金费率 / 错误码归一化** 链路，约 14 个 UI 文件 ≈ 35 KB。
- trade-core 已有完整 DDD 分层基础（Application Service / Domain Service / Calculator / Entity / Use Case），重构主要是 **搬运 + 补 Service 入口**，无需重新设计领域模型。
- 5 PR / serialized：**PR-1 特征测试基础设施 → PR-2 严档迁移 → PR-3 中档迁移 → PR-4 大文件拆分（仅 `useCreateOrder.tsx`）→ PR-5 清理 + 文档**。
- 每个 PR 可独立 revert；PR-2 / PR-3 / PR-4 上线之间需观察至少 1 个 funding cycle（≥ 4 小时）才进 PR-5。
- 测试策略：严档先补 **特征测试**（临时套件）+ trade-core 新增 Service / UseCase **永久单测**；fixture 优先用 facts-perpetuals worked examples。
- 重构铁律：**不修改业务逻辑、不删死代码、不修复发现的 latent bug、不动 SPEEDCALC_ENABLED toggle**。

---

## 1 / 目标与非目标

### 1.1 目标

1. 把 perpetuals UI 中"按 layering.md 应属 trade-core"的业务规则（公式 / 校验 / 编排 / 错误归一化）迁回 trade-core。
2. 所有现有数值与字符串输出在重构前后 **byte-identical**（特征测试守门）。
3. 趁机消除 B 类纯计算 wrapper hook（`useFundingRateDisplay` / `useCalculator`）与一个臃肿 hook 文件（`useCreateOrder.tsx` ≈ 492 行 → ≈ 100-120 行）。

### 1.2 非目标

- **不动 `apps/web/src/modules/trade/`（v1 永续 legacy）**。理由：v1 由 `DISABLE_V2` 路由开关控制，是计划下线分支；若一并迁移 trade-core 公共入口需同时兼容两套调用方，污染严档 PR 焦点。PR-3 删除 perpetuals 越界 utils/hooks 之前必须 grep `modules/trade/` 确认零依赖，避免误伤；PR-3 完成后 v1 仍保留旧实现并继续工作（不变）。详见 §8.3 与 §9.4。
- 不引入"View Service"新概念。
- 不强行收敛 deep import（layering.md 明确允许）。
- 不改 facts-perpetuals 任一 fact / invariant 的语义（公式不变 = fact 不变）。
- 不修复发现的 latent bug，仅登记为遗留事项。
- 不引入 ESLint rule 强制 trade-core 不依赖 React（手工守门 + grep 即可）。
- 不引入 Repository 依赖注入（沿用现有 UseCase 内部 `new HttpAccountRepositoryV2()` 模式）；签名能力遵循 V2 系列 UseCase 既有 closure 注入模式（详见 §4.4）。
- 不引入 E2E（Playwright）—— 用手动 smoke 替代，匹配重构 ROI。
- 不动 `useTableColumnsV2.tsx`（用户指示）。
- 不动 `IsolatedMarginCalculator.SPEEDCALC_ENABLED` toggle。

---

## 2 / 5 阶段 / 5 PR 图谱

```
PR-1  特征测试基础设施 + 严档录制              [仅加测试，零业务变更]
  └─ apps/web/src/modules/perpetuals/__tests__/regression/
      ├─ fixtures/   (输入快照：position / ticker / account / collateral / order / metadata)
      ├─ helpers/    (mock store / build context)
      └─ 严档 7 个 *.characterization.test.ts，每个 ≥ 6 case
              │
              ▼  绿灯 → PR-2
PR-2  严档迁移                              [核心风险]
  └─ trade-core 新增 / 扩展：
      ├─ application/services/LiquidationPriceQueryService.ts
      ├─ application/services/IsolatedLiqPriceForOrderService.ts
      ├─ Position.getIsolatedMarginView(...)
      ├─ Position.getPositionMargin(...)
      ├─ Position.getUnrealizedPnlByPriceType(...)
      ├─ AccountRiskService.computeRate(...)
      ├─ SymbolEntity.formatRiskRate(...) + static formatRiskRateStatic(...)
      └─ domain/utils/resolveEffectiveTakerFeeRate.ts
  └─ UI 7 个 hook 改薄 wrapper（仅订阅 store + 调 Service）
  └─ 同一 fixture 双跑（旧 hook + 新 hook）必须 byte-identical
              │
              ▼  绿灯 + ≥ 1 funding cycle 观察 → PR-3
PR-3  中档迁移                              [中等风险]
  └─ trade-core 新增 / 扩展：
      ├─ FundingRate.annualizedRate / FundingRate.toDisplayView
      ├─ domain/utils/OrderDisplayFormatter.ts (搬运)
      ├─ application/use-cases/perpetuals/SetMarginModeUseCase.ts (closure 注入 signTypedData)
      ├─ application/use-cases/perpetuals/AdjustIsolatedMarginUseCase.ts
      ├─ application/use-cases/perpetuals/GetFundingFeesUseCase.ts
      └─ infrastructure/errors/backendErrors.ts
  └─ UI 改造：
      ├─ 删 useFundingRateDisplay / useCalculator（B 类）
      ├─ 删 utils/formatRiskRate / utils/orderDisplayFormatter / hooks/marginErrors
      └─ useMarginMode / useAdjustMargin / useFundingFees 改薄 wrapper
              │
              ▼  绿灯 + ≥ 1 funding cycle 观察 → PR-4
PR-4  大文件拆分（useCreateOrder.tsx）       [低风险，纯结构]
  └─ hooks/createOrder/handlers/ 6 个新文件：
      ├─ buildOrderParams.ts
      ├─ twapEvaluation.ts
      ├─ confirmDispatch.ts
      ├─ executeOrderDispatch.ts
      ├─ successFeedback.ts
      └─ parseCreateOrderError.ts
  └─ useCreateOrder.tsx ≈ 492 行 → ≈ 100-120 行
              │
              ▼  绿灯 + ≥ 1 funding cycle 观察 → PR-5
PR-5  清理 + 文档同步                        [极低风险]
  ├─ 删 PR-1 特征测试套件
  ├─ facts check --deep（含 anchor 漂移修复）
  └─ docs/architecture/layering.md 末尾追加"重构后状态" appendix
```

---

## 3 / 严档详设计（清单一 #1-7，PR-2）

### 3.1 共享设计原则

1. Service / Entity 方法的输出对象 shape **完全 mirror 现有 hook 返回值**——hook 改写时只是 `return service.compute(...)`，调用方零改动。
2. Service 入参全部是 Entity 或 raw，**不接 zustand / React 钩子产物**。
3. `xxxFormatted` 字段（千分位 / 取整 / 占位符）由 Service 计算并返回，避免迁移过程中漏掉细节。
4. 任何不变量必须在 fact mdx 里有 anchor；本次重构不补 fact，但在新代码注释里 `@see fact:<id>` 引用。

### 3.2 共享类型 / `application/dtos/perpetuals.view.dto.ts`

```ts
export interface LiquidationPriceView {
  liqPrice: number | string;
  liqPriceFormatted: string;
}

export interface IsolatedLiqPriceForOrderView {
  liqPrice: string;
  liqPriceFormatted: string;
  isValid: boolean;
}

export interface IsolatedMarginView {
  positionMargin: string;
  positionMarginFormatted: string;
  riskRate: string;
  riskRateFormatted: string;
  estimatedLiqPrice: string;
  estimatedLiqPriceFormatted: string;
  withdrawableMargin: string;
  withdrawableMarginFormatted: string;
  maintenanceMargin: string;
  maxAddable: string;
}

export interface PositionMarginView {
  margin: number;
  marginFormatted: string;
  initialMarginRequirement: string;
}

export interface PositionPnlView {
  unrealizePnl: number;
  unrealizePnlRate: number;
  unrealizePnlFormatted: string;
  unrealizePnlRateFormatted: string;
  priceForPnl: number;
}

export interface FundingRateDisplayView {
  fundingRate: string | number;
  quoteFunding: "+" | "";
  fundingClassName: string;
  annualText: string;
  annualRate: number | null;
  direction: "long_to_short" | "short_to_long";
}
```

### 3.3 #1 `useLiqPrice` → `LiquidationPriceQueryService`

**新建**：`packages/trade-core/src/application/services/LiquidationPriceQueryService.ts`

```ts
export interface LiquidationPriceQueryInput {
  position: Position;
  ticker: Ticker | undefined;
  rawAccount: AccountRaw | undefined;
  rawCollateral: CollateralRaw[];
  rawOrders: OrderRaw[];
  rawWithdraws: WithdrawRaw[];
  rawTransferOuts: TransferOutRaw[];
  rawPositions: PositionRaw[];
  symbolsList: SymbolEntity[];
  tickers: Record<string, Ticker>;
  metadata: IMetadata;
}

export class LiquidationPriceQueryService {
  static compute(input: LiquidationPriceQueryInput): LiquidationPriceView;
}
```

**内部分支顺序**（与现有 hook 完全一致，不允许调整）：

1. `!position` → `{ liqPrice: 0, liqPriceFormatted: DEFAULT_TXT }`
2. `position.isIsolated` → 走"逐仓子流程"
3. `account` 缺失 → `{ liqPrice: 0, liqPriceFormatted: DEFAULT_TXT }`
4. 全仓：组 `TradingContext` → `new AccountRiskService(ctx)` → `calculateCollateralStats` → `position.getLiquidationPrice` → 数值守门 + `symbol.formatPriceFormatted`

**关键不变量（行为冻结）**：

- **takerFeeRate 来源**：逐仓子流程 takerFeeRate 取 `symbol.defaultTakerFeeRate || "0.0005"`，**不走** `account.getEffectiveFeeRate(...)`（与 #3 `useIsolatedMargin` 不同；本 hook 现有实现就是用 symbol 默认值，本次不改）。
- **逐仓输出三态严格区分**（PRD §7）：
  - `!liqPriceBN.isFinite() || isNaN()` → `{ liqPrice: 0, liqPriceFormatted: DEFAULT_TXT }`（异常）
  - `liqPriceBN.lte(0)` → `{ liqPrice: 0, liqPriceFormatted: "0" }`（PRD §7：强平价 ≤ 0 显示 0）
  - 否则走 `formatPriceFormatted` + `liqPriceRoundMode(side)`
- **全仓输出守门**：`liqPriceBN > 0 && liqPriceBN < Number.MAX_SAFE_INTEGER`（用 BigNumber 比较，避免大字符串 `toNumber()` 损失精度）才走 `formatPriceFormatted`，否则 `DEFAULT_TXT`。
- 逐仓"杠杆取用户当前设置的杠杆而非动态实际杠杆"——`fact:liquidationPrice`（PRD §6.b）。
- 逐仓 `entryPrice` 用 `position.entryPriceRaw`（不是已取整的 `entryPrice`）—— 避免分数 openSize 1 tick 偏差。
- 逐仓多仓 CEIL / 空仓 FLOOR，统一走 `liqPriceRoundMode(side)`。

**Hook 重构后形态**：仅订阅 store + 调 Service，约 15 行。

### 3.4 #2 `useIsolatedLiqPrice` → `IsolatedLiqPriceForOrderService`

**新建**：`packages/trade-core/src/application/services/IsolatedLiqPriceForOrderService.ts`

```ts
export interface IsolatedLiqPriceForOrderInput {
  symbol: SymbolEntity;
  currentPosition: Position | undefined;
  isIsolated: boolean;
  userLeverage: number | undefined;  // 与 hook 现状 getMaxLeverage() 返回类型对齐
  orderInput: { side: "BUY" | "SELL"; price: string | number; size: string | number };
}

export class IsolatedLiqPriceForOrderService {
  static compute(input: IsolatedLiqPriceForOrderInput): IsolatedLiqPriceForOrderView;
}

export const ISOLATED_LIQ_PRICE_INVALID: IsolatedLiqPriceForOrderView;
```

**关键不变量**：

- 5 个业务分支 entryPrice / size / side / adjustedMargin / netCheckValue 计算式 **逐字符照搬**，不重命名变量、不重排顺序。
- §2.a / §2.b / §2.c / §2.d 校验顺序不变。
- **风险档"按后端原始顺序遍历，不要按 maxLeverage 升序重排"** —— 现有 hook 注释（L78-79）特别警告：升序重排会把最高档抬到第 0 位，calculator.maintenanceMargin 遍历首档命中错误档位。
- **takerFeeRate 来源**：本 hook 取 `symbolInfo.defaultTakerFeeRate || "0.0005"`，**不走** `account.getEffectiveFeeRate(...)`（与 #1 一致，与 #3 不同）。
- `IsolatedMarginCalculator` `oraclePrice` 入参传 **下单价格**（PRD §6.b.*.3）。
- **输出三态严格区分**（与 #1 一致）：
  - `!result.isFinite() || isNaN()` → `ISOLATED_LIQ_PRICE_INVALID`
  - `result.lte(0)` → `{ liqPrice: "0", liqPriceFormatted: "0", isValid: true }`（PRD §7）
  - 否则 `result.toFixed()` + `formatPriceFormatted(_, liqPriceRoundMode(side))`
- §2.a 守门："数量 ≤ 0 / 价格 ≤ 0 / 非有限数" 三条独立判定，照搬现有 `orderPrice.lte(0) || orderSize.lte(0)` 顺序。

### 3.5 #3 `useIsolatedMargin` → `Position.getIsolatedMarginView`

**Domain Entity 扩展**：`packages/trade-core/src/domain/entities/Position.ts`

```ts
class Position {
  getIsolatedMarginView(input: {
    ticker: Ticker | undefined;
    userLeverage: number | null;
    effectiveTakerFeeRate: string;  // 已经过 fee tier / VIP 折扣（caller 责任）
    balance: string;                // 用作 maxAddable
  }): IsolatedMarginView;
}
```

**为什么放 Entity 而不是 Service**：所有计算都基于这个 position 自身的数据 + ticker，没有跨 Entity 聚合，符合 Entity = "数据 + 行为" 定义。

**关键不变量（资金安全级，不允许漂移）**：

- **takerFeeRate 三级源**（与 #1 / #2 不同！现状 `useIsolatedMargin.ts` L88）：
  ```
  effectiveTakerFeeRate
    = account?.getEffectiveFeeRate(position.contractId, legacyMetadata)?.takerFeeRate    // 含 VIP / fee tier 折扣
   || symbol.defaultTakerFeeRate                                                          // symbol 默认 taker
   || "0.0005";                                                                           // 兜底常量
  ```
  **若退化到 symbol.defaultTakerFeeRate 单级，VIP 用户的 withdrawableMargin 被低估、riskRate 被高估、estimatedLiqPrice 漂移**——见 hook 现状注释。
- 空 riskTier → 返回 emptyResult **但 maxAddable 仍设为 balance**（注释明确的差异化处理）。
- `riskRateFormatted` 走 `symbol.formatRiskRate(...)` 统一路径。
- `estimatedLiqPriceFormatted` 用 `liqPriceRoundMode(side)`。

**配套 helper**：由 hook 调用 `resolveEffectiveTakerFeeRate(...)` 解析后传入 Entity 方法。

```ts
// packages/trade-core/src/domain/utils/resolveEffectiveTakerFeeRate.ts
/**
 * 解析下单/调整保证金链路使用的「有效」taker 费率：
 *   account.getEffectiveFeeRate(contractId).takerFeeRate
 *     -> symbol.defaultTakerFeeRate
 *     -> "0.0005"
 * 三级 fallback。第一级覆盖 VIP / fee tier 折扣。
 *
 * 注意：本 helper 仅用于 #3 (useIsolatedMargin) 链路。
 * #1 (useLiqPrice 全/逐仓) 与 #2 (useIsolatedLiqPrice) 现状均使用 symbol.defaultTakerFeeRate
 * 单级（无 effective rate），本次不改其行为。
 */
export function resolveEffectiveTakerFeeRate(
  account: Account | null,
  contractId: string,
  metadata: IMetadata,
  symbol: SymbolEntity,
): string;
```

**对比表（防止实施时一刀切）**：

| Hook | takerFeeRate 来源 |
|---|---|
| #1 `useLiqPrice` 逐仓子流程 | `symbol.defaultTakerFeeRate \|\| "0.0005"` |
| #2 `useIsolatedLiqPrice` | `symbolInfo.defaultTakerFeeRate \|\| "0.0005"` |
| **#3 `useIsolatedMargin`** | **`account.getEffectiveFeeRate(...).takerFeeRate \|\| symbol.defaultTakerFeeRate \|\| "0.0005"`** |

PR-2 实施时**严禁**以"统一三处来源"名义改动 #1 / #2 的 fee 来源。任何统一动作都属于业务行为变更，超出本次重构铁律。

### 3.6 #4 `usePositionMargin` → `Position.getPositionMargin`

```ts
class Position {
  getPositionMargin(ticker: Ticker | undefined, leverage: number): PositionMarginView;
}
```

**关键不变量**：

- 逐仓：`isolatedInitialMargin + adjustedMargin`，**不重算**（避免与后端 stepSize 漂移）。
- 全仓：`getInitialMarginRequirement(ticker.oraclePrice, leverage)`。
- 缺 ticker / position → 返回 `{ margin: 0, marginFormatted: "0.00", initialMarginRequirement: "0" }`。

### 3.7 #5 `useAccountRiskRate` → `AccountRiskService.computeRate`

```ts
class AccountRiskService {
  static computeRate(input: {
    totalAssets: string | number | BigNumber | null;
    totalMaintenanceMargin: string | number | BigNumber | null;
  }): BigNumber;
}
```

**为什么静态而非 instance**：入参不需要完整 `TradingContext`；与现有 instance methods 并存。

**关键不变量**：

- `totalAssets ≤ 0`：`maintMargin > 0` → 1，否则 0。
- ratio 非有限 → 0。
- 必须 `.abs()`。

### 3.8 #6 `usePositionPnlInfo` → `Position.getUnrealizedPnlByPriceType`

```ts
class Position {
  getUnrealizedPnlByPriceType(input: {
    ticker: Ticker;
    uplPriceType: "lastPrice" | "markPrice" | "estimatedAvgPrice";
    estimatedAvgPrice: number | null;
    leverage: number;  // 必须是 useCrossLeverage(position) 返回值，不是 position.getActualLeverage(...)
  }): PositionPnlView;
}
```

**关键不变量**：

- 选价优先级：选中 type → fallback `lastPrice` → fallback `markPrice` → 最终回到 `lastPrice`。
- `unrealizePnlFormatted` 前缀：`gte(0) ? "+" : ""` + `symbol.formatPnL(...)`。
- `unrealizePnlRateFormatted` 走 `position.getUnrealizedPnlRoeFormatted(...)`。
- **`leverage` 必须由 hook 通过 `useCrossLeverage(position)` 注入**：现有 hook 用的是用户当前设置的杠杆（store 派生），不是动态实际杠杆 `position.getActualLeverage(...)`。PR-2 实施者若用错会让 ROE 漂移。

### 3.9 #7 `utils/formatRiskRate.ts` → `SymbolEntity.formatRiskRate(Static)`

**SymbolEntity 双暴露**：

```ts
class SymbolEntity {
  static formatRiskRateStatic(rate, placeholder?): string;       // 不绑定 symbol 实例
  formatRiskRate(rate, placeholder?): string {
    return SymbolEntity.formatRiskRateStatic(rate, placeholder);
  }
}
```

`useAccountRiskRate` 这种"账户级风险率不绑定单 symbol"的场景使用 static 版本；持仓列绑定具体 symbol 时用 instance 版本。**单一发源地原则**未被破坏（实现只在 SymbolEntity 内）。

**关键不变量**：

- 非有限 / NaN → placeholder。
- 夹取 `[0, 1]`。
- `× 100 → ROUND_FLOOR(2) → toFixed(2) + "%"`。

### 3.10 PR-2 数据流总图

```
perpetuals UI hooks (薄 wrapper)                 trade-core
─────────────────────────────────                ─────────
useLiqPrice              ───────────────────►    LiquidationPriceQueryService
useIsolatedLiqPrice      ───────────────────►    IsolatedLiqPriceForOrderService
useIsolatedMargin        ───────────────────►    Position.getIsolatedMarginView
                                                  + resolveEffectiveTakerFeeRate (含 VIP fee tier)
usePositionMargin        ───────────────────►    Position.getPositionMargin
usePositionPnlInfo       ───────────────────►    Position.getUnrealizedPnlByPriceType
useAccountRiskRate       ───────────────────►    AccountRiskService.computeRate
component (account)      ───────────────────►    SymbolEntity.formatRiskRateStatic
component (持仓列)        ───────────────────►    symbol.formatRiskRate
```

---

## 4 / 中档详设计（清单一 #8-9 + 清单二，PR-3）

### 4.1 #8 `FundingRate.annualizedRate / toDisplayView`

```ts
class FundingRate {
  static annualizedRate(rate: number, intervalMinutes?: number): number | null;
  static toDisplayView(input: {
    rate: number | string | undefined;
    intervalMinutes?: number | string;
    placeholder?: string;
  }): FundingRateDisplayView;
}
```

**关键不变量**：

- 默认间隔 `240`（4 小时）；`intervalMinutes || 240` 兜底。
- 公式 = `rate * (24 * 60 / interval) * 365`。
- `fundingClassName`：`> 0 → "text-(--long)"`，`< 0 → "text-(--short)"`，`0 / 非数 → "text-text-primary"`。
- `annualText` 走 `Math.floor(annualRate * 10000) / 10000` 再过 `toPercentString(_, 2)`。
- `direction`：`>= 0 → long_to_short` 否则 `short_to_long`。

**`toPercentString` 处理路径**：PR-3 第一步 grep `@sigla/utils` 是否已有同等价方法：
- 有 → 直接 import 替换。
- 无 → 搬到 `domain/utils/percent.ts`；若 SymbolEntity 已封装等价格式化，优先 SymbolEntity 路径。
- 不允许部分迁移（B 类 hook 必须删干净）。

**Hook 删除 + caller 迁移**：

```tsx
// 删 useFundingRateDisplay；caller 改写：
const display = useMemo(
  () => FundingRate.toDisplayView({
    rate: rate ?? ticker.fundingRate,
    intervalMinutes: intervalMin,
  }),
  [rate, ticker.fundingRate, intervalMin],
);
```

### 4.2 #9 `OrderDisplayFormatter` 搬入 trade-core

**搬到** `packages/trade-core/src/domain/utils/OrderDisplayFormatter.ts`，签名不变。

调用方迁移：

```ts
// 旧：import { OrderDisplayFormatter } from "@/modules/perpetuals/utils/orderDisplayFormatter";
// 新：import { OrderDisplayFormatter } from "@sigla/trade-core";
```

**配套：trade-core 顶层导出**（PR-3 必做）：

```ts
// packages/trade-core/src/index.ts
export { OrderDisplayFormatter } from "./domain/utils/OrderDisplayFormatter";
```

否则 caller `import from "@sigla/trade-core"` 会拿不到符号。

### 4.3 共享：`backendErrors`（错误归一化）

**搬到** `packages/trade-core/src/infrastructure/errors/backendErrors.ts`，签名 1:1 不变：

```ts
export interface BackendError { code?; message?; msg?; errorParam? }
export function toBackendError(err: unknown): BackendError;
export function getBackendMessage(err: BackendError): string;
export function mapBackendErrorCode<T extends string>(err, map): T | undefined;
```

**为什么放 `infrastructure/errors/`**：处理的是"基础设施层（HTTP）reject 出来的对象"，不属于 domain 不变量违反。

**PR-3 删除 perpetuals 旧 utils 前 grep 守门**（v1 legacy 不能误伤）：

```bash
# 必须为空才能删除
grep -rn "from.*marginErrors\|from.*orderDisplayFormatter\|from.*formatRiskRate" \
  apps/web/src/modules/trade
```

若 grep 命中，PR-3 范围内只删 `apps/web/src/modules/perpetuals/` 下文件，**不动 `apps/web/src/modules/trade/`**——v1 legacy 保留旧实现并继续工作。

### 4.4 #10 `SetMarginModeUseCase`

**新建**：`packages/trade-core/src/application/use-cases/perpetuals/SetMarginModeUseCase.ts`

```ts
// closure 类型，与 CreateOrderUseCaseV2 入参签名一致（项目惯例）
export type SignTypedDataFn = (
  typedData: SetMarginModeTypedData,
) => Promise<{ signature: string }>;

export interface SetMarginModeUseCaseInput {
  accountId: string;
  contractId: string;
  newMode: MarginMode;
  embeddedWalletAddress: string;
  nativeChainId: string;
  contractAddress: string;
  signTypedData: SignTypedDataFn;  // closure 注入，由 hook 用 Privy / 其他钱包包装
}

export class SetMarginModeUseCase {
  static async execute(input: SetMarginModeUseCaseInput): Promise<void>;
  static buildTypedData(input): SetMarginModeTypedData;  // 暴露供测试
}

// Error 类与 i18n key 同文件 export
export const MarginModeErrorCode = { ... } as const;
export class MarginModeError extends Error { ... }
export const MARGIN_MODE_ERROR_I18N: Record<MarginModeErrorCode, string>;
export function getMarginModeErrorI18nKey(error: unknown): string | null;
```

**为什么 closure 注入而不是 Port interface**：
1. **项目惯例**：`CreateOrderUseCaseV2` 已经走 closure adapter，本次新建 UseCase 对齐既有模式，避免引入第二种风格。
2. **YAGNI**：当前永续模块只有一处签名场景（setMarginMode），未来若需切换钱包 SDK 再抽象 Port 不迟。
3. **与 §1.2 "不引入 Repo DI" 一致**：closure 注入由 hook 控制，UseCase 自身仍持 `new HttpAccountRepositoryV2()`。

UseCase 单测：`vi.fn().mockResolvedValue({ signature: "0x..." })` 即可注入 stub。

**关键不变量**：

- typed data 字段顺序、name、type **逐字符照搬**（链上敏感）。
- `expireTimeMs` 公式：`Math.ceil(Date.now() / 3600000) * 3600000 + 14 * 24 * 60 * 60 * 1000`。
- `assetId` 字段值 = `contractId`。
- 业务码映射表 `BACKEND_ERROR_CODE_MAP` 全量搬入，不增不减。
- 用户拒绝判定 `code === 4001 || "ACTION_REJECTED"` / `name /reject/i` / `message /reject|denied|cancell?ed/i`。

**Hook 重构后形态**：保留 hook（marginMode 派生 + isPending state + 乐观写入 zustand），UseCase 接 closure 适配器。

### 4.5 #11 `AdjustIsolatedMarginUseCase`

```ts
export interface AdjustIsolatedMarginUseCaseInput {
  accountId: string;
  contractId: string;
  amount: string;
}
export class AdjustIsolatedMarginUseCase {
  static async execute(input): Promise<void>;
}
export const AdjustMarginErrorCode = { ... } as const;
export class AdjustMarginError extends Error { ... }
```

**关键不变量**：

- `contractId` 必填校验在 UseCase 入口。
- 业务码映射表全量搬入。
- 后端代签设定（前端不签 L2）—— UseCase 顶部 doc comment 注明。

### 4.6 #12 `GetFundingFeesUseCase`

**对应 hook**：`useFundingFees.ts`（一次性 size=100，dropdown 用）。**`useFundingFeesQuery.ts` 不在本次范围**——它依赖 React Query `useInfiniteQuery` + tab/天数派生 + symbolMap 闭包，与 React 状态强耦合，移入 trade-core 收益小、风险大；本次保留在 UI 层。


```ts
export interface GetFundingFeesUseCaseInput {
  accountId: string;
  size?: number;
  symbolsList: SymbolEntity[];
}
export class GetFundingFeesUseCase {
  static async execute(input): Promise<SettledFundingFee[]>;
}
```

UseCase 内部：new repo → 取 dataList → map symbol → return list。useRequest 留在 hook（React Query 集成是 UI 必要）。

**关键不变量**：

- `filterTypeList = "SETTLE_FUNDING_FEE"`，size 默认 100。
- `symbol 查不到 → null → filter` 顺序不变。

### 4.7 #13 `useCalculator` 删除（B 类）

**实测 caller**（已 grep 验证）：

```
modules/perpetuals/components/calculator/components/{LiquidationForm,ProfitForm,TargetPriceForm,AvgPriceForm}.tsx  (4 处)
modules/trade/components/calculator/components/{LiquidationForm,ProfitForm,TargetPriceForm,AvgPriceForm}.tsx        (4 处，v1 legacy，本次不动)
```

perpetuals 共 4 处 caller，inline 不可行 → 走"加重载"路线：

1. 在 `TradeCalculatorService` 增 `calculateLiquidationPriceWithSymbol(params, symbol)` 重载，签名 1:1 mirror 原 hook 逻辑（用 `symbol.formatPriceFormatted` 替代 hook 内部 currentSymbol 闭包）。
2. `calculateProfit` / `calculateTargetPrice` / `calculateAveragePrice` / `availableBalanceValidate` 都是 1:1 转发，统一删除 perpetuals wrapper，4 个 caller 直接调 `TradeCalculatorService`。
3. `modules/trade/hooks/useCalculator.ts` 与其 4 个 caller **本次不动**（v1 legacy，§1.2 / §8.3 已显式登记）。

**顺手补类型**（开放问题 Q2 决策）：删 perpetuals 4 处 wrapper caller 时 `params: any` 改为精确类型——属于 mechanical refactor，零业务影响，**不波及 modules/trade/**。

### 4.8 PR-3 数据流总图

```
perpetuals UI                         trade-core
──────────────                        ──────────
useMarginMode (薄 wrapper)    ─────►  SetMarginModeUseCase (closure: signTypedData)
useAdjustMargin (薄 wrapper)  ─────►  AdjustIsolatedMarginUseCase
useFundingFees (薄 wrapper)   ─────►  GetFundingFeesUseCase
useFundingRateDisplay [删除]   ─────►  FundingRate.toDisplayView (component useMemo)
useCalculator [删除]           ─────►  TradeCalculatorService (component 直调)
utils/formatRiskRate [删除]    ─────►  SymbolEntity.formatRiskRate(Static)
utils/orderDisplayFormatter   ─────►  domain/utils/OrderDisplayFormatter (顶层导出)
hooks/marginErrors [删除]      ─────►  infrastructure/errors/backendErrors (UseCase 内部用)
```

---

## 5 / 大文件拆分（PR-4，仅 useCreateOrder.tsx）

### 5.1 现状解剖

`useCreateOrder.tsx` 实测 ≈ 492 行（含 import / 已注释死代码），一个匿名 `handler` 函数承载 7 个串行步骤：

| 行区间 | 职责 |
|---|---|
| 1-50 | imports + types |
| 51-83 | hook 顶层（拿 store / context / useCases）—— React 必要 |
| 84-112 | 步骤 1-3：取 symbol / 拼 leverage / 构建 orderParams |
| 113-126 | 步骤 4：交易签名死代码（已注释） |
| 127-180 | 步骤 5：TWAP / 限价超限评估 + 重入 |
| 181-261 | 步骤 6：确认弹窗（4 分支：segment/trailing/twap/normal） |
| 262-356 | 步骤 7.1：执行下单（4 分支）+ 签名密钥准备 |
| 357-371 | 步骤 7.2：埋点上报 |
| 372-401 | 步骤 7.3：成功 Toast |
| 402-462 | catch：error 解析 + 委托 OrderErrorService |

### 5.2 拆分边界

```
hooks/createOrder/
├── services/                          (PR-3 之前已存在，不动)
│   └── ...
├── handlers/                          (★ PR-4 新建)
│   ├── buildOrderParams.ts            ← 步骤 1-3
│   ├── twapEvaluation.ts              ← 步骤 5（评估 + 重入决策）
│   ├── confirmDispatch.ts             ← 步骤 6
│   ├── executeOrderDispatch.ts        ← 步骤 7.1
│   ├── successFeedback.ts             ← 步骤 7.2 + 7.3
│   └── parseCreateOrderError.ts       ← catch 错误归一化
└── useCreateOrder.tsx                 (★ PR-4 瘦身后 ≈ 100-120 行：保留 hook 顶层 + 调度桩)
```

**为什么放 UI 层而不是 trade-core**：6 个 handlers 全部依赖 UI 概念（zustand getState / useOrderDraft / Toast / i18n / 重入回调）。它们是"UI 协调层"逻辑，分到 `handlers/` 子目录完全合规。

### 5.3 模块签名草案

#### `buildOrderParams.ts`

```ts
export interface BuildOrderParamsInput {
  options: CreateOrderOptions;
  symbols: SymbolEntity[];
  metadata: IMetadataV2;
  marginMode: MarginMode;
}
export interface BuildOrderParamsOutput {
  symbolInfo: SymbolEntity | undefined;
  orderParams: OrderParams;
  leverage: number;
  legacyMetadata: IMetadata;
  currentActiveAccount: AccountRaw | null;
  isTpslOrder: boolean;
}
export function buildOrderParams(input): BuildOrderParamsOutput;
```

**必须照搬**：`isTpslOrder` 4 个分支判定、`OrderTypeConverter.convert` 入参顺序、`marginMode || marginModeToCode(marginMode)` 兜底顺序。

#### `twapEvaluation.ts`

```ts
export type TwapEvaluationResult =
  | { kind: "continue" }
  | { kind: "skip" }
  | { kind: "retry-with-size"; suggestedSize: string };
export async function evaluateTwapAdjustment(input): Promise<TwapEvaluationResult>;
```

**关键设计**：helper **不**回调 `handler`，只返回需要重入的 size，由 hook 自己重入。这样 helper 是纯函数，handler 重入控制权留在 hook。

#### `confirmDispatch.ts`

```ts
export async function confirmCreateOrder(input): Promise<boolean>;
```

内部完整搬运 4 分支 `if/else`（segment / trailing / twap / normal），不重排。

#### `executeOrderDispatch.ts`

```ts
export async function executeCreateOrder(input): Promise<{
  shouldUseTwap: boolean;
  isTwapStrategy: boolean;
}>;
```

`tradingKey` 与 `signTypedData` 内部构造留在这个 helper 中（与现状一致）。返回 `shouldUseTwap` / `isTwapStrategy` 是为了 `successFeedback` 阶段判断 toast 文案与埋点 `isTwap` 字段。

#### `successFeedback.ts`

```ts
export function reportSuccessFeedback(input): void;
```

内部 = `OrderFingerprintService.reportOrderCreated(...)` + 3 分支 toast。**注释（"isTwap 需覆盖两条路径"）原样保留**。

#### `parseCreateOrderError.ts`

```ts
export interface CreateOrderError { code?; message?; errorParam? }
export function parseCreateOrderError(error: unknown): CreateOrderError;
```

完全 1:1 搬运现有 20 行错误归一化。**不去耦合到 PR-3 的 `toBackendError`** —— 那是 PR-3 后续优化项。

### 5.4 PR-4 铁律

- **死代码原状保留**（步骤 4 的 signTransactionSig 注释、trailing stop 注释）。
- handler 文件之间 **零互相 import**。
- `pnpm madge --circular` 应空。
- diff 中 `useCreateOrder.tsx` 减少行数 ≈ 6 个 handler 文件新增行数（容差 ±20，剔除 import 重复）。
- `parseCreateOrderError.ts` 必须保留 `errorParam ?? errParam` **双字段兜底**（与 PR-3 `toBackendError` 仅 3 字段不同），现状 hook L500 同时兜底两种后端字段名，**严禁**以"统一"名义砍掉 `errParam` 兜底。

---

## 6 / 测试策略

### 6.1 测试金字塔

| 层级 | 重构期 (PR-1 → PR-4) | 重构后 (PR-5 之后) |
|---|---|---|
| 手动 smoke | ✓ | ✓ |
| 特征测试（临时） | ✓ | （已删除） |
| trade-core 单测（永久） | ✓ | ✓ |
| facts check (CI) | ✓ | ✓ |

**核心要点**：

- **特征测试是"重构脚手架"**，不是回归套件。使命完成即拆。
- **trade-core 单测是永久遗产**。新增 Service / UseCase 必带 `*.test.ts` 进 `packages/trade-core/src/tests/`。
- **手动 smoke** 是上线前最后一道闸；不引入 E2E。

### 6.2 特征测试详细方案（PR-1）

**目录结构**：

```
apps/web/src/modules/perpetuals/__tests__/regression/
├── fixtures/                          raw 数据快照
│   ├── account.fixture.ts
│   ├── position.fixture.ts
│   ├── ticker.fixture.ts
│   ├── symbol.fixture.ts
│   ├── collateral.fixture.ts
│   ├── order.fixture.ts
│   ├── metadata.fixture.ts
│   └── index.ts
├── helpers/
│   ├── buildHookContext.ts
│   ├── snapshotMatcher.ts
│   └── index.ts
└── *.characterization.test.ts        (严档 7 个)
```

**测试形态**：inline snapshot + shape 断言双轨。

**Fixture 优先来源**：facts-perpetuals worked examples（`facts_query factId="<id>"` 抓 examples → 转 fixture），覆盖 fact:invariants 段每条。

**验收门槛**（PR-1 → PR-2 流转）：

- 每个 hook 测试套件覆盖**当前 hook 实现内每条 if/else 分支** ≥ 1 case 命中（vitest `--coverage` 跑 hook 文件 branch coverage ≥ 95%）。≥ 6 case 是地板而非天花板：参考 `useIsolatedLiqPrice` 至少需要 12 case（无持仓 / 同向加仓 / 减仓 / 全平 / 反向反超 / 风险档校验 / §2.a / §2.b / §2.c / §2.d / minOrderSize / 计算异常）才能覆盖全部分支。
- `pnpm -F web test apps/web/src/modules/perpetuals/__tests__/regression/` 全绿。
- 至少 1 个 case 触发 fact:invariants。
- PR-1 不修改任何业务代码。

PR-2 验收（同套测试在新实现下）：

- 同一套 characterization test 跑新 hook 必须**全部 PASS、零修改**。
- inline snapshot 被改动 → block PR。

### 6.3 trade-core 单测策略（永久遗产）

| 新增 API | 测试文件 |
|---|---|
| `LiquidationPriceQueryService` | `tests/services/LiquidationPriceQueryService.test.ts` |
| `IsolatedLiqPriceForOrderService` | `tests/services/IsolatedLiqPriceForOrderService.test.ts` |
| `Position.getIsolatedMarginView` | `tests/entities/Position.isolatedMarginView.test.ts` |
| `Position.getPositionMargin` | `tests/entities/Position.isolatedMarginView.test.ts`（同文件追加） |
| `Position.getUnrealizedPnlByPriceType` | `tests/entities/Position.pnlByPriceType.test.ts` |
| `AccountRiskService.computeRate` | `tests/services/AccountRiskService.test.ts`（追加 describe） |
| `SymbolEntity.formatRiskRate(Static)` | `tests/entities/Symbol.formatRiskRate.test.ts` |
| `FundingRate.annualizedRate / toDisplayView` | `tests/entities/FundingRate.test.ts` |
| `OrderDisplayFormatter` | `tests/utils/OrderDisplayFormatter.test.ts` |
| `resolveEffectiveTakerFeeRate` | `tests/utils/resolveEffectiveTakerFeeRate.test.ts` |
| `SetMarginModeUseCase` | `tests/use-cases/perpetuals/SetMarginModeUseCase.test.ts` |
| `AdjustIsolatedMarginUseCase` | `tests/use-cases/perpetuals/AdjustIsolatedMarginUseCase.test.ts` |
| `GetFundingFeesUseCase` | `tests/use-cases/perpetuals/GetFundingFeesUseCase.test.ts` |
| `backendErrors` | `tests/infrastructure/errors/backendErrors.test.ts` |

每个测试文件至少覆盖：正常路径 / 空值守门 / 分支覆盖 / fact:invariants 不变量验证。

UseCase 用 vitest module mock：

```ts
vi.mock("@sigla/trade-core/infrastructure/perpetuals", () => ({
  HttpAccountRepositoryV2: vi.fn().mockImplementation(() => ({
    setMarginMode: vi.fn(),
    adjustIsolatedMargin: vi.fn(),
    getPositionTransactionPage: vi.fn(),
  })),
}));
```

`SetMarginModeUseCase.test.ts` 必须 `vi.useFakeTimers()` + `vi.setSystemTime(...)` mock `Date.now()`，断言 `expireTimeMs` 公式 = `Math.ceil(Date.now() / 3600000) * 3600000 + 14 * 24 * 60 * 60 * 1000`（链上敏感）。

UseCase 用户拒签判定测试穷举：`{code: 4001}` / `{code: "ACTION_REJECTED"}` / `Error("user rejected")` / `Error("user denied")` / `Error("user cancelled")` / `Error("user canceled")` / 普通 `Error` 不命中。

### 6.4 手动 smoke 矩阵

| PR | 必跑场景 |
|---|---|
| PR-2 | 持仓页 liqPrice 列（全/逐仓）/ 调整保证金弹窗 5 数值 / 风险率列 / PnL 列（uplPriceType 切换 last/mark/avg）/ 下单页逐仓预估强平价 5 分支 |
| PR-3 | 切全 → 逐成功 / 已有持仓被拒 / 用户拒签 / **已经在目标模式（DevTools Network 0 setMarginMode 请求，no-op 短路）** / 错误码 i18n / 调整保证金（追加/取出/错误） / 资金费率 4 种展示 / 资金费用列表 |
| PR-4 | 限价 / 市价 / 条件单 / TPSL / TWAP / Segment / Trailing Stop 各 1 次 / 一键反手 limit + market |
| PR-5 | 回归 PR-2 + PR-3 + PR-4 关键路径 |

每个 PR 提交前在 PR description 写 checklist 逐条对照。

---

## 7 / 回滚剧本

### 7.1 单 PR 回滚（首选）

5 PR serialized + 每 PR self-contained：

```bash
git revert -m 1 <PR-N merge commit hash>
git push origin feature/perp-v2
```

回滚后：

- 旧 hook 实现立即生效。
- 新增的 trade-core Service 留在代码里（无人调用，等同死代码）—— 后续重做时可直接复用。
- 无任何数据迁移 / schema 变更，回滚零风险。

### 7.2 多 PR 回滚

若发现深层问题需要回到 PR-1 之前：

```bash
git revert <PR-5 merge> <PR-4 merge> <PR-3 merge> <PR-2 merge> <PR-1 merge>
git push origin feature/perp-v2
```

### 7.3 回滚后产物

- 把发现的问题写成 fact narrative（gotcha / ADR），便于下次重做时不踩同一坑。
- 修复后重新提同样 5 PR——但每个 PR 的特征测试已经具备，只是执行人变成"再跑一遍"。

---

## 8 / 风险与开放问题

### 8.1 风险（按发生概率 × 影响排序）

#### R1 — 极高影响：业务逻辑漂移（强平价 / 保证金）

- **触发**：PR-2 把"先按 maxLeverage 升序排再 find"细节漏搬。
- **缓解**：PR-1 特征测试 + PR-2 双跑必须 byte-identical + trade-core 单测覆盖 fact:invariants。
- **残余风险**：fixture 未覆盖到的真实生产数据组合。
- **残余缓解**：PR-2 上线后保留特征测试 ≥ 1 funding cycle（4-8 小时）观察无客诉再清理。

#### R2 — 高影响：用户拒签 / 错误码处理路径漂移

- **触发**：PR-3 `isUserRejectedError` 判定漏分支。
- **缓解**：UseCase 单测穷举 4001 / "ACTION_REJECTED" / name /reject/i / message /reject|denied|cancell?ed/i / 普通 Error；浏览器实际拒签 1 次。

#### R3 — 中影响：清单二依赖关系打架

- **触发**：PR-2 Service 误处理 axios 错误。
- **缓解**：PR-2 plan 加 hard rule：`grep -r "response.data\|axios" packages/trade-core/src/application/services/Liquidation*` 必须空。

#### R4 — 中影响：deep import vs 顶层 import 不一致

- **触发**：单文件混用 `@sigla/trade-core` 顶层 + `@sigla/trade-core/domain` deep。
- **判定**：根据决策"保留 deep import"，acceptable。
- **缓解**：plan 写明"修改的 hook 内若已有 deep import 保留不动；新增的 Service 只走顶层 import"。

#### R5 — 中影响：viem / Privy / tradingKey 在 trade-core 与 UI 之间的边界

- **判定**：PR-4 不动 `executeOrderDispatch` 中 `viem.privateKeyToAccount` 自签名路径（保留在 UI 层）。
- **缓解**：所有需要钱包签名的 trade-core UseCase（PR-3 SetMarginModeUseCase + 既有 CreateOrderUseCaseV2）均通过 closure adapter 注入 `signTypedData`，trade-core 内部不引用 Privy / viem。

#### R6 — 低影响：B 类 hook 删除后的多 caller 同步

- **缓解**：PR-3 删除前强制 grep：

```bash
grep -rn "useFundingRateDisplay\|useCalculator\|formatRiskRate\|orderDisplayFormatter\|marginErrors" \
  apps/web/src apps/desktop/src 2>/dev/null
```

PR description 列出 grep 结果（应为空）。

#### R7 — 低影响：PR-4 拆分后 6 个 handlers 之间的 import 循环

- **缓解**：plan 强制"handlers 文件之间零互相 import"；`pnpm madge --circular` 应空。

#### R8 — 极低影响：特征测试自身遮蔽 bug

- **触发**：PR-1 录制旧 hook 时旧 hook 自带 latent bug 被冻结。
- **缓解**：PR-1 录完后人肉对照 fact:invariants；任何"特征测试期望值与 fact 不一致"在 PR description 标记为开放问题，但本次重构不修复。

### 8.2 开放问题

#### Q1 — `metadata as unknown as IMetadata` 类型适配

现状 hook 多处此 hack。**判定**：本次不动，登记为遗留事项。

#### Q2 — `useCalculator.calculateLiquidationPrice` 的 `params: any`

**决策**：本次顺手补——属于 mechanical refactor，零业务影响，限定为"PR-3 内删除 useCalculator 这一文件相关的 caller 处"。

#### Q3 — `IsolatedMarginCalculator.SPEEDCALC_ENABLED` toggle

**决策**：本次不动。PR-2 后必须 grep 确认 toggle 仍为 `false`。

#### Q4 — `useTableColumnsV2.tsx` 内的越界

**决策**：本次不展开，登记为"未来重构候选"，PR-5 收尾时写进 layering.md 末尾"已知遗留事项"段。

#### Q5 — PR-4 死代码注释保留

**决策**：保留。在每个含死代码的 handler 文件顶部 doc comment 标注："此文件包含 v1 / v2 迁移期遗留注释代码，PR-4 范围内保持原状"。

### 8.3 显式"本次不做"清单

| 不做项 | 原因 |
|---|---|
| `useTableColumnsV2.tsx` 拆分 | 用户指示本次不动 |
| 现有 deep import 收敛 | 用户确认保留 |
| `metadata as unknown as IMetadata` 类型适配 | 范围控制 + 铁律 |
| `SPEEDCALC_ENABLED = false` 切换 | 业务行为变更 |
| 修复 latent bug | 重构铁律 |
| 已注释死代码删除 | PR-4 铁律 |
| 引入 ESLint rule 强制 trade-core 不依赖 React | 手工守门即可 |
| 引入 Repository 依赖注入 | 沿用现有 UseCase 同模式 |
| 把 `useFundingRateDisplay` 改造为薄 wrapper | B 类直接删 |
| 引入 E2E（Playwright） | 重构 ROI 不匹配 |

---

## 9 / 验收（每个 PR 提交前的硬性检查清单）

### 9.1 通用（所有 PR）

```bash
# trade-core 边界（不允许依赖 React/Zustand/React Query/Axios/web 别名）
! grep -rE 'from "(react|zustand|@tanstack/react-query|axios)"|from "@/[^"]' packages/trade-core/src/

# 类型
pnpm check-types

# 单测
pnpm -F @sigla/trade-core test
pnpm -F web test
```

### 9.2 PR-1 专属

- 7 个 hook 各 ≥ 6 case；至少 1 case 触发 fact:invariants。
- 不修改任何业务代码。

### 9.3 PR-2 专属

- PR-1 特征测试在新实现下双跑通过（inline snapshot 零修改）。
- `pnpm -F @sigla/facts-toolkit run facts check`。
- 浏览器 smoke 矩阵（持仓页 + 下单页）。

### 9.4 PR-3 专属

- 删除前 grep 列表为空（B 类 hook + utils 全部迁完）。
- UseCase 单测 mock signer / repo。
- 浏览器 smoke 矩阵（保证金模式 + 调整保证金 + 资金费率 + 资金费用列表）。

### 9.5 PR-4 专属

- 死代码原状保留（grep 验证注释行数不变）。
- handlers 文件零互相 import（`madge --circular` 空）。
- 总加减行数近似相等。
- 浏览器 smoke 矩阵（下单全流程 + 一键反手）。

### 9.6 PR-5 专属

- 滞后 PR-4 ≥ 1 funding cycle（4-8 小时）观察期通过。
- `facts check --deep` 通过。
- layering.md 末尾追加"重构后状态" appendix。

### 9.7 观察期可量化指标（PR-2/PR-3/PR-4 → 下一 PR 流转门槛）

每个 PR merge → 下一 PR 启动之间 4-8h 观察期，**所有指标通过才能进入下一 PR**：

| 指标 | 阈值 |
|---|---|
| 客诉（liqPrice 数值异常 / 保证金扣错 / 调整失败） | 0 |
| `IsolatedMarginCalculator.SPEEDCALC_ENABLED` toggle | 仍为 `false`（grep 守门） |

任一指标超阈值 → 立即 revert（§7.1）+ root-cause 分析后再重做。

---

## 10 / 实施时序

```
Day 0    PR-1 开 → 特征测试基础设施
Day 1-2  PR-1 review → merge
Day 3    PR-2 开 → 严档迁移
Day 4-5  PR-2 review → merge
Day 5    PR-2 上线后 ≥ 4-8 小时观察
Day 6    PR-3 开 → 中档迁移
Day 7-8  PR-3 review → merge
Day 8    PR-3 上线后 ≥ 4-8 小时观察
Day 9    PR-4 开 → 大文件拆分
Day 10   PR-4 review → merge
Day 10   PR-4 上线后 ≥ 4-8 小时观察
Day 11   PR-5 开 → 清理 + 文档
Day 12   PR-5 review → merge → 重构完成
```

> 时序仅作参考；实际节奏取决于 review 速度与生产观察期。

---

## 11 / 文档维护

- 本文档（设计稿）保存为不变历史，不再修改。
- PR-5 时在 [`docs/architecture/layering.md`](../architecture/layering.md) 末尾追加 "重构后状态" appendix，注明：
  - perpetuals UI 已不含业务公式。
  - trade-core 新增的 Service / UseCase / Entity 方法清单。
  - 仍未清理的遗留事项（`useTableColumnsV2.tsx` / metadata 类型适配 / SPEEDCALC_ENABLED toggle）。
- 修改业务公式时（非本次重构）继续遵循 [`packages/trade-core/CLAUDE.md`](../../packages/trade-core/CLAUDE.md) 4 步 workflow。
