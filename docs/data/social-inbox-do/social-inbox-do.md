<!-- 生成文件，勿手改。改语义：docs/data/social-inbox-do/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build social-inbox-do -->
# SocialInbox DO 数据字典

> 每用户一个的会话列表投影：私信会话行 + 已加入的群条目（一个群一行），按用户的 rev 事件日志供列表 / 角标 / 多设备已读同步与续传。
>
> 消息、私信成员状态与私信已读游标归各会话的 SocialDirectConversation DO（权威）；群成员关系归 SocialGroup DO（本库存投影）；群消息与频道头归 SocialGroup DO（客户端拉取，不落本库）；用户资料归 USER_DB。

- 引擎：Cloudflare Durable Object SQLite（每用户一实例）；绑定：SOCIAL_INBOX → SocialInbox（apps/server/wrangler.jsonc）
- 迁移：`contexts/social/src/infrastructure/sqlite/inbox/inboxMigrations.ts`（v1、v2、v3、v4、v5、v6、v7、v8、v9、v10）
- 迁移指纹：`sha256:3ebafdd2ee6821fa`（语义层已对齐）
- 通用语言：[contexts/social/CONTEXT.md](../../../contexts/social/CONTEXT.md)
- 人读版：[social-inbox-do.html](./social-inbox-do.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- DO 名 = user_id；只收会话 DO 经 outbox 投来的行快照，按 (conversation_id, version) 幂等（只收更大的 version）。
- 每次行变更同事务 last_rev + 1 并写一条 inbox_log；客户端带 rev 游标续传，早于 pruned_through_rev 即全量重建。
- schema 迁移只追加；INBOX_SCHEMA_MIGRATIONS 与 DO class migrations 由 apps/server 的 doMigrations 快照闸守。
- 群条目（v6，ADR-0281 §3）：成员关系由群 DO 经 outbox 投来，按 (group_id, version) 幂等；加入时按当时各频道 head 初始化游标。已读 / 置顶 / 通知级别是本人私有事实，只写本库。
- 群事件与私信事件共用 inbox_meta.last_rev 一个 rev 空间，客户端只认一个游标；inbox_group_log 的 entry_json 为 NULL = 已退出 / 被移出。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 收件箱投影 | 我的会话列表长什么样、变到哪了 | `daily_counters` `inbox_entries` `inbox_group_digests` `inbox_group_entries` `inbox_group_log` `inbox_group_mentions` `inbox_group_reads` `inbox_log` `inbox_meta` |
| 迁移账本 | 库结构到了哪一版 | `schema_migrations` |
| 推送同步 | 读过之后要不要通知其他设备撤通知、校准角标 | `inbox_read_sync_meta` `inbox_read_sync_pending` `outbox` |

## 聚合（DDD）

### InboxProjection

- 根：`inbox_meta`；成员表：`inbox_meta`、`inbox_entries`、`inbox_log`、`daily_counters`
- 一个用户的会话列表投影；可从会话 DO 重建。
- 领域对象：
  - `InboxEntryView` — `contexts/social/src/domain/value-objects/dmProtocol.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一会话只收更大的 version（幂等 / 乱序丢弃） | sql | applyInboxUpdate |
| 日志头只前进，保留下界不超过日志头 | db | inbox_meta CHECK / inbox_meta_forward_only |
| 行变更与事件日志同事务 | sql | applyInboxUpdate 的 transactionSync |

### SchemaMigration（辅助）

- 根：`schema_migrations`；成员表：`schema_migrations`
- 结构版本账本。

| 不变量 | 保证方 | 位置 |
|---|---|---|

### DmReadSync（辅助）

- 根：`inbox_read_sync_meta`；成员表：`inbox_read_sync_meta`、`inbox_read_sync_pending`
- 已读后跨设备撤通知的合并队列；丢了只影响尽力而为的撤销，App 回前台会全量对账。
- 领域对象：
  - `noteInboxRead / takeInboxReadSync` — `contexts/social/src/application/inbox/inboxReadSync.ts`
  - `readAdvanced` — `contexts/social/src/domain/dm/dmPushPolicy.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每用户 30 秒最多排一条同步（在途期间只记行） | domain | noteInboxRead |
| 取走与清空在途标记同事务 | sql | takeInboxReadSync 的 transactionSync |

### GroupInboxProjection

- 根：`inbox_group_entries`；成员表：`inbox_group_entries`、`inbox_group_reads`、`inbox_group_log`、`inbox_group_mentions`、`inbox_group_digests`
- 我加入的群与按频道的已读位置；成员关系可从群 DO 重建，已读 / 置顶 / 通知级别是本人私有事实。
- 领域对象：
  - `GroupInboxEntryView` — `contexts/social/src/domain/value-objects/groupInboxProtocol.ts`
  - `groupUnreadCount / groupActivityAt` — `contexts/social/src/domain/calculators/groupInboxView.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一群只收更大的投影 version（幂等 / 乱序丢弃） | sql | applyGroupMembership |
| 已读游标只前进，同一 seq 重报不写事件 | sql | markGroupChannelRead |
| 置顶上限 5 对私信行与群条目共用 | sql | setGroupPinned |
| 公开群不能设 all（只有 mentions / none） | domain | setGroupNotify |

### Outbox（辅助）

- 根：`outbox`；成员表：`outbox`
- 收件箱外发的事务 outbox：推送意图与收件箱变更同成同败，至少一次投递。不是业务实体，机制由 `@sigla/durable-work` 唯一实现。
- 领域对象：
  - `enqueue / drainOutbox / nextOutboxDueAt` — `packages/durable-work/src/outbox.ts`：入表、投递与退避、下次到期
  - `SocialInbox.enqueuePush / armOutbox / alarm` — `apps/server/src/routes/social/SocialInbox.ts`：同事务入表、alarm 只往前拨、`runAlarm` 投递
  - `SOCIAL_PUSH_TOPIC / pushOutboxSinks` — `apps/server/src/platform/outboxSinks.ts`：topic 声明与按车道选 Queue 的 sink

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 推送意图与收件箱变更同成同败；更新没生效（重复 / 乱序）不入队 | sql | `SocialInbox.applyConversationUpdate` / `applyGroupMention` / `applyGroupDigest` / `scheduleReadSync` 的 `transactionSync` |
| 同 topic 同合并键的活行至多一条 | db | 部分唯一索引 `outbox_coalesce`（`coalesce_key IS NOT NULL AND dead_at IS NULL`） |
| 满 maxAttempts 次失败置 dead，onDead 只回调一次 | sql | `drainOutbox` 只取 `dead_at IS NULL` 的行 |
| 载荷入表前过 topic schema | domain | `enqueue` 里 `topic.schema.parse` |

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `daily_counters` — 日计数

按 UTC 日的计数（请求额度、收发计数），归请求防垃圾票（SIGLA-2138）写入，当前无写入。

聚合：InboxProjection · 主键：(day, counter) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `day` | TEXT | PK | UTC 日 YYYY-MM-DD。 | 1 |
| `counter` | TEXT | PK | 计数名。 | 1 |
| `value` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(value >= 0) | 计数值。 | 1 |

### `inbox_entries` — 会话行

每会话一行投影：最后一条消息摘要、未读缓存（及其基于的已读位置）、分区与本人的列表操作。

聚合：InboxProjection · 主键：(conversation_id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `conversation_id` | TEXT | PK | 会话 ID（= SocialDirectConversation DO 名）。 | 1 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('dm','group')) | dm / group。 | 1 |
| `peer_id` | TEXT |  | 私信对方 user_id；群为 NULL。 | 1 |
| `version` | INTEGER | NOT NULL · CHECK(version >= 1) | 产出这行的会话 head.version；幂等判据。 | 1 |
| `last_seq` | INTEGER | NOT NULL · CHECK(last_seq >= 0) | 会话最后消息 seq。 | 1 |
| `last_message_id` | TEXT |  | 最后一条消息的 message_id；NULL = 还没人发言（列表不显示）。 | 1 |
| `last_sender_id` | TEXT |  | 最后一条消息发送者。 | 1 |
| `preview` | TEXT | CHECK(preview IS NULL OR length(preview) <= 120) | 最多 120 字的单行预览；软删消息为 NULL。 | 1 |
| `last_message_at` | TEXT |  | 最后一条消息时刻（排序用）。 | 1 |
| `read_seq` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(read_seq >= 0) | 算 unread_count 时本人的 last_read_seq。 | 1 |
| `unread_count` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(unread_count >= 0) | 会话 DO 按本人已读 / 清空游标算好的未读数（缓存，权威在会话 DO）。 | 1 |
| `folder` | TEXT | NOT NULL · CHECK(folder IN ('primary','requests','spam')) | primary / requests / spam；本人对该会话是 request 状态时为 requests。 | 1 |
| `pinned_at` | TEXT |  | 本人置顶时刻；NULL = 未置顶。置顶行排在列表最前（SIGLA-2140）。 | 1 |
| `muted_until` | TEXT |  | 静音到期时刻（1h / 8h 为具体时刻，永久 = 哨兵 9999-12-31T23:59:59.999Z）；NULL = 未静音（SIGLA-2140）。推送与角标如何受静音影响见 SIGLA-2143。 | 1 |
| `hidden_at` | TEXT |  | 本人隐藏时刻（屏蔽时写入，解屏蔽时清空，SIGLA-2141）；非 NULL 的行不进列表。清空记录不走这列，走会话 DO 的清空游标（SIGLA-2140）。 | 1 |
| `rev` | INTEGER | NOT NULL · CHECK(rev >= 1) | 最后一次变更这行的事件 rev。 | 1 |
| `request_signal` | TEXT | CHECK(request_signal IS NULL OR request_signal IN ('reported','link','new_account')) | 待接受请求被判「可能是垃圾」的依据：reported（被多人举报）/ link（请求带外链）/ new_account（新账户）；NULL = 不是垃圾格，或已接受（SIGLA-2138）。 | 2 (ALTER) |
| `last_message_unsent` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(last_message_unsent IN (0, 1)) | 最后一条消息是否已被发送者撤回（1 = 已撤回）；列表预览据此显示「消息已撤回」，preview 同时为 NULL（SIGLA-2139）。 | 3 (ALTER) |
| `last_message_has_image` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(last_message_has_image IN (0,1)) | 最后一条是图片（v5）：纯图片消息没有正文，列表预览为空时显示「图片」；0 / 缺省 = 否。 | 5 (ALTER) |

索引：
- inbox_entries_recent (last_message_at DESC)

### `inbox_group_digests` — 群摘要

私密群 `all` 的最新一条摘要（ADR-0281 §6，SIGLA-2307）：每群只留最新一条，供 Queue 到点回查与列表更新。已读游标前进后自然不再推。

聚合：GroupInboxProjection · 主键：(group_id) · 引入：8

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `group_id` | TEXT | PK · FK→inbox_group_entries.group_id ON DELETE CASCADE | 所属群（PK + FK → inbox_group_entries，退群随条目删除）。 | 8 |
| `message_id` | TEXT | NOT NULL | 摘要里最后一条消息 clientMessageId（推送意图回查用）。 | 8 |
| `channel_id` | TEXT | NOT NULL | 最后一条所在频道。 | 8 |
| `seq` | INTEGER | NOT NULL · CHECK(seq >= 1) | 最后一条的频道序号；> read_seq 才算未读。 | 8 |
| `message_count` | INTEGER | NOT NULL · CHECK(message_count >= 1) | 这一窗合并的条数。 | 8 |
| `preview` | TEXT |  | 最后一条正文前 120 字；纯图片 / 已删为 NULL。 | 8 |
| `at` | TEXT | NOT NULL | 最后一条发送时刻（ISO）。 | 8 |
| `received_at` | INTEGER | NOT NULL | 收件箱落库时刻（epoch ms），按它清 30 天前的旧摘要。 | 8 |

索引：
- inbox_group_digests_received (received_at)

### `inbox_group_entries` — 群条目

每群一行（ADR-0281 §1：一个群一个列表条目，不是每频道一行）。成员关系与群资料由群 DO 投影；通知级别 / 置顶 / 最后已读是本人私有状态。

聚合：GroupInboxProjection · 主键：(group_id) · 引入：6

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `group_id` | TEXT | PK | 群 ID（grp_ + ULID）= SocialGroup DO 名。 | 6 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 160) | 群名快照（随成员关系投影更新）。 | 6 |
| `role` | TEXT | NOT NULL · CHECK(role IN ('owner','admin','moderator','member')) | 我在群里的角色（owner / admin / moderator / member）；无行 = 未加入。 | 6 |
| `visibility` | TEXT | NOT NULL · CHECK(visibility IN ('public','private')) | public / private（决定可选通知级别）。 | 6 |
| `joined_at` | TEXT | NOT NULL | 加入时刻；排序键 activityAt 的基准之一。 | 6 |
| `archived_at` | TEXT |  | 群归档时刻；非 NULL 时条目只读、不计新未读（ADR-0280 §5）。 | 6 |
| `notify` | TEXT | NOT NULL · DEFAULT 'mentions' · CHECK(notify IN ('all','mentions','none')) | 通知级别：all / mentions / none（公开群只有 mentions / none；默认 mentions）。 | 6 |
| `pinned_at` | TEXT |  | 本人置顶时刻；与私信行共用 5 个上限。 | 6 |
| `last_read_at` | TEXT |  | 我最后一次标已读的时刻（ordering activityAt 的一项）。 | 6 |
| `version` | INTEGER | NOT NULL · CHECK(version >= 1) | 产出这行的群 DO 投影版本；幂等判据。 | 6 |
| `rev` | INTEGER | NOT NULL · CHECK(rev >= 0) | 最后一次变更这行的事件 rev（与 inbox_entries 共用日志头）。 | 6 |
| `muted_until` | TEXT |  | 限时静音到期时刻（ISO；1 / 8 小时）；NULL = 没静音。到期前推送与角标按 none（ADR-0281 §6，SIGLA-2293）。 | 7 (ALTER) |
| `state` | TEXT | NOT NULL · DEFAULT 'active' · CHECK(state IN ('active','invited')) | active / invited（v8，SIGLA-2307）：invited = 别人邀请我进群、在 Requests 分区等接受；不计未读、不进角标、不推送。接受后由成员关系投影改回 active。 | 8 (ALTER) |
| `invited_at` | TEXT |  | 收到群邀请的时刻（排序键；只有 invited 行有）。 | 8 (ALTER) |
| `invited_by` | TEXT |  | 邀请人 user_id（展示名由壳现取公开资料）。 | 8 (ALTER) |
| `invite_expires_at` | TEXT |  | 群邀请过期时刻（ISO）；NULL = 不过期。 | 8 (ALTER) |
| `invitation_id` | TEXT |  | 这条群邀请的 ID（接受 / 拒绝时回传）。 | 8 (ALTER) |
| `invite_icon_url` | TEXT |  | 邀请行的群图标读路径快照（SIGLA-2329）；只有 state = invited 时有，接受后清 NULL。 | 9 (ALTER) |
| `invite_member_count` | INTEGER |  | 邀请发出时的群成员数快照（SIGLA-2329）；只有 state = invited 时有。 | 9 (ALTER) |
| `invite_inviter_name` | TEXT |  | 邀请人展示名快照（公开昵称，没有则用户名；Worker 从公开资料取，SIGLA-2329）；只有 state = invited 时有。 | 9 (ALTER) |

索引：
- inbox_group_entries_pinned (pinned_at) WHERE pinned_at IS NOT NULL

### `inbox_group_log` — 群事件日志

群条目的变更事件，与 inbox_log 共用 rev 空间；保留 7 天或随日志头裁剪。entry_json = NULL 表示已退出 / 被移出。

聚合：GroupInboxProjection · 主键：(rev) · 引入：6

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `rev` | INTEGER | PK · CHECK(rev >= 1) | 事件序号 = 变更时的 inbox_meta.last_rev。 | 6 |
| `group_id` | TEXT | NOT NULL | 被变更的群。 | 6 |
| `entry_json` | TEXT |  | 变更后整条快照（GroupInboxEntryView）；NULL = 删行。 | 6 |
| `at` | INTEGER | NOT NULL | 写入时刻（epoch ms），按龄裁剪。 | 6 |

索引：
- inbox_group_log_at (at)

### `inbox_group_mentions` — 群提及

群 DO 经提及 outbox 送来的 @ 与回复（ADR-0281 §3，SIGLA-2293）：@ 数 = 频道游标之后的条数，「跳到下一条 @」按 seq 找，Queue 到点回查推送也读它。屏蔽了发送者的提及不落库。

聚合：GroupInboxProjection · 主键：(group_id, message_id) · 引入：7

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `group_id` | TEXT | PK · FK→inbox_group_entries.group_id ON DELETE CASCADE | 所属群（FK → inbox_group_entries，退群随条目删除）。 | 7 |
| `message_id` | TEXT | PK | 引发提及的消息（clientMessageId）；与 group_id 一起做幂等键。 | 7 |
| `channel_id` | TEXT | NOT NULL | 频道 ID。 | 7 |
| `seq` | INTEGER | NOT NULL · CHECK(seq >= 1) | 该消息在频道里的序号；> 该频道 read_seq 才算未读。 | 7 |
| `sender_id` | TEXT | NOT NULL | 发送者 user_id。 | 7 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('mention','reply')) | mention = 被 @；reply = 被回复（等同一次提及）。 | 7 |
| `preview` | TEXT |  | 正文前 120 字（推送预览 / 桌面通知；上不上锁屏看推送预览设置）。 | 7 |
| `at` | TEXT | NOT NULL | 消息发送时刻（ISO），排序键 activityAt 的一项。 | 7 |
| `received_at` | INTEGER | NOT NULL | 收件箱落库时刻（epoch ms），按它清 30 天前的旧提及。 | 7 |

索引：
- inbox_group_mentions_position (group_id, channel_id, seq)
- inbox_group_mentions_received (received_at)

### `inbox_group_reads` — 群已读游标

按（群, 频道）的已读位置（ADR-0281 §3）：加入时从当时各频道 head 开始，之后只前进；加入后新建的频道缺省 0（内容都算新）。

聚合：GroupInboxProjection · 主键：(group_id, channel_id) · 引入：6

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `group_id` | TEXT | PK · FK→inbox_group_entries.group_id ON DELETE CASCADE | 所属群（FK → inbox_group_entries，随条目删除）。 | 6 |
| `channel_id` | TEXT | PK | 频道 ID（ch_ + ULID）。 | 6 |
| `read_seq` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(read_seq >= 0) | 读到该频道的哪个 seq；未读 = Σ(lastSeq − read_seq)，下限 0。 | 6 |

### `inbox_log` — 事件日志

按用户有序的行变更事件，客户端带 rev 续传；保留 7 天或 1000 条。

聚合：InboxProjection · 主键：(rev) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `rev` | INTEGER | PK · CHECK(rev >= 1) | 事件序号 = 变更时的 inbox_meta.last_rev。 | 1 |
| `conversation_id` | TEXT | NOT NULL | 被变更的会话。 | 1 |
| `entry_json` | TEXT | NOT NULL | 变更后整行快照（InboxEntryView）。 | 1 |
| `at` | INTEGER | NOT NULL | 写入时刻（epoch ms），按龄裁剪。 | 1 |

索引：
- inbox_log_at (at)

### `inbox_meta` — 日志头

单行：日志最新 rev 与保留下界。

聚合：InboxProjection · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 恒为 1。 | 1 |
| `last_rev` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(last_rev >= 0) | 最后一条事件的 rev；新事件 = last_rev + 1。 | 1 |
| `pruned_through_rev` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(pruned_through_rev >= 0 AND pruned_through_rev <= last_rev) | rev ≤ 它的事件已删；游标早于它的客户端拿全量快照。 | 1 |

触发器：
```sql
CREATE TRIGGER inbox_meta_forward_only BEFORE UPDATE ON inbox_meta
WHEN NEW.last_rev < OLD.last_rev OR NEW.pruned_through_rev < OLD.pruned_through_rev
BEGIN
  SELECT RAISE(ABORT, 'inbox_meta only moves forward');
END
```

种子行：`[{"id":1,"last_rev":0,"pruned_through_rev":0}]`

### `inbox_read_sync_meta` — 已读同步节流

单行：每用户 30 秒最多排一条已读同步（尾部合并）。queued_at 非空 = 已有在途的同步消息（outbox 行或已投进 Queue），期间的已读只记行不再排；超过 5 分钟未被取走视为丢失，下一次已读重排。

聚合：DmReadSync · 主键：(id) · 引入：4

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 恒为 1。 | 4 |
| `queued_at` | INTEGER |  | 在途同步的排队时刻（epoch 毫秒）；NULL = 没有在途的。与 `dm_read` 入 outbox 同一事务写（markInboxReadSyncQueued）。 | 4 |
| `sent_at` | INTEGER |  | 上次被 Queue 消费取走的时刻；NULL = 从未同步过。下一条的延迟 = sent_at + 30 秒 − 现在。 | 4 |

种子行：`[{"id":1,"queued_at":null,"sent_at":null}]`

### `inbox_read_sync_pending` — 待同步已读

自上次跨设备同步以来本人读过的私信会话（SIGLA-2143）。收件箱判到已读位置前进（readAdvanced）就记一行；Queue 里的 dm_read 消息到点时整批取走，用来给其他设备发静默推送撤通知。

聚合：DmReadSync · 主键：(conversation_id) · 引入：4

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `conversation_id` | TEXT | PK | 读过的会话 ID（dm_…）；每会话一行，重复读只刷新时刻。 | 4 |
| `read_at` | INTEGER | NOT NULL | 最后一次读的时刻（epoch 毫秒），取走时按它倒序、最多 30 个。 | 4 |

### `outbox` — 推送 outbox

收件箱的推送意图与已读同步（topic `social_push`：私信 / 群 @ / 回复 / 摘要意图与 `dm_read`）。与收件箱变更同一 `transactionSync` 入表（更新没生效就不入），alarm 里 `drainOutbox` 按 `pushLaneOf` 投进 social 车道，投成功即删行（`@sigla/durable-work`，ADR-0330 §3，SIG-131）。

聚合：Outbox · 主键：(id) · 引入：10

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 行 id = 投出信封的 `id`（UUID），消费方按它或载荷的 `intentId` 去重 | 10 |
| `topic` | TEXT | NOT NULL | topic 名；本 DO 只有 `social_push`（sink 在 `apps/server/src/platform/outboxSinks.ts`） | 10 |
| `coalesce_key` | TEXT |  | 合并键：只有声明了 `coalesceKey` 的 topic 才有值；推送 topic 不合并，恒 NULL | 10 |
| `payload_json` | TEXT | NOT NULL | 入表时已过 topic schema 校验的载荷 JSON：只有不透明 ID、seq 与种类，名字与预览在投递那一刻回查 | 10 |
| `trace_json` | TEXT |  | 入表时的 `TraceCarrier` JSON；SIG-55 / SIG-56 接线前恒 NULL | 10 |
| `created_at` | INTEGER | NOT NULL | 首次入表时刻（ms） | 10 |
| `due_at` | INTEGER | NOT NULL | 下次可投时刻（ms）：入表 = 当刻 + 延迟（私信 / 群推送 10 秒、已读同步 = 尾部合并窗口剩余），失败后 = 当刻 + 指数退避（含抖动，封顶 10 分钟） | 10 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 | 已失败次数；满 `maxAttempts`（默认 12）置 dead | 10 |
| `last_error` | TEXT |  | 最近一次失败的异常类名（不记 message）；成功前为 NULL 或上次失败值 | 10 |
| `dead_at` | INTEGER |  | 置 dead 的时刻；NULL = 还在投。dead 行不再被取、不算下次到期，保留 7 天后由 drain 顺带删 | 10 |

索引：
- UNIQUE outbox_coalesce (topic, coalesce_key) WHERE coalesce_key IS NOT NULL AND dead_at IS NULL
- outbox_due (due_at) WHERE dead_at IS NULL

### `schema_migrations` — 迁移账本

已应用的 schema 版本。

聚合：SchemaMigration · 主键：(version) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `version` | INTEGER | PK | 迁移版本号。 | 1 |
| `applied_at` | TEXT | NOT NULL | 应用时刻，ISO TEXT。 | 1 |

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| migrateChannelSchema | `schema_migrations` `inbox_meta` | batch | `contexts/social/src/infrastructure/sqlite/migrate.ts` | 构造函数同步跑 INBOX_SCHEMA_MIGRATIONS；v1 初始化日志头。 |
| applyInboxUpdate | `inbox_meta` `inbox_entries` `inbox_log` | batch | `contexts/social/src/application/inbox/inboxProjection.ts` | 会话 DO 的投递入口（SocialInbox.applyConversationUpdate）；同事务 upsert 行、记事件、按保留裁剪。 待处理请求超过 500 条时把最旧的折进 spam（只改 folder / rev，不丢行）。 |
| setInboxHidden | `inbox_entries` `inbox_log` | batch | `contexts/social/src/application/inbox/inboxActions.ts` | 屏蔽联动的隐藏 / 恢复（SocialInbox.setHidden，SIGLA-2141）：只改 hidden_at 并记事件；行还不存在就什么都不做，等会话 DO 投递。 |
| consumeDailyQuota | `daily_counters` | batch | `contexts/social/src/application/inbox/inboxDailyQuota.ts` | 请求日额度：UTC 日 + 计数器取一格；未到上限才 +1（SIGLA-2138）。 |
| noteInboxRead | `inbox_read_sync_pending` | single | `contexts/social/src/application/inbox/inboxReadSync.ts` | SocialInbox.scheduleReadSync 的 `transactionSync` 里调用（已读位置前进时）；返回要排的延迟秒数或 null。 |
| markInboxReadSyncQueued | `inbox_read_sync_meta` | single | `contexts/social/src/application/inbox/inboxReadSync.ts` | 与 `dm_read` 入 outbox 同一 `transactionSync` 记在途时刻（SIG-131）：同成同败，不留假的在途。 |
| takeInboxReadSync | `inbox_read_sync_pending` `inbox_read_sync_meta` | batch | `contexts/social/src/application/inbox/inboxReadSync.ts` | Queue 消费 dm_read 时经 SocialInbox.takeReadSync 调用：取走全部待同步、清在途、记 sent_at。 |
| applyGroupMembership | `inbox_group_entries` `inbox_group_reads` `inbox_group_log` `inbox_meta` | batch | `contexts/social/src/application/inbox/groupInbox.ts` | 群 DO 经 outbox 投来的成员关系（SocialInbox.applyGroupMembership，SIGLA-2290）：加入时按各频道 head 初始化游标；role = null 删条目并记删行事件。 |
| markGroupChannelRead | `inbox_group_reads` `inbox_group_entries` `inbox_group_log` `inbox_meta` | batch | `contexts/social/src/application/inbox/groupInbox.ts` | 收件箱 WS 的 markGroupRead（约 1 秒节流由客户端做）：只前进，写 last_read_at 并广播给本人所有在线连接（多设备同步）。 |
| setGroupPinned / setGroupNotify | `inbox_group_entries` `inbox_group_log` `inbox_meta` | batch | `contexts/social/src/application/inbox/groupInbox.ts` | 群置顶（与私信共用 5 个上限）与通知级别（公开群 mentions / none）；改完广播群条目帧。 |
| applyGroupMention | `inbox_group_mentions` `inbox_meta` `inbox_group_entries` `inbox_group_log` | batch | `contexts/social/src/application/inbox/groupInbox.ts` | 按 (群, 消息) 幂等落库 + 顺带清 30 天前的旧提及 + 写群条目事件；推送判定（级别 / 静音 / 归档 / 游标）同一份条目快照。 |
| setGroupMuted | `inbox_group_entries` `inbox_meta` `inbox_group_log` | batch | `contexts/social/src/application/inbox/groupInbox.ts` | 限时静音 1h / 8h / 取消；同一到期时刻幂等。 |
| enqueue | `outbox` | batch | `packages/durable-work/src/outbox.ts` | 只在 SocialInbox 收件箱变更的 `transactionSync` 里调（`enqueuePush`）；首次到期 = 入表 + 延迟 |
| drainOutbox | `outbox` | single | `packages/durable-work/src/outbox.ts` | SocialInbox.alarm 里：投成功按 id DELETE；失败 UPDATE attempts / due_at / last_error，满次置 dead_at |

## 跨库 / 链上引用（无外键）

- `inbox_entries.conversation_id` ↔ SocialDirectConversation DO（DO 名）：权威在会话 DO，经 outbox 最终一致。
- `inbox_entries.peer_id` ↔ USER_DB users.user_id：展示名 / 头像由客户端经 users 公开资料取。
- `inbox_group_entries.group_id` ↔ SocialGroup DO（DO 名）：群资料与成员关系的权威；经 outbox 最终一致。
- `inbox_group_reads.channel_id` ↔ SocialGroup DO group_channels.channel_id：频道头的权威；客户端经 GET /inbox/group-heads 拉取，不落本库。
- `outbox.payload_json` ↔ `PUSH_SOCIAL_QUEUE`（social 车道）的 outbox 信封 `{ id, topic, payload, trace }` → apps/server 推送消费：至少一次：alarm 投递，失败退避重试，满 12 次置 dead；server 按 `intentId` 去重（SIG-131）

## 保留与清理

- `inbox_group_digests`：每群只留最新一条；收 30 天前的旧摘要时清理，退群随条目级联删除。
- `inbox_entries`：随会话永久保留（隐藏 / 清空归会话管理票）。
- `inbox_log`：保留 7 天或最近 1000 条，每次写入时裁剪（pruneInboxLog）。
- `inbox_meta`：单行永久。
- `daily_counters`：按 UTC 日一行的请求额度计数；30 天前的行由后续清理票处置，当前不裁。
- `schema_migrations`：永久保留已应用版本。
- `inbox_read_sync_pending`：每次同步整批删除；Queue 消息丢失时留到下一次已读的同步一起取走。
- `inbox_read_sync_meta`：单行永久。
- `inbox_group_entries`：随成员关系保留；退出 / 被移出即删行（同时删 inbox_group_reads 并记删行事件）。
- `inbox_group_reads`：随群条目级联删除。
- `inbox_group_log`：与 inbox_log 共用保留策略：7 天或最近 1000 条，每次写入时裁剪（pruneInboxLog）。
- `inbox_group_mentions`：保留 30 天（按 received_at，每次收提及时顺带清）；退群随条目删除。
- `outbox`：投成功即删；dead 行保留 7 天（OUTBOX_DEAD_RETENTION_MS）供运营查看，之后由 drain 顺带删

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `inbox_entries.preview` | personal | 只推给本人的收件箱 WS。 |
| `inbox_log.entry_json` | personal | 含预览。 |

未列出的字段视为 internal。

## 业务流程

### ↓ 投递一行

1. 会话 DO alarm 调 applyConversationUpdate；version 不大于已存即丢弃。
2. 同事务 last_rev + 1、upsert inbox_entries、写 inbox_log，按保留裁剪。
3. 推增量帧给在线的收件箱 WS。

### ↻ 客户端续传

1. 先接受 WS（订阅），再按 ?rev= 出同步帧：保留内给 delta（每会话最新一版），否则 reset 全量。
2. 之后的变更一律增量帧；客户端按 rev 去重合并。

### ⚑ 请求额度与垃圾格（SIGLA-2138）

1. 发送者在 Worker 侧过门槛后向自己的 SocialInbox DO 取一格当日额度；到上限回 429。
2. 请求行带 request_signal 落到 requests / spam；超过 500 条待处理时最旧的折进 spam。
3. 发起者接受 / 回复后请求行回 primary。

## 设计要点

- **为什么是投影**：见 ADR-0252 §14：权威在会话 DO，收件箱只为列表 / 角标的实时与续传；丢了可重建。

## 关系图

```mermaid
erDiagram
  inbox_group_entries ||--o{ inbox_group_digests : "group_id"
  inbox_group_entries ||--o{ inbox_group_mentions : "group_id"
  inbox_group_entries ||--o{ inbox_group_reads : "group_id"
  daily_counters {
    TEXT day PK
    TEXT counter PK
    INTEGER value
  }
  inbox_entries {
    TEXT conversation_id PK
    TEXT kind
    TEXT peer_id
    INTEGER version
    INTEGER last_seq
    TEXT last_message_id
    TEXT last_sender_id
    TEXT preview
    TEXT last_message_at
    INTEGER read_seq
    INTEGER unread_count
    TEXT folder
    TEXT pinned_at
    TEXT muted_until
    TEXT hidden_at
    INTEGER rev
    TEXT request_signal
    INTEGER last_message_unsent
    INTEGER last_message_has_image
  }
  inbox_group_digests {
    TEXT group_id PK
    TEXT message_id
    TEXT channel_id
    INTEGER seq
    INTEGER message_count
    TEXT preview
    TEXT at
    INTEGER received_at
  }
  inbox_group_entries {
    TEXT group_id PK
    TEXT name
    TEXT role
    TEXT visibility
    TEXT joined_at
    TEXT archived_at
    TEXT notify
    TEXT pinned_at
    TEXT last_read_at
    INTEGER version
    INTEGER rev
    TEXT muted_until
    TEXT state
    TEXT invited_at
    TEXT invited_by
    TEXT invite_expires_at
    TEXT invitation_id
    TEXT invite_icon_url
    INTEGER invite_member_count
    TEXT invite_inviter_name
  }
  inbox_group_log {
    INTEGER rev PK
    TEXT group_id
    TEXT entry_json
    INTEGER at
  }
  inbox_group_mentions {
    TEXT group_id PK
    TEXT message_id PK
    TEXT channel_id
    INTEGER seq
    TEXT sender_id
    TEXT kind
    TEXT preview
    TEXT at
    INTEGER received_at
  }
  inbox_group_reads {
    TEXT group_id PK
    TEXT channel_id PK
    INTEGER read_seq
  }
  inbox_log {
    INTEGER rev PK
    TEXT conversation_id
    TEXT entry_json
    INTEGER at
  }
  inbox_meta {
    INTEGER id PK
    INTEGER last_rev
    INTEGER pruned_through_rev
  }
  inbox_read_sync_meta {
    INTEGER id PK
    INTEGER queued_at
    INTEGER sent_at
  }
  inbox_read_sync_pending {
    TEXT conversation_id PK
    INTEGER read_at
  }
  outbox {
    TEXT id PK
    TEXT topic
    TEXT coalesce_key
    TEXT payload_json
    TEXT trace_json
    INTEGER created_at
    INTEGER due_at
    INTEGER attempts
    TEXT last_error
    INTEGER dead_at
  }
  schema_migrations {
    INTEGER version PK
    TEXT applied_at
  }
```
