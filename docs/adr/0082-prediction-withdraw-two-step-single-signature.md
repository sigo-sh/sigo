---
status: accepted
date: 2026-07-24
supersedes: []
amends:
  - 0067-prediction-enable-trading-gate-and-sdk-risk-tiering
superseded_by: []
amended_by: []
codified_in: []
---

# Prediction 提现：两步、一次签名、提现地址不进状态

## Status

accepted（2026-07-24，`.scratch/prediction-withdraw-modal/` 四票实现）。

**部分 supersede [ADR-0067](./0067-prediction-enable-trading-gate-and-sdk-risk-tiering.md) 决策 3**
——只推翻「beta 包的关押目录叫 `infrastructure/setup/`」这一处（改名 `secure-client/` 并多关一种写能力），
**风险分层本身一字未改**：beta 仍不碰订单热路径，白名单仍只有一条路径，license 判定与双包结论全部有效。

**兑现 [ADR-0081](./0081-prediction-deposit-dialog-not-page.md) 决策 14**（「Withdraw 不在本次范围 ——
不画一个点了没反应的按钮」）：本 ADR 即是那一票。

**扩展 [ADR-0068](./0068-prediction-first-party-builder-signing-endpoint.md) 的用途表述**：第一方签名端点
从「gasless **授权**」扩成「gasless **钱包写动作**」——同一个端点、同一把密钥、**零代码改动**，
但文字要跟上（提现转账与 approve 走的是同一条 relayer 路径）。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（ADR-0065：prediction 是本仓唯一非-HL 集成）。

## 背景

用户能把钱**充进** Polymarket 账户（ADR-0081 已交付），却取不出来。My Predictions 页显示 pUSD 余额、
持仓、盈亏——一条完整的资金入口，**却没有出口**。

这不只是少一个按钮：**一个只能进不能出的产品在用户心里就是不可信的**。新用户在决定充第一笔钱时会先
找出口在哪；找不到出口，他就不充。钱在**用户自己的** Polymarket 账户合约里，Sigla 不托管——但「不托管」
不等于「不提供出口」，出口是客户端的职责。

### 提现 vs 充值：四条非对称（本 ADR 的骨架）

照搬充值侧的任何一条结论都会出事，故先钉死差异：

| | 充值 | 提现 |
|---|---|---|
| 签名 | **零签名**（钱是用户从外面打进来的） | **一次 EIP-712**（要从他的账户合约里转出去） |
| 地址 | Polymarket 生成、**幂等**、可预先申请、可长期展示 | Polymarket 生成但**与目的地绑定**、官方**明令不许预生成** |
| 收款地址正确性 | 我们显示的，错不了 | **用户手填的，填错 = 钱不可逆地没了** |
| `/status` 判据 | **不可信**（终点是 USDC.e，还差包装成 pUSD 那步） | **可信**（终点就是用户填的目的地） |

## 决策

### 1. 提现是**两步**，且第二步必须签名

