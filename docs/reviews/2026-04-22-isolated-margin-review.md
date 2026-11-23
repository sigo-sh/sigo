# 逐仓（Isolated Margin）改动回顾

> 关联 PRD：[../isolated-margin-prd.md](../isolated-margin-prd.md)
> 对比基线：`feature/perp-v2`（merge-base `250a3bf82`）
> 执行日期：2026-04-22

## 摘要

本分支 25 个提交围绕逐仓保证金能力交付，核心链路（模式切换 / 杠杆 / 强平价 / 风险率 / 手动增减保证金）已在 `@sigla/trade-core` 落成领域实体，前端 Web 模块 `apps/web/src/modules/perpetuals/**` 做到"展示 + 编排"分离，WS 订阅 + `positionAsset` store 已就位。

**主要风险点**：

1. 调整保证金弹窗目前**未显式接入后端错误码映射**（`setMarginMode` 已做 `HAS_POSITION / HAS_ORDER` 归一），需要补 `ISOLATED_ADJUST_`* 码。
2. PRD §6.3 触达通知（强平推送）未在本次改动中出现，看起来由后端 / 推送侧负责，需交叉确认。

> **已澄清**：`adjustIsolatedMargin` 的 L2 签名由网关 `gateway-wallet` 用平台共享 signer
> （`metadata.global.isolatedMarginSigner`）代签，前端**只传** `accountId / contractId / amount` 三个字段（已联调通过，对齐 swagger）。

---

## 🛠 2026-04-22 后端接口定版修复（补充）

后端交付 `HTTP getAccountAsset 接口规范.pdf` 和 `WS Private 接口规范.pdf`。关键差异：**WS Snapshot / ORDER_UPDATE 不推送 `collateralAssetModelList / positionAssetList` 聚合视图，只推原始字段**。同时 HTTP 的聚合视图是**全仓口径**（逐仓不参与 `totalEquity / IMR / riskValue`）。

据此本次追加 3 处修复（P0 · 已落地）：

1. **`AccountRiskService.calculateCollateralStats` 全仓/逐仓口径分离**（`packages/trade-core/src/domain/services/AccountRiskService.ts`）
   - 逐仓分支：`totalEquity += isolatedPositionMargin + unrealizedPnl`，**跳过 IMR / 维持保证金**
   - 全仓分支：保持原逻辑
   - 新增 `packages/trade-core/src/tests/AccountRiskService.test.ts` 覆盖 6 个场景：纯全仓 / 纯逐仓 / 混合 / 逐仓亏损 / 逐仓空仓位 / 可用余额
2. **`useIsolatedMargin` 去掉 `positionAsset` fallback**（`apps/web/src/modules/perpetuals/hooks/useIsolatedMargin.ts`）
   - 统一用 `IsolatedMarginCalculator` 基于最新 `oraclePrice + 原始字段` 实时计算
   - 避免 HTTP 首次返回后 positionAsset 变成"僵尸值"
3. **WS handler 清理 `positionAsset`**（`apps/web/src/modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.ts`）
   - 从 `accountFields / getIdField` 中移除 `positionAsset`
   - 注释说明 WS 不推送此字段

**HTTP adapter**（原 P1）：核查后 perpetuals 模块并未接入 HTTP `getAccountAsset` 拉取 `positionAssetList / collateralAssetModelList`，store 字段 `positionAsset` 始终为空数组。不需要新增 adapter；已在 store 类型声明处补上警告注释。

**跟踪项（后端修）**：WS Snapshot 过滤条件 `openSize != 0` 导致"逐仓空仓位"（`openSize=0 && marginMode=1`）不推送（见 PDF §BUG）。前端 `marginMode` 来源是 `account.contractIdToMarginMode`（account 对象 WS 正常推送），按钮状态不受影响，**不做前端兜底**，等后端修为 `openSize != 0 || isIsolatedMargin`。

---

## 一、需求点 ↔ 改动映射

### 需求 1 · 保证金模式切换入口（PRD §四、§八 · TradingModeButtons / DialogMarginMode）

