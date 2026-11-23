# Connectors Context

连接与外部服务 Connector（ADR-0288 / ADR-0289 / ADR-0290 / ADR-0293 / ADR-0295 / ADR-0299）：连接 / 授予 / 草稿 / OAuth、Gmail · Google Calendar · Drive · Notion · Telegram connector 与所有者自加 MCP、`external_write` 执行与审批种类、connector 调用出处账与留存、连接管理 hook 与自有表。

## 现状（SIG-143 起）

按 [ADR-0327](../../docs/adr/0327-bot-agent-layering-capability-contexts-and-composition-root.md)（SIG-136 逐文件清单，已随 SIG-148 删除）从 `@sigla/bot` 搬出，是 SIG-51 序列里继 `execution-target`、`model-access`、`skills` 之后的第四个能力 context。

- 分层：`domain/connections/`（连接 / 授予 / 草稿 / 卡片 / 授予变更审计的纯函数与协议）、`domain/connectors/`（各 connector 清单与 tool 契约、对外写闸、惰性内容、egress、留存、发布闸）、`domain/tools/`（`propose_connection_grant`、对外写事实扩展 `EXTERNAL_WRITE_FACTS_EXTENSION`）、`application/connections|connectors/`（授权 / 链接 / 草稿 / 对外写 / 自加 MCP / 各服务读写适配 / 连接代理）、`application/client/connectors/`（对外写确认卡读模型）、`infrastructure/connectors/`（Google / MCP / Telegram Bot API 适配）、`infrastructure/sqlite/`（自有表）、`headless/hooks/connections/`（连接管理 hook）。
- 门：`.`（两壳：类型、hook、`connectorsRuntimeSlot`）/ `/shell`（两壳与核心的非渲染代码：纯函数、wire 解码、词表）/ `/server`（Worker 壳与核心服务端：`/shell` 的超集 + 用例、仓储、清单、迁移集）/ `/testing`（fake Google / Notion / 自加 MCP / Telegram / Gmail 远端）。
- 存储：自有迁移集 `CONNECTORS_MIGRATIONS`（命名空间 `connectors`、表前缀 `conn_`：`conn_connections` / `conn_connection_grants` / `conn_connection_secrets` / `conn_connection_drafts` / `conn_external_write_executions` / `conn_connector_tool_calls` / `conn_mcp_*` / `conn_drive_*`，v1；内置 HL 连接行在 v1 种入）。与核心的外键（`bot_bots`）改为应用层约束，删 bot 的联动由 `ConnectionRepository.removeBot` 同事务做；对外写执行账本自带 `auto` / `source_run_id` / `tainted`，当日自动写与污染下每 Run 上限不再 JOIN 核心的审批表。
- 端口（`domain/connectorsHostPorts.ts`）：`ConnectorBotDirectoryPort`（Bot 名单）、`ConnectorAuditPort`（审计落点）、`ConnectorApprovalReadPort` / `ExternalWriteApprovalPort`（审批读面与建卡 / 闸内放行 / 给模型的即时输出，核心 `ApprovalService` + 回执模块实现，`apps/bot/src/owner/externalWriteApprovalPort.ts` 注入）；在场 skill 的形状 `SkillInContext` 自持一份，`apps/bot/src/skillContracts.test.ts` 编译期对拍。
- 审批种类：`external_write` 的 `ApprovalKindSpec`（`externalWriteApprovalKindSpec`）与 `ext` 事实扩展归本 context，核心的种类声明表与注册表装配时并入。
- 组合：核心经 `/server` 取清单、用例与仓储；`CONNECTORS_MIGRATIONS` 并进 `apps/bot` 的 `OWNER_MIGRATION_SETS`。连接 secret 的信封加密下沉 `@sigla/shared-kernel/server`（与 model-access 共用）。
- Telegram：**Connector**（给所有者发消息的 tool、Bot API 客户端 `TelegramBotApi`）归本 context；**Channel**（Telegram 私聊入口、身份绑定、`TelegramIdentity` DO）留核心，经 `/server` 用同一份 Bot API 客户端与 `TelegramEntity` 类型。
- 残余（后续票清）：核心的 `proposalModel` 仍按 `cardKind` 之外的静态名单认对外写卡并解码「Allow writing」卡（待 SIG-78 的卡分派反转）；Routine 的邮件 / 日程条件读 connector 数据仍是对读数类型（`MailboxReading` / `CalendarEventReading`，已归本 context）的直接 import，随 routines 批改经端口。

