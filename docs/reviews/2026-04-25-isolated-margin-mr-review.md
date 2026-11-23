# 逐仓功能 MR Review（feature/isolate vs main）

> 对比基线：`main`
> Review 日期：2026-04-25
> PRD：飞书文档「逐仓 - P0」
> 前置 review：[2026-04-22-isolated-margin-review.md](./2026-04-22-isolated-margin-review.md)（PRD 映射版）

---

## 概要

| 项目 | 值 |
|------|-----|
| 作者 | leen |
| 分支 | feature/isolate → main |
| 逐仓相关 Commits | ~50 个（过滤自 ~200 个合并提交） |
| 逐仓相关变更文件 | ~70 个（trade-core 域 24 + web 模块 45 + types 3） |
| Review 方式 | 5 个 subagent 并行（domain / hooks / UI / infra / tests） |

**已跳过**：7 个 locale JSON（zh/en 抽样对齐，de/es/fr/it/ja/ru/zh-TW 未逐一抽查）、docs/**、pnpm-lock.yaml、images/**。

## 描述一致性（PRD 映射）

对照前置 review「需求点 ↔ 改动映射」的 11 项需求：模式切换、新功能提醒、调整杠杆文案、开仓预估强平价、持仓/订单列表、调整保证金、二次确认、账户聚合、Signer 绑定、marginMode 传递——代码层面均有实现证据。

**遗留**：
- 触达通知（PRD §6.3 强平推送）不在本 MR 范围，由后端/推送侧交付。
- 二次确认弹窗的"模式"语义偏差（当前 `useMarginMode` 两级判定，PRD 意图是"本次下单所用模式"）。

---

## 🔴 必须修复（Critical）— 生产 blocker

### 1. `useCreateOrder.tsx:441` — `errorToast` 默认值行为反转，下单失败静默丢错 ⚠️ 最严重

```tsx
// 当前（错误）
showToast: errorToast, // undefined 即 false
// 之前
showToast: errorToast !== false, // 未传默认 true
```

**影响**：`useOrderLineActions.ts:85/183/263/294/324/398`、`useClosePositionLogic.ts:89`、`DialogClosePositionByMarket.tsx:104`、`PositionQuickCloseCell.tsx` 多处 `createOrder(params)` 都没传 `errorToast`，**上线后下单失败不再 toast**，用户会误以为下单成功。

**建议**：恢复 `errorToast !== false`；或一次性审查所有调用方显式传 `errorToast: true`。

### 2. `HttpAccountRepositoryV2.ts:10, 48-102` — 裸 axios 绕过响应拦截器，业务错误码静默失败

```ts
import request from "@sigla/http-client";
await request.post("/v2/private/account/setMarginMode", { ... });
```

`@sigla/http-client` 只有请求拦截器（重写 baseURL），**没有响应拦截器**把 `code !== "SUCCESS"` 转成 reject。`setMarginMode / adjustIsolatedMargin` 遇到业务错误（保证金不足、已有持仓、风险超限）会返回 `2xx + { code: "ERR_*", data: null }`，`await` 正常返回 `void`，调用方以为成功。

**建议**：
- 改用 `createApi({ instance: "v2", ... })`（定义在 `apps/web/src/modules/perpetuals/api/user.api.ts`），自动走 `onApiError` 归一化；
- 或在 Repo 内部显式校验 `res.data?.code !== "SUCCESS"` → `throw new ApiError({ code, message })`，保留 code 供 UI 消费。

### 3. `settings.tsx:183` — persist name 改动无迁移，老用户偏好归零

```diff
- name: "trade.settings",
+ name: "perpetuals.settings",
```

Zustand persist 的 `name` 是 localStorage key；改 key 等同于**所有老用户的杠杆、主题、显示列、tab 过滤全部归零**。P0 上线前必须加 `migrate` 从旧 key 读数据。

### 4. `entities.ts:52-65` — `IsolateInfo` 类型定义自相矛盾

```ts
export interface IsolateInfo {
  marginMode: "0" | "1" | 0 | 1;
  // @deprecated 这些字段跟后端又沟通了，是没有的
  // leverage: number;
  // isolatedMargin: number;
  ...
}
// 紧接着 PositionEntry (L534-539) 又把这三个字段加回来
```

**问题**：
1. 注释说"后端没有"，但 `PositionEntry` 又加了 `isolatedMargin / adjustedMargin / isLiquidating`——到底谁是真相？
2. 字段类型是 `number` 而非项目惯用的 `BigNumberString`，一旦 WS 推字符串就会 NaN；
3. `marginMode` 同时允许 `"0" | "1" | 0 | 1` 四种值，`parseMarginMode` 虽然能兜底，但契约过宽。

**建议**：把派生字段（isolatedMargin/adjustedMargin/isLiquidating）从 raw 类型里剥离，放 `PositionEnrichment` 类型，由 `IsolatedMarginCalculator` 产出。

### 5. `IsolatedMarginCalculator.ts:117-127` — `maintenanceMargin` 档位匹配假设升序，无校验

代码依赖 `riskTierList` 按 `positionValueUpperBound` 升序，但没在 JSDoc 声明、也没运行时校验。后端返回乱序时 `lte(upperBound)` 会命中错误档，`quickCalcAmount` 累加链错，**风险率/强平价全错**。

**建议**：方法入口 sort 一次：
```ts
const sortedTiers = [...riskTiers].sort((a, b) =>
  new BigNumber(a.positionValueUpperBound).comparedTo(b.positionValueUpperBound)
);
```

### 6. `MarginMode.ts:36-44 + Position.ts:166-168` — marginMode 静默降级到 CROSS

`Position.marginMode` 兜底：`parseMarginMode(raw) ?? MarginMode.CROSS`。`OrderFactory.buildClosePositionOrderParams:76` 直接用 `marginModeToCode(position.marginMode)` 提交平仓——**逐仓仓位若 marginMode 字段异常/缺失，会被以 CROSS 提交平仓**，引发签名失败或账目错乱。

**建议**：Position.marginMode 缺失时应抛错或警告，而非默认 CROSS；在 PositionFactory 创建时一次 assert。

### 7. `IsolatedMarginGuide.tsx:91` — Popover 吞 ESC / 外部点击

```tsx
<Popover open={open} onOpenChange={() => {}}>
```

硬吞 `onOpenChange`，ESC 键、外部点击、Tab 焦点移出都无法关闭——违反 a11y 惯例，也不符合 PRD"点击消失"的宽松语义。

**建议**：`onOpenChange={(next) => { if (!next) onDismiss(); }}`。

### 8. `useEnsureIsolatedMarginSigner.ts:33-45, 116-122` — 前置检查缺 chainId / contractAddress guard

```ts
chainId: Number(nativeChainId || 0),   // 可能 0
verifyingContract: contractAddress as `0x${string}`, // 可能 undefined
```

`metadata.global.*` 逐字段异步就绪，`isolatedMarginSigner` 已到但 `nativeChainId` 未到时会以 `chainId=0` 发 EIP-712 签名。且 `useEffect` 依赖数组缺 `nativeChainId / contractAddress / signTypedData / setUserV2`，稍后到达时 effect 不会重新调度。

### 9. `IsolatedMarginCalculator.ts:284-287` — `withdrawableMargin` 的 `closingFee` 未对 size 取 abs

其他方法（`unrealizedPnl` / `maintenanceMargin`）做了 `.abs()`，唯独 `closingFee` / `initialMargin` / `positionMargin` / `estimatedLiqPrice` / `marginIncreased/Decreased` 没做。当前所有调用点传的都是已 abs 的正值，但接口 JSDoc 写"约定 size 为正，内部 abs 保险"——契约与实现不符，未来新增调用点直接传 `openSize`（负值）就会炸。

**建议**：方法入口统一 `const absSize = new BigNumber(size).abs();`。

### 10. `AccountRiskService.ts:175-183` — 活跃订单筛选方向反了，导致可用余额放大

```ts
if (o.marginMode === undefined) {
  const posForOrder = positionByContractId.get(o.contractId);
  if (posForOrder?.isIsolated) return false; // 剔除
}
```

**问题**：用户先下全仓挂单（marginMode 可能 undefined，历史数据）→ 切到逐仓 → 这条存量全仓挂单会被**错误当作逐仓剔除**，导致可用余额计算**放大**（不是保守）。注释说"更保守"，方向反了。

**建议**：marginMode 缺失默认视为全仓（保留在 activeOrders 里）。

### 11. `OrderUpdateData / AccountSnapshotData.positionAsset?` — 类型口径与文档矛盾

WS 不推送 `positionAsset`（store 注释、handler 都明确），但类型里仍保留 `positionAsset?: IPositionAsset[]`。新同事容易误写 `data.positionAsset?.forEach(...)` 产生"类型合法却永远 undefined"的坑。

**建议**：从 WS 推送类型里删除 `positionAsset`，只在 HTTP 响应类型里保留。

### 12. `DialogCrossValue.tsx` — 多处代码质量硬伤

- **L48-61**：`LeverageAdjustmentWarnings` props 类型全部隐式 `any`
- **L429**：`crossInput == ""` / `== "0"` 用松散等号（ESLint 会挂 CI）
- **总计 443 行**：超出 200 行拆分阈值，组件内塞 2 个子组件 + 复杂 BigNumber 计算

### 13. `DialogAdjustMargin.tsx:60-67, 220-226` — 弹窗关闭后状态不 reset

`handleOpenAutoFocus` 只在打开时 reset；外部 `onOpenChange(false)` 关闭后再打开会短暂闪 stale state；position 切换（同实例、不同 position）也不 reset。

**建议**：`<DialogAdjustMargin key={position.id}>` 让父组件强制重建，或 effect 监听 `open` reset。

### 14. `useCreateOrder.tsx:120`、`useAdjustMargin.ts:36-40` — 后端错误码 i18n 归一化不完整

- `useUpdateLeverage.ts:53-59` onError 直接用 raw `error.message`，未复用 `marginErrors.ts`；
- `useAdjustMargin.BACKEND_ERROR_CODE_MAP` 是占位注释；
- `useCreateOrder` 自己又写了一份 axios response.data 解包。

**上线前必须对齐**：`ISOLATED_ADJUST_INSUFFICIENT_MARGIN`、`ACCOUNT_UPDATE_LEVERAGE_FAILED_ORDER` 等真实码。

---

## 🟡 建议修改（Suggestion）

### Domain / Calculator

- **`IsolatedMarginCalculator`** 全是 static 方法，语义上是命名空间——应移至 `domain/calculators/` 与 `marginCalculator.ts` 并列，而非 `entities/`。
- **`Position.adjustedMargin`** `Number(raw.adjustedMargin) || 0` 大额 USDT 超 2^53 会丢精度，应返回 string/BigNumber。
- **重复 getter 模板**：Position / Order / HistoricalOrder / PositionTerm 都写了同样的 `parseMarginMode + isIsolated`，应抽 `isIsolatedRaw(raw): boolean` 辅助。
- **`AccountRiskService.calculateAvailableBalance:276-280`** 硬编码精度 6（仅 USDT 对），应从 `collateral.stepSize` 取。
- **`estimatedLiqPrice`** SHORT 分支缺对称守卫 `if (rate.lte(-1)) return 0`。

### Hooks

- **`useIsolatedMargin.ts:134`** `maxAddable: balance` 返回 BigNumber，其他字段都是 string，类型不一致。
- **`useIsolatedLiqPrice`** 未在 hook 内校验 `reduceOnly`，依赖调用方 early-return，规则下沉更稳。
- **`useMarginMode.ts:130-133`** `if (inFlightRef.current) return inFlightRef.current` 去抖语义模糊，应直接 return 或抛 "already switching"。
- **`useAdjustMargin`** 成功后无乐观更新，也没 `invalidateQueries`，ws 延迟会让持仓列短暂显示旧值。
- **`useUpdateLeverage.ts:16/31`** `marginMode` 从 Hook 当前值捕获，应由调用方显式传入（降低隐式依赖）。
- **跨 Hook 工厂函数抽象**：`useLiqPrice` / `useIsolatedMargin` / `useIsolatedLiqPrice` 都各自 `(symbolInfo.riskTierList || []).map(...)` + `defaultTakerFeeRate || "0.0005"`，应抽 `toIsolatedMarginParams(position, ticker, leverage, symbolInfo)` 三处复用。

### UI

- **`DialogCrossValue`（443 行）/ `PositionQuickCloseCell`（373 行）/ `DialogAdjustMargin`（372 行）** 均超 200 行阈值；业务计算全在组件内，应下沉 hook。
- **`TradingModeButtons` / `DialogCrossValue` / `BuySellButtons`** `handleConnectOrEstablishing` 重复 3 次，抽 `useEnsureSigned()`。
- **`PositionMarginCell`** 每行都渲染一个 `DialogAdjustMargin` 实例（表格 N 行即 N 个 Dialog）；应懒渲染 `{open && <DialogAdjustMargin />}` 或走事件总线全局单例。
- **`PositionMarginCell` + / `DialogMarginMode` X 按钮** 缺 `aria-label`。
- **硬编码颜色**：多处 `text-white` / `bg-white` / `bg-[#404040]`——应用 design token。
- **`OrderConfirmationDetails`** 应接收 `marginMode` 作为 prop 而非内部 `useMarginMode()`，避免弹窗开着时用户切换模式造成"显示 ≠ 实际"。
- **`DialogMarginMode`** 内部可直接用 `useMarginMode()`，`updateMarginMode/isPending` 不必从 props 注入。

### Infra / Types

- **API 宽松类型**：`[key: string]: any` 在 indexPrice / 1inch / banner 响应到处出现；`createApi<any, ...>` 也有几处——应改 `unknown` + swagger 字段完整化。
- **`contractIdToMarginMode: Record<string, string>`** 应窄化为 `Record<string, "0" | "1">` 或 `MarginModeCode`。
- **`MarginModeCode`** 应下沉到 `@sigla/types`（而非 trade-core/domain），让 entities/api.types/trade-core 共用。
- **`OrderParamsBuilderV2.build`** 把 `marginMode` 透过 `...rest` 穿透到签名载荷，新人可读性差，应显式解构。
- **`UserUpdater.jsx:844-851`** `useEventListener(user-logout, logoutAll)` 的 broadcast 默认 true，可能与另一处 `logoutAll(false)` 形成循环，待确认。

### 测试

- **`positionMargin` 公式完全无独立测试**（PRD §6.1 三大保证金公式之一）。
- **`withdrawableMargin` 零 SHORT 方向覆盖**——SHORT 的 PnL 符号反转会走不同 `b` 分支。
- **`maintenanceMargin` 缺 tier 3 / tier 边界（lte 经典 off-by-one）/ 超最高档 fallback** 测试。
- **`AccountRiskService` 订单冻结金额**测试太弱（`stats.totalOrderFrozenAmount.gt(0)` 没断言具体值）。
- **`IsolatedMarginCalculator.test.ts:360-378`** 破产分支把探索性代码塞进同一 `it`，OR 式断言误导。
- **`useIsolatedLiqPrice.ts`** 整个 hook 零测试覆盖——PRD §2/§5/§6.b 的 4 场景分支无守护。
- **`MarginModeLabel.test.ts`** 只测了 `normalizeLeverage`，组件本身的 `mode==null`、`withBrackets`、文案拼接分支未测。

---

## 🟢 值得注意（Note）

- **DDD 分层干净**：IsolatedMarginCalculator 纯函数、MarginMode value-object、AccountRiskService 依赖注入，domain 层无反向依赖。
- **`MarginMode.test.ts`** 脏数据防腐（对象/数组/Symbol/BigInt/bool）覆盖教科书级。
- **`AccountRiskService.test.ts:156-319`** 全仓/逐仓口径分离的 5 个场景断言质量高。
- **`DialogAdjustMargin.tsx:44-50, 200-202`** 跨合约上下文防御（禁用 `useCurrentSymbol`）注释清晰，值得作为其他列级 Dialog 的范式。
- **`PerpetualsPrivateWebSocketProvider.tsx`** 改动全是格式化噪声 + 丢末尾换行，建议还原（与业务修改分开提交）。
- **新增 i18n key `positionsMargin_isolated`** 已定义但无引用（DialogCrossValue 仍用 `positionsMargin_lv`）——冗余 key 或漏切换。
- **`trade.api.ts:63-66`** `filterBeginTimeInclusive` 字段名替换没向后兼容，需确认后端 alias 周期。

---

## 需求一致性（对照 PRD）

| PRD 需求 | 完成度 | 备注 |
|---|---|---|
| §四/§八 模式切换入口 | ✅ | 前端短路 + 后端拒绝错误码已归一化 |
| §八 新功能提醒 | ✅ | localStorage 标记，但 Popover ESC 被吞（C7） |
| §八 调整杠杆文案（逐仓） | ✅ | 6 场景公式对齐 PRD |
| §八 开仓预估强平价 | ✅ | 4 场景 + 3 种取值；但 hook 零测试覆盖 |
| §八 持仓列风险率/逐仓标签/保证金 icon | ✅ | 列默认选中、Tooltip 到位 |
| §八 调整保证金弹窗 | ✅ | 公式对齐 PRD；但弹窗 state 不 reset（C13） |
| §八 二次确认模式展示 | ⚠️ | 语义偏差：代码用 useMarginMode 两级判定，PRD 是"本次下单模式" |
| §八 订单/持仓历史模式标签 | ✅ | 5 处入口复用 MarginModeLabel |
| §6.1 账户公式含逐仓 | ✅ | AccountRiskService 全/逐仓口径分离（2026-04-22 已修） |
| §6.1 公式（风险率/强平价/杠杆/可转出） | ✅ | 公式实现对齐 PRD；但 tier sort 未保障（C5） |
| §6.3 触达通知 | ❌ | 不在本次范围（推送侧实现） |
| Signer 自动绑定（specs） | ✅ | 但 chainId guard 缺失（C8） |
| 账户公式（可用保证金扣逐仓占用） | ⚠️ | 订单过滤方向反了（C10） |

---

## 测试评估

**充分度：基本够** —— 核心公式 6 场景（`IsolatedMarginCalculator.test`）、`MarginMode` 防腐、`AccountRiskService` 账户口径都有扎实断言（总计 1,118 行测试）。但有 3 处缺口：`positionMargin` 公式无独立测试、`withdrawableMargin` 零 SHORT 覆盖、`useIsolatedLiqPrice` 整个 hook 无测试。`MarginModeLabel.test.ts` 名不副实（只测工具函数）。

---

## 已有讨论备注

前置 PRD review（`docs/reviews/2026-04-22-isolated-margin-review.md`）中已定性的 P1：

1. ✅ formatRiskRate 统一 ROUND_FLOOR（已修）
2. ✅ DialogAdjustMargin / useIsolatedMargin 强平价 "floor"（已修）
3. ✅ AccountRiskService 全/逐仓口径分离（已修，含 520 行测试）
4. ❌ **adjustMargin 错误码 i18n 归一化** —— 本次 review 再次确认仍未落地（C14）
5. ❌ **二次确认弹窗模式语义二次对齐** —— 未处理
6. 🟢 非 zh/en 的 7 个 locale 文件 —— 本次未抽查

---

## 总结

**不建议直接合并**。逐仓功能骨架已完整落地，DDD 分层、公式实现、国际化覆盖、核心测试都达到了 P0 质量基线。**但有 3 个生产硬伤必须先修**：

1. **`useCreateOrder.errorToast` 行为反转**（下单失败静默吞错，直接影响所有订单路径，风险最高）；
2. **`HttpAccountRepositoryV2` 裸 axios 无错误拦截**（`setMarginMode / adjustIsolatedMargin` 业务错误码静默失败）；
3. **`settings.tsx` persist name 无迁移**（所有老用户偏好归零）。

加上 domain 层的防御性缺口（tier 未排序、size 未 abs、marginMode 静默降级）和 UI 层的 a11y 问题（Popover 吞 ESC、按钮无 aria-label），建议：

- 这 14 个 Critical 全部修掉；
- Suggestion 中的"组件拆分 / hook 抽象 / 错误码归一化"可作为 follow-up MR 处理；
- 测试缺口至少补 `positionMargin` + `withdrawableMargin SHORT` + `useIsolatedLiqPrice` 骨架测试。
