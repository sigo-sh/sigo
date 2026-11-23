---
status: accepted
date: 2026-06-28
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 钱包角色纯度：一地址 master XOR agent + 账户按登录身份定 + agent 专职 index≥1

把 Sigla 的钱包角色模型钉死三条不变量，根治「邮箱登录复用 agent 化内嵌钱包当 master」的 WrongRole 撞车（缺陷 2）：

1. **账户身份按登录身份定**：外部钱包登录 → master = 外部钱包地址；邮箱/social 登录（无外部钱包）→ master = 专职内嵌 master 钱包（`index0`）。**邮箱账户与外部账户是两个独立 HL 账户**（各自资金/持仓），对齐官方 HL。
2. **角色纯度**：一个地址**要么 master 要么 agent，永不两栖**。作为邮箱 master 候选的内嵌 `index0` **永久保留为 master，永不被 `approveAgent`**。
3. **agent 专职**：agent 永远取 `index≥1` 的内嵌钱包，**每个 master 配独立一把**；托管仍走 Privy 内嵌（[ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md) 不变，浏览器不落私钥）。

## 背景与依据

- **真实撞车**（testnet 实证）：内嵌钱包 `0x0F4766…926B` 是 master `0x7fea…d824`（用户的外部 MetaMask）的 named agent `sigla-agent`（`extraAgents` 实测含它、`userRole` 返回 `agent`）。用户改用邮箱登录、外部钱包未连 → `WalletSelectionService` 回退用**同一把** `index0` 当 master → HL 仍记得它是 agent → `WrongRole`、Account 全 $0。详见 `.scratch/account-identity-display/issues/01`。
- **撞车的播种点**：`WalletSelectionService.selectHyperliquidWallets`——外部钱包登录时 master=外部钱包，唯一内嵌钱包 `index0` 落入 agent 候选 → 被 `approveAgent` → `index0` 角色翻转。而邮箱登录又恰选 `index0` 当 master。**同一地址在不同登录方式下身份翻转**，但 HL 的地址角色全局唯一。
- **HL 官方禁复用 agent 地址**（doc：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets ）：
  - "it is **strongly** suggested to not reuse their addresses. Once an agent is deregistered, its used nonce state may be pruned." ⇒ agent 化的 `index0` 即便到期/注销也不该回收当 master。
  - named API wallet 按「名字 + master」唯一，重名 approveAgent 即替换；同地址不能同时当两个 master 的 agent（代码已遇 `extra agent already used` 错误）⇒ 每 master 必须配**独立** agent 地址。
- **模型 B 物理不成立**：想让邮箱 / 外部统一成一个 HL 账户（master 恒为外部钱包），但邮箱单独登录时外部钱包没连上、**签不了那个 master** → 邮箱登录无法独立交易。HL 协议层「地址即账户」，签名能力绑私钥，无法绕过。

## 考虑过的方案

- **模型 B（邮箱/外部统一为一个账户）**：拒绝——邮箱登录签不了外部 master，物理不成立，且与官方 HL「登录哪把钱包就是哪个账户」相悖。
- **维持现状（`index0` 双重身份）**：拒绝——就是缺陷 2 本身；违反 HL 禁地址复用。
- **agent 改用非 Privy 的本地临时 keypair**（不占内嵌钱包）：拒绝——偏离 [ADR-0013] 的 Privy 内嵌托管（KMS、浏览器不落私钥），blast radius 更大且无必要；专职 `index≥1` 内嵌钱包已解决问题。
- **存量坏账自动建一把干净内嵌当邮箱 master**（D6 增强）：本期**不做**——存量坏账少、有外部钱包登录路径可用；HL 禁复用使该增强不是「恢复 `index0`」而是「另起新空账户」，价值有限，YAGNI。保留为可选后续。

## 后果

- **`WalletSelectionService` 改动（核心）**：选 agent 的候选**排除 `index0`**（`walletIndex !== 0`）。缺合格 agent 时 provider 仍走 `createWallet({ createAdditional: true })` 建 `index≥1`。这一刀断掉角色翻转。
- **存量坏账（如本案 `0x0F47…926B`）**：`index0` 已 agent 化、HL 禁复用 → 邮箱登录该账户**仍 WrongRole**（正确拦截），但文案改为**准确指引**（不再「请切换到 master wallet」，吃掉 [ADR-0042](./0042-login-identity-vs-account-identity-in-auth-context.md) 留下的缺陷 1 follow-up `.scratch/account-identity-display/issues/01`）。该用户用外部钱包 `0x7fea…d824` 登录照常可用。
- **新账户永不再撞**：fresh 邮箱用户 `index0` 恒干净当 master、agent 走 `index1`；外部用户 agent 走 `index1`、`index0` 留作未来邮箱 master。
- **CONTEXT 术语**：[[Agent Wallet]] 补「专职、`index≥1`、永不与 master 候选同址」；[[读账户身份]] / [[登录身份]] 补「按登录身份分账户、邮箱账户 ≠ 外部账户」。
- ⚠️ **上线前 testnet QA**（签名活路径，CLAUDE.md 铁律）：① fresh 邮箱登录 → `index0` master + `index1` agent 全程可下单；② 外部登录后再邮箱登录 → 两个独立账户、互不污染；③ 坏账邮箱登录 → 准确 WrongRole 文案。D7 低优先实测项：deregister/过期 agent 的 `userRole` 实际值（设计不依赖，因永不复用）。
