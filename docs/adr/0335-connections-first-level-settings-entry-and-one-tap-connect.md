---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0295-connections-page-owner-hub-and-per-shell-auth-handoff
superseded_by: []
amended_by: []
codified_in:
  - contexts/bot/CONTEXT.md
---

# 0335. 「连接」页对外改名 Connectors 并做成设置页的一级入口，连接改为一键：所有 bot 默认只读，新账号用默认别名自动确认

Date: 2026-11-18

## Status

Accepted（2026-11-18，大佬拍板：「connector 在设置页的一级入口，类似 grok bot，UI 和交互别搞那么复杂」；连接流程选「直接授权，默认全 bot 只读」，UI 直接用现有组件写、不先出设计稿）。

修订 `0295-connections-page-owner-hub-and-per-shell-auth-handoff` 的 §2（入口）、§3（连接页结构）、§5（新建连接流程）。授予模型（按 bot × 连接 `off | read | write`，`0290-connector-effect-class-grant-and-external-write-approval`）、授权交接按端分、完成码绑发起端（`0302-connection-authorization-bound-to-initiating-client-via-completion-code`）都不变。

## 背景

对照 Grok Bot 的 connector 界面（设置页一级「连接应用」→ 扁平列表，每行一个「连接」按钮 → 点了直接走授权），我们的连接流程步骤多：

- mobile 的入口藏在 设置 → Bot → Bot 设置 → Connections，设置根页上看不到；Bot 行副标题「models, usage, trading」也没提连接。web 设置页 Bot 组里已经有 Connections 行。
- 新建连接要过三屏：连接页点 Connect → 连接前说明 +「Give access to」bot 勾选 →「Continue to <Provider>」授权 → 新账号回来还要确认外部账号与别名，确认后才落成。
- 连接页分 Needs attention / Connected / Add 三段，Connected 每组末尾还有「Add another account」。

## 决定

### 1. 入口

- **入口只留设置页一处**：mobile 设置根页在 Bot 行下面加一级「Connectors」行，进 `/bot-connections`，有连接要重新授权时带红点；web 设置页 Bot 组里已有的那一行保留。
- 删掉 Bot 设置里的重复入口：mobile `bot-settings` 的 Connections 行、web `/bot/settings` 的 Connections 小节。两处与设置页入口进的是同一页，并存会让人以为是两套东西。web 连接页的返回链接改回设置页。
- Bot 详情（mobile）与聊天侧栏 BotInspector（web）的「Connections」小节保留：它列的是这个 bot 能用哪些连接、各开到哪一级，是按 bot 的视角，不是第二个入口；小节里的「Manage connectors」进同一页。

### 2. 连接页结构

- 只剩两段：**Connected**（HL 恒第一）与 **Add**（没连过的官方目录 connector + 自加 MCP）。
- 不再单列 Needs attention 段：要重新授权的连接就在 Connected 里那一行带红点（mobile）/ 徽标（web），文案「Reconnect needed」。设置根页的红点和 web 设置页入口的徽标负责提示。
- 「Add another account」从列表挪到连接详情的 Details 里；到上限时 web 写明上限，mobile 不显示这一行。
- 按 bot 授予、改名、断开、读取记录都留在连接详情，不改。

### 3. 一键连接

- Add 行的 Connect 当场开授权：web 在点击的同步段里开弹窗，桌面开系统浏览器，mobile 开系统认证会话。不再出连接前说明页，也不再勾选 bot。
- **所有 bot 默认 Read**。要写权限时，在聊天里用已有的开写授予卡就地补授权（`0290` §4），或在连接详情里按 bot 调。Telegram（`link`）的绑定对话框 / 屏同样去掉勾选，所有 bot 默认 Read。
- **新外部账号拿到完成码即用服务端默认别名确认**，不出账号与别名确认步。服务端的默认别名本来就避开了同 connector 已有的别名。理由：`0302` 的安全性来自完成码只经发起端自己的通道到达，「人点确认」不防它要防的攻击（`0302` Considered Options 第一条已否决「只做发起端确认邮箱」）。所以去掉这一步不降低安全性。改名在连接详情里做。
- 兜底：自动确认被拒的原因是别名（理论上不会发生）时，回到原来的确认步让所有者改；其余失败显示失败原因并可重试。
- 实现：`useConnectConnector` 加 `autoConfirm` 选项，只作用于新建连接；重新授权、开写补授权、自加 MCP 的行为不变。
- 成功后 web 关对话框并跳到新连接的详情；mobile 留在连接页提示「<Title> connected」，该 connector 挪进 Connected。

### 4. 对外叫 Connectors（连接器）

- 页面标题、设置入口、各处「去那里看」的文案（如「Check it in Connectors」、「Manage connectors」），以及模型被告知的去处，统一叫 **Connectors**；zh-CN「连接器」，zh-TW「連接器」。
- 理由：这一页同时放已连上的账号与还没连的服务，用户的心智是「接入什么服务」；Claude、ChatGPT 都叫 Connectors。
- 只改对外文案。领域里 connector（服务类型）与 connection（某个已连账号）的区分不变，路由、testID、代码命名不改。页内的 Connected / Add 分段、连接详情、bot 资料里列这个 bot 能用哪些连接的「Connections」小节，说的是连接实例，保持原名。

## 考虑过的方案

- **在聊天里加按会话的 connector 开关（Grok 有）**：不做，`0295` §1 的理由不变。
- **把 Skill 并进同一个「连接应用」中枢（Grok 把插件、技能、App 放在一起）**：不做。Skill 永远不授予能力（`0307-skills-owner-library-on-demand-methods` §1），混在一起会让人误以为装了 skill 就多了权限。
- **中文叫「连接应用」（Grok 的叫法）**：不用。「应用」容易让人以为要装 App，也与英文 Connectors 对不上。
- **保留 bot 勾选，挪进底部 sheet**：大佬选了直接授权。多 bot 的所有者想让某个 bot 看不到某个连接时，连上之后到连接详情把它设成 Off；连接刚建好、bot 还没读过它时就设，没有内容泄露窗口。

## 后果

- 连接一个官方 connector 从三屏、四次点击减到一次点击 + 对方授权页。
- 新连接默认对所有 bot 可读；多 bot 所有者需要事后在连接详情里收紧。
- 列表行没有图标与一句话说明（catalog 不带这两个字段），要像 Grok 那样带品牌图标与描述，另开票加 catalog 字段与资源。
- web e2e `bot-connect-calendar` 改为一键连接：不读账号、自动确认。
