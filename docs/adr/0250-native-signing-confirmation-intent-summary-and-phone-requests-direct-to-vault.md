---
status: accepted
date: 2026-11-07
supersedes: []
amends:
  - 0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing
  - 0207-paired-phone-signer-and-phone-sign-requests
superseded_by: []
amended_by: []
codified_in: []
---

# 0250. 原生签名确认窗：所有请求类型都先显示意图摘要；电脑发来的待签请求直接弹出原生窗

Date: 2026-11-07

## Status

Accepted（大佬 2026-11-07 拍板：「按推荐的来，两个都做」；授权按 UI 最佳实践设计，「不用考虑任何历史设计负担」）。尚未实现。

设计判官：Sigla Design canvas「Wallet & Account」页的 `mobile-sign-confirm.dc.html`，以及它的 8 张薄包装板 `mobile-sign-confirm-*.dc.html`（ADR-0190 / 0191）。

修订 [ADR-0178](./0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md) 决策 1 的「展示规则」：通用样式不再按字段平铺，改为「意图摘要 + 默认折叠的签名详情」。修订 [ADR-0207](./0207-paired-phone-signer-and-phone-sign-requests.md) 决策 2 的手机侧呈现：删掉 RN 预览 sheet。[ADR-0208](./0208-pairing-login-minimal-one-tap-native-confirmation.md) §3 的口径（首屏摘要由 Rust 推出、非签名上下文要标注来源、只有被锁死的字段才能折叠）推广到所有请求类型。

## Context

金库原生确认窗（`ios/SigningConfirmationWindow.swift`、`android/.../SigningConfirmationActivity.kt`）是本地钱包唯一执行 master 签名的地方。它有三种样式：配对登录、Bot 授权、通用。前两种已经按「摘要 + 签名详情」设计过（ADR-0208）。通用样式承载 SIWE 登录和其余全部 HL user-signed action / EVM 交易，渲染方式是按 Rust preview 字段原样平铺：标题统一为「Review signature request」，Nonce、Request ID、ISO 时间这类原始字段与金额、收款地址同级展示，按钮左右并排。这一样式没有经过设计，用户看不出「这次签名会发生什么」，真正需要核对的金额和收款地址也被淹没在原始字段里。

电脑发来的待签请求（ADR-0207 §2）在手机上要经过两层：先弹 RN `SignRequestSheet` 预览，点击后才弹原生窗。用户要在两层看到同样的内容，点两次。RN 层还处在 ADR-0178 的威胁面里：JS 能渲染任意内容，它的预览没有安全价值。配对登录已经按 ADR-0208 合成「推送后直弹原生窗、点一次」。

## Decision

### 1. 统一版式（通用样式取代字段平铺）

从上到下依次是：

1. 金库标识（「Sigla Key Vault」）和本批剩余有效时间。
2. 意图区：图标；问句标题，为编译期固定文案（例如「Withdraw USDC?」）；主数额；资金流向（例如「Hyperliquid → Arbitrum」）。
3. 发起方卡：只有电脑发来的请求才显示，标注「Reported by the computer」。
4. 目的地址卡：全长显示，按 4 位分组，首组和末组加重。
5. 事实行：费用、到账额、新账户模式等。
6. 能做什么、不能做什么、有效期限三类行。
7. 警示。
8. 批次步骤，例如「2 signatures · one Face ID」。
9. 「Signature details」：默认折叠，按步骤分组，可展开查看全量原文。

按钮：主操作全宽在上，Cancel 用 ghost 样式在下。配对登录板同步改成这个布局。约 1 s 的防误触等待（ADR-0178 决策 1）在按钮底部用进度条表示。点击主按钮即发起 Face ID；认证进行中 Cancel 置灰。

### 2. 折叠规则

一个字段只有在被 Rust 策略锁死时才能只放进详情，否则必须出现在首屏。

