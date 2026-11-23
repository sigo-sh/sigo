<!-- 生成文件，勿手改。改语义：docs/data/social-direct-conversation-do/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build social-direct-conversation-do -->
# SocialDirectConversation DO 数据字典

> 每私信会话的消息正文、同步时钟、成员态、附件元数据、表情、提及与置顶。
>
> 用户资料归 USER_DB；私信对目录与群频道成员归 SOCIAL_DB；会话列表投影归每用户的 SocialInbox DO；金融状态归外部协议。

- 引擎：Cloudflare Durable Object SQLite（每私信会话一实例）；绑定：SOCIAL_DIRECT_CONVERSATION → SocialDirectConversation（apps/server/wrangler.jsonc）
- 迁移：`contexts/social/src/infrastructure/sqlite/migrations.ts`（v1、v2、v3、v4、v5、v6、v7、v8、v9、v10、v11、v12）
- 迁移指纹：`sha256:92b23982a877cbf1`（语义层已对齐）
- 通用语言：[contexts/social/CONTEXT.md](../../../contexts/social/CONTEXT.md)
- 人读版：[social-direct-conversation-do.html](./social-direct-conversation-do.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 会话 ID 是 DO 名，与 SOCIAL_DB direct_conversations.conversation_id 一致；每私信会话独立实例（SIGLA-2287 前类名 SocialChannel，renamed_classes 改名、数据原样保留；表名仍沿用 channel_* 以守只增不改）。
- 所有消息写在 transactionSync 内先 bump head.version，再将消息 version 盖成当前 head；新增还递增 last_seq。
- 时间为服务端 ISO UTC TEXT；message_id 是客户端 ULID 幂等键，seq 从 1 起且不可变。
- schema 迁移只追加；已提交 schemaV1 与 DO class migrations 由 snapshot 闸守。
- 私信会话（ADR-0252）的 DO 名 = dm_ + base32(sha256(lo:hi))；成员状态、已读与清空游标、屏蔽 / 注销标记都在本库，发送路径零 D1 读。
- 每次会话变更与 outbox 行同一 transactionSync 写入；alarm 投递到收件人的 SocialInbox DO，成功删行、失败指数退避。
- 已读回执与正在输入（SIGLA-2136）：members.read_receipts 由 Worker 在 open / 握手 / 改设置时推送；正在输入只住 WS attachment（TTL 30 秒、全量替换），不落库。
- 消息请求（SIGLA-2137）：成员 status 按成员各自计；还有别的成员处于 request 时，发起者至多一条纯文本、不带附件——用例先给 REQUEST_PENDING，schemaV4 触发器兜底。收件人删除请求 = 把自己的 cleared_through_seq 推到当前末条（对他隐藏），状态仍 request、发起者无感。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 频道消息 | 消息是什么、如何同步 | `channel_head` `channel_pins` `message_attachments` `message_mentions` `message_reactions` `messages` |
| 迁移账本 | 库结构到了哪一版 | `schema_migrations` |
| 私信成员与投递 | 谁在会话里、读到哪、投递到哪 | `channel_meta` `dm_media_uploads` `media_sweep_meta` `members` `outbox` |

## 聚合（DDD）

### ChannelMessages

- 根：`channel_head`；成员表：`channel_head`、`messages`、`channel_pins`、`message_attachments`、`message_mentions`、`message_reactions`
- 单频道为原子协调边界；目录与成员归 D1。
- 领域对象：
  - `ChannelHead` — `contexts/social/src/domain/social.types.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 消息序号为正且对应 head.last_seq，message_id 唯一 | db | messages CHECK / UNIQUE、messages_append_at_head |
| 消息身份不可变，版本不得超出 head | db | messages_stamp_on_change |
| 同步头只前进，reset_version 不超 version | db | channel_head CHECK / channel_head_forward_only |
| 消息禁止硬删，软删清正文与卡片快照 | db | messages_permanent / messages CHECK |
| 表情和置顶禁止 UPDATE，INSERT / DELETE 必须 stamp 消息 | db | message_reactions_* / channel_pins_* |

### SchemaMigration（辅助）

- 根：`schema_migrations`；成员表：`schema_migrations`
- 结构版本账本，不能当作消息版本。

| 不变量 | 保证方 | 位置 |
|---|---|---|

### DirectConversationMembership

- 根：`channel_meta`；成员表：`channel_meta`、`members`、`outbox`
- 私信不变量的唯一权威：谁是成员、各自状态与游标，以及每次变更待投递给收件箱的快照。
- 领域对象：
  - `DirectPair` — `contexts/social/src/domain/dm/directConversation.ts`
  - `DmMember` — `contexts/social/src/application/dm/directConversation.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 私信两人按字节序 lo < hi，身份写入后不可改 | db | channel_meta CHECK / channel_meta_identity_immutable |
| 已读与清空游标只前进 | db | members_cursors_forward_only |
| accepted 与 accepted_at 同在 | db | members CHECK |
| 每次会话变更与 outbox 行同事务 | sql | sendDirectMessage / markDirectRead 的 transactionSync |
| 同一收件人至多一条待投行（只投最新一版） | db | outbox_coalesce（topic, coalesce_key 部分唯一索引） |
| 非成员不能发送 / 读 / 连 WS | domain | directMemberOf / requireMember |
| 任一方屏蔽或注销时发送 / 编辑 / 表情被拒（撤回不受限）；屏蔽按方向记，解除不清对方方向 | domain | directConversationWriteError / setMemberBlocked（SIGLA-2141） |
| 被运营撤权的成员不能发送 / 编辑 / 表情 / 上传，连接在撤权时断开 | domain | memberSuspended / setMemberSuspended（SIGLA-2147） |

### DmMediaUploads（辅助）

- 根：`dm_media_uploads`；成员表：`dm_media_uploads`
- 私信图片上传的一次性票据；字节与最终对象归私有 R2，本表只记坐标与状态。

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一张票据只能被一条消息用掉 | db | dm_media_uploads_once |
| 一条消息最多 4 张图片 | db | message_attachments_max_four |
| 票据必须由上传者本人、在过期前、完成写入后使用 | sql | attachUploadsToMessage |

### DmMediaSweep（辅助）

- 根：`media_sweep_meta`；成员表：`media_sweep_meta`
- 私有 R2 孤儿图片清扫的节流游标。

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每小时最多清扫一次 | sql | mediaSweepDue / markMediaSwept |

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `channel_head` — 同步头

单行同步时钟；版本只前进，不可删除。reset_version 使此前客户端副本作废。

聚合：ChannelMessages · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 固定 1，保证单行。 | 1 |
| `version` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(version >= 0) | 频道变更时钟，新增 / 编辑 / 软删 / 表情 / 置顶均递增。 | 1 |
| `reset_version` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(reset_version >= 0 AND reset_version <= version) | 重置边界，0 表示从未重置；不得大于 version。 | 1 |
| `last_seq` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(last_seq >= 0 AND last_seq <= version) | 最后插入消息序号，初始 0；仅新增消息时递增，未读不受编辑影响。 | 1 |

触发器：
```sql
CREATE TRIGGER channel_head_forward_only BEFORE UPDATE ON channel_head
WHEN NEW.version < OLD.version OR NEW.reset_version < OLD.reset_version OR NEW.last_seq < OLD.last_seq
BEGIN
  SELECT RAISE(ABORT, 'channel_head only moves forward');
END
```
```sql
CREATE TRIGGER channel_head_permanent BEFORE DELETE ON channel_head
BEGIN
  SELECT RAISE(ABORT, 'channel_head is permanent');
END
```

种子行：`[{"id":1,"version":0,"reset_version":0,"last_seq":0}]`

### `channel_meta` — 会话元数据

单行：会话种类与私信的两人（lo / hi 字节序）；open 时幂等写入，之后身份不可改。

聚合：DirectConversationMembership · 主键：(id) · 引入：2

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 恒为 1。 | 2 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('dm','group')) | dm / group。 | 2 |
| `dm_user_lo` | TEXT |  | 私信双方中字节序较小的 user_id；群为 NULL。 | 2 |
| `dm_user_hi` | TEXT |  | 私信双方中字节序较大的 user_id；群为 NULL。 | 2 |
| `blocked_at` | TEXT |  | v2 保留列；屏蔽改为按成员记在 members.blocked_at（v6 / SIGLA-2141），本列不再写入。 | 2 |
| `created_at` | TEXT | NOT NULL | open 首次初始化时刻，ISO TEXT。 | 2 |
| `request_spam` | TEXT | CHECK(request_spam IS NULL OR request_spam IN ('reported','link','new_account')) | 请求的垃圾判据：reported / new_account（服务端 open 时读齐的跨用户事实）；link 由会话 DO 从请求正文补。NULL = 不是垃圾。只描述「第一次开口的那条请求」，对方接受后不再影响分区（SIGLA-2138）。 | 5 (ALTER) |