- **完成度**：已完成
- **实现证据**：
  - 入口按钮：`apps/web/src/modules/perpetuals/components/createOrder/TradingModeButtons.tsx`（L46 `useMarginMode`，L100 `<DialogMarginMode>`）
  - 弹窗交互：`apps/web/src/modules/perpetuals/components/createOrder/DialogMarginMode.tsx`（L40-69 `handleConfirm`）
  - 业务 hook：`apps/web/src/modules/perpetuals/hooks/useMarginMode.ts`
    - L82-92：`marginMode` 两级判定（有持仓 → `currentPosition.marginMode`；否则 → `currentActiveAccount.contractIdToMarginMode[contractId]`）
    - L96-164：`updateMarginMode` 走 EIP-712（`SetMarginPreferenceParams` primaryType），成功后不写本地状态，依赖 WS trade-event 回推
  - 后端错误码映射：L32-36 `BACKEND_ERROR_CODE_MAP`（`ISOLATED_SET_MODE_HAS_POSITION → HAS_POSITION`、`ISOLATED_SET_MODE_HAS_ORDER → HAS_ORDER`），i18n key `marginMode.cannotSwitch.`*
- **注意**：前端短路仅在"切换到当前模式"时直接 return（L99），其余持仓/未成交单校验全部交由后端（PRD §6.2.1 逻辑交给后端实现）。

### 需求 2 · 新功能提醒（PRD §八 · 新功能提醒）

- **完成度**：已完成
- **实现证据**：`apps/web/src/modules/perpetuals/components/IsolatedMarginGuide.tsx`
  - L18 定义 `GUIDE_STORAGE_KEY`（值为 `isolated-margin-guide-v1`）+ `useLocalStorageState` 持久化首次展示状态
  - L22 `visible = !dismissed && isSigned`，点击按钮 → `dismiss()`
  - i18n：`isolatedMargin.guide.title` / `isolatedMargin.guide.dismiss`
- **差异**：PRD 文案是"保证金模式已支持逐仓，点击查看"，代码 i18n 完全对齐。

### 需求 3 · 调整杠杆弹窗保证金增减文案（PRD §八 · 逐仓调整杠杆；§6.1 杠杆公式）

- **完成度**：已完成
- **实现证据**：`apps/web/src/modules/perpetuals/components/createOrder/DialogCrossValue.tsx`
  - L119-138 `isolatedDeltaMargin`：调用 `IsolatedMarginCalculator.marginIncreasedOnLeverageChange` / `marginDecreasedOnLeverageChange`
  - L141-150 `crossDeltaMargin`：保留全仓原逻辑不动
  - L153 `deltaMargin = effectiveIsIsolated ? isolatedDeltaMargin : crossDeltaMargin`
  - L161-170 `isolatedPositionMargin` 用**当前杠杆**算仓位保证金（不取 `crossInput`），对齐 PRD "仓位保证金" 字段语义
  - L189-192 `invalid` 校验：逐仓模式仅在"调低杠杆且需增加保证金 > 可用余额"时 true
  - L49-103 `LeverageAdjustmentWarnings` 分支：
    - `isIsolated + isLoweringLeverage` → `adjustTipsAddWithMargin_isolated`
    - `isIsolated + 提高杠杆` → `adjustTipsReleaseWithMargin_isolated`（附"可手动转出"说明）
    - `failedKey = "adjustFailedTips_isolated"`
- **公式校验**：
  - 增加保证金：`abs(min(0, entryPrice*size/oldLev + adjustedMargin - entryPrice*size/newLev))` → `IsolatedMarginCalculator.marginIncreasedOnLeverageChange` (L203-215)
  - 减少保证金：`max(0, entryPrice*size/oldLev + min(0, adjustedMargin) - entryPrice*size/newLev)` → `marginDecreasedOnLeverageChange` (L221-234)
  - **与 PRD 完全一致**
- **测试覆盖**：`packages/trade-core/src/tests/IsolatedMarginCalculator.test.ts` 覆盖 PRD 全部 6 个场景（scenario 1-6 + 杠杆不变兜底）。

