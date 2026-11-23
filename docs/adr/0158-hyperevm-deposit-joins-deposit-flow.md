---
status: proposed
date: 2026-10-02
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# HyperEVM 入金并入 Deposit Flow，到账判据为 system address 发来的 `spotTransfer`

Status: proposed（2026-10-02）；supersedes [ADR-0155](./0155-deposit-flow-outlives-dialog-and-credit-by-ledger.md) 决策 6 中「HyperEVM route 不属于本 ADR，另行决定」这一句

## 背景

充值弹窗里有两套提交后的体验：

- **Arbitrum route（CCTP / Legacy）**：走 Deposit Flow（ADR-0155）。状态在 `@sigla/funds` 的持久化 store 里，按签名、入账中、较慢、已到账四个阶段推进，有时间线、tx 链接、到账汇总、Start trading / Deposit more，弹窗关掉后还有 toast 接着显示。
- **HyperEVM route**：`HyperEvmDepositForm` 直接调用 `useCoreEvmTransfer`。进度存在组件的 `useState` 里，到账靠轮询目的地余额判定，结束时只显示一行字和 Done。关弹窗就丢进度，看不到「到账了多少」，也没有凭证。

这违反了 funds CONTEXT.md「Universal Deposit Flow」的约束：所有充值入口必须走统一的 Deposit Flow。ADR-0155 当时因为不清楚 HyperEVM 入账在账本里是什么形态，把它推迟了。现在 [spike](../spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md) 已经测出了形态。

## 决策

1. **HyperEVM route 并入 Deposit Flow。** `DepositFlowRouteId` 增加 `"hyperevm"`，`DepositFlowSourceNetwork` 增加 `"hyperevm"`。持久化、toast、`slow`、重新打开弹窗全部复用现有机制，不另起状态机。充值弹窗里 HyperEVM route 的 `useCoreEvmTransfer` 余额轮询路径整体删除。Balances 里的 Core↔EVM 双向划转（`CoreEvmTransferDialog`）是账户内的资金移动，不是充值，**不在本 ADR 范围内**，保持原样。
2. **到账判据**（依据 spike 结论 1–5）：账本 `delta.type === "spotTransfer"`，`user` = 该资产的 system address（USDC 为 `0x2000…0000`），`destination` = 本账户，`token` = 资产名，`amount` 用 BigNumber 比较、**严格等于**提交额（这条路线没有手续费），`time ≥ submittedAt − 60s`，并对账本 `hash` 去重。账本 hash 与 HyperEVM tx hash 不相等，所以向用户展示的凭证是 HyperEVM tx。匹配器在 funds infrastructure 里按 `routeId` 分支，跟 CCTP 的 `send` 分支不会互相误中。
3. **签名阶段如实呈现两次签名。** USDC 入金是 `approve` + `deposit`（CoreDepositWallet 不是 ERC-20）。签名阶段带一个子步骤 `signingStep: "approve" | "deposit"`，只有需要 approve 时才显示「Step 1 of 2 · Approve USDC」「Step 2 of 2 · Confirm deposit」；allowance 已经足够时直接是单步「Confirm in your wallet」。表单页 CTA 下方提前告知「Your wallet may ask you to confirm twice: approve USDC, then deposit.」（提交前读不到 allowance 是否够，故用「may」，不承诺恒两签）；mobile 签名期没有独立阶段页，子步骤写进 CTA（「Approve USDC in wallet (1/2)…」/「Confirm deposit in wallet (2/2)…」）。approve 已签、deposit 被拒，按 `rejected` 结束 Flow，显示「Nothing was sent」（资金确实没有移动；残留的精确额度 allowance 是无害的，下次就能单签）。
4. **来源 tx 回滚是一个显式终态，适用于所有 route。** Deposit Flow 增加 `sourceReverted` 事件：`crediting` 阶段来源链 receipt 为 `reverted` 时结束 Flow，显示失败页（「Transaction reverted on {network}. No funds were moved.」加 tx 链接加 Try again）。实现为 funds runtime 注入的来源链 receipt 读源（`DepositSourceReceiptReader`，按来源网络选 Arbitrum / HyperEVM RPC），`useDepositFlow` 在 `crediting` 期间等一次 receipt，**不设超时**（viem 默认 180s 超时后放弃会让晚到的回滚永远卡在 `slow`）。它对所有 route 生效，顺带补上 ADR-0155 遗留的缺口：Arbitrum 的 `DepositExecutor` 不等 receipt，回滚 tx 原本会在 `slow` 里永远等下去。
5. **按 route 设定预期时长。** `slow` 的阈值和「通常多久」的文案由 route 决定（domain 出 `depositFlowSlowAfterMs` 与展示档位 `creditEta: "seconds" | "aboutAMinute"`，壳只按档位选文案、不自己判 route）：HyperEVM 是 60 s 和「Usually a few seconds」（spike 实测同秒到账）；Arbitrum 保持 3 min 和「Usually about 1 minute」。
6. **入账目的地按 route 加账户模式两个维度派生。** HyperEVM 的 `deposit` 落进 Spot（`CORE_SPOT_DEX_ID`），Arbitrum 落进 Perps。`CreditDestination` 增加 `"spot"`：分离账户模式下 HyperEVM 显示「HyperEVM → Spot account」；统一余额模式下两类 route 都显示统一账户。`creditDestinationFor` 的签名改为 `(mode, routeId)`。
7. **两个壳同步迁移。** web 的 `HyperEvmDepositForm` 与 mobile 的 `HyperEvmDepositPanel` 都改成「表单加 Deposit Flow 状态页」，状态页复用各自壳里现有的 Deposit Flow 渲染器（web `DepositFlowStatus`），不新增渲染器。编排放在 funds headless 的 `useHyperEvmDeposit`（参照 `useDeposit` 在 mutation 生命周期里写 Flow store），两个壳都调用它。
8. **区块浏览器**：`depositSourceTxUrl` 增加 HyperEVM explorer，地址以 HL 官方文档列出的为准：mainnet = `https://hyperevmscan.io`（<https://hyperliquid.gitbook.io/hyperliquid-docs/builder-tools/hyperevm-tools>）。官方没有列 testnet 浏览器，实测候选（testnet.hyperevmscan.io / testnet.purrsec.com）都不可用，testnet 返回 `null`、页面不渲染 tx 链接，不编造地址。