判官原文（[trading/bridge/withdraw](https://docs.polymarket.com/trading/bridge/withdraw.md)）：

1. `POST bridge.polymarket.com/withdraw`，body = `{ address, toChainId, toTokenAddress, recipientAddr }`
   → 返回一组**为这个目的地定制**的 bridge 地址（响应格式与 `/deposit` 相同）；
   **提现恒用 `evm` 那个**（用户的账户在 Polygon 上，文档原文：For withdrawals, only use the `evm` address）；
2. **把 pUSD 从 Polymarket 账户转到那个 `evm` 地址**。

第二步的资金来源是**合约钱包**（deposit wallet / Safe / proxy）⇒ 必须由 EOA 出一个 EIP-712 签名、经
relayer 执行。⇒ **「充值全程零签名」这条不变量在提现侧不成立**，别把它顺手搬过来。

### 2. 执行走 beta `@polymarket/client` 的 `transferErc20`，**不手搓 EIP-712**

理由与 ADR-0067 决策 3 同：DepositWallet 是 **beacon 可升级合约**，官方明写实现可以「upgraded once
without changing any user's deposit wallet address」⇒ Batch 的 struct 会随实现变、而地址不变、我们收不到
任何信号；且该 struct 官方从未公布。手搓 = 照着一份没有契约的私有结构写，parity 风险直接是钱。

### 3. `infrastructure/setup/` 更名为 `infrastructure/secure-client/`（**部分 supersede ADR-0067 决策 3**）

lint ban（`eslint.config.mjs` 的 `BETA_SDK_IMPORT_BAN`）把 beta 包钉死在**一个**目录里，编码的不变量是
「beta 的失败模式关在非订单路径」。提现同样需要 `SecureClient` ⇒ 目录按 SDK 自己的名词改名，
**边界即自解释**：原名编码的是「Enable Trading 的两步」这个*用途*，而同一个 client 现在还要承担提现转账
⇒ 用途名立刻变成半真；`secure-client` 说的是**里面装的是什么**，新增写能力不必再改名。

- `secureClient.ts` — `buildSecureClient`，唯一的 client 构造点；
- `polymarketSetup.ts` — deploy / approve（纯函数 over client）；
- `withdrawTransfer.ts` — pUSD 转账；
- `polymarketWalletSession.ts` — 注入 seam（见决策 4）。

**白名单仍只有一条路径，风险分层一字未改**（beta 仍然不碰订单热路径 —— 那边吃 stable `clob-client-v2`）。

### 4. 单一注入 seam：`PredictionSetupSession` → `PolymarketWalletSession`

既有 seam 形态（`usePredictionEnableTrading({ createSession })`）不新造，**扩容**：

```
PolymarketWalletSession {
  runStep(step)          // 既有：deploy / approve
  withdraw(request)      // 新增：pUSD → 提现地址，一次签名
}
```

一个 `SecureClient` 构造点、一个注入工厂、两种能力。两者需要的是同一样东西（用户账户合约的一次 gasless
写：同一个 client、同一把 relayer 密钥、同一条失败模式）⇒ 拆两个注入点意味着壳接线两次、测试造两种 fake，
而它们迟早会在「谁负责建 client」上漂开。

**部署顺带解决**：`createSecureClient` 在未部署时内联发 `WALLET-CREATE`（零签名、Polymarket 出 gas，
ADR-0067 决策 5 已坐实）⇒ 提现不需要独立的 deploy 步骤，**会话建立即就绪**。

### 5. 提现**不过** Enable Trading 门

trading approvals 是给 CTF Exchange 的授权，与「从自己钱包转自己的 ERC-20」无关。把它拉进来等于凭空
索取一次无关签名 —— **尤其用户可能正是因为不想再交易才来提现的**。提现的唯一前置是「账户已部署」，
而它由决策 4 隐式满足。

### 6. 🔴 提现地址**不进 UI 状态**

官方明令 "Do not pre-generate withdrawal addresses. Only generate them when you are ready to execute."

更强的理由是**结构性的**：地址与目的地一一绑定，只要它在 UI 状态里存活一秒，就存在「用户改了链、
钱按旧地址走」的漂移窗口。

⇒ **点 CTA 那一刻才 `POST /withdraw`，拿到地址立即转账，地址只活在一次提交动作的作用域内**
（落点 = `application/executeWithdrawal.ts`：申请与转账关在同一个函数作用域里）。
**用构造消灭这一整类 bug，而不是加守卫去防它。** 失败重试 = 重新走一遍（重新申请地址）。

与充值**相反**：那边开窗即申请，因为地址幂等且要长期展示。两条 e2e 反回归线因此**方向相反**——
充值是「不开窗不发」，提现是「填完整张表也不发，只有点 CTA 才发」。

### 7. 目的地 v1 **只放 EVM 链**

`POST /withdraw` 的 `recipientAddr` 是**用户手填**的，填错不可逆。EVM 有 `isAddress` + EIP-55 校验，
且「Use connected」这道防手滑主闸只在 EVM 成立（用户连的钱包根本不是 Solana / Tron / Bitcoin 的地址）。
⇒ 从 `/supported-assets` 过滤出 EVM 族（复用既有 `bridgeFamilyOfChain`，`family === "evm"`），
非 EVM 链**不列、不画灰项**。

### 8. 报价：接 `POST /quote`，**失败不阻断**

`POST bridge.polymarket.com/quote` → `{ estToTokenBaseUnit, estOutputUsd, estCheckoutTimeMs,
estFeeBreakdown, quoteId }`。

- `POST /withdraw` **不吃 `quoteId`** ⇒ 报价纯展示、不参与执行，也**无法设滑点**（换币发生在钱到桥之后）；
- ⇒ 拿报价失败当闸 = 拿供应商故障惩罚用户。失败时两行置「—」+ 一句说明，**CTA 照常可用**；
- 报价需要 `recipientAddress` ⇒ 四项（金额/币/链/地址）齐了才打，debounce。

设计稿的 `You will receive = {金额} {目标币}`（1:1）**是编的**，删掉。

### 9. 「Transaction breakdown」= quote 的真实费用；**删掉「Network fee paid by Sigla」**

官方原话是 "Withdrawals are instant and free — **Polymarket** does not charge withdrawal fees"。
Sigla 没付任何东西，照抄这句 = 对用户撒谎（同 ADR-0081 决策 6 对稿子里三处编造元素的处置）。

### 10. 完成判据 = `GET /status/{提现地址}`（**提现侧它可信**）

充值侧刻意不信 `/status`（它的 COMPLETED 只说明桥的腿走完，终点是 USDC.e，还差包装成 pUSD 那步）。
**提现侧终点就是用户填的目的地** ⇒ 这次它正是我们要的事实。这条非对称写进 `CONTEXT.md`，
否则下一个人会照搬充值的「不信 `/status`」结论。

⚠️ 这一条是**从文档流程推的**，我们只在充值侧实测过 `/status`。列进真钱冒烟清单，**实测不符就回来改本条**
（退路 = 用 Polygon 转账回执 + pUSD 余额下降作为完成判据）。

### 11. 进度四阶段 + 在途持久化

`signing`（申请地址 + 等签名）→ `submitting`（等 Polygon 回执）→ `bridging`（轮询 `/status`）→ `completed`；
任一步失败 → `failed` + 原地重试。

**记录本身就是状态机**（不另立 phase 字段，两份真相必漂），相位**渲染期派生**。在途记录
`{ address, destination, amountPusd, txHash, confirmedAtMs, startedAtMs }` 持久化（沿用 ADR-0081 的基线
持久化模式，按账户单槽）⇒ **关窗重开进度还在**。一笔不可逆的资金移动关窗即失联 = 用户只能去 polygonscan 猜。

### 12. 出金账户 = **active**，`OtherAccountsNotice` 文案同票改

支持多账户提现要跑通 type-1/2/3 三套签名 —— 正是 ADR-0066 决策 1 因成本否决的 B 档，且 Polymarket
**无 testnet**，每套只能拿真钱验。⇒ v1 只从 active 出金。

**`OtherAccountsNotice` 的第三句同票从「本期不能下单」扩成「不能下单、也不能从这里提现」+ 指向
polymarket.com** —— 一个亮着的 Withdraw 按钮配一句只提下单的告知 = 半真，比不做更危险。

### 13. 不显示最小提现额、不拦小额；用报价给**真实**警告

`/supported-assets` 的 `minCheckoutUsd` 语义是**充值**下限，用在提现侧无任何凭据 ⇒ 不显示、不拦。
改为：报价算出的 est 到账 ≈ 0 或费用占比过高 ⇒ 显式警告（真实数据，不编下限）；
金额 > $50,000 ⇒ 显示官方那条拆单建议（官方 Tip 原文）。

### 14. 领域与分层落点

- `domain/`：branded `WithdrawalAddress`（brand 只在 ACL mapper 铸造，与 `BridgeAddress` **互不可换**
  —— 把充值地址当提现目标 = 钱进错地方）；`WithdrawalDestination`（chainId / tokenAddress / recipient）；
  `withdrawalDraft`（CTA 阶梯 + EIP-55 + 余额闸的唯一判据）；`withdrawalProgress`（相位派生）；
  `pusd.ts` 补 `toPusdBaseUnits`（BigNumber → `bigint`，**禁 Number 中转**）与 `sanitizePusdInput`。
- `infrastructure/bridge/`：`fetchWithdrawalAddress` / `fetchQuote` + DTO + mapper。
- `infrastructure/secure-client/`：`withdrawTransfer`（beta SDK）。
- `application/`：`executeWithdrawal`（申请地址 → 转账，**同一作用域**，决策 6 的落点）。
- `headless/`：`useWithdrawalQuote`（React Query + debounce）、`usePredictionWithdrawal`（编排 + 进度）、
  `stores/withdrawalTracker`（在途记录）。
- 壳：`apps/web/src/pages/prediction/mine/withdraw/`。

### 15. 壳侧落点：提现弹窗**住 `mine/`，不住区块根**

`arch:dir-shape` 的判据是**扇入面数**：充值弹窗住区块根是因为 `mine/` + `detail/trading/` 两个面消费它；
**提现只有 mine 一个入口，放根必红**。

⇒ 弹窗与其内部件住 `mine/withdraw/`；两者共用的展示原语（`AssetCombobox` / `CoinDisc` /
`assetBrandColors`）**从 `deposit/` 上提到区块根**（届时 `deposit/` + `mine/` 两个消费者，探针通过）。
兄弟面禁互引（lint error）不许 `mine/` 直接引 `deposit/` —— 上提是规则指定的唯一出路，不是绕路。

### 16. `reconcileDepositSelection` → `reconcileBridgeSelection`

同一张 `/supported-assets` 表、同一条 `(token, chain)` 不变量、同样的两组分组语义 —— `deposit` 前缀是
历史命名。改名共享，不复制第二份。差别只在参数：提现侧传 EVM-only 的资产表、且链档**不传**最小额附注。

### 17. Privy → Polygon walletClient seam 提进 `@/account`

这段接线原本私有在 `detail/trading/usePredictionGate.ts` 里。提现是第二个消费者，而跨页身份/签名接线本就是
`apps/web/src/account/` 桶的职责（ADR-0053）⇒ 提成 `usePolygonWalletClient`，两处共用。
复制第二份的话，「外部钱包要不要先切链」这种一句话的细节迟早漂开，**而漂开的表现是签名被拒或签错域**。

## 后果

- **好**：资金闭环完整（有进有出）；地址漂移这一整类 bug 在构造上不存在；两个功能共用一个可写会话
  seam ⇒ 壳只接线一次、测试只造一种 fake；提现不索取任何无关签名。
- **坏 / 债**：
  - **v1 只支持 active 账户 + EVM 目的地**（决策 7 / 12）——别处的钱只能去 polymarket.com 取；
  - **`/status` 用在提现地址上的行为是推的**（决策 10），实测不符要回来改；
  - **确定性层验不了签名那一步**（无 testnet、relayer 不可跑）⇒ 合并前必须真钱小额冒烟。
- **可逆性**：决策 7（EVM-only）在接入各地址族校验器后可放开；决策 12 在三套签名各自真钱验通后可放开；
  决策 8 若官方给 `/withdraw` 加上 `quoteId` 则应复议（届时报价参与执行、可设滑点）。

## 备选方案

- **提现做成整页路由**：与 ADR-0081 对充值的论证同形——提现是旁支动作，不该换掉用户正在看的持仓列表；
  且「关窗丢追踪」这条反对理由被基线持久化 + 渲染期派生证伪（决策 11）。
- **开窗即申请提现地址**（照抄充值）：**官方明令禁止**，且引入地址与目的地漂移窗口。
- **提现走 Enable Trading 门**：凭空索取一次无关签名（决策 5）。
- **手搓 relayer EIP-712**：struct 未公布且随可升级实现变（决策 2）。
- **拿报价失败当提交闸**：把供应商故障变成用户取不到钱（决策 8）。
