# trade-core 彻底退役 执行计划

> **给代理工作者**：必须调用子 skill `subagent-driven-development` 或 `executing-plans` 逐任务实现。所有步骤用 `- [ ]` 追踪。每个 live-gated 任务**必须跑 dev app + testnet** 验证后才允许删对应双份。

**目标**：把 `packages/trade-core`（及随之 `packages/hyperliquid-funding`）从仓库彻底删除，所有现役能力收敛到 `@sigla/shared-kernel` / `@sigla/perps` / `@sigla/account` / `@sigla/funds` / `@sigla/hyperliquid-auth`，仓库零 `@sigla/trade-core` import。

**架构**：trade-core 已是 strangler-fig 收尾阶段的**转发壳 + 过渡双份**——技术原语早被 shared-kernel 接管（NetworkConfig 已是同一实例）、perps domain 已镜像、auth 缝已由 hyperliquid-auth+account 建好但**未接线**。退役 = 先做零风险 headless repoint，再逐个翻 live-gated cutover，最后删包。

**技术栈**：TurboRepo + pnpm monorepo；`@nktkas/hyperliquid` SDK（经 shared-kernel `hl-acl`）；Privy（经 hyperliquid-auth）；BigNumber 金融算术。

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md` ｜ **配套 ADR**：[ADR-0008 Amendment](../../../adr/0008-shared-ws-transport-per-context-decode.md)（candle 三分法）

---

## 范围

- ✅ 包含：trade-core 全部 export 的归宿落地 + 消费者 repoint + 删包；hyperliquid-funding 溶解进 funds；TradeCoreProvider 脊椎拆解；CONTEXT-MAP/CLAUDE 已纠正的 funding→funds 错挂同步进代码。
- ❌ 不包含：spot/vaults/staking/portfolio 的 infra+ui 落地（各自独立 P1~P3）；fun.xyz funds v2（funds 自有路线）；perps 富 UI 的功能性扩展（只做 cutover parity，不加新功能）。

## 前置条件

- [ ] 已在独立 worktree 工作（非 main）
- [ ] 已读：本计划 `decisions.md` + [CONTEXT-MAP](../../../../CONTEXT-MAP.md) + ADR-0007/0008/0009/0010 + `packages/trade-core/AGENTS.md`
- [ ] 已读各目标包 `CONTEXT.md`（shared-kernel / perps / account / funds）

---

## 逐符号归宿表（审计基线，2026-06-08）

> 判据：**真实外部消费者**（排除 trade-core 自身 / dist / node_modules / test / 注释 / 镜像副本）。

### 桶 1 —— 无外部消费，**随包死，零 repoint**
`ScheduleCancelService` · `OnboardingDerivation` · `RateLimitBudget` · `OrderError`/`HyperliquidErrors`(全套 errors：ClockSkewError/WrongUserRoleError/NonceMonotonicError/...) · `createNonceManager`/`Nonce`(见桶3 account 重建) · `Cloid`(perps 已自有 cloidGenerator) · `PreSubmitValidator`(perps 已有 `validatePreSubmit`) · `InMemory*Repository`(test 助手) · 所有 calculators/entities 的 trade-core 副本(perps 已镜像)。

### 桶 2 —— 新家已存在（shared-kernel），**纯 headless repoint**（步①②）
| 符号 | 新家 | 现状 |
|---|---|---|
| `networkConfig`/`NetworkConfig`/`BUILDER_CONFIG` | `@sigla/shared-kernel` | **已是同一实例**（trade-core 仅 re-export） |
| `Address`/`asAddress`/`isValidAddress`/`ADDRESS_REGEX` | `@sigla/shared-kernel` | 结构等价 `0x${string}` |
| `Network` 类型 | `@sigla/shared-kernel` | trade-core 仅 re-export |
| `CandleInterval`/`Candle`/`intervalToMs`/`tvResolutionToHlInterval` + candle 解码 | `@sigla/shared-kernel`（新 `market-data/`，ADR-0008 中立原语桶） | **待建**（步②） |

### 桶 3 —— 活消费点，集中在 `apps/web/src/app/auth/` 脊椎 + funds（步③④⑤）
| 符号 | 现消费者 | 新家 | 步骤 |
|---|---|---|---|
| `HyperliquidClient`（D1 facade，`.info/.exchange/.subscription`） | TradeCoreProvider / useWalletSync / TradingViewChart | 拆解：info/sub → shared-kernel `hl-acl` clients；exchange → perps repo | ②④⑤ |
| `WalletOnboardingService`/`PrivySignerBridge` | TradeCoreProvider / useWalletSync / privyToWalletSource | `@sigla/hyperliquid-auth`（OnboardingCoordinator/agentWalletStore）+ `@sigla/account` | ④ |
| `PlaceOrderUseCase` | TradeCoreProvider | `@sigla/perps` `usePlaceOrder`（**已存在**） | ④/⑤ |
| `UniverseService` | TradeCoreProvider | `@sigla/perps` `usePerpMarkets`/`useMarketMid`（**已存在**） | ④/⑤ |
| `ClockSkewMonitor` + nonce 单调 | TradeCoreProvider | `@sigla/account`（`createExchangeClient` 已设计注入 `nonceManager`，见 decisions D-205）**待 materialize** | ④ |
| `WalletState`（读模型） | settings CTA / layout AccountPopover CTA* | `@sigla/account` / `@sigla/hyperliquid-auth` status | ④ |
| `depositAmount`/`toUsdcUnits`/`assertDepositAmount`/`InvalidDepositAmountError` | hyperliquid-funding `DepositExecutor` | `@sigla/funds` `domain/` | ③ |
| `NktkasExchange/InfoRepository` | perps（**注释/镜像**，非真引用） | perps 已自有 | ⑤ |

---

## 任务

### 任务 ①：headless repoint shared-kernel 原语（零运行时变化，今天可做）

**文件**（改 import 源 `@sigla/trade-core` → `@sigla/shared-kernel`）：
- `apps/web/src/app/funding/components/DepositDialogHost.tsx`（`networkConfig`）
- `apps/web/src/app/settings/hooks/useSwitchNetwork.ts`（`Network` 类型；其 `HyperliquidClient` 引用仅注释，无需动）
- `apps/web/src/app/settings/components/{NetworkSection,BuilderFeeSection,WalletSection}.tsx`（`Network`/`asAddress`；`WalletState` 暂留，归④）
- `apps/web/src/app/auth/adapters/privyToWalletSource.ts`（`asAddress`/`Address`）
- `apps/web/src/app/layout/components/AccountPopover/CTAEnableTrading.tsx`（`networkConfig`）
- `apps/web/src/app/layout/components/useAppPrivySetup.ts`（signatureChainId 注释对齐）

- [ ] **步骤 1.1**：逐文件把 networkConfig/Address/Network/asAddress 的 import 改指 `@sigla/shared-kernel`（同符号、同实例，diff 仅 import 行）
- [ ] **步骤 1.2**：`grep -rn "networkConfig\|asAddress\|isValidAddress" apps --include=*.ts*` 确认无残留指向 trade-core 的原语 import（WalletState 除外，归④）
- [ ] **步骤 1.3**：typecheck/lint baseline 不增 → 提交

```bash
git commit -m "refactor(trade-core): repoint shared-kernel 原语 import 脱离 trade-core 转发壳（headless）"
```

### 任务 ②：candle 能力下沉 shared-kernel + TradingView datafeed 重绑

**文件**：
- 创建：`packages/shared-kernel/src/market-data/Candle.ts`（`Candle`/`CandleInterval` 类型 + `intervalToMs`/`tvResolutionToHlInterval` + HL candle payload 机械解码）
- 创建：`packages/shared-kernel/src/market-data/index.ts` + 包根 `index.ts` 导出
- 修改：`apps/web/src/app/trade/components/tradingview/datafeed/createDatafeed.ts` + `chunkedHistory.ts`（`InfoRepository`/`SubscriptionRepository` 入参 → shared-kernel `createInfoClient`/`HyperliquidTransport.subscribe(candle)`）
- 修改：`apps/web/src/app/trade/components/tradingview/hooks/useTradingViewWidget.ts` + `TradingViewChart.tsx`（数据源从 `useTradeCore().client.info/.subscription` → shared-kernel candle 能力）

- [ ] **步骤 2.1**：把 candle 类型/interval/解码从 trade-core `CandleInterval` + `NktkasInfoRepository.candleSnapshot` + `NktkasSubscriptionRepository.subscribeCandles` 移植进 shared-kernel `market-data/`（机械解码，**不引 PerpMarket**——验证无 szDecimals 依赖）
- [ ] **步骤 2.2**：datafeed 适配器留 `apps/web/trade`（ADR-0010 page glue），改消费 shared-kernel candle 能力 + hl-acl client（脱离 `useTradeCore`）
- [ ] **步骤 2.3**：删 trade-core `CandleInterval` 及 Info/Subscription repo 的 candle 路径
- [ ] **步骤 2.4**：🔶 **live**：跑 app，K 线历史加载 + 实时 bar tick + 切币 + 切 resolution 正常 → 提交

```bash
git commit -m "refactor(shared-kernel): candle 中立原语下沉 + TV datafeed 脱 trade-core（ADR-0008 三分法）"
```

### 任务 ③：hyperliquid-funding 溶解进 @sigla/funds

**文件**：
- 创建：`features/funds/src/domain/depositAmount.ts`（迁 `assertDepositAmount`/`toUsdcUnits`/min-$5 + `InvalidDepositAmountError`，BigNumber 守卫保留）
- 创建：`features/funds/src/infrastructure/DepositExecutor.ts` + `features/funds/src/ui/useDeposit.ts`（迁自 hyperliquid-funding）
- 修改：`features/funds/src/index.ts`（published 出口）
- 修改：`apps/web/src/app/funding/components/DepositDialogHost.tsx`（import 改 `@sigla/funds`）
- 删除：`packages/hyperliquid-funding/` 整包 + `apps/web` 依赖

- [ ] **步骤 3.1**：迁 deposit 金额校验/换算进 funds `domain/`（含 BigNumber NaN/零除守卫）
- [ ] **步骤 3.2**：迁 DepositExecutor（infra）+ useDeposit（ui），networkConfig 取 shared-kernel 单例
- [ ] **步骤 3.3**：repoint DepositDialogHost + 删 hyperliquid-funding 包 + 清依赖/vitest alias
- [ ] **步骤 3.4**：🔶 **live**：testnet 入金（HL Bridge 原生）金额校验 + tx 发出链路通 → 提交

```bash
git commit -m "refactor(funds): hyperliquid-funding 溶解进 @sigla/funds（deposit 是资金移动，非 perps）"
```

### 任务 ④：拆解 TradeCoreProvider 脊椎（auth + nonce + 网络 seed）— **live-gated**

**文件**：
- 修改：`apps/web/src/app/layout/components/AppAuthProviders.tsx` + `apps/web/src/routes/__root.tsx`（provider 栈 `TradeCoreProvider` → `HyperliquidAuthProvider` + account）
- 修改：`apps/web/src/app/auth/hooks/{useEnableTrading,useApproveAgent,useWalletOnboarding,useWalletSync}.ts`（→ `@sigla/account` `useTradingGate`/`useTradingSigner` + hyperliquid-auth）
- 修改：`apps/web/src/app/layout/components/AccountPopover/CTA*.tsx` + settings（`WalletState` → account/auth status）
- 新增：网络 seed 新 owner（见步骤 4.1）
- **account 包内**：materialize nonce 单调 + clock-skew（喂 `createExchangeClient` 的 `nonceManager`）
- 删除：`apps/web/src/app/auth/{TradeCoreProvider.tsx,useTradeCore.ts,adapters/}` + trade-core `application/wallet`、`application/use-cases`、`infrastructure/hyperliquid` 的 onboarding/client 部分

- [ ] **步骤 4.0 ⚠️ 前置 gap**：在 `@sigla/account` materialize `nonceManager`（单调）+ clock-skew 守卫（迁自 trade-core `Nonce`/`ClockSkewMonitor`），接进 shared-kernel `createExchangeClient({ nonceManager })`。**这是删 HyperliquidClient 的隐藏前置**（decisions D-205）
- [ ] **步骤 4.1 ⚠️ 前置 gap**：网络 seed 换主——把 `networkConfig.seedDefaultNetwork(appNetwork)`（现在 TradeCoreProvider mount 时做）移到 apps/web 启动处（轻 `NetworkBootstrap` provider 或 `__root` beforeLoad）。**漏做会导致 testnet 连/签生产**（decisions D-206）
- [ ] **步骤 4.2**：provider 栈翻闸 `TradeCoreProvider` → hyperliquid-auth + account；保持 Privy→auth→signer bootstrap 顺序
- [ ] **步骤 4.3**：auth hooks（enable/approve/onboarding/walletSync）+ CTA WalletState 全部 repoint 到 account/auth published API
- [ ] **步骤 4.4**：删 TradeCoreProvider/useTradeCore/adapters + trade-core onboarding/client 实现
- [ ] **步骤 4.5**：🔶 **live**：testnet 全链路——connect wallet → Enable Trading（approveAgent+approveBuilderFee 连签）→ 下单签名身份正确 → 网络切换 testnet/mainnet endpoint 正确 → 提交

```bash
git commit -m "refactor(auth): 拆 TradeCoreProvider 脊椎到 hyperliquid-auth + account（nonce/seed 换主）"
```

### 任务 ⑤：perps UI cutover + 删 perps 双份 — **live-gated**

**文件**：
- 修改：`apps/web/src/app/trade/hooks/{useUniverse,useAccountSummary,useReadyAddress}.ts`（→ `@sigla/perps` published hooks）
- 修改：`apps/web/src/app/trade/pages/TradePage.tsx` 及交易页装配（消费 `@sigla/perps` 面板，ADR-0010）
- 删除：trade-core `domain/{entities,calculators,services,value-objects,validators,order}` 的 perps 双份 + 余下 `infrastructure/hyperliquid`

- [ ] **步骤 5.1**：交易页读 hooks/面板全部切 `@sigla/perps`；删 apps/web 对 trade-core perps 类型的依赖
- [ ] **步骤 5.2**：删 trade-core perps domain/infra 双份
- [ ] **步骤 5.3**：🔶 **live**：testnet 交易页 parity——universe/行情/订单簿/持仓/挂单/成交/下单/撤单全功能对账 → 提交

```bash
git commit -m "refactor(perps): 交易页 cutover 到 @sigla/perps + 删 trade-core perps 双份"
```

### 任务 ⑥：删包闸门

**文件**：
- 删除：`packages/trade-core/` 整包
- 修改：`apps/web/package.json`（去 `@sigla/trade-core` 依赖）、`apps/web/tsconfig.json`（去 project ref）、`apps/web/vitest.config.ts`（去 alias）
- 处置：`_fallback` parity oracle（决定迁 shared-kernel/perps test 夹具或随包删，见 decisions D-207）

- [ ] **步骤 6.1**：`grep -rn "@sigla/trade-core" apps features packages --include=*.ts* --include=*.json | grep -v dist | grep -v node_modules` → **必须空**
- [ ] **步骤 6.2**：处置 parity oracle + 迁移/删除 trade-core 残留测试
- [ ] **步骤 6.3**：删包 + 清 apps/web 依赖/ref/alias + `pnpm install` 锁文件更新
- [ ] **步骤 6.4**：更新文档——CONTEXT-MAP「落地状态」、CLAUDE legacy 段、任务路由表去掉 trade-core 行；删 `packages/trade-core/AGENTS.md` 引用

```bash
git commit -m "chore(trade-core): 删包——全仓零 @sigla/trade-core import，strangler-fig 收尾"
```

---

## 验证（每个 live-gated 任务完成时 + 总收尾）

- [ ] `pnpm typecheck` 全绿（或 baseline 不增）
- [ ] `pnpm lint` 全绿（或 baseline 不增）
- [ ] `pnpm -F web test` 全绿
- [ ] `pnpm test:e2e:affected`（涉及 perpetuals UI / auth / trade-core）
- [ ] `pnpm -F @sigla/facts-toolkit run facts check --repo-root .`（涉及 trade-core）
- [ ] 🔶 **live-gate 总清单**（④⑤）：testnet 上 connect → enable trading → 下单/撤单 → 网络切换 → 入金 → K 线，全链路 parity，**无一条连/签到生产 `api.hyperliquid.xyz`**（D-004 事故防回归）

## 完成动作

- [ ] 新发现技术债追加 `docs/exec-plans/tech-debt-tracker.md`
- [ ] `git mv docs/exec-plans/active/2026-06-08-trade-core-retirement docs/exec-plans/completed/`
- [ ] progress.md 末尾写 "DONE @ <date>"

---

## 待验证的已知 gap（命名出来，不靠猜）

1. **nonce/clock-skew materialize 在 account**（步4.0）：`createExchangeClient` 已留 `nonceManager` 注入口，但 account 包尚未实现单调 nonce + clock-skew 守卫。删 `HyperliquidClient` 前必须先填，否则下单 nonce 失序/时钟偏移无人守。
2. **网络 seed 换主**（步4.1）：现仅 TradeCoreProvider seed shared-kernel 单例。脊椎一拆需新 owner，**这是 D-004 testnet-连生产事故的同一根因面**，最高优先级验证。
3. **parity oracle `_fallback` 处置**（步6.2）：HL 协议 parity test 夹具，需决定迁 shared-kernel/perps 测试目录还是随包删（取决于 perps 是否仍需 parity 对账）。
