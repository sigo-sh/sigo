---
status: accepted
date: 2026-11-04
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 账户内划转（Core ↔ EVM）成为独立的持久流程，到账判据为 system tx / 账本入账

Status: accepted（2026-11-03，SIGLA-952）；与 [ADR-0158](./0158-hyperevm-deposit-joins-deposit-flow.md) / [ADR-0159](./0159-hyperevm-withdrawal-joins-withdrawal-flow.md) 的决策 1 互补——它们把账户内划转排除在 Deposit / Withdrawal Flow 之外，本 ADR 给它自己的流程

## 背景

Balances 的 `CoreEvmTransferDialog`（web）与资产详情的 `CoreEvmTransferSheet`（mobile）把同一 master 的某个 token 在 HyperCore Spot 与同地址 HyperEVM 之间搬动。原实现：

- 到账靠轮询目的地余额（`waitForBalanceIncrease`）。默认 HyperEVM RPC 不支持历史状态，同期其他入账会干扰判断，拿不到到账 tx，也拿不到实到额；testnet USDC 的 `balanceOf` 恒 revert，直接判不了。
- 超时进 `unknown`，只提示「Check balances before retrying」，用户无路可走。
- 进度存在组件 state 里，关弹窗就丢。
- 普通 linked ERC-20 的 Spot→EVM 由 system tx 调 linked contract 的 `transfer`，HL Caveats 原文「There are no guarantees about what the `transfer` call does on the EVM」（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers>），原实现对此没有任何判定。

[spike](../spikes/hl-core-evm-transfer-system-tx/FINDINGS.md)（testnet 实签 PURR / HYPE 各两个方向）给出了形态。

## 决策

1. **到账判据不再看余额，统一为「目的侧的协议入账事件」。**
   - Spot→EVM：HyperEVM 上该资产 system address 发起、打给 master 的 system tx。ERC-20 / USDC = `from` system address、`to` linked contract（USDC 为 CoreDepositWallet）、calldata `transfer(master, units)`；HYPE native = `from 0x2222…`、`to` master、`value` = units、calldata 空（FINDINGS 结论 1、2）。金额按资产 EVM 精度换成 human 单位后严格等于提交额，块时间 ≥ `submittedAt − 60s`，system tx hash 去重。
   - EVM→Spot：先看用户 tx 的 receipt，`reverted` 即**确定失败**（钱没离开 EVM）；HyperCore 侧入账 = 账本 `spotTransfer`，`user` = 该资产 system address、`destination` = master、`token` = L1 名、金额 = 提交额（结论 6，与 ADR-0158 USDC 入金同构），账本 hash 去重。
   - **时间锚点 = 发出时刻**（HL 受理 `sendAsset` / EVM tx 拿到 hash），不是开 Flow（签名前）的时刻：闸检查 + 签名确认 + 生物识别可能拖上一两分钟，锚点早于实际发出 N 个块时，自限预算（约每 3 s 一块）的前向扫描永远追不上 1 块/秒的链头（mobile 实测 Face ID 后约 108 s 才发出，Flow 卡在 `slow`）。system tx 在锚点后约 1 s，首批即命中。
   - 余额轮询（及 `waitForBalanceIncrease` / `useReadSpotBalance` 等只为它存在的读口）删除；不回退到余额二分。