### 需求 4 · 开仓预估强平价（PRD §八 · 交易面板；§6.1 §6.b）

- **完成度**：已完成
- **实现证据**：
  - Hook：`apps/web/src/modules/perpetuals/hooks/useIsolatedLiqPrice.ts`
    - L62-79 PRD §2.a/§2.b 无效值 & 最小下单数量守护
    - L83-92 风险档 `riskTierList` 缺失即 PRD §2.d 接口失败
    - L102-150 `加仓 / 减仓 / 全平 / 先平后开` 四场景分支（对齐 PRD §6.b.i / §6.b.ii / §5.a / §6.b.iii）
    - L153-167 PRD §2.c 净敞口价值 > 当前杠杆档上限 → `--`
    - L170-181 传 `oraclePrice = orderPrice`（PRD §6.b "维持保证金率按下单价格×持仓数量对应档位"）
    - L183-188 PRD §7 `result ≤ 0 → 显示 "0"`
  - 展示组件：`apps/web/src/modules/perpetuals/components/createOrder/EstimatedLiquidationPrice.tsx`
    - `getExecutionPrice` 按 PRD §6.b：限价→委托价、市价→对手价（OrderBook 节流过）、条件市价→触发价
    - `draft.reduceOnly` → 直接 return null（PRD §4 勾选只减仓隐藏）
  - 使用 `useThrottledOrderBookEntity(1000)` 满足 PRD §1 "1s 计算 1 次"
- **核心公式**：`IsolatedMarginCalculator.estimatedLiqPrice`
  - 多仓：`[entry*(1-1/lev) - (adjMargin+quickCalc)/size] / (1-rate)`
  - 空仓：`[entry*(1+1/lev) + (adjMargin+quickCalc)/size] / (1+rate)`
  - 精度：前端以 `symbolInfo.formatPriceFormatted(n, "floor")` 向下取整（对齐 PRD §6.1 ④）

### 需求 5 · 仓位信息展示（PRD §八 · 持仓仓位）

- **完成度**：已完成
- **实现证据**：
  - 逐仓标签：`apps/web/src/modules/perpetuals/components/position/components/cells/MarginModeLabel.tsx`（复用于活动订单/历史订单/持仓历史）
    - `useActiveOrderColumns.tsx`、`useHistoricalOrderColumns.tsx`、`ClosePositionForm.tsx` 均引用
  - 保证金字段 + 调整 icon：`PositionMarginCell.tsx` L18-33（`data.isIsolated` 时显示 `addCircleSvg` 打开 `DialogAdjustMargin`）
  - 风险率列：`RiskRateCell.tsx`
    - 全仓：`useAccountRiskRate()` → 与账户风险率一致（对齐 PRD）
    - 逐仓：`IsolatedMarginCalculator.riskRate(params)`，`formatRate` 超 100% 夹到 100%（L13-18）
  - 风险率说明浮层：`RiskRateColumnName.tsx` Tooltip，i18n `position.riskRate.tooltip`
  - 表格列接入：`usePositionColumns.tsx` L111-119 新增 `riskRate` 列（默认排在 `liqPrice` 后，`margin` 前，与 PRD "默认排在预估强平价后面" 一致）
- **公式校验**：`IsolatedMarginCalculator.riskRate` (IsolatedMarginCalculator.ts L141-162) = `维持保证金 / (仓位保证金 + 未实现盈亏)`，分母 ≤ 0 时按破产兜底返回 1，对齐 PRD §6.1。

### 需求 6 · 手动增/减保证金（PRD §八 · 逐仓调整保证金弹窗；§6.1 逐仓可转出保证金）

