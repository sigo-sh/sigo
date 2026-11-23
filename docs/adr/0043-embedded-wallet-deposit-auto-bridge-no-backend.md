---
status: accepted
date: 2026-06-27
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing
  - 0155-deposit-flow-outlives-dialog-and-credit-by-ledger
codified_in: []
---

# 内嵌钱包充值走「地址 + 到账自动桥」，不复制官方多链后端

Status: accepted；「仅 Arbitrum USDC」与「QR 仅 mobile」两句部分 superseded by [ADR-0145](./0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing.md)——embedded 钱包 USDC 的 B1（显地址 → 到账自动桥）机制不变；第 3 条「equity 轮询做到账检测」superseded by [ADR-0155](./0155-deposit-flow-outlives-dialog-and-credit-by-ledger.md)（改判 HL 账本 `deposit` 条目）

## 背景

充值弹窗按 master 钱包类型分两支（`walletClientType === "privy"` = embedded，否则 external，见 [ADR-0042](./0042-login-identity-vs-account-identity-in-auth-context.md) / `WalletSelectionService`）。external 钱包自带 USDC，一直是「输金额 → 签 `USDC→bridge` transfer」单步流程；embedded（email 登录）钱包初始为空，是这条决策的对象。

官方 HL 的 email 充值是「往生成的地址发**任意链任意币**（Arbitrum USDC / BTC / ETH / SOL …），HL 自动到账」——这是 **HL 自有的后端入账基建**（跨链监测 + 兑换 + credit）。本项目是 **builder code 第三方客户端，没有这套后端**；repo 内也**无 gas 赞助 / paymaster / 4337** 基建。因此官方那套「纯地址即可」对我们不可复制：往 embedded 地址转的 USDC 只会卡在 embedded 钱包、永不进 HL（HL bridge 只给「发送方」入账）。

## 决策

embedded 分支采用 **「显收款地址 + 到账后自动桥」（B1）**：

1. 弹窗显示 embedded 钱包 Arbitrum 地址 + 复制（QR 仅 mobile 充值屏，PC/web 设计稿不含），警示文案明确「只收 **Arbitrum 原生 USDC** + 需**少量 ETH 付 gas**，最低 5 USDC」。
2. 轮询 embedded 钱包余额；当 **USDC ≥ min 且 ETH ≥ gas 估算** 时，用 Privy embedded 钱包（无确认弹窗）**自动签一笔 `USDC→bridge` transfer**。
3. 复用 `useDepositCredit`（equity 轮询）做到账检测，与 external 分支同构收尾（pending / credited / timeout）。
4. 只到 USDC、缺 ETH gas → 显「再转点 ETH 付 gas」中间态（无 gas 赞助下不可绕过）。

支持范围**仅 Arbitrum USDC**（asset/chain 选择器保持单选项、结构留扩展位），不试图复制官方多链入账。

自动桥逻辑（轮询 + 自动签 + 状态机）抽成 `@sigla/funds` 的 headless hook（ADR-0034 默认门），web 表单只渲染状态，mobile 将来可复用。

## 考虑过的替代

- **A. 纯地址 + Done（照搬设计稿 / 官方 UX）**：对我们等于骗钱——USDC 卡在 embedded 钱包不进 HL。出局。
- **B2. embedded 也保留金额框（按余额双态、用户手动签桥）**：最稳、状态机最简，但偏离设计稿「无输入框」目标 UX。次选兜底。
- **B3. 引入 gas 赞助（paymaster/relayer），做到「只转 USDC 即可」**：才是官方级体验，但属于另起一个基建项目（选型 + 接入，blast radius 大），不塞进本次「优化充值」，如需另立项。

## 后果

- embedded 用户被要求同时转 USDC + 少量 ETH，比官方多一步——这是「无自建后端、无 gas 赞助」下的诚实代价，须在 UI 文案讲清。
- 推翻 `features/funds/CONTEXT.md` 旧表述（「web DepositForm 是逻辑权威、收款地址只是前置」）：缺的「到账自动桥」这步由本决策补上；CONTEXT.md 同步修订。
- 自动签 + bridge transfer 属签名活路径，按 CLAUDE.md 铁律须 **testnet QA 跑通**方可上生产；「到账自动桥」的确切触发/ gas 估算门槛须 testnet 实测核对。
