# PR-2 迁移清单（行为冻结铁律）

PR-1 留下的 78 case characterization snapshot 是 byte-identical 守门。
任何 case 漂移立即 block PR-2，先定位是 entity 行为偏移还是 hook 调用错位。

参考：`docs/specs/2026-05-07-perpetuals-trade-core-refactor-design.md` §3.3–§3.9

---

## 7 个迁移目标 + 行为铁律

### #1 `useLiqPrice` → `LiquidationPriceQueryService`（spec §3.3）

- **目标**：`packages/trade-core/src/application/services/LiquidationPriceQueryService.ts` 静态方法 `compute()`
- **分支顺序**（不允许调整）：
  1. `!position` → `{ liqPrice: 0, liqPriceFormatted: DEFAULT_TXT }`
  2. `position.isIsolated` → 走逐仓子流程
  3. `account` 缺失 → `{ liqPrice: 0, liqPriceFormatted: DEFAULT_TXT }`
  4. 全仓：`TradingContext` → `AccountRiskService` → `calculateCollateralStats` → `position.getLiquidationPrice` → 数值守门 + format
- **铁律**：
  - takerFeeRate = `symbol.defaultTakerFeeRate || "0.0005"`（**不走** account effective fee）
  - 三态严格区分：异常 / `lte(0)` (PRD §7) / 正常
  - 全仓：`liqPriceBN > 0 && liqPriceBN < MAX_SAFE_INTEGER`（BigNumber 比较，不能 `toNumber` 损精度）
  - 逐仓：`entryPrice = position.entryPriceRaw`（**不是**已取整的 `entryPrice`）
  - 逐仓：多仓 CEIL / 空仓 FLOOR (`liqPriceRoundMode(side)`)
  - 逐仓："杠杆取用户当前设置的"，**不是** `position.getActualLeverage`
- **PR-1 守门**：`useLiqPrice.characterization.test.ts` 13 case

---

### #2 `useIsolatedLiqPrice` → `IsolatedLiqPriceForOrderService`（spec §3.4）

- **目标**：`packages/trade-core/src/application/services/IsolatedLiqPriceForOrderService.ts` 静态方法 `compute()`
- **铁律**：
  - 5 业务分支 entryPrice/size/side/adjustedMargin/netCheckValue **逐字符照搬**
  - §2.a/§2.b/§2.c/§2.d 校验顺序不变
  - **风险档"按后端原始顺序遍历"，禁止按 maxLeverage 升序重排** ⚠️ 见 hook L78-79 警告
  - takerFeeRate = `symbolInfo.defaultTakerFeeRate || "0.0005"`（与 #1 同源，与 #3 不同）
  - `IsolatedMarginCalculator.estimatedLiqPrice` 的 `oraclePrice` 入参传**下单价格**（PRD §6.b.*.3）
  - 三态严格区分（同 #1）
- **PR-1 守门**：`useIsolatedLiqPrice.characterization.test.ts` 15 case（含 §2.b minOrderSize / §2.c upperBound / §7 兜底）

---

### #3 `useIsolatedMargin` → `Position.getIsolatedMarginView`（spec §3.5，**资金安全级**）

- **目标**：`packages/trade-core/src/domain/entities/Position.ts` 实例方法 `getIsolatedMarginView()`
- **配套 helper**：`packages/trade-core/src/domain/utils/resolveEffectiveTakerFeeRate.ts`（仅供 #3 使用）
- **takerFeeRate 三级源**（资金安全铁律）：
  ```
  account?.getEffectiveFeeRate(contractId, metadata)?.takerFeeRate
    || symbol.defaultTakerFeeRate
    || "0.0005"
  ```
  ⚠️ **退化为单级 → VIP 用户 withdrawableMargin 被低估、riskRate 被高估**
- **其它铁律**：
  - 空 riskTier → `emptyResult` **但 maxAddable=balance**（差异化）
  - `riskRateFormatted` 走 `symbol.formatRiskRate(...)`
  - `estimatedLiqPriceFormatted` 用 `liqPriceRoundMode(side)`
- **对比表（防一刀切）**：
  | Hook | takerFeeRate 来源 |
  |---|---|
  | #1 useLiqPrice 逐仓 | `symbol.defaultTakerFeeRate \|\| "0.0005"` |
  | #2 useIsolatedLiqPrice | `symbolInfo.defaultTakerFeeRate \|\| "0.0005"` |
  | **#3 useIsolatedMargin** | **三级源（含 VIP）** |

  **严禁以"统一三处"名义改动 #1/#2**
- **PR-1 守门**：`useIsolatedMargin.characterization.test.ts` 11 case（含 case 7 VIP path 2）

---

### #4 `usePositionMargin` → `Position.getPositionMargin`（spec §3.6）

- **目标**：`packages/trade-core/src/domain/entities/Position.ts` 实例方法 `getPositionMargin(ticker, leverage)`
- **铁律**：
  - 逐仓：`isolatedInitialMargin + adjustedMargin`（**不重算**，避免后端 stepSize 漂移）
  - 全仓：`getInitialMarginRequirement(ticker.oraclePrice, leverage)`
  - 缺 ticker / position → `{ margin: 0, marginFormatted: "0.00", initialMarginRequirement: "0" }`
