# Hyperliquid Auth Package Design

日期：2026-05-30

## 背景

当前仓库已经有一批新的 Hyperliquid 基建：`trade-core` 中的 `HyperliquidClient`、`PrivySignerBridge`、`NktkasInfoRepository`、`NktkasExchangeRepository`、`WalletOnboardingService` 和 `OnboardingDerivation`。这些模块已经覆盖 HL info/exchange、master/agent signer、builder code、nonce、cloid、clock skew、onboarding 状态派生等协议层能力。

问题在 `apps/web` 的登录编排层：Privy Provider、旧自有协议签名登录、`connectMpcVisible` / `connectModalVisible`、`DisclaimerAndSignDialog` 等混在一起，且存在缺失的 `useV2Onboarding` 引用。继续修补会把重构项目继续绑回旧实现心智。

目标是参考 based.one 的方向，但不复制其实现：做一个 Based-like 的低摩擦登录与交易权限包，让现有页面只消费干净接口。

## 外部依据

- Based Litepaper: https://litepaper.based.one/ 提到 Based powered by Hyperliquid，并通过 Hyperliquid builder code 获得交易收入。
- Hyperliquid Builder Codes: https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes 说明用户需用主钱包先授权 builder fee，订单再带 builder 参数。
- Hyperliquid Exchange Endpoint: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint 说明 `approveAgent` 与 `approveBuilderFee` 的 exchange action。
- Hyperliquid Nonces and API wallets: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets 说明 API wallet / agent wallet 与 nonce 规则。
- Privy wallet creation: https://docs.privy.io/wallets/wallets/create/create-a-wallet 说明可用 Privy 创建 embedded wallet，用户钱包由用户控制，服务端授权 key 钱包由后端控制。
- Privy signers: https://docs.privy.io/wallets/using-wallets/signers/quickstart 说明 embedded wallet 可配合 signer 授权做应用侧交易能力。

## 决策

新增 `packages/hyperliquid-auth`，复用 `packages/trade-core` 的 Hyperliquid 基建，不重写协议层。

`packages/hyperliquid-auth` 只负责：

- Privy 登录配置与会话入口。
- 从 Privy wallet 列表中选择 master wallet 与 agent wallet。
- 把 Privy wallet 适配成 `trade-core` 的 `WalletSource`。
- 调用 `HyperliquidClient.setMasterWallet` / `setAgentWallet`。
- 编排 `WalletOnboardingService.refresh`、`approveAgent`、`approveBuilderFee`、`revokeBuilderFee`。
- 暴露 headless hook 与少量 uikit 组件给 `apps/web`。

`packages/hyperliquid-auth` 不负责：

- HL 下单、撤单、资金、仓位等业务逻辑。
- 自己实现 HL 签名、nonce、builder code 注入。
- 旧自有协议 `signatureLogin`、L2 key、旧 account store。
- app 后端 JWT、推荐系统、风控策略。后续需要时另接 `AppSessionService`。

## 方案对比

### 方案 A：继续修 `apps/web` 旧登录链路

优点是改动表面最小。缺点是继续依赖旧 store、旧弹窗和旧 API，`connectMpcVisible` / `connectModalVisible` 等分叉会继续扩大。这个方案不选。

### 方案 B：新建 `packages/hyperliquid-auth`，复用 `trade-core`

优点是登录边界干净，协议层复用，页面接入成本可控，也符合 monorepo 的 package 边界。缺点是第一步需要迁移现有 `apps/web/src/modules/wallet` 的部分 hook。选择这个方案。

### 方案 C：整站重写为 Based-like shell

优点是长期最自由。缺点是会绕开现有 `trade-core`、perpetuals 页面和测试资产，风险与周期都过大。当前不选。

## 钱包模型

第一版走 email-first：

