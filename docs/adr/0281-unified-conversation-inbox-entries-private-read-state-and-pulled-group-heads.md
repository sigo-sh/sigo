---
status: accepted
date: 2026-11-10
supersedes: []
amends:
  - 0237-unified-conversation-protocol-and-store-package
  - 0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection
superseded_by: []
amended_by: []
codified_in: []
---

# 0281. 统一会话模型：收件箱按条目合并三种会话、群的已读位置归本人收件箱、群头拉取不推送

Date: 2026-11-10

## Status

Accepted（2026-11-10，SIGLA-2279，群聊 v1 wayfinder map SIGLA-2272；大佬授权 agent「结合产品形态与技术栈、借鉴开源与闭源竞品、不考虑历史负担、不怕改动大、按最佳实践」代拍）。输入：大群竞品调研（SIGLA-2274，`docs/research/group-chat/large-group-competitors.md`，分支 `research/group-chat-competitors`）、[ADR-0278](./0278-group-chat-domain-model-groups-channels-members-roles.md)（领域模型）、[ADR-0279](./0279-group-chat-storage-topology-group-do-authority-fanout-shards-r2-archive.md)（存储拓扑）、[ADR-0280](./0280-group-chat-auto-group-lifecycle-binding-materialize-archive.md)（自动群生命周期）。

修订 [ADR-0237](./0237-unified-conversation-protocol-and-store-package.md) 决策 3 / 4 / 5：`ConversationSummary` 的身份、排序键与未读口径（§4–§6）。修订 [ADR-0252](./0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection.md)：§10 列表筛选加 Groups、§14 收件箱 DO 增管群条目（§3），并回答其 Consequences「大群以后改为收件箱打开时拉取」——没有阈值，所有群一律拉取（§5）。细化 ADR-0278 §4 / §11 与 ADR-0279 §1 / §2 留给本票的三件事：会话列表怎么组成、群未读的协议、私信是否迁到群拓扑。

## Context

ADR-0237 让 Bot 线程、私信、群频道共用一个会话列表，前提是「群频道 = 每频道一个 SocialChannel DO，`last_message_seq − last_read_seq`」。群聊 v1 把这个前提推翻了：

- 群下有多个频道，自动群按 10 万成员 / 每秒 50 条设计；
- ADR-0279 定了两条硬约束：**已读游标不进群 DO**，**群 DO 的每条消息不得按成员扇出**，只有 @ 与回复经 outbox 写到被提及者的收件箱；
- 地图定了推送口径：已加入的群默认只在被 @ / 被回复时推送，其余只计未读；私密群可由用户改成全部推送。

这样一来，ADR-0252 那套「会话 DO 每条消息经 outbox 推到双方收件箱、收件箱算未读」的路径对群不成立：收件箱 DO 收不到群的每条消息。同时，若群行按最新消息时间排序，一个热门自动群每秒都在更新，会把私信和 Bot 线程一直压在下面。

竞品（SIGLA-2274）：Telegram `dialog` 与 Mattermost `Channels.Type` 把私信与群放在同一个列表结构里，读状态字段一致；没人为大群的每个成员写收件箱；Discord 群按「点 + @ 数」显示，不显示总未读数。

## Decision

### 1. 两个词分开：会话是消息流，收件箱条目是列表里的一行

- **会话（Conversation）**：有自己的序号与已读位置的一条消息流——Bot 线程、私信会话、群里的一个频道（沿用 ADR-0278 §11）。`@sigla/conversation-store` 的 store、本地副本、待发送队列都按会话建，键仍是 `ConversationKey { source, id }`；群频道的键是 `{ source: 'group', id: channelId }`，`channelId` 全局唯一（ULID），不拼群 ID。
- **收件箱条目（Inbox Entry）**：会话列表里的一行。Bot 线程、私信会话各是一个条目；**一个群是一个条目**，不是每个频道一个。群条目汇总该用户能看到的全部频道，点进去落到上次看的频道（没看过就是默认频道）。
- 对 Bot 与私信，条目和会话一一对应；只有群是「一个条目、多个会话」。频道级的未读点在群页的频道栏里显示，不进列表。

### 2. 列表的组成

