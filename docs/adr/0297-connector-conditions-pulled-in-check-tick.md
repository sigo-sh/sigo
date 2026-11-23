---
status: accepted
date: 2026-11-14
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0301-defer-cex-exchange-connectors-out-of-v1
  - 0305-routine-inbound-webhook-trigger
codified_in: []
---

# 0297. connector 事件作为条件触发器的新条件：拉取、搭检查节拍、v1 只有日程临近与收到邮件

Date: 2026-11-14

## Status

§7 表「Binance / Bybit 仓位、成交」一行的再议条件**部分 Superseded by [ADR-0301](./0301-defer-cex-exchange-connectors-out-of-v1.md)**：改为该 ADR §4 的重开条件。

§7 表「通用入站 webhook（Grok Bot 式）」一行**部分 Superseded by [ADR-0305](./0305-routine-inbound-webhook-trigger.md)**：Routine 新增第三种触发器 `webhook`。§1（connector 事件是条件不是触发器）与 §2（connector 一律拉取）不变。

Accepted（[connector 事件能否触发 Routine：范围与推拉](https://linear.app/forsigner/issue/SIGLA-2375)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

承接 [ADR-0291](./0291-connector-v1-catalog.md)（v1 目录）、[ADR-0292](./0292-tainted-run-autonomy-funds-never-own-write-additive-inert.md) §2 / §4（connector 输出字段三级、触发事件的 (c) 字段污染）、[ADR-0290](./0290-connector-effect-class-grant-and-external-write-approval.md)（连接授予）、[ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md)（连接状态、`connection_unavailable`）。扩展 `contexts/bot/CONTEXT.md`「触发器」「检查」「条件」三条的现行定义（SIGLA-1644 的五种条件封闭集合）。

## Context

Routine 的触发器现在有两种：定时、条件。条件触发器按 5 / 15 / 30 / 60 min 的检查节拍做确定性检查（只读、不调模型），命中才发起 Run；条件是封闭集合（价格穿越、强平距离、保证金率、funding、仓位异动），库里不存自由文本条件。

connector 接进来后，交易员要的典型例行工作有一半是「某件外部事情发生时」：

- 宏观数据 / 会议前 15 分钟给我一份准备（Calendar）；
- 交易所发来强平预警、提现确认、异常登录邮件时立刻看一眼（Gmail）；
- 交易日志表或 Notion 页被改了（Drive / Notion）。

竞品（[竞品 connector 架构调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md)，SIGLA-2362）：

- ChatGPT：scheduled tasks 之外有按 Gmail / Slack / GitHub 事件触发的任务，限 30 次/小时、720 次/天；要审批的动作暂停任务。
- Grok Bot：Routine 可由定时、邮件、Slack、GitHub、webhook 等触发，单个 routine ≤ 200 次/小时；邮件触发默认要求发件人通过标准认证、过垃圾 / 病毒扫描；后台发信一律停在草稿。
- Meta Muse：Composio 推送 app 事件，每个事件一次 routine 运行，内容包在 untrusted 围栏里；最严的「read-and-draft」routine 只能读、只能出草稿。
- n8n / Zapier 的 Gmail、Google Calendar 触发器是轮询（训练记忆，未在本次重新取证）。

推与拉的外部事实（官方文档，2026-11-14 取证）：

- **Gmail `users.watch`**：要在自家 GCP 建 Cloud Pub/Sub topic 并授权 `gmail-api-push@system.gserviceaccount.com` 发布；至少每 7 天续一次（Google 建议每天）；每用户最多 1 条/秒；需要 `gmail.readonly` / `gmail.metadata` 等 scope，全是 restricted（[push](https://developers.google.com/workspace/gmail/api/guides/push)、[watch](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/watch)、[scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)）。
- **Calendar `events.watch`**：通知不带正文，只有 header，收到后还要再调 API 增量同步；要有效证书的 HTTPS；通道寿命没有固定上限（[push](https://developers.google.com/workspace/calendar/api/guides/push)）。「日程临近」是时间事件，日程本身没变，push 根本不会来。配额每用户每项目 600 次/分钟（[quota](https://developers.google.com/workspace/calendar/api/guides/quota)）。
- **Drive watch**：`files.watch` 最长 1 天、`changes.watch` 最长 1 周；`drive.file` 下 `changes.list` 是否只返回已选文件，文档没写（[push](https://developers.google.com/workspace/drive/api/guides/push)）。
- **Notion webhook**：在 integration 的设置页建订阅；`page.content_updated` 这类聚合事件会批量延迟。Notion 在 v1 走官方 MCP（ADR-0291 §3.4），MCP 文档只描述请求驱动，没有任何给 MCP client 的事件通道（[webhooks](https://developers.notion.com/reference/webhooks)、[MCP](https://developers.notion.com/docs/mcp)）。
- **DO alarm**：每个 DO 同一时刻只有一个 alarm（[alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)）；现有检查节拍已经在用 schedule 复用它。

## Decision

### 1. 不新增「事件触发器」，connector 事件是条件触发器里的新条件种类

- 触发器仍只有定时与条件两种。connector 事件按「条件」建模：结构化参数、确定性检查、命中才起 Run、首检只定基线，全部沿用现有语义。
- 条件封闭集合加两种：`calendar_upcoming`（日程临近）、`email_received`（收到邮件）。它们和价格类条件可以放进同一个条件触发器（任一成立即命中），共用 1~5 个的上限。
- 每个 connector 条件引用一个**连接**（按 ADR-0294 的别名枚举选），只能引用所属 bot 至少有「只读」授予的连接。
- **条件参数只用 ADR-0292 §2 的 (a)(b) 字段**：时间、日历 id、本人状态、参会人数、发件地址 / 域名、DKIM / SPF 结果、系统标签。不收标题 / 主题关键词——那是 (c) 字段，也违反「库里不存自由文本条件」。要「只看 FOMC」这种筛选，写进 Routine 的要做的事，由模型在 Run 里判断。

理由：确定性检查天然给出限速（每条 Routine 每小时最多 60 / 间隔 次命中）、批量合并、失败退避和基线语义，这些在「事件触发器」里都得重做一遍；对用户也只多了两种「当……时」，不多一个概念。

### 2. 一律拉取，搭现有检查节拍；v1 不做推送

- connector 条件在所有者的检查节拍里检查，间隔档同样是 5 / 15 / 30 / 60 min。**同一拍里同一连接只读一次**，该连接上所有条件共用（与 HL 条件共用一次读取同理）；基线与待命状态按条件各记。
- 读取走 `ConnectorHttp`（ADR-0288），不经模型；检查照旧永远不唤醒云电脑与桌面节点。
- Gmail 用 `users.history.list` 从上次的 `historyId` 增量拉；Calendar 用 `events.list` 拉 `[now, now + 最大提前量]` 的窗口。
- **不做推送的理由**：
  1. 日程临近是时间事件，push 不会来，本来就得拉；
  2. Gmail push 要自建 GCP Pub/Sub、每天续 watch、再增量同步——基础设施和故障面都多一层，换来的是把延迟从「≤ 一个间隔」压到秒级，而命中后的 Run 本身就要几十秒，交易员要秒级反应的事是 HL 价格类条件，不是邮件；
  3. Notion 走 MCP 没有事件通道；
  4. 拉取让每条 Routine 的触发频率有天然上限，挡住「往你邮箱灌 1000 封邮件刷 Run」这种放大攻击，push 还得另做限流。
- **什么时候改推**：出现 ≤ 1 min 延迟的真实需求，或拉取配额 / 成本显著（如单连接每拍读取超过 Google 每用户配额的 10%）。届时 push 只当「提前做一次检查」的唤醒信号，检查语义不变，不让事件内容直接进 Run。

### 3. `calendar_upcoming`

- 参数：连接；日历（默认 primary，最多 5 个日历 id）；提前量（分钟，取值 ≥ 检查间隔、≤ 1440，保证不会因为节拍漏掉）；可选筛选——只算本人已接受或本人组织的（默认开）、只算有其他参会人的 / 只算没有的（默认不限）、跳过全天事件（默认开）。
- 判定：某个日程的开始时间落在 `(now, now + 提前量]` 且该日程（id + 开始时间）还没命中过，即成立。实际提前量在 `(提前量 − 间隔, 提前量]` 之间。改期后开始时间变了，算新的一次。
- 一拍里多个日程同时成立，合成一次命中。

### 4. `email_received`（随 Gmail 发布闸）

- 参数：连接；发件人白名单（邮箱或域名，1~20 项，必填——不允许「任何新邮件」，那等于让任何人都能唤醒 bot）；是否要求 DKIM 通过且签名域与发件域对齐（默认开，可关但确认卡上警示）；只看收件箱（默认开，排除垃圾邮件与已归档）。
- 判定：增量里出现符合全部参数的新邮件即成立；一拍里多封合成一次命中，命中载荷最多带 20 封的 (a)(b) 字段与总数。
- Gmail connector 未过发布闸（ADR-0291 §3.6）时，这个条件不可选。

### 5. 命中载荷只放 (a)(b) 字段；Run 的污染照 ADR-0292

- 命中发起的 Run 拿到的命中快照只含 (a)(b) 字段：日程 id、起止时间、本人状态、参会人数；邮件 id、时间、发件地址、DKIM / SPF 结果、系统标签。**标题、主题、摘要、正文不进快照**，所以 Run 开始时不污染。
- 模型要看标题 / 正文就调读 tool（`get_event`、`get_thread`），读到非空 (c) 字段即按 ADR-0292 §1 污染。之后：资金写恒人审（§4）、发出逐次确认（§5）、自有写按三条件可自动（§6）。
- 交易 Routine 想保持自动执行：只用条件和 (a)(b) 字段做判断，不读正文。例如「binance.com 发来 DKIM 对齐的邮件就把 HL 对冲仓减半」可以自动；「读邮件内容决定怎么减」必须人审。
- 这条落实了 ADR-0292 §4 的「触发事件里的 (c) 字段同样污染」：v1 的触发事件本身不携带 (c) 字段。

### 6. 生效与失败

- Routine 的「生效」条件加一条：**它的 connector 条件引用的连接对所属 bot 的授予不是「关」**。授予被调成关、连接被所有者断开，Routine 不生效，线程提示原因；恢复后自动生效，首检只定基线。
- 连接处于「需重新授权」或对方限流：按检查失败处理（记失败原因、指数退避、连续 3 次起线程提示），不产生 Run；`connection_unavailable` 的推送照 ADR-0289，不重复推。
- 所有者状态非活跃期间的邮件 / 日程不补发：恢复后首检只定基线（与现有「错过即跳过」一致）。

### 7. v1 不做的事件

| 事件 | 结论 | 何时再议 |
|---|---|---|
| Notion 页面 / 数据库变更 | 不做 | Notion 改 native 或 MCP 有事件通道 |
| Drive 文件变更 | 不做（`drive.file` 只覆盖所选文件，价值低；`changes.list` 范围待实测） | 交易日志协同的真实需求出现 |
| Binance / Bybit 仓位、成交 | 不做 | 交易所只读过发布闸后，作为「现有仓位类条件扩到其他 venue」单独议，不按邮件 / 日程的路子 |
| Telegram 收到消息 | 不是 connector 事件，是 Channel（out of scope） | — |
| 自加 MCP | 永不：没有事件语义，输出整段 (c) | — |
| 通用入站 webhook（Grok Bot 式） | 不做：任意外部方可唤醒 bot，载荷整段 untrusted | 另起 ADR |

## Considered Options

- **新增第三种触发器「事件」，推送驱动、每个事件一次 Run（Muse / ChatGPT 的形态）**：要重做限流、合并、失败、基线；事件载荷原样进 Run 则开局即污染。否决。
- **Gmail 走 Pub/Sub push**：见 §2 理由 2、4。保留为将来的「提前检查」唤醒信号。
- **允许按标题 / 主题关键词筛选**：(c) 字段，攻击者可控，且破坏「不存自由文本条件」的不变量；模型在 Run 里筛同样能做到，只是那次 Run 会污染。否决。
- **允许「任何新邮件」触发**：等于给全世界一个唤醒 bot 并消耗所有者额度的入口。否决，白名单必填。
- **v1 完全不做 connector 触发**：竞品都已提供，「会前准备」「交易所来信」是交易员的高频场景，而在条件模型上加两种条件成本很低。否决。

## Consequences

- 条件封闭集合从 5 种变 7 种，`ConditionSchema` 加两个 `v: 1` 分支；条件 schema 需要能引用连接。
- 检查节拍的读取从「只读 HL」扩到「按连接读 connector」，检查代码要经 `ConnectorHttp`，每个连接记增量游标（Gmail `historyId`）与已命中日程集合（过期即清）。
- Gmail 条件的上线时间等于 Gmail connector 的发布闸；Calendar 条件随首发。
- 命中快照的格式需要容纳 connector 条件的 (a)(b) 字段，Run 提示里照旧不放 (c)。
