---
status: accepted
date: 2026-06-09
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 读身份与写能力解耦 + 下单就绪只认本地可签名 agent

把 account context 对交易 context 发布的身份**一拆为二**：**读身份**（Master 地址，连上钱包即就绪，驱动所有账户数据只读查询）与**写能力**（`TradingSigner`，要 master + 本地可签名 agent + builder fee 才就绪，仅用于发 action）。同时纠正 onboarding 状态机：**「下单就绪（Ready）」的判据是「我们自己控制的那把 agent（Privy 内嵌钱包）已被 master 在链上 approveAgent 且未过期」**，而非「链上存在任意 alive agent」；链上 `extraAgents` 仅作该 agent 的**批准/存活 oracle**，不再从中"挑"agent，也不再用 origin-scoped 的 localStorage（`AgentWalletStore`）当就绪门。

## 背景与依据

- **官方 HL app 是参照基准**：testnet 上同一 master 钱包，未 Enable Trading 时 `Available to Trade` 与 `Positions` 照常显示（读身份），而下单区是 `Enable Trading` → `Establish Connection` 签名（写能力未就绪）。证明只读账户数据按 master 地址走公开 `/info`，**不依赖任何交易授权**。HL doc：`clearinghouseState` / `extraAgents` 按 user 地址查（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint ）。
- **真实 bug**：旧实现把 perps 的账户读 hook 接在 `signer?.accountAddress` 上，而 `useTradingSigner` 要 master+agent 都就绪才返回；未开启交易 / agent 不在本地 → signer undefined → 「可用」`--` + 持仓全空，即便钱包里有钱有仓。
- **状态机失配的总根**：`deriveOnboardingStatus` 用链上**所有** alive `extraAgents` 判 Ready（`aliveAgents.reduce(取 validUntil 最大)`——等于"从链上挑一只 agent"），而 `selectHyperliquidWallets` 另算本地 `agentWallet`。两个计算**输入不同、永不交叉校验**：当 master 的仓位是用**别处的 agent**（如官方 HL app 的 agent key）开的，链上那只 alive 但不是我们的内嵌钱包 → 前者判 `TradingReady`（显示买卖按钮），后者 `agentWallet=null`（signer 建不出 → 签不了、也读不到）。换 origin（如 8082 端口）时 localStorage 的 agent 映射丢失会放大此问题。
- **架构纪律**：domain 派生应是**单一纯函数真源**（ADR-0009 战术 DDD），不应把"Ready 是什么"散到 React provider 里二次裁决。

## 考虑过的方案

- **读仍绑 `TradingSigner`，但放宽 signer 让只有 master 也能建（只读 signer）**：拒绝——`TradingSigner` 的语义就是"能签名的写身份"，造一个"不能签名的 signer"是语义污染，且没解决"链上挑 agent"的总根。
- **`deriveOnboardingStatus` 不动，在 `HyperliquidAuthProvider` 里把 `walletState.kind===Ready` 与 `needsAgentCreation` 调和**：拒绝——把领域判定散进 React provider，制造第二处"Ready 定义"，必然行为漂移（CONTEXT「Enable Trading 唯一真源」同源教训）。
- **维持现状（读需完整 signer + 链上挑 agent）**：拒绝——与官方 HL 行为相悖，就是当前 bug 本身。
- **保留 `AgentWalletStore`（localStorage）当就绪判断的一部分**：拒绝——origin-scoped、换端口/清缓存即失配；agent 批准的唯一真源应是链上 `extraAgents`。store 至多作多内嵌钱包时的消歧提示，不进就绪判定。

## 后果

- account 发布**两个解耦身份**：读身份（master 地址，见 CONTEXT [[读账户身份]]）+ 写能力（`TradingSigner`）。所有 context 的账户**只读** hook（持仓/余额/挂单/成交，perps 及后续 spot/portfolio）key 在读身份，**绝不等 signer**。
- `deriveOnboardingStatus` 契约变更：新增入参「本地 agent 候选地址」（我们的内嵌钱包）。规则改为 `本地 agent ∈ 链上 alive agents ? (builderFee ? Ready : NeedsBuilderFee) : NeedsAgent`。**删除** `aliveAgents.reduce` 的"挑 agent"逻辑——我们不挑，我们只问链上"我这把批了没"。
- `selectHyperliquidWallets` 里"从链上 alive 列表反向匹配内嵌钱包"的 recovery 段**删除**；agent 身份 = **那把「不是 master」的内嵌钱包**（外部钱包登录→唯一内嵌钱包；邮箱登录→master 选定后剩下的内嵌钱包）。历史遗留多把时：优先链上 alive 的那把，否则取最低 index 并重新 `approveAgent`。是否可用交给上面的纯函数判。`AgentWalletStore` 退出就绪判定（倾向直接删，少一个 origin-scoped 坑）。
- **解析态独立**：Privy 仍在 load / `refresh` 在飞时，下单门显示中性「解析中」态（不复用 NeedsAgent），**绝不**先闪「开启交易」或买/卖再跳变。读身份与写能力两条线各自就绪、互不阻塞——master 地址一到立刻发只读查询，不等 agent 解析。
- 「下单就绪（Ready）」⇔ `TradingSigner` 可构造 ⇔ 真能签名。下单门只在 Ready 显示买/卖；否则 morph 成单颗「开启交易」CTA（NeedsAgent/NeedsBuilderFee 走 `useEnableTrading` 连签）——对齐官方 `Enable Trading` → `Establish Connection`，消灭"显示买卖但点了没反应"。
- 作为 builder-code 下游客户端，我们的"开启交易"是真链上 `approveAgent`（master 签），比 HL 原生 app 的 gas-free session 签名重一档——这是协议接入身份决定的，接受。
- ⚠️ 需 testnet 实测覆盖：未授权可读、approveAgent 后可下单、换 origin 不再失配三条活路径。