- **完成度**：已完成（L2 签名由后端 gateway-wallet 代签，前端不参与）
- **实现证据**：
  - UI：`apps/web/src/modules/perpetuals/components/position/dialogs/DialogAdjustMargin.tsx`
    - L35-48 按入参 `position` 获取上下文（跨合约安全，注释强调过 — 禁止 `useCurrentSymbol`）
    - L60-64 `currentMax`：`add → maxAddable (balance)`；`remove → withdrawableMargin`
    - L74-103 `newEstimatedLiqPrice`：输入变化时实时重算，走 `IsolatedMarginCalculator.estimatedLiqPrice(params with newAdjusted)`
    - L127-146 输入 clamp、滑竿 0~100%、精度 `quoteCoinPrecision` 向下取整（对齐 PRD）
    - L157-176 确认：空值提示 / `precision` 缺失禁用按钮 / `amount = ±inputValue`
  - Hook：`apps/web/src/modules/perpetuals/hooks/useAdjustMargin.ts`
    - `HttpAccountRepositoryV2.adjustIsolatedMargin` → `POST /v2/private/account/adjustIsolatedMargin`
    - Input：`{accountId, contractId, amount}`，L2 签名由网关 `gateway-wallet` 用平台共享 signer（`metadata.global.isolatedMarginSigner`）代签，前端不签。
  - 最大可转出：`useIsolatedMargin.ts` L68-72 优先取 `positionAsset.isolatedTransferableMargin`，fallback 到 `IsolatedMarginCalculator.withdrawableMargin`（对齐 PRD §6.1 "逐仓可转出保证金" 公式：`max(0, min(posMargin-maintMargin-closingFee, posMargin+pnl-oraclePrice*size/leverage))`）
- **⚠️ 残留风险**：
  - 调整失败未做 i18n 错误码归一化（只是 `error?.message`），PRD §6.2.3 "转入转出判断逻辑" 由后端负责，前端已知码要做类似 `setMarginMode` 的映射（P1）。

### 需求 7 · 二次确认弹窗保证金模式展示（PRD §八 · 二次确认弹窗）

- **完成度**：已完成
- **实现证据**：`apps/web/src/modules/perpetuals/components/OrderConfirmationDetails.tsx`
  - `OrderConfirmationTitle` L91-103 `useMarginMode()` → `t("marginMode.isolated" | "marginMode.cross") + leverage + x`
- **注意**：PRD 要求"根据交易对当前选择的保证金模式"，当前取的是 `useMarginMode()` 两级判定值（有持仓时以仓位为准），属于更准确的行为，**但**如果开仓前用户切换过模式，展示的是当前合约的当前模式，不是"本次下单将使用的模式"，需要和 PRD 作者二次对齐（小风险）。

### 需求 8 · 当前订单 / 历史订单 / 持仓历史 保证金模式展示（PRD §八）

- **完成度**：已完成
- **实现证据**：
  - 活动订单：`useActiveOrderColumns.tsx` L60 在 `contractColumn` 下增加 `<MarginModeLabel mode={order.raw.marginMode} />`
  - 历史订单：`useHistoricalOrderColumns.tsx`（同文件修改）
  - 历史平仓：`PositionHistoryMarketCell.tsx`
  - 平仓表单：`ClosePositionForm.tsx` L77-80（标题文案包含模式）
  - MarketCell 顶层：`cells/MarketCell.tsx`

### 需求 9 · 账户公式包含逐仓仓位（PRD §6.1 账户公式、§6.2.5 ③ ④）

- **完成度**：已完成（前端自算聚合视图）
- **说明**：后端 `WS Private 接口规范.pdf` 定版后明确 **WS 不推送 `positionAsset / collateralAsset` 聚合视图**，HTTP `getAccountAsset` 的聚合视图又是**全仓口径**（逐仓不计入）。按文档"前端需要自行计算的值"章节，账户级聚合改为前端实时计算。
- **实现证据**（2026-04-22 修复）：
  - `packages/trade-core/src/domain/services/AccountRiskService.ts`：按 `p.isIsolated` 分支
    - 逐仓：`totalEquity += isolatedPositionMargin + unrealizedPnl`，不累加 IMR / 维持保证金
    - 全仓：保留原有累加逻辑
  - `apps/web/src/modules/perpetuals/hooks/useIsolatedMargin.ts`：统一走 `IsolatedMarginCalculator`（风险率 / 强平价 / 仓位保证金 / 可转出），不再读 store `positionAsset`
  - `packages/trade-core/src/tests/AccountRiskService.test.ts`：覆盖纯全仓 / 纯逐仓 / 混合 / 逐仓亏损 / 逐仓空仓位 / 可用余额场景
