---
status: accepted
date: 2026-06-28
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing
codified_in: []
---

# 移动端下单写能力 = Privy embedded 钱包 master 直签 HL exchange action（签名策略按 master 托管模型选，非按平台）

## Status

accepted（2026-06-28，mobile 市价单 grilling 产出）。承接 [ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)（读身份 vs 写能力 + 本地可签名 agent）、[ADR-0041](./0041-mobile-first-write-capability-embedded-wallet-signer.md)（mobile 首条写能力 = embedded 直签 L1 充值）、[ADR-0033](./0033-native-mobile-app-react-native-expo.md)（RN+Expo 壳）、[ADR-0034](./0034-context-package-export-gate-headless-default.md)（headless 出口门）。落地分支 `feat/mobile-market-order`。

§2「mobile 本期 = Privy embedded only → master 直签」（连同 §1 表中 enclave/embedded → master 直签那一行）**部分 Superseded by [ADR-0177](./0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)**：所有账户来源的交易 action 改由本机密钥金库 agent 代签，master 只签 user-signed action。§3 `TradingSigner` seam 保留。

## 背景

`apps/mobile` 的 Trade 屏（`.scratch/mobile-trade-tab`）已建到「可提交前」：市价/限价表单、真实盘口、headless calculator 派生、ConfirmSheet 全在，**唯独最后一脚「签名 + 网络提交」统一 stub**（`OrderForm.onConfirmSubmit` 弹 toast「下单签名链路未接入」）。本 ADR 定调那一脚怎么接。

下单 = 发 **HL `/exchange` action**（带 builder 字段的 order），与 [ADR-0041](./0041-mobile-first-write-capability-embedded-wallet-signer.md) 的充值（Arbitrum L1 `transfer`）是两类写：充值不经 HL action、不需 builder fee；下单经 HL action、**必须先 approveBuilderFee**（一次性 master 签名），否则带 builder 字段的单被 HL 拒。

web 现状（[ADR-0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)）：master + 链上 approveAgent 出来的**本地可签名 agent** 代签 order，`useTradingSigner` 产 `TradingSigner { accountAddress, agentWallet, nextNonce }`。但 web 的 `@sigla/hyperliquid-auth` 后端是 `@privy-io/react-auth` + `wagmi` + `window`，**纯 web 不可移植**，且 `@sigla/account` 的 `.` 门 re-export 了 uikit/react-dom UI，RN/Hermes 无法消费。

## 决策

### 1. 签名策略按 **master 托管模型**选，不按平台

「master 直签 vs agent 代签」不是 mobile-vs-web 的对立，而是 master 钱包托管/交互模型的函数：

| master 类型 | 每签是否交互 / app 是否持裸私钥 | 正确策略 |
|---|---|---|
| **enclave/embedded（Privy）** | 非交互、app 永不持裸钥（KMS 内签） | **master 直签** |
| **external/自托管（MetaMask/WalletConnect）** | 每签 deeplink 弹窗、app 永不持钥 | **agent 代签**（approveAgent 一次，本地 agent 静默签每单） |

web 用 agent 是被「external 钱包是一等公民」逼出来的（不能让插件为每单弹窗），不是因为「在 web」。

### 2. mobile 本期 = Privy embedded only → **master 直签**

mobile 当前身份只有 Privy expo embedded 钱包（= master/账户本身），无 external 登录（[native-mobile-app issue 07](../../.scratch/native-mobile-app/issues/07-external-wallet-connect.md) 仍 `needs-info`，且那一阶段是 read-identity-only，external 的**写**更在其后）。故本期 master = enclave embedded → **embedded 钱包直接 EIP-712 签 order action，不引入 agent**：

- HL 推荐 agent 的前提是「别暴露 master 私钥」——Privy enclave 已满足（私钥从不进 app）。引入 agent = 在设备上生成并持有一把**可泄露的裸私钥**（虽不能提现），是给一个已被 Privy 解决的问题再造一个新风险。
- 还避免 agent 过期重批 UX + [ADR-0045](./0045-wallet-role-purity-account-per-login-identity.md) 角色纯度复杂度（mobile 单 embedded 钱包本就无此问题）。

### 3. seam = `TradingSigner`，策略选择在缝下，未来 external+agent 是**加法**

`TradingSigner` 契约（`agentWallet: SigningWallet` 槽）+ `createTradingSigner` 工厂已平台中立（`features/account/src/TradingSigner.ts`，依赖只到 shared-kernel 的 `SigningWallet` 类型）。mobile 新增 `useMobileTradingSigner()`，按 master 类型选策略产出**同一个 `TradingSigner`**：

```
embedded master → buildMasterDirectSigningWallet(privyEmbeddedProvider, masterAddr)   ← 本期建
external master → ensureApproveAgent() then buildAgentSigningWallet(localAgentKey)    ← C 阶段加，不改 embedded 路径
→ createTradingSigner({ accountAddress, agentWallet: <上面任一>, nextNonce })
```

`SigningWallet` 适配器复用 `features/account/src/infrastructure/viemAgentWallet.ts` 的 `createViemAgentWallet`（**名为 agent，实为 provider 无关**：`createWalletClient({ account, transport: custom(provider) })`，`signTypedData` 走 provider/KMS）——mobile 喂 embedded provider + master 地址即得 master 直签 `SigningWallet`。下游 OrderSession / 提交内核 / 就绪门 **零改**，external 那天只补 `buildAgentSigningWallet` + approveAgent 一个分支。

### 4. 内核复用：拆出口门 + 下沉提交链路（[ADR-0034](./0034-context-package-export-gate-headless-default.md)）

