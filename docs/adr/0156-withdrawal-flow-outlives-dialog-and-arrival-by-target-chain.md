---
status: proposed
date: 2026-09-30
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0160-withdraw-destination-forks-by-wallet-custody
codified_in: []
---

# 提现流程活过弹窗，到账判据是目标链实际入账，结果未知交给账本核实

Status: proposed（2026-09-30）；与 [ADR-0155](./0155-deposit-flow-outlives-dialog-and-credit-by-ledger.md) 成对

## 背景

web 提现提交成功后只剩一句「funds should reach your Arbitrum address within about 5 minutes」加一个 Done：不显示金额、手续费、到账地址、交易，关弹窗即清空，也从不确认钱是否真到了。提交结果未知（`ambiguous`）时则是一个不给重试、只让用户「去核历史」的死胡同页。充值侧已按 ADR-0155 做成活过弹窗的 Deposit Flow，同一个资金弹窗两个方向的体验割裂。

## 决策

1. **提现流程（Withdrawal Flow）是 `@sigla/funds` headless 的持久状态**，与 Deposit Flow 同构：按「网络 + master 地址」分键、壳注入设备存储、同一账户至多一条进行中。进行中重开 Withdraw 显示进度，不给第二张表单（防重复提现；提现通常数分钟内完成，挡这几分钟的代价可接受）。
2. **终态是目标链钱包实际入账**（`arrived`），不是 HyperCore 扣款。HyperCore 接受只推进到 `processing`。`slow` 由时长派生、非终态。
3. **判据来源分两侧，职责不混**：HL 账本（`userNonFundingLedgerUpdates`，与 Deposit Flow 共用同一 WS channel 与 decoder）只用于「这笔提现是否已被 HyperCore 接受」与回执里的 HL 交易 hash；到账只看目标链（Arbitrum）上对 master 的实际 USDC 入账。具体匹配规则、`slow` 阈值由前置 testnet spike 实测后写入 FINDINGS，不凭文档推测。
4. **`unknown` 落地口径不再甩给用户**：进入 `confirming`，由账本核实——查到对应出账转 `processing`，核实窗口内确认没有则结束流程并允许重试。
5. **时间线三步**（已从 Hyperliquid 发出 → 正在转到 Arbitrum → 可用），不把桥内部（Circle attestation / forward）拆成可见阶段：那一段没有稳定可观测信号，拆出来只会多一个常卡住的步骤。
6. **角落 toast 是资金流程共用宿主**，同时承载 Deposit Flow 与 Withdrawal Flow（各至多一条，堆叠），不各做一个。
7. **范围**：Arbitrum 路线（CCTP；Legacy 在其作为提现路线可用时同理）。HyperEVM（Core→EVM）路线的到账形态不同，另行决定。

## 前置条件（阻塞实现）

testnet 实测一笔 CCTP 提现：HL 账本条目形态（已观察到是发往系统地址 `0x2000…0000` 的 `send`，需确认字段与 hash）、Arbitrum 上入账形态（`Transfer` 的 from / 调用方、是否 Circle forwarder mint）、到账额与「提交额 − fee」的精确关系、端到端耗时分布。

## 考虑过的替代

- **只重做结果页（回执 + 预计时间）**：不追踪到账，「已到账」仍是猜的；否决。
- **HyperCore 扣款即算成功**：与充值「上链 ≠ 到账」原则相悖，funds CONTEXT.md 已明令避免；否决。
- **允许多笔并发并以列表展示**：状态模型、toast 与回执都翻倍复杂，而真实需求是「这一笔到没到」；否决。
- **账本出账即当作到账**：出账只说明 HyperCore 侧完成，桥上仍可能卡住；否决。

## 后果

- `DepositLedgerRepository` 的账本读源要泛化为 funds 通用账本源（decoder 增加 `withdraw` 与出站 `send`），Deposit Flow 与 Withdrawal Flow 共用，不留两份订阅。
- 执行器与 `useWithdraw` 在 mutation 生命周期写 Withdrawal Flow，壳不再持有提现进行态。
- SIGLA-930（充值 toast）需按「多流程共用宿主」实现。
- 签名活路径，web 与 mobile 各自 testnet QA 后方可上生产。
