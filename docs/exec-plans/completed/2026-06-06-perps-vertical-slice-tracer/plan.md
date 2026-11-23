# Perps 垂直切片 Tracer Bullet 执行计划（P0）

> **给代理工作者**：必须调用 `subagent-driven-development` 或 `executing-plans` 逐任务实现。所有步骤用 `- [ ]` 追踪。
> **蓝图依据**：[`CONTEXT-MAP.md`](../../../../CONTEXT-MAP.md) + [ADR-0007](../../../adr/0007-bounded-context-per-package-vertical-slice.md) / [0008](../../../adr/0008-shared-ws-transport-per-context-decode.md) / [0009](../../../adr/0009-downstream-client-tactical-ddd.md)。

**目标**：用**最窄但全深度**的一条垂直切片，验证 A 蓝图（package-per-context 垂直切片 + 三层 React-free + 跨 context 硬边界 + 共享 WS 传输）能落地，且**不弄挂现有 app**。

**架构**：strangler-fig（绞杀者）。新建 `@sigla/shared-kernel` + `@sigla/perps`（+ Task 4 的 `@sigla/account`）三个真实包，与现有 `trade-core` + `apps/web/modules/perpetuals` **并存**；只把**一条** flow 切到新包，旧码原封不动。先做**读路径**（一个币种的实时 mark price，kernel→context→app 通线）作为早期证明点，再做**写路径**（一笔限价单经新栈提交）补全 P0。

