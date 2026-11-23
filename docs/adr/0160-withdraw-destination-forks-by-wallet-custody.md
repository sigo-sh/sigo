---
status: proposed
date: 2026-10-03
supersedes: []
amends:
  - 0156-withdrawal-flow-outlives-dialog-and-arrival-by-target-chain
superseded_by: []
amended_by: []
codified_in: []
---

# 提现目的地址按钱包托管形态分叉：内嵌钱包必须显式填写

Status: proposed（2026-10-03）；amends [ADR-0156](./0156-withdrawal-flow-outlives-dialog-and-arrival-by-target-chain.md) 决策 3「到账只看目标链上对 master 的实际 USDC 入账」与 web / mobile 提现表单「v1 不开自定义 destination」的实现约定

## 背景

USDC 提现（Arbitrum CCTP / Legacy、HyperEVM）的目的地恒为 master 地址，表单显示「Connected wallet」。对外部钱包用户这是对的。对邮箱登录用户不对：master 是 Privy 内嵌钱包，USDC 落到它在 Arbitrum 上的地址后，用户没有 ETH 付 gas，本应用也不提供从内嵌钱包转出的界面，唯一出口是导出私钥（ADR-0044）。等于把钱提到一个用户摸不到的地方。

另有一个已存在的风险：web 的内嵌自动桥（ADR-0043 B1）在本会话打开过充值入口后常驻武装（`useAutoDepositArming`，宿主挂在 layout），提现在途不阻止它；钱包一旦有 ≥ `MIN_GAS_ETH`，到账的 USDC 会被整额桥回 HyperCore。

协议事实：

- `withdraw3.destination` 只要求 42 位十六进制地址，不要求等于签名者（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>）。
- CCTP `destinationRecipient` 是「目标链上的收款地址」，同样不限（<https://developers.circle.com/cctp/howtos/withdraw-usdc-from-hypercore-to-evm.md>）。
- Core → HyperEVM：「recipient is the sender of the sendAsset action」，不可指定他人（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers>）。
- 官方 app 对邮箱登录用户是否开放目的地输入，文档未写明。

## 决策

1. **目的地址（Withdraw Destination）是提现流程的独立字段，不再是 master 的别名。** Flow 同时持有 `master` 与 `destination`（store v2 → v3，旧数据 `master` 从 key / `destination` 回填，二者原本相等）。账本核实（`delta.user`）、Legacy `FinalizedWithdrawal(user)`、HL 历史链接用 `master`；CCTP mint 到账、`record.recipient`、目标链浏览器链接用 `destination`。
2. **按托管形态分叉（判据走 `@sigla/account` 的 wallet capability 谓词，不比较 `custody`）：**
   - 外部钱包：Arbitrum route 目的地固定为已连钱包，不可编辑（行为不变）。
   - 内嵌钱包：Arbitrum route 目的地**必须由用户填写，无系统默认值**；未填不可提交。按账户记住用户上次用过的目的地址并预填——那是用户自己的选择，不违反「无默认」。
   - HyperEVM route：协议只到自身地址，显示为账户自身 HyperEVM 地址、不可编辑，文案不再称「Connected wallet」。**只对外部钱包发布**（见文末修订）。
3. **目的地址校验归 funds domain，两壳共用：** EVM 格式含 checksum；硬拦截零地址、bridge、CCTP 合约、USDC 合约、HyperCore system address（`0x20…`、`0x2222…`）；调用 `preTransferCheck` 读 `isSanctioned`，命中或读不到即 fail closed。填的是自己内嵌 master 地址时硬拦截（`own-master`，见文末 2026-10-12 修订；原「放行但警示」已废止）。不按「是否合约」拦截。`preTransferCheck` 的激活费 / `userHasSentTx` 档属于 HyperCore 内转语义，不适用。
4. **提交前展示完整目的地址**（不缩写），不加二次确认弹层。
5. **自动桥与提现隔离：** 有提现流程进行中（含到账后待用户确认期间）时，内嵌自动桥不触发。隔离做在 Flow 层，不按目的地址猜测。

## 考虑过的替代

