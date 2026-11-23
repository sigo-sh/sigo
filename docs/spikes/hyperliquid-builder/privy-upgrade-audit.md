# Privy SDK 升级核查（Phase 0 prep）

> **结论**：必须从 Privy v2 升级到 **v3**。`@privy-io/react-auth ^2.24.0 → ^3.x`、`@privy-io/wagmi ^1.0.3 → ^2.x`。viem 与 wagmi 当前版本兼容，**不需要**升级。
> **影响范围**：5 个 hook 文件 + 1 个 root provider；约 1-2 天工作量。
> **执行时机**：Phase 0 期间，与「删旧私有包」同一 PR 内做完，避免 v2/v3 同时存在。

## 1. 当前版本（基线）

`apps/web/package.json`：

```json
{
  "@privy-io/react-auth": "^2.24.0",
  "@privy-io/wagmi": "^1.0.3",
  "viem": "2.28.4",
  "wagmi": "2.15.4",
  "ethers": "^5.7.2"
}
```

`packages/typescript-sdk/examples/react/package.json`（旧示例代码，**Phase 0 整包删除**）：

```json
{
  "@privy-io/react-auth": "^3.0.1",
  "@privy-io/wagmi": "^2.0.0"
}
```

⚠️ 注意：旧示例已用 Privy v3，说明 v3 在本仓库依赖图内是可被解析的版本——但因 `packages/typescript-sdk` 即将在 Phase 0 被删，`apps/web` 仍滞留在 v2。

## 2. HL Recipe 要求的 Privy API（v3 only）

