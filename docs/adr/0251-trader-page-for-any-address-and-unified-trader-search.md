---
status: accepted
date: 2026-11-07
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0284-public-group-discovery-market-embedded-preview-directory-and-unified-search
codified_in: []
---

# 0251. 任意地址都有交易员页；找人并入统一搜索

Date: 2026-11-07

## Status

Accepted（2026-11-07 设计会话，大佬授权「不考虑历史负担、按产品定位都你帮我决策」）。术语见 `contexts/users/CONTEXT.md`「交易员页」「收藏交易员」「可被发现」。

## Context

个人主页（[ADR-0189](./0189-mobile-user-foundation-stable-identity-and-social-profile.md)）只挂在已命名的 Sigla 用户上，找人的唯一入口是设置深处的 Find User：要输入精确的用户名，而且只在 iOS testnet 开放。可 Sigla 定位为个人 AI 交易 Agent（ADR-0232），用户想看的是「这个人怎么交易」：Leaderboard 上的地址、成交对手、vault leader 绝大多数不是 Sigla 用户，现在一个都点不进去。

[ADR-0247](./0247-public-profile-trading-stats-default-public-address-bound.md) 已经认定：HL 地址的交易数据本身是公开的，真正的隐私是「用户名 = 地址」这层关联。

## Decision

1. **任意 HL 地址都有交易员页。** 页面数据由客户端直读 HL；server 只回答「这个地址可以显示成谁」。
2. **一个交易员只有一个页面，有两种 URL。** `/users/<userId>` 以身份为先；`/traders/<address>` 以地址为先。若该地址属于公开交易表现的用户，`/traders/<address>` 重定向到 `/users/<userId>`；若属于未公开的用户，只显示成匿名地址。地址 → 用户的反查**只在 server 做**，而且仅在 `show_trading_stats = 1` 时返回身份，否则返回「无身份」，与「不是 Sigla 用户」无法区分。
3. **找人并入统一搜索**（mobile 是 [ADR-0248](./0248-mobile-search-as-native-search-tab.md) 的搜索 tab，web / 桌面是 ⌘K），删除 Find User 页。按输入解析意图：`@` 开头只搜人；完整的 `0x` 地址给一条直达结果；普通文本先出 Markets，再出 Traders。可搜字段：用户名、昵称的前缀，以及 Leaderboard displayName；不支持地址片段。
4. **交易员搜索由 `apps/server` 聚合。** server 缓存 Leaderboard，与 Sigla 用户合并；`discoverable` 和公开交易表现的过滤只在这一处执行。金额类字段不由 server 提供（ADR-0083）。
5. **两个隐私开关相互独立。** `discoverable` 决定是否出现在搜索和推荐里；`show_trading_stats` 决定「身份 ↔ 地址」能否被关联。
6. **对没有 Sigla 身份的地址可以「收藏交易员」**（逐项收藏，对方不可见）；关注只用于 Sigla 用户之间。
7. **Bot 是发现入口之一。** Bot 新增只读的 Leaderboard 工具，回答以交易员卡片呈现；`trader` 附件的 `userId` 改为可选，任何交易员页都能「问 Bot」。

## Considered Options

- 只给 Sigla 用户主页（现状）：Leaderboard 和成交里的人全都点不进去，发现链断掉。
- 交易员页和个人主页做成两套页面：同一个人会出现两张脸，关注、问 Bot 等动作要各做一遍。
- 由客户端分别搜索再合并：每次都要拉几万行 Leaderboard；隐私过滤要在两个壳里各写一遍，漏一处就会泄露关联。

## Consequences

- 不可逆的部分：交易员页一旦能被搜到、被分享，「地址有页面」就成了用户预期，以后收回等于删功能。
- server 多出一个公开读的聚合面（交易员搜索 + 地址身份反查），需要限流防止被用来批量扫描「地址 → 用户」：反查只接受完整地址，不支持模糊匹配。
- 不登录也能看的交易员页不依赖社交后端，可以先于身份层对 mainnet / Android 开放。
