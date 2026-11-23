---
status: proposed
date: 2026-10-02
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# HyperEVM 提现并入 Withdrawal Flow，到账判据为 HyperCore 发起的 system tx

Status: proposed（2026-10-02）；supersedes [ADR-0156](./0156-withdrawal-flow-outlives-dialog-and-arrival-by-target-chain.md) 决策 7 中「HyperEVM（Core→EVM）路线的到账形态不同，另行决定」这一句；与 [ADR-0158](./0158-hyperevm-deposit-joins-deposit-flow.md) 成对

## 背景

提现弹窗里有两套提交后的体验：

- **Arbitrum route（CCTP / Legacy）**：走 Withdrawal Flow（ADR-0156）。状态是持久的，有时间线、toast，`unknown` 交给账本核实，结束时给回执（Amount / Fee / You received / Destination / Route / 两条 tx）。
- **HyperEVM route**：`HyperEvmWithdrawForm`（web）和 `HyperEvmWithdrawPanel`（mobile）直接调用 `useCoreEvmTransfer`。进度存在组件 state 里，到账靠轮询目的地余额判定，结束时只有一行「Withdrawal received on HyperEVM.」加 Done。关弹窗就丢进度，没有金额、手续费、凭证；`unknown` 是死胡同，只让用户自己去核余额。

这违反了 funds CONTEXT.md「Universal Withdraw Flow」的约束：所有提现入口走统一的 Withdraw Flow。入金方向已经由 ADR-0158 收口，提现方向是同一个缺口。[spike](../spikes/hl-hyperevm-withdraw-shape/FINDINGS.md) 已经测出形态。

## 决策

1. **HyperEVM route 并入 Withdrawal Flow。** `WithdrawalFlowRouteId` 增加 `"hyperevm"`，`WithdrawalFlowTargetNetwork` 增加 `"hyperevm"`。持久化、toast、`slow`、`confirming` 核实、重新打开弹窗全部复用现有机制，不另起状态机。「同一账户至多一条进行中提现」**跨 route 共用一个名额**（store 分键不变）。提现弹窗里 HyperEVM route 的余额轮询路径整体删除。Balances 里的 `CoreEvmTransferDialog` 是账户内的资金移动，不是提现，**不在本 ADR 范围内**（与 ADR-0158 决策 1 对称）。
2. **HyperCore 接受的判据**：HL 回 `ok` 即 `accepted`（与 CCTP 相同，hl-withdraw-shape FINDINGS §6）。账本核实 / 回执 hash 用的出账条目是 master → `0x2000…0000` 的 USDC `send`，`nonce` 等于签名 nonce，金额严格等于提交额。**这个条目与 CCTP 提现字段完全同形**（spike 结论 1），所以 nonce 精确关联是必要条件，不是可选的加固项。匹配器按 `routeId` 分支，HyperEVM 分支与 CCTP 分支的判据相同，只是路线标签不同。为此执行器必须把签名 nonce 交给 Flow。
3. **到账判据（`arrived`）是 HyperEVM 上的 system tx**，不是账本出账，也不是余额变化。条件：`from` = 该资产的 system address（USDC 为 `0x2000…0000`），`to` = 该资产的 linked contract（USDC 为 CoreDepositWallet），calldata 解码为 `transfer(master, amount)`，`amount` 换成 human 单位后用 BigNumber **严格等于**提交额（路线不扣 USDC），所在块时间 ≥ `submittedAt − 60s`，并以 system tx hash 作为 `claimKey` 去重。system tx 不带 HL nonce，所以 `WithdrawalArrivalRecord.nonce` 改为按路线可选，HyperEVM 分支用「金额 + 收款人 + 时间 + 单名额」关联。
4. **读源是新的 `HyperEvmWithdrawalArrivalReader`**（funds infrastructure，经 funds runtime 注入，和 Arbitrum 读源同一个接缝）。它用 `eth_getSystemTxsByBlockNumber` 逐块扫描，因为 system tx 在 `eth_getLogs` 和 `eth_getTransactionReceipt` 里都看不到（spike 结论 3）。扫描从 `submittedAt − 60s` 对应的块开始，按游标增量推进，每轮有块数上限，遇到限流退避；不做全链回扫。
5. **回执的手续费按真实资产币种表达。** 这条路线的 USDC 到账额等于提交额，费用是 HyperCore 收的 `nativeTokenFee`（HYPE，spike 实测 `0.00002`）。回执显示「Fee 0.00002 HYPE」，「You received」等于提交额，数据来自账本出账条目，不写死。Flow 里的费用模型从「USDC 上限 `maxFeeUsdc`」泛化为带币种的费用（`{ amount, asset }`），Arbitrum 两条路线的展示不变。
6. **按 route 设定时长。** `slow` 阈值 60 s（实测约 1 s 到账），核实窗口 60 s（账本在签名后约 2 s 出现，与 CCTP 相同），文案档位与 ADR-0158 决策 5 一致：domain 给出档位，壳只按档位选文案。时间线保持三步（已从 Hyperliquid 发出 → 正在转到 HyperEVM → 可用），网络名参数化；秒级路线三步几乎同时亮起，这是如实呈现，不为它另做一套 UI。
7. **提交失败分类下沉到执行器。** `CoreEvmTransferExecutor` 给 `sendAsset` 的失败标注 `preDispatch` / `rejected` / `ambiguous`，接入 `withdrawSubmissionDisposition()`。分类放在 wire 层，`CoreEvmTransferDialog` 也能拿到同样准确的标注，但它怎么用不在本 ADR 范围内。
8. **两个壳同步迁移。** 编排放在 funds headless 的 `useHyperEvmWithdraw`（参照 `useWithdraw` 在 mutation 生命周期里写 Flow store）。web 和 mobile 改为「表单 + Withdrawal Flow 状态页」，复用各自壳里现有的 Withdrawal Flow 渲染器，不新增渲染器。
9. **system tx 失败只能在提交前挡掉，不设「到账后失败」终态。** CoreDepositWallet `transfer()` 会在三种情况下 revert：CoreDepositWallet paused、USDC paused、收款人被拉黑。revert 后 HL 文档没有承诺退款，按「未写明即不成立」视为资金滞留；而 system tx 的执行状态从 RPC 观测不到（spike 结论 8–11）。因此：
   - **提交前闸**（`preDispatch`，fail closed）：`eth_call` 读 `CoreDepositWallet.paused()`、`USDC.paused()`、`USDC.isBlacklisted(master)`，任何一个为 true 或读不到就不让签，表单显示原因。它是转账语义的一部分（和 Core Token Send 的 Destination Pre-Transfer Check 同一性质），不是 UI 装饰。
   - **到账后复查**：匹配到 system tx 后再读一次这三个值，全为 false 才转 `arrived`；有一个翻转就停在派生态 `unverified`（提示用户核对 HyperEVM 余额，附 HL 交易链接），不宣称已到账。这把竞态窗口缩到「提交到 system tx」之间约 1 s。
   - 不做 S3 raw block data 索引：要付费，格式重，浏览器和 Workers 都不合适，为一个约 1 s 的竞态窗口不值得。