**技术栈**：pnpm workspace + Turborepo、`@nktkas/hyperliquid`、BigNumber、TanStack Router/Query、eslint-plugin-boundaries。

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md`

---

## 范围

- ✅ 包含：
  - 三个真实包骨架 + 共享 tsconfig/eslint preset
  - 边界强制机制（跨 context 只走 index；`domain/application/infrastructure` React-free）真正生效（lint 拦截）
  - `@sigla/shared-kernel` 最小：Money/safeBN、NetworkConfig、hl-acl(InfoClient 封装 + HyperliquidTransport 最小可用)
  - `@sigla/perps` 最小：PerpMarket 实体 + HyperliquidPriceFormat VO（从 trade-core 迁入副本）+ 一条 mid 读 hook + 一个 mark price UI 组件 + （Task 4）一条限价单写路径 + OrderSession 最小
  - `@sigla/account` 最小：TradingSigner 契约（复用现有 `hyperliquid-auth` / `PrivySignerBridge`）
  - apps/web 一个挂点消费新包 UI，对 testnet 实测通线
- ❌ 不包含：
  - Spot / Vaults / Staking / Portfolio / Funds Movement 任何代码
  - 高级订单类型（trigger/TWAP/scale）、杠杆滑块、attachedTpsl、完整 UI parity
  - 迁移 trade-core 全量（只迁 tracer 用到的最小子集，旧码留着）
  - 删除/重构现有 `modules/perpetuals`（那是后续分期）

## 前置条件

- [ ] 已在独立 worktree 工作（非 main）
- [ ] 已读 CONTEXT-MAP + ADR-0007/0008/0009 + `packages/{shared-kernel,account,perps}/CONTEXT.md`
- [ ] 确认现有 dev server 可起（基线：`pnpm -F web dev` ready；勿回归 TD-004）

## 任务

### 任务 0：工具链 + 边界骨架（蓝图价值的地基）

**文件**：创建 `packages/{shared-kernel,account,perps}/{package.json,tsconfig.json,src/index.ts}`；修改 `pnpm-workspace.yaml`、根 `turbo.json`、eslint 配置。

- [x] **0.1**：三个包 `package.json`（`@sigla/*`、`exports` 仅暴露 `.`→`index.ts`，强化只走 index）+ `tsconfig.json` extends `@sigla/typescript-config/library.json`
- [x] **0.2**：用 `no-restricted-imports`（沿用仓库既有约定，未引 eslint-plugin-boundaries）：跨 context 禁深 import `@sigla/*/src/*`；`domain/application/infrastructure` 禁 import `react`/`react-dom`。落在 eslint.config.mjs 第 13 块。
- [x] **0.3**：探针验证两条规则**真报错**（domain 内 `react` import + `@sigla/.../src/...` 深 import 各触发 error），验证后删探针
- [x] **0.4**：提交（见下）

### 任务 1：`@sigla/shared-kernel` 最小可用

**文件**：`packages/shared-kernel/src/{money,network,hl-acl}/*`

- [x] **1.1**：`money/Money.ts`：`safeBN` 三守卫 + Numeric 类型（从 trade-core 复制，5 个 test 绿）
- [x] **1.2**：`network/NetworkConfig.ts`：从 trade-core 复制（D-004），`Address` 内联为协议级类型
- [x] **1.3**：`hl-acl/`：`createInfoClient`/`createSubscriptionClient` 工厂（HttpTransport/WebSocketTransport `isTestnet`）+ `HyperliquidTransport`（泛型 `shared(key, open, handler)` refcount/fan-out，零领域整形；重连委托 SDK WebSocketTransport）
- [x] **1.4**：单测：transport refcount/fan-out/末个退订关闭/幂等/打开期间退订不泄漏（5 个 test 绿）
- [x] **1.5**：提交（见下）。check-types + lint(0) + test(10/10) 全绿

### 任务 2：`@sigla/perps` 读切片

**文件**：`packages/perps/src/{domain,infrastructure,ui}/*`

- [x] **2.1**：`HyperliquidPriceFormat.ts` + `PerpMarket.ts` 从 trade-core `cp` 迁入；PerpMarket 改用 `@sigla/shared-kernel` 的 `safeBN`/`Numeric`（去内联）。两份 test 一并迁，**93 个 test 全绿**（含 `@nktkas/hyperliquid/utils` parity oracle）
- [x] **2.2**：`PerpsInfoRepository`（meta→`PerpMarket[]`）+ `PerpsSubscriptionRepository`（经 shared-kernel `HyperliquidTransport.shared` 订 `allMids`，按裸 coin 名索引 = F1 天然过滤 spot）
- [x] **2.3**：`ui/usePerpMarket`（React Query 取 meta）+ `ui/useMarketMid`（useEffect 订阅 WS）+ `<MarkPrice coin />`（用 `PerpMarket.formatPriceFormatted`）+ `perpsRuntime` 懒单例装配
- [x] **2.4**：`index.ts` 只导出 PerpMarket / MarkPrice / hooks（internals 不外泄）
- [x] **2.5**：提交（见下）。check-types + lint(0) + test(93/93) 全绿。
  - ⚠️ tracer 限制：`perpsRuntime` 网络切换后不重建（已在代码注释标注，待落地记技术债）

### 任务 3：apps/web 通线（读路径证明点）

**文件**：修改交易页一个挂点，渲染 `@sigla/perps` 的 `<MarkPrice>`

- [x] **3.1**：`TradePage.tsx` 顶部加 `[@sigla/perps tracer]` 条挂 `<MarkPrice coin={market.coin} />`（与旧 MarketHeader 并存，不替换）；apps/web 加 `@sigla/perps` workspace 依赖
- [x] **3.2**：✅ **大佬已验证（2026-06-06）**：dev server 顶部 tracer 条 mark price 实时跳动，读路径全深度通线确认
- [x] **3.3**：提交（见下）。typecheck 净增 0（见下「既有基线问题」）、TradePage lint 干净
- [x] **🚩 早期证明点 ✅ 已过（2026-06-06）**：读路径全深度通线 + 边界 lint 绿 + 三层 React-free，大佬 live 确认 mark price 实时跳动。继续 Task 4 写路径。

> **⚠️ 既有基线问题（非本计划引入，必须先告知大佬）**：`pnpm typecheck` 基线闸报 15 条新错，全在与 perps 无关的既有文件（`wsBufferService.ts` / `settings.tsx` / `analytics.ts` / `funcs.ts`）。已定性验证:checkout 到 `188343e`（本人所有包工作之前的纯文档提交）跑同一闸**也报这 15 条**——即分支在本人动手前 `pnpm typecheck` 已红，baseline 快照相对 HEAD 已 stale。本人各包单独 `check-types` 全绿，Task 0-3 typecheck 净增 0。**未** `baseline:update`（不替非本人造成的错背书）。处置待大佬定。

### 任务 4：写路径 — 一笔限价单经新栈（补全 P0）

**文件**：`packages/account/src/*`、`packages/perps/src/{domain,application,infrastructure,ui}/*`

- [x] **4.1（契约）**：`@sigla/account` `TradingSigner` 契约（`signAction`/`injectBuilder`/`accountAddress`）已定为 Published Language。**impl（适配 Privy/PrivySignerBridge）= live edge，待 4.3 一并落地**。
- [x] **4.2（聚合 + 校验）**：`@sigla/perps` `OrderSession` 聚合（cloid 唯一不变量 + pending→open→filled/rejected 生命周期 + 断线 reconcile；**nonce 归 Account 不归此处，见 D-005**）+ `PreSubmitValidator`（tick/lot/min-notional，委托 PerpMarket）。**perps 106 单测全绿**（测试逼出 HL 5-sig-figs 真实约束）。
- [x] **4.3（SDK 核心，typecheck 验证）**：`@sigla/shared-kernel` `createExchangeClient`（HttpTransport + wallet + signatureChainId + nonceManager，wallet 类型取 `@nktkas/hyperliquid/signing` 的 `AbstractWallet`）+ `@sigla/perps` `PerpsExchangeRepository.placeLimit`（cloid 经 OrderSession、builder 从 NetworkConfig 注入、结果回写 OrderSession）。**两包 check-types/lint/test 全绿**——SDK order item/response/wallet/builder 类型全对齐 nktkas 真实类型。
  - [x] account `createTradingSigner`（agentWallet + 内置 nonce 单调）；perps `cloidGenerator` + `usePlaceLimitOrder` + `PlaceLimitButton`；apps/web `PerpsWriteTracer`（Privy embedded→viem WalletClient→TradingSigner）挂进 tracer 条
  - [x] 全链 typecheck 净增 0、lint 干净、单测全绿（SDK 钱包/签名/nonce/order 类型全对齐）

- [x] **4.4 / 4.5 ✅ 大佬已验证（2026-06-06）**：testnet 点「测试买单(resting)」→ 经全新 @sigla 栈成功提单。**写路径证明点过、P0 收官**——读 + 写垂直切片端到端跑通。
- [ ] **4.4**：⏳ **live edge**：最小下单 use-case + 「限价买」按钮组件
- [ ] **4.5**：⏳ **大佬跑**：testnet 提交一笔限价单成功、cloid/nonce 正确、WS 确认回填乐观态
- [x] **4.6（地基）**：提交 TradingSigner 契约 + OrderSession 聚合（见下）。check-types + lint(0) + test(99/99) 全绿。4.3-4.5 live edge 待证明点过 + testnet 环境。

---

## 验证

- [x] `pnpm typecheck` baseline 不增（净增 0；仍只剩既有 15 条 = TD-015，非本计划引入）
- [x] `pnpm lint` 全绿 + **边界规则真生效**（任务 0.3 探针已证）
- [x] 各新包 `test` 全绿（shared-kernel 10 + perps 106）
- [x] 现有 dev server 仍可起、旧交易页未回归（tracer 与旧 UI 并存）
- [x] testnet 实测：读路径实时跳动 + 写路径一笔限价单成功（大佬 2026-06-06 验证）

## 完成动作

- [x] 新发现技术债追加到 `docs/exec-plans/tech-debt-tracker.md`（TD-016/017/018）
- [x] `git mv` 本目录到 `completed/`
- [x] progress.md 末尾写 "DONE @ 2026-06-06"
- [ ] 起 P1 计划（Account 全量 + Portfolio 读投影 + Funds），并规划 trade-core→packages 的逐切片绞杀
