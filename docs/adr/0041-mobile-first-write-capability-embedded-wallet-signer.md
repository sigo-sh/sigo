---
status: accepted
date: 2026-06-26
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 移动端首条写能力 = Privy embedded 钱包直接签 Arbitrum 交易（充值 bridge transfer）

## Status

accepted（2026-06-26，mobile 充值 grilling + spike 产出）。承接 [ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)（读身份 vs 写能力解耦）、[ADR-0033](./0033-native-mobile-app-react-native-reusing-react-free-core.md)（RN+Expo 壳）、[ADR-0034](./0034-platform-neutral-default-export-headless-and-web-subpath.md)（headless 复用边界）。落地分支 `feat/mobile-deposit`。

## 背景

`apps/mobile` 至今是**只读身份**（ADR-0013 的「读身份」一侧）：`readIdentity` 把 Privy 登录态收敛成 `{status, address}`，`privyEnv.ts` 白纸黑字「绝不放任何签名/写能力配置」。账户数据全按 master 地址走公开 `/info`，无任何签名路径。

充值（往 HL 账户充钱）= master 钱包在 Arbitrum 上把 USDC `transfer` 给 HL bridge 合约（`eth_sendTransaction` 签名）。这是 mobile 上要落地的**第一条写/签名路径**，必然跨越当前只读边界。

**关键区分两种「写能力」**：

- **HL `TradingSigner`（ADR-0013）**：master + 本地可签名 agent（Privy 内嵌钱包，链上 approveAgent）+ builder fee 才就绪，用于发 **HL exchange action**（下单/撤单/withdraw3 等，agent 代签）。**mobile 尚无此能力**（无交易）。
- **本 ADR 的写能力**：embedded 钱包**直接**签一笔 **Arbitrum L1 交易**（USDC→bridge transfer）。不经 agent、不发 HL action、不需要 approveAgent / builder fee。是一种更原始的「master 钱包直接上链签名」。

spike（`docs/spikes/mobile-deposit-signing/FINDINGS.md`）实测证实：Privy expo `useEmbeddedEthereumWallet().wallets[0].getProvider()` 返回的 EIP-1193 provider 能在 Arbitrum Sepolia 上 `personal_sign` / `wallet_switchEthereumChain` / `eth_sendTransaction`（仅缺 gas），无 recovery 前置。

## 决策

1. **读/写分离延续到 mobile（不污染 readIdentity）**：`readIdentity` 维持只读不动。写能力是**独立的 opt-in seam** —— 新增 mobile hook `useEmbeddedSigner()`，仅在用户主动发起充值时把 `wallets[0]` 包成 `@sigla/funds` 的 `DepositWallet`。签名只在 `@sigla/funds` 的 `useDeposit.mutate()` 真发起时才发生，hook 本身只产出能力对象。

2. **「Privy 钱包 → DepositWallet」映射抽成纯函数 `toDepositWallet`**：结构性入参（只看 `address` / `getProvider`），与 Privy 类型解耦、可脱 React 单测。`switchChain(chainId)` 用 provider 的 `wallet_switchEthereumChain` 实现（Privy expo wallet 不保证有 web `ConnectedWallet.switchChain`）。

3. **充值的领域/执行/到账检测复用 `@sigla/funds` headless（ADR-0034）**，不在 mobile 重造：`DepositExecutor`（编 bridge transfer calldata）/ `validateDepositAmount` / `useDeposit` / `useDepositCredit` / `useWalletUsdcBalance` 全平台中立。mobile 只新增 signer seam（写能力适配）+ RN 充值屏。

4. **`supportedChains` 必配**：PrivyProvider 顶层加 `supportedChains=[arbitrumSepolia, arbitrum]`。Privy 默认链列表无 Arbitrum Sepolia（仅废弃 arbitrumGoerli）→ 不配则对 testnet 链 `switchChain`/`sendTransaction` 抛 `chain_not_supported`。这是 provider 级配置，不是 readIdentity 的签名能力（readIdentity 仍只读），故落在 PrivyProvider 而不破坏读/写分离。

5. **上线门**：签名活路径——testnet 跑通实下充值 + equity 到账确认后方可上 mainnet（CLAUDE.md 铁律）。

## 考虑过的方案

- **扩展 `readIdentity` 直接暴露 signer**：拒绝——把「只读身份」污染成可写，违背 ADR-0013 读/写分离的精神，且让所有读路径都背上写能力的耦合。
- **为充值另抽一个横向 `@sigla/*` 写能力包**：拒绝——本期只有「充值」一个消费者，抽包=过度抽象（YAGNI）。第二个 mobile 写消费者（如下单 TradingSigner）出现再抽。
- **走 external 钱包 / WalletConnect 签名**：拒绝（本期）——mobile 身份就是 Privy embedded 钱包，无 external 连接基建；引入 WalletConnect 是独立大工程，不在充值范围。
- **mobile 复刻 web 的 agent-based TradingSigner 来签充值**：拒绝——充值是 L1 直接 transfer，不是 HL exchange action，用 agent 签是错配；agent 体系（approveAgent/builder fee）是交易能力，与充值正交。

## 后果

- mobile 从「纯只读」变为「只读 + 一条窄的 opt-in 直签写能力」。写能力暴露面最小化：仅充值屏在用户点击时唤起，平时 App 仍是只读身份。
- 为后续 mobile 写能力（提现 withdraw3、下单 TradingSigner）立了样板：读不动、写各自独立 opt-in seam。提现仍走 `@sigla/funds` headless（`useWithdraw`），届时另立 signer 适配（withdraw3 经 HL action，与本 ADR 的 L1 直签又不同）。
- 充值的真实签名/入账依赖 testnet QA 闭环（issue 05），未经 testnet 不上 mainnet。
