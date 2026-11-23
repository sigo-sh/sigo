---
status: accepted
date: 2026-11-14
supersedes: []
amends:
  - 0221-bot-tool-packs-registry-and-deferred-loading
  - 0289-connection-auth-self-built-sealed-in-owner-do
superseded_by: []
amended_by:
  - 0301-defer-cex-exchange-connectors-out-of-v1
  - 0335-connections-first-level-settings-entry-and-one-tap-connect
codified_in: []
---

# 0295. 「连接」页：所有者级中枢 + 连接详情里按 bot 授予；授权交接按端分（mobile 系统认证会话、web 弹窗、桌面系统浏览器），结果只从所有者状态得知

Date: 2026-11-14

## Status

§7「交易所只读 key」一条**部分 Superseded by [ADR-0301](./0301-defer-cex-exchange-connectors-out-of-v1.md)**：交易所 connector 推迟出 v1，该表单不实现。

§5 第 4 步与按端交接表、§6「发起端不解析任何回跳参数」**修订于 [ADR-0302](./0302-connection-authorization-bound-to-initiating-client-via-completion-code.md)**：新外部账号待确认，回跳带完成码（web 经同源「已完成」页广播、mobile 认证会话回跳、桌面深链），确认时出示。

Accepted（[「连接」页与授权流（三端）](https://linear.app/forsigner/issue/SIGLA-2371)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

承接且不再议：[ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md) §4（授权码 + PKCE、共用回调、加密 `state`、回跳 URL 不带凭据）、§7（连接状态与重新授权）、§9（多账号与别名）；[ADR-0290](./0290-connector-effect-class-grant-and-external-write-approval.md) §3（按 bot × 连接授予 `off | read | write` 与确认方式）、§4（开写当端补授权、`propose_connection_grant` 卡）；[ADR-0293](./0293-owner-added-remote-mcp-boundary.md) §1–§4（自加 MCP 的添加、逐 tool 复核、diff 复核、界面只显示 origin）；[ADR-0294](./0294-connector-tool-exposure-fixed-resident-budget-and-namespaced-search.md) §8（每个 connector ≤ 5 个连接、改别名的影响）。

**修订** [ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md) §4 第 4 步：回调结束后跳到哪里，按发起授权的端决定（§5）。

**取代** bot 详情里的「Venues」开关（web `BotInspector`、mobile `BotDetailScreen`；ADR-0290 已在语义上取代 ADR-0221 §4，本 ADR 定界面落点）。

原型（throwaway，三个 web 结构变体 + mobile 屏 + 三端授权流与聊天卡）：https://claude.ai/artifact/TfaLJwwk3oKDeZPaRjK32A ；源文件在本地分支 `prototype/connections-page`（未推送）。

## Context

前面几张票定了连接是什么、凭据怎么存、授予有几档、自加 MCP 有哪些界面，但没定这些东西在三端放在哪、怎么排、授权怎么从客户端交给浏览器再拿回结果。

现状（2026-11-14）：

- Web 有两处设置：账户级 `/settings/$section`（`agent` 组里的行都链到 bot 设置）和所有者级 `/bot/settings`（委托、交易策略、模型、用量、电脑等分节纵向堆叠）。每个 bot 的设置在聊天页右侧的 `BotInspector`，HL 的「Venues」开关在这里。
- Mobile：全局设置 → `Bot` → `bot-settings` 列表（交易、模型、资料、电脑）；每个 bot 的「Venues」开关在 `BotDetailScreen`。
- 桌面直接加载 web 渲染产物；main 进程把所有新窗口与外链交给 `shell.openExternal`，已注册 `sigla://`（testnet `sigla-testnet://`），深链白名单只放公开浏览路由。
- 三端都还没有任何 OAuth 交接代码。

竞品（[SIGLA-2362 调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md) 与本票补查）：

- Claude、ChatGPT、Grok、Perplexity、Copilot 都把「目录 + 已连接」放在设置里同一页，聊天里再加一个按会话 / 按消息开关的「+」菜单。
- 多账号：ChatGPT 在 connector 下列「Connected accounts」，每个账号一个菜单；Zapier 的标签默认取用户名或邮箱，可改名。
- 失效：Zapier、ChatGPT 在设置里显示「Expired / Reconnect」；聊天里就地「重新授权」的卡片没有一家写进文档，社区报告 ChatGPT 在 token 过期时卡在「talking to connector」。
- 权限：Claude 按 tool 设 Always allow / Needs approval / Blocked；ChatGPT 按 app 四档。
- 交接：Claude 桌面在系统浏览器里完成授权，回调落在云端，再用 `claude://` 深链回到应用；RFC 8252 要求原生应用用系统浏览器或 `ASWebAuthenticationSession`，不用内嵌 WebView。
- 自加 MCP：Claude 添加后不可编辑认证，只能删了重加；ChatGPT 添加后扫描 tool，企业版新 tool 默认关、变更按 diff 重批。

## Decision

### 1. 一个所有者级「连接」页，连接详情里按 bot 授予

原型比了三种结构：A 所有者中枢 + 连接详情；B 连接 × bot 的矩阵；C 只在每个 bot 的设置里管。选 **A**。

- 连接属于所有者（凭据在所有者 DO，ADR-0289 §3），同一个账号被几个 bot 共用。只有在连接这一侧才能一眼看到「断开它会影响谁」。
- 授予的单位是（bot, 连接），编辑入口放在**连接详情**里，一个 bot 一行。
- 每个 bot 的设置里有一个只读汇总的「Connections」小节，取代「Venues」开关：列出该 bot 能看到的连接与级别，点一行就地改级别（与连接详情是同一个控件、同一份数据），另有「Manage connections」进连接页。
- B 否决：bot 多于三四个时放不下，格子里也放不下确认方式、状态与重新授权；mobile 上反正要退化成 A。
- C 否决：一个账号被三个 bot 用，就要在三处改；断开的影响看不到。
- **聊天里不加按会话的 connector 开关**。Sigla 的信任单位是 bot（Routine 无人值守地用同一套授予，ADR-0290 §3），常驻集与延迟加载已经管住上下文（ADR-0294）；再加一层会话开关，就会出现「这个 bot 有权限但这次对话没开」这种所有者和模型都看不见的第三种状态。

### 2. 落点与路由

| 端 | 连接页 | 连接详情 | 其他页 | 入口 |
|---|---|---|---|---|
| Web / 桌面 | `/{locale}/bot/connections`，宽屏左右分栏（列表 + 详情） | 同页右栏；窄屏 `/{locale}/bot/connections/$connectionId` | 自加 MCP 添加、逐 tool 复核、diff 复核用对话框（复核宽屏 `w-dialog` 不够时用整页 `/bot/connections/$connectionId/review`） | `/bot/settings` 加一节入口；账户设置 `agent` 组加一行（同 Models 的 `BotLink`）；`BotInspector` 的 Connections 小节 |
| Mobile | overlay 路由 `bot-connections` | `bot-connection` | `bot-connection-grant`（某 bot 的级别选择）、`bot-mcp-add`、`bot-mcp-review`（复核与 diff 共用） | `bot-settings` 列表加「Connections」行；`BotDetailScreen` 的 Connections 小节 |

桌面不另做界面，与 web 一份代码。

### 3. 连接页的结构

自上而下三段，不做分类与搜索（v1 目录只有个位数，ADR-0291）：

1. **Needs attention**：`needs_reauth`、自加 MCP 待复核、`api_key` 7 天内到期。每行带状态徽标，点开详情首屏就是对应的主操作。没有时整段不显示。
2. **Connected**：按 connector 分组，HL 恒在第一位。同一 connector 只有一个连接时只显示 connector 名与外部账号；有多个时每行写「connector · 别名」与外部账号。每组末尾「Add another account」，到 5 个时禁用并写明「最多 5 个 Google Drive 账号」。
3. **Add**：官方目录里还没连过的 connector，加一行「Custom MCP server」（写明已用 / 上限，例如 `2 of 10`）。**带发布闸的 connector 在闸关时不显示**，不放「即将推出」。

状态徽标用设计系统的语义色：可用不加徽标（列表里），`needs_reauth` 用 `--destructive`「Reconnect needed」，待复核用 `--warning`「Review changes」，即将到期用 `--warning`「Expires in N days」。`authorizing` 草稿不进列表，只是发起那一端的进行中状态。

有需要处理的项时，入口行（`bot-settings` 的 Connections 行、web 设置导航）显示计数徽标。

新所有者只有 HL 一个连接，加上 Add 段，不需要单独的空状态。

### 4. 连接详情

- **头部**：connector 图标与名称、别名、外部账号（邮箱 / workspace 名 / Telegram 用户名 / 自加 MCP 的 origin）、状态。
- **需处理横幅**（仅在需要时）：一句原因 + 主按钮（Reconnect / Review changes / Replace key）。说明别名与 bot 授予会保留。
- **Bot access**：每个 bot 一行。
  - Web：`Off / Read / Write` 分段控件。选 Write 且该 connector 有自有写 tool 时，下面多一行「Own writes: Ask / Auto」，旁边固定一句「Sends to other people always ask.」。connector 没有写 tool 时只给 `Off / Read`；没有自有写 tool 时不显示确认方式。
  - Mobile：一行显示 bot 名与当前级别，点进 `bot-connection-grant`：三个单选项各带一句说明（Off：看不到这个账号；Read：…；Write：…），下面是确认方式两个单选项（Auto 的说明写明「只写进你自己的空间；读过外部内容后会改回询问」）。
  - **降级与确认方式切换立即生效**，乐观更新，失败回滚（沿用 `useOptimisticBotPatch` 的做法）。**升到 Write 不乐观**：服务端判 scope 够就直接生效；不够就在这一端发起增量授权（§5），这一行显示「Waiting for Google…」与取消，回调成功才落为 Write，取消或失败保持原级别（ADR-0290 §4）。连接处于 `needs_reauth` 时不能升级，按钮提示先重新授权。
- **Details**：
  - 别名：就地改名，校验 `[a-z0-9-]{1,32}` 且同 connector 内唯一；说明「bots see the new name from their next message」（改名会改系统提示，ADR-0294 §8）。HL 的别名固定 `hl`，不可改。
  - 已授予的权限：用清单里每个 scope 的人话标签（「Files you pick」「Create files」），不显示原始 scope 字符串。
  - 自加 MCP：「Review tools」进复核页；只显示 origin（ADR-0293 §2）。
  - Disconnect（§8）。
- **HL**：头部写「Trading account · Built-in」；Details 换成 agent wallet 的状态与到期时间，加「Manage delegation」链到现有委托页；没有 Disconnect，页脚一句「Hyperliquid is your trading account and can't be disconnected. Set a bot to Off to hide its trading tools.」。Write 行下的说明换成「Can propose trades. Execution follows this bot's trading policy.」并链到交易策略。HL 没有确认方式选项（ADR-0290 §3）。

### 5. 新建连接与授权交接

**步骤**（三端相同）：

1. 点 Connect（或「Add another account」），弹出连接前的说明：一句话说明只请求只读权限、写权限以后按需再要；下面是「Give access to」bot 勾选列表，**默认全部勾选、级别 Read**（ADR-0290 §3）。主按钮「Continue to <Provider>」。
2. 客户端 `POST /connections/:connectorId/authorize`，带勾选的 bot 与本端类型 `client: mobile | web | desktop`。勾选结果存在所有者 DO 的连接草稿里，回调成功时由 DO 落授予；所以即使授权中途 App 被杀，回来时授予也是对的。返回 `{ draftId, authorizeUrl }`。
3. 按端交接（下表）。
4. 客户端等结果（§6）。成功后弹别名确认：预填默认别名（邮箱 `@` 前部分或 workspace 名，规范化成 `[a-z0-9-]`，同 connector 内重名加 `-2`），所有者可改，直接关掉即用默认值。
5. **同一外部账号再授权**（ADR-0289 §9）：不弹别名，提示「Reconnected <alias>」，原有授予不变，第 1 步的勾选忽略。

**按端交接**：

| | 打开授权页 | 回调之后 | 取消 |
|---|---|---|---|
| Mobile（iOS / Android） | `expo-web-browser` `openAuthSessionAsync(authorizeUrl, "sigla://connections/done")`：iOS 为 `ASWebAuthenticationSession`，Android 为 Custom Tabs；不开 ephemeral（保留浏览器里的 Google 登录） | 共用回调 302 到 `sigla://connections/done`，认证会话自己关闭 | 会话返回 `cancel` / `dismiss` 即删草稿 |
| Web | 点击时**同步** `window.open("about:blank", …, "popup,width=520,height=640")`，拿到 `authorizeUrl` 后再赋 `location`，避开弹窗拦截；拿不到窗口就在原处显示「Open <Provider> sign-in」按钮让所有者再点一次 | 302 到 bot 域名下的静态页 `/connect/done`：写「You can close this window」并 `window.close()` | 轮询 `popup.closed`，关了且没成功即回到空闲 |
| 桌面（Electron） | 渲染层经 preload 调 main `shell.openExternal(authorizeUrl)`，用系统默认浏览器 | 302 到 `/connect/done?app=desktop`：显示「Return to Sigla」并自动尝试打开 `sigla://connections/done`（testnet `sigla-testnet://`） | 页内「Cancel」删草稿；不知道浏览器标签页是否关闭，靠草稿 10 分钟过期兜底 |

- 回调跳到哪里由加密 `state` 里的 `client` 决定，不由 URL 参数决定；跳转 URL 不带任何连接信息（ADR-0289 §4）。
- Web 不用整页跳转：会丢掉聊天状态和正在编辑的授予。不用内嵌 WebView：Google 禁止，也拿不到浏览器里已有的登录。
- 桌面 main 进程对 `connections/done` 只做「把窗口带到前台」，不导航、不读参数，也**不加进**深链路由白名单（白名单仍只放公开浏览路由）。深链没打开也不影响结果。
- 自加 MCP 的 OAuth、增量授权（升 Write、`connection_needs_scope`）、重新授权都走同一套交接，只是 `authorize` 的入参不同。

### 6. 结果只从所有者状态得知

- 发起端不解析任何回跳参数。草稿的结果（`active` / `failed` / 过期）经所有者状态推送到达；推送没到时，发起端在等待期间每 2 秒查一次 `GET /connections/drafts/:draftId`，App 回到前台、弹窗关闭、深链到达时各立即查一次。
- 等待中的 UI 写「Waiting for <Provider>…」，带取消。取消即 `DELETE` 草稿。
- 成功后其他端经同一推送刷新列表，不需要额外同步。

### 7. 不走 OAuth 的连接

- **Telegram（`account_link`）**：显示 `https://t.me/<SiglaBot>?start=<nonce>`。Mobile 直接打开 Telegram App；web 与桌面显示二维码和链接。平台 bot 收到带该 nonce 的 `/start` 即落连接（nonce 10 分钟一次性），页面经 §6 得知结果。外部账号显示为 Telegram 用户名，说明「只会给你自己发消息」。
- **交易所只读 key**（带发布闸，ADR-0291）：Binance 先由 DO 生成 Ed25519 密钥对，页面显示公钥与复制按钮，引导所有者在交易所登记；再粘贴 API key。只支持 HMAC 的交易所粘贴 key 与 secret。保存即验活，含交易或提现权限的 key 被拒，错误文案写明「Remove trading and withdrawal permissions from this key, then try again.」（ADR-0289 §8）。
- **自加 MCP**：添加表单字段为 URL、认证（None / OAuth / API key header，选 API key 时多出 header 名与值）、slug、所有者备注；提交即 `initialize` + `tools/list`，失败就在表单里报错不保存。成功后进逐 tool 复核：每个 tool 一张卡，显示名称、「Server says read-only」（如有）、description 放在虚线框里按纯文本原样显示（标「From the server, unverified」）、入参 schema 可展开、启用开关、级别选择；疑似动钱的 tool 级别锁在「Send」并标「May move money. Sigla will never run it automatically.」。底部「Save」即冻结。diff 复核用同一个页面，分 New / Changed / Removed 三段，New 默认关、Changed 级别重置为 Send。认证方式添加后不可改，要换就删了重加（同 Claude）。

### 8. 断开

- 在详情页底部，点后弹页内确认框（不用浏览器原生 `confirm`）：写明会删除保存的凭据、请求对方撤销、哪几个 bot 会失去访问（列名字）、这个连接上挂着的确认卡会在批准时失败。按钮「Disconnect」用 destructive 样式，不要求输入确认文字。
- 撤销请求失败不提示所有者（ADR-0289 §7 尽力而为），只在审计里记。
- 自加 MCP 的断开即删除 server（ADR-0293 §9），文案同上。
- HL 没有断开（§4）。撤销 agent wallet 仍在委托页做。

### 9. 聊天里的卡片与推送

- **`propose_connection_grant`**（`persistent_change`，24 h）：并进现有提案卡（web `BotProposalCard`、mobile 同名组件）按 `card.tool` 分支。卡上写「Let <bot> write to <connector> · <alias>?」与模型给的理由，按钮「Decline / Allow writing」。批准时走 §4 的升级逻辑：需要补授权就在**这台设备上**发起 §5 的交接，卡显示等待状态，成功后卡转为已批准。
- **`connection_unavailable`**（`needs_reauth`）：卡上「Reconnect」**就地发起**重新授权（§5），另有「Manage」进连接详情。竞品文档里都没有这一步，按我们的定位必须有：Routine 撞上失效时，所有者点推送就应该一步修好。
- **`connection_needs_scope`**：卡上「Grant permission」就地发起增量授权。
- **`mcp_tool_changed`**：卡上「Review changes」进 diff 复核页。
- **推送** `connection_needs_reauth`、`mcp_server_changed`、`connection_expiring` 点开进对应的连接详情。Mobile 走 App 内已登录路由，不走公开深链；桌面点通知把窗口带到前台再导航。

### 10. 对外文案

- 页面名：英文「Connections」，zh-CN「连接」。connector 用对方品牌名。自加 MCP 统一叫「Custom MCP server」。
- 级别：`Off / Read / Write`；确认方式：`Ask / Auto`，完整说法「Own writes: Ask each time / Run automatically」；发出类的固定句「Sends to other people always ask.」。
- 依设计系统口吻：不用感叹号与 emoji，错误一句话说清下一步。

## Considered Options

- **矩阵（连接 × bot）**：否决，见 §1。
- **只在 bot 设置里管授予**：否决，见 §1。
- **聊天里按会话 / 按消息开关 connector（Claude、ChatGPT 的「+」菜单）**：否决，见 §1。
- **按 tool 设 Always allow / Needs approval / Blocked（Claude）**：否决。官方目录的级别由 Sigla 清单定（ADR-0290 §1），所有者能调的只有 bot × 连接的级别与确认方式；按 tool 的开关只留给自加 MCP 的复核页（ADR-0293 §3）。
- **Web 整页跳转授权**：否决，会丢掉页面状态；弹窗被拦时退回到让所有者再点一次按钮。
- **桌面在 Electron 里开授权窗口**：否决。RFC 8252 不建议；拿不到系统浏览器里的登录与密码管理器；`security.ts` 本来就拒绝新窗口。
- **从回跳 URL 或 `postMessage` 拿结果**：否决。要把连接信息放进 URL 或跨源通信；所有者状态推送已经存在，且多端天然同步。
- **bot 勾选放在授权回来之后**：否决。App 在授权中途被杀时授予会落空；放在草稿里由 DO 落库最稳。
- **目录里显示带闸的 connector 为「即将推出」**：否决。闸可能很久不开（Gmail 的 CASA），长期挂着点不了的项是噪音。
- **自加 MCP 的认证方式可编辑**：否决。认证变化等于换了一个 server（授权服务器 origin 要重新登记，ADR-0293 §4），删了重加更清楚。

## Consequences

- 新增路由：web `/bot/connections`（含 `$connectionId` 与 review 子路由），mobile `bot-connections` / `bot-connection` / `bot-connection-grant` / `bot-mcp-add` / `bot-mcp-review`；`BotInspector` 与 `BotDetailScreen` 的 Venues 小节换成 Connections 小节，`botVenues` 值对象与 `useSetBotVenues` 随 ADR-0290 的授予模型退役。
- `apps/bot`：`/connect/done` 静态页（按 `client` 分 web / 桌面文案）、`state` 里加 `client`、`authorize` 入参加 `bots[]` 与 `client`、`GET` / `DELETE /connections/drafts/:draftId`。
- Mobile 首次引入 `openAuthSessionAsync`，回调 scheme 复用 `sigla`。
- 桌面 main 加 `connections/done` 的前台处理，深链白名单不变；preload 加打开外部授权 URL 的桥（若现有 `openExternal` 桥不覆盖）。
- 两壳新建 headless hook（`@sigla/bot` 包根导出）：连接列表、连接详情、授予变更（含升级时的交接状态）、草稿等待。交接本身按端实现，放在各壳的 `platform/` 下，hook 只接收一个「打开授权页」的端口。
- 设计稿：实现前要在 Sigla Design canvas 上画连接页、连接详情、授予选择、连接前说明、别名确认、自加 MCP 添加与复核、断开确认、四张聊天卡（web 与 mobile 各一套），由实现切片时开设计稿票。