- **链式影响**（自动生效）：
  - `useUserPrivateInfo.totalAssets` / `.balance` → 账户总资产、可用余额
  - `useAccountRiskRate` → 账户风险率 + 全仓行风险率
  - `useLiqPrice`（全仓强平价，依赖 totalEquity）

### 需求 10 · 逐仓 Signer 自动绑定（docs/specs/2026-04-20-isolated-margin-signer-design.md）

- **完成度**：已完成
- **实现证据**：
  - Hook：`apps/web/src/hooks/useEnsureIsolatedMarginSigner.ts`
    - 前置检查：`accountId / isolatedMarginSigner / isolatedMarginSignPermission / embeddedWalletAddress`
    - EIP-712 `SetSignerPermissionsTxParams` 签名（与 `UpdateSigners.tsx` 模式一致），成功后写回 `state.currentActiveAccount.signers/signerPermissions`
  - 挂载：`apps/web/src/modules/layout/components/UserUpdater.jsx`（调用 `useEnsureIsolatedMarginSigner`）
  - 类型：`packages/types/src/metadataV2.type.ts` L43-45 新增 `isolatedMarginSigner / isolatedMarginSignPermission`

### 需求 11 · OrderFactory / UpdateLeverage 传 marginMode（后端下单需要区分）

- **完成度**：已完成
- **实现证据**：
  - `packages/trade-core/src/domain/services/OrderFactory.ts` L7/76：`marginMode: marginModeToCode(position.marginMode)` 从仓位推断
  - `OrderParamsBuilderV2.ts` L64/96/141 `marginMode?: MarginModeCode` 入参贯穿
  - `useCreateOrder.tsx` L98-106 `orderParams.marginMode = options.marginMode || marginModeToCode(marginMode)` fallback 当前合约模式
  - `useUpdateLeverage.ts` L27 `marginMode: marginModeToCode(marginMode)` 同步后端

---

## 二、分析维度

### 2.1 API 对接（基于 `HttpAccountRepositoryV2`）


| 接口                                                 | 状态           | 文件 / 证据                                                                                         |
| -------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------- |
| `POST /v2/private/account/setMarginMode`           | 已联调（L2 签名真实） | `HttpAccountRepositoryV2.setMarginMode`；`useMarginMode` EIP-712 走 privy embedded wallet         |
| `POST /v2/private/account/adjustIsolatedMargin`    | 已联调（网关代签 L2） | `useAdjustMargin.ts` 只传 `accountId / contractId / amount`，L2 签名由 `gateway-wallet` 用平台共享 signer 代签 |
| `POST /v2/private/account/updateLeverageSetting`   | 已联调          | `HttpAccountRepositoryV2.updateLeverage` 带 `marginMode`                                         |
| WS `trade-event` / `Snapshot` → `positionAsset` 推送 | 已联调          | `usePerpetualsPrivateWsMessageHandler` `accountFields` 包含 `positionAsset`                       |


### 2.2 国际化覆盖

新增 16 个 key，中英文双语均已补齐（抽样验证 `zh-CN.json` L2727-2763 / `en-US.json` L2530-2556）：

- `marginMode.`*（title / cross / isolated / crossMode / isolatedMode / switchConfirm / cannotSwitch.{hasPosition|hasOrder|noWallet}）
- `isolatedMargin.`*（adjustTitle / currentMargin / estLiqPrice / increase / decrease / maxIncrease / maxDecrease / inputPlaceholder / emptyAmount / precisionMissing / adjustSuccess / guide.title / guide.dismiss）
- `position.riskRate` / `position.riskRate.tooltip`
- `adjustTipsAddWithMargin_isolated` / `adjustTipsReleaseWithMargin_isolated` / `adjustFailedTips_isolated`
- `positionsMargin_isolated`
- `accountMode.isolated.`*（descTitle / desc / notAvailable）