表级 CHECK：`(kind = 'dm') = (dm_user_lo IS NOT NULL AND dm_user_hi IS NOT NULL)`；`dm_user_lo IS NULL OR dm_user_lo < dm_user_hi`

触发器：
```sql
CREATE TRIGGER channel_meta_identity_immutable BEFORE UPDATE ON channel_meta
WHEN NEW.kind IS NOT OLD.kind OR NEW.dm_user_lo IS NOT OLD.dm_user_lo OR NEW.dm_user_hi IS NOT OLD.dm_user_hi
BEGIN
  SELECT RAISE(ABORT, 'channel_meta: identity is immutable');
END
```

### `channel_pins` — 频道置顶

每条消息至多一条置顶；变更先 stamp 消息，替换走 DELETE / INSERT，禁止 UPDATE。

聚合：ChannelMessages · 主键：(seq) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `seq` | INTEGER | PK · FK→messages.seq | 被置顶消息序号，FK 到 messages。 | 1 |
| `pinned_by` | TEXT | NOT NULL | 执行置顶的真人 user_id。 | 1 |
| `pinned_at` | TEXT | NOT NULL | 置顶时间，ISO TEXT。 | 1 |

触发器：
```sql
CREATE TRIGGER channel_pins_delete_stamped BEFORE DELETE ON channel_pins
WHEN (SELECT version FROM messages WHERE seq = OLD.seq) IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'channel_pins: stamp the message with the bumped head version first');
END
```
```sql
CREATE TRIGGER channel_pins_insert_stamped BEFORE INSERT ON channel_pins
WHEN (SELECT version FROM messages WHERE seq = NEW.seq) IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'channel_pins: stamp the message with the bumped head version first');
END
```
```sql
CREATE TRIGGER channel_pins_no_update BEFORE UPDATE ON channel_pins
BEGIN
  SELECT RAISE(ABORT, 'channel_pins: delete and insert instead of update');
END
```