2. **Spot→EVM 读源 `CoreEvmTransferArrivalReader`**（funds infrastructure，经 funds runtime 注入）：与 HyperEVM 提现读源同一套扫描约束（ADR-0159 决策 4：前向优先 + 回补时钟容差窗口、batch ≤ 20、整批错误信封 `{id:null,error}`、限流退避），复用其 client 与令牌桶实现，另给自己一份**每分钟 20、突发 20** 的预算——提现读源占 50，合计 70，仍给同 IP 的余额读 / gas 报价留出 100 req/min/IP 的余量。
3. **新建流程概念「账户内划转流程（Core EVM Transfer Flow）」**，住 `contexts/funds`：domain 读模型 `CoreEvmTransferFlow`（`signing → processing → arrived | failed`，派生 `slow` / `unverified`）+ 匹配器 + 持久 store（按「网络 + master」分键、单名额、只落盘签名之后的阶段、已认领入账去重）。它**不是**提现也不是入金：不进 Deposit / Withdrawal Flow，不占它们的名额，也不挡自动入金桥（尊重 ADR-0158 / 0159 决策 1）。检测由壳在常驻位置挂一份 `useCoreEvmTransferFlowWatch`（web layout / mobile 根布局），弹窗 / sheet 只读视图；关掉、刷新、冷启后都能接着跟踪，重开看到的是进度或结论，不是第二张表单。mobile 的启动 hydration 门同样等它恢复。
4. **revert 靠判定，不靠文案**——但判定方式按可观测性修正（见「偏差」）：
   - **提交前**（fail closed，读不到按关着处理）：USDC 沿用 ADR-0159 决策 9 的三值闸；普通 linked ERC-20 以 system address 为 `from` 对 `latest` `eth_call` 模拟到账调用 `transfer(master, units)`，会 revert 就不让签（`linkedTransferReverts`）；HYPE native 是原生转账，不设闸。
   - **匹配到 system tx 之后**：ERC-20 再模拟一次向 master `transfer` **1 个最小单位**（本笔已从 system address 扣走 `units`，按原额复查会在储备偏薄的 token 上把成功误判成 revert；储备不足已由提交前全额模拟挡掉，复查只验合约此刻是否拒绝向 master 转账）、USDC 再读一次闸；翻转即停在 `unverified`——明确显示「划转可能在 HyperEVM 侧失败」并给出 system tx hash，让用户核对余额，不宣称到账。
   - **EVM→Spot**：用户 tx receipt `reverted` 是确定失败，显示「Transfer failed on HyperEVM」与 tx 链接（有浏览器时）。
   - 提交前对普通 linked ERC-20 的 Spot→EVM 展示一次 HL Caveats 原文风险说明（HYPE native 没有 linked contract 调用，USDC 有专门的三值闸，二者不展示）。
5. **提交失败的落地口径同提现**（`WithdrawWriteError.kind`）：`preDispatch` / `rejected` 确定没发出，Flow 撤销、表单说「Nothing was sent」；`ambiguous` 可能已发出，Flow 照常进 `processing` 交给到账判据，没到账时过阈值由用户「Stop tracking」——不让用户以为没发而重提。
6. **时长**：两个方向实测都在 1 s 内到账，`slow` 阈值 60 s、可结束跟踪阈值 15 min（同 HyperEVM 提现）。不自动结束。
7. **链接**：Spot→EVM 的到账交易是 system tx，浏览器打不开它的 hash（ADR-0159 决策 10）⇒ 只给可复制 hash；EVM→Spot 的用户 tx 用 HyperEVM 浏览器（testnet 无，给 hash），到账给 HL 账本交易链接。

## 偏差（相对 2026-11-03 裁决）

- 裁决 3 写「匹配到 system tx 后读 EVM receipt 的 status」。spike 复测：system tx 的 `eth_getTransactionReceipt` / `eth_getTransactionByHash` 返回 `null`，`eth_getBlockReceipts` 不含，`debug_traceTransaction` / `trace_transaction` 为 `-32601`（FINDINGS 结论 4；与 hl-hyperevm-withdraw-shape 结论 10 一致）——Spot→EVM 方向**读不到** receipt。落地为「`latest` 模拟同一调用」（决策 4）：它是对 revert 的预测而不是事后证明，所以结论呈现为「可能失败 / 未核实」而不是「已失败」。EVM→Spot 方向的用户 tx 有正常 receipt，按裁决原意判确定失败。

## 后果

- `useCoreEvmTransfer` 的公开面改为 `flow` / `submitFailure` / `finish` / `endTracking`，去掉 `phase` / `result` / `readCoreBalance`；HyperEVM 充提表单只用它的报价与校验，不受影响。
- 同一笔 USDC Spot→EVM 与 HyperEVM 提现的 system tx 同形；两个流程各自单名额、各自去重，同时进行且金额相同时理论上可能互相认领对方的 system tx（两个入口同时发同额 USDC 的情形）。未做跨流程互斥，记为已知边界。
- 没有 ERC-20 system tx 真 revert 的样本（testnet 造不出），模拟判据只验证到「会 revert 时 `eth_call` 带回原因」。

## 考虑过的替代

- **塞进 Withdrawal / Deposit Flow**：违反 ADR-0158 / 0159 决策 1，账户内划转不改变资金归属，也不该占提现名额、挡自动入金。
- **S3 raw block data 取 system tx 执行状态**：requester pays、MessagePack + LZ4，浏览器 / Workers 不合适（同 ADR-0159 决策 9）。
- **只给 UI 文案提示 Caveats**：裁决明确否决；模拟判定是能落地的最强形式。
