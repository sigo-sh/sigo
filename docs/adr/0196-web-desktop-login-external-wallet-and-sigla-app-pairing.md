---
status: accepted
date: 2026-10-26
supersedes: []
amends:
  - 0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors
  - 0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer
  - 0189-mobile-user-foundation-stable-identity-and-social-profile
superseded_by: []
amended_by:
  - 0202-web-desktop-login-sigla-app-pairing-only
  - 0208-pairing-login-minimal-one-tap-native-confirmation
codified_in: []
---

# 0196. Web / 桌面登录：外部钱包 + Sigla App 扫码配对，按设备签发会话

Date: 2026-10-26

## Status

Accepted（桌面端设计会话，大佬授权按最佳实践决策）。尚未实现；实现前须完成「Spike」节三项。完整需求与时序见 Claude Docs「Sigla Web 与桌面端登录方案需求」。

§3 的两位数字匹配被 [ADR-0208](./0208-pairing-login-minimal-one-tap-native-confirmation.md) 删除。

> **2026-10-27 修订**：§1 的「外部钱包」登录方式及 §2 的外部钱包分支 **Superseded by [ADR-0202](./0202-web-desktop-login-sigla-app-pairing-only.md)**——Web / 桌面只用 Sigla App 扫码登录。其余部分不变。

本文：

- **部分 supersede** [ADR-0092](./0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors.md) D1：Web 删除 Privy 邮箱腿，只留外部钱包腿。
- **部分 supersede** [ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md)「外部钱包不额外签 SIWE」：外部钱包连上后签 SIWE 换 users 会话。
- **部分 supersede** [ADR-0189](./0189-mobile-user-foundation-stable-identity-and-social-profile.md)「不更改 Web 登录」：Web / 桌面接入同一套 users 会话。ADR-0189 的身份模型（一地址一用户、会话不授权交易）不变。
- [ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md) 不变：agent 授权以 HL L1 链上为准，`apps/server` 不是金融状态权威。

## Context

Mobile 已收成纯自托管内置钱包（ADR-0177 / ADR-0182），Web 仍是 Privy 邮箱 + 外部钱包。结果三端身份分裂：Web 邮箱用户的钱包在 Privy，到 mobile 只能导出私钥再导入。

浏览器没有原生侧，WebCrypto 不支持 secp256k1，私钥进 JS 就违背 ADR-0177 约束 1，所以 Web 不做内置钱包。手机作为身份根授权 Web / 桌面（像微信手机端与电脑端），助记词不离开手机。

## Decision

### 1. 登录方式只有两种

| 方式 | master 在哪 | agent | users 会话 |
|---|---|---|---|
| 用 Sigla App 扫码 | 手机金库 | Web 本地生成，手机签 `approveAgent` | 手机为本设备签 SIWE |
| 外部钱包 | 扩展 / WalletConnect / Ledger | Web 本地生成，钱包签 `approveAgent` | 钱包连上后签 SIWE |

Privy 邮箱腿删除。无钱包也无 App 的新用户，登录面给「下载 Sigla App」二维码。

### 2. 一台设备 = 一个 users 会话 + 一个 named agent

- 会话由 master 签 SIWE 产生，扫码腿与 `approveAgent` 走 ADR-0178 原子批签：同一原生确认面、一次 user presence。不做「手机会话直接授权新会话」——那会让被盗 token 无限复制会话。
- 每台设备签发自己的新会话，不复制手机 token；会话带 `client: mobile | web | desktop` 与设备名。权限按 `client` 分级见 [ADR-0197](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md)。
- agent 每次登录生成新 key，独立 agent 名称，`valid_until` = 会话到期（默认 30 天）。就绪判据以链上 `extraAgents` 按 `validUntil > now` 过滤为准。
- 踢下线 = 服务端立即撤销会话 + 同名 `approveAgent` 顶到无人持有的随机地址（HL 无显式 remove agent）。
- 零资产地址的 `approveAgent` 会被拒：未入金账户扫码只带会话，入金后再开启交易。

**2026-10-28 Web 退出补充（路线图访谈 Q5 已确认）**：允许本机先退出并清理凭据，同时发起手机撤销请求。手机离线、拒签或超时时保留“交易授权待撤销”，不能宣称设备已完整移除。App 后续读取撤销待办，并通过已有待签收件箱与通知方向提醒用户；实际撤销仍需主钱包原生确认，手机上线不自动签名。短期签名请求过期不结束撤销事项，重新处理需使用有效的新请求，并只针对原来的授权。具体持久状态、通知契约及发起 Web 会话结束后的鉴权需补入技术方案；本补充不表示能力已实现。详见[路线图退出流程](../api/user-foundation/roadmap.md#web-退出与手机后续处理)。

### 3. 扫码配对防 QRLJacking

- 二维码只含 `pairingId`（2 分钟、一次性）；设备信息、SIWE challenge、agent 地址由手机向服务端取。
- 手机确认面显示请求方设备类型、浏览器 / 系统、IP 归属地、发起时间，并做两位数字匹配，选错即作废。
- 确认面文案讲清范围：「授权 <设备> 登录并交易 · 不能提现或转账 · 到期 <日期>」。
- `siweLogin` 仍只放行规范登录原文（SIGLA-1630），不开放通用 `personal_sign`。

### 4. Mobile 不兼做 WalletConnect 钱包

配对自建、只服务 Sigla。ADR-0182 刚删了 Reown；SIWE + 设备会话不在 WalletConnect 模型内。

## Spike（实现前必做）

- HL named agent 数量上限（文档未写明），决定可同时登录几台设备。
- `approveAgent` 的 `valid_until` 上限与到期清理时序。
- 同一确认面内同签两步在 iOS / Android 真机的行为；Android `siweLogin` 尚未开放。

## Rejected Alternatives

- **Web 内置钱包**：私钥必然进 JS，XSS / 扩展 / 供应链攻击面大，助记词多一份弱副本。
- **保留 Privy 邮箱**：维持三端身份分裂，邮箱用户到 mobile 只能导私钥。
- **复制手机会话 token 给 Web**：不能逐台撤销，Web 泄露连带手机。
- **手机会话直接授权新会话（无 master 签名）**：只省一次 Face ID，却让被盗会话可无限繁殖。