### `dm_media_uploads` — 私信图片上传票据

上传先落一张一次性票据（token / 私有 R2 object key / 编码信息 / 过期时刻）；Worker 写 R2 后标完成，发送消息时换成 message_attachments。对象 key 只住服务端，客户端只看到位置与尺寸（SIGLA-2144）。

聚合：DmMediaUploads · 主键：(token) · 引入：7

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `token` | TEXT | PK | 客户端上传票据（随机 UUID）；发送消息时随消息提交，一次性。 | 7 |
| `user_id` | TEXT | NOT NULL | 上传者 user_id；只有本人能把票据挂到自己的消息上。 | 7 |
| `object_key` | TEXT | UQ · NOT NULL | 私有 R2 桶里的 object key（dm/<conversationId>/<token>）；不出 Worker。 | 7 |
| `mime` | TEXT | NOT NULL · CHECK(mime IN ('image/jpeg','image/png','image/webp')) | 二次校验后的 MIME（image/jpeg \| image/png \| image/webp）。 | 7 |
| `size` | INTEGER | NOT NULL · CHECK(size >= 0) | 对象字节数（编码后 ≤ 2 MB）。 | 7 |
| `width` | INTEGER | CHECK(width IS NULL OR (width > 0 AND width <= 10000)) | 客户端报的图片宽度；缺省 / 非法为 NULL。 | 7 |
| `height` | INTEGER | CHECK(height IS NULL OR (height > 0 AND height <= 10000)) | 客户端报的图片高度；缺省 / 非法为 NULL。 | 7 |
| `created_at` | TEXT | NOT NULL | 票据创建时刻（ISO UTC）。 | 7 |
| `expires_at` | INTEGER | NOT NULL | 票据过期时刻（epoch ms）；过期未挂到消息上的行由下一次上传顺带清理。 | 7 |
| `completed_at` | TEXT |  | Worker 把字节写进 R2 的时刻；NULL = 还没写成功。 | 7 |
| `message_seq` | INTEGER | FK→messages.seq | 票据被哪条消息用掉；NULL = 还没用。写入后不可改（触发器 dm_media_uploads_once）。 | 7 |

索引：
- UNIQUE (约束) (object_key)
- dm_media_uploads_expiry (expires_at)

触发器：
```sql
CREATE TRIGGER dm_media_uploads_once BEFORE UPDATE OF message_seq ON dm_media_uploads
WHEN OLD.message_seq IS NOT NULL AND NEW.message_seq IS NOT OLD.message_seq
BEGIN
  SELECT RAISE(ABORT, 'dm_media_uploads: an upload can be attached once');
END
```

### `media_sweep_meta` — 孤儿图片清扫游标

单行记录最近一次私有 R2 孤儿对象清扫时刻；每小时最多扫一次，避免每次 alarm 都 list 桶。

聚合：DmMediaSweep · 主键：(id) · 引入：8

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 固定 1，保证单行。 | 8 |
| `last_swept_at` | TEXT |  | 最近一次清扫完成时刻，ISO TEXT；NULL = 从未扫过（下次 alarm 立即扫）。 | 8 |

种子行：`[{"id":1,"last_swept_at":null}]`

### `members` — 会话成员

每成员一行：状态按成员各自计（request = 对该成员是待接受的消息请求），已读与清空游标只前进；已读回执开关是 SOCIAL_DB 设置的会话内镜像；屏蔽 / 注销 / 运营撤权也按成员各自记（SIGLA-2141 / 2147）。

