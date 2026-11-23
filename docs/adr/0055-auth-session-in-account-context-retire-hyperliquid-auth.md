---
status: accepted
date: 2026-07-03
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0055. Auth 编排归位 account context（AuthSession）+ 退役 @sigla/hyperliquid-auth

Date: 2026-07-03

## Status

Accepted

## Context

登录（onboarding）编排长期住在横向包 `packages/hyperliquid-auth`，但 `contexts/account/CONTEXT.md`
宪章第一行宣称 account context「拥有 Master/Agent Wallet、Builder Fee 授权、Enable Trading 状态机、
单账户不变量、Privy」——领域归属与物理落点错位。错位带来的实际疼痛：

1. **Provider 不是薄绑定**：`HyperliquidAuthProvider`（336 行）在 React 层手工补状态机缺口——
   `approvedAgentOverride`+`approvedAgentRef` 双轨协调「agent 已链上批准但 Privy 钱包列表尚未收敛」、
   agent 供给策略（`extraAgentAlreadyUsed` 碰撞重试 + `createWallet`×2）内嵌在 mutation 里、
   3 处 `await Promise.resolve()` 时序 hack。数据流是「engine→React state→selection hook→effect→engine」
   的循环，靠 effect 时序勉强稳住。
2. **一个概念三套词汇**：`WalletState`(6) → `HyperliquidAuthStatus`(9) → `TradingGateKind`(5)，
   `getStatus` 近乎 1:1 改名；`WalletState.Connected` 不可达（`deriveOnboardingStatus` 永不返回），
   `dispatch`/`connectStarted`/`addressDetected` 零调用方。
3. **跨壳重复**：mobile 不能依赖此包（拖 Privy react-auth/wagmi/react-query/uikit），
   `apps/mobile/src/platform/auth/builderFee.ts` 只好「镜像 web onboarding.ts」的 builderApproved 判定。
4. **ADR-0049 欠账**：包内 `AccountButton`/`ConnectButton` JSX（且已零消费方）。
5. **refresh 裸奔**：无并发防护，陈旧 `/info` 响应可覆盖新状态；refresh 错误一律进全局
   `Error` status，即使已 `Ready` 也会拉闸。

## Decision

**按 account 宪章归位，包退役：**

1. **onboarding 领域 + `AuthSession` → `contexts/account`**（React-free 三层）：
   - `domain/onboarding.ts`：`SessionState` 判别联合 + `deriveOnboardingStatus` + `isBuilderApproved`
     判定（mobile 从 `.` 门复用，镜像消解）+ `classifyApprovalError`；
   - `application/AuthSession.ts`：**唯一真聚合**（对齐 ADR-0009 交易侧 `OrderSession` 的地位）——
     收编钱包选取（原 `WalletSelectionService`）、agent 供给策略（`AgentProvisioner` port + 碰撞重试）、
     「已批 agent 待钱包列表收敛」记录（膏药态收进状态机）、epoch 版本守卫的 refresh、
     命令生命周期（`enable`/`builderFee` 的 pending/step/error 进 snapshot）；
     对外 `getSnapshot()/subscribe()`；
   - `headless/hooks/useAuthSession.ts`：`useSyncExternalStore` 薄订阅。
2. **`SessionState` 收敛词汇**（杀 `WalletState` + `HyperliquidAuthStatus` 两套）：
   `Initializing | SignedOut | WrongRole | Resolving | NeedsApproval{missing} | Ready`。
   `NeedsAgent`/`NeedsBuilderFee` 合并为 `NeedsApproval{missing: ("agent"|"builderFee")[]}`——
   所有消费方本就同态处理，`approvalSequence()` 决策函数由状态数据取代。
   `TradingGateKind`（两壳共享门词汇）原样保留，web 侧 `classifyTradingGate` 改从 `SessionState` 派生。
3. **Privy 装配/适配 → `apps/web/src/platform/auth/`**（与 `apps/mobile/src/platform/auth/` 对称）：
   PrivyProvider 装配、`ConnectedWallet→SessionWallet` 适配、DEV 自动登录 seam、导出私钥 hook、
   auth React context。Privy react-auth 非平台中立，进不了 account `headless/`。
4. **`@sigla/hyperliquid-auth` 删除**。壳层 composition root 注入 Privy 适配器到 AuthSession ports
   （结构化类型对接，不新增 packages→contexts 依赖边）。
5. **命令面去 React Query**：`UseMutationResult` 从发布语言退场（第三方类型泄漏、且无 server-cache
   语义）；命令 pending/error 由 AuthSession 自持。
6. **接口修正**：`approveBuilderFee` 幽灵 `number` 入参删除（fee 值唯一源 = NetworkConfig）；
   provider `canTrade` 第二就绪信号删除（唯一派生 = gate `kind === "Ready"`，含 agent 句柄在场检查）。

## Consequences

