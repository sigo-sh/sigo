---
status: accepted
date: 2026-11-02
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0234. 设置是壳层装配，不开 context

Date: 2026-11-02

## Status

Accepted（2026-11-02，大佬拍板）。

不取代任何 ADR。承接 [ADR-0232](./0232-product-positioning-personal-trading-agent-chat-first.md)（定位：用户设定规则、Agent 替你干活）与 [ADR-0109](./0109-trade-settings-platform-storage-seam.md)（偏好规则归包、壳注入存储）。

## 背景

设置散在各处：web 只有一个 `/settings`（网络、钱包、builder fee、Devices 入口），模型 key 与 Bot profile 在 `bot_.settings`，设备在 `/devices`；mobile 有一张分组的 Settings 屏，但 Bot 设置只能从 Bot 列表头像进。Agent 成为主入口后，「按你的规则」这一支柱需要一个固定、可找到的家，用户才找得到并相信自己的规则。

## 决策

### 1. 设置是产品层的统一入口，不是 bounded context

- **不新建 `settings` context，也不新建 `packages/settings`。** 设置没有自己的领域不变量；每一项的状态与规则仍归原 context：账户 / 设备归 `account`，模型 key 与 Routine 默认值归 `bot`，交易偏好归 `@sigla/trade-settings`，网络归 `shared-kernel`，数字格式 / 主题 / 语言归各壳的偏好 seam。
- 设置页是**页面装配**，落在 `apps/web/src/pages/settings/` 与 `apps/mobile/src/screens/`（落点判据：JSX 渲染器、页面装配、路由 → `apps/*/src`）。它只订阅各 context 包根导出的 hook，不持有状态、不转存。
- 理由：「settings」若成为 context，会变成所有配置的收容所，每个 context 的偏好都要往里塞，跨 context 依赖反转成上帝模块（同 ADR 禁止的 Market Data 上帝 context）。

### 2. 信息架构

两壳同一套分组，呈现不同：web / 桌面左栏加右栏（带搜索），mobile 分组列表下钻（沿用现有 `MobileSettingsGroup`）。

| 分组 | 内容（第一版只归拢现有项） |
|---|---|
| Account | 钱包、账户模式、资料、Devices、安全与隐私（交易 key、待签请求、隐藏余额、App lock） |
| App | 主题、涨跌色、语言、数字格式、通知 |
| Agent | 模型 key、Profile、用量（现 Bot settings） |
| Trading | 确认下单、builder fee、网络 |

### 3. 入口

- 账户菜单 Settings（web / 桌面）与 mobile 现有入口。
- **Agent 深链**：对话里 Agent 提到某项设置时，可跳到该项（`/settings/<分组>/<项>` 形态，具体路径在实现票里定）。这是「聊天是主入口」在设置上的落点。

### 4. 范围与后置

- **第一版只做归拢**：现有设置重组进统一入口，不新增功能。
- **Agent 权限边界**（自动执行档、限额、Routine 默认值、确认闸）后置，单独设计：它碰 ADR-0197 / 0218 / 0232 的确认闸，影响面大，要先 grilling 再画稿。

### 5. 不抄的

Computer control、Git access、Sync、导航菜单自定义，不进设置。

## Consequences

- 加一个设置项 = 在拥有它的 context 暴露 hook，再在两壳设置页挂一行；不动 `contexts/*` 的依赖图。
- web 的 `bot_.settings` 保持独立路由（页内内容不变），设置里是入口行，不内嵌；Devices 内嵌设置页（`/settings/devices`），独立 `/devices` 路由已删（SIGLA-1919）。
- 设计稿：`web-settings.dc.html`（新增）、`mobile-preferences.dc.html`（加 Agent 组）。
