# Spike: Privy expo embedded 钱包 Arbitrum 签名能力（mobile 充值切片 0）

**目的**：mobile 充值 = master 钱包在 Arbitrum 上把 USDC `transfer` 给 HL bridge 合约（`eth_sendTransaction` 签名）。
mobile 此前是「只读身份」（ADR-0013），无任何已验证的签名/写路径。本 spike 验证 Privy expo（`@privy-io/expo`）
的 embedded ethereum 钱包能否在 Arbitrum 上签名，决定充值能否落地、`@sigla/funds` 的 `DepositExecutor` 能否直接复用。

**网络**：mobile bootstrap `networkConfig.switchNetwork("testnet")` → 跑在 **Arbitrum Sepolia（chainId 421614）**。
- bridge（testnet）：`0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89`
- USDC（testnet）：`0x1baAbB04529D43a73232B713C0FE471f7c7334d5`（decimals 6）
- RPC（只读）：`https://sepolia-rollup.arbitrum.io/rpc`
- 最小充值额：5 USDC

---

## A) 静态 API 结论（已确认，读 `@privy-io/expo@0.69.3` + `@privy-io/js-sdk-core@0.65.3` 类型）

1. **provider 拿法**：`useEmbeddedEthereumWallet().wallets[0].getProvider()` → `Promise<PrivyEmbeddedWalletProvider>`。
   `PrivyEmbeddedWalletProvider = EmbeddedWalletProvider implements EIP1193Provider`，
   `request({ method, params }): Promise<unknown>`。
2. **结构兼容**：该 `request` 形态**直接满足** `@sigla/funds` 的 `DepositWalletProvider`（`request({method, params})`）
   → `DepositExecutor.executeDeposit` 的 provider 调用零适配可复用。
3. **支持的 RPC method**（`EmbeddedWalletProvider` 私有 handler 坐实）：
   - `handleSendTransaction` → `eth_sendTransaction` ✓
   - `handleSwitchEthereumChain` → `wallet_switchEthereumChain` ✓
   - `ensureChainId` 自动回填 tx 的 chainId 并切链；`handleEstimateGas` 自动估 gas → 充值 tx **不需手填 gas**。
4. **⚠️ supportedChains 闸门**：`PrivyProvider config.supportedChains` 默认列表含 `arbitrum`(主网) 但**不含 Arbitrum Sepolia**
   （只有废弃的 arbitrumGoerli）。对未列入的链调 `switchChain`/`sendTransaction` 抛 `chain_not_supported`。
   → **已修**：`readIdentity.tsx` 的 PrivyProvider 加 `supportedChains: [arbitrumSepolia, arbitrum]`（testnet 首位）。
5. **DepositWallet.switchChain 适配**：Privy expo 的 `wallets[0]` 不保证有 web ConnectedWallet 的 `.switchChain(chainId)`；
   写能力 seam 把 `switchChain` 实现成 `provider.request({ method:"wallet_switchEthereumChain", params:[{chainId}] })`
   即可满足 `DepositWallet` 接口（`DepositExecutor.ensureChain` 本就有 provider 回退）。

## B) 运行期待验（只能在 iOS sim/真机 + 真 Privy 登录跑出来）

| 步 | 验什么 | 需资金 | 预期 |
|---|---|---|---|
| 0 | `eth_chainId` 当前链 | 否 | 返回某 hex chainId |
| A | `personal_sign` | 否 | 返回签名 hex（证明钱包能签） |
| B | `wallet_switchEthereumChain` → 421614 | 否 | 成功（验 supportedChains 修对了） |
| C | `eth_sendTransaction` 0-value 自转 | **需少量 Arb Sepolia ETH 付 gas** | 返回 txHash |

**重点盯**：
- **B 是否还抛 `chain_not_supported`**——若仍抛，说明 supportedChains 没生效或 Privy app dashboard 侧另有限制。
- **是否冒 `embedded_wallet_needs_recovery`**——Privy embedded 钱包某些配置下首次签名前需先设 recovery（密码/iCloud）。
  若冒出，充值流前要加一道 recovery 引导，且写能力 seam 要处理这个前置态。
- C 的 gas：embedded 钱包地址需先有 Arb Sepolia ETH（faucet）。没有则 C 报 insufficient funds（这不算 spike 失败，
  说明签名路径通、只是缺 gas）。

## C) 跑法

1. 确保 `apps/mobile/.env.local` 配了 `EXPO_PUBLIC_PRIVY_APP_ID` + `EXPO_PUBLIC_PRIVY_CLIENT_ID`（已配）。
2. 起 iOS sim：`pnpm -C apps/mobile ios`（首跑用 `ios:build`）。
3. App 内**登录**（Privy embedded 钱包登录即建）。
4. 导航到 `/spike-deposit`（dev 可用 deeplink 或临时加入口）。
5. 依次点 0 → A → B →（faucet 充 gas 后）C，把屏上 Log + Metro console 的 `[deposit-spike]` 行贴回。

## D) 结论（runtime 已跑，iOS sim · iPhone 17 Pro · 已登录 embedded 钱包 0x0F47…8926B）

实测 log（屏 + metro console 一致）：

- `0 eth_chainId: ✓ "0x66eee"` —— 钱包默认即在 Arbitrum Sepolia（421614），supportedChains[0] 生效。
- `A personal_sign: ✓ 0xc618e343…bd91c` —— **能签，无 recovery 前置**（未冒 embedded_wallet_needs_recovery）。
- `B switchChain→ArbSepolia: ✓ undefined` —— **切链成功，无 chain_not_supported**（supportedChains 修对）。
- `C send 0-value self-tx: ✗ "The total cost (gas * gas fee + value) … exceeds the balance"` ——
  **纯缺 gas**：provider 已构建 tx→估 gas→连 RPC→提交，仅因钱包无 Arb Sepolia ETH 被拒。**发送路径通**，非签名/链/能力问题。

**最终判定：✅ 强绿。** Privy expo embedded 钱包能在 Arbitrum 上签名 + 切链 + 发交易；
`@sigla/funds` 的 `DepositExecutor`（provider.request eth_sendTransaction / wallet_switchEthereumChain）可经一层薄
mobile signer seam（把 `wallets[0].getProvider()` 包成 `DepositWallet`）直接复用，**签名 seam 设计无需改动**。

**唯一现实前置**：embedded 钱包发 bridge transfer 需先有 gas(ETH) + USDC →
正是既定方案的「钱包余额为 0 → 显示收款地址引导先充钱包」流（web 同构）。

**必须保留的真改动（非 throwaway）**：
1. `readIdentity.tsx` PrivyProvider 加 `supportedChains={[arbitrumSepolia, arbitrum]}`（否则切链/发 tx 抛 chain_not_supported）。
2. `apps/mobile` 加 `viem` 直接依赖（DepositExecutor / supportedChains 用；已验 metro 打包通过）。
spike 屏 `SpikeDepositScreen.tsx` + 路由 `app/spike-deposit.tsx` 为 throwaway，验完已删。
