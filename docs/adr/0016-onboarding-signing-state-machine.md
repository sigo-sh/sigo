---
status: accepted
date: 2026-06-10
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Onboarding / 签名流程状态机（含 god-store 终结）

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-10，ADR-0015 #07 收官；命名经大佬 ratify）

## Context

ADR-0015「god store 废除」的收官刀（#07）要把 `apps/web` 壳级 `global.ts` 里剩下的 onboarding/签名
流程字段建模为「auth 侧显式状态机」，再删 `global.ts`。

落地勘察发现：**该状态机早已存在于 `@sigla/hyperliquid-auth`**，是旧架构→Hyperliquid 迁移
（ADR-0013）时建立的纯函数派生模型；`global.ts` 里的 8 个 onboarding 字段
（`disclaimerAndSignVisible/Step`、`onboardingClientAccountId`、`signOnly`、`onboardingMpcStatus`、
`connectModalVisible`、`connectMpcVisible`、`privyProviderEpoch`）全是**旧架构/MPC 时代的死遗留**
（零 live 读写；`privyProviderEpoch` 仅被 AppRoot 读作 provider key 但从无人 increment、机制已被
「网络切换整页 reload」替代）。

故 #07 的真实工作 = **(1) 把既有状态机正式 ratify 为 onboarding 领域语言（本 ADR）** +
**(2) 删除 `global.ts` 及其孤儿依赖**。**不新建任何 store**——新建即与既有机器重复、制造双源。

## 决策

### onboarding/签名 = 三层纯函数派生状态机，权威源在 `@sigla/hyperliquid-auth`

不 persist（ADR-0015 persist 政策）：刷新后由链上 `/info` 重新派生，绝不信 localStorage。

#### ① `WalletState`（source of truth，6 变体）

`packages/hyperliquid-auth/src/backend/onboarding.ts`。纯函数 `deriveOnboardingStatus(inputs)` 从链上
`/info`（`userRole` / `approvedBuilders` / `maxBuilderFeeTenthsOfBp` / `extraAgents` + 本地 agent 地址）派生：

| kind | 语义 |
|---|---|
| `NotConnected` | 未连 master |
| `WrongRole` | 连了非 user 角色（agent/vault/subAccount）→ 拦截 |
| `Connected` | master 已连、agent 未就绪 |
| `NeedsAgent` | 差 `approveAgent` |
| `NeedsBuilderFee` | agent 齐、差 `approveBuilderFee` |
| `Ready` | master + agent 在链 + builder fee 已批 |

局部转移由纯函数 `transitionOnboarding(state, action)` 处理（`disconnect` / `connectStarted` /
`addressDetected`）；产品流程中实际只用 `disconnect`（logout 重置）。

#### ② `HyperliquidAuthStatus`（发布状态，9 态）

`packages/hyperliquid-auth/src/types.ts`。单点纯函数 `getStatus(privyReady, authenticated, walletState, error)`
派生（`HyperliquidAuthProvider.tsx`），优先级 **`privyReady` → `error` → `authenticated` → `walletState.kind`**：

| 状态 | 进入条件 |
|---|---|
| `PrivyLoading` | `!privyReady` |
| `Error` | `error != null`（approve 失败 / 查询异常） |
| `Unauthenticated` | `!authenticated`（Privy 未登录） |
| `PrivyAuthenticated` | walletState=`NotConnected` |
| `MasterWalletReady` | walletState=`Connected` |
| `NeedsAgentApproval` | walletState=`NeedsAgent` |
| `NeedsBuilderFeeApproval` | walletState=`NeedsBuilderFee` |
| `TradingReady` | walletState=`Ready` |
| `WrongRole` | walletState=`WrongRole` |

下游交易侧由 `classifyTradingGate`（`features/account/src/domain/TradingGate.ts`）收敛成 5 态
`TradingGateKind`（`Resolving`/`NotReady`/`WrongRole`/`NeedsEnableTrading`/`Ready`），发布给 perps——
下游只依赖 `@sigla/account`，不感知 Privy/onboarding 细节。

#### ③ `EnableTradingStep`（签名子流程，3 态）

`features/account/src/ui/useEnableTrading.ts`。`run()` 依 `walletState` 把 `approveAgent` +
`approveBuilderFee` 两道授权坍缩成单一用户动作：`idle → agent → builderFee → idle`
（`NeedsBuilderFee` 跳过 agent）。任一步失败即停，错误经 `mutation.error` 暴露。
下单门（perps `useTradingGate`）与账户 popover 复用同一份编排，避免双写漂移。

#### 具名转移（满足「具名 action 单点转移、禁 Partial 任意写」）

状态只读派生；转移只能经具名 mutation/action：
- `approveAgent.mutateAsync()` → onSuccess `refresh()` → 重新 `deriveOnboardingStatus`
- `approveBuilderFee.mutateAsync()` → onSuccess `refresh()`
- Privy 登录 / 钱包变化 → effect `refresh()`
- `transitionOnboarding(disconnect)` → logout 重置

**无 `setGlobal(Partial)` 式后门。**

### `global.ts` 整体删除

8 字段全为死遗留（核实零 live 读写，见 ADR-0015 #06/#07 落地记录）：
- 删 `apps/web/src/app/state/global.ts`（含 `setGlobal` / `useSetGlobal` / `useDisclaimerState` / `useGlobalSelector`）。
- AppRoot 去 `privyProviderEpoch`：`<AppAuthProviders key={privyProviderEpoch || 0}>` → `<AppAuthProviders>`（key 恒 0 = 行为中性）。
- 删孤儿：`app/shell/onboarding.ts`（壳层 `OnboardingStatus` MPC enum，整文件）、`app/wallet/wallets.ts` 的 `disclaimerAndSignStepEnum`。

> 注意区分：被删的 `OnboardingStatus`（`apps/web/app/shell`，MPC 字符串枚举）与 hyperliquid-auth 的
> `deriveOnboardingStatus` / `transitionOnboarding` 是**不同符号**——后者是上面状态机的核心，保留。

## Consequences

- **正面**：god store 终结，`apps/web` 不再有「任意 Partial 写」的全局可变态；onboarding 唯一权威源
  收敛到 `@sigla/hyperliquid-auth` 纯函数机器；onboarding 领域语言有了权威记载。
- **HITL / QA**：删除项全是死字段、**不碰签名活路径**；唯一触及 auth 装配树的是 AppRoot key 清理
  （行为中性）。故 testnet QA 降级为轻量冒烟：连钱包 → 开启交易（approveAgent + approveBuilderFee）→
  下一单走通，确认 Privy provider 挂载与签名不受影响。
- **依赖**：本票栈在 ADR-0015 #06（global 字段归位）之上。
- 弃用的「epoch 强制重挂 Privy」需求若将来重现，应在 auth 侧用显式 remount 信号实现，不复活 global 字段。

## 关联

ADR-0015（状态管理分层，本票是其 #07 收官）· ADR-0013（read-identity vs write-capability，
WalletState 派生的链上判据来源）· `packages/hyperliquid-auth/`（状态机实现）。