聚合：DirectConversationMembership · 主键：(user_id) · 引入：2

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 成员 user_id。 | 2 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('request','accepted')) | request / accepted；发起者恒 accepted；收件人显式接受或回复即接受。存在 request 成员时触发器限制另一方只能发一条纯文本。 | 2 |
| `accepted_at` | TEXT |  | 变成 accepted 的时刻；request 时为 NULL。 | 2 |
| `last_read_seq` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(last_read_seq >= 0) | 本成员读到的消息 seq（0 = 从未读）；发送时推到自己这条，markRead 推进。 | 2 |
| `read_at` | TEXT |  | 最近一次阅读推进时刻；从未读为 NULL。 | 2 |
| `cleared_through_seq` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(cleared_through_seq >= 0) | 清空记录游标：此 seq 及之前的消息对本成员不存在（删除消息请求时推到当前末条，SIGLA-2137；清空记录归 SIGLA-2140）。 | 2 |
| `joined_at` | TEXT | NOT NULL | 成员初始化时刻。 | 2 |
| `read_receipts` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(read_receipts IN (0,1)) | 已读回执开关（1 = 开，0 = 关），SOCIAL_DB social_settings.read_receipts 的镜像；双方都为 1 才互相可见，读位置本身恒记。 | 3 (ALTER) |
| `blocked_at` | TEXT |  | 本成员屏蔽对方的时刻（SOCIAL_DB user_blocks 的会话内镜像，v6）；非空时会话不可写，屏蔽那一刻对方连接被断开。解除只清本行，对方方向仍屏蔽时会话保持不可写（SIGLA-2141）。 | 6 (ALTER) |
| `deactivated_at` | TEXT |  | 本成员已注销的时刻（USER_DB users.deactivated_at 的会话内镜像，v6）；非空时会话只读（发送 / 编辑 / 表情被拒），另一名成员看到「已注销用户」。注销不可逆，只写不清（SIGLA-2141）。 | 6 (ALTER) |
| `suspended_at` | TEXT |  | 运营撤销私信权限的时刻（SOCIAL_DB social_settings.social_suspended_at 的会话内镜像，v8）；非空时发送 / 编辑 / 表情 / 上传被拒，撤权那一刻该用户在线连接被断开。恢复时清空（SIGLA-2147）。 | 8 (ALTER) |
| `suspended_until` | TEXT |  | 社交撤权到期时刻的镜像（schema v10，SIGLA-2345）；NULL = 无期限。写路径按时刻惰性比较，到期即恢复可写。 | 10 (ALTER) |

表级 CHECK：`(status = 'accepted') = (accepted_at IS NOT NULL)`

触发器：
```sql
CREATE TRIGGER members_cursors_forward_only BEFORE UPDATE ON members
WHEN NEW.last_read_seq < OLD.last_read_seq OR NEW.cleared_through_seq < OLD.cleared_through_seq
BEGIN
  SELECT RAISE(ABORT, 'members: read and clear cursors only move forward');
END
```

### `message_attachments` — 附件元数据

消息附带的 R2 对象描述；对象内容不存 SQLite。

聚合：ChannelMessages · 主键：(seq, position) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `seq` | INTEGER | PK · FK→messages.seq | 所属消息序号，FK 到 messages。 | 1 |
| `position` | INTEGER | PK · CHECK(position >= 0) | 该消息附件的展示顺序，从 0 起。 | 1 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('image','file')) | image / file。 | 1 |
| `object_key` | TEXT | NOT NULL · CHECK(length(object_key) BETWEEN 1 AND 512) | R2 object key，不是公开 URL。 | 1 |
| `mime` | TEXT | NOT NULL · CHECK(length(mime) BETWEEN 1 AND 127) | 文件 MIME 类型。 | 1 |
| `size` | INTEGER | NOT NULL · CHECK(size >= 0) | 文件字节数。 | 1 |
| `width` | INTEGER | CHECK(width IS NULL OR width > 0) | 图片宽度；不适用或未知为 NULL。 | 1 |
| `height` | INTEGER | CHECK(height IS NULL OR height > 0) | 图片高度；不适用或未知为 NULL。 | 1 |

触发器：
```sql
CREATE TRIGGER message_attachments_max_four BEFORE INSERT ON message_attachments
WHEN (SELECT COUNT(*) FROM message_attachments WHERE seq = NEW.seq) >= 4
BEGIN
  SELECT RAISE(ABORT, 'message_attachments: at most four per message');
END
```
```sql
CREATE TRIGGER message_attachments_request_text_only BEFORE INSERT ON message_attachments
WHEN EXISTS (
  SELECT 1 FROM members WHERE status = 'request'
    AND user_id <> (SELECT sender_id FROM messages WHERE seq = NEW.seq)
)
BEGIN
  SELECT RAISE(ABORT, 'message_attachments: a pending request allows plain text only');
END
```

### `message_mentions` — 提及

按消息与用户去重的提及索引；活动通知由后续用例另写 D1。