1. 用户通过 Privy 邮箱或钱包登录。
2. Privy 自动创建默认 Ethereum embedded wallet，作为 HL master wallet。
3. 若用户没有可用 agent wallet，auth 包通过 Privy `createWallet({ createAdditional: true })` 创建额外 Ethereum embedded wallet 作为 agent wallet。
4. 使用 master wallet 调 `approveAgent(agentAddress)`。
5. 使用 master wallet 调 `approveBuilderFee(builderAddress, maxFeeRate)`。
6. Ready 后常规 L1 action 由 agent wallet 签名；高权限 user-signed action 仍由 master wallet 签名。

这与 `PrivySignerBridge` 当前设计对齐：`getMasterSigner()` 用于 user-signed action，`getActiveSigner()` 优先 agent、缺省回落 master。

agent wallet 识别规则：

- 优先使用本地持久化的 `privyUserId + masterAddress -> agentAddress` 映射。
- 本地映射缺失时，从 Privy connected wallets 中找地址命中 HL `extraAgents` 且未过期的钱包。
- 两者都没有时才创建 additional embedded wallet。
- 创建成功并完成 `approveAgent` 后写入本地映射。
- 不把任意额外钱包静默当 agent，避免误用用户手动创建的钱包。

外部钱包登录作为第二阶段能力：用户连接 MetaMask / Rabby / WalletConnect 时，可选择 external wallet 作为 master，Privy embedded wallet 作为 agent。第一版先保证 email-first 主线。

## 包结构

```txt
packages/hyperliquid-auth/
  package.json
  src/index.ts
  src/provider/HyperliquidAuthProvider.tsx
  src/provider/HyperliquidAuthContext.ts
  src/hooks/useHyperliquidAuth.ts
  src/hooks/useHyperliquidWallets.ts
  src/hooks/useHyperliquidOnboarding.ts
  src/adapters/privyToWalletSource.ts
  src/services/WalletSelectionService.ts
  src/services/OnboardingCoordinator.ts
  src/components/ConnectButton.tsx
  src/components/AccountButton.tsx
  src/components/OnboardingDialog.tsx
  src/__tests__/
```

## Public API

Provider 分两层，避免把 `trade-core` 的生命周期塞进 Privy 配置里：

```tsx
<HyperliquidPrivyProvider config={privyConfig}>
  <TradeCoreProvider>
    <HyperliquidAuthProvider>
      {children}
    </HyperliquidAuthProvider>
  </TradeCoreProvider>
</HyperliquidPrivyProvider>
```

`HyperliquidAuthProvider` 内部通过现有 `useTradeCore()` 拿 `TradeCoreHandle`。后续如果要做纯 package demo，可以再提供接收 `tradeCore` prop 的低层 Provider，但第一阶段不需要。

```tsx
<HyperliquidAuthProvider
  onStatusChange={trackAuthStatus}
>
  {children}
</HyperliquidAuthProvider>
```

```ts
const {
  status,
  masterWallet,
  agentWallet,
  login,
  logout,
  refresh,
  approveAgent,
  approveBuilderFee,
  revokeBuilderFee,
  canTrade,
} = useHyperliquidAuth();
```

Privy 配置由 `HyperliquidPrivyProvider` 持有；`tradeCoreHandle` 由现有 `TradeCoreProvider` 产生。第一阶段为最小变更，保留现有 `TradeCoreProvider`。

## 状态流

```txt
Unauthenticated
  -> PrivyAuthenticated
  -> MasterWalletReady
  -> AgentWalletReady
  -> NeedsAgentApproval
  -> NeedsBuilderFeeApproval
  -> TradingReady
```

映射到 `trade-core`：

- `Unauthenticated` / `PrivyAuthenticated` 是 auth 包 UI 状态。
- `NeedsAgentApproval` / `NeedsBuilderFeeApproval` / `TradingReady` 复用 `WalletState`。
- `WrongRole` 直接展示为阻断状态，提示换钱包或退出。

## apps/web 接入

第一阶段只做接线替换：

- `App.tsx` 保留 `IntlProvider`、`FingerprintProvider`、`UIKitLocaleProvider`、`TradeCoreProvider`。
- 用 `HyperliquidPrivyProvider` 替代 `MyPrivyProvider` 的 Privy 配置职责。
- 在 `TradeCoreProvider` 内侧挂 `HyperliquidAuthProvider`，负责 wallet sync 与 onboarding 编排。
- Header / AccountPopover 改为消费 `useHyperliquidAuth` 或包内 `AccountButton`。
- 下单入口只读 `canTrade` 与 `status`，不直接操作旧全局弹窗状态。

