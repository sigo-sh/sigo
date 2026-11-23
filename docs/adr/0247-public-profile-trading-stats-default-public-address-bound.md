---
status: accepted
date: 2026-11-07
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0247. 个人主页公开交易表现：默认公开，地址与数据同进同退

Date: 2026-11-07

## Status

Accepted（2026-11-07，大佬授权「按最佳实践都你帮我决策」后由设计会话拍板）。设计稿：canvas version `1794038247-d04d` 的 `mobile-profile*` / `web-profile*` / `mobile-profile-edit`。术语见 `contexts/users/CONTEXT.md`「个人主页」「公开交易表现」。

## Context

个人主页（[ADR-0189](./0189-mobile-user-foundation-stable-identity-and-social-profile.md) 定义的 Public Profile）要加交易表现：账户总值、PnL 曲线、未平仓 / 已平仓。数据来自 HL，HL 上任何地址的仓位、成交、portfolio 都能公开查询。所以主页一旦展示交易表现，实际上就公开了「这个 Sigla 用户名 = 这个钱包地址」，这一层关联才是真正的隐私泄露点，数字本身不是。

`user_settings.show_trading_stats`（默认 1）在 USER_DB 0001 里早已预留，但还没有消费方。

可选方案：

1. 默认公开 / 默认隐藏；
2. 一个开关 / 拆成细项（只公开 PnL、只公开持仓……）；
3. 地址随数据一起公开 / 只给数据、隐藏地址。

## Decision

1. **一个开关**：`show_trading_stats` 是唯一的隐私杠杆，不拆细项。
2. **地址与交易表现同进同退**：开关开着，主页显示地址（可复制）和全部交易表现；关了，两样都不出。只给数据、隐藏地址是假隐私，因为数据能反查出地址。
3. **服务端把关**：开关关闭时，公开资料接口**不返回地址**，不靠客户端隐藏。交易表现由客户端拿地址直读 HL，server 永远不是金融状态权威（ADR-0083）。
4. **默认公开，起名时当场告知**：取用户名那一步就把开关和后果（「公开后钱包地址也会被看到」）摆出来，Edit profile 里随时可改。本人看自己的主页恒能看到数据，未公开时标「仅你可见」。

## Consequences

- 不可逆：地址一旦被看到、被别人记下，事后关掉开关也收不回来。所以告知必须放在开关**生效之前**（取名步骤），不能只放在设置深处。
- 产品定位（个人 AI 交易 Agent）是社交可见的交易，默认公开让关注、问 Bot 分析别人这类功能一上线就有数据可用；代价是隐私敏感用户要自己去关。
- 以后要拆细项（比如只公开收益率），需要新写一篇 ADR 推翻决策 1。