根据 [Privy HL Client-side SDKs](https://docs.privy.io/recipes/hyperliquid/client-side-usage) 与 [Builder Codes](https://docs.privy.io/recipes/hyperliquid/builder-codes)：

| API | 作用 | 引入版本 |
|---|---|---|
| `toViemAccount({ wallet })` (from `@privy-io/react-auth`) | Privy 钱包 → viem `Account`，喂给 `@nktkas/hyperliquid` ExchangeClient | **v3.x** |
| `createViemAccount` (from `@privy-io/node/viem`) | 后端 / Node 端等价 API | v3.x |
| `useWallets()` 返回 wallets 含 `walletClientType: 'privy' \| 'metamask' \| ...` discriminator | 区分 external wallet vs embedded agent wallet | v3.x（v2 也有 `useWallets` 但形状不同） |

**v2 没有 `toViemAccount`**，所以 HL recipe 在 v2 上不能直接照抄。

## 3. 受影响文件清单

`apps/web/src` 内引用 Privy 的文件（已 grep 确认）：

| 文件 | 用途 | v2 → v3 改动 |
|---|---|---|
| `hooks/usePrivyEmbeddedProvider.ts` | `useWallets()` 找 embedded provider 暴露到 `window.edgePrivyProvider` | wallet 形状可能变化（`walletClientType` discriminator）；老的桥接逻辑大概率连同 hook **整个删除**——HL recipe 不需要 window provider |
| `hooks/useMulticallBalance.ts` | `usePrivy().user` 拿地址做 multicall | `usePrivy` 在 v3 形状基本兼容；**legacy 业务，整体删除** |
| `hooks/useV2Onboarding.ts` | 旧 V2 注册流程（`useSignMessage` / `useSignTypedData`） | **legacy，整体删除** |
| `hooks/usePrivyIdentityToken.ts` | `useIdentityToken`、`usePrivy().getAccessToken` 取 Privy JWT 给旧 backend | **legacy，整体删除**（HL 不要 identity token） |
| `hooks/useExternalWallet.ts` | external wallet detection / connect 流程 | **保留并改造**：是新 D4 WalletOnboarding 的实质前身——v3 形状 + HL recipe pattern |
| `modules/unified-asset/withdraw/hooks/useWithdraw.ts` | 旧提现流程 | **legacy，整体删除**（替换为 D5 UniversalWithdraw + HL withdraw3） |
| `App.tsx` / `main.tsx`（root `<PrivyProvider>`） | Privy 全局配置 | v3 的 `<PrivyProvider>` config 形状有变（embeddedWallets / loginMethods 等）—— review 配置 |

## 4. 升级动作清单（Phase 0 内执行）

执行顺序很重要：先删旧私有包，再升 Privy，否则 v3 + 老代码可能直接编译失败。

- [ ] **Step 1**：删除旧私有包（`packages/<旧>-*`、`packages/typescript-sdk`、`packages/typescript-sdk/examples`）— 顺手删了 5 个 legacy hook 中的 4 个
- [ ] **Step 2**：升级依赖
  ```bash
  pnpm --filter @sigla/web add @privy-io/react-auth@^3 @privy-io/wagmi@^2
  ```
- [ ] **Step 3**：根 provider review
  - `<PrivyProvider>` 的 v3 config schema（embeddedWallets / loginMethods / appearance）
  - 验证 `loginMethods` 包含 wallet（external 必备）
- [ ] **Step 4**：`hooks/useExternalWallet.ts` 改造为 D4 WalletOnboarding 状态机种子
  - 不要原地大改——按 PRD §D4 重写为 6 状态机
  - 老 hook 留作参考，新 hook 命名为 `useWalletOnboarding`
- [ ] **Step 5**：跑 `pnpm typecheck` + `pnpm lint` + `pnpm test`，全绿
- [ ] **Step 6**：Privy dashboard 配置 HL 链 ID（mainnet = HL chain，testnet = HL testnet chain，注意 user signed action 在 ethereum mainnet chainId 1）

## 5. v2 → v3 breaking changes 注意（来自 Privy changelog + 2026-05-29 throwaway branch 实测）

### 5.1 实测结果（branch `hl-prep-privy-v3-recon`，已删除）

在 main 上建 throwaway branch，按 [v3 migration guide](https://docs.privy.io/basics/react/advanced/migrating-to-3.0) 装包：

```bash
pnpm --filter web add @privy-io/react-auth@^3.28.0 @privy-io/wagmi@^2.1.3
```

实测结果（基于 commit `4243942`）：

| 检查项 | 结果 |
|---|---|
| `pnpm install` | ✅ 成功，2 个 peer dep 警告（见 5.2） |
| `pnpm --filter web check-types` | ✅ **0 个新增 TypeScript 错误**；baseline 14 条保持 |
| `pnpm typecheck:baseline` | ✅ 全绿 |
| `pnpm eslint:baseline` | ✅ 全绿，1777 条违规不增不减 |

**结论**：**Privy v2 → v3 在本仓库类型层面是零成本升级**。原因 —— 本仓库的 `MyPrivyProvider.tsx` 已经使用了 v3 兼容写法（`embeddedWallets.ethereum.createOnLogin` + `walletList: ["detected_ethereum_wallets"]`），不是 v3 才有的新写法被 v2 拒绝。Privy v2 的最后几个 minor 版本（v2.24+）已经把 v3 路径 additively 加进来，v3 只是删了 deprecated 路径——本仓库恰好没踩 deprecated 路径。

### 5.2 Peer dep 警告（必须解决）

实测 `pnpm install` 输出 2 个 peer dep 警告：

```
@privy-io/wagmi 2.1.3
├── ✕ unmet peer viem@^2.43.1: found 2.28.4
└── ✕ unmet peer wagmi@^2.15.5: found 2.15.4
```

需要在升 Privy v3 同一 PR 内顺手把：

- `viem`: `2.28.4` → `^2.51.3`（latest v2.x）
- `wagmi`: `2.15.4` → `^2.15.5+`（保持 v2 major，**不要升 v3**——`@privy-io/wagmi` v2 不兼容 wagmi v3）

升 viem 跨 0.23 个 minor 版本（2.28 → 2.51）—— minor patch，risk 低；但保险起见，升完跑全 baseline 验证。

### 5.3 Privy v3 真实 breaking changes 清单（与本仓库相关性标注）

| 变更 | 本仓库受影响 | 处置 |
|---|---|---|
| `embeddedWallets.createOnLogin` (top-level) 移除，改为 `embeddedWallets.ethereum.createOnLogin` | ✅ **已用 v3 写法**（MyPrivyProvider.tsx:135） | 无 action |
| `walletList: ["detected_wallets"]` 改为 `"detected_ethereum_wallets"` | ✅ **已用 v3 写法**（MyPrivyProvider.tsx:175） | 无 action |
| `requireUserPasswordOnCreate` 移除 | ❌ 未使用 | 无 action |
| `suggestedAddress` from connectWallet / linkWallet 移除 | ❌ 未使用 | 无 action |
| `useSignAuthorization` → `useSign7702Authorization` | ❌ 未使用 | 无 action |
| `useSetWalletPassword` → `useSetWalletRecovery` | ❌ 未使用 | 无 action |
| `useLoginToFrame` → `useLoginToMiniApp` | ❌ 未使用 | 无 action |
| `verifiedAt` on linkedAccounts → `firstVerifiedAt`/`latestVerifiedAt` | ❌ 未使用（仅 i18n 文案有「verifiedAt」字眼，与协议无关） | 无 action |
| `useFundWallet` 签名变化 | ❌ 未使用 | 无 action |
| Moonpay config 从 hook param 移到 `PrivyProviderConfig` | ❌ 未使用 | 无 action |
| Solana 相关 changes（peer deps + hooks）| ❌ 不用 Solana | 无 action |
| 新增 `toViemAccount` / `createViemAccount` | ✅ HL recipe 需要 | Phase 1 D4 / D1 用 |

### 5.4 在 apps/web 实际 import Privy 的文件清单（grep 实测 24 个）

之前的 §3 表只列 5 个 legacy hook —— **实际 Privy 引用面更广**：

**legacy（Phase 0 内删除，无需 v3 适配）**：
- `hooks/useV2Onboarding.ts`
- `hooks/usePrivyIdentityToken.ts`
- `hooks/usePrivyEmbeddedProvider.ts`
- `hooks/useMulticallBalance.ts`
- `hooks/useEnsureIsolatedMarginSigner.ts`
- `modules/account/components/SubAccountTransferV2/`
- `modules/account/hooks/subaccountV2.tsx`
- `modules/account/hooks/useEnsureAccountKeys.ts`
- `modules/unified-asset/internal-transfer/`
- `modules/unified-asset/deposit/spot/`
- `modules/perpetuals/hooks/useSubAccountV2.ts`
- `modules/perpetuals/hooks/useMarginMode.ts`
- `modules/keyManagement/components/CheckKeyDialogV2.tsx`
- `modules/layout/components/MpcHandler.tsx`
- `modules/layout/components/MpcConnect.tsx`
- `modules/layout/components/MpcConnectUpdater.tsx`
- `modules/layout/components/UserUpdater.jsx`
- `modules/account/components/VerifyEmailDialog.tsx`

**保留并按 HL recipe 改造**：
- `modules/layout/components/MyPrivyProvider.tsx` — 根 Provider（appId 切换 mainnet/testnet 改成 HL chain ID）
- `modules/walletConnect/components/WalletConnectDialog.tsx` — login dialog
- `modules/layout/components/ReconnectWalletOnSwitchAccount.tsx` — wallet 重连（review 是否仍必要）
- `modules/layout/components/Header.tsx` — 顶部 user / wallet 状态
- `modules/layout/components/DisclaimerAndSignDialog/useDisclaimerSign.ts` — 看是否要 / 改造
- `hooks/useExternalWallet.ts` — Phase 1 D4 WalletOnboarding 状态机种子
- `hooks/useEmbeddedWallet.ts` — 加 `toViemAccount` 桥接到 viem signer
- `hooks/useLogout.ts` — 极简，直接保留

**新增**：
- `hooks/useWalletOnboarding.ts` — Phase 1 D4 6 状态机
- `infrastructure/hyperliquid/PrivySignerBridge.ts` — Privy + viem + HL ExchangeClient 桥接

### 5.5 升级动作（Phase 0 内一并执行）的修正

§4 的执行顺序仍然正确，但 **Step 2** 命令应同时升 viem + wagmi：

```bash
pnpm --filter web add @privy-io/react-auth@^3 @privy-io/wagmi@^2 viem@^2.51 wagmi@^2.15
```

并在升级后**先于改任何业务代码前**跑：
```bash
pnpm typecheck:baseline && pnpm eslint:baseline
```

只要两条都过，Privy 升级 PR 即可独立 merge——其余 hook 改造在后续 PR 内做。

## 6. 风险与缓解

| 风险 | 概率 | 缓解 |
|---|---|---|
| Privy v3 与 wagmi 2.15.4 微版本不兼容 | 低 | 升级后 `wagmi.config` + connectors 跑 e2e 验证；如不兼容 wagmi 跟随升级 |
| `<PrivyProvider>` config 形状大改 | 中 | 不是阻塞，按 v3 migration guide 跟着改即可 |
| 老 hook 删除后误删非 Privy 业务 | 低 | 文件级删除前 git grep 确认入口已无引用；分小 commit 删除 |
| Privy v3 在 React 19 下有兼容问题 | 低 | 本仓库已 React 19，升级前查 Privy v3 README 是否声明 React 19 支持；若否 Privy support 联系 |

## 7. 不在本次升级范围

- ❌ viem 不升级（2.28.4 满足 `@nktkas/hyperliquid` v0.32.x 要求）
- ❌ wagmi 不升级（2.15.4 满足 `@privy-io/wagmi v2` 要求）
- ❌ ethers v5 暂保留（如全代码无引用可顺手删；列入 Phase 0 清单单独验证）

## 8. Privy dashboard 端配置（运维侧）

不属于代码改动，但 Phase 0 内必做：

- [ ] 在 [Privy dashboard](https://dashboard.privy.io) 内确认 app config 启用 wallet login（external + embedded）
- [ ] 允许的 chain list 包含 HL mainnet chain ID + HL testnet chain ID
- [ ] embedded wallet creation 策略：`useSignMessage` / `useSignTypedData` 可签名
- [ ] 应用元数据（logo / name / 用户协议链接）准备就绪
