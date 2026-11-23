# 调研：零资产新地址在 HL 上从创建到可交易的协议步骤

**票**：SIGLA-1460（父 map SIGLA-1456，mobile 内置钱包技术路线）· **日期**：2026-10-16
**判官**：<https://hyperliquid.gitbook.io/hyperliquid-docs>（每条结论附具体页面 URL）。次级源：`contexts/account/CONTEXT.md`、`docs/spikes/`、`.scratch/` FINDINGS——只作为「实测补充」，与官方文档冲突以文档为准。
**写法约定**：「文档」= 官方 gitbook 原文；「实测」= 本仓 spike（testnet）；「待 spike 实测」= 文档没写、本仓也没测过。

> 读者注意：官方 gitbook 所有页面都能加 `.md` 后缀取 Markdown 原文，`llms-full.txt` 是全文合集。本文引文均来自 2026-10-16 当天抓取。

---

## 一句话结论

一个零资产 EOA 要在 HL 上可交易，**协议层只有两件事是硬门**：(1) **先有 ≥5 USDC 到账（账户因此「存在」）**，(2) **master 亲签 `approveAgent` + `approveBuilderFee`**。顺序不能反：**未入金地址的一切 `/exchange` action（含 `approveAgent`）都被 `Must deposit before performing actions` 拒绝**（实测），所以「先建 agent 再引导充值」这条 UX 路线在协议层不成立；Enable Trading 必须排在首笔入金到账之后。

---

## 步骤清单（零资产地址 → 可下单）