**待确认**：其他 7 个语言文件（de/es/fr/it/ja/ru/zh-TW）也都在 diff 中修改，但本次未逐一抽查所有 key 是否同步（建议用 `scripts/check-i18n.sh <key>` 机械核一遍，尤其是新增的 `isolatedMargin.`* / `adjustTipsXxx_isolated` / `marginMode.cannotSwitch.`*）。

### 2.3 类型安全

- 领域类型：`packages/trade-core/src/domain/value-objects/MarginMode.ts` 新增 `MarginMode` enum、`MarginModeCode` literal、三个互转辅助函数
- 共享类型：`packages/types/src/entities.ts` L527-531 新增 `marginMode / isolatedMargin / adjustedMargin` 字段；L914、L1665 订单 / 成交字段补 `marginMode?: "0" | "1"`
- 元数据：`metadataV2.type.ts` L43-45 `isolatedMarginSigner / isolatedMarginSignPermission`
- `any` 噪音：`RiskRateCell.tsx` L38-40 存在 `(symbolInfo as any).riskTierList` / `(symbolInfo as any).defaultTakerFeeRate`，属于 SymbolEntity 领域类型缺口，建议后续在 `SymbolEntity` 上补 getter（小瑕疵，不阻塞）

### 2.4 模块依赖影响

命中共享路径但都是对逐仓能力的扩展，没有引入循环：

- `packages/trade-core/src/domain/entities/IsolatedMarginCalculator.ts`（新增）→ 新出口由 `domain/index.ts` 暴露
- `packages/trade-core/src/domain/value-objects/MarginMode.ts`（新增）→ 同上
- `packages/trade-core/src/domain/entities/Position.ts` 新增 `marginMode / isIsolated / adjustedMargin / isolatedInitialMargin` getter，兼容 raw 缺失（默认 `CROSS` / `"0"`）
- `apps/web/src/stores/perpetuals/user.ts` 扩展 `positionAsset` 字段与 selector，所有订阅 `positionAsset` 的地方可直接使用
- `apps/web/src/modules/layout/components/UserUpdater.jsx` 新增 `useEnsureIsolatedMarginSigner()` 挂载，登录后静默执行

---

## 三、需要立即处理的问题


| #    | 问题                                                          | 位置                                                                                 | 建议                                                                                                                   |
| ---- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| P1 ✅ | 账户总览 vs 持仓列「风险率」取整策略漂移                                      | `RiskRate.tsx`（`toPercentString`=round）vs `RiskRateCell.formatRate`（`ROUND_FLOOR`） | **已修复**：抽取 `formatRiskRate` 到 `modules/perpetuals/utils/formatRiskRate.ts`，两处统一 `ROUND_FLOOR`，PRD「全仓风险率 = 账户风险率」语义成立 |
| P1 ✅ | 调整保证金弹窗 vs 持仓列「强平价」取整漂移（0.01 偏差）                            | `useIsolatedMargin.ts` L95 / `DialogAdjustMargin.tsx` L119（无 `"floor"` 第二参）        | **已修复**：两处 `formatPriceFormatted` 补上 `"floor"` 参数，与 `useLiqPrice.ts` 持仓列行为对齐，PRD §6.1 ④「强平价向下取整」成立                   |
| P0 ✅ | WS 不推送 `positionAsset` / `collateralAsset` 聚合视图，前端仍优先读 → 陈旧值 | `useIsolatedMargin.ts`、`AccountRiskService.ts`、`usePerpetualsPrivateWsMessageHandler.ts` | **已修复**（2026-04-22）：`useIsolatedMargin` 不再读 `positionAsset`，统一计算；`AccountRiskService` 全仓/逐仓口径分离；WS handler 移除 `positionAsset` 字段 |
| P1   | `adjustMargin` 缺后端错误码归一化                                    | `useAdjustMargin.ts` + `DialogAdjustMargin.handleConfirm`                          | 参考 `useMarginMode` 做 `BACKEND_ERROR_CODE_MAP`，常见码应包含"保证金不足"/"仓位风险超限"等                                                |
| P1   | 二次确认弹窗的保证金模式语义与 PRD 细节差异                                    | `OrderConfirmationDetails.OrderConfirmationTitle`                                  | 与 PRD 作者确认：展示"合约当前模式"还是"本次下单模式"，如果后者，改为 `options.marginMode` 优先                                                      |
| P2   | `SymbolEntity` 缺少 `riskTierList / defaultTakerFeeRate` 显式类型 | `RiskRateCell.tsx`                                                                 | 在 `SymbolEntity` 上补 getter，消除 `as any`                                                                               |
| P2   | 7 个非 zh/en 的 i18n 文件未逐一抽查                                   | `apps/web/src/locales/*.json`                                                      | 用 `scripts/check-i18n.sh` 把本次新增 16 个 key 跑一遍                                                                         |