聚合：ChannelMessages · 主键：(seq, user_id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `seq` | INTEGER | PK · FK→messages.seq | 所属消息序号，FK 到 messages。 | 1 |
| `user_id` | TEXT | PK | 被提及的真人用户 ID。 | 1 |

### `message_reactions` — 表情回应

消息 × 用户 × 表情唯一；修改通过受版本守护的 DELETE / INSERT，禁止 UPDATE。

聚合：ChannelMessages · 主键：(seq, user_id, emoji) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `seq` | INTEGER | PK · FK→messages.seq | 被回应消息序号，FK 到 messages。 | 1 |
| `user_id` | TEXT | PK | 作出回应的真人用户 ID。 | 1 |
| `emoji` | TEXT | PK · CHECK(length(emoji) BETWEEN 1 AND 64) | 回应表情文本。 | 1 |
| `created_at` | TEXT | NOT NULL | 回应时间，ISO TEXT。 | 1 |

触发器：
```sql
CREATE TRIGGER message_reactions_delete_stamped BEFORE DELETE ON message_reactions
WHEN (SELECT version FROM messages WHERE seq = OLD.seq) IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'message_reactions: stamp the message with the bumped head version first');
END
```
```sql
CREATE TRIGGER message_reactions_insert_stamped BEFORE INSERT ON message_reactions
WHEN (SELECT version FROM messages WHERE seq = NEW.seq) IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'message_reactions: stamp the message with the bumped head version first');
END
```
```sql
CREATE TRIGGER message_reactions_no_update BEFORE UPDATE ON message_reactions
BEGIN
  SELECT RAISE(ABORT, 'message_reactions: delete and insert instead of update');
END
```

### `messages` — 消息

永久保留行；删除清 body 与 card_payload_json，message_id 拒绝重复。

聚合：ChannelMessages · 主键：(seq) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `seq` | INTEGER | PK · CHECK(seq >= 1) | 频道内插入序，从 1 起，身份列不可改；用于排序与未读。 | 1 |
| `message_id` | TEXT | UQ · NOT NULL | 客户端生成 ULID，消息重试的幂等键。 | 1 |
| `version` | INTEGER | NOT NULL · CHECK(version >= 1) | 本条最近变更的 head.version；索引供增量查询。 | 1 |
| `sender_id` | TEXT | NOT NULL | 发送者真人 user_id，Bot 只通过分享卡片出现。 | 1 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('text','card','system')) | text / card / system，封闭集合。 | 1 |
| `body` | TEXT | CHECK(body IS NULL OR length(body) BETWEEN 1 AND 4000) | 文本正文；text 未删除时必填，软删时为 NULL。 | 1 |
| `card_kind` | TEXT | CHECK(card_kind IS NULL OR card_kind IN ('position','order','bot_run','strategy','market')) | 卡片种类，非卡片为 NULL。 | 1 |
| `card_ref` | TEXT |  | 不透明外部引用；strategy 必须是已发布快照 ID。 | 1 |
| `card_payload_json` | TEXT |  | 展示快照，不查询 JSON；软删清 NULL。 | 1 |
| `reply_to_seq` | INTEGER | FK→messages.seq · CHECK(reply_to_seq IS NULL OR reply_to_seq < seq) | 被回复的较早消息序号；无回复为 NULL，同实例自引用 FK。 | 1 |
| `created_at` | TEXT | NOT NULL | 创建时间，ISO TEXT。 | 1 |
| `edited_at` | TEXT |  | 最近编辑时间；未编辑时 NULL。 | 1 |
| `deleted_at` | TEXT |  | 软删墓碑；未删除时 NULL。 | 1 |
| `moderation` | TEXT | NOT NULL · DEFAULT 'visible' · CHECK(moderation IN ('visible','held','removed')) | 运营处置状态（v9，SIGLA-2344）：visible=正常；held=运营标待审（作者见原文，对方只见「待审核」）；removed=运营删除（双方只见墓碑，正文与附件仍在行里）。只由运营台举报处置（moderateDirectMessageForOps）与申诉成立恢复（message_release）改写；读路径按观看者折叠（foldDmMessageForViewer），媒体读路由对非 visible 拒读（作者读待审图除外）。 | 9 (ALTER) |
| `entities_json` | TEXT |  | 正文 entity（v12，SIG-249）：已校验 JSON 数组（mention / cashtag 由客户端发、link 由服务端从正文识别；UTF-16 左闭右开，形状同 @sigla/chat-kernel 的 Entity）。NULL = 存量消息，投影时按正文现算外链；撤回 / 运营折叠时清 NULL。编辑时按新正文重算（客户端可带新的 mention / cashtag）。 | 12 (ALTER) |

表级 CHECK：`(kind = 'card') = (card_kind IS NOT NULL)`；`card_kind IS NOT NULL OR (card_ref IS NULL AND card_payload_json IS NULL)`；`kind <> 'text' OR deleted_at IS NOT NULL OR body IS NOT NULL`；`deleted_at IS NULL OR (body IS NULL AND card_payload_json IS NULL)`

索引：
- UNIQUE (约束) (message_id)
- messages_version (version)

