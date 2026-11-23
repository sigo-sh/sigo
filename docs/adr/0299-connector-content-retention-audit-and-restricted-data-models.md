---
status: accepted
date: 2026-11-14
supersedes: []
amends:
  - 0290-connector-effect-class-grant-and-external-write-approval
superseded_by: []
amended_by:
  - 0307-skills-owner-library-on-demand-methods
codified_in: []
---

# 0299. connector 内容的留存、审计与隐私：正文 30 天过期、断开即清、Google 内容只进不训练的模型

Date: 2026-11-14

## Status

Accepted（[connector 内容的留存、审计与隐私](https://linear.app/forsigner/issue/SIGLA-2377)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

**修订（[ADR-0307](./0307-skills-owner-library-on-demand-methods.md)，2026-11-15，Skill）**：§5 不可训练内容包括污染来源含 `dataUse: "no_training"` connector 的 skill 版本，对非不训练模型返回占位（0307 §7.6）；§8 删除联动总表加 skill 库一行（0307 §3.3）。

承接 [ADR-0230](./0230-bot-thread-local-replica-encrypted-at-rest.md)（本地副本）、[ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md)（冷归档永久保留、摘要隔离、线程回读）、[ADR-0258](./0258-bot-computer-trail-audit-and-retention.md)（线程即留痕、运营只看元数据、删除联动总表）、[ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md) §7（断开）、[ADR-0292](./0292-tainted-run-autonomy-funds-never-own-write-additive-inert.md) §1–§2（污染来源、字段三级）。回答 [ADR-0291](./0291-connector-v1-catalog.md) §3.6 发布闸第 3 条留下的「BYOK 与非 preset 模型怎么处理」。修订 [ADR-0290](./0290-connector-effect-class-grant-and-external-write-approval.md) §5「审计记下原值与改后值」、[ADR-0239](./0239-bot-hosted-model-and-model-allowance.md)「托管路由表」与隐私政策口径（§5）。

## Context

connector 让第三方内容（邮件、日程、文档、自加 MCP 的输出）进入线程。今天线程里的 tool part 随冷归档永久保留（ADR-0242 §1），本地副本存最近 50 条（ADR-0230），托管模型直连 DeepSeek，隐私政策写着「可能被用于改进模型」（ADR-0239）。

外部约束（调研见本票 comment，均为一手来源）：

- **Google Workspace API User Data and Developer Policy**：AI 条款「apply to data derived from both Sensitive and Restricted scopes」，所以不只 Gmail，Calendar（sensitive）也受约束。数据只能用于「personalized model to execute a user-facing feature」，不得训练或改进基础模型，也不得「be stored in conjunction with such models」。禁止「creating permanent copies of Google User data」。除用户对具体内容明确同意、安全调查、法律要求、聚合匿名外，不许人读。要求有删除数据的说明并响应删除请求。没有「撤销即删除」的硬性规定。Google 对 BYOK / 用户自选模型没有任何说明。
- **模型服务商默认条款**：Anthropic API、OpenAI API 默认不训练、滥用日志 ≤ 30 天，ZDR 要找销售签。OpenRouter 本身不训练，按请求带 `provider: { zdr: true, data_collection: "deny" }` 只路由到零留存上游，账户级也能强制。DeepSeek 默认可用于训练、存于中国；Kimi 国际版默认可用于训练，除非书面另签；GLM 中国区无明确不训练条款。Workers AI 默认零留存。
- **竞品**：ChatGPT、Claude 的 connector 内容随聊天留存，删聊天才删（后端约 30 天），断开不删，承诺不用 connector 数据训练。Superhuman 的 AI 查询留 90 天。Shortwave 只用 OpenAI / Anthropic 与自托管开源模型，承诺不让第三方训练。

## Decision

### 1. 第三方是内容的权威源，线程里的 connector 正文只是缓存

同 HL 是金融状态权威（ADR-0083），对方服务是 connector 内容的权威源。线程保留「读过什么」的痕迹，不保留一份长期副本；要旧内容就再调一次 tool。

- **范围**：非 venue connector（官方目录与自加 MCP）的 tool 输出里的 (b)(c) 字段（ADR-0292 §2 的字段分级，自加 MCP 整段 (c)）。venue 输出不在内（HL 数据是所有者自己的账户状态，规则不变）。
- **保留**：(a) 字段（对象 id、时间、计数、枚举）、tool 名、连接 id、调用入参中的 id 类字段。入参里的查询串（如 Gmail 搜索词）按 (c) 处理。
- **助手正文不动**：模型据此写出的回答是所有者自己的对话，跟线程走（删 bot、账户硬删时删），与 ChatGPT / Claude 一致。

### 2. 正文 30 天过期

- tool part 里上述字段写入满 30 天后原地替换为占位：`[Content from <connector> expired. Read at <UTC>. Call the tool again if needed.]`。占位不写别名、发件人、标题。
- 热尾与冷归档一样处理。过期在所有者 DO 的日常 alarm 里批量做，一次推进一个水位，不逐条改热尾，避免频繁破前缀缓存。
- 30 天对齐 ADR-0258 §7 截图过期、主流服务商滥用日志期，也避开 Google 的「permanent copies」。不设所有者开关；参数放 KV `BOT_CONFIG.connectorContentTtlDays`，只许调短。
- 污染来源集合里的 `ref`（ADR-0292 §1，含发件地址）同步只留对象 id。
- Run 的污染位与原因不因过期解除（过期不是「移出上下文」，同 ADR-0242 §10 第 2 条）。

### 3. 断开连接即清，过期与需重新授权不清

- 所有者断开连接（含删自加 MCP server）时，同一事务删密封凭据（ADR-0289 §7）并把这个连接名下所有 tool part 的 (b)(c) 字段立刻换成占位 `[Content from <connector> removed when the connection was disconnected.]`。
- 连接状态变成「需重新授权」、凭据过期、重新授权原连接都不清。
- 断开确认框（ADR-0295）加一句：「这个连接读到的内容会从对话里移除，bot 基于它写的回答会保留。」
  > 补充（[ADR-0300](./0300-execution-targets-and-connectors-readonly-proxy-no-local-mcp.md) §6）：工作区文件不随断开清除，确认框再加「已写进云电脑的文件不会删除，需要的话去 Bot 设置里重置云电脑。」
- 比竞品严。理由：断开是所有者最直接的「收回」动作，清掉成本低（tool part 带连接 id），也是数据最小化。

### 4. 不进摘要、不进回读索引、不进本地副本

- **压缩摘要**：已由 ADR-0242 §3 保证：读过 connector (c) 字段的 Run 是污染 Run，助手正文换占位，tool 输出不进摘要输入。本 ADR 把它升为测试断言：摘要请求体里不出现 connector (b)(c) 字段。因此摘要模型不需要满足 §6。
- **线程回读**：只索引用户消息与助手最终文本（ADR-0242 §12），不索引 tool 输出，不变。
- **本地副本**（ADR-0230）：写入时去掉 connector tool part 的 (b)(c) 字段，只存 (a) 与占位。副本只用于同步前首帧，展开 tool 详情要等同步。这样过期与断开不需要追到客户端。

### 5. 不可训练内容只进不训练的模型

**不可训练内容**：connector 清单声明 `dataUse: "no_training"` 的 connector 的 (b)(c) 字段，以及读过它的 Run 的助手正文。v1 是全部 Google Workspace connector（Gmail、Calendar、Drive）。Notion、Telegram、交易所、自加 MCP 为 `standard`。

**不训练的模型**：Sigla 白名单里逐项标注 `noTraining: true` 的 (接入方式, 服务商, 模型)。判据：书面条款写明 API 输入默认不训练，且留存只限滥用监控、≤ 30 天，或零留存。

| 接入 | 服务商 | 判定 |
|---|---|---|
| 托管 | OpenRouter，Sigla 账户级强制 ZDR，每个请求另带 `provider: { zdr: true, data_collection: "deny" }` | 是 |
| 托管 | DeepSeek 直连 | 否 |
| BYOK | Anthropic、OpenAI | 是 |
| BYOK | OpenRouter（Sigla 发请求时强制带上述两个参数，用户无法关） | 是 |
| BYOK | DeepSeek、Kimi、GLM（中国区） | 否 |
| 自定义端点 | 任何 | 否（条款不可知） |

规则：

1. **托管路由**：路由表新增用途 `no_training`，候选只能是 `noTraining: true` 的条目，缺省走 OpenRouter ZDR。一个 bot 只要在任一 `no_training` connector 上有 read 及以上授予，它的 `chat` 与 `routine` 调用都改走这个用途（按 bot 粘住，不按 Run 切，保前缀缓存）。花费照 ADR-0239 §3 扣平台额度，按实际单价。
2. **BYOK 与自定义端点**：对话槽模型不是不训练的模型时，`no_training` connector 的 tool 不进这个 bot 的 tool 集（常驻与延迟都不进），Routine 条件（ADR-0297 收到邮件、日程临近）照常拉取，命中只带 (a)(b)，但 (b) 也属不可训练内容，所以这时条件快照只带 (a)。
3. **投影兜底**：每次模型调用前，如果当前模型不是不训练的模型，上下文里的不可训练内容（tool part 的 (b)(c)、读过它的 Run 的助手正文）换成占位 `[Content withheld: this model may retain or train on data.]`。所有者中途把模型换成 DeepSeek，旧邮件也不会送过去。助手正文这一项不传递（与 ADR-0242 `custom_context` 同理：传递会让整条线程永久受限）。
   > 补充（[ADR-0300](./0300-execution-targets-and-connectors-readonly-proxy-no-local-mcp.md) §4）：同一判据下，往云电脑写入数据的调用（`computer__exec` / `write_file` / `edit_file`、`desktop__copy_to_computer`）回 `restricted_content`；写到所有者自己的桌面节点不受限。
4. **界面**：「连接」页授予 Google connector 时，如果所有者当前是 BYOK 且模型不符合，授予行显示「需要不训练数据的模型」并给出可选项，不阻止保存授予；聊天里 bot 被问到时如实说明。
5. **Sigla 自己不训练、不做 eval 素材**：真实 connector 内容不进 eval、cassette、nightly（ADR-0242 验收全是合成数据）。

这条同时是 ADR-0291 §3.6 发布闸第 3 条的落法：Gmail 闸只要求本节上线，不再要求「与 Sigla 签零留存条款」。

### 6. 审计：线程是读的留痕，审计事件只记所有者级与写

- **读不写 `AuditEvent`**：读调用的留痕就是线程里的 tool part（ADR-0258 §1 同理），过期与断开后仍留 tool 名、连接、时间、对象 id。
- **新增所有者级 stage**（`bot_id` 可空，Bot 活动视图渲染）：`connection_created`、`connection_reauthorized`（含新增 scope）、`connection_disconnected`（记 client 与清除的 tool part 数）、`connection_revoke_failed`、`connection_grant_changed`（bot、旧级别、新级别、write_mode、client）。自加 MCP 的复核与级别改动沿用 ADR-0293。
- **写**：照 ADR-0290 §5 走管线。**修订 ADR-0290「审计记下原值与改后值」**：发出与自有写的审计只记收件人类 (b) 字段的原值与改后值、哪些字段被编辑过、正文的 SHA-256，不存主题与正文。确认卡本身在审批结束后同样按 §2 过期正文。
- 审计事件保留到所有者硬删（同 ADR-0258 §8）。

### 7. 运营与日志零内容

- 指标、Workers Logs、告警、错误上报只记：connector id、tool 名、结果码、耗时、字节数、HTTP 状态、中继出口。不记入参值、输出、别名、对方账号（邮箱地址）、连接 id 明文（需要关联时用 HMAC）。
- 运营不能读 connector 内容，排障要内容只能由所有者导出或截图（同 ADR-0258 §4）。
- 实现票加一条断言测试：connector 调用路径上的日志与指标字段走白名单。

### 8. 删除联动总表

| 痕迹 | 存在哪 | 30 天到期 | 断开连接 | 删 bot | 所有者硬删 |
|---|---|---|---|---|---|
| tool part 的 (b)(c) 字段 | `BotOwner` 线程（热尾 + 冷归档） | 换占位 | 换占位 | 删 | 删 |
| tool part 的 (a) 字段、tool 名、连接 id | 同上 | 留 | 留 | 删 | 删 |
| 助手正文 | 同上 + 回读索引 | 留 | 留 | 删 | 删 |
| 污染来源 `ref` | Run 记录 | 只留 id | 只留 id | 删 | 删 |
| 确认卡正文 | 审批记录 | 换占位 | 换占位 | 删 | 删 |
| 本地副本 | 各端 | 本来不存 (b)(c) | — | 清 | 清 |
| 连接与授予审计 | `audit_events` | 留 | 留 | 留 | 删 |
| 凭据 | `connection_secrets` | — | 删 | 留（所有者级） | 删 |

### 9. 隐私政策

首发前（不只 Gmail 闸）改 `apps/web/public/privacy.html`：

- 加 Google 要求的原句：「The use of information received from Google Workspace scopes will adhere to the Google User Data Policy, including the Limited Use requirements.」
- 「第三方 AI 模型提供方」一节加：Google 数据只发给不训练、不长期留存的模型；ADR-0239 修订段「可能被用于改进模型」只适用于非 Google 内容。
- 写明 §2、§3、§8 的留存与删除方式（帮助文档同一份）。

## Considered Options

- **connector 正文跟线程永久保留（ChatGPT / Claude 做法）**：否决。Google 明确禁止长期副本；交易员的邮件里有交易所通知、账户信息，长期存一份副本只增加泄露面；对方服务随时可以再读。
- **不落盘，只在 Run 内存里**：否决。线程回看与审批依据会丢，同一轮多次模型调用也要重读。
- **断开不清（竞品做法）**：否决。见 §3 理由。
- **Gmail 在 BYOK 下一律禁用**：否决。Anthropic / OpenAI 的默认条款已满足；一刀切会逼走 BYOK 的进阶用户。
- **相信用户自报「我的 key 签了 ZDR」**：否决。无法验证，一旦错了是 Sigla 违规。
- **托管全量切 ZDR 路由**：否决。没有 Google 授予的 bot 不需要，DeepSeek 便宜得多；按 bot 粘住已够。
- **按 Run 切模型（读了 Google 内容才切）**：否决。前缀缓存每次切都失效，且读之前的那一步已经把 tool 集给了不合规模型。
- **读调用也写审计事件**：否决。线程已有完整留痕，再写一份是重复存储；Bot 活动视图只放钱、持久变更与所有者级动作。
- **内容脱敏（正则打码邮箱、手机号）**：否决，同 ADR-0258 §5，误报漏报都高，且 bot 需要原文才能干活。

## Consequences

- `contexts/bot`：connector 清单加 `dataUse`；模型白名单加 `noTraining`；投影加「不可训练内容」占位步骤（排在污染扫描之后、`convertToModelMessages` 之前）；tool 集装配按对话槽模型过滤 `no_training` connector；`AuditEvent` 新增 5 个 stage。
- `apps/bot`：日常 alarm 跑过期水位；断开连接的事务内批量改 tool part；托管路由表新增 `no_training` 用途与 OpenRouter 平台 key；日志字段白名单。
- 两壳：本地副本写入去 (b)(c)；断开确认框文案；授予行的模型提示；Bot 活动渲染新 stage。
- 托管用了 Google connector 的 bot 每次调用更贵，扣的平台额度更多。
- Gmail 发布闸第 3 条改为「本 ADR §5 上线」；CASA 材料里的数据流与留存说明以 §1–§8 为准。
- [云电脑 / 桌面节点与 connector 的关系](https://linear.app/forsigner/issue/SIGLA-2378) 要遵守：不可训练内容写进云电脑工作区或桌面节点，就成了 Sigla 管不到期限的副本，那张票需给出处理。