- **PR-1 守门**：`usePositionMargin.characterization.test.ts` 6 case

---

### #5 `useAccountRiskRate` → `AccountRiskService.computeRate`（spec §3.7）

- **目标**：`packages/trade-core/src/application/services/AccountRiskService.ts` **静态方法** `computeRate()`
- **入参**：`{ totalAssets, totalMaintenanceMargin }` —— 不要 `TradingContext`
- **铁律**：
  - `totalAssets ≤ 0`：maint > 0 → 1，否则 0
  - ratio 非有限 → 0
  - 必须 `.abs()`
- **PR-1 守门**：`useAccountRiskRate.characterization.test.ts` 8 case

---

### #6 `usePositionPnlInfo` → `Position.getUnrealizedPnlByPriceType`（spec §3.8）

- **目标**：`packages/trade-core/src/domain/entities/Position.ts` 实例方法 `getUnrealizedPnlByPriceType(input)`
- **铁律**：
  - 选价优先级：选中 type → fallback lastPrice → fallback markPrice → 最终 lastPrice
  - `unrealizePnlFormatted` 前缀：`gte(0) ? "+" : ""` + `symbol.formatPnL(...)`
  - `leverage` **必须由 hook 通过 `useCrossLeverage(position)` 注入**（用户当前设置杠杆，**不是** `position.getActualLeverage`）⚠️ 用错 ROE 直接漂移
- **PR-1 守门**：`usePositionPnlInfo.characterization.test.ts` 11 case（含 case 8a/8b 双 leverage 守门）

---

### #7 `utils/formatRiskRate.ts` → `SymbolEntity.formatRiskRate(Static)`（spec §3.9）

- **目标**：`packages/trade-core/src/domain/entities/Symbol.ts` 双暴露
  ```ts
  static formatRiskRateStatic(rate, placeholder?): string;
  formatRiskRate(rate, placeholder?): string {
    return SymbolEntity.formatRiskRateStatic(rate, placeholder);
  }
  ```
- **使用规则**：
  - 账户级（不绑定 symbol）→ `static formatRiskRateStatic`
  - 持仓列（绑定具体 symbol）→ instance method
- **铁律**：
  - 非有限 / NaN → placeholder
  - 夹取 `[0, 1]`
  - `× 100 → ROUND_FLOOR(2) → toFixed(2) + "%"`
- **PR-1 守门**：`formatRiskRate.characterization.test.ts` 7 主 case + 3 入参形式

---

## 跨任务铁律 / 提醒

1. **三处 takerFeeRate 来源严禁统一**——#3 走三级源，#1/#2 走 symbol 单级
2. **风险档不能重排**——#2 升序重排 = 命中错档，资金安全风险
3. **leverage 来源不能错**——
   - #1 逐仓 / #2 / #3：用户当前设置杠杆（非动态实际）
   - #6：`useCrossLeverage(position)` 注入
4. **三态输出（异常 / lte(0) / 正常）严格区分**——PRD §7 强平价 ≤ 0 显示 `"0"` 而非 `DEFAULT_TXT`
5. **逐仓 entryPrice 用 raw**——避免 1 tick 偏差
6. **PR-1 78 case 是唯一裁判**——任何 snapshot 漂移即 block，不得 `-u` 一刀切覆盖
7. **不动 #1/#2 的 fee 行为**——即使 reviewer 提议"统一来源"也要拒绝

---

## PR-2 任务建议拆分（14 task）

每个 hook 拆为 2 task：先扩 entity/service 单元测试，再改 hook 调用 + 跑 78 case。

| Phase | Task | 内容 |
|-------|------|------|
| 0 | worktree | 起 `refactor/perpetuals-pr2-migration` |
| 1 | #7 SymbolEntity.formatRiskRate(Static) | 最简单，先做暖身 |
| 2 | #5 AccountRiskService.computeRate | 单纯 static method，无依赖 |
| 3 | #4 Position.getPositionMargin | 实例方法，逐仓/全仓双分支 |
| 4 | #6 Position.getUnrealizedPnlByPriceType | 注意 leverage 注入 |
| 5 | #3 helper resolveEffectiveTakerFeeRate | 三级源 helper（铺垫 #3） |
| 6 | #3 Position.getIsolatedMarginView | 资金安全级，最严格 |
| 7 | #1 LiquidationPriceQueryService | 全仓 / 逐仓双流，依赖 TradingContext |
| 8 | #2 IsolatedLiqPriceForOrderService | 5 业务分支照搬 |
| 9 | hooks 改写（7 个 hook 改成薄 wrapper） | 一气呵成 |
| 10 | 78 case 全跑（必须 0 修改通过） | byte-identical 验收 |
| 11 | trade-core 内 entity/service 单元测试 | 新代码自身的覆盖率 |
| 12 | check-types + 跨包构建 | turbo build |
| 13 | 文档：trade-core/CLAUDE.md 同步新 entity 方法 | 不漏 |
| 14 | 验收 + finishing skill | 收尾 |

**实施顺序原则**：先做 #7/#5（无依赖、最小风险）→ 再做 #4/#6（实例方法）→ 再做 #3（资金安全，需 helper）→ 最后 #1/#2（最复杂、依赖最多）。