- **进列表的**：Bot 线程；已接受的私信会话；已加入的群（含已归档、还没删除的群，只读、不计新未读，ADR-0280 §5）。
- **不进列表的**：没加入的公开群（访客不是成员，ADR-0278 §3）；虚群；被移出或封禁的群（条目随之删除）。
- **请求分区**（ADR-0252 的 `requests` / `spam`）多收一类：**群邀请**（ADR-0278 §7）。群邀请是 `source = 'group'`、状态为「已邀请」的条目，显示群资料与「接受 / 拒绝」，接受即成员；不计未读、不推送，与消息请求同口径。入群申请不进申请人或审批人的列表，审批在群的管理面板里做。
- **筛选**：在 ADR-0252 §10 的 All / Bot / People / Requests 上加 **Groups**。不做「大群折叠」或单独的群文件夹：§4 的排序键已经让不需要注意的群自然下沉。
- **置顶**：上限 5（ADR-0252 §6）对全部条目共用，群也能置顶。
- **每人最多加入 500 个群**（Telegram 同量级）。这条约束 §5 的拉取一次的大小；满了要先退一个。

### 3. 已读位置：共享事实住会话的权威，私有事实住本人那一侧

判据是「这个已读位置有没有别人要看」：

| 会话 | 已读位置是 | 权威 |
| --- | --- | --- |
| 私信会话 | 共享事实（对方能看到已读回执，ADR-0252 §5） | 私信会话 DO（不变，ADR-0252 §12） |
| 群频道 | 私有事实（群里没有已读回执、没有「谁读了」） | 本人的 **SocialInbox DO** |
| Bot 线程 | 私有事实（所有者私有） | BotOwner DO（不变，ADR-0229 §2） |

- 群的按人状态全部放进收件箱 DO，按 ADR-0279 §1 的分工：
  - **成员关系投影**：我加入了哪些群、角色、加入时间、归档状态。由群 DO 在加入 / 退出 / 移出 / 封禁 / 角色变更时经 outbox 写入，按 `(groupId, version)` 幂等。这是按人的事件，不是按消息的事件。
  - **已读游标**：每个（群, 频道）一个 `read_seq`，只前进。加入时，outbox 事件带上当时各频道的 head，游标从那里开始，不会一进群就几千条未读；加入后新建的频道游标缺省为 0（新频道的内容都算新）。
  - **提及**：@ 与回复经群 DO outbox 到达，逐条记下（群、频道、seq、消息 ID、时间），保留 30 天。@ 数 = 该频道游标之后的提及条数，支持「跳到下一条 @」。被提及者屏蔽了发送者时，收件箱 DO 丢弃这条提及，不计数、不推送。
  - **通知级别**（§6）。
- **标已读**：客户端在会话里停留或滚到底后节流（约 1 秒）发 `markGroupRead(groupId, channelId, seq)`，走收件箱 WS 到本人的收件箱 DO。写压力只随这个人自己的阅读增长，不落到群 DO。多设备经收件箱 `inbox_log` 同步。
- 话题（ADR-0278 §10）启用时，游标键扩成（群, 频道, 话题），本 ADR 不展开。

### 4. 排序：按「最后一次值得我注意的时刻」，不是按最新消息

`ConversationSummary` 新增排序键 `activityAt`，列表排序改为 `pinnedAt DESC, activityAt DESC`（同刻按 `source` / `id` 稳定排，两壳一致）。`lastMessageAt` 只用于显示。

- Bot 线程、私信会话：`activityAt = lastMessageAt`。
- 群：
  - 通知级别 `all`：`activityAt` = 群里最新一条消息的时间；
  - `mentions` / `none`：`activityAt` = max（我最后一次读或发、我最后一次被 @ / 回复、加入时间）。

所以一个热门自动群只有在我参与、或有人找我时才浮上来。这条规则替代了「大群折叠」：判据是用户自己的注意力，不是群的人数。

### 5. 群的未读：群头一律拉取，只有 @ 与回复实时推

- **群头（Group Heads）**：一个群里各频道当前的 `{ channelId, audience, lastSeq, lastMessageAt }`，外加整群最新一条消息的预览（发送者 + 前 120 字，只取受众为全体成员的频道）和 `@全体` 标记的序号。
- **不按人推群头，没有成员数阈值。** 所有群一条路径：
  - 客户端调 `GET /social/inbox/group-heads`。Worker 先问本人的收件箱 DO 拿已加入的群与角色（不信客户端给的群列表，免得被拿来探测私密群），再逐群读群头；
  - 每个群的群头经 Cache API 缓存 5 秒，未命中才向群 DO 要。一个热门群每个机房每 5 秒至多被打一次，不随成员数增长；
  - 受众为 staff 的频道，只返回给角色是 moderator 及以上的人。
