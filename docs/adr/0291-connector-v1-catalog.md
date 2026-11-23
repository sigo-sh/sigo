---
status: accepted
date: 2026-11-14
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0301-defer-cex-exchange-connectors-out-of-v1
codified_in: []
---

# 0291. v1 connector 目录：五个首发、三个带发布闸、其余推迟；Notion 走官方 MCP，其余自建

Date: 2026-11-14

## Status

§1 / §3.7 / §6 中 `binance`、`bybit` 的「v1 带发布闸」**部分 Superseded by [ADR-0301](./0301-defer-cex-exchange-connectors-out-of-v1.md)**：二者移到推迟档，v1 带发布闸只剩 `gmail`。其余不变。

Accepted（[v1 connector 目录](https://linear.app/forsigner/issue/SIGLA-2370)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

承接 [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §1（官方目录逐个定 native 还是 mcp）、[ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md)（自建认证、按环境注册 OAuth app、`account_link`）与 [ADR-0290](./0290-connector-effect-class-grant-and-external-write-approval.md)（影响级别、自有写 / 发出）。

依据：[v1 候选 connector 接入事实](https://github.com/berthlab/berth/blob/research/connector-candidates/docs/research/connector-candidates.md)（SIGLA-2364）、[竞品 connector 架构调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md)（SIGLA-2362）。

## Context

Sigla 是交易员的个人 agent（ADR-0232）。交易员在 HL 之外最常碰的外部服务是：日程（宏观事件、会议）、笔记与交易日志（Notion、Google Sheets）、邮件（交易所通知、研报订阅）、即时消息（Telegram）、其他交易所的仓位、X 上的信息流。

竞品首批都围绕同一组：Claude / ChatGPT / Grok 都首发 Gmail + Google Calendar + Google Drive，Notion、Slack 紧随其后；Grok Bot、Meta Muse 自维护一批内置 connector，其余靠目录或自加 MCP。

SIGLA-2364 查清了每个候选的外部门槛，决定目录的主要不是工程量，而是这些门槛：

- **Google**：Calendar、Docs、Sheets 是 sensitive scope，验证约 10 个工作日；`drive.file` 是 non-sensitive，免验证。Gmail 读与草稿是 restricted，要约 6 周验证 + 第三方 CASA 评估，每年全量重评，还要求 prompt injection 防护和 HSM 级 token 加密。Google 官方远端 MCP 全是 Developer Preview，Drive / Docs / Sheets 的 MCP 要 restricted 的 `drive.readonly`。
- **Notion**：官方远端 MCP（Streamable HTTP + DCR + PKCE）面向 agent 设计，允许第三方 client；REST 也可用但要自己做 block 与 markdown 的互转。
- **Slack**：未上 Marketplace 的应用读历史只有 1 次/分钟、15 条，MCP 只给 Marketplace 或内部应用。
- **X**：按量计费，读一条 $0.005、带链接的帖 $0.20；AI 生成回复须 X 事先批准。
- **Discord**：没有任何 scope 能以用户身份读写消息，self-bot 封号。
- **交易所**：Binance 按 IP 限速、418 封 IP、美国 IP 疑似 451；Bybit 不绑 IP 的 key 90 天过期、封美国 IP；OKX 条款禁止 SaaS 持有用户 key，只能走 Broker OAuth。Workers 出口共享且不固定，固定非美国出口还没 spike。
- **链上地址**：公开数据，不需要用户授权，成本全在 indexer。

## Decision

### 1. 目录分三档

| 档 | connector | 何时上 |
|---|---|---|
| **首发** | `hl`、`google_calendar`、`google_drive`、`notion`、`telegram` | connector 运行时落地即上；Google 两个只需 sensitive / brand 验证 |
| **v1 带发布闸** | `gmail`、`binance`、`bybit` | 规格与实现进 v1，各自的外部闸通过后才对用户开放（§3.6、§3.7） |
| **推迟** | `x`、`slack`、`okx`、`outlook`；`discord` 不做成 connector | 见 §4 的触发条件 |

自加远端 MCP 也在 v1（边界归 [所有者自加远端 MCP 的边界](https://linear.app/forsigner/issue/SIGLA-2369)），用来兜住目录没收的服务。

### 2. 不是 connector 的东西

- **链上地址只读**（EVM / Solana 余额、转账）：公开数据，没有连接，是**内置能力**（`contexts/bot/CONTEXT.md`「内置能力」已写明 Sigla 采购的链上数据属此类）。所有者要盯的钱包地址是 bot / 账户层的设置，不是连接。
- **X 公开内容**（搜索、某账号的帖）：同理是内置能力的候选，由 Sigla 采购数据源；X connector 只管所有者自己账号的动作（§4）。
- 内置能力不在本 map 范围内。

### 3. 每个 connector 的实现方式、认证与 tool

影响级别：读 = 只读；自有写 / 发出 = 对外写的两类（ADR-0290 §2）。tool 名按 ADR-0288 §4 的 `<connectorId>__<verb>_<noun>`，下表只写动词名词部分；具体 schema 归实现票。每个 connector 控制在 8 个 tool 以内，给 [大量连接下 connector tool 的暴露与上下文预算](https://linear.app/forsigner/issue/SIGLA-2373) 留余量。

#### 3.1 `hl`（venue · native · delegation）

不变。按 ADR-0288 §3 收编为清单，tool 与写管线照旧。

#### 3.2 `google_calendar`（service · native · oauth2）

- **不走官方 MCP**：Developer Preview，要加入预览计划；配置页列的 scope 与它的写 tool 对不上。直调 Calendar API v3。
- **scope**：连接时 `calendar.calendarlist.readonly` + `calendar.events.readonly`；开写时增量要 `calendar.events`。全是 sensitive。

| tool | 级别 | 说明 |
|---|---|---|
| `list_calendars` | 读 | |
| `list_events` / `get_event` | 读 | 按时间窗 / 关键词 |
| `get_free_busy` | 读 | |
| `create_event` | 自有写 | schema 里**没有**参会人字段 |
| `update_event` / `delete_event` | 自有写 | 只对「所有者是组织者且没有其他参会人」的事件生效，否则返回错误让模型改用 `invite_attendees` |
| `invite_attendees` | 发出 | 给事件加参会人并发邀请 |

回复邀请（RSVP）v1 不做：组织者会收到回复，是发出，价值低。

#### 3.3 `google_drive`（service · native · oauth2）

- **scope 只用 `drive.file`**（non-sensitive，免验证）。bot 只能看到所有者经 Google Picker 选中的文件和 bot 自己建的文件。不用 `drive.readonly`（restricted，要 CASA），所以也不走官方 MCP。
- **Picker**：「连接」页上的「添加文件」打开 Sigla 域名下的 Picker 页，三端都在系统浏览器里打开（与 ADR-0289 授权流同一路径）。选完回写到连接的文件清单。
- Docs、Sheets 不另立 connector：读 Docs 用 Drive export（markdown），读写 Sheets 用 Sheets API，`drive.file` 都覆盖。

| tool | 级别 | 说明 |
|---|---|---|
| `list_files` | 读 | 已选与 bot 建的文件 |
| `read_file` | 读 | Docs 出 markdown，Sheets 出指定范围的值 |
| `create_doc` / `create_sheet` | 自有写 | 建在所有者的 Drive |
| `append_rows` / `update_range` | 自有写 | 交易日志的主路径 |
| `request_files` | 读 | 生成一张「去选文件」卡，让所有者补选 |

共享、改权限、评论 v1 不做，它们都是发出。

**文档内容写入算自有写**：落在所有者有编辑权的文件里，Google 有版本历史可改回，不给任何人发通知。会通知别人的动作（共享、@ 评论、邀请）才算发出。这是对 ADR-0290 §2「判据只看会不会到达别人」在文档类服务上的标注口径，Notion 同用。

#### 3.4 `notion`（service · mcp · oauth2）

- **走 Notion 官方远端 MCP**（`https://mcp.notion.com/mcp`），是 v1 唯一走 MCP 的目录项。理由：它是厂商维护、面向 agent 设计的 tool 面，进出都是 markdown；自建 REST 要做 block 与 markdown 双向转换，还要所有者在 page picker 里逐页授权。
- **认证**：按 ADR-0289 先试 CIMD，不支持退 DCR。
- **叠加层**（ADR-0288 §1）：白名单只放「搜索 / 读取页面或数据库」（读）与「建页 / 改页」（自有写）。评论、移动、复制等 v1 不放。description 由 Sigla 覆写，入参 schema 冻结哈希。具体 tool 名以冻结时的 `tools/list` 为准。
- **目录项的 schema 漂移**：Run 内首次连接时比对哈希，不一致的 tool 返回 `connector_unavailable`，同时上报运维告警；由 Sigla 审过后发新叠加层，**不**让所有者重批（与自加 MCP 的 diff 重批不同）。Notion 若改坏了 tool 面，退路是改成 native。

#### 3.5 `telegram`（service · native · account_link）

- Sigla 每个环境一个 Telegram bot（BotFather token 放 Worker secret）。所有者在「连接」页点连接，跳 `t.me/<bot>?start=<一次性 token>`，Telegram 的 webhook 收到 `/start` 后把 chat_id 写进所有者 DO 的连接。webhook 只处理绑定，不处理对话——对话是 Channel，不在本 map。
- v1 只能发给所有者自己与 Sigla bot 的私聊：

| tool | 级别 |
|---|---|
| `send_message` | 自有写（给自己发消息，ADR-0290 §2 的例子） |

发到群或别人是发出，v1 不做。这个 connector 的用途是让 Routine 把结论推到交易员常驻的 Telegram，与 App 推送并存。

#### 3.6 `gmail`（service · native · oauth2，带发布闸）

- **不走官方 MCP**：Developer Preview，且没有发信 tool。直调 Gmail API。
- **scope**：`gmail.readonly` + `gmail.compose`（都是 restricted，一次验证）。不拆成「先上只发不读」：只能发不能读的邮件 connector 对 agent 几乎没用。
- tool：`search_threads`、`get_thread`（读）；`create_draft`（自有写）；`send_draft`（发出）。标签、归档、删除 v1 不做。
- **发布闸**（全部满足才对用户开放；testnet 的 OAuth app 停在 Testing，100 人内可先内部用）：
  1. Google restricted scope 验证 + CASA 通过；
  2. Limited Use 的 prompt injection 防护有书面方案（ADR-0220 的 (c) 级包裹 + 污染 Run，按需加检测）；
  3. 邮件内容只送进与 Sigla 签了零留存 / 不训练条款的模型。BYOK 与非 preset 模型怎么处理，归 map 上「connector 内容的留存、审计与隐私」。已由 [ADR-0299](./0299-connector-content-retention-audit-and-restricted-data-models.md) §5 定稿：本条改为「不可训练内容只进不训练的模型」上线，范围扩到全部 Google connector。
- 外部审核最长，**验证申请与实现并行启动**。

#### 3.7 `binance`、`bybit`（service · native · api_key，带发布闸）

- 只读：余额（现货 / 合约 / 资金账户）、合约持仓、挂单、成交历史，全部是读。不接交易，接交易即升为 venue（SIGLA-2361）。
- key：按 ADR-0289 §7，Binance 由 DO 生成 Ed25519，所有者只登记公钥；保存时验活，带交易或提现权限即拒。Bybit 同样验活拒写权限。
- **发布闸**：固定、非美国的出口 IP 方案落地（[调研：交易所 connector 的固定非美国出口 IP](https://linear.app/forsigner/issue/SIGLA-2374) 定方案）。理由：Binance 按 IP 限速，共享出口会被其他租户连累 418 封禁；两家都封美国 IP；Bybit 绑定固定 IP 后 key 不再 90 天过期。不接受「先用共享出口上线」。

### 4. 推迟项与触发条件

| connector | 推迟原因 | 什么时候重开 |
|---|---|---|
| `x` | 按量计费（[ADR-0298](./0298-connector-billing-no-metering-only-custom-mcp-tiered.md) §4 定为扣平台额度）；AI 回复要 X 批准 | 「计费与权益」定了之后；范围只做读自己的时间线 / 提及 + 发原创帖（发出），不做回复和点赞 |
| `slack` | 非 Marketplace 应用读历史 1 次/分钟；MCP 只给 Marketplace 应用 | 有 5 个活跃安装、提交 Marketplace 时 |
| `okx` | 条款禁止 SaaS 持有用户 key | 走通 OKX Broker（BD + OAuth `read_only`） |
| `outlook` | 交易员人群里用量低于 Gmail，无调研 | 有用户需求时单开调研 |
| `discord` | 没有用户身份 scope，self-bot 封号 | 不作为 connector；Discord bot 形态归 Channel |

推迟期间，所有者可用自加远端 MCP 自己接这些服务（受 ADR-0290 与 SIGLA-2369 约束）。

### 5. 共用部分

- **Google 三个 connector 共用一个 OAuth client**（每环境一个 Cloud 项目，ADR-0289 §9），但在「连接」页是三个独立 connector、各自连接、各自授予。与 Claude、ChatGPT 的做法一致；用户只想给日历时，不必顺带同意 Drive。
- **Google 的「逐次确认 agent 调用」条款**：Sigla 的口径是所有者在授予页逐个 bot × 连接打开读 / 写，加上每个 tool 在「连接」页列出，满足「granularly require users to confirm」。Claude 在 Google 官方文档里就是这样接入的。若验证时 Google 要求逐次确认读，清单加一个 `invocationConsent: per_call` 字段，只对 Google connector 打开，读也走确认卡。
- **隐私政策**：首发前加上 Google 要求的 Limited Use 声明，并写明 Telegram、Notion 数据的用途与删除。

### 6. 建议的实现顺序（供 PRD / 拆票）

1. `hl` 收编为清单（重构，零行为变化）。
2. `google_calendar`：曳光弹。一个 connector 里有读、自有写、发出三种级别，走通 OAuth、信封加密、主动刷新、增量 scope、授予与确认卡。
3. `notion`：走通 MCP 实现与目录叠加层。
4. `telegram`：走通 `account_link`。
5. `google_drive`：Picker。
6. `gmail`：代码随时可做，开放等闸。
7. `binance` → `bybit`：等出口方案。

外部准备与第 1 步同时开始：两个环境的 Google Cloud 项目与 brand / sensitive 验证、Gmail restricted 验证与 CASA 询价、两个环境的 Telegram bot。

## Considered Options

- **Google 全走官方远端 MCP**：否决。全是 Developer Preview；Drive / Docs / Sheets 的 MCP 要 `drive.readonly`（restricted），会把 Drive 也拖进 CASA；Gmail MCP 没有发信。
- **Notion 走 native REST**：否决。要自建 block 与 markdown 双向转换并维护，所有者还得逐页授权；官方 MCP 就是 Notion 为 agent 准备的接口。保留为 MCP 失效时的退路。
- **一个 `google` connector 带全部产品**：否决。一次授权就要请求全部 scope，或者让「连接」页的一行里藏着三种授予；与竞品的心智也不一致。
- **Gmail 推迟到 v2，v1 只上 `gmail.send`**：否决。只发不读的邮件 connector 几乎没用；Gmail 是所有竞品首发的头号 connector，CASA 是时间问题，应与实现并行推进。
- **交易所先用共享出口上线**：否决。418 封禁会同时打掉同出口的所有用户，美国 colo 出去的请求直接失败，Bybit key 90 天过期要用户反复重建；这些都是上线后才暴露的事故。
- **X 进 v1、Sigla 先垫付**：否决。单价随时会变，带链接的帖 $0.20；在「计费与权益」定之前开放，等于让平台为不受控的调用量买单。
- **链上地址只读做成 connector**：否决。没有连接、没有撤销，与「内置能力」的定义一致；做成 connector 会在「连接」页出现一行无法断开的东西。
- **Slack 现在就上、接受 1 次/分钟**：否决。读历史基本不可用，体验差过没有。

## Consequences

- `google_calendar` 成为 connector 运行时的曳光弹，ADR-0289 / 0290 的大部分机制都要在它身上走通。
- Gmail 在 v1 内但开放时间取决于外部审核；对外文案不能承诺上线日期。
- 交易所 connector 的开放取决于出口方案调研的结论；若方案需要 Workers 之外的组件（代理），ADR-0288 §8 的 `ConnectorHttp` 出网要加「按 connector 走指定出口」。
- 目录项的 MCP schema 漂移会让 Notion tool 暂时不可用，需要运维告警与快速发叠加层的流程。
- 链上地址只读与 X 公开内容回到内置能力，由各自的数据采购决定，不在 connector 范围内。