| # | 步骤 | 谁签 / 在哪条链 | 协议事实 | 出处 |
|---|---|---|---|---|
| 0 | 生成 EOA（master） | 本地 | HL 账户 = 任意 EVM EOA 地址；在首笔入金前，HL 对它**没有任何状态**（`userRole` 返回 `{"role":"missing"}`）。**必须是 EOA**：HL 鉴权第一步是 ecrecover，wire 上没有合约签名的位置 | [info-endpoint#query-user-role](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-role)；EOA 限制=实测 `.scratch/web-login-external-wallet/EIP1271-FINDINGS.md` |
| 1 | **首笔入金 ≥ 5 USDC**（任选一条路径，见下节） | master 在源链签 tx | 到账后账户在 HyperCore「存在」。入金是**唯一**的激活方式，没有单独的「激活」action | [api/usdc（原 bridge2，已 307 重定向）](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/usdc)（legacy bridge 最小 5 USDC）；[deposited-usdc FAQ](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/deposit-or-transfer-issues-missing-lost/deposited-usdc) |
| 2 | `approveAgent`（Enable Trading 第 1 签） | **master 亲签**，gas-less EIP-712（user-signed action，`signatureChainId` 任意 EVM chain id，不上链） | 批准一把本地 agent key 代签交易。named agent 可带 `valid_until`，最长 180 天 | [exchange-endpoint#approve-an-api-wallet](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet)；[how-to-start-trading](https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-start-trading)（"sign a gas-less transaction"） |
| 3 | `approveBuilderFee`（Enable Trading 第 2 签） | **master 亲签**，同上 | 对 Sigla builder 地址批一个最高费率；之后每笔订单带 `b:{b,f}`。未批 → 下单被拒 `Builder fee has not been approved.` | [builder-codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)；拒单原文=实测 `docs/spikes/hl-builder-approval-limit/FINDINGS.md` |
| 4 | 下单（`order` 等 L1 action） | **agent 签**（`sign_l1_action`） | 此后 master 离线也能交易；只有转账 / 提现 / 再授权等 user-signed action 才要 master | [nonces-and-api-wallets#api-wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#api-wallets)；[signing](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing)（两套签名方案） |

步骤 2 与 3 顺序无关，但**都必须在步骤 1 到账之后**（见「账户激活」）。Sigla 现状（`contexts/account/CONTEXT.md`「Enable Trading」）已是 1→2→3 的连签，本调研不改这个顺序。

---

## 入金路径对照

| 路径 | 协议事实（文档原文） | 用户需要什么 | 对 mobile 内置钱包的含义 | 出处 |
|---|---|---|---|---|
| **A. Arbitrum USDC → legacy Bridge2** | "The user sends native USDC to the bridge, and it is credited to the account that sent it in less than 1 minute. The minimum deposit amount is 5 USDC. If you send an amount less than this, it will not be credited and be lost forever." **"The legacy bridge is deprecated."** mainnet `0x2df1c51e09aecf9cacb7bc98cb1742757f163df7`，testnet `0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89` | Arbitrum 上的 USDC **+ ETH 付 gas**（"USDC and ETH (gas to deposit) on Arbitrum"） | 内置钱包地址=master；用户要先把 USDC+ETH 打到这个地址再发 `transfer`。零资产钱包**连 gas 都没有**，必须先引导「给钱包充 USDC 和 ETH」 | [api/usdc（原 bridge2，已 307 重定向）](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/usdc)；[how-to-start-trading](https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-start-trading) |
| **B. CCTP（Arbitrum 或其他链 USDC → HyperCore）** | "CCTP is the preferred method for minting USDC natively on the Hyperliquid L1." "you will need USDC and the native gas token on your source chain. The gas is only for depositing." 流程细节在 Circle 文档 | 源链 USDC + 源链 gas | 同 A，但源链可以不是 Arbitrum。入账形态是 HyperCore `send`（`user`=CoreDepositWallet），金额扣 Circle fee **后**；最小额 / fee 由 Circle 定，**HL 文档未写** | [api/usdc](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/usdc)；[hypercore/usdc](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/usdc) → Circle <https://developers.circle.com/cctp/howtos/transfer-usdc-from-arbitrum-to-hypercore>；形态=实测 `docs/spikes/hl-deposit-ledger-shape/FINDINGS.md` |
| **C. HyperEVM 原生 USDC → HyperCore** | "Transferring tokens from HyperEVM to HyperCore can be done using an ERC20 transfer with the corresponding system address as the destination." USDC 的 system address 是 `0x2000…0000`（token index 0）。"Sending from the HyperEVM to your Spot balances costs gas in HYPE on the HyperEVM." | HyperEVM 上的 USDC **+ HYPE 付 gas** | 零资产钱包同样缺 gas（HYPE）。入账落 **Spot**（不是 Perps），unified 账户无感、manual 模式要再 `usdClassTransfer`。**新账户首笔入账会被扣 1 USDC 激活费**（见下节） | [hypercore-hyperevm-transfers](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers)；[how-to-use-the-hyperevm](https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-use-the-hyperevm)；形态=实测 `docs/spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md` |
| **D. 其他链原生资产（BTC / ETH / SOL / …）经 Unit** | "send BTC on Bitcoin, ETH/ENA on Ethereum, SOL/… on Solana, MON on Monad, XPL on Plasma, AVAX on Avalanche, or ZEC on Zcash" 到 HL 给出的 destination address；"Note that you will have to sell this asset for USDC" | 源链资产 + 源链 gas | 到账的是**spot 现货**不是 USDC，还要卖成 USDC 才能开 perps。各链由 Unit Protocol 托管，HL 文档只给 FAQ 页；**不是本票的目标路径** | [how-to-start-trading](https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-start-trading)；FAQ 各链页如 [deposited-via-bitcoin-network](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/deposit-or-transfer-issues-missing-lost/deposited-via-bitcoin-network) |
| **E. CEX 直充 HL** | "Many CEXs and bridges support withdrawals on Hyperliquid, either via HyperCore or HyperEVM." "Arbitrum is a common chain to receive USDC, if your centralized exchange does not directly support Hyperliquid." | CEX 账户 | **存在，但 HL 文档不列哪些 CEX、不给协议保证**；本质是 CEX 替用户走 A/B/C 之一。对 Sigla 而言只能当「引导文案」，不是可编程路径 | [how-to-start-trading#how-do-i-get-usdc-onto-hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-start-trading) |
| **F. 官方 email 登录的 Across 充值地址（Arbitrum / Ethereum / Base / Polygon）** | "Supports USDC deposits via Arbitrum, Base, Ethereum, and Polygon… The USDC deposit flow is managed by Across Protocol" "Deposited below 5 USDC: Your funds will not be credited, and are automatically redirected to your email wallet. Deposits below 1 USDC are lost." | 任一支持链的 USDC | **这是官方前端 + Across 的产品集成，不是 HL 协议能力**；Sigla 自己接要另选 bridge 供应商。注意 FAQ 给出的两个阈值：<5 退回、<1 丢失 | [deposited-usdc FAQ](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/deposit-or-transfer-issues-missing-lost/deposited-usdc) |

**所有路径的共同事实**：没有一条能让「地址里零资产」的钱包自己完成入金——每条都要源链 gas（ETH / HYPE / 其他）。所以 mobile 内置钱包的「第一步」必然是**展示收款地址让用户从外面打钱进来**（CEX 提到 Arbitrum 最常见），Sigla 代码再替用户发 bridge tx。ADR-0043（embedded wallet deposit auto-bridge）与 `docs/spikes/mobile-deposit-signing/FINDINGS.md` 已验证 Privy embedded 钱包能在 Arbitrum 签 `eth_sendTransaction`，唯一前置就是钱包里有 USDC + ETH。

**testnet 特例**：faucet 要求"you need to have deposited on mainnet with the same address"——全新地址在 testnet 也**拿不到**测试币，QA 要用已有账户划转。[testnet-faucet](https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/testnet-faucet)

---

## 账户「激活」是否存在

| 问题 | 结论 | 证据 |
|---|---|---|
| 有没有独立的「激活」action？ | **没有**。账户在 HyperCore 「存在」的唯一方式是**有资产到账**。`userRole` 对从未入金的地址返回 `{"role":"missing"}` | [info-endpoint#query-user-role](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-role) |
| 首笔入金最小额 | legacy Bridge2：**5 USDC**，少于即永久丢失。CCTP：HL 文档未写（归 Circle）。HyperEVM→Core：文档未写最小额，但有**1 USDC 激活费**（下行）。官方 email/Across：<5 退回、<1 丢失 | [api/usdc（原 bridge2，已 307 重定向）](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/usdc)；[deposited-usdc FAQ](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/deposit-or-transfer-issues-missing-lost/deposited-usdc) |
| 新账户激活费 | "New HyperCore accounts require 1 quote token (e.g., 1 USDC, 1 USDT) of fees for the first transaction which has the new account as destination address. This applies regardless of the asset being transfered to the new account." | [activation-gas-fee](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/activation-gas-fee) |
| ↑ 这 1 USDC 对 Bridge2 / CCTP 入金是否也扣？ | **待 spike 实测**。该页位于 HyperEVM 开发者章节、语境是 Core↔EVM 转账与 `sendAsset`/`spotSend` 到新地址；bridge2 页只说 5 USDC 最小额、没提激活费。本仓两份 ledger spike 都是对**已存在**账户测的（5→5.0、6→5.8 扣的是 Circle fee），没有覆盖全新地址 | 同上两页 + `docs/spikes/hl-deposit-ledger-shape/FINDINGS.md` |
| 空账户能否 `approveAgent`？ | **不能**。实测：全新随机 EOA 正确签 `HyperliquidTransaction:ApproveAgent` 发出 → `{"status":"err","response":"Must deposit before performing actions. User: 0x9445…"}`。文档侧：Signing 页把该错误列为标准拒绝文案；API wallet pruning 第 3 条 "The account that registered the agent no longer has funds" 说明「有资金」是 agent 存活的前提 | 实测 `.scratch/web-login-external-wallet/EIP1271-FINDINGS.md` 探针 C；[signing](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing)；[nonces-and-api-wallets#api-wallet-pruning](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#api-wallet-pruning) |
| 空账户能否 `approveBuilderFee`？ | **不能**，同一错误 `Must deposit before performing actions. User: 0x…` | 实测 `docs/spikes/hl-builder-approval-limit/FINDINGS.md`（testnet，2026-10-16） |
| 空账户能否 `userSetAbstraction`？ | **不能**，同一错误（账户 ~$19 时也被拒，说明门槛不只是「>0」——**阈值待 spike 实测**） | 实测 `.scratch/account-type-switch-guard/evidence.jsonl` |
| 「有资金」的最低阈值是多少？ | **文档未写，待 spike 实测**。已知：全新地址（0）被拒；~$19 账户 `userSetAbstraction` 被拒（但该 action 可能另有门槛）；Sigla 常规测试账户（几十到几百 USDC）全部放行。需要用 5 / 1 / 0.5 USDC 三档全新地址各测一次 `approveAgent` | — |

**对产品的硬约束**：Enable Trading（两签）**只能排在「首笔入金已到账」之后**。Sigla 现有 `classifyWalletError` 已把 `deposit` 关键词映射为 `needsDeposit`（`contexts/account/src/domain/walletError.ts:101`），正好接住这条拒绝。

---

## `approveAgent` 约束表（每 master 独立）

| 约束 | 文档原文 / 结论 | 出处 |
|---|---|---|
| 谁签 | 必须 master 亲签（user-signed action）。agent 自己不能再批 agent | [exchange-endpoint#approve-an-api-wallet](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet)；[builder-codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)（同类 action "must be signed by the user's main wallet, not an agent/API wallet"） |
| 数量上限 | "An account can have 1 unnamed approved wallet and up to 3 named ones. And additional 2 named agents are allowed per subaccount." | 同上 |
| 命名与顶替 | "This happens to an existing unnamed API Wallet when an ApproveAgent action is sent to register a new unnamed API Wallet. This also happens to an existing named API Wallet when an ApproveAgent action is sent with a matching name." ⇒ **同名 = 顶替**（旧 agent 被 deregister 并 prune），不同名 = 并存直到满 3 把 | [nonces-and-api-wallets#api-wallet-pruning](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#api-wallet-pruning) |
| 满 3 把再批第 4 个不同名的会怎样 | **文档未写，待 spike 实测**（拒绝还是淘汰最旧？） | — |
| `valid_until` | "A custom expiration can be set by appending `valid_until {timestamp}` after the name. The expiration can be at most 180 days in the future" ⇒ 只有 **named** agent 能设期限；超过 180 天被拒；unnamed agent 的期限文档未写（Sigla 一律用 named，`agentAuthorizationName()` 固定 180 天、到期前 7 天续签） | [exchange-endpoint#approve-an-api-wallet](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet)；`contexts/account/src/domain/agentAuthorization.ts` |
| 过期 / 失资后自动 prune | "API wallets and their associated nonce state may be pruned in the following cases: 1. deregistered … 2. The wallet expires. 3. The account that registered the agent no longer has funds." ⇒ **账户归零 → agent 作废**，用户提光再充值要重新 Enable Trading | 同上 |
| **agent 地址禁复用** | "it is **strongly** suggested to not reuse their addresses. Once an agent is deregistered, its used nonce state may be pruned. Generate a new agent wallet on future use to avoid unexpected behavior. For example, previously signed actions can be replayed once the nonce set is pruned." ⇒ 每次重新授权都**换新 key**，不回收旧地址 | 同上 |
| 同一地址给两个 master 当 agent | 文档未明写；实测被拒 `Extra agent already used.`（Sigla `walletError.ts` 已分类 `extraAgentAlreadyUsed`）⇒ **每个 master 必须配独立 agent 地址** | ADR-0045 + `contexts/account/src/domain/walletError.ts:105` |
| agent 地址与 master 地址互斥 | 一个地址 `userRole` 要么 `user` 要么 `agent`；agent 化后再当 master 会 WrongRole。HL 禁复用 ⇒ 不能「回收」 | ADR-0045；[info-endpoint#query-user-role](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-role) |
| agent 能干什么 / 不能干什么 | 只能签 L1 action（下单 / 撤单 / 杠杆等）；"API wallets are only used to sign. To query the account data … you must pass in the actual address of that account." 转账 / 提现 / 再授权等 user-signed action 要 master | [nonces-and-api-wallets#api-wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#api-wallets) |
| 查询「我的 agent 批了没」 | 官方 info 文档**没有** `extraAgents` 端点（2026-10-16 全文 grep 为 0 命中）；它是 SDK / 官方前端在用的未文档化查询（返回 `{address,name,validUntil}`）。官方只文档化了 WS `webData3.userState.agentAddress / agentValidUntil`（只反映主 agent） | [websocket/subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)；Sigla 用法 `contexts/account/src/application/authPorts.ts:48` |

---

## `approveBuilderFee` 约束表

| 约束 | 文档原文 / 结论 | 出处 |
|---|---|---|
| 粒度 | "The user must approve a maximum builder fee for **each builder**" ⇒ **每 (user, builder) 一次**，永久有效直到用户改签；不是每设备、每 agent | [builder-codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) |
| 谁签 | "This action must be signed by the user's main wallet, not an agent/API wallet." | 同上 |
| 费率上限 | "at most 0.1% on perps and 1% on spot"；`maxFeeRate` 是百分比字符串如 `"0.001%"`；订单 `f` 单位 tenths of bps（10 = 1 bp） | 同上；[exchange-endpoint#approve-a-builder-fee](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-a-builder-fee) |
| 用户侧上限 | "Each user can have a maximum of 10 active builder code approvals at a time."（实测 testnet 放行 11 个、第 12 个拒 `Too many builders approved. Remove a builder by calling approve with max fee of 0.`） | 同上；实测 `docs/spikes/hl-builder-approval-limit/FINDINGS.md` |
| 撤销 | 用 `maxFeeRate: "0%"` 重签 | 同上 |
| builder 自身门槛 | "The builder must have at least 100 USDC in perps account value and must use standard as the account abstraction mode." ⇒ **Sigla builder 地址余额是所有新用户 Enable Trading 的单点依赖**（testnet 当前只高出门槛 44 USDC） | 同上；[account-abstraction-modes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes)（"Builder code addresses must be in standard mode"） |
| 查询 | `{"type":"maxBuilderFee","user","builder"}` → 整数（tenths of bps） | [info-endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)；[builder-codes#api-for-builders](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) |
| 多设备 | 一次授权全网生效，第二台设备**不需要**再签 builder fee，只需（可能）再批自己的 agent | 推论自「每 (user, builder) 一次」 |

---

## nonce 与多设备

| 事实 | 文档原文 | 出处 |
|---|---|---|
| nonce 按 **signer** 记，不按账户 | "Nonces are tracked per signer, which is the user address if signed with private key of the address, or the agent address if signed with an API wallet." | [nonces-and-api-wallets#hyperliquid-nonces](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#hyperliquid-nonces) |
| 窗口 | "the 100 highest nonces are stored per address. Every new transaction must have nonce larger than the smallest nonce in this set and also never have been used before." "Nonces must be within `(T - 2 days, T + 1 day)`" ⇒ 用毫秒时间戳即可，容忍 2 秒内乱序 | 同上 |
| 多设备的官方建议 | "it's recommended that each trading process or frontend session use a separate private key for signing. In particular, a single API wallet signing for a user, vault, or subaccount all share the same nonce set." | [nonces-and-api-wallets#suggestions-for-subaccount-and-vault-users](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#suggestions-for-subaccount-and-vault-users) |
| ⇒ 对 Sigla mobile 的含义 | **每台设备一把独立 agent key**（各自 nonce 集互不干扰），而不是跨设备同步同一把 agent 私钥。代价：named agent 只有 3 个名额——web + mobile + 官方 HL app 已是 3 把；第 4 台设备要么顶替同名、要么撞上限（上限行为待 spike）。同名顶替会让另一台设备的 agent 失效（需重新 Enable Trading）。时钟漂移 >1 天的设备会被整体拒绝 | 推论 |
| master 自己的 nonce | user-signed action（approveAgent / approveBuilderFee / 提现）用 master 地址的 nonce 集；两台设备同时让 master 签不会互相污染 agent 的 nonce，但同毫秒撞 nonce 会拒 `nonce already used`（Sigla 已有 `retryNonceConflict`） | 同上 + `contexts/account/src/application/retryNonceConflict.ts` |

---

## sub-account 值不值得用

| 事实 | 文档原文 | 出处 |
|---|---|---|
| 开通门槛 | "Up to 10 sub-accounts can be created after reaching $100,000 in volume." ⇒ **零资产新用户根本开不了** | [sub-accounts](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/sub-accounts) |
| 签名 | "Subaccounts and vaults do not have private keys. To perform actions on behalf of a subaccount or vault signing should be done by the master account and the vaultAddress field should be set to the address of the subaccount" ⇒ 不是「另一个钱包」，仍是 master/agent 签 + `vaultAddress` | [exchange-endpoint#subaccounts-and-vaults](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#subaccounts-and-vaults) |
| agent 名额 | 每 sub-account **+2 named agent** | [exchange-endpoint#approve-an-api-wallet](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet)；[sub-accounts](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/sub-accounts) |
| rate limit | "Address-based limits apply per user, with sub-accounts treated as separate users." | [rate-limits-and-user-limits#address-based-limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits#address-based-limits) |
| 手续费 | "Sub-accounts share the same fee tiers as the master account, but referral discounts do not apply to sub-accounts." | [sub-accounts](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/sub-accounts) |
| **结论** | **不值得**：(a) 新用户达不到 $100k 门槛；(b) 它解决的是「一个 master 下多策略隔离」，不是「多设备 / 多登录身份」——那两个问题分别由「每设备一把 agent」和「每登录身份一个 master」（ADR-0045）解决；(c) Sigla CONTEXT 已裁定 sub-account 不暴露到 UI。唯一吸引力是 +2 agent 名额，但前提 (a) 就把它排除了 | `contexts/account/CONTEXT.md`「主账户」条目 |

---

## 待 spike 实测清单（文档没写明的边界）

按对 mobile 内置钱包方案的影响排序：

1. **「有资金」的最低阈值**：用全新地址分别入 5 / 1 / 0.5 USDC（Bridge2 或 Core 内 `sendAsset`），各测 `approveAgent` 是否放行。决定「首笔入金最小额」文案写 5 还是更高。
2. **1 USDC 激活费是否作用于 Bridge2 / CCTP 入金**：全新地址入 5 USDC，看账本到账是 5.0 还是 4.0。影响「最小入金」与到账金额对账（ADR-0155 匹配器按金额匹配）。
3. **named agent 满 3 把后再批第 4 个不同名**：拒绝（报错原文？）还是淘汰最旧。决定多设备策略是「同名顶替」还是「每设备独立名」。
4. **unnamed agent 的默认期限**：文档只给 named 的 180 天上限。Sigla 全用 named，低优先。
5. **账户归零后 agent 被 prune 的触发时机**：是 accountValue=0 即时、还是有延迟；提光再充值后旧 agent 是否复活。影响「提现后再充值」要不要强制重跑 Enable Trading。
6. **`userRole` 对已 prune agent 地址的返回值**（ADR-0045 D7 遗留）：设计上永不复用地址，所以只影响诊断文案。

---

## 对 SIGLA-1456（mobile 内置钱包）的直接输入

- 协议把 onboarding 钉成 **「收款地址 → 等到账（≥5 USDC，且钱包里还要有源链 gas）→ 两签 Enable Trading → 可交易」**，任何「先 Enable Trading 再充值」的顺序在协议层被 `Must deposit before performing actions` 挡死。
- 零资产内置钱包**自己发不出 bridge tx**（没 gas）。可选解法：(a) 展示地址让用户从 CEX 打 USDC+ETH 到 Arbitrum（官方文档推荐路径，实现成本最低、UX 最差）；(b) 接第三方 bridge/onramp（Across 等，官方 email 登录即如此）让用户从任意链打 USDC、由供应商代付目标链 gas；(c) Sigla 代付 gas——**已被 ADR-0083 / ADR-0093 否决方向**（server 不碰金融状态、不建用户会话），不在本票提议。
- 每台设备一把独立 named agent，名字带设备标识以避免跨设备同名顶替；但 3 把名额在 web + mobile + 官方 app 场景下已紧，需先跑 spike 3。
- builder fee 一次授权全网生效；mobile 新设备只需补 agent。
- sub-account 排除。

## 实测补记（SIGLA-1484，2026-10-17，testnet）

全新本地钱包 `0x6670…7ba4`（从未在 mainnet / testnet 出现过）走 CCTP 入金 8 USDC：

1. Arbitrum Sepolia `batchDepositForBurnWithAuth` 成功（tx `0x84bcb602381b7703898913fb7b66142384865a2bebc6df90509c31ca81c1cdde`）；Circle iris `forwardState COMPLETE`，HyperEVM forward tx `0xd54dfe8176709bb1fdf763244eb8a413a1907aee9fb343066bc481dc9ce9187c` status 1，CoreDepositWallet 经 CoreWriter 发 action 13（sendAsset）7.8 USDC → 本地址。
2. **HyperCore 从未入账**（30+ 分钟账本空、`userRole` = `missing`）。L1 explorer（`POST rpc.hyperliquid-testnet.xyz/explorer {"type":"userDetails","user":<CoreDepositWallet>}`）里该 `SystemSendAssetAction` 的执行条目报错：`"Can only transfer up to 1000 USDC to HyperCore per mainnet user"`（hash `0x67957cd51a0e29d1690f042becf50b01010094bab50148a30b5e2827d90203bc`）。EVM tx 不回滚，CoreWriter 失败是静默的；资金留在 testnet 的 CoreDepositWallet 侧，不会补到。
3. 之后由已有账户 `0x7FEA` 经 Core `sendAsset` 2 USDC（统一账户下 `usdSend` / `spotSend` 被拒 `Action disabled when unified account is active`）→ 地址激活（`userRole` = `user`，**激活费 1 USDC 记在发送方**：账本 `fee "1.0"`），那笔 7.8 USDC 仍不补入。

结论：卡住的原因是 **testnet 的「EVM→Core 入账额度按 mainnet 用户记」限制**（与 testnet faucet 要求同地址在 mainnet 有存款同一思路），**不是**「CCTP forward 到未激活地址不入账」——后者已排除。mainnet 无此限制，不影响产品路径；但 **testnet QA 不能用全新地址验 CCTP / HyperEVM 入金到账**，新地址要么用 mainnet 有存款的地址，要么由已有账户在 Core 内 `sendAsset` 入金。原文档第 127–128 行的两个待测点：激活费（Core 内转账）实测记在**发送方**；Bridge2 / CCTP 对全新地址的激活费在 testnet 测不到（被上述限额先拦下）。