- **拉取时机**：App 进前台、列表可见时立即拉一次，之后每 20 秒一次；列表不可见就不拉。正在看某个群时，这个群的群头由扇出分片实时给（ADR-0279 §2 的被动频道帧），不靠拉取。
- **未读数** = Σ（该频道 `lastSeq` − 我的 `read_seq`），只算我能看到的频道，下限 0。它会把我自己发的、已被删的消息也算进去，这一点与 Mattermost 相同，不另修正；显示上限 99+。
- **实时的只有两类事件**，都经收件箱 WS 推：@ / 回复（群 DO outbox → 收件箱 DO），和私密群里通知级别为 `all` 的人收到的消息摘要（§6）。其余群活动最多晚 20 秒出现在列表上，这是有意的取舍：这些活动按地图本就不推送，也不需要秒级。
- 这回答了 ADR-0252 Consequences 里「大群改为打开时拉取」的问题：没有阈值，所有群都拉取。只给小群开按人推送就是第二条代码路径，ADR-0279 §1 已经否决过同类做法。

### 6. 通知级别：一个轴替代「静音」

`ConversationSummary.muted` 换成 `notify: 'all' | 'mentions' | 'none'`，同一个字段同时决定推送、列表显示与角标。限时静音（1 小时 / 8 小时）= 到期前按 `none` 处理。

| 条目 | 可选级别 | 默认 |
| --- | --- | --- |
| Bot 线程 | `all` / `none` | `all` |
| 私信会话 | `all` / `none` | `all`（ADR-0252 §9） |
| 公开群 | `mentions` / `none` | `mentions` |
| 私密群 | `all` / `mentions` / `none` | `mentions` |

- **列表显示**：`all` → 显示未读数；`mentions` → 有未读只显示一个点，有 @ 时显示 @ 数；`none` → 不显示未读，@ 数照常显示但不推送。
- **角标**（Chats tab 与 App 图标，同一个数）：`all` 的条目计未读数，`mentions` 的条目计 @ 数，`none` 计 0；`requests` / `spam` 分区不计（ADR-0252 不变）。
- **推送**：`mentions` 只在被 @ / 被回复时推；`all` 每条都推。`@全体` 不按人计数（ADR-0279 §2），v1 只在列表与会话里高亮，**不推送**。
- **私密群的 `all`**：这是唯一需要群 DO 按人送消息的情况。通知级别的权威在本人收件箱 DO；群 DO 只持有「本群选了 `all` 的成员」这一份镜像（收件箱 DO 经 outbox 写过去）。群 DO 对这些人按人合并：每人每群每 60 秒至多送一次「N 条新消息 + 最后一条预览」到其收件箱 DO，收件箱据此更新条目并决定推送。私密群上限 5000 人，最坏每秒约 83 次 RPC，在单 DO 预算内。公开群不提供 `all`，所以自动群永远不会走这条路。

### 7. 私信留在自己的 DO，只在协议与列表层统一

- 私信**不迁**到群 DO + 扇出分片的拓扑，也不建模成「两人私密群」。两人会话没有扇出问题，而消息请求的状态机、已读回执、正在输入、清空记录都是私信专属，放进群模型只会给群加一堆永远为空的分支。统一发生在会话协议（`@sigla/conversation-store`）、收件箱条目与 `ConversationSummary`，存储不合并（ADR-0237 已定的原则）。
- **只属于私信的规则**留在私信：消息请求与垃圾格、请求门槛与额度、已读回执、正在输入、清空记录、私信策略、私信撤权。群条目恒在 `primary` 分区（群邀请除外，§2）。
- **只属于群的规则**留在群：频道、访客、角色、处置、`@全体`、通知级别 `mentions`。
- **屏蔽**在群里的口径：不阻止对方在群里发言（群是公共空间），客户端把被屏蔽者的消息折叠成「已屏蔽用户的消息」；他的 @ 与回复不计数、不推送（§3）。与 [ADR-0282](./0282-group-chat-moderation-sync-rules-trust-tiers-reports-appeals.md) §8 同口径。
- **命名随本票迁移**（ADR-0278 §11 交代的）：
  - `SocialChannel` DO 现在只服务私信，改名 `SocialDirectConversation`。DO class 改名用 Wrangler 的 `renamed_classes` 迁移，存量私信数据原样保留，不做数据搬迁；
  - `SocialChannelConnector` → `DirectConversationConnector`；群频道新增 `GroupChannelConnector`（走领票 + 扇出分片 + HTTP 补拉，ADR-0279 §3 / §7）；
  - D1 里私信对的行从 `channels` 拆到 `direct_conversations`，`channels` / `channel_members` 只剩群的投影或随 ADR-0279 §4 重建。