## Ownership

拥有：连接与授予、授权草稿与 OAuth state、各 connector 清单 / 读写适配 / 自加 MCP、对外写闸与执行账本、connector 调用出处账与留存、不可训练内容的 connector 侧判定、连接代理、`propose_connection_grant`、`conn_` 表。

不拥有：审批的建 / 答 / 过期（核心 `ApprovalService`）、审计表、Run / 线程、Routine 本体、Channel、HL connector 与资金写管线（`trade-execution`）。

## Language

> 术语原在 [`contexts/bot/CONTEXT.md`](../bot/CONTEXT.md)「Connector 与连接」一节，SIG-143 随代码搬来。[[审批]]、[[污染]]、[[Routine]]、[[Channel]] 留核心。

**Connector（连接器）**:
一种外部服务作为整体接入 bot 的定义：认证方式、能力清单（tool）、每个 tool 的[[影响级别]]、默认信任级别。来源只有两种——官方目录、所有者自加的远端 MCP。用户在「连接」页看到的每一项都是 connector；Hyperliquid、Gmail、Notion、Binance 同属此类。
_Avoid_: 插件、集成、app（对外文案另定）、把 connector 当成某个用户的授权（那是[[连接]]）

**连接（Connection）**:
某个所有者对某个 connector 的一次授权，持有凭据，可撤销、会过期、可重新授权。同一 connector 可有多个连接（两个 Gmail）。只有访问所有者自己账户的 tool 需要连接；公开数据的 tool 不需要。HL 的连接 = agent wallet 授权，是唯一不可移除的连接。
_Avoid_: 账户（归 account context）、绑定、token（凭据只是连接的一部分）

**连接状态（Connection Status）**:
一个[[连接]]当前能不能用：授权中、可用、需重新授权（凭据过期或在对方被撤销，bot 调用会失败并提示所有者回来授权）、已断开（所有者主动移除，凭据已销毁）。同一个外部账号再授权一次是重新授权原连接，不是新增连接。授予的权限不够某个动作时，连接仍是可用，只是那个动作要所有者补授权。（ADR-0289）
_Avoid_: 连接失效（不分过期与断开）、在线 / 离线（那是[[桌面节点]]）

**连接生命周期审计**:
所有者级记录，记下一次[[连接]]的建立、重新授权、断开、厂商撤销失败，以及某个 bot 的[[连接授予]]变更。留到所有者硬删。连接页只显示当前连接与当前授予。厂商撤销失败不告诉所有者。
_Avoid_: 最近活动（skill 库状态、电脑节点才有这个界面）、调用记录、连接状态

**影响级别（Effect Class）**:
connector 里每个 tool 的固有分级：只读（read）、对外写（external write，对外可见但不动资金：发邮件、写 Notion、发帖）、资金写（funds，动用户资金）。资金写只能存在于走写管线的 venue tool 里；所有者自加的 MCP 永远不能是资金写。分级只认 Sigla 的 connector 清单，不认 MCP server 自己的声明；一个 tool 只有一个级别，会跨级别的要拆开。（ADR-0290）
_Avoid_: 权限档（那是[[连接授予]]）、风险等级

**自有写 / 发出（Own Write / Send）**:
对外写的两类。自有写只写进所有者自己的空间、别人看不到、能改回（存 Notion 页、存邮件草稿、建没有参会人的日程、给自己发消息）；发出会到达所有者以外的人或公开可见、发了收不回（发邮件、发帖、给别人发消息、发会议邀请）。判据只看会不会到达别人，判不清算发出。发出永远逐次确认；自有写可以由所有者开成自动。（ADR-0290）
_Avoid_: 低风险 / 高风险写、敏感写、草稿模式

