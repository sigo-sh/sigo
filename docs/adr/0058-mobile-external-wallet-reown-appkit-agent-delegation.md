---
status: accepted
date: 2026-07-04
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0173-mobile-saved-accounts-and-switching
  - 0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing
codified_in: []
---

# 0058. 原生 App 外部钱包登录 + 交易（Reown AppKit + agent 代签）

Date: 2026-07-04

## Status

Accepted

§4「单一活跃身份」中「本机只有一个已登录身份、换方式须先登出 + 替换确认框」与 §7「多账户并存 + 切换：Coming soon」**部分 Superseded by [ADR-0173](0173-mobile-saved-accounts-and-switching.md)**（mobile 多账户 + 免认证切换）。

§3「agent 托管」（expo-secure-store 本地 key + `agentOverride` 注入）与 §4 剩余部分**部分 Superseded by [ADR-0177](0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)**：agent 改住原生密钥金库静默档、经 `AgentSource` 正门注入；活跃 master 由账户来源（`AccountSource`）裁决。§1 Reown AppKit 选型与 §5 agent 生命周期不变。

（实现待启动；[Decision](#decision) 的 §3「agent 托管」压在一个前置 spike 上——见 §3 与
[Consequences](#consequences)。）

Supersede：无。延续 [ADR-0013](0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)
（读身份/写能力解耦、agent=我们本地控制的内嵌钱包）、[ADR-0046](0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md)
（签名策略按 master 托管模型选，非按平台）、[ADR-0055](0055-auth-session-in-account-context-retire-hyperliquid-auth.md)
（AuthSession 唯一真聚合）。收敛 `.scratch/native-mobile-app/issues/07-external-wallet-connect.md`。

## Context

原生 App（`apps/mobile`）当前登录只有 **Privy social/email → embedded 钱包**（read-identity + embedded
master 直签，ADR-0046）。要接**外部移动钱包**（MetaMask / Rainbow / Coinbase / OKX…）登录，且**这一期签名
也做**——即外部钱包做 HL master，能真正下单，不止读账户。

关键约束与既有事实：

1. **外部钱包每签必弹窗**：外部钱包（自托管）每次签名都要 deeplink 跳出 App + 用户手动确认。逐单弹窗做不了
   交易 → 必须走 HL 的 **agent wallet（API wallet）模式**：master 签一次 `approveAgent` 注册 agent，之后
   每单由 agent 非交互代签。
2. **agent 的唯一真相（ADR-0013）**：agent **永远是「那把不是 master 的内嵌钱包」**——ADR-0013 明文点了
   外部钱包这个 case：「外部钱包登录 → 唯一内嵌钱包（当 agent）」。且**特意退役了 localStorage 的
   `AgentWalletStore`**（origin-scoped、换端口/清缓存即失配，是当年 WrongRole/失配 bug 的放大器）。
   account CONTEXT.md 的 avoid 白列「localStorage 持有 agent 私钥」「自研签名层」。
3. **AuthSession 已是唯一聚合（ADR-0055）**：`@sigla/account` 的 `AuthSession` + 7 态 `SessionState` 已实现
   approveAgent + approveBuilderFee 连签、`extraAgentAlreadyUsed` 碰撞重试、错误分类、带版本守卫的 refresh。
   **mobile 目前完全没用它**——走的是简化版 `useTradingReadiness`（无 agent、只 approveBuilderFee）。
   web 壳全程用 AuthSession（Privy 作输入源）。
4. **mobile master 直签是刻意简化（ADR-0046）**：embedded 是非交互签，master 可逐单直签，无需 agent。
   `toTradingSigner.ts` 顶注早埋了路线图：「未来 external 钱包登录的写阶段走 agent 代签，在此 seam 加
   `buildAgentSigningWallet + approveAgent` 分支，embedded 路径与内核不动」。
5. **设计稿意图**：`docs/design-system/mockups/Hyperliquid-builder-App/src/screen-onboarding.jsx` 是统一
   「Connect to start」——外部钱包与 Email/Passkey 平级；`screen-account-detail.jsx` 把已连钱包统一叫
   「Connected wallet」，登出文案强调 non-custodial、reconnect anytime。

## Decision

### 1. 技术选型：Reown AppKit（EthersAdapter），与 Privy 并存

外部钱包连接走 **Reown AppKit React Native**（`@reown/appkit-react-native` +
`@reown/appkit-ethers-react-native`）。**EthersAdapter**（非 Wagmi adapter）——内核签名
`createWalletSigner` 只吃裸 EIP-1193 provider，不需要 wagmi/react-query；连上后 `useAppKitProvider()`
拿 provider 包成 `SessionWallet` 即可。

**并存分工**：Privy 管 social/email/embedded；Reown 管外部钱包连接。未配
`EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` → 不挂 AppKit、外部钱包入口隐藏（镜像 `privyConfig===null`
优雅降级，公共行情屏零 auth 不崩）。

### 2. 签名编排：external 走 AuthSession，embedded 保持直签，按 master 类型选策略

延续 ADR-0046「签名策略按 master 托管模型选」，成一个按活跃 master 类型分派的策略：

| 活跃 master | 就绪/签名路径 | approveAgent? |
|---|---|---|
| embedded（邮箱/social） | `useMobileTradingSigner` 直签（**现状不动**） | 否 |
| external（Reown） | **复用 `AuthSession`**（setInputs ← Reown master + Privy agent；setProvisioner；enableTrading 连签） | 是 |

[单一活跃身份](#4-单一活跃身份)保证同一时刻只有一条路径活着。AuthSession 的 7 态 `SessionState`
**投影**进 mobile 现有交易门词汇（`TradingGateKind`），下单门一套词汇吃两种 master——外部用户的
approveAgent 只是门里多一道 step。**内核零改**：mobile 只写输入适配器（Reown+Privy 钱包 union 成
`SessionWallet[]`）+ 投影，不在壳里重实现编排。

### 3. agent 托管：Privy guest embedded 钱包（合 ADR-0013），spike 前置

外部钱包用户的 agent = **Privy guest account 的 embedded 钱包**（`useCreateGuestAccount` +
`createWallet`）——严格对齐 ADR-0013「agent 永远是内嵌钱包、KMS 托管、不落裸 key」，并**直接复用现有
`toTradingSigner` 的 embedded 签名基础设施**（`createViemAgentWallet` on Privy provider）。
`AgentProvisioner` 注入 Privy `createWallet`，与 web 同构。

**前置 spike（阻断条件）**：`@privy-io/expo` 能否 headless 建 guest account + embedded 钱包当 agent。
spike 通 → 落 A（本方案）；若 guest+createWallet 在 expo 上有坑 → **回落 B**：本地生成 key 存
`expo-secure-store`（iOS Keychain）当 agent，viem `privateKeyToAccount` 构 `SigningWallet`。

> **spike 结果（2026-07-04，文档相）**：**A 确认可行**。`@privy-io/expo` 导出 `useCreateGuestAccount().create()`
> → `Promise<User>`、`useEmbeddedEthereumWallet().create({createAdditional})`（与 web 同构）。Privy 官方文档明确：
> 「guest 账户拥有 fully functioning embedded wallets、能链上交易」「所有对已登录用户可用的 embedded wallet 功能
> 对 guest 同样可用」（含签名）。**唯一前置 = Privy Dashboard 开启 guest accounts**（用户操作）。
> **runnable 确认（非交互签名端到端）压在该 dashboard 开关上**——未开则 `createGuestAccount()` 直接报错，
> 放进实现首个 issue 的第一道验证点。开关翻开且真机验通即 A 定案；若真机暴露交互弹窗/其它坑，回落 B。
> 来源：https://docs.privy.io/guide/react/authentication/guests · https://docs.privy.io/reference/sdk/expo/changelog

**B 作为书面偏离的论证**（若触发）：ADR-0013 杀 localStorage 的核心理由是 **origin-scoped 失配**（换端口即丢）；
mobile 的 Keychain 是 **app-scoped、跨启动稳定**，那个具体 bug **不复现**。故 B 在 mobile 是「Keychain 非
origin-scoped 的 mobile 专属偏离」，而非重蹈 web 覆辙。代价：agent key 签名时进 JS（非 enclave）+ 一小段自签层。

> **Addendum（2026-07-05）：改定 B 为外部钱包 agent 的主方案，A 退役。** 真机实测触发 A 的阻断
> （`createGuestAccount()` 报 "Guest accounts are not enabled for this app"，需 Privy Dashboard 开关）后，
> 复盘"不背历史负担、按最佳实践"重选，结论倒向 B：
> - **行业事实**：HL **官方 app 自己**就是本地 key 模式（浏览器 `viem generatePrivateKey()` → master 签
>   approveAgent → agent 本地静默签单，key 存 sessionStorage）；Dwellir/Dynamic 的 builder 教程同款。托管 enclave
>   派（Dexari=Turnkey；Privy=A）只在**提供商本就是你的钱包基建**时划算——外部钱包用户不在任何 enclave 里。
> - **A 对外部用户是"为一把低权限 key 引进整套 Privy 身份基建"**：多一个后台开关 + 失败面（就是本次踩的坑）。
> - **ADR-0013「不落裸 key」本是 web 语境**（localStorage origin-scoped 可泄露）；iOS Keychain 硬件加密 + app
>   沙箱 + `WHEN_UNLOCKED_THIS_DEVICE_ONLY`，agent 又是**只下单不能提现、master 可撤销**的低权限，Keychain 存本地
>   key 是移动非托管 app 的**标准姿态**（Secure Enclave 只做 P-256、存不了 secp256k1，Keychain 是正解）。
> - **B 天然非交互**（本地 key 签，无弹窗、无 Privy guest、无 dashboard 开关），直接消解 A 的"非交互吗"验证点。
>
> **落地（commit 待补）**：`createLocalWalletSource`（私钥→SessionWallet）提升进 `@sigla/account` infra（与 web DEV
> 共用）；mobile `agentKeyStore`（expo-secure-store，按 master 隔离 load-or-create）；`ExternalAuthSessionProvider`
> 去全部 Privy hooks、Reown master + 本地 agent 经 **`agentOverride`** 注入（复用 AuthSession 编排，内核零改）；
> 删 `provisionGuestAgent` + `mapEmbeddedToSessionWallet`。embedded 邮箱/social 直签路径（ADR-0046）不动。
> 来源：HL 官方 API wallets（https://app.hyperliquid.xyz/API）· Dwellir builder 教程 · Dexari(Turnkey) · Expo SecureStore。
**A 优先只因它守 ADR-0013 字面 + 复用更多现成代码 + enclave 更安全**，非 B 不可行。

### 4. 单一活跃身份

同一时刻只有一个活跃 master。用某方式登录即确立唯一活跃身份；换另一种先登出再登入。已登录 embedded 时点
「连接钱包」→ **二次确认后替换**（明确提示「切换到外部钱包会登出当前账户」）。多账户并存 + 切换
（`WalletSwitchSheet`「Add wallet」）继续挂 Coming soon，独立后续切片。

### 5. agent 生命周期：一次批准长期复用

- **重启**：Reown autoReconnect 重连 + agent 仍在 + 链上 `extraAgents` 仍 alive → 跳过 approveAgent 直接可交易。
- **登出**：纯本地断开（断 Reown 会话 + 清活跃会话态），**保留** agent（同 master 再连即复用、零重签）。
- **不在登出时链上撤销 agent**（撤销要 master 现场签、登出时钱包多半已断；agent 受限不能提现、留着无害）。
  真要撤，后续设置里单开「解绑交易」（本期范围外）。

### 6. 登录 UI：按稿重做统一登录，外部钱包收敛成一个入口

重做成统一登录面板：①「连接钱包」→ 拉起 **Reown AppKit 模态**（吃掉稿里 MetaMask/WalletConnect/Coinbase
三格，模态覆盖全钱包生态）②邮箱 OTP ③Google/Apple social。**不逐个手搓钱包按钮**——那是稿的示意，Reown
模态覆盖更广、维护更省、钱包生态变化不改代码。

### 7. 范围边界（明确不做）

- **外部钱包的入金/提现签名**：本期只做连接+读+**下单**（agent 代签）。deposit 是 master L1 直签、另一条
  funds 路径；外部钱包用户本就自持钱包、可直接往 HL bridge 转 → **defer**。
- 多账户并存 + 切换：Coming soon。
- 链上撤销 agent 的 UI：本期不做。
- 自动化覆盖外部连接：需真钱包 + 真 deeplink，沙箱验不了 → **testnet 手动**；纯函数适配层照常单测。
- Android 钱包 queries / universal link：iOS 优先，后续补。

## Considered Options

- **agent 用本地裸 key 存 Keychain（B）作为首选**：拒绝为首选——偏离 ADR-0013「agent=内嵌钱包」+ 踩
  account 的 avoid（裸 key / 自签层），且放弃复用现成 embedded 签名路径。保留为 spike 失败的回落（见 §3）。
- **external 也走 mobile bespoke `useTradingReadiness` + 塞 approveAgent 分支（不引 AuthSession）**：拒绝——
  在壳里重实现内核已有的连签/碰撞重试/错误分类，违背薄壳原则、必然行为漂移（ADR-0055 同源教训）。
- **embedded 也统一进 AuthSession（都上 agent）**：拒绝——违背 ADR-0046（embedded 非交互、直签更简），
  给非交互用户平白加一道 approveAgent。
- **Wagmi adapter 而非 Ethers**：拒绝——为一个 provider 拖进 wagmi+viem+react-query 全栈，净负担。
- **像素级还原稿的 4-tile 外部钱包按钮**：拒绝——把 Reown 模态的全钱包列表阉割成 3 个，收益低于维护成本。

## Consequences

- **mobile 首次上 agent 签名路径**。此前只有 embedded 直签。新增：Reown 接入、Reown+Privy 钱包 union 输入
  适配器、SessionState→TradingGateKind 投影、（A）Privy guest 供 agent 或（B）Keychain agent。
- **§3 的 spike 是实现第一步**，结果决定 A/B 分支。spike 失败触发 B 的书面偏离，需回填本 ADR §3 的最终选择。
- **两次 master 弹窗签**：外部用户首次启用交易 = approveAgent + approveBuilderFee（AuthSession 定序：agent
  先、fee 后），两次 deeplink 往返。说明窗文案需明示「钱包将弹出 2 次确认」（account CONTEXT 已有此分叉约定）。
- **原生依赖变更**：新增 Reown + WalletConnect 原生模块 → 须重跑 `expo prebuild` + `pod install`；babel 加
  `unstable_transformImportMeta`（valtio）；app.json 加 `LSApplicationQueriesSchemes` + redirect `sigla://`。
- **testnet 阻断**：外部钱包连接 + approveAgent 活路径需真机 + 真钱包本地验，agent 沙箱验不了（同签名活路径
  现状约束）。
- **ReadIdentity 扩展**：`authenticated` 分支加 `loginMethod:"wallet"`；`deriveWalletDisplayName` 外部钱包 →
  截断地址。对齐 account CONTEXT.md line 70-74（登录身份 vs 账户身份正交）。

- **⚠️ metro valtio 单例坑（issue01 实测）**：Reown AppKit 依赖 valtio，pnpm isolated 下各 `@reown/*` 包各带
  嵌套 valtio 副本 → **多实例**。valtio proxy state 存每实例独立的模块级 WeakMap，proxy 由 A 实例建、
  `derive`/`subscribe` 由 B 实例查 → 查不到 → 对 undefined 做 Object 操作，`@reown/appkit-react-native`
  **import 即崩** `Cannot convert undefined value to object`（非 import.meta、非 package-exports）。修 =
  `metro.config.js` resolveRequest 对 valtio 关 package-exports（走 CJS 避 .mjs 的 import.meta）+
  canonicalize 所有副本路径到单一副本（仿既有 `canonicalizeCssInterop`）。`@walletconnect/react-native-compat`
  须在任何 `@reown/*` 前 import（放 `app/_layout.tsx` 首行）。