触发器：
```sql
CREATE TRIGGER messages_append_at_head BEFORE INSERT ON messages
WHEN NEW.seq IS NOT (SELECT last_seq FROM channel_head WHERE id = 1)
  OR NEW.version IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'messages: bump channel_head first, then insert seq = last_seq and version = head version');
END
```
```sql
CREATE TRIGGER messages_permanent BEFORE DELETE ON messages
BEGIN
  SELECT RAISE(ABORT, 'messages are permanent; soft-delete clears the body');
END
```
```sql
CREATE TRIGGER messages_request_single_text BEFORE INSERT ON messages
WHEN EXISTS (SELECT 1 FROM members WHERE status = 'request' AND user_id <> NEW.sender_id)
  AND (NEW.kind <> 'text' OR EXISTS (SELECT 1 FROM messages WHERE sender_id = NEW.sender_id))
BEGIN
  SELECT RAISE(ABORT, 'messages: a pending request allows the sender one plain text message');
END
```
```sql
CREATE TRIGGER messages_stamp_on_change BEFORE UPDATE ON messages
WHEN NEW.seq IS NOT OLD.seq
  OR NEW.message_id IS NOT OLD.message_id
  OR NEW.sender_id IS NOT OLD.sender_id
  OR NEW.kind IS NOT OLD.kind
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.version < OLD.version
  OR NEW.version IS NOT (SELECT version FROM channel_head WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'messages: identity columns are immutable and every change must carry the bumped head version');
END
```

### `outbox` — 投递 outbox

`@sigla/durable-work` 通用事务 outbox（ADR-0330 §2，SIG-134 迁移 v11 取代 `outbox`）：与会话变更同一 transactionSync 给每个收件人写一份会话摘要全量快照（topic `dm_fanout`），合并键 = 收件人，同一收件人只留最新一版；alarm 里 `drainOutbox` 逐条 RPC 到收件人的 SocialInbox DO，收件箱按 (会话, version) 幂等。

聚合：DirectConversationMembership · 主键：(id) · 引入：11

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 行 id = 投出信封的 `id`（UUID；迁移搬过来的旧行是确定性前缀 id），收件方另按载荷里的业务键幂等 | 11 |
| `topic` | TEXT | NOT NULL | topic 名；本 DO 有 `dm_fanout` | 11 |
| `coalesce_key` | TEXT |  | 合并键 = 收件人 user_id（= SocialInbox DO 名）；同 topic 同键的活行至多一条，新版覆盖旧版 | 11 |
| `payload_json` | TEXT | NOT NULL | `{ recipientId, update }`：update = ConversationInboxUpdate 快照（不含 conversationId，投递时补 DO 名） | 11 |
| `trace_json` | TEXT |  | 入表时的 `TraceCarrier` JSON；SIG-55 / SIG-56 接线前恒 NULL | 11 |
| `created_at` | INTEGER | NOT NULL | 首次入表时刻（ms）；迁移搬来的行取原 `created_at` / `next_attempt_at` | 11 |
| `due_at` | INTEGER | NOT NULL | 下次可投时刻（ms）：入表 = 当刻，失败后 = 当刻 + 指数退避（1 秒起、含抖动，封顶 10 分钟） | 11 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 | 已失败次数；投影类 topic 按 `SOCIAL_PROJECTION_MAX_ATTEMPTS` 永不置 dead，一直重试到投成功 | 11 |
| `last_error` | TEXT |  | 最近一次失败的异常类名（不记 message）；从没失败过为 NULL | 11 |
| `dead_at` | INTEGER |  | 置 dead 的时刻；NULL = 还在投。本 DO 的 topic 都是投影类、永不置 dead，正常恒 NULL | 11 |

索引：
- UNIQUE outbox_coalesce (topic, coalesce_key) WHERE coalesce_key IS NOT NULL AND dead_at IS NULL
- outbox_due (due_at) WHERE dead_at IS NULL

### `schema_migrations` — 迁移账本

与结构迁移同事务写入，构造时重入不会重复应用。