旧代码处理：

- `DisclaimerAndSignDialog`、旧 `signatureLogin`、`useOnboarding` 不在新路径中引用。
- `WalletConnectDialog` 暂时保留文件但从新路径断开，确认无引用后另起清理任务。
- `apps/web/src/modules/wallet` 现有 hook 中可复用的逻辑迁入新包，迁移后页面侧只留薄适配。

Deferred cleanup after `hyperliquid-auth` adoption:

- `apps/web/src/modules/walletConnect/components/WalletConnectDialog.tsx`
- `apps/web/src/modules/layout/components/DisclaimerAndSignDialog`
- `apps/web/src/hooks/useOnboarding.ts`
- `apps/web/src/modules/layout/apis/signatureLogin.api.ts`

## 错误处理

- Privy 未 ready：保持 loading，不触发 HL refresh。
- 无 master wallet：停在 `PrivyAuthenticated`，提示创建或重试 embedded wallet。
- 创建 agent wallet 失败：停在 `MasterWalletReady`，允许重试。
- `approveAgent` 被拒绝：停在 `NeedsAgentApproval`，不自动重弹签名。
- `approveBuilderFee` 被拒绝：停在 `NeedsBuilderFeeApproval`，不自动重弹签名。
- `WrongRole`：阻断交易，提示当前地址是 agent / vault / subAccount，不作为主账户交易。
- HL info 请求失败：保留上一次状态并提供 refresh；没有上一次状态时展示可重试错误态。

## 测试

单元测试：

- `WalletSelectionService`：选择默认 embedded master、创建/选择 additional embedded agent、外部钱包优先级。
- `privyToWalletSource`：地址校验、provider 透传。
- `OnboardingCoordinator`：refresh、approveAgent、approveBuilderFee、revokeBuilderFee 调用顺序。
- 状态流：无钱包、缺 agent、缺 builder fee、Ready、WrongRole。

集成测试：

- mock Privy hooks + fake `TradeCoreHandle`，覆盖登录到 Ready 的主路径。
- Header AccountButton 在各状态下的渲染。
- 下单按钮在非 Ready 状态下打开 auth/onboarding，而不是旧弹窗。

手测：

- testnet 邮箱登录。
- 自动创建 master embedded wallet。
- 创建 additional agent wallet。
- `approveAgent`。
- `approveBuilderFee`。
- 刷新页面后从 Privy + HL info 恢复 Ready。
- logout 后清理 signer bridge 与 React Query auth 状态。

## 分阶段实施

### Phase 1：包骨架与 headless hook

创建 `packages/hyperliquid-auth`，迁移 `privyToWalletSource` 与 wallet selection 逻辑，暴露 `HyperliquidAuthProvider` / `useHyperliquidAuth`。

### Phase 2：Privy email-first 钱包模型

实现 embedded master 选择、additional embedded agent 创建、`setMasterWallet` / `setAgentWallet` 同步。

### Phase 3：HL onboarding 编排

复用 `WalletOnboardingService`、`approveAgent`、`approveBuilderFee`，做 Ready 状态输出。

### Phase 4：apps/web 接入

替换 header/account 入口和交易页 gating，断开旧弹窗状态。

### Phase 5：清理旧链路

确认无引用后清理旧登录残留。该阶段单独 review，避免和接入 PR 混在一起。

## 非目标

- 不重写 `trade-core`。
- 不接 based.one 私有 API。
- 不实现 whitelabel layout / tenant plugin。
- 不实现后端托管 agent signer。
- 不迁移充值提现。
- 不改 `perp-dex-old`。

## 待实现前确认

第一版默认使用 Privy embedded wallet 作为 master，并通过 Privy additional embedded wallet 作为 agent。这个选择与 Based-like email-first UX 最接近，也能复用当前 `trade-core` 的 master/agent 设计。