---

## 四、自测清单

> 覆盖 PRD 的核心交互路径，结合此次改动设计。

### 4.1 保证金模式切换

1. 未登录：点击"全仓模式"按钮 → 出现连接钱包弹窗（无持仓 + 未登录分支）
2. 已登录 + 空仓：切换 `全仓 → 逐仓` → EIP-712 签名弹窗 → 成功后按钮文案变成"逐仓模式"
3. 已登录 + 有持仓：切换对向模式 → 后端返回 `ISOLATED_SET_MODE_HAS_POSITION` → 弹 toast "当前合约存在全仓仓位，无法切换为逐仓"
4. 已登录 + 有未成交单：同上，文案 `ISOLATED_SET_MODE_HAS_ORDER`
5. 切到当前模式：点击 `确定` → 前端短路 return，不发请求

### 4.2 首次引导

1. 清 localStorage → 登录后进入合约页 → 全仓模式按钮下方 Popover 展示"保证金模式已支持逐仓，点击查看"
2. 点击"知道了" → 消失
3. 再次刷新 → 不再出现（`isolated-margin-guide-v1`）

### 4.3 调整杠杆（逐仓）

对照 PRD 6 个场景（`IsolatedMarginCalculator.test.ts` 已覆盖，UI 需亲自点一遍）。

> 基准：`ETHUSDC`、开仓均价 3000、2 ETH、`posValue = 6000 USDC`（数字从 PRD 原 BTC 案例按 1/10 等比缩放）。


| 场景  | 初始 adjMargin (USDC) | 新杠杆   | 期望文案             |
| --- | ------------------- | ----- | ---------------- |
| 1   | 800（调低）             | 10→5  | 无提示              |
| 2   | 200（调低）             | 10→5  | 增加 400 USDC      |
| 3   | -500（调低）            | 10→5  | 增加 1100 USDC     |
| 4   | 200（调高）             | 10→20 | 减少 300 USDC，留在仓位 |
| 5   | -200（调高）            | 10→20 | 减少 100 USDC，留在仓位 |
| 6   | -500（调高）            | 10→20 | 无提示              |


- 余额不足：场景 3 且 balance < 1100 USDC → 红色文案"账户中保证金不足"
- 有未成交单：文案 `ACCOUNT_UPDATE_LEVERAGE_FAILED_ORDER`

### 4.4 开仓预估强平价

结合 PRD §5 / §6.b。基准：`ETHUSDC`、逐仓、持多仓 1 ETH（开仓均价约 3000，杠杆 10x）：

1. 无输入价格/数量 → `--`
2. 数量 < `minOrderSize` → `--`
3. 只减仓勾选 → 整个字段隐藏
4. 持多仓 1 ETH：
  - 下买单 1 ETH → 买入展示多仓 2 ETH 的强平价
  - 下卖单 0.5 ETH → 卖出展示多仓 0.5 ETH 的强平价（`adjustedMargin × (1-0.5/1)` 按比例释放）
  - 下卖单 1 ETH → 卖出 `--`（全平）
  - 下卖单 2 ETH → 卖出展示空仓 1 ETH 的强平价（先平后开，`adjMargin=0`）
5. 限价 / 市价 / 限价条件 / 市价条件 下单价格切换验证（`getExecutionPrice` 四分支）
6. 风险档位上限超限：输入大 size 使 `用户持仓价值+本次下单价值 > 风险档上限` → `--`

