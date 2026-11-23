# P1 — Account 生产化 + Perps 写路径真实化 执行计划

> **给代理工作者**：调用 `subagent-driven-development` / `executing-plans` 逐任务实现。`- [ ]` 追踪。
> **前序**：P0 perps 垂直切片 tracer 已收官（`completed/2026-06-06-perps-vertical-slice-tracer`）。蓝图：[`CONTEXT-MAP.md`](../../../../CONTEXT-MAP.md) + ADR-0007/8/9。

**目标**：把 **Account** 从 P0 的 tracer 级 `createTradingSigner` 升级为**真生产 context**（live Privy 派生 signer + 网络切换重建 + Enable Trading 门控），让 **Perps 写路径接真 Account 提真实订单**（limit + market + tif），**退役 P0 写 tracer**，并**收敛 write 侧双份代码**。

**架构**：延续 strangler-fig。新写路径与旧 `useCreateOrder→trade-core PlaceOrderUseCase` **并存验证**，testnet 跑通完整订单类型矩阵后再删旧路径——不先删。

**技术栈**：@sigla/{account,perps,shared-kernel}、@sigla/hyperliquid-auth（Privy 基础设施，复用）、viem、TanStack Query。

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md`

---

## 范围

- ✅ 包含：
  - `@sigla/account` 生产 TradingSigner：把 P0 在 apps/web `PerpsWriteTracer` 里 ad-hoc 的「Privy embedded→viem WalletClient」逻辑收进 account；**网络切换重建**（监听 `networkConfig.onChange` 重建 signer/nonce + 清 cloid，解 TD-017）；`useTradingSigner()` hook
  - Account 门控：Ready / WrongRole / Enable Trading 状态在新栈可用（复用 `@sigla/hyperliquid-auth` 的 OnboardingCoordinator / wallet hooks，不重写 Privy）
  - Perps 写真实化：真实下单入口（limit + market + tif + reduceOnly）经 `@sigla/perps` `usePlaceLimitOrder`（扩成 `usePlaceOrder`）+ 真 `TradingSigner` + `PreSubmitValidator`
  - 退役 P0 写 tracer（`PerpsWriteTracer` + 硬编码 resting 买钮）
  - 收敛 write 侧双份（TD-016 write 部分）：迁移面旧 `useCreateOrder` 路径退场
- ❌ 不包含：
  - Portfolio 读投影、Perps **读**路径迁移（行情/盘口/K线仍走旧栈）、Funds、Spot/Vaults/Staking → **P2+**
  - 删 trade-core 的 read 侧 / 未迁移面（strangler-fig 未到）

## 前置条件

- [ ] 独立 worktree（非 main）
- [ ] 已读 P0 completed 计划 + decisions（D-005 nonce 归属）+ `packages/account/CONTEXT.md`
- [ ] testnet 账户就绪（同 P0：USDC + Enable Trading）
- [ ] 先解 `decisions.md` D-001（account 与 hyperliquid-auth 关系）再动 Task 1

## 任务

### 任务 1：`@sigla/account` 生产 TradingSigner

**文件**：`packages/account/src/{createTradingSigner.ts(重构),useTradingSigner.ts(新),create/}`；改 apps/web `PerpsWriteTracer` 的 signer 构造下沉

- [x] **1.1**：`account/src/infrastructure/viemAgentWallet.ts` `createViemAgentWallet`（从 apps/web 下沉）。**TD-019 消解**：viem WalletClient 结构上即 nktkas AbstractWallet，去掉 `as unknown as HlWallet` cast（lint 证多余）。
- [x] **1.2**：网络切换重建——`useTradingSigner` 订阅 `networkConfig.onChange`，network 进 build 依赖 → 切网重建 signer（新对象 + 新 nonce 基线）。下游 perps `useMemo([signer])` 级联重建 ExchangeClient + OrderSession，**TD-017 解决**（Task 3 testnet 切网验证）。
- [x] **1.3**：`account/src/ui/useTradingSigner.ts`：`useHyperliquidAuth` 取 master/agent → `TradingSigner | undefined`。apps/web `PerpsWriteTracer` 简化为消费 `useTradingSigner`（ad-hoc 逻辑下沉完毕）。
- [x] **1.4**：`createTradingSigner` 单测 2 个（透传 + nonce 单调）。account check-types/lint/test 全绿、全量 typecheck 净增 0。提交（见下）。

### 任务 2：Account 门控（Ready / WrongRole / Enable Trading）

**文件**：`packages/account/src/ui/`（复用 `@sigla/hyperliquid-auth`）

- [x] **2.1**：`account/domain/TradingGate.ts` `classifyTradingGate(status)` —— 把 hyperliquid-auth 9 态 `status` 收敛成交易侧 4 态（Ready / WrongRole / NeedsEnableTrading / NotReady）。纯函数，用 auth 自有 status 枚举（不依赖 trade-core 类型）。
- [x] **2.2**：`account/ui/useTradingGate.ts` —— 发布 `{ kind, masterAddress, canTrade, enableTrading, isEnabling, enableError }`。`enableTrading` 顺序连签 approveAgent→approveBuilderFee（builder fee 参数被 coordinator 忽略，内部从 NetworkConfig 取）。
- [x] **2.3**：`classifyTradingGate` 单测 4 个；account test 6/6、check-types/lint 全绿。提交（见下）。Enable Trading 实跑在 Task 3 testnet 验。

### 任务 3：Perps 写真实化（接真 Account）

**文件**：`packages/perps/src/{ui,infrastructure}`；apps/web 下单入口

- [x] **3.1**：`usePlaceLimitOrder`→`usePlaceOrder`（limit + market(IOC+slippage) + tif + reduceOnly）；domain `computeMarketLimitPrice`（market→IOC limit，纯+3 测）；repo `placeLimit`→`submitOrder`（含 reduceOnly）；`Side`/`TimeInForce` 归 domain（修 domain←infra 方向）。
- [x] **3.2**：`@sigla/perps` `PerpsOrderForm`（自洽门控 useTradingGate + 签名 useTradingSigner + usePlaceOrder + validatePreSubmit）；apps/web `PerpsWriteTracer` 瘦成渲染 `<PerpsOrderForm>`。删旧 `usePlaceLimitOrder` + `PlaceLimitButton`。perps 109 test 全绿、lint 0、typecheck 净增 0。
- [x] **3.3 ✅ 大佬已验证（2026-06-06）**：testnet Enable Trading 通过（先经 TD-020 signatureChainId 修复），PerpsOrderForm 走全新 @sigla 栈下单链路打通。
- [x] **3.4**：TD-020 修复已提交（`41f247e`）。

### 任务 4：退役写 tracer + 收敛 write 双份 —— 🔶 **重新评估：移交 P2**

**评估（2026-06-06）**：`PerpsOrderForm`（新，最小：无杠杆/TP-SL/滑点设置）尚不能替代全功能旧 `CreateOrderPanel`，删旧 `useCreateOrder` 会**功能回退**。故「write 双份收敛」**卡在新表单 UI parity**——超出 P1（最小写路径）范围。

- 🔶 **移交 P2「Perps 写 UI parity + 写侧 cutover」**：补杠杆/TP-SL/滑点 → 新表单达 parity → 替换旧 CreateOrderPanel → 删旧 `useCreateOrder`（收敛 TD-016 write 部分 + TD-018 写 tracer）。
- P1 范围内**不删旧路径**（strangler-fig 未到 cutover 点）；PerpsOrderForm 暂留 tracer 条作新栈真实写入口（已 testnet 证）。
- ✅ TD-017 已在 Task 1 关闭；TD-019 已在 Task 1 关闭；TD-020 本期修复。

---

## 验证

- [x] `pnpm typecheck` baseline 不增（净增 0；TD-015 既有 15 条不计本计划）
- [x] `pnpm lint` 全绿 + 边界规则仍生效
- [x] 各新包 `test` 全绿（account 6 / perps 109 / shared-kernel 10；trade-core 1 既有失败 TD-021 不变）
- [x] 现有 dev server 可起、未迁移面无回归（大佬验证）
- [x] testnet：Enable Trading 经新栈跑通（TD-020 修复后，大佬验证）；写入口经新栈打通

## 完成动作

- [x] 新技术债 → `tech-debt-tracker.md`（TD-020 修复 / TD-021 新记 / TD-016·017·018·019 状态更新）
- [x] `git mv` 本目录 → `completed/`
- [x] progress.md 末尾 "DONE @ 2026-06-06"
- [ ] 起 P2（**Perps 写 UI parity + 写侧 cutover**（原 Task 4 移交）+ Portfolio 读投影 + Perps read 迁移 + Funds）