聚合：SchemaMigration · 主键：(version) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `version` | INTEGER | PK | 已应用的 schema 版本号，从 1 起连续追加。 | 1 |
| `applied_at` | TEXT | NOT NULL | 应用迁移时间，ISO TEXT。 | 1 |

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| migrateChannelSchema | `schema_migrations` `channel_head` | batch | `contexts/social/src/infrastructure/sqlite/migrate.ts` | DO transactionSync，每版迁移结构与版本行一起提交；v1 初始化同步头。 |
| openDirectConversationMember | `channel_meta` `members` | batch | `contexts/social/src/application/dm/directConversation.ts` | open 的最后一步，幂等：未初始化按 Worker 判定建元数据与两名成员（denied 不建）；已初始化按成员状态答，策略收紧不影响已接受的会话；发起者还没发言且判定转 direct 时把对方升为 accepted。 新建请求时写入服务端给的垃圾判据（request_spam）；direct 恒 NULL（SIGLA-2138）。收件人已注销时把对方 members.deactivated_at 写成打开时刻，会话以只读进入（SIGLA-2141）。 |
| setMemberBlocked | `members` | single | `contexts/social/src/application/dm/directConversation.ts` | 屏蔽联动（SIGLA-2141）：Worker 在 SOCIAL_DB 提交 user_blocks 后调用，只写本成员那一行的 blocked_at；SocialDirectConversation.setBlocked 随即断开被屏蔽方的在线连接，SocialInbox.setHidden 隐藏屏蔽者的列表行。解除只清本行、不补送屏蔽期间被拒的消息。 |
| sendDirectMessage | `channel_head` `messages` `members` `outbox` `message_attachments` `dm_media_uploads` | batch | `contexts/social/src/application/dm/directConversation.ts` | 同一 transactionSync：追加消息、发送者已读推进、回复即接受（收件人在请求里发言转 accepted）、给两名成员写 outbox（enqueueDmFanout）；请求未接受时发起者第二条被拒（REQUEST_PENDING，触发器兜底）；message_id 重复即原样返回不写。 带图片票据时同事务写 message_attachments 并把票据标成已用（最多 4 张，SIGLA-2144）。 |
| markDirectRead | `channel_head` `members` `outbox` | batch | `contexts/social/src/application/dm/directConversation.ts` | 只前进；bump head.version 让收件箱按 version 收下，只给本人写 outbox（enqueueDmFanout）。 |
| acceptDirectRequest | `channel_head` `members` `outbox` | batch | `contexts/social/src/application/dm/directConversation.ts` | 收件人接受请求：bump head.version、本成员转 accepted，给两名成员写 outbox（enqueueDmFanout）（收件人那行转 primary）。 |
| deleteDirectRequest | `channel_head` `members` `outbox` | batch | `contexts/social/src/application/dm/directConversation.ts` | 收件人删除请求：bump head.version、cleared_through_seq 推到当前末条，只给本人写 outbox（enqueueDmFanout）；状态仍 request。 |
| drainOutbox | `outbox` | single | `packages/durable-work/src/outbox.ts` | alarm 里 `drainOutbox`（sink 由 apps/server 壳注入）：按 due_at 取一批，投成功删行，失败 attempts + 1、记 last_error 并按退避改 due_at；先顺带删保留期（7 天）满的 dead 行。 |
| createDmMediaUpload / completeDmMediaUpload / discardDmMediaUpload | `dm_media_uploads` | single | `contexts/social/src/application/dm/directConversation.ts` | Worker 校验成员与资源类型后领票据（create）；字节写私有 R2 成功后标完成（complete）；写 R2 失败清票据（discard）。create 时顺带删过期未用的行。 |
| setMemberSuspended | `members` | single | `contexts/social/src/application/dm/directConversation.ts` | 运营撤权 / 恢复（SIGLA-2147）：Worker 在 SOCIAL_DB 写 social_settings 后调用，只写本成员那一行的 suspended_at；SocialDirectConversation.setSuspended 随即断开该用户的在线连接。 |
| releaseAttachmentsBothCleared / sweepOrphanMedia | `message_attachments` `dm_media_uploads` `media_sweep_meta` | batch | `apps/server/src/routes/social/SocialDirectConversation.ts` | 双方都清空到某条之后删该段的附件行并删 R2 对象；alarm / 上传时每小时最多一次清扫 dm/<conversationId>/ 下不在附件或未过期票据里的孤儿对象（SIGLA-2147）。 |

## 跨库 / 链上引用（无外键）

- `messages.sender_id` ↔ USER_DB users.user_id：公开资料只经 users /server 取 PublicUserCard。
- `message_attachments.object_key` ↔ R2 对象 key：上传与清理流程后续交付。
- `messages.card_ref` ↔ 外部分享对象 / strategy 已发布快照：不可读私有 StrategyOwner DO。
- `outbox.coalesce_key` ↔ SocialInbox DO（DO 名 = user_id）：最终一致：允许秒级延迟、不允许丢（ADR-0252 §13）。
- `members.user_id` ↔ USER_DB users.user_id：成员资格只在 open 时由 Worker 判定后写入。

## 保留与清理