## 前置条件（阻塞合入）

spike 只有 1 笔逐项对齐的 HTTP 样本。实现票的 AC 必须补齐：WS 推送帧录制（与 HTTP 回填对比）、跳过 approve 的单签路径、分离账户模式各 1 笔，结论追加到同一份 FINDINGS。如果形态与本 ADR 不符，就改匹配器分支，**不回退到余额轮询**。

## 考虑过的替代

- **只换皮**（组件内把 `CoreEvmTransferPhase` 映射成三屏）：改动小，但关弹窗就丢进度、没有 toast，等于给同一个概念另起一套平行状态机，以后还要拆掉。否决。
- **保留余额轮询作为判据，只搬进 store**：拿不到到账金额和凭证。余额还会被同期的其他入账（比如另一笔 CCTP 到账）干扰而误判。否决。
- **签名阶段把两次签名合成一个「Confirm in your wallet」**：用户在第一次签完后会以为已经完成，第二个弹窗出来时会困惑，甚至直接关掉。否决。

## 后果

- `@sigla/funds` 的 Published Language 要变：`DepositFlowRouteId`、`DepositFlowSourceNetwork`、`CreditDestination` 扩展，新增 `useHyperEvmDeposit`。order-ticket 棘轮不涉及（路径里没有 ticket/draft/assessment）。
- 这些都属于签名活路径，web 和 mobile 各自在 testnet 跑通 QA 才能上生产。mainnet HyperEVM 资金闸（772de4395）的开启状态不变。
- 提现方向（Withdraw Flow，ADR-0156）里 HyperEVM route 是否也有同样的缺口不在本 ADR 内，单独审计。
- mobile 只在充值屏挂 `useDepositFlow`（ADR-0155 既有形态），离开充值屏后账本与 receipt 检测都暂停、重进恢复；web 有弹窗宿主与 toast 两处常驻挂载。本 ADR 不改这一点。
