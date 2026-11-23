---
status: accepted
date: 2026-11-01
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0232. 产品定位：Personal Trading Agent，聊天是主入口

Date: 2026-11-01

## Status

Accepted（2026-11-01，大佬拍板）。

不取代任何 ADR。三端「聊天优先」在导航层已经定过：web / 桌面以 Bot 为登录后首页、一级导航第一项（[ADR-0199](./0199-web-information-architecture-collapsible-sidebar-and-bot-dock.md) §2，落地时机见 [ADR-0214](./0214-web-design-restoration-nav-single-source-route-consolidation.md) §3）；mobile 以 Bot 为底部第一个 tab 和默认落点（SIGLA-1654）；交易页下单栏的 Bot tab 是辅助入口（[ADR-0201](./0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app.md)）。本 ADR 把这些导航决定提升为产品定位，并替换仓库对外、对 agent 的自我描述。

## 背景

仓库一直自称「`app.hyperliquid.xyz` 的第三方客户端」（README、AGENTS.md、CONTEXT.md「设计意图」、mobile 偏好页页脚），对外标语是「Trade everything. One terminal.」（landing）。这两种说法都在讲「换一个界面交易 HL」。

产品已经不是这个形态了：

- Bot 三端都有，是产品核心（[ADR-0197](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md)），能下单（[ADR-0218](./0218-bot-write-action-pipeline.md)），有 Routine 定时执行。
- 策略脚本、回测、模拟账本独立成 `strategy`（[ADR-0224](./0224-trading-strategy-independent-of-bot-routine-boundary.md) / [ADR-0227](./0227-strategy-runtime-on-cloudflare-dynamic-workers.md)）。
- 手机就是签名器：内置钱包密钥在原生 vault（[ADR-0177](./0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)），web / 桌面只能扫码配对登录（[ADR-0202](./0202-web-desktop-login-sigla-app-pairing-only.md)），手机代签请求（[ADR-0207](./0207-paired-phone-signer-and-phone-sign-requests.md)）。

旧说法让新功能的取舍没有依据：agent 会把「和官方前端一致」当成最高目标，产品叙事也落在「终端」上。

## 决策

### 1. 定位

- **品类**：Personal Trading Agent。
- **一句话**：跑在 Hyperliquid 上的个人 AI 交易 Agent，钥匙始终在你手里。
- **英文**：Your personal AI trading agent on Hyperliquid. Your keys never leave your hands.

定位只从用户出发，不以竞品为参照来论证。

### 2. 用户角度的三根支柱

| 支柱 | 用户要的 | 产品落点 |
|---|---|---|
| 替你干活 | 不想一直盯盘 | Bot 对话、Routine、策略从回测到实盘 |
| 按你的规则 | Agent 是自己的，不是通用策略 | 交易限额、确认点、超限回手机确认（ADR-0197 / 0218） |
| 钱始终是你的 | 交给 AI 不会丢钱 | 非托管，签名在用户手机上 |

「钥匙在你手里」的作用是让用户放心，不是拿来和别人比的卖点。

### 3. 聊天是主入口，交易终端是底座

- 三端的目标形态都是打开即到 Bot。web / 桌面按 ADR-0199 §2，mobile 按 SIGLA-1654。
- 交易终端（perps / spot / vaults / staking / portfolio）仍按 HL 官方逐项对齐做到一流，供用户自己动手；它不再是产品叙事的主角。
- 新功能先问「用户能不能在对话里完成」。能在对话里完成的，Bot tool 与界面入口一起设计；只做界面、不接 Bot 的，要写明原因。

### 4. 不变的事实

- 技术角色仍是 Hyperliquid Builder：下单带 builder code，协议、撮合、链都在 HL，金融状态的权威源仍是 HL L1（ADR-0083）。这是商业模式和技术事实，不再充当产品定位。
- 只读展示与官方前端逐位一致的要求不变（ADR-0132 / 0134）。代码注释里「我们是第三方客户端」指的是这个技术约束，不需要改。

### 5. 文案

- 面向用户的文案不再出现「third-party client / 第三方客户端」。
- 本 ADR 只换标语：landing 的 SEO title / description、web 全站兜底 title / description、mobile 偏好页页脚。
- landing 正文（hero / manifesto / desk）、逐 locale 位图 OG 图、设计稿镜像 `design/project/mobile-preferences.dc.html`、其余 locale 的翻译归 [SIGLA-1903](https://linear.app/forsigner/issue/SIGLA-1903)。现有版式是围绕「终端」设计的，换文案要连设计一起改。

## Rejected Alternatives

- **保留「HL 第三方客户端」**：说的是实现方式，不是用户得到什么；Bot 和策略在这个说法里没有位置。
- **品类叫 Self-custodial Trading Agent**：把非托管放进品类名，但「self-custodial」对新用户是行话。非托管放在一句话的后半句和第三根支柱里。
- **终端优先、Bot 停靠**：和 ADR-0199 §2、SIGLA-1654 已定的导航矛盾，也和「Agent」的品类名对不上。