- `channel_head`：永久保留消息行，软删清 body / card_payload_json；其他频道附属记录按显式用户动作管理，本票未提供清理入口。
- `messages`：永久保留消息行，软删清 body / card_payload_json；其他频道附属记录按显式用户动作管理，本票未提供清理入口。
- `channel_pins`：永久保留消息行，软删清 body / card_payload_json；其他频道附属记录按显式用户动作管理，本票未提供清理入口。
- `message_attachments`：撤回消息即删附件行并删私有 R2 原图（证据副本在 dm-evidence 另存）；双方都清空到某条后删该段附件行；其余随消息行保留。
- `message_mentions`：永久保留消息行，软删清 body / card_payload_json；其他频道附属记录按显式用户动作管理，本票未提供清理入口。
- `message_reactions`：永久保留消息行，软删清 body / card_payload_json；其他频道附属记录按显式用户动作管理，本票未提供清理入口。
- `schema_migrations`：永久保留已应用版本，不删改历史。
- `channel_meta`：与会话同寿，永久保留。
- `members`：与会话同寿，永久保留；注销只写 deactivated_at 墓碑、不删行（SIGLA-2141）；运营撤权只写 suspended_at，恢复时清空（SIGLA-2147）。
- `outbox`：投成功即删；dm_fanout 永不置 dead，失败按退避重试直到送达（积压超 60s 或重试 ≥ 5 次打 dm_fanout_backlog 告警）；dead 行（理论上不出现）保留 7 天后由 drain 删。
- `dm_media_uploads`：过期未挂到消息上的票据在下一次 create 时删行、由孤儿清扫删 R2 对象；已挂到消息上的票据随消息行保留，R2 对象在撤回 / 双方清空后删除。
- `media_sweep_meta`：单行游标永久保留，只更新 last_swept_at。

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `messages.body` | personal |  |
| `messages.card_payload_json` | personal |  |
| `message_attachments.object_key` | personal |  |

未列出的字段视为 internal。

## 业务流程

### ＋ 发送私信

1. 同 transactionSync 递增 channel_head.version 与 last_seq，插 messages（message_id 幂等）。
2. 发送者 members.last_read_seq 推到这条；两名成员各写一行 outbox。
3. 挂 alarm 投递到 SocialInbox DO；成功删行，失败退避。

### ↻ 表情 / 置顶变更（后续处理器契约）

1. 递增 channel_head.version，将受影响 messages.version 盖成新版本。
2. 写 message_reactions / channel_pins，替换走 DELETE / INSERT；按 version 增量同步。

### ⚑ 消息请求的垃圾判据（SIGLA-2138）

1. Worker 在 open 时读齐发送者的账户年龄与未处置举报数，按「被多人举报 > 新账户」算出标签交给会话 DO。
2. 会话 DO 把标签写进 channel_meta.request_spam；请求正文带外链时收件箱快照里的依据改判 link。
3. 收件人接受 / 回复后成员转 accepted，行回 primary，标签不再影响分区。

## 设计要点

- **完整同步契约**：见 ADR-0235 与 contexts/social/CONTEXT.md。消息恰好已在当前 head 版本时的漏 bump 不能由库独立辨别，后续处理器必须测试。
- **跨存储一致性**：会话 DO 与 SocialInbox DO 之间经同事务 outbox 保证最终一致；不再写回 SOCIAL_DB 频道摘要（ADR-0252 修订 ADR-0235）。

## 关系图

```mermaid
erDiagram
  messages ||--o{ channel_pins : "seq"
  messages ||--o{ dm_media_uploads : "message_seq"
  messages ||--o{ message_attachments : "seq"
  messages ||--o{ message_mentions : "seq"
  messages ||--o{ message_reactions : "seq"
  messages ||--o{ messages : "reply_to_seq"
  channel_head {
    INTEGER id PK
    INTEGER version
    INTEGER reset_version
    INTEGER last_seq
  }
  channel_meta {
    INTEGER id PK
    TEXT kind
    TEXT dm_user_lo
    TEXT dm_user_hi
    TEXT blocked_at
    TEXT created_at
    TEXT request_spam
  }
  channel_pins {
    INTEGER seq PK
    TEXT pinned_by
    TEXT pinned_at
  }
  dm_media_uploads {
    TEXT token PK
    TEXT user_id
    TEXT object_key UK
    TEXT mime
    INTEGER size
    INTEGER width
    INTEGER height
    TEXT created_at
    INTEGER expires_at
    TEXT completed_at
    INTEGER message_seq FK
  }
  media_sweep_meta {
    INTEGER id PK
    TEXT last_swept_at
  }
  members {
    TEXT user_id PK
    TEXT status
    TEXT accepted_at
    INTEGER last_read_seq
    TEXT read_at
    INTEGER cleared_through_seq
    TEXT joined_at
    INTEGER read_receipts
    TEXT blocked_at
    TEXT deactivated_at
    TEXT suspended_at
    TEXT suspended_until
  }
  message_attachments {
    INTEGER seq PK
    INTEGER position PK
    TEXT kind
    TEXT object_key
    TEXT mime
    INTEGER size
    INTEGER width
    INTEGER height
  }
  message_mentions {
    INTEGER seq PK
    TEXT user_id PK
  }
  message_reactions {
    INTEGER seq PK
    TEXT user_id PK
    TEXT emoji PK
    TEXT created_at
  }
  messages {
    INTEGER seq PK
    TEXT message_id UK
    INTEGER version
    TEXT sender_id
    TEXT kind
    TEXT body
    TEXT card_kind
    TEXT card_ref
    TEXT card_payload_json
    INTEGER reply_to_seq FK
    TEXT created_at
    TEXT edited_at
    TEXT deleted_at
    TEXT moderation
    TEXT entities_json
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