- 行为基本冻结（连签序列 / 文案 / needsDeposit 引导不变），三处刻意改善：
  已登录用户刷新页不再闪「连接钱包」（refresh 在飞 = `Resolving`，复用原 CTAConnected 的
  spinner+重试 UI）；`Ready` 后瞬时 `/info` 失败不再拉闸交易门（refreshError 与 state 正交）；
  陈旧 refresh 响应被 epoch 守卫丢弃。
- 签名活路径（approveAgent/approveBuilderFee）需 testnet QA 后方可上生产（既有约束不变）。
- e2e 确定性层（DEV_AUTO_AUTH）语义保持：dev 本地签名身份变成「另一个输入适配器」。
- 根 CLAUDE.md / CONTEXT-MAP 任务路由自「packages/hyperliquid-auth」改指
  「contexts/account + apps/*/platform/auth」。
- 历史 ADR（0042/0044/0045 等）中的包名引用视为历史记录，不回改。

## Alternatives considered

- **包留着只当 Privy infra**：mobile 仍够不到判定、宪章错位不修，半截活——否。
- **两壳统一一个就绪状态机**：mobile agent-less 是 ADR-0046 刻意模型，硬套 = 漏水抽象；
  维持「状态来源各壳 adapter、词汇共享」。

---

## Addendum（2026-07-04）：新增 `Preparing` 态，消灭登录后闪「连接钱包」

### 背景

原 `SessionState` 把两种语义混装进 `SignedOut`：①确已未认证；②已认证但 master 钱包尚未就绪。
`computeState` 里 `authenticated && !master → SignedOut`（`AuthSession.ts`）。登录瞬间 `authenticated`
先翻 `true`，而 Privy `useWallets()` 尚未收敛——邮箱/社交登录尤甚，因 `createOnLogin: "all-users"`
（`apps/web/src/layout/components/useAppPrivySetup.ts`）使 embedded wallet 在认证**之后**异步创建，
`walletsReady` 会早于钱包到位翻 `true`。这一小段窗口 `master === null` → `SignedOut` → 右上角
`CTAConnect` 渲染「连接钱包」。结果用户看到 **连接钱包 → 地址** 的闪烁。下单区门控
（`classifyTradingGate`，`SignedOut → NotReady`）同源，登录后也闪一下「请连接钱包」。

关键约束：用现有输入**无法**可靠区分「瞬态创建中」与「外部钱包真断开」——`providerReady`
（`privyReady && walletsReady`）不是「master 一定会到」的信号（见上 embedded 时序）。

### 决策

1. **新增 `SessionState` 变体 `{ kind: "Preparing" }`**（无 `masterAddress`）——专表「已认证、master
   尚未就绪」。`computeState` 的 `authenticated && !master` 从 `SignedOut` 改判 `Preparing`。
   `Resolving` 的「`masterAddress` 必填」不变量保持不变（本态尚无地址，不复用）。
2. **`SignedOut` 收敛为单一语义**：仅 `providerReady && !authenticated`。硬不变量——
   **「连接钱包」CTA ⟺ `SignedOut`，只在确信用户未登录时出现**。
3. **一律 `Preparing` + 逆向逃生口，不做超时**：因无法区分瞬态 vs 真断开，`authenticated && !master`
   一律 `Preparing`（中性 spinner）。罕见的「外部钱包真断开」退化为「转圈 + 可登出」——`CTAPreparing`
   内置登出，登出即回 `SignedOut` 重连。超时 → `Reconnect` CTA 记为遗留项，待真有用户撞到再做（YAGNI）。
4. **`Initializing` 也不再显「连接钱包」**：冷启动/硬刷新身份未知期渲染中性 spinner（`CTALoading`），
   老用户硬刷新不再闪。代价=首次访客先见一瞬 spinner 再见「连接钱包」（Privy 无会话时 `ready` 极快）。
5. **门控映射** `classifyTradingGate`：`Preparing → Resolving`（下单区显中性加载，不闪 CTA），顺带修下单区闪烁。

### 影响面

- 领域：`onboarding.ts`（`SessionState` union + `SESSION_STATE_KINDS` + doc）、`AuthSession.ts`（一行改判）。
- web 壳：`TradingGate.ts`（+1 case）、`AccountPopover/index.tsx`（派发）、新 `CTALoading`/`CTAPreparing`、
  `Settings/WalletSection.tsx`（两个穷尽 switch +case）。
- **mobile 零波及**：mobile 走独立 `useTradingReadiness`（`NotReady/Resolving/…`），不 switch `SessionState.kind`。
- 类型层钉子（`TradingGate.test.ts` 的 `Record<SessionStateKind, _>`）如期编译失败逼显式归类——防漂移生效。

### 遗留项

- `Preparing` 超时 → `Reconnect` CTA（真断开的更好交付）——按 YAGNI 暂缓，撞到再做。
