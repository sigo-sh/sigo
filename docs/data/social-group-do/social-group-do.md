<!-- 生成文件，勿手改。改语义：docs/data/social-group-do/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build social-group-do -->
# SocialGroup DO 数据字典

> 每群一个的写入权威：群资料、成员行、频道目录、本群全部频道的消息定序与落库、投影 outbox（ADR-0279 §1）。
>
> WebSocket 连接归扇出分片 SocialGroupFanout（无持久状态）；按人的已读位置 / 通知偏好归 SocialInbox DO；群目录与「我加入的群」投影归 SOCIAL_DB；用户资料归 USER_DB；金融状态归 HL。

- 引擎：Cloudflare Durable Object SQLite（每群一实例）；绑定：SOCIAL_GROUP → SocialGroup（apps/server/wrangler.jsonc）
- 迁移：`contexts/social/src/infrastructure/sqlite/group/groupMigrations.ts`（v1、v2、v3、v4、v5、v6、v7、v8、v9、v10、v11、v12、v13、v14、v15、v16、v17、v18、v19、v20、v21、v22、v23、v24、v25、v26、v27）
- 迁移指纹：`sha256:52d3fc9a6becd857`（语义层已对齐）
- 通用语言：[contexts/social/CONTEXT.md](../../../contexts/social/CONTEXT.md)
- 人读版：[social-group-do.html](./social-group-do.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- DO 名 = 群 ID（grp_ + ULID，与 HL 无关）；Worker 先验形状再 getByName。
- 所有写入在 transactionSync 内完成；要写回 D1 的变更同事务写一行 outbox（每个目标只留最新一版），alarm 投递、成功删行、失败指数退避。
- 消息定序：先 UPDATE group_channels.last_seq + 1，再插 seq = 新 last_seq 的消息行；顺序错了触发器 ABORT。先落库，再推给扇出分片。
- 时间为服务端 ISO UTC TEXT；message_id 是客户端 clientMessageId（ULID 幂等键），群内唯一。
- schema 迁移只追加（GROUP_SCHEMA_MIGRATIONS），由 apps/server 的 doMigrations 快照闸守。
- 成员关系变更除 D1 投影外，同时排一份 `inbox:` 目标的本人收件箱投影（含加入时各频道 head），ADR-0281 §3 / SIGLA-2290。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 群与成员 | 谁在群里、什么角色、群有哪些频道 | `group_archive_erased_senders` `group_archive_erasures` `group_archive_segments` `group_archived_attachments` `group_bans` `group_channels` `group_invitations` `group_invite_links` `group_join_requests` `group_members` `group_profile` |
| 频道消息 | 消息按什么顺序落库 | `group_media_uploads` `group_message_activity` `group_message_attachments` `group_message_reactions` `group_messages` `group_pins` |
| 投影投递 | 哪些变更还没写回 D1 | `group_all_subscribers` `group_digest_queue` `media_delete_outbox` `outbox` |
| 迁移账本 | 库结构到了哪一版 | `schema_migrations` |
| 发送规则 | 谁能在什么条件下发言、被拒后怎么冷却 | `group_blocked_terms` `group_channel_send_state` `group_governance_audit` `group_link_hosts` `group_member_notices` `group_message_reports` `group_platform_config` `group_report_counters` `group_send_state` |

## 聚合（DDD）

### Group

- 根：`group_profile`；成员表：`group_profile`、`group_members`、`group_channels`、`group_messages`、`outbox`、`group_message_reactions`、`group_pins`、`group_media_uploads`、`group_message_attachments`、`media_delete_outbox`、`group_archive_segments`、`group_archive_erasures`、`group_archive_erased_senders`、`group_archived_attachments`、`group_bans`、`group_message_activity`、`group_send_state`、`group_channel_send_state`、`group_link_hosts`、`group_blocked_terms`、`group_governance_audit`、`group_member_notices`、`group_message_reports`、`group_report_counters`、`group_invite_links`、`group_join_requests`、`group_invitations`、`group_all_subscribers`、`group_digest_queue`、`group_platform_config`
- 一个群一个写入 DO：成员资格、角色、频道与消息定序在同一事务里判定与写入（ADR-0279 §1）。
- 领域对象：
  - `角色梯子` — `contexts/social/src/domain/group/groupRoles.ts`
  - `频道受众与发言权` — `contexts/social/src/domain/group/groupChannels.ts`
  - `群用例` — `contexts/social/src/application/group/groupAuthority.ts`
  - `群消息动作` — `contexts/social/src/application/group/groupMessageActions.ts`
  - `群图片规则` — `contexts/social/src/domain/group/groupMedia.ts`
  - `群图片用例` — `contexts/social/src/application/group/groupMedia.ts`
  - `归档规则（封段判据 / 段 key / 抹除）` — `contexts/social/src/domain/group/groupArchive.ts`
  - `归档用例` — `contexts/social/src/application/group/groupArchive.ts`
  - `抹除用例` — `contexts/social/src/application/group/groupArchiveErasure.ts`
  - `群处置权限矩阵与折叠` — `contexts/social/src/domain/group/groupModeration.ts`
  - `群处置用例` — `contexts/social/src/application/group/moderation/groupGovernance.ts`
  - `治理审计与通知落库` — `contexts/social/src/application/group/moderation/groupGovernanceStore.ts`
  - `群管理权限矩阵` — `contexts/social/src/domain/group/management/groupManagement.ts`
  - `群频道与角色管理用例` — `contexts/social/src/application/group/management/groupManagement.ts`
  - `自建群保留期删除` — `contexts/social/src/application/group/management/groupRetention.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 至多一个 owner | db | group_members_one_owner |
| 自建群恰好一个用户 owner，owner 退群须先转让 | domain | createUserGroup / leaveGroupMember（OWNER_MUST_TRANSFER） |
| 恰好一个默认频道，受众恒 members | db | group_channels_one_default / group_channels CHECK |
| 消息先 bump 频道序号再插入，seq 不可变、只前进 | db | group_messages_append_at_head / group_messages_identity_immutable / group_channels_seq_forward_only |
| 消息只能离开热窗口进入已封段（sealed）的归档；其余一律软删 | db | group_messages_leave_only_when_sealed |
| 发言资格现场判定：非成员 NOT_MEMBER、公告频道非 staff CHANNEL_READ_ONLY、归档 GROUP_ARCHIVED | domain | groupPostDenialOf（postGroupMessage） |
| 同一 clientMessageId 重发幂等 | db | group_messages.message_id UNIQUE + postGroupMessage 回读 |
| 每人每种表情只有一行；每条消息至多 20 种 | db | group_message_reactions PK (channel_id, seq, user_id, emoji) + reactToGroupMessage（GROUP_REACTION_KIND_LIMIT） |
| 只有作者能编辑 / 删除自己的消息，编辑限发出后 15 分钟 | domain | editGroupMessage / unsendGroupMessage（NOT_SENDER / EDIT_WINDOW_CLOSED） |
| 置顶要 moderator 及以上，每频道至多 50 条 | domain | setGroupPin（FORBIDDEN / PIN_LIMIT） |
| 引用目标必须同频道且未删除 | domain | postGroupMessage（REPLY_NOT_FOUND） |
| 一条消息至多 4 张图、位置唯一 | db | group_message_attachments PK (channel_id, seq, position) + position CHECK 0–3 |
| 上传票据一次性：发送即删票据行，只认本人、本频道、已完成、未过期 | domain | resolveGroupAttachmentTokens / attachGroupUploads |
| 只有公开群全体成员频道里 visible 且未删的图签公开 URL | domain | groupMediaSignable（groupMediaSigningTargets） |
| 归档段每频道从 seq 1 起首尾相接、无缺口 | db | group_archive_segments_contiguous / group_archive_segments_last |
| 已归档（含 sealing）消息只读：编辑 / 表情拒 MESSAGE_ARCHIVED；作者撤回走抹除通路 | domain | groupMessageArchived（groupMessageActions） |
| 每频道最新一条永远留在热窗口（群头预览） | domain | groupArchive.hotCandidates（seq < last_seq） |
| hot_bytes 与热窗口消息同步 | db | group_messages_hot_bytes_insert / _update / _delete |
| 高一级才能处置低一级：moderator 不能禁言 moderator，admin 不能移出 admin；运营可处置任何人 | domain | groupModerationDenial |
| 禁言上限：moderator ≤ 7 天，admin / owner / 运营 ≤ 28 天；AutoMod 固定 10 分钟 | domain | groupTimeoutLimitSeconds |
| 被处置者一定收到通知；删 / 待审保留消息快照供申诉复核 | domain | moderateGroupMessage / moderateGroupMember（writeGroupMemberNotice / writeGroupGovernanceAudit） |
| groupChannels / groupManagement | undefined |  |
| domain | undefined |  |

### SchemaMigration（辅助）

- 根：`schema_migrations`；成员表：`schema_migrations`
- 结构版本账本。

| 不变量 | 保证方 | 位置 |
|---|---|---|

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `group_all_subscribers` — all 订阅镜像

私密群选了「全部消息」的成员镜像（ADR-0281 §6，SIGLA-2307）：权威在本人收件箱 DO，经 RPC 写回；群 DO 据此按人合并 60 秒摘要。

聚合：Group · 主键：(user_id) · 引入：16

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 订阅者 user_id（成员）。 | 16 |
| `subscribed_at` | TEXT | NOT NULL | 最近一次改为 all 的时刻；退订 / 退群删行。 | 16 |

### `group_archive_erased_senders` — 按发送者的抹除记录

账号注销抹除本群里某人的全部消息：热窗口逐条软删，已归档的记这一行（读路径按发送者过滤），全部段标待重写，全部重写完后删行。

聚合：Group · 主键：(user_id) · 引入：7

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 被抹除的用户。 | 7 |
| `erased_at` | TEXT | NOT NULL | 抹除时刻。 | 7 |

### `group_archive_erasures` — 已归档消息的抹除记录

审核删除一条已归档消息时先记一笔：读路径（Worker 读 R2 段后）立即按它抹掉正文；alarm 把本频道的待重写段全写回 R2 后删行，不留永久覆盖表（ADR-0279 §6）。

聚合：Group · 主键：(channel_id, seq) · 引入：7

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel_id` | TEXT | PK | 所属频道。 | 7 |
| `seq` | INTEGER | PK · CHECK(seq >= 1) | 被抹的消息序号。 | 7 |
| `erased_at` | TEXT | NOT NULL | 抹除时刻（墓碑的 deletedAt 取它，原已撤回的保留原时刻）。 | 7 |

### `group_archive_segments` — 归档段索引

热窗口外迁到 R2 的段（ADR-0279 §6，SIGLA-2296）：每频道从 seq 1 起首尾相接，每段 ≤ 1,000 个序号、跨度 ≤ 1 小时。先记 sealing（这段从此只读）→ 写 R2 → 同一事务改 sealed 并删热窗口行。R2 key = group-archive/<群>/<频道>/<首>-<尾>.r<redact_rev>.ndjson.gz。

聚合：Group · 主键：(channel_id, first_seq) · 引入：7

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel_id` | TEXT | PK · FK→group_channels.channel_id | 所属频道。 | 7 |
| `first_seq` | INTEGER | PK · CHECK(first_seq >= 1) | 段内第一个序号（= 上一段 last_seq + 1，触发器守）。 | 7 |
| `last_seq` | INTEGER | NOT NULL | 段内最后一个序号（含）。 | 7 |
| `state` | TEXT | NOT NULL · CHECK(state IN ('sealing','sealed')) | sealing = 已选定、R2 尚未写成（这段只读，热窗口行仍在）；sealed = R2 已写好、热窗口行已删。 | 7 |
| `redact_rev` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(redact_rev >= 0) | 段内容版本：抹除重写一次 +1，进 R2 key；读计划按它拼 key。 | 7 |
| `dirty_rev` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(dirty_rev >= 0) | 抹除把这段标脏的次数（每次 +1）。 | 7 |
| `rewritten_rev` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(rewritten_rev >= 0) | 已重写落地的 dirty_rev；dirty_rev > rewritten_rev = 待重写。 | 7 |
| `created_at` | TEXT | NOT NULL | 选定封段（sealing）的时刻，ISO 8601 UTC。 | 7 |
| `sealed_at` | TEXT |  | R2 写成、改 sealed 的时刻；sealing 时 NULL。 | 7 |

表级 CHECK：`last_seq >= first_seq`；`(state = 'sealed') = (sealed_at IS NOT NULL)`；`rewritten_rev <= dirty_rev`

索引：
- UNIQUE group_archive_segments_last (channel_id, last_seq)

触发器：
```sql
CREATE TRIGGER group_archive_segments_contiguous BEFORE INSERT ON group_archive_segments
WHEN NEW.first_seq IS NOT COALESCE((SELECT MAX(last_seq) FROM group_archive_segments WHERE channel_id = NEW.channel_id), 0) + 1
BEGIN
  SELECT RAISE(ABORT, 'group_archive_segments: segments must be contiguous from seq 1');
END
```

### `group_archived_attachments` — 已归档消息的图片元数据

封段时从 group_message_attachments 搬来（消息行离开热窗口，外键挂不住）：会话读（私密群 / staff 频道）按它判可读并定位对象，抹除按它把对象交给删除 outbox。

聚合：Group · 主键：(message_id, position) · 引入：7

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `message_id` | TEXT | PK | 消息 ID（客户端 clientMessageId）。 | 7 |
| `position` | INTEGER | PK · CHECK(position BETWEEN 0 AND 3) | 图片位次 0–3。 | 7 |
| `channel_id` | TEXT | NOT NULL | 所属频道（取受众判可读）。 | 7 |
| `seq` | INTEGER | NOT NULL | 消息序号（按序号抹除时定位）。 | 7 |
| `sender_id` | TEXT | NOT NULL | 发送者（注销抹除按它删）。 | 7 |
| `object_key` | TEXT | UQ · NOT NULL | R2 对象 key（group-media/…）。 | 7 |
| `mime` | TEXT | NOT NULL · CHECK(mime IN ('image/jpeg','image/png','image/webp')) | 图片类型。 | 7 |
| `moderation` | TEXT | NOT NULL · CHECK(moderation IN ('visible','held','removed')) | 封段那一刻消息的审核状态快照；只有 visible 可读。 | 7 |

索引：
- UNIQUE (约束) (object_key)
- group_archived_attachments_message (channel_id, seq)
- group_archived_attachments_sender (sender_id)

### `group_bans` — 群封禁名单

群页读路径的门（ADR-0279 §7，SIGLA-2297）：被封禁者领不到票、读不到历史 / 快照，群页只显示「你已被本群封禁」。处置流程、谁封的与原因类别由 SIGLA-2305 写入 group_governance_audit。

聚合：Group · 主键：(user_id) · 引入：8

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 被封禁的 user_id（群内唯一）。 | 8 |
| `banned_at` | TEXT | NOT NULL | 封禁时刻（ISO UTC）。 | 8 |
| `reason` | TEXT |  | 封禁原因（自由文本，审计展示用；可空）。 | 8 |
| `banned_by` | TEXT |  | 执行封禁的 staff user_id（SIGLA-2305）；旧行 NULL。 | 14 (ALTER) |
| `reason_code` | TEXT |  | 封禁原因类别（spam / harassment / scam / illegal / impersonation / other / automod）；自由文本在 reason。 | 14 (ALTER) |

### `group_blocked_terms` — 群屏蔽词

群自维护的屏蔽词（ADR-0282 §2 R10，SIGLA-2303）：只支持字面词与 `*` 通配（≤ 500 条），写路径整份校验；比对前做 NFKC + 小写 + 去零宽 + 同形字折叠。平台词表在代码里（正则，带版本），对所有人生效。

聚合：Group · 主键：(term) · 引入：13

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `term` | TEXT | PK · CHECK(length(term) BETWEEN 1 AND 200) | 词条原文（1–200 字符；`*` 当通配，其余字符按字面；去重后存 PK）。 | 13 |
| `created_at` | TEXT | NOT NULL | 写入时刻（ISO UTC）。 | 13 |

### `group_channel_send_state` — 频道慢速基线

每人每频道的慢速模式基线（ADR-0282 §2 R4）：上一次成功发言的时刻。慢速按「同一人在同一频道」判，跨频道不互相限速。

聚合：Group · 主键：(channel_id, user_id) · 引入：12

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel_id` | TEXT | PK · FK→group_channels.channel_id | 频道 ID。 | 12 |
| `user_id` | TEXT | PK | 发送者用户 ID。 | 12 |
| `last_sent_at` | INTEGER | NOT NULL | 该人在该频道上一次成功发言的时刻（epoch ms）。 | 12 |

### `group_channels` — 频道目录

本群的频道：只有受众与发言权两个属性；恰好一个默认频道（受众恒 members，不可删）。删除是软删（deleted_at），历史消息与归档段随群保留 / 到期删除。last_seq 是该频道的定序计数器，last_message_at 是最近一条消息时刻（群头拉取要）。

聚合：Group · 主键：(channel_id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel_id` | TEXT | PK | 频道 ID（ch_ + ULID）。 | 1 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 40) | 频道名；默认频道为 general。 | 1 |
| `audience` | TEXT | NOT NULL · CHECK(audience IN ('members','staff')) | members（成员，公开群含访客）/ staff（moderator 及以上）。 | 1 |
| `post_policy` | TEXT | NOT NULL · CHECK(post_policy IN ('everyone','staff')) | everyone / staff（公告频道）。 | 1 |
| `is_default` | INTEGER | NOT NULL · CHECK(is_default IN (0,1)) | 1 = 默认频道，不可删，至多一个。 | 1 |
| `position` | INTEGER | NOT NULL · DEFAULT 0 | 排序位。 | 1 |
| `last_seq` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(last_seq >= 0) | 最后一条消息的序号，只前进；hello 帧与群头都读它。 | 1 |
| `created_at` | TEXT | NOT NULL | 建频道时刻。 | 1 |
| `last_message_at` | TEXT |  | 最近一条消息的时刻（发消息同事务写）；NULL = 还没人发言。群头（`GET /inbox/group-heads`）与强度预览读它（v2，SIGLA-2290）。 | 2 (ALTER) |
| `hot_bytes` | INTEGER | NOT NULL · DEFAULT 0 | 热窗口里本频道消息的字节估算（每行 128 B + 正文 / 卡片 / 提及 / 引用摘要的字节）；触发器随消息增删改维护，全群合计超 4 GB 时不等 72 小时就封段。 | 7 (ALTER) |
| `slow_mode_seconds` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(slow_mode_seconds IN (0,5,10,30,60,300,900,3600,21600)) | 慢速模式档位（秒）：0 / 5 / 10 / 30 / 60 / 300 / 900 / 3600 / 21600（ADR-0282 §2 R4）。自动群默认频道 5 秒；自建群默认 0。staff 与可信成员豁免。 | 12 (ALTER) |
| `deleted_at` | TEXT |  | 软删时刻（SIGLA-2308）；NULL = 活跃。删掉的频道不进群视图 / 领票 / 读路径。 | 17 (ALTER) |

表级 CHECK：`is_default = 0 OR audience = 'members'`

索引：
- group_channels_active (position, channel_id) WHERE deleted_at IS NULL
- UNIQUE group_channels_one_default (is_default) WHERE is_default = 1

触发器：
```sql
CREATE TRIGGER group_channels_seq_forward_only BEFORE UPDATE ON group_channels
WHEN NEW.last_seq < OLD.last_seq
BEGIN
  SELECT RAISE(ABORT, 'group_channels.last_seq only moves forward');
END
```

### `group_digest_queue` — 摘要队列

私密群 `all` 的 60 秒摘要合并窗口（ADR-0281 §6，SIGLA-2307）：每人一行，窗口内累加条数、保留最后一条预览；到期由 `flushDueGroupDigests` 搬进通用 outbox（topic group_digest）投给本人收件箱 DO。不是外发队列（v26 起）。

聚合：Group · 主键：(user_id) · 引入：16

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 收件人 user_id（PK）。 | 16 |
| `window_started_at` | INTEGER | NOT NULL | 窗口开始时刻（epoch ms，第一条未发消息）。 | 16 |
| `message_count` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(message_count >= 0) | 窗口内合并的条数（含最后一条）。 | 16 |
| `last_message_id` | TEXT | NOT NULL | 最后一条消息 clientMessageId。 | 16 |
| `last_channel_id` | TEXT | NOT NULL | 最后一条所在频道。 | 16 |
| `last_seq` | INTEGER | NOT NULL · CHECK(last_seq >= 1) | 最后一条的频道序号。 | 16 |
| `last_at` | TEXT | NOT NULL | 最后一条发送时刻（ISO）。 | 16 |
| `preview` | TEXT |  | 最后一条正文前 120 字；纯图片 / 已删为 NULL。 | 16 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(attempts >= 0) | v26 起不再使用（重试归 outbox），恒为 0。 | 16 |
| `next_attempt_at` | INTEGER | NOT NULL | 窗口到期时刻（epoch ms）。 | 16 |

索引：
- group_digest_queue_due (next_attempt_at)

### `group_governance_audit` — 群治理审计

群内处置的审计（ADR-0282 §4，SIGLA-2305）：谁、对谁、做了什么、原因、期限；删消息 / 标待审时存被处置消息快照（正文、卡片、提及、币种标签、链接、附件元数据），供申诉复核。保留 1 年。

聚合：Group · 主键：(audit_id) · 引入：14

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `audit_id` | TEXT | PK | 审计 ID（ULID）。 | 14 |
| `action` | TEXT | NOT NULL · CHECK(action IN ( 'message_remove','message_hold','message_release','member_timeout','member_untimeout','member_kick','member_ban','member_unban','slow_mode', 'group_flag','group_ban','group_unban','group_config','group_merge','group_moderator' )) | 动作：message_remove / message_hold / message_release / member_timeout / member_untimeout（提前解除禁言，SIGLA-2334）/ member_kick / member_ban / member_unban / slow_mode / group_flag / group_ban / group_unban / group_config / group_merge / group_moderator。 | 14 |
| `actor_id` | TEXT | NOT NULL | 发起本次操作的账号：成员 / 运营账号 user_id、运营台 operatorId、system（AutoMod = automod）。 | 14 |
| `actor_kind` | TEXT | NOT NULL · CHECK(actor_kind IN ('member','operator','system')) | 处置者身份：member / operator / system。 | 14 |
| `actor_role` | TEXT | CHECK(actor_role IS NULL OR actor_role IN ('owner','admin','moderator','member')) | 处置时在群里的角色（成员处置才记）；运营 / 系统为 NULL。 | 14 |
| `operator_id` | TEXT |  | 运营人员的目录 ID（`operators.operator_id`，ADR-0283 §7，SIGLA-2312）；成员 / 系统处置为 NULL。 | 18 (ALTER) |
| `via` | TEXT | CHECK(via IS NULL OR via IN ('console','persona')) | 运营动作经哪个面：运营台 console / 运营账号 persona；非运营动作为 NULL。 | 18 (ALTER) |
| `target_user_id` | TEXT |  | 被处置者 user_id；慢速模式等无目标动作为 NULL。 | 14 |
| `channel_id` | TEXT |  | 被处置消息所在频道；成员处置为 NULL。 | 14 |
| `seq` | INTEGER |  | 被处置消息的频道内序号；成员处置为 NULL。 | 14 |
| `message_id` | TEXT |  | 被处置消息的 message_id（clientMessageId）；成员处置为 NULL。 | 14 |
| `reason` | TEXT | NOT NULL | 原因类别（spam / harassment / scam / illegal / impersonation / other / automod）。 | 14 |
| `detail` | TEXT |  | 处置者填的说明（≤ 500 字）；AutoMod 记触发的规则号。 | 14 |
| `expires_at` | TEXT |  | 期限（禁言到期）；其余动作为 NULL。 | 14 |
| `message_snapshot_json` | TEXT |  | 被处置消息快照 JSON（正文、卡片、提及、币种标签、链接、附件元数据；不含对象 key / 签名 URL）；标待审 / 解除也记。 | 14 |
| `created_at` | TEXT | NOT NULL | 处置时刻（ISO UTC）。 | 14 |
| `change_json` | TEXT |  | 运营动作改了什么（schema v24，SIGLA-2345）：{kind:label,label,on} / {kind:role,role} / {kind:override,field,from,to}；运营台据此写动作名，detail 仍是备注。非运营动作为 NULL。 | 24 (ALTER) |

索引：
- group_governance_audit_operator (operator_id, created_at) WHERE operator_id IS NOT NULL
- group_governance_audit_recent (created_at)
- group_governance_audit_target (target_user_id, created_at)

### `group_invitations` — 群邀请

成员邀请指定用户（ADR-0278 §7，SIGLA-2307）：接受才入群；受对方「群邀请策略」约束（策略在 Worker 判），7 天过期。邀请行经收件箱投影进对方 Requests 分区。

聚合：Group · 主键：(invitation_id) · 引入：16

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `invitation_id` | TEXT | PK | 邀请 ID（ULID，PK）。 | 16 |
| `inviter_id` | TEXT | NOT NULL | 邀请人 user_id（本群成员）。 | 16 |
| `invitee_id` | TEXT | NOT NULL | 被邀请人 user_id；同一人同时只有一条 pending。 | 16 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending','accepted','declined','revoked')) | pending / accepted / declined / revoked（过期在读路径按 revoked 处理）。 | 16 |
| `created_at` | TEXT | NOT NULL | 邀请时刻。 | 16 |
| `expires_at` | TEXT |  | 过期时刻（ISO）；NULL = 不过期。 | 16 |
| `decided_at` | TEXT |  | 接受 / 拒绝时刻。 | 16 |

索引：
- UNIQUE group_invitations_one_pending (invitee_id) WHERE status = 'pending'
- group_invitations_pending (created_at) WHERE status = 'pending'

### `group_invite_links` — 邀请链接

私密群的邀请链接（ADR-0278 §7，SIGLA-2307）：admin 及以上创建 / 撤销；过期与次数在此判定，链接只住群 DO，Worker 经 D1 的 group_invite_index 定位到这里。

聚合：Group · 主键：(token) · 引入：16

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `token` | TEXT | PK | 链接 token（ULID，PK）；URL 为 `/groups/invite/<token>`，D1 只存 token → group_id 的索引。 | 16 |
| `created_by` | TEXT | NOT NULL | 创建人 user_id（owner / admin）。 | 16 |
| `created_at` | TEXT | NOT NULL | 创建时刻。 | 16 |
| `expires_at` | TEXT |  | 过期时刻（ISO）；NULL = 不过期。 | 16 |
| `max_uses` | INTEGER | CHECK(max_uses IS NULL OR max_uses >= 1) | 最多成功加入次数；NULL = 不限。审批通过时才计一次。 | 16 |
| `uses` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(uses >= 0) | 已成功加入次数。 | 16 |
| `revoked_at` | TEXT |  | 撤销时刻；非 NULL = 失效（撤销优先于过期 / 用完报错）。 | 16 |

索引：
- group_invite_links_created (created_at DESC)

### `group_join_requests` — 入群申请

开了「需要审批」的私密群，经邀请链接进群时生成（ADR-0278 §7，SIGLA-2307）：只出现在管理面板，不进申请人的会话列表；同一用户同时只有一条 pending。

聚合：Group · 主键：(request_id) · 引入：16

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `request_id` | TEXT | PK | 申请 ID（ULID，PK）。 | 16 |
| `user_id` | TEXT | NOT NULL | 申请人 user_id；重复点链接幂等回同一行。 | 16 |
| `link_token` | TEXT | NOT NULL | 来源邀请链接 token（审批通过时给链接记一次使用）。 | 16 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending','approved','rejected')) | pending / approved / rejected。 | 16 |
| `created_at` | TEXT | NOT NULL | 申请时刻。 | 16 |
| `decided_by` | TEXT |  | 处置人 user_id（moderator 及以上）。 | 16 |
| `decided_at` | TEXT |  | 处置时刻。 | 16 |

索引：
- UNIQUE group_join_requests_one_pending (user_id) WHERE status = 'pending'
- group_join_requests_pending (created_at) WHERE status = 'pending'

### `group_link_hosts` — 群链接白名单

群追加的链接域名（ADR-0282 §2 R7，SIGLA-2303）：平台白名单在代码里（带着版本），群只能追加；追加时与发送判定时都恒拒平台黑名单（短链 / 邀请链接）。admin 及以上维护。

聚合：Group · 主键：(host) · 引入：13

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `host` | TEXT | PK · CHECK(length(host) BETWEEN 1 AND 253) | 规范化域名（小写、无端口 / 路径，1–253 字符；同域与子域都按它放行）。 | 13 |
| `created_at` | TEXT | NOT NULL | 追加时刻（ISO UTC）。 | 13 |

### `group_media_uploads` — 图片上传票据

一次性图片上传票据（PRD §E，SIGLA-2294）：Worker 验完魔数 / CSAM 后向群 DO 领票，写 R2 后标完成；发送时换成附件行并删除。对象 key 只住服务端，客户端只拿 token。

聚合：Group · 主键：(token) · 引入：5

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `token` | TEXT | PK | 发给客户端的随机票据（UUID），随消息发送时凭它换附件。 | 5 |
| `user_id` | TEXT | NOT NULL | 领票者；只有本人能用这张票。 | 5 |
| `channel_id` | TEXT | FK→group_channels.channel_id · NOT NULL | 领票时指定的频道；只能用在这个频道的消息上。 | 5 |
| `object_key` | TEXT | UQ · NOT NULL | 私有 R2 桶里的对象 key `group-media/<groupId>/<channelId>/<uploadUlid>`，永不出服务端。 | 5 |
| `mime` | TEXT | NOT NULL · CHECK(mime IN ('image/jpeg','image/png','image/webp')) | 按魔数判定的类型（不信 Content-Type）。 | 5 |
| `size` | INTEGER | NOT NULL · CHECK(size >= 0) | 编码后字节数（≤ 2 MB，完成时按实收覆盖）。 | 5 |
| `width` | INTEGER | CHECK(width IS NULL OR (width > 0 AND width <= 10000)) | 客户端报的宽（px）；缺省 / 非法 = NULL，只影响展示占位。 | 5 |
| `height` | INTEGER | CHECK(height IS NULL OR (height > 0 AND height <= 10000)) | 客户端报的高（px）；同 width。 | 5 |
| `created_at` | TEXT | NOT NULL | 领票时刻（ISO）。 | 5 |
| `expires_at` | TEXT | NOT NULL | 过期时刻（epoch ms，领票 + 10 分钟）；到点未用的由 alarm 回收进删除 outbox。 | 5 |
| `completed_at` | TEXT |  | 字节写进 R2 的时刻；NULL = 还没写完（不能随消息发送）。 | 5 |

索引：
- UNIQUE (约束) (object_key)
- group_media_uploads_expiry (expires_at)

### `group_member_notices` — 被处置者通知

被处置者本人的通知（ADR-0282 §4，SIGLA-2305）：原因类别、期限与申诉入口；群视图按 user_id 现读最近 20 条。封禁 / 移出 / 禁言 / 消息被删或待审 / 社交撤权都会写一条。

聚合：Group · 主键：(notice_id) · 引入：14

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `notice_id` | TEXT | PK | 通知 ID（ULID）。 | 14 |
| `user_id` | TEXT | NOT NULL | 收件人 user_id。 | 14 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ( 'message_removed','message_held','timeout','kick','ban','social_suspended' )) | 通知种类：message_removed / message_held / timeout / kick / ban / social_suspended。 | 14 |
| `reason` | TEXT | NOT NULL | 原因类别（与治理审计同一枚举；社交撤权为 social_suspension）。 | 14 |
| `expires_at` | TEXT |  | 期限（禁言到期）；其余为 NULL。 | 14 |
| `appealable` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(appealable IN (0,1)) | 1 = 可在 7 天内申诉（ADR-0282 §5）。 | 14 |
| `channel_id` | TEXT |  | 相关消息所在频道；成员处置为 NULL。 | 14 |
| `seq` | INTEGER |  | 相关消息的频道内序号；成员处置为 NULL。 | 14 |
| `created_at` | TEXT | NOT NULL | 通知时刻（ISO UTC）。 | 14 |

索引：
- group_member_notices_user (user_id, created_at)

### `group_members` — 成员行

成员 = 能发言的人（访客没有行）。加入插行、退出删行；角色梯子见 groupRoles。

聚合：Group · 主键：(user_id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 成员 user_id（PK）。 | 1 |
| `role` | TEXT | NOT NULL · CHECK(role IN ('owner','admin','moderator','member')) | owner > admin > moderator > member；至多一个 owner（部分唯一索引）。 | 1 |
| `joined_at` | TEXT | NOT NULL | 加入时刻。 | 1 |
| `trust_tier` | TEXT | CHECK(trust_tier IS NULL OR trust_tier IN ('new','standard','verified')) | 信任档快照（new / standard / verified，ADR-0282 §3）；旧行 / 坏值按 new 读（fail closed）。 | 12 (ALTER) |
| `trust_tier_at` | TEXT |  | 信任档快照的计算时刻（ISO）；24 小时有效，过期在下次领票时重算。 | 12 (ALTER) |
| `timed_out_until` | TEXT |  | AutoMod 自动禁言的到期时刻（ISO）；非空且未到期 → 发言回 TIMED_OUT，带剩余秒数。 | 12 (ALTER) |
| `social_suspended` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(social_suspended IN (0,1)) | 平台级社交撤权（ADR-0282 §8）的镜像：1 = 只能读，发言回 SOCIAL_SUSPENDED。领票时按 SOCIAL_DB 最新事实覆盖。 | 12 (ALTER) |
| `terms_accepted` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(terms_accepted IN (0,1)) | 社区规则同意的镜像（ADR-0282 §8）：0 = 首次发言回 TERMS_REQUIRED。加入 / 领票时按最新事实覆盖。 | 12 (ALTER) |
| `social_suspended_until` | TEXT |  | 社交撤权到期时刻的镜像（SOCIAL_DB social_settings.social_suspended_until，SIGLA-2345）；NULL = 无期限。发送路径按时刻惰性比较，到期即恢复，不占 alarm。 | 24 (ALTER) |

索引：
- group_members_joined_at (joined_at)
- UNIQUE group_members_one_owner (role) WHERE role = 'owner'

### `group_message_activity` — 消息活跃小时桶

单群近 24 小时的发消息计数（ADR-0284 §5，SIGLA-2301）：群 DO 在消息落库的同一事务里给当前小时 +1，并清掉 24 小时前的桶；目录投影（每 60 秒至多一次）求和写回 SOCIAL_DB group_directory.messages_24h。持久化而不是纯内存：DO 重启后排序信号不归零。

聚合：Group · 主键：(hour_bucket) · 引入：11

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `hour_bucket` | INTEGER | PK · CHECK(hour_bucket >= 0) | 小时桶（epoch ms / 3600000，向下取整）。 | 11 |
| `message_count` | INTEGER | NOT NULL · CHECK(message_count >= 1) | 该小时落库的消息数（只数发送；编辑 / 撤回 / 表情不计）。 | 11 |

### `group_message_attachments` — 消息附件

一条消息上的图片（≤ 4 张，PRD §E）：发送事务里由上传票据换来。消息删除时整组删行、对象进删除 outbox。

聚合：Group · 主键：(channel_id, seq, position) · 引入：5

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel_id` | TEXT | PK · FK→group_messages.channel_id | 所属频道（与 seq 一起指向 group_messages）。 | 5 |
| `seq` | INTEGER | PK · FK→group_messages.seq | 所属消息的频道内序号。 | 5 |
| `position` | INTEGER | PK · CHECK(position BETWEEN 0 AND 3) | 图片位置 0–3（发送时票据顺序）；读路径 `/media/:messageId/:position` 按它定位。 | 5 |
| `object_key` | TEXT | UQ · NOT NULL | 私有 R2 对象 key（唯一），签名 URL 只带它的 `<channelId>/<uploadUlid>` 部分。 | 5 |
| `mime` | TEXT | NOT NULL · CHECK(mime IN ('image/jpeg','image/png','image/webp')) | 图片类型（JPG / PNG / WebP）。 | 5 |
| `size` | INTEGER | NOT NULL · CHECK(size >= 0) | 编码后字节数。 | 5 |
| `width` | INTEGER |  | 宽（px，可空）。 | 5 |
| `height` | INTEGER |  | 高（px，可空）。 | 5 |

索引：
- UNIQUE (约束) (object_key)

### `group_message_reactions` — 消息表情

一条消息上的表情：同一 emoji 一条行，每人每种一次；每条消息至多 20 种（用例判）。表情只挂活消息，撤回时整套删除（SIGLA-2292）。

聚合：Group · 主键：(channel_id, seq, user_id, emoji) · 引入：3

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel_id` | TEXT | PK · FK→group_messages.channel_id | 消息所在频道（与 seq 一起指向 group_messages）。 | 3 |
| `seq` | INTEGER | PK · FK→group_messages.seq | 频道内消息序号。 | 3 |
| `user_id` | TEXT | PK | 加表情的成员 user_id；访客没有行（写路径要求成员）。 | 3 |
| `emoji` | TEXT | PK · CHECK(length(emoji) BETWEEN 1 AND 64) | 规范化后的表情（1–64 字，沿用私信口径）。 | 3 |
| `created_at` | TEXT | NOT NULL | 加表情时刻；聚合顺序按它。 | 3 |

索引：
- group_message_reactions_message (channel_id, seq)

### `group_message_reports` — 群消息举报收票

谁举报过哪条群消息（同一人同一条唯一），并记下举报当时的信任档：新成员的举报照收，但不计入自动待审的三人阈值（ADR-0282 §5）。正文 / 图片证据随 outbox 写 SOCIAL_DB content_reports，本表只留收票与阈值判定所需的行。

聚合：Group · 主键：(message_id, reporter_id) · 引入：15

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `message_id` | TEXT | PK | 被举报消息的 ULID（群消息幂等键）。 | 15 |
| `channel_id` | TEXT | NOT NULL | 消息所在频道 ID。 | 15 |
| `reporter_id` | TEXT | PK | 举报人 user_id。 | 15 |
| `report_id` | TEXT | NOT NULL | 举报 ULID；与 outbox 写入 SOCIAL_DB 的行同 ID。 | 15 |
| `trust_tier` | TEXT | NOT NULL · CHECK(trust_tier IN ('new','standard','verified')) | 举报人当时的信任档快照（new / standard / verified）；new 不计入自动待审。 | 15 |
| `created_at` | TEXT | NOT NULL | 举报时刻，ISO UTC TEXT。 | 15 |

索引：
- group_message_reports_by_message (message_id)

### `group_messages` — 频道消息

本群全部频道的消息（热窗口；冷历史归档 R2 归 SIGLA-2296）。行永久保留，软删只清正文。

聚合：Group · 主键：(channel_id, seq) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel_id` | TEXT | PK · FK→group_channels.channel_id | 所属频道。 | 1 |
| `seq` | INTEGER | PK · CHECK(seq >= 1) | 频道内插入序，从 1 起、不可变（= 插入时的 group_channels.last_seq）。 | 1 |
| `message_id` | TEXT | UQ · NOT NULL | 客户端 clientMessageId（ULID），群内唯一；重发命中原样回第一条。 | 1 |
| `sender_id` | TEXT | NOT NULL | 发送者 user_id（只认真人）。 | 1 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('text','card','system')) | text / card / system；text = 文字或纯图片消息，card = 分享卡片（载荷在 card_* 列）。 | 1 |
| `body` | TEXT | CHECK(body IS NULL OR length(body) BETWEEN 1 AND 4000) | 正文 1–4000 字；软删后 NULL。卡片与纯图片消息为 NULL。 | 1 |
| `created_at` | TEXT | NOT NULL | 落库时刻。 | 1 |
| `edited_at` | TEXT |  | 最后编辑时刻；NULL = 未编辑（编辑用例归 SIGLA-2292；卡片不可编辑）。 | 1 |
| `deleted_at` | TEXT |  | 软删时刻；NULL = 未删。 | 1 |
| `reply_to_seq` | INTEGER |  | 引用回复的目标序号（同频道）；NULL = 不引用。快照在发送时写死，原消息删除后读路径把 deleted 置真（SIGLA-2292）。 | 3 (ALTER) |
| `reply_sender_id` | TEXT |  | 被回复者的 user_id 快照；NULL = 不引用。原消息删后仍能显示回复的是谁（SIGLA-2292）。 | 3 (ALTER) |
| `reply_preview` | TEXT |  | 被回复消息的 120 字摘要快照（按码位切；卡片给「Market · BTC-USDC」这类稳定摘要）；NULL = 不引用或目标没有可读摘要（SIGLA-2292 / 2295）。 | 3 (ALTER) |
| `mentions_json` | TEXT |  | 结构化提及 entity 的 JSON（[{kind:user\|all,start,end,userId?}]，UTF-16 下标）；NULL = 没有提及。只留读得到本频道的成员；编辑后只保留原文原样还在的区间（SIGLA-2293）。 | 4 (ALTER) |
| `moderation` | TEXT | NOT NULL · DEFAULT 'visible' · CHECK(moderation IN ('visible','held','removed')) | 审核状态（ADR-0282 §4）：visible \| held \| removed，默认 visible。非 visible 的消息视图不带图片 URL、会话读图 404；处置流程与审计由 SIGLA-2305 写。 | 5 (ALTER) |
| `card_kind` | TEXT | CHECK(card_kind IS NULL OR card_kind IN ('position','order','bot_run','strategy','market')) | 分享卡片类型（SIGLA-2295，与私信同一套）：position \| order \| bot_run \| strategy \| market；NULL = 不是卡片。 | 6 (ALTER) |
| `card_ref` | TEXT |  | 卡片引用的稳定标识（币种 / 订单号 / runId / publishedId）；NULL = 不是卡片。 | 6 (ALTER) |
| `card_payload_json` | TEXT |  | 卡片快照载荷 JSON（发送那一刻冻结，≤ 4096 字节，写路径校验）；软删 / 撤回后清 NULL，读路径按「卡片已不可用」占位（SIGLA-2295）。 | 6 (ALTER) |
| `reply_deleted` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(reply_deleted IN (0,1)) | 1 = 引用目标已被撤回 / 抹除。目标归档出热窗口后查不到它的删态，记在引用方自己身上（撤回 / 抹除时写）。 | 7 (ALTER) |
| `system_kind` | TEXT | CHECK(system_kind IS NULL OR system_kind IN ('rules')) | 系统消息种类（v9）：rules = 群规（正文按模板引用现取，消息行 body 为 NULL）。 | 9 (ALTER) |
| `links_json` | TEXT |  | 服务端抽取的外链 entity（JSON 数组：{ start, end, href }，UTF-16 左闭右开）；客户端只按它渲染可点，正文里其余像域名的文本不可点（ADR-0282 §2 R7，SIGLA-2303）。纯图片 / 卡片为 NULL。 | 13 (ALTER) |
| `system_notice_kind` | TEXT | CHECK(system_notice_kind IS NULL OR system_notice_kind IN ('raid')) | 新的系统提示种类（v13）：raid = 防突袭自动开启的 staff 频道提示（SIGLA-2303）。v9 的 system_kind 的 CHECK 只认 rules，扩展种类走这一列；读路径按 system_kind ?? system_notice_kind 合成。 | 13 (ALTER) |
| `held_at` | TEXT |  | 标待审时刻（ISO，v14，SIGLA-2305）；NULL = 不在待审。读路径对非作者折叠正文 / 卡片 / 提及 / 链接 / 表情与图片 URL。 | 14 (ALTER) |
| `cashtags_json` | TEXT |  | 币种标签 entity 的 JSON（[{kind:cashtag,start,end,symbol}]，UTF-16 下标）；NULL = 没有币种标签。服务端只校验语法，符号是否对应活市场由客户端按当前网络判（SIG-251）；编辑后只保留原文原样还在的区间。 | 27 (ALTER) |

表级 CHECK：`kind <> 'text' OR deleted_at IS NOT NULL OR body IS NOT NULL`；`deleted_at IS NULL OR body IS NULL`

索引：
- UNIQUE (约束) (message_id)

触发器：
```sql
CREATE TRIGGER group_messages_append_at_head BEFORE INSERT ON group_messages
WHEN NEW.seq IS NOT (SELECT last_seq FROM group_channels WHERE channel_id = NEW.channel_id)
BEGIN
  SELECT RAISE(ABORT, 'group_messages: bump group_channels.last_seq first, then insert seq = last_seq');
END
```
```sql
CREATE TRIGGER group_messages_hot_bytes_delete AFTER DELETE ON group_messages
BEGIN
  UPDATE group_channels SET hot_bytes = hot_bytes - (128 + COALESCE(length(CAST(OLD.body AS BLOB)), 0) + COALESCE(length(CAST(OLD.card_payload_json AS BLOB)), 0) + COALESCE(length(CAST(OLD.mentions_json AS BLOB)), 0) + COALESCE(length(CAST(OLD.reply_preview AS BLOB)), 0)) WHERE channel_id = OLD.channel_id;
END
```
```sql
CREATE TRIGGER group_messages_hot_bytes_insert AFTER INSERT ON group_messages
BEGIN
  UPDATE group_channels SET hot_bytes = hot_bytes + (128 + COALESCE(length(CAST(NEW.body AS BLOB)), 0) + COALESCE(length(CAST(NEW.card_payload_json AS BLOB)), 0) + COALESCE(length(CAST(NEW.mentions_json AS BLOB)), 0) + COALESCE(length(CAST(NEW.reply_preview AS BLOB)), 0)) WHERE channel_id = NEW.channel_id;
END
```
```sql
CREATE TRIGGER group_messages_hot_bytes_update AFTER UPDATE ON group_messages
BEGIN
  UPDATE group_channels SET hot_bytes = hot_bytes - (128 + COALESCE(length(CAST(OLD.body AS BLOB)), 0) + COALESCE(length(CAST(OLD.card_payload_json AS BLOB)), 0) + COALESCE(length(CAST(OLD.mentions_json AS BLOB)), 0) + COALESCE(length(CAST(OLD.reply_preview AS BLOB)), 0)) + (128 + COALESCE(length(CAST(NEW.body AS BLOB)), 0) + COALESCE(length(CAST(NEW.card_payload_json AS BLOB)), 0) + COALESCE(length(CAST(NEW.mentions_json AS BLOB)), 0) + COALESCE(length(CAST(NEW.reply_preview AS BLOB)), 0)) WHERE channel_id = NEW.channel_id;
END
```
```sql
CREATE TRIGGER group_messages_identity_immutable BEFORE UPDATE ON group_messages
WHEN NEW.channel_id IS NOT OLD.channel_id
  OR NEW.seq IS NOT OLD.seq
  OR NEW.message_id IS NOT OLD.message_id
  OR NEW.sender_id IS NOT OLD.sender_id
  OR NEW.kind IS NOT OLD.kind
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'group_messages: identity columns are immutable');
END
```
```sql
CREATE TRIGGER group_messages_leave_only_when_sealed BEFORE DELETE ON group_messages
WHEN NOT EXISTS (
  SELECT 1 FROM group_archive_segments s
  WHERE s.channel_id = OLD.channel_id AND s.state = 'sealed' AND OLD.seq BETWEEN s.first_seq AND s.last_seq
)
BEGIN
  SELECT RAISE(ABORT, 'group_messages leave the hot window only into a sealed archive segment; soft-delete clears the body');
END
```

### `group_pins` — 频道置顶

每频道至多 50 条置顶，存消息快照：原消息被删 / 群归档后照常显示，seq 指向原消息供跳转（SIGLA-2292）。

聚合：Group · 主键：(channel_id, seq) · 引入：3

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel_id` | TEXT | PK · FK→group_channels.channel_id | 所属频道。 | 3 |
| `seq` | INTEGER | PK · CHECK(seq >= 1) | 原消息的频道内序号（PK 之一）；跳转用。 | 3 |
| `message_id` | TEXT | NOT NULL | 原消息的 message_id（幂等键）快照。 | 3 |
| `sender_id` | TEXT | NOT NULL | 原消息发送者 user_id 快照。 | 3 |
| `body` | TEXT |  | 原消息正文快照（120 字不截，原文）；NULL = 原消息当时没有正文。 | 3 |
| `message_created_at` | TEXT | NOT NULL | 原消息落库时刻快照。 | 3 |
| `pinned_at` | TEXT | NOT NULL | 置顶时刻；列表按它倒序。 | 3 |
| `pinned_by` | TEXT | NOT NULL | 执行置顶的 staff user_id（moderator 及以上）。 | 3 |

### `group_platform_config` — 群平台审核配置

平台词表 / 链接白名单在本群的快照（v20，SIGLA-2314）：Worker 在连接时读 D1 最新版本注入，发送路径同步读，零网络 I/O。已在线连接要重连才识别新版本；没有行时退回内置 v1。

聚合：Group · 主键：(id) · 引入：20

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 恒为 1（单行表）。 | 20 |
| `blocked_terms_json` | TEXT | NOT NULL | 平台词条 [{kind, pattern, samples, addedBy, addedAt}] 的 JSON 快照（SIGLA-2346；兼容 SIGLA-2314 的 {pattern, sample} 旧形状）。 | 20 |
| `link_hosts_json` | TEXT | NOT NULL | 平台链接白名单域名的 JSON 快照。 | 20 |
| `version` | INTEGER | NOT NULL | 注入时的词表版本 × 10^6 + 白名单版本，仅用于观测。 | 20 |
| `updated_at` | TEXT | NOT NULL | 最近一次注入时刻。 | 20 |
| `template_json` | TEXT |  | 自动群模板当前版本 {version, body} 的 JSON 快照（SIGLA-2346）：与平台词表同一时机（群连接时）注入，审核阈值与模板的链接白名单 / 屏蔽词按引用读它 + 本群覆盖；NULL = 还没注入过，退回落地时的审核快照。 | 25 (ALTER) |

### `group_profile` — 群资料

单行（id = 1）：群的三轴、名称、成员数与投影时钟。建群时插入，之后只更新。

聚合：Group · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 恒为 1（单行表）。 | 1 |
| `group_id` | TEXT | NOT NULL | 群 ID = DO 名。 | 1 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 160) | 群名（1–40 字由用例规范化；库留 160 给自动群名）。 | 1 |
| `origin` | TEXT | NOT NULL · CHECK(origin IN ('asset','outcome','user')) | 来源：asset / outcome 自动群、user 自建群。 | 1 |
| `visibility` | TEXT | NOT NULL · CHECK(visibility IN ('public','private')) | public / private；自动群恒 public（CHECK）。 | 1 |
| `owner_id` | TEXT |  | 自建群的 owner user_id；自动群 NULL（owner 是系统身份 Sigla 运营）。 | 1 |
| `member_count` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(member_count >= 0) | 成员数，加入 / 退出同事务 ±1；自建群满 5000 拒加入（用例判）。 | 1 |
| `projection_version` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(projection_version >= 0) | 投影时钟：每次排一份投影 +1，D1 侧按它幂等。 | 1 |
| `last_active_at` | TEXT | NOT NULL | 最近一条消息时刻。 | 1 |
| `projected_active_at` | TEXT | NOT NULL | 最近一次把活跃时间写回目录的时刻（节流 60 秒）。 | 1 |
| `created_at` | TEXT | NOT NULL | 建群时刻。 | 1 |
| `archived_at` | TEXT |  | 归档时刻；NULL = 活着。归档群只读（发送一律 GROUP_ARCHIVED）、退出发现、不计新未读；asset 群可复活（清回 NULL），outcome 的 question / standalone 群归档即终态，recurring 系列群随新一期复活（ADR-0280 §5，SIGLA-2300）。 | 1 |
| `group_key` | TEXT |  | 自动群的群键（v9，ADR-0280 §1）；自建群 NULL。落地时写入，落地幂等按它判。 | 9 (ALTER) |
| `template_kind` | TEXT | CHECK(template_kind IS NULL OR template_kind IN ('asset','outcome')) | 引用的自动群模板 kind（asset / outcome）；自建群 NULL。群规与频道默认值按它取最新版本（ADR-0280 §6）。 | 9 (ALTER) |
| `template_overrides_json` | TEXT |  | 单群覆盖（JSON，模板项的子集）；NULL = 全部跟随模板。运营台逐字段写入（SIGLA-2314 / 2346）：只冻结显式给过的字段（含提及上限 / 自动待审 / 模板链接白名单与屏蔽词），其余继续跟随最新模板；覆盖字段清单另投影到 SOCIAL_DB group_template_overrides。 | 9 (ALTER) |
| `official` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(official IN (0,1)) | 官方标识（ADR-0278 §2）：自动群落地时按群键默认置位，非锚独立群为 0。 | 9 (ALTER) |
| `untradable_since` | TEXT |  | 首次观测到「全部绑定市场不可交易」的时刻（v10，SIGLA-2300）：asset 下架宽限 / outcome 赛后期 / recurring 无在架期的 7 天起点。对账 RPC 在群 DO 事务里写；NULL = 此刻有可交易市场或还没观测过。 | 10 (ALTER) |
| `purge_requested` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(purge_requested IN (0,1)) | 保留期满删除已开始（v10，SIGLA-2300）：1 = 已给全部成员排「已不是成员」的收件箱投影，投递完闹钟清空 DO 存储。 | 10 (ALTER) |
| `moderation_json` | TEXT |  | 审核配置快照（JSON）：冷静期 / 令牌桶 / 慢速档 / 重复窗口 / AutoMod 阈值 / 防突袭阈值（ADR-0282 §2，SIGLA-2302 / 2303）。建群时按自建群默认值写入，是自建群 / 官方群的权威；自动群改为按引用读连接时注入的模板（group_platform_config.template_json）+ 单群覆盖，这一列只作注入前的兜底（SIGLA-2346，ADR-0280 §6）。 | 12 (ALTER) |
| `raid_mode_started_at` | TEXT |  | 防突袭开启时刻（ISO，v13，SIGLA-2303）：自动或 moderator 手动；开启之后加入的成员不能发言。NULL = 没开过 / 已关。 | 13 (ALTER) |
| `raid_mode_until` | TEXT |  | 防突袭到期时刻（ISO）；过期即自动失效（读路径不清理）。默认开启 30 分钟，阈值在 moderation_json。 | 13 (ALTER) |
| `approval_required` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(approval_required IN (0,1)) | 私密群「需要审批」（v16，SIGLA-2307）：1 = 邀请链接进群先生成入群申请，moderator 在管理面板通过才入群；公开群恒 0。 | 16 (ALTER) |
| `scam` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(scam IN (0,1)) | 运营挂的诈骗标识（v19，ADR-0282 §7 / ADR-0283 §5，SIGLA-2313）：1 = 两壳群页红色警示、加入前二次确认、退出发现与搜索。与 official / impersonation 互斥（用例判）。 | 19 (ALTER) |
| `impersonation` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(impersonation IN (0,1)) | 运营挂的冒充标识（v19，SIGLA-2313）：语义与 scam 相同，二者互斥。 | 19 (ALTER) |
| `banned_at` | TEXT |  | 取缔时刻（v19，SIGLA-2313）：非空 = 平台取缔（只读、退出发现，自建群归档满 30 天删除）。与 owner 主动解散区分——撤销取缔只恢复被取缔的群。 | 19 (ALTER) |
| `banned_reason` | TEXT |  | 取缔原因（运营台填写的原因类别或说明，v19）。 | 19 (ALTER) |
| `banned_by` | TEXT |  | 取缔的运营人员 operatorId（v19）；撤销取缔时清空。 | 19 (ALTER) |
| `redirect_group_id` | TEXT |  | 合并目标群 ID（v20，SIGLA-2314）：非空 = 合并源，群头显示「已迁至 {redirect_name}」并跳转；群归档只读且不再复活。 | 20 (ALTER) |
| `redirect_name` | TEXT |  | 合并目标群名快照（v20）：给群头文案用，目标改名不回写。 | 20 (ALTER) |
| `description` | TEXT | CHECK(description IS NULL OR length(description) BETWEEN 1 AND 300) | 群简介（≤ 300 字，自建群 admin 及以上可改，SIGLA-2329）；NULL = 没写。 | 21 (ALTER) |
| `icon_id` | TEXT |  | 群图标版本 ID（ULID，SIGLA-2329）：R2 key = group-icons/<groupId>/<iconId>，读路径按 ID 永久公开缓存；换图标换 ID 并删旧对象。NULL = 默认图标。 | 21 (ALTER) |
| `raid_auto_joins_minute` | INTEGER | CHECK(raid_auto_joins_minute IS NULL OR raid_auto_joins_minute >= 0) | 自动开启防突袭那一刻最近 1 分钟的加入人数（SIGLA-2331）：群视图给 staff 的横幅写「N 人加入」。手动开 / 关时置 NULL（= 不是自动开的）。 | 22 (ALTER) |
| `raid_auto_joins_prior_hour` | INTEGER | CHECK(raid_auto_joins_prior_hour IS NULL OR raid_auto_joins_prior_hour >= 0) | 自动开启那一刻前 1 小时（不含最近 1 分钟）的加入人数（SIGLA-2331）：与上一列一起算「约常速 X 倍」。手动开 / 关时置 NULL。 | 22 (ALTER) |

表级 CHECK：`origin = 'user' OR visibility = 'public'`；`(origin = 'user') = (owner_id IS NOT NULL)`

### `group_report_counters` — 群内举报日配额

每人每天 20 次举报的群内配额（UTC 日）：举报同步路径不读 D1，配额在群 DO 内判定（ADR-0282 §5）。

聚合：Group · 主键：(reporter_id, day) · 引入：15

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `reporter_id` | TEXT | PK | 举报人 user_id。 | 15 |
| `day` | TEXT | PK | UTC 日期 YYYY-MM-DD。 | 15 |
| `count` | INTEGER | NOT NULL · CHECK(count >= 0) | 当天在本群已提交的举报数（含重复？不，重复在收票行先幂等返回）。 | 15 |

### `group_send_state` — 发送规则状态

每人每群的发送规则落库状态（ADR-0282 §2，SIGLA-2302）：令牌桶（5 条 / 10 秒，新成员 1 条 / 10 秒）、60 秒重复正文的指纹、AutoMod 的拒绝计数。与消息落库同一事务写入；只存归一化正文的指纹，不存被拒正文。

聚合：Group · 主键：(user_id) · 引入：12

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 发送者用户 ID（一人一行）。 | 12 |
| `tokens` | REAL | NOT NULL · CHECK(tokens >= 0) | 令牌桶当前可用条数（REAL，随时间回填、封顶容量）。 | 12 |
| `bucket_at` | INTEGER | NOT NULL | 上次结算令牌桶的时刻（epoch ms）。 | 12 |
| `duplicate_key` | TEXT |  | 上一次成功发言的归一化正文指纹（FNV-1a 64 位 + 长度）；纯图片 / 卡片为 NULL。 | 12 |
| `duplicate_at` | INTEGER |  | 该正文指纹的记录时刻（epoch ms）；60 秒窗口从它算。 | 12 |
| `deny_window_at` | INTEGER |  | AutoMod 拒绝计数窗口的起点（epoch ms）；NULL = 没有进行中的窗口。 | 12 |
| `deny_count` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(deny_count >= 0) | 当前窗口内被同步规则拒绝的次数；达到阈值写 timed_out_until 并清零。 | 12 |

### `media_delete_outbox` — 对象删除 outbox

待删的群桶 R2 对象（删消息的附件、过期未用的上传、抹除重写后旧版本的归档段）：与触发变更同事务写入，alarm 删 R2 成功即删行、失败退避；旧归档段晚 10 分钟可删（读计划宽限）。

聚合：Group · 主键：(object_key) · 引入：5

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `object_key` | TEXT | PK | 要删的 R2 对象 key（同一对象只排一次）。 | 5 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(attempts >= 0) | 已失败次数。 | 5 |
| `next_attempt_at` | TEXT | NOT NULL | 下次尝试时刻（epoch ms），失败按 1 分钟起翻倍、封顶 1 小时退避。 | 5 |

索引：
- media_delete_outbox_due (next_attempt_at)

### `outbox` — 通用 outbox

`@sigla/durable-work` 通用事务 outbox（ADR-0330 §2，SIG-134 迁移 v26 取代 `outbox` / `outbox`）：与群变更同一 transactionSync 写入，alarm 里 `drainOutbox` 按 topic 投出。`group_projection` = 写回 SOCIAL_DB 的投影（按 version 幂等）；`group_mention` = 送进被提及者收件箱 DO 的 @ 与回复（ADR-0279 §1：只有提及按人写）；`group_digest` = 60 秒窗口到期后从 `group_digest_queue` 搬来的私密群摘要。

聚合：Group · 主键：(id) · 引入：26

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 行 id = 投出信封的 `id`（UUID；迁移搬过来的旧行是确定性前缀 id），收件方另按载荷里的业务键幂等 | 26 |
| `topic` | TEXT | NOT NULL | topic 名；本 DO 有 `group_projection` / `group_mention` / `group_digest` | 26 |
| `coalesce_key` | TEXT |  | 合并键：`group_projection` = 投影目标（directory / membership:<userId> / report:<id> / invite:<token> / inbox:<userId>，同一目标只留最新一版）；`group_mention` = `收件人:消息`；`group_digest` 不合并、恒 NULL | 26 |
| `payload_json` | TEXT | NOT NULL | `group_projection` = GroupProjection 全文；`group_mention` = `{ recipientId, delivery }`（GroupMentionDelivery：群 / 频道 / seq / 发送者 / mention\|reply / 120 字预览）；`group_digest` = `{ userId, delivery }` | 26 |
| `trace_json` | TEXT |  | 入表时的 `TraceCarrier` JSON；SIG-55 / SIG-56 接线前恒 NULL | 26 |
| `created_at` | INTEGER | NOT NULL | 首次入表时刻（ms）；迁移搬来的行取原 `created_at` / `next_attempt_at` | 26 |
| `due_at` | INTEGER | NOT NULL | 下次可投时刻（ms）：入表 = 当刻，失败后 = 当刻 + 指数退避（1 秒起、含抖动，封顶 10 分钟） | 26 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 | 已失败次数；投影类 topic 按 `SOCIAL_PROJECTION_MAX_ATTEMPTS` 永不置 dead，一直重试到投成功 | 26 |
| `last_error` | TEXT |  | 最近一次失败的异常类名（不记 message）；从没失败过为 NULL | 26 |
| `dead_at` | INTEGER |  | 置 dead 的时刻；NULL = 还在投。本 DO 的 topic 都是投影类、永不置 dead，正常恒 NULL | 26 |

索引：
- UNIQUE outbox_coalesce (topic, coalesce_key) WHERE coalesce_key IS NOT NULL AND dead_at IS NULL
- outbox_due (due_at) WHERE dead_at IS NULL

### `schema_migrations` — 迁移账本

与结构迁移同事务写入，构造时重入不会重复应用。

聚合：SchemaMigration · 主键：(version) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `version` | INTEGER | PK | 已应用的 schema 版本号。 | 1 |
| `applied_at` | TEXT | NOT NULL | 应用迁移时间，ISO TEXT。 | 1 |

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| migrateChannelSchema | `schema_migrations` | batch | `contexts/social/src/infrastructure/sqlite/migrate.ts` | 构造函数里同步跑；每版结构与版本行同一 transactionSync。 |
| createUserGroup | `group_profile` `group_channels` `group_members` `outbox` | batch | `contexts/social/src/application/group/groupAuthority.ts` | 建自建公开群：群资料 + 默认频道 + owner + 目录与成员两份投影；同一 owner 重放幂等。 |
| joinGroupMember / leaveGroupMember | `group_members` `group_profile` `outbox` `group_messages` | batch | `contexts/social/src/application/group/groupAuthority.ts` | 加入插 member 行、退出删行，member_count ±1，排目录与成员关系投影；幂等。加入速率越防突袭阈值时同事务开启并往 staff 频道写一条系统提示（SIGLA-2303）。 |
| postGroupMessage | `group_channels` `group_messages` `group_profile` `group_message_activity` `outbox` | batch | `contexts/social/src/application/group/groupMessages.ts` | 现场判资格 → bump last_seq → 插消息 → 记活跃与当前小时桶（满 60 秒才排目录投影）。返回后 SocialGroup 才推给扇出分片。 |
| drainOutbox | `outbox` | single | `packages/durable-work/src/outbox.ts` | alarm 里 `drainOutbox`（sink 由 apps/server 壳注入）：按 due_at 取一批，投成功删行，失败 attempts + 1、记 last_error 并按退避改 due_at；先顺带删保留期（7 天）满的 dead 行。 投影 / 提及 / 摘要都按 `SOCIAL_PROJECTION_MAX_ATTEMPTS` 永不置 dead。 |
| editGroupMessage | `group_messages` | single | `contexts/social/src/application/group/groupMessageActions.ts` | 作者 15 分钟内改正文（重新过正文规则 R6–R10），写 edited_at 与 links_json；只动 body / edited_at / mentions_json / cashtags_json / links_json。 |
| unsendGroupMessage | `group_messages` `group_message_reactions` | batch | `contexts/social/src/application/group/groupMessageActions.ts` | 软删（清正文、写 deleted_at）并删掉这条上的表情；引用它的那些消息随变更帧刷新。 引用它的消息记 reply_deleted = 1。 |
| reactToGroupMessage | `group_message_reactions` | single | `contexts/social/src/application/group/groupMessageActions.ts` | 幂等加 / 取消一条表情（每人每种一次）。 |
| setGroupPin / groupPinsFor | `group_pins` | single | `contexts/social/src/application/group/groupMessageActions.ts` | 置顶时写消息快照（≤ 50 条）；取消置顶删行；列表读不校验归档。 |
| postGroupMessage（提及） | `group_messages` `group_channels` `outbox` | batch | `contexts/social/src/application/group/groupMessages.ts` | 发送同事务：消息行带 mentions_json / cashtags_json，被 @ 的成员与被回复者各排一行提及 outbox（排除发送者自己，@全体 不按人排）。 |
| createGroupMediaUpload / completeGroupMediaUpload / discardGroupMediaUpload | `group_media_uploads` | batch | `contexts/social/src/application/group/groupMedia.ts` | 领票现场判发言资格；写 R2 后标完成；写 R2 失败删票据。 |
| postGroupMessage（图片） | `group_message_attachments` `group_media_uploads` | batch | `contexts/social/src/application/group/groupMessages.ts` | 与消息插入同一事务：票据换附件行并删除票据。 |
| unsendGroupMessage（图片） | `group_message_attachments` `media_delete_outbox` | batch | `contexts/social/src/application/group/groupMessageActions.ts` | 删消息同事务删附件行、对象进删除 outbox（releaseGroupMessageAttachments）。 |
| sweepExpiredGroupUploads | `group_media_uploads` `media_delete_outbox` | batch | `contexts/social/src/application/group/groupMedia.ts` | alarm：过期未用的票据删行、对象进删除 outbox。 |
| ackGroupMediaDelete / failGroupMediaDelete | `media_delete_outbox` | single | `contexts/social/src/application/group/groupMedia.ts` | alarm 删 R2 成功删行，失败退避。 |
| beginGroupArchiveSegment / commitGroupArchiveSegment | `group_archive_segments` `group_archived_attachments` `group_message_attachments` `group_message_reactions` `group_messages` `group_channels` | batch | `contexts/social/src/application/group/groupArchive.ts` | 两步封段：先插 sealing 行；R2 写好后同一事务改 sealed、搬图片元数据、删附件 / 表情 / 消息行（hot_bytes 由触发器减）。 |
| nextGroupArchiveRewrite / commitGroupArchiveRewrite | `group_archive_segments` `media_delete_outbox` `group_archive_erasures` `group_archive_erased_senders` | batch | `contexts/social/src/application/group/groupArchive.ts` | 重写落地：redact_rev + 1、rewritten_rev 追上，旧对象与被抹图片进删除 outbox；本频道 / 全群无待重写时删抹除记录。 |
| eraseGroupMessage / eraseGroupUser / unsendArchivedGroupMessage | `group_messages` `group_message_reactions` `group_message_attachments` `group_archive_erasures` `group_archive_erased_senders` `group_archive_segments` `group_archived_attachments` `group_pins` `outbox` `group_media_uploads` `media_delete_outbox` `group_channels` | batch | `contexts/social/src/application/group/groupArchiveErasure.ts` | 审核删除 / 账号注销：热窗口软删（清正文、卡片、提及、币种标签、引用摘要、表情、图片、置顶快照，引用方 reply_deleted = 1）；已归档的记抹除并标段待重写；图片与未用上传对象进删除 outbox。 作者撤回已归档的消息（PRD §D）复用同一通路，归属按壳读出的 R2 记录判，置顶快照保留。 |
| 自动群落地（materializeAutoGroup） | `group_profile` `group_channels` `group_messages` `outbox` | batch | `contexts/social/src/application/group/groupAuthority.ts` | 首次加入（或运营管理动作）时：群资料（owner 为系统身份，不插成员行）+ 按模板建默认频道与 staff 频道 + 默认频道 seq 1 群规系统消息 + 目录投影，同一 transactionSync；按 group_key 幂等。 |
| 自动群对账推进生命周期（advanceAutoGroupLifecycle） | `group_profile` `outbox` | batch | `contexts/social/src/application/group/groupAuthority.ts` | scheduled 对账经 SocialGroup.advanceLifecycle 调：写 untradable_since / archived_at；归档或复活时投影版本 +1，排目录与每个成员的成员关系 / 收件箱投影。幂等。 |
| 保留期满删除准备（requestAutoGroupPurge） | `group_profile` `outbox` | batch | `contexts/social/src/application/group/groupAuthority.ts` | 打 purge_requested 并给每个成员排 role = null 的收件箱移除；闹钟投递完清空 DO 存储（deleteAll + 空 schema）。R2 前缀与 D1 登记由 apps/server 的 runAutoGroupReconcile 删。 |
| postGroupMessage（发送规则） | `group_send_state` `group_channel_send_state` `group_members` | batch | `contexts/social/src/application/group/groupMessages.ts` | 落库前跑 R1–R6 + R11：放行时扣令牌桶、记正文指纹与频道慢速基线；被拒时累计 AutoMod 计数，达到阈值写成员行的 timed_out_until。拒绝不写消息行。 |
| refreshGroupMemberSnapshot | `group_members` | single | `contexts/social/src/application/group/groupSendState.ts` | 领票时刷新成员行的信任档（24 小时有效）与撤权 / 社区规则同意镜像；加入时由 joinGroupMember 一次写入。 |
| appendGroupLinkHostForGroup / replaceGroupBlockedTermsForGroup / setGroupRaidMode | `group_link_hosts` `group_blocked_terms` `group_profile` | batch | `contexts/social/src/application/group/groupModerationSettings.ts` | 群审核设置写路径（SIGLA-2303）：admin 追加链接域名 / 整份替换屏蔽词，moderator 手动开关防突袭；平台黑名单与形状在事务内校验。 |
| moderateGroupMessage | `group_messages` `group_message_reactions` `group_message_attachments` `media_delete_outbox` `group_archive_erasures` `group_archive_segments` `group_archived_attachments` `group_pins` `outbox` `group_governance_audit` `group_member_notices` | batch | `contexts/social/src/application/group/moderation/groupGovernance.ts` | 删 / 标待审 / 解除：先写审计（含消息快照）与作者通知；删消息复用 eraseGroupMessage（热窗口软删、图片对象回收、归档段重写），标待审只改 moderation / held_at。 |
| moderateGroupMember | `group_members` `group_profile` `outbox` `group_bans` `group_governance_audit` `group_member_notices` | batch | `contexts/social/src/application/group/moderation/groupGovernance.ts` | 禁言 / 移出 / 封禁 / 解封：权限与时长上限现场判；移出 / 封禁删成员行并排成员关系投影，封禁额外写 group_bans；都写审计与通知。 |
| setGroupSlowMode | `group_channels` `group_governance_audit` | batch | `contexts/social/src/application/group/moderation/groupGovernance.ts` | moderator 及以上按档位改频道慢速模式并写审计。 |
| recordAutoModTimeout | `group_governance_audit` `group_member_notices` | batch | `contexts/social/src/application/group/moderation/groupGovernanceStore.ts` | AutoMod 自动禁言以 system 身份写审计 + 通知，由发送路径在同一事务里调用。 |
| applyGroupSocialSuspension | `group_members` `group_member_notices` | batch | `contexts/social/src/application/group/moderation/groupGovernance.ts` | 运营社交撤权在群内生效：更新成员行镜像、写撤权通知；群 DO 按 userId 关闭在线连接。 |
| planGroupMessageReport / commitGroupMessageReport | `group_message_reports` `group_report_counters` `outbox` | batch | `contexts/social/src/application/group/moderation/groupReports.ts` | 举报成员 + 消息存在性 + 幂等先判；证据图片复制到 group-evidence/<reportId>/<position> 后，收票、日配额与 report 投影同一事务写入。第三条非新成员举报触发系统 AutoMod 标待审（moderateGroupMessage）。 |
| createGroupChannel / updateGroupChannel / deleteGroupChannel | `group_channels` `outbox` | batch | `contexts/social/src/application/group/management/groupManagement.ts` | admin 及以上改频道；默认频道不可改受众 / 删除。软删只写 deleted_at，历史消息留给群到期删除。 |
| renameGroup / setGroupMemberRole / transferGroupOwnership / dissolveGroup | `group_profile` `group_members` `outbox` | batch | `contexts/social/src/application/group/management/groupManagement.ts` | 改群名、任免 moderator / admin、转让（原 owner 降 admin）、解散（archived_at + 全成员投影）。 |
| configureGroupPlatform | `group_platform_config` | single | `contexts/social/src/application/group/moderation/groupConfig.ts` | 连接群时注入平台词表 / 白名单（ON CONFLICT 覆盖）；发送路径同步读。 |
| setGroupTemplateOverrides / setGroupRedirect / setGroupModerator / createOfficialGroup | `group_profile` `group_members` `group_channels` `group_messages` `group_governance_audit` `outbox` | batch | `contexts/social/src/application/group/moderation/groupConfig.ts` | 运营台单群配置：覆盖模板项、合并跳转（归档 + redirect_*）、任命 moderator、建官方群；每个动作写群治理审计。 |
| flushDueGroupDigests | `group_digest_queue` `outbox` | batch | `contexts/social/src/application/group/access/groupDigest.ts` | alarm：到期的摘要窗口（一次至多 100 条）搬进 outbox（topic group_digest）并删窗口行，同一事务。 |

## 跨库 / 链上引用（无外键）

- `group_members.user_id` ↔ USER_DB users.user_id：公开资料只经 users /server 取。
- `group_messages.sender_id` ↔ USER_DB users.user_id：公开资料只经 users /server 取。
- `group_profile.owner_id` ↔ USER_DB users.user_id：跨库无外键。
- `outbox.payload_json` ↔ SOCIAL_DB group_directory / group_memberships：topic group_projection 的投递目标；按 version 幂等（applyGroupProjection）。
- `group_messages.reply_sender_id` ↔ USER_DB users.user_id：回复快照里的发送者；公开资料只经 users /server 取。

## 保留与清理

- `group_messages`：热窗口保留；72 小时或 4 GB 后封段归档 R2（SIGLA-2296），群删除时整库清空。
- `group_profile`：随群存续；自动群归档满 1 年由 scheduled 对账删除（R2 前缀 + DO 存储 + D1 登记 / 投影，SIGLA-2300）。自建群解散 30 天删除归 SIGLA-2308。
- `group_members`：退群即删行；群删除时随 DO 清空。
- `group_channels`：随群存续；软删（deleted_at）只从读路径隐藏，行随群到期删除。
- `outbox`：投成功即删；本 DO 的 topic 都永不置 dead，失败按退避重试直到送达；dead 行（理论上不出现）保留 7 天后由 drain 删。群删除时随 DO 清空。
- `schema_migrations`：永久。
- `group_invite_links`：随群存续（撤销只改 revoked_at，不删行）；群删除时随 DO 清空。
- `group_join_requests`：随群存续；pending → approved / rejected 后保留供管理面板回看，群删除时随 DO 清空。
- `group_invitations`：随群存续；7 天过期由读路径判（不删行），群删除时随 DO 清空。
- `group_all_subscribers`：退订 / 退群 / 被移出即删行；群删除时随 DO 清空。
- `group_digest_queue`：窗口到期即搬进 outbox 并删行；群删除时随 DO 清空。
- `group_message_reactions`：随消息存续；消息撤回即整套删除；群删除时随 DO 清空。
- `group_pins`：随频道存续；取消置顶即删行；原消息删除后快照保留（置顶列表照常显示）。
- `group_media_uploads`：发送即删；10 分钟未用由 alarm 回收（对象一并删）。
- `group_message_attachments`：随消息存续；消息删除即删行、R2 对象经 outbox 删除；群删除时随 DO 清空（R2 前缀删除归群删除编排）。 封段时搬到 group_archived_attachments。
- `media_delete_outbox`：R2 删除成功即删；失败退避重试直到删掉。
- `group_archive_segments`：随群存续（段对象永久留 R2）；群删除时随 DO 与 R2 前缀清空（归群删除编排）。
- `group_archive_erasures`：所在频道的待重写段全部写回 R2 后删除。
- `group_archive_erased_senders`：全群没有待重写段后删除。
- `group_archived_attachments`：随归档消息存续；抹除即删行、对象经 outbox 删除。
- `group_bans`：随群存续；解封即删行；群删除时随 DO 清空。
- `group_message_activity`：只保留最近 24 个小时桶：每次写消息清掉更早的；群删除时随 DO 清空。
- `group_send_state`：undefined
- `group_channel_send_state`：undefined
- `group_link_hosts`：随群存续；群删除时随 DO 清空。
- `group_blocked_terms`：随群存续；群删除时随 DO 清空。
- `group_governance_audit`：保留 1 年（ADR-0282 §5），到期由运营清理流程删除；群删除时随 DO 清空。
- `group_member_notices`：随群存续；群视图只读最近 20 条；群删除时随 DO 清空。
- `group_message_reports`：随群存续；群保留期满删除时随 DO 清空。已处置的举报证据在 SOCIAL_DB 保留 1 年（ADR-0282 §5）。
- `group_report_counters`：只按 UTC 日累加；历史日期行随群删除时清空，无独立清理任务。
- `group_platform_config`：随群存续；群删除时随 DO 清空。

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `group_messages.body` | personal | 用户内容；举报证据快照另存。 |
| `group_messages.reply_preview` | personal | 用户内容（被回复消息的 120 字快照）。 |
| `group_pins.body` | personal | 用户内容快照；原消息删除后仍保留。 |
| `group_governance_audit.message_snapshot_json` | personal | 被处置消息的正文 / 卡片 / 附件元数据快照；举报取证与申诉复核用，不随发送者撤回删除，到期才删（ADR-0282 §5）。 |

未列出的字段视为 internal。

## 业务流程

### ＋ 建群 / 加入 / 发消息（SIGLA-2289）

1. Worker 判用户名后调 create / join：同一 transactionSync 写资料、成员行、频道与outbox。
2. 分片转来的 send：现场判资格，bump 频道 last_seq 后插消息（clientMessageId 幂等），返回后推给扇出分片广播。
3. alarm 把投影写回 SOCIAL_DB；连接时不下发历史，客户端按 hello 的 head 走 HTTP keyset 补拉。

### ↩ 回复 / 表情 / 编辑 / 删除 / 置顶（SIGLA-2292）

1. 发送带 replyToSeq：同频道且目标未删才落库，把被回复者与 120 字摘要写进消息行（快照）。
2. 表情 / 编辑 / 删除 / 置顶经分片合批转群 DO 现场判角色与时限；已落库的变更走变更帧，置顶变化推送完整列表。
3. 删原消息时把引用它的那些消息一并回读（replyTo.deleted 已翻转），与删除帧同批推给正在看该频道的连接。

## 设计要点

- **权威与扇出分离**：群 DO 不持 WebSocket；连接在 SocialGroupFanout（DO 名 groupId:shard）；分片每 5 秒报连接数，群 DO 在内存名册里算 K = clamp(ceil(在线/1000), 1, 64)，不落库（SIGLA-2291）。领票时群 DO 判身份，Worker 签 60 秒 HMAC 票据（ADR-0279 §3）。

## 关系图

```mermaid
erDiagram
  group_channels ||--o{ group_archive_segments : "channel_id"
  group_channels ||--o{ group_channel_send_state : "channel_id"
  group_channels ||--o{ group_media_uploads : "channel_id"
  group_messages ||--o{ group_message_attachments : "channel_id"
  group_messages ||--o{ group_message_attachments : "seq"
  group_messages ||--o{ group_message_reactions : "channel_id"
  group_messages ||--o{ group_message_reactions : "seq"
  group_channels ||--o{ group_messages : "channel_id"
  group_channels ||--o{ group_pins : "channel_id"
  group_all_subscribers {
    TEXT user_id PK
    TEXT subscribed_at
  }
  group_archive_erased_senders {
    TEXT user_id PK
    TEXT erased_at
  }
  group_archive_erasures {
    TEXT channel_id PK
    INTEGER seq PK
    TEXT erased_at
  }
  group_archive_segments {
    TEXT channel_id PK
    INTEGER first_seq PK
    INTEGER last_seq
    TEXT state
    INTEGER redact_rev
    INTEGER dirty_rev
    INTEGER rewritten_rev
    TEXT created_at
    TEXT sealed_at
  }
  group_archived_attachments {
    TEXT message_id PK
    INTEGER position PK
    TEXT channel_id
    INTEGER seq
    TEXT sender_id
    TEXT object_key UK
    TEXT mime
    TEXT moderation
  }
  group_bans {
    TEXT user_id PK
    TEXT banned_at
    TEXT reason
    TEXT banned_by
    TEXT reason_code
  }
  group_blocked_terms {
    TEXT term PK
    TEXT created_at
  }
  group_channel_send_state {
    TEXT channel_id PK
    TEXT user_id PK
    INTEGER last_sent_at
  }
  group_channels {
    TEXT channel_id PK
    TEXT name
    TEXT audience
    TEXT post_policy
    INTEGER is_default
    INTEGER position
    INTEGER last_seq
    TEXT created_at
    TEXT last_message_at
    INTEGER hot_bytes
    INTEGER slow_mode_seconds
    TEXT deleted_at
  }
  group_digest_queue {
    TEXT user_id PK
    INTEGER window_started_at
    INTEGER message_count
    TEXT last_message_id
    TEXT last_channel_id
    INTEGER last_seq
    TEXT last_at
    TEXT preview
    INTEGER attempts
    INTEGER next_attempt_at
  }
  group_governance_audit {
    TEXT audit_id PK
    TEXT action
    TEXT actor_id
    TEXT actor_kind
    TEXT actor_role
    TEXT operator_id
    TEXT via
    TEXT target_user_id
    TEXT channel_id
    INTEGER seq
    TEXT message_id
    TEXT reason
    TEXT detail
    TEXT expires_at
    TEXT message_snapshot_json
    TEXT created_at
    TEXT change_json
  }
  group_invitations {
    TEXT invitation_id PK
    TEXT inviter_id
    TEXT invitee_id
    TEXT status
    TEXT created_at
    TEXT expires_at
    TEXT decided_at
  }
  group_invite_links {
    TEXT token PK
    TEXT created_by
    TEXT created_at
    TEXT expires_at
    INTEGER max_uses
    INTEGER uses
    TEXT revoked_at
  }
  group_join_requests {
    TEXT request_id PK
    TEXT user_id
    TEXT link_token
    TEXT status
    TEXT created_at
    TEXT decided_by
    TEXT decided_at
  }
  group_link_hosts {
    TEXT host PK
    TEXT created_at
  }
  group_media_uploads {
    TEXT token PK
    TEXT user_id
    TEXT channel_id FK
    TEXT object_key UK
    TEXT mime
    INTEGER size
    INTEGER width
    INTEGER height
    TEXT created_at
    TEXT expires_at
    TEXT completed_at
  }
  group_member_notices {
    TEXT notice_id PK
    TEXT user_id
    TEXT kind
    TEXT reason
    TEXT expires_at
    INTEGER appealable
    TEXT channel_id
    INTEGER seq
    TEXT created_at
  }
  group_members {
    TEXT user_id PK
    TEXT role
    TEXT joined_at
    TEXT trust_tier
    TEXT trust_tier_at
    TEXT timed_out_until
    INTEGER social_suspended
    INTEGER terms_accepted
    TEXT social_suspended_until
  }
  group_message_activity {
    INTEGER hour_bucket PK
    INTEGER message_count
  }
  group_message_attachments {
    TEXT channel_id PK
    INTEGER seq PK
    INTEGER position PK
    TEXT object_key UK
    TEXT mime
    INTEGER size
    INTEGER width
    INTEGER height
  }
  group_message_reactions {
    TEXT channel_id PK
    INTEGER seq PK
    TEXT user_id PK
    TEXT emoji PK
    TEXT created_at
  }
  group_message_reports {
    TEXT message_id PK
    TEXT channel_id
    TEXT reporter_id PK
    TEXT report_id
    TEXT trust_tier
    TEXT created_at
  }
  group_messages {
    TEXT channel_id PK
    INTEGER seq PK
    TEXT message_id UK
    TEXT sender_id
    TEXT kind
    TEXT body
    TEXT created_at
    TEXT edited_at
    TEXT deleted_at
    INTEGER reply_to_seq
    TEXT reply_sender_id
    TEXT reply_preview
    TEXT mentions_json
    TEXT moderation
    TEXT card_kind
    TEXT card_ref
    TEXT card_payload_json
    INTEGER reply_deleted
    TEXT system_kind
    TEXT links_json
    TEXT system_notice_kind
    TEXT held_at
    TEXT cashtags_json
  }
  group_pins {
    TEXT channel_id PK
    INTEGER seq PK
    TEXT message_id
    TEXT sender_id
    TEXT body
    TEXT message_created_at
    TEXT pinned_at
    TEXT pinned_by
  }
  group_platform_config {
    INTEGER id PK
    TEXT blocked_terms_json
    TEXT link_hosts_json
    INTEGER version
    TEXT updated_at
    TEXT template_json
  }
  group_profile {
    INTEGER id PK
    TEXT group_id
    TEXT name
    TEXT origin
    TEXT visibility
    TEXT owner_id
    INTEGER member_count
    INTEGER projection_version
    TEXT last_active_at
    TEXT projected_active_at
    TEXT created_at
    TEXT archived_at
    TEXT group_key
    TEXT template_kind
    TEXT template_overrides_json
    INTEGER official
    TEXT untradable_since
    INTEGER purge_requested
    TEXT moderation_json
    TEXT raid_mode_started_at
    TEXT raid_mode_until
    INTEGER approval_required
    INTEGER scam
    INTEGER impersonation
    TEXT banned_at
    TEXT banned_reason
    TEXT banned_by
    TEXT redirect_group_id
    TEXT redirect_name
    TEXT description
    TEXT icon_id
    INTEGER raid_auto_joins_minute
    INTEGER raid_auto_joins_prior_hour
  }
  group_report_counters {
    TEXT reporter_id PK
    TEXT day PK
    INTEGER count
  }
  group_send_state {
    TEXT user_id PK
    REAL tokens
    INTEGER bucket_at
    TEXT duplicate_key
    INTEGER duplicate_at
    INTEGER deny_window_at
    INTEGER deny_count
  }
  media_delete_outbox {
    TEXT object_key PK
    INTEGER attempts
    TEXT next_attempt_at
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