**连接授予（Connection Grant）**:
所有者给某个 bot 在某个[[连接]]上开到哪一级：关（看不到）/ 只读 / 可写。可写时再选对外写的确认方式：每次确认（默认）或自有写自动；HL 的可写只表示能提交易意图，能否自动执行仍归[[审批档位]]与[[策略闸]]。不需要连接的 connector 按 bot × connector 记，只有关 / 只读。三端都能调；开可写时缺写权限就当场去对方补授权。Routine 用所属 bot 的授予。（ADR-0290）新建连接一键完成：所有 bot 默认只读，新外部账号用默认别名自动确认，要收紧或开写到连接详情里调；「连接」页对外叫 Connectors（连接器），是设置页的一级入口（[ADR-0335](../../docs/adr/0335-connections-first-level-settings-entry-and-one-tap-connect.md)）。
_Avoid_: 启用的 venue（已被它取代）、权限、委托授权（那是 venue 的代签权）、全自动

**自加 MCP server（Owner-added MCP Server）**:
所有者自己在「连接」页加的远端 MCP server，是 connector 的一种来源（另一种是官方目录）。只能所有者在设置里加，bot 不能提议添加。它的 tool 在添加时由所有者逐个复核后[[冻结清单]]；每个 tool 初值都算发出，所有者可以下调成自有写或只读，疑似动钱的锁在发出；server 写的说明与返回内容都算 untrusted，加载即污染。（ADR-0293）
_Avoid_: 插件、自定义 connector（对外文案另定）、MCP 连接（连接是授权实例，server 是被连的对象）

**冻结清单（Frozen Manifest）**:
所有者复核时记下的自加 MCP server 的 tool 原样（名字、说明、入参、声明），之后 server 那边怎么变都不自动生效：bot 用之前会比对，变了的 tool 停用、等所有者看过差异再放行。所有者自己设的启用开关与级别不在冻结范围里，随时可改。（ADR-0293）
_Avoid_: 缓存的 tool 列表、快照（太泛）

**不可训练内容（No-training Content）**:
按对方条款只能送进不训练、不长期留存的模型的 connector 内容：Google 全部 Workspace connector（Gmail、Calendar、Drive）输出里的短标识与自由文本，以及读过它的 Run 里 bot 写的回答和写出的 [[Skill 版本]]（ADR-0307 §7.6）。当前模型不是[[不训练的模型]]时，bot 拿不到这类 connector，上下文里已有的这类内容也会被隐去。（ADR-0299）
_Avoid_: 敏感数据、隐私数据（太泛）、受限 scope（那是 Google 的 OAuth 分级，Calendar 不属于它却同样受约束）

**连接代理（Connector Proxy）**:
[[云电脑]]里的脚本读取 connector 数据的唯一通道：脚本按名字调用这个 bot 已授予的只读 tool，由所有者那边代为执行、把结果交回脚本，凭据始终不进电脑。只能读，不能写；不开放自加 MCP、Google 类 connector 与按次计费的 connector；[[桌面节点]]没有它。上下文里有[[不可训练内容]]时，bot 不能往云电脑里写东西。（ADR-0300）
_Avoid_: connector 网关、凭据代理（凭据从不经过它）、MCP 桥

**发布闸（Release Gate）**:
运维对某个 connector「对谁开放」的开关：关着时「连接」页不出现、不能新连、已有连接的 tool 对 bot 不可见也不执行。外部审核没过的 connector（v1 只有 Gmail）缺省关着，staging 可只放行内部测试所有者；同一个开关也用来紧急关停任何已上线的 connector。不是权益，与档位无关。（ADR-0291 §3.6 / ADR-0298 §3）
_Avoid_: feature flag（它管的是 connector 的可见与执行，不是某段代码）、「即将推出」（闸关时不展示）