### 8. 与 `packages/conversation-store` 的关系

本包仍然没有领域不变量，只改契约形状：

- `ConversationKey` 不变（`source: 'bot' | 'dm' | 'group'`），群的 `id` 是 `channelId`。
- `ConversationSummary` 代表**收件箱条目**：群的 `id` 是 `groupId`。字段变化：
  - 加 `activityAt`（排序键，§4）；
  - 加 `mentionCount`（§3）；
  - `muted: boolean` 换成 `notify`（§6）；
  - 加 `state: 'active' | 'invited' | 'archived'`（群邀请、归档群，§2；Bot 与私信恒 `active`）。
- `sortConversationSummaries` 与 `conversationBadgeCount` 按 §4 / §6 改写，仍是两壳调用的唯一一份。
- `useConversationList()` 仍在两壳合并 Bot 与 social 两条摘要流；social 那一条由收件箱 WS 的私信 / 群条目加上 §5 拉到的群头合成，合成规则住 `contexts/social`，不进本包。

## Considered Options

- **一个频道一个列表条目**（Slack、Mattermost 的形状）：否决。自动群有默认频道、staff 频道、可能还有公告频道，一个群在列表里占三行；Discord 与 Telegram forum 都按群一行、频道在群内。
- **群的已读游标放群 DO**：ADR-0279 已否决（1 万在线每 10 秒报一次就是每秒 1,000 次写）。
- **群的已读游标放 D1**：否决。标已读是按人的高频写，进全局单写点等于重犯 ADR-0252 修掉的问题。
- **私信的已读游标也挪到收件箱 DO**，三种会话一个规则：否决。已读回执要让对方看到，游标在会话 DO 里，发送、标已读、回执都是一次本地写；挪走就要把回执再经 outbox 送回会话 DO，多一跳只为字面统一。
- **成员数低于阈值的群按人推群头**（ADR-0252 原设想）：否决。两条代码路径；阈值附近的群（比如从 499 人涨到 501 人）行为突变；且与 ADR-0279「消息不按成员扇出」冲突。
- **群 DO 节流后向全体成员推群头**（比如每 10 秒一次）：否决。10 万成员的群每 10 秒 10 万次 RPC，而这些人大多根本没在看列表。
- **列表显示群的总未读数**（Telegram 默认）：否决。热门自动群几分钟就上千，数字没有信息量还制造焦虑；按通知级别决定是数字、点还是不显示（Discord 的做法）。
- **按最新消息时间排序全部条目**：否决，见 Context。
- **把私信建模成两人私密群**（Mattermost `D` 与 `O/P` 同表）：否决，见 §7。Mattermost 能同表是因为它没有群 DO / 扇出分片这一层，私信放进去不需要额外的东西；Sigla 放进去要背上整套扇出拓扑。
- **Bot 线程也投影进 SocialInbox DO**，列表只走一条 WS：否决。破坏 social ⊥ bot（ADR-0237）；两条摘要流在壳里合并的成本很低。
- **`@全体` 在 v1 推送**：否决。要么按成员扇出，要么接 Queues 做 10 万级批量推送管线，两者都不值得为 v1 做；只有 staff 能发 `@全体`（SIGLA-2282 定），先只高亮。

## Consequences

- `SocialInbox DO` 加 schema：群条目（成员关系投影、归档态）、按频道的游标表、提及表（30 天）、通知级别；以及一个 outbox，用于把私密群的 `all` 订阅镜像写回群 DO。私信的现有表不动。
- 群 DO（ADR-0279）多两样：outbox 里的成员关系事件带上加入时的频道 head；私密群 `all` 订阅镜像与按人 60 秒合并的摘要投递。
- 新接口：`GET /social/inbox/group-heads`；收件箱 WS 新 RPC `markGroupRead`；新帧：群条目变更、提及到达、`all` 摘要到达。
- `@sigla/conversation-store` 的 `ConversationSummary` 变形是破坏性改动，Bot 摘要与私信摘要一起改；两壳列表渲染要支持「点 / @ 数 / 数字」三种未读样式与群邀请条目。
- `SocialChannel` → `SocialDirectConversation` 的 DO 改名要先在 testnet 跑通 `renamed_classes` 迁移，确认存量私信可读，再上 mainnet。
- map 的 fog「私信迁移路径」收窄为这一次改名迁移，没有数据搬迁。
- 非 @ 的群活动在列表上最多晚 20 秒，属于有意的取舍；如果上线后用户普遍反馈「列表不够实时」，再评估由收件箱 WS 代为订阅群头。