- **`@sigla/account` 拆门**：`.` headless（`TradingSigner` 契约 + `createTradingSigner` + provider→SigningWallet 适配器 + `classifyTradingGate`/`TradingGateKind`）vs `/web`（`useTradingSigner` 经 live Privy + 全部 UI 组件）。让 mobile 消费 `.` 不拖 web 依赖。
- **`@sigla/perps` 下沉提交**：`useExchangeRepo` + `usePlaceOrder`（已平台中立，仅卡在 `import TradingSigner from @sigla/account` 拖 web）+ 纯函数 `classifyOrderFeedback`/message 助手 提到 `.` headless；web 专属的 `submitToast` 绑定（`useSubmitOrder`）留 `/web`。mobile 用自建原生 toast 渲染同一份分类结果。

### 5. approveBuilderFee = 下单硬前置 + 就绪门

mobile 新增 approveBuilderFee（master 直签，走同一 `createExchangeClient` 的 SDK `approveBuilderFee`，无 web 依赖），一次性。就绪门 `Ready ⇔ signer 可构造 + builderFee 已批`；首次下单前一个 Enable-Trading sheet 触发批准。

### 6. 上线门

签名活路径——testnet 跑通实下市价单 + 成交确认后方可上 mainnet（CLAUDE.md 铁律）。

## 考虑过的方案

- **mobile 也建 agent（复刻 web）**：拒绝（本期）——为已被 Privy enclave 解决的「别暴露 master」问题再造一把可泄露本地裸钥，外加 agent 过期/角色纯度复杂度，YAGNI（external 写在 C 阶段才需要 agent）。seam 已让其成为未来加法，无需现在预建。
- **agent 用第二把 Privy embedded 钱包（enclave 持，不可泄露）**：拒绝——能消掉「裸钥泄露」但仍背 approveAgent 往返 + 过期 + 多 embedded 钱包管理，mobile 本期零收益。记为 external 阶段可选。
- **mobile 定义自己的 mini TradingSigner，不碰 @sigla/account**：拒绝——契约该单一真源（account 是签名身份 Supplier context），拆门复用比各写各的对。
- **把 submit path 整条在 mobile 重写**：拒绝——`usePlaceOrder`/`useExchangeRepo` 已平台中立，重写违背[多壳复用同一内核](./0034-context-package-export-gate-headless-default.md)。

## 后果

- mobile 从「只读 + 一条 L1 直签写（充值）」扩为「+ 一条 HL action 直签写（下单/approveBuilderFee）」。embedded 直签样板沿用 ADR-0041 精神：读不动、写各自独立 opt-in seam。
- 为 external 钱包写阶段（C 阶段）立了缝：`TradingSigner` 下补 agent 策略分支即可，embedded 路径与内核不动。
- `@sigla/account` + `@sigla/perps` 出口门拆分后，web 这几个符号 import 迁到 `/web` 子路径（机械，空集探针守平台中立）。
- 真实签名/成交依赖 testnet QA 闭环，未经 testnet 不上 mainnet。

## Addendum（2026-06-29，`feat/mobile-limit-order`，开 §D7 限价提交）

§D7 本期「仅 Market、限价提交未开」是 grilling 当时为收范围刻意留的缝。本 Addendum 开它——落地分支 `feat/mobile-limit-order`，PRD/issue 见 [`.scratch/mobile-limit-order/`](../../.scratch/mobile-limit-order/PRD.md)。

发现：**限价的「壳」在市价单那期已全建好**——限价价格输入（`OrderForm` ±/最优/TextInput）、TIF（Gtc/Ioc）切换、`/order-type` 选限价、派生（`useOrderEstimate` 限价 `refPrice=draft.price`）、校验（`assessOrderDraft` 推 `invalidPrice` blocker → 按钮禁用）、确认展示（`ConfirmSheet` isLimit 价格行）、headless（`usePlaceOrder` `kind:"limit"` + `classifyOrderFeedback` `open.resting` 文案）全在。**唯一掐断点 = 提交那一跳**：`useMobileOrderSubmit` 只有手搓 `kind:"market"`、`/order-confirm` 对 `needsLimitPrice(tab)` 直接 `notify+back`。

决策：

1. **提交收成单口 `submit(vars: PlaceOrderVars)`**（替手搓 market vars）——`vars` 取自 `assessOrderDraft` 已构造好的 `est.assessment.vars`（canSubmit 时非 null，market/limit 通用）。market/limit 一条路，未来 twap/scale/trigger 零增量；退役手搓是「方案选型不背包袱」。代价：动到已 testnet-QA 的市价路径（机械等价，连带重验市价）。
2. **`/order-confirm` 删限价 guard**，传 `est.assessment.vars`，补 `if (!vars) { notify+back }` 防 TOCTOU（按 Buy 后到确认间 mid 消失致 vars 转 null）。
3. **反馈 intent 按 `reduceOnly` 派生** `open`/`close`（替死写 `"open"`）——限价只减仓单出「平仓挂出」文案，classifier 已支持 `close.resting`。
4. **TIF 范围 = 仅 Gtc/Ioc**（不补 postOnly/Alo，YAGNI、mockup 未画）；TIF 切换收进 `isLimit`（市价隐藏，避免 tif 恒被强制 Ioc 的误导展示）；`ConfirmSheet` 限价加 Gtc/Ioc 标签（成交语义差异须告知）。
5. **限价默认价**：进限价 tab 时若 `price` 空 → 预填 `mid`（对齐 HL 官方 App，保留「最优」按钮）。
6. 范围仍 = **Market + Limit**；trigger/scale/twap 维持 Pro 灰显延后。
7. 上线门同 §6：限价 GTC 挂单 testnet HITL 实测 + 市价连带重验，未过不上 mainnet。