- **维持 master、只加警示**：用户仍会把钱提到摸不到的地址，警示不改变默认结果。否决。
- **内嵌钱包预填 master 但可改**：默认值就是坑，绝大多数人不会改。否决。
- **两类钱包都开放自定义地址**：外部钱包没有这个问题，扩大签名活路径的 QA 面却没有收益。留作日后独立需求。
- **按 `eth_getCode` 警告合约地址**：Safe 等智能合约钱包是合法收款方，误伤大。否决。
- **地址簿**：v1 不需要，记住上次地址已覆盖主场景。

## 后果

- `@sigla/funds` Published Language 变化：`WithdrawVars` 增加 `destination`，Flow 增加 `master`，到账读源接口同时收 `master` 与 `destination`，新增目的地址校验读模型。
- 修复 `withdrawalMatch.ts` 账本匹配误用 `flow.destination` 的潜在缺陷（目的地 ≠ master 时 CCTP 核实与回执会失败）。
- mobile 提现表单新增目的地行（当前完全没有）。
- 签名活路径，web 与 mobile 各自在 testnet 跑通 QA 才能上生产。

## 修订（2026-10-10）：HyperEVM 提现 route 不对内嵌钱包发布

上线前资金安全审计发现，决策 2 的 HyperEVM 一条与本 ADR 自己的论据相矛盾：Core → HyperEVM 协议只能到发起方自身地址，内嵌 master 在 HyperEVM 上没有 HYPE 付 gas，本应用也不提供 EVM → Core 转回（充值侧早已对内嵌钱包排除该 route，SIGLA-875），唯一出口是导出私钥——正是背景里「把钱提到一个用户摸不到的地方」。

- 判据收进 funds domain：`offersHyperEvmRoute(direction, wallet)`。withdraw 读 `canSpendOutsideApp`，deposit 读 `!signsSilently`（自动桥 gas 判据，原 SIGLA-875 口径）；钱包未就绪一律不发布（fail closed）。两壳只问这一处决定是否读 `hyperEvmUsdcAsset`。
- 执行层兜底：`useHyperEvmWithdraw` 在读闸、签名、建 Flow 之前按同一谓词以 `preDispatch` 拒绝，任何新入口都签不出这笔提现。
- 内嵌钱包要去 HyperEVM，走 Arbitrum route 填写自己掌控的地址，或日后补齐内嵌钱包的 EVM 侧 gas 与转回能力后再开放。

## 修订（2026-10-12）：内嵌钱包提现到自身 master 改为硬拦截（SIGLA-1393 #6）

决策 3 原写「填的是自己内嵌 master 地址时放行但警示」，前提是「钱落到内嵌钱包后没 gas、本应用转不出」。embedded 档 testnet 实测推翻：

- 提现 1 USDC → 自身内嵌地址，到账 0.8，Flow 终态后**仅打开 Deposit 弹窗**约 1s 内自动桥发出 CCTP（tx `0x68f33b19…2587`），HL 入账 0.6；该钱包当时有 ETH gas。用户白付两笔 0.2 手续费，警示文案与实际行为相反。SIGLA-956（决策 5）只隔离在途期间，终态后即桥回。
- 官方同场景直接拦截：`Withdrawing to yourself is not allowed because it would automatically trigger a deposit. Please enter a different address.`

改判：

- `validateWithdrawDestination` 新增可选 `master` 入参与 issue `own-master`：内嵌钱包用户填写的目的地（大小写 / 空白不敏感）= 自身 master 即阻断、不可提交，也不发起制裁查询。`withdrawDestinationNotice` / `WithdrawDestinationNotice` 与两壳警示文案删除。
- 仅作用于内嵌钱包的用户填写路径；外部钱包目的地固定为已连钱包 master、不经此校验，无自动桥，行为不变。
- SIGLA-958 预填的上次地址若恰为自身 master（老数据），同一条校验直接显示拦截，不会静默可提交。
- 执行层 `useWithdraw` 的兜底复查不带 `master`（它同时服务外部钱包，目的地 = master 是其正常路径），自身地址拦截由表单层负责；内嵌钱包的入口仅此一处。
