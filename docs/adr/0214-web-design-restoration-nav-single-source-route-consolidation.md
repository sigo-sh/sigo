---
status: accepted
date: 2026-10-30
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0214. Web / 桌面照稿还原：导航单一来源、窄屏抽屉、旧路由收编、Bot 入口随 Bot 上线

Date: 2026-10-30

## Status

Accepted（grilling 会话，大佬授权「不考虑历史负担，不留技术债，按最佳实践都你帮我决策」）。设计稿为 Sigla Design canvas 的 Desktop 页，canvas version `1793323322-1414`。尚未实现。

补充 [ADR-0199](./0199-web-information-architecture-collapsible-sidebar-and-bot-dock.md) / [ADR-0200](./0200-web-sidebar-global-collapse-state-and-rail-tooltips.md) / [ADR-0201](./0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app.md) 没有覆盖的落地边界；三者的决策不变。

## Context

- 0199–0201 只裁了 ≥ 1280 桌面宽度的形态；`apps/web` 仍是响应式站点，窄屏现由顶部 `Header` + `MobileNavSheet` 承载导航。若宽屏换左栏、窄屏留旧导航，就是两套导航各维护一份入口清单。
- 0199 §2 把 Vaults / Staking 收进 Earn、Outcomes 收进 Markets；Markets 稿的 Funding 视图又覆盖了独立的 `funding-comparison` 页。旧顶层路由的去留没有裁定。
- web 上 Bot 尚未实现（Bot 首页、线程、下单栏 Bot tab 均为新功能）。0199 把 Bot 定为登录后首页、一级导航第一项。

## Decision

### 1. 导航单一来源，一个 Sidebar 三种形态

- 一级导航与账户菜单项由一份导航模型声明，`Sidebar` 按视口渲染三种形态：
  - **≥ 1280**：展开 248 / 图标栏 64，收起状态全局唯一（ADR-0200）。
  - **1024–1279**：强制图标栏，不可展开（展开后内容区不足以放交易三栏）。
  - **< 1024**：off-canvas 抽屉，内容与展开态相同。
- 删除顶部 `Header` 与 `MobileNavSheet`，不保留第二套导航。

### 2. 旧顶层列表路由删除，旧 URL 永久重定向

| 旧路由 | 去向 |
|---|---|
| `/vaults` | Earn · Vaults tab |
| `/staking` | Earn · Staking tab |
| `/outcomes` | Markets · Outcomes 分类 |
| `/funding-comparison` | Markets · Funding 视图 |

- 详情与子页保留原路径：`vaults/$vaultAddress`、`staking_.*`、`outcomes_.$slug`。
- Referrals / Settings / Devices / Fees / 主题 / 登出收进账户菜单，路由保留；testnet 的 Faucet 入口进账户菜单。
- `prediction*` 不进导航、路由不动；Polymarket 的移除另行决策。

### 3. Bot 入口随 Bot 上线，之前不渲染

- Sidebar 的 Bot 一级项与 Bots 分区、下单栏 `Bot` tab、⌘J 都归「Web Bot」实现；在那之前不渲染，不放 coming soon 占位。
- Bot 上线前登录后首页为 Trade；Bot 上线时改为 Bot（ADR-0199 §2）。
- 下单栏先按 tab 头结构实现（仅 `Order` 一项），Bot 上线只加一项 tab，不改布局。

## Rejected Alternatives

- **窄屏保留 `Header` + `MobileNavSheet`**：两套导航各持一份入口清单，加删入口要改两处，必然漂移。
- **旧列表页保留为独立路由**：与新 IA 的 tab 页重复一份 UI；外链靠重定向即可保住。
- **Bot 入口先放 coming soon**：占位要等 Bot 上线再拆，是可预见的技术债；隐藏没有成本。