- 可以只进详情：SIWE 的 domain / URI / chainId / version / statement（`policy/siwe.rs` 按规范原文逐字节比对）、builder 地址与费率、agent 名称格式、nonce、gas 三项的原始 wei 值。
- 必须在首屏：金额、收款方、validator、`LinkStakingUser` 的对端账户、外部 agent 地址、EVM 交易的最大网络费。

### 3. 风险分三档，由 Rust 判定

| 档 | 类型 | 呈现 |
|---|---|---|
| 低 | SIWE 登录、本机开启交易、Perps↔Spot 划转、转到自己的 HyperEVM 地址、入金、staking 存取、委托、账户模式、Bot 开关、续期 | 中性图标，accent 主按钮 |
| 资金离开账户 | Withdraw、SpotSend / SendAsset 到他人地址 | 目的地址卡 +「不可撤回」warning 警示 |
| 授权他人或不可撤销 | 外部设备 agent、`LinkStakingUser`、移除 key | 红色图标底、目的地址卡描红、short 警示，danger 主按钮 |

### 4. 摘要由 Rust 产出

`SigningPreview` 新增结构化摘要 `PreviewSummary`，包含意图类型、人类可读金额与单位、流向两端、目的地址、风险档、批次步骤标题。金额从原始单位换算成人类可读数值（6 位小数的 USDC base units、HYPE wei 等）只在 Rust 里做，原生端不做任何金融算术。原生端按意图类型查编译期文案拼版式，**不做字符串插值**（ADR-0178 决策 7 不变）：标题是固定文案，金额和地址各自是独立 label。文案目录新增意图标题、CTA、scope 行与警示，16 个 locale 一起补齐；`tests/native_strings.rs` 的双向对拍扩展到意图目录。

### 5. 电脑发来的待签请求直接弹出原生窗

推送点开、前台实时通道收到、或在收件箱点开时，都直接调 `confirmAndSign`，一次点击加 Face ID。电脑名、位置和网络是 server 提供的非签名上下文，由 JS 传入原生窗，标注「Reported by the computer」，Rust 不为其背书，也不与签名内容混排（沿用 ADR-0208 §3）。原生窗上的 Cancel 等于拒绝：JS 收到 `userCanceled` 后上报 reject，电脑端显示「已在手机上拒绝」。

删除 `SignRequestSheet` 及其 `HlSignRequestSheet` / `SummaryRows`、`BotDelegationSignRequest`；`RequestedBy` 的内容移到原生窗。收件箱 `SignRequestsScreen` 保留，作为兜底列表，点击一行直接弹原生窗。canvas 上的 `mobile-devices-sheet-sign-request` 板随实现票删除。

## Considered Options

- **只做视觉微调**（改字号、留白，保留字段平铺）：拒绝。问题在信息层级，不在样式：金额和收款地址与 Nonce 同级，用户无从判断该核对什么。
- **摘要由 JS 算好后传给原生**：拒绝。被攻破的 JS 可以展示 A、签 B，正是 ADR-0178 L-1 要关掉的口子。
- **保留 RN 预览 sheet，只改原生窗**：拒绝。两次点击、两份同样的内容；RN 层不在安全边界内，多一层只是重复。ADR-0208 已在配对登录上验证过一次点击的形状。
- **标题插值（例如「Withdraw 500 USDC?」）**：拒绝。原生文案插值会让文案目录可以被参数塑形，ADR-0178 决策 7 明确禁止。

## Consequences

- 金库 Rust、iOS、Android 三端都要改，加上文案目录与 16 个 locale；审计包要同步更新：known limitations 补「摘要由 Rust 推出」，策略向量补意图类型。
- 首屏只剩真正要核对的内容；原始字段仍可全量展开，「所见即所签」的承诺不变。
- 电脑请求从两层两次点击收成一层一次点击；收件箱仍可兜底。
- 签名活路径仍须 iOS 与 Android 真机 testnet 全量跑通后才能上生产（CLAUDE.md 现状约束、SIGLA-1506）。