### 4.5 手动调整保证金

1. 增加保证金：滑到 50% → 输入框 = `maxAdd * 0.5` 向下取整；确认后 toast "调整成功"，position.adjustedMargin 增加，风险率变化
2. 减少保证金：滑到 100% → 等于 `withdrawableMargin`（对照 PRD 公式：`max(0, min(posMargin-maintMargin-closingFee, posMargin+pnl-oraclePrice*size/leverage))`）
3. 弹窗内 `estLiqPrice` 随输入实时变化（`IsolatedMarginCalculator.estimatedLiqPrice` with new adj）
4. 跨合约打开弹窗（从 portfolio 点不同合约仓位）：弹窗内 contractName、leverage、precision 都跟随仓位合约，不是当前盘面合约
5. 后端失败场景（保证金不足 / 仓位风险超限）：toast 文案目前是后端原始 `error.message`，P1 待归一化后应显示 i18n 文案

### 4.6 仓位列表展示

1. 持仓表头有"风险率"列，默认排在强平价后
2. 鼠标移入列头 → 显示风险率说明浮层
3. 全仓行风险率 = 账户风险率（对照 `AccountSummary` 上方的账户风险率一致）
4. 逐仓行风险率 = 各自独立计算，多仓/空仓互不影响
5. 保证金列：逐仓行金额右边出现 `+` icon，点击打开调整保证金弹窗
6. 保证金单元格下方显示 `(全仓)` / `(逐仓)`
7. 订单列表（活动 / 历史）和持仓历史：合约名下方显示模式 badge

---

## 五、交付完成度汇总


| 需求点             | PRD 位置      | 完成度     | 备注                                    |
| --------------- | ----------- | ------- | ------------------------------------- |
| 模式切换入口          | §四、§八       | 已完成     | 前端短路 + 后端拒绝                           |
| 新功能引导           | §八          | 已完成     | localStorage 标记                       |
| 调整杠杆文案（逐仓）      | §八、§6.1     | 已完成     | 6 场景测试覆盖                              |
| 开仓预估强平价         | §八、§6.b     | 已完成     | 4 场景 + 3 种价格取值                        |
| 持仓列 - 风险率       | §八          | 已完成     | 浮层 + 全/逐仓分支                           |
| 持仓列 - 逐仓标签      | §八          | 已完成     | 复用 `MarginModeLabel`                  |
| 仓位保证金 + icon 入口 | §八          | 已完成     | `PositionMarginCell`                  |
| 调整保证金弹窗         | §八、§6.1     | 已完成     | L2 签名由网关 `gateway-wallet` 代签，前端只传 3 个字段 |
| 二次确认模式展示        | §八          | 已完成     | 语义需二次对齐（P1）                           |
| 订单 / 持仓历史模式标签   | §八          | 已完成     | 5 处入口                                 |
| 触达通知            | §6.3        | 未在本次范围  | 推送侧实现                                 |
| 账户公式（含逐仓）       | §6.1、§6.2.5 | 已完成      | WS/HTTP 定版后改为前端自算聚合视图（2026-04-22 修复）  |
| Signer 自动绑定     | specs       | 已完成     | `useEnsureIsolatedMarginSigner`       |


---

## 六、后续动作建议

1. **P1**：补齐 `adjustIsolatedMargin` 的错误码 i18n 归一化（`ISOLATED_ADJUST_INSUFFICIENT_MARGIN` 等）
2. **P1**：与 PRD 作者确认二次确认弹窗展示语义
3. **跟踪**：后端 WS snapshot 逐仓空仓位过滤 bug（`openSize != 0 || isIsolatedMargin`），见 `docs/WS Private 接口规范.pdf`。前端 `marginMode` 按钮状态不受影响，**不做前端兜底**
3. 上线前跑：`pnpm check-types`、`pnpm test`（`IsolatedMarginCalculator.test.ts` 至少应过）、按 §四 自测清单全量手动跑一遍
4. 建议加的自动化测试：`useIsolatedLiqPrice` 的四场景单测（加仓 / 减仓 / 全平 / 先平后开）