10. **区块浏览器。** HL 交易链接与 CCTP 相同。HyperEVM 链接用 mainnet `https://hyperevmscan.io`（HL 官方文档 <https://hyperliquid.gitbook.io/hyperliquid-docs/builder-tools/hyperevm-tools>），**前提是实测它能打开 system tx hash**，打不开就返回 `null`。testnet 返回 `null`（与 ADR-0158 决策 8 同理）。

## 前置条件（阻塞合入）

spike 只有 1 笔 HyperEVM 样本。实现票的 AC 必须补齐以下各项，结论追加到同一份 FINDINGS：

- WS 推送帧录制（与 HTTP 回填对比）、分离账户模式各 1 笔；
- mainnet hyperevmscan 能否打开 system tx hash。

如果形态与本 ADR 不符，就改匹配器或读源，**不回退到余额轮询**。

## 考虑过的替代

- **只换皮**（组件内把 `CoreEvmTransferPhase` 映射成回执屏）：关弹窗就丢进度，等于给同一概念另起一套平行状态机。ADR-0158 已经否决过同一方案。否决。
- **到账后判失败（新增 `failed` 终态）**：system tx 的执行状态只在 S3 raw block data 里有，客户端拿不到；把状态机建在观测不到的信号上，只会让这个态永远进不去。改为提交前闸加到账后复查（决策 9）。否决。
- **账本出账即到账**：system tx 是协议内机制、约 1 s，看起来可以省掉；但它经过 Circle 的 CoreDepositWallet，这一跳可能失败或暂停，违反 ADR-0156 决策 2 和 funds CONTEXT.md「提现到账检测」。否决。
- **保留余额轮询作为判据，只搬进 store**：默认 RPC 没有历史状态，拿不到到账 tx 和实到额，同期的其他入账还会干扰判断。否决。
- **按 `Transfer` log 找到账，和 Arbitrum 同构**：spike 实测 system tx 的 log 不进 `eth_getLogs`，这条路不存在。否决。

## 后果

- `@sigla/funds` 的 Published Language 要变：`WithdrawalFlowRouteId`、`WithdrawalFlowTargetNetwork` 扩展，费用字段泛化，新增 `useHyperEvmWithdraw`，funds runtime 增加一个 HyperEVM 到账读源。order-ticket 棘轮不涉及。
- `CoreEvmTransferDialog` 仍用余额轮询判 Core→EVM 到账，它的 `unknown` 也仍是死胡同。这是另一个概念的同类缺口，单独开票，不在本 ADR 里顺带改。
- 签名活路径，web 和 mobile 各自在 testnet 跑通 QA 才能上生产。mainnet HyperEVM 资金闸（772de4395）的开启状态不变。
