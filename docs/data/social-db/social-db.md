<!-- 生成文件，勿手改。改语义：docs/data/social-db/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build social-db -->
# SOCIAL_DB 数据字典

> 社交图、群组、频道目录、活动通知、举报与治理审计。
>
> 用户身份与资料归 USER_DB；私信消息正文归每会话 SocialDirectConversation DO；金融状态归 HL / Polymarket。

- 引擎：Cloudflare D1（SQLite）；绑定：SOCIAL_DB（apps/server/wrangler.local.jsonc；远端待手动创建）
- 迁移：`apps/server/migrations/social`（0001_baseline.sql）
- 迁移指纹：`sha256:d34a699b83a2ac31`（语义层已对齐）
- 通用语言：[contexts/social/CONTEXT.md](../../../contexts/social/CONTEXT.md)
- 人读版：[social-db.html](./social-db.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 时间为服务端 ISO TEXT；新业务 ID 用 kernel newUlid()，user_id 沿用 users 的稳定 ID。
- 跨库 user_id 无外键，公开资料只经 users /server 门取 PublicUserCard。
- 多表条件写用 db.batch；无 JSON 查询，封闭枚举 CHECK、可增长种类参照表 FK。
- 本库只存非金融产品数据；建群、屏蔽、通知与清理流程是后续用例必须遵守的契约。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 社交图 | 关注与屏蔽了谁 | `user_blocks` `user_follows` `user_social_counters` |
| 群组 | 谁在群里、有什么权限 | `auto_group_templates` `auto_groups` `group_config_audit` `group_directory` `group_invite_index` `group_market_bindings` `group_memberships` `group_template_overrides` `group_tombstones` `platform_blocked_term_sets` `platform_link_allowlist_versions` |
| 会话目录 | 我和谁有私信 | `direct_conversations` |
| 通知与治理 | 发生了什么、如何处置 | `content_appeals` `content_dispositions` `content_reports` `social_notification_kinds` `social_notifications` |
| 社交设置 | 谁能联系我、看得到什么 | `social_settings` |

## 聚合（DDD）

### SocialGraph

- 根：`user_follows`；成员表：`user_follows`、`user_blocks`、`user_social_counters`
- 关注边、屏蔽与派生计数同库原子编排（SIGLA-1933）：关注 / 取关 / 屏蔽清关注都在一个 D1 batch 里连带改计数。
- 领域对象：
  - `社交类型与常量` — `contexts/social/src/domain/social.types.ts`
  - `followState / listFollowPage / FollowRepository` — `contexts/social/src/application/follows/userFollows.ts`
  - `blockState / BlockRepository` — `contexts/social/src/application/blocks/userBlocks.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 不能自关注或自屏蔽 | db | user_follows / user_blocks CHECK |
| 任一方向屏蔽禁止新增关注 | db | user_follows_not_blocked |
| 计数非负 | db | user_social_counters CHECK |
| 新增关注时边不存在且无屏蔽才写，计数 +1 与写边同 batch（重复关注不重复计数） | sql | d1FollowRepository.add 的 INSERT … SELECT … WHERE NOT EXISTS |
| 取关 / 屏蔽只对真实存在的边扣计数，扣减与删边同 batch | sql | d1BlockRepository.followRemovalStatements（UPDATE … WHERE EXISTS） |
| 关注双方须已命名且未注销；不能关注自己 | domain | users requireFollowParticipants；social followState（SELF_FOLLOW） |

### Group

- 根：`group_directory`；成员表：`group_directory`、`group_memberships`、`group_invite_index`、`auto_groups`、`group_market_bindings`、`auto_group_templates`、`group_tombstones`、`group_template_overrides`
- 群的权威在 SocialGroup DO（ADR-0279）；这里只有可重建的目录与成员关系投影。 自动群另有三张权威表（SIGLA-2298）：群键唯一（auto_groups）、粘性市场绑定、版本化模板——跨群不变量只能在 D1 守。
- 领域对象：
  - `角色梯子` — `contexts/social/src/domain/group/groupRoles.ts`
  - `群投影 outbox` — `contexts/social/src/application/group/groupProjectionOutbox.ts`
  - `市场绑定解析` — `contexts/social/src/domain/group/groupMarketBinding.ts`
  - `自动群模板` — `contexts/social/src/domain/group/autoGroupTemplate.ts`
  - `按市场找群 / 首次加入即落地` — `contexts/social/src/application/group/marketGroupEntry.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 自建群必须有 owner_id，自动群不能有；自动群恒公开 | db | group_directory CHECK |
| 投影只前进：旧版本写不覆盖新版本 | sql | applyGroupProjection（ON CONFLICT … WHERE excluded.version > version） |
| 一人一群一行，角色只认四级 | db | group_memberships PRIMARY KEY / role CHECK |
| 一个群键至多一个群；并发首次加入只落地一个 group_id | sql | createD1AutoGroupRegistry.claim（INSERT … ON CONFLICT(group_key) DO NOTHING + 回读） |
| 每个市场至多一条生效绑定；绑定粘性，自动写入不覆盖已有绑定 | db | group_market_bindings_active 部分唯一索引 + bind 的 ON CONFLICT DO NOTHING |
| 模板只追加，群读最新版本 | sql | auto_group_templates PRIMARY KEY (kind, version) + createD1AutoGroupTemplates（ORDER BY version DESC LIMIT 1） |

### Channel

- 根：`direct_conversations`；成员表：`direct_conversations`
- 私信目录；消息正文与私信成员态在 SocialDirectConversation DO，群频道在 SocialGroup DO。
- 领域对象：
  - `社交类型与常量` — `contexts/social/src/domain/social.types.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同用户对至多一个私信（user_lo, user_hi 唯一） | db | direct_conversations UNIQUE |
| 私信对 user_lo < user_hi | db | direct_conversations CHECK |

### Activity

- 根：`social_notifications`；成员表：`social_notifications`、`social_notification_kinds`
- 活动通知与可增长种类目录。
- 领域对象：
  - `社交类型与常量` — `contexts/social/src/domain/social.types.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 通知种类必须登记 | db | social_notifications.kind FK |

### Report

- 根：`content_reports`；成员表：`content_reports`、`content_dispositions`、`content_appeals`
- 内容举报治理队列；消息举报携带冻结证据快照；处置与申诉各自留行，申诉成立回写撤销与误判标。
- 领域对象：
  - `社交类型与常量` — `contexts/social/src/domain/social.types.ts`
  - `私信举报证据与上下文半径` — `contexts/social/src/domain/dm/dmReports.ts`
  - `处置与申诉规则` — `contexts/social/src/domain/reports/dispositions.ts`
  - `举报认领与申诉用例` — `contexts/social/src/application/moderation/appeals.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| target 列与 kind 一致 | db | content_reports CHECK |
| 同一个人对同一条消息至多一条举报 | db | content_reports_one_per_message |
| 消息举报必须同时带频道、消息 ID、发送者与证据快照；用户 / 群举报不带 | db | content_reports CHECK |
| 举报原因只认 spam / harassment / scam / illegal / other | db | content_reports.reason CHECK / isDmReportReason |
| 只有开放举报能被认领，且同一时刻只有一个认领人 | sql | createD1ContentReportRepository.claim（条件 UPDATE + 回读） |
| 每个处置最多一条申诉；7 天窗口与 72 小时复核时限由用例判定 | domain | submitAppeal / appealWindowOpen |
| 运营复核人不能是原处置人；群 admin 也不能复核本人处置 | domain | appealReviewerAllowed |
| 申诉成立必须撤销原处置并打误判标 | domain | resolveAppeal + revokeDisposition |

### SocialSettings

- 根：`social_settings`；成员表：`social_settings`
- 每用户一行的私信 / 邀请策略与隐私开关；无行 = 全默认（ADR-0252 §2 / §21）。
- 领域对象：
  - `社交设置` — `contexts/social/src/domain/socialSettings.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 私信策略只能是 everyone / following / nobody | db | social_settings.dm_policy CHECK |
| 群邀请策略只能是 everyone / following / nobody | db | social_settings.group_invite_policy CHECK |
| 非法枚举在写库前被用例拒绝 | domain | updateSocialSettings |
| 没有行 = 全默认 | domain | readSocialSettings 合并 DEFAULT_SOCIAL_SETTINGS |
| 社区规则同意时刻与版本同生同灭；撤权到期只能挂在撤权上 | db | social_settings CHECK（0005） |

### GroupConfig（辅助）

- 根：`platform_blocked_term_sets`；成员表：`platform_blocked_term_sets`、`platform_link_allowlist_versions`、`group_config_audit`
- 运营台维护的跨群配置：平台屏蔽词与链接白名单按版本只追加，群连接时注入群 DO；配置变更审计同时落 ops_audit。
- 领域对象：
  - `平台词表校验` — `contexts/social/src/domain/group/groupBlockedTerms.ts`
  - `平台链接白名单` — `contexts/social/src/domain/group/groupLinks.ts`
  - `配置仓储` — `contexts/social/src/infrastructure/d1/d1GroupConfig.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 平台词条必须带能命中的样例、正则可编译、长度 ≤ 200 | domain | validatePlatformBlockedTerms |
| 平台白名单不能包含短链 / 邀请链接域名 | domain | validatePlatformLinkHosts |
| 配置版本只追加、读最新 | sql | MAX(version) 查询（d1GroupConfig） |

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `auto_group_templates` — 自动群模板

asset / outcome 两份自动群模板，有版本、只追加（ADR-0280 §6，SIGLA-2298）。群引用模板（只记 kind），读时取该 kind 最新版本再叠单群覆盖（群 DO 的 template_overrides_json）。SIGLA-2314 起读路径每次取最新版本（模板改一次未覆盖的群立即生效），只按 (kind, version) 缓存解析结果。0008 播种 v1，与 BUILT_IN_AUTO_GROUP_TEMPLATES 逐字一致（D1 读不到时的兜底）。

聚合：Group · 主键：(kind, version) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `kind` | TEXT | PK · CHECK(kind IN ('asset','outcome')) | asset / outcome。 | 0001 |
| `version` | INTEGER | PK · CHECK(version >= 1) | 版本号，同一 kind 内递增；编辑模板 = 追加新版本（运营台归 SIGLA-2314）。 | 0001 |
| `body_json` | TEXT | NOT NULL | 模板正文 JSON：defaultChannelName / staffChannelName / rules（群规）；审核默认数值随 SIGLA-2302 加字段。解析失败的行被忽略、退回内置 v1。 | 0001 |
| `created_at` | TEXT | NOT NULL | 该版本创建时刻，ISO TEXT。 | 0001 |
| `created_by` | TEXT |  | 写该版本的运营人员 operatorId（SIGLA-2314）；迁移播种的 v1 为 system。 | 0001 |

种子行：`[{"kind":"asset","version":1,"body_json":"{\"defaultChannelName\":\"general\",\"staffChannelName\":\"staff\",\"rules\":\"Welcome! This group is hosted by Sigla for everyone trading this asset.\\n• Be respectful. No spam, shilling or pump calls.\\n• Never share seed phrases or private keys. Sigla staff and group moderators will never DM you asking for funds or keys.\\n• Nothing here is financial advice.\"}","created_at":"2026-11-11T00:00:00.000Z","created_by":null},{"kind":"outcome","version":1,"body_json":"{\"defaultChannelName\":\"general\",\"staffChannelName\":\"staff\",\"rules\":\"Welcome! This group is hosted by Sigla for everyone following this outcome.\\n• Be respectful. No spam or vote-buying.\\n• Never share seed phrases or private keys. Sigla staff and group moderators will never DM you asking for funds or keys.\\n• Nothing here is financial advice.\"}","created_at":"2026-11-11T00:00:00.000Z","created_by":null}]`

### `auto_groups` — 已落地的自动群

自动群代际的权威（ADR-0279 §4 / ADR-0280 §4 §5，SIGLA-2298 / 2300）：群键在「未退休」的代际上唯一，一个群键至多一个活着的群。首次加入时 `INSERT … ON CONFLICT(group_key) WHERE retired_at IS NULL DO NOTHING` + 回读，并发两人首次加入回读到同一个 group_id；虚群（还没人加入）没有行。outcome 的 question / standalone 群归档时退休，HL 复用同一 id 时落地新群；旧群按 group_id 保留到保留期满。

聚合：Group · 主键：() · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `group_key` | TEXT | NOT NULL · CHECK(group_key LIKE 'asset:%' OR group_key LIKE 'outcome:%') | 群键（asset:<SYM> / asset:spot:<tokenId> / asset:hip3:<dex>:<SYM> / outcome:question\|standalone\|recurring:…），CHECK 只认 asset: / outcome: 前缀。唯一性只在 retired_at IS NULL 的代际上成立（部分唯一索引）。 | 0001 |
| `group_id` | TEXT | UQ · NOT NULL | 认领时生成的群 ID = SocialGroup DO 名；认领输家回读到赢家的值。 | 0001 |
| `template_kind` | TEXT | NOT NULL · CHECK(template_kind IN ('asset','outcome')) | 该群引用哪份自动群模板（asset / outcome），只记 kind，读时取最新版本。 | 0001 |
| `created_at` | TEXT | NOT NULL | 认领时刻，ISO TEXT。 | 0001 |
| `retired_at` | TEXT |  | 群键退休时刻（v9 重建表，SIGLA-2300）：outcome 的 question / standalone 群归档时写入，之后同一 group_key 可被 HL 复用的 id 重新落地；recurring 系列群与 asset 群不退休（要复活同一个群）。NULL = 当前代际。 | 0001 |
| `merged_into_group_id` | TEXT |  | 合并目标群 ID（SIGLA-2314）：群键退休后，之后自动解析到该键的新市场仍落到目标群，不新建同名群；NULL = 没合并过。 | 0001 |

索引：
- UNIQUE (约束) (group_id)
- UNIQUE auto_groups_live_group_key (group_key) WHERE retired_at IS NULL

### `content_appeals` — 申诉

被处置人对一次处置的申诉；每个处置限一次、7 天内提出。自建群 staff 处置进本群 admin 队列，其余进运营队列；运营复核人不能是原处置人。成立即撤销原处置并给处置打误判标。

聚合：Report · 主键：(appeal_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `appeal_id` | TEXT | PK | 申诉 ULID。 | 0001 |
| `disposition_id` | TEXT | UQ · FK→content_dispositions.disposition_id · NOT NULL | 被申诉处置；UNIQUE 保证每个处置只申诉一次。 | 0001 |
| `appellant_id` | TEXT | NOT NULL | 申诉人 user_id（处置目标本人）。 | 0001 |
| `review_scope` | TEXT | NOT NULL · CHECK(review_scope IN ('ops','group')) | ops / group，与处置的 review_scope 一致。 | 0001 |
| `group_id` | TEXT |  | 自建群群 ID（group scope 复核队列按它查）；运营 scope 也保留来源群便于定位。 | 0001 |
| `original_actor_id` | TEXT | NOT NULL | 原处置人 ID；运营队列据此排除本人复核。 | 0001 |
| `status` | TEXT | NOT NULL · DEFAULT 'open' · CHECK(status IN ('open','accepted','rejected')) | open / accepted / rejected。 | 0001 |
| `message` | TEXT | NOT NULL · CHECK(length(message) BETWEEN 1 AND 1000) | 申诉理由，1–1000 字。 | 0001 |
| `reviewer_id` | TEXT |  | 复核人 operatorId 或群 admin user_id；open 时 NULL。 | 0001 |
| `decision_reason` | TEXT |  | 复核理由，必填。 | 0001 |
| `created_at` | TEXT | NOT NULL | 提交时刻，ISO TEXT。 | 0001 |
| `decided_at` | TEXT |  | 结案时刻；open 必须 NULL。 | 0001 |
| `sla_due_at` | TEXT | NOT NULL | 复核时限：提交后 72 小时（ADR-0282 §5）。 | 0001 |
| `misjudged` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(misjudged IN (0,1)) | 申诉成立 = 1；与处置行的 false_positive 同步。 | 0001 |

表级 CHECK：`(status = 'open') = (decided_at IS NULL)`；`(decided_at IS NULL) = (reviewer_id IS NULL)`

索引：
- UNIQUE (约束) (disposition_id)
- content_appeals_by_group (group_id, status, created_at) WHERE group_id IS NOT NULL
- content_appeals_by_user (appellant_id, created_at DESC)
- content_appeals_ops_queue (review_scope, status, created_at)

### `content_dispositions` — 处置记录

每一次可申诉处置的权威记录：谁、对谁、做了什么、原因、期限与消息证据快照。群 staff 处置由 Worker 在群 DO 动作成功后写入；运营处置写 operatorId；系统（AutoMod）处置在首次申诉时按通知补行。申诉成立后 revoked_at / false_positive 回写。

聚合：Report · 主键：(disposition_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `disposition_id` | TEXT | PK | 处置 ID；群内处置与 `group_member_notices.notice_id` 相同，用户从通知发起申诉。 | 0001 |
| `report_id` | TEXT |  | 来源举报 ID；非举报处置（群内直接管理、AutoMod）为 NULL。 | 0001 |
| `source` | TEXT | NOT NULL · CHECK(source IN ('operator','group_staff','system')) | operator / group_staff / system，决定审计口径与申诉复核范围。 | 0001 |
| `review_scope` | TEXT | NOT NULL · CHECK(review_scope IN ('ops','group')) | ops = 运营复核；group = 自建群 admin 复核（仅 origin=user 的群）。 | 0001 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ( 'message_remove','message_hold','member_timeout','member_kick','member_ban','social_suspend' )) | message_remove / message_hold / member_timeout / member_kick / member_ban / social_suspend。 | 0001 |
| `target_user_id` | TEXT |  | 被处置用户；群成员动作与社交撤权必填，群消息动作取消息发送者。 | 0001 |
| `target_group_id` | TEXT |  | 处置发生的群；社交撤权记首个群通知的群 ID。 | 0001 |
| `target_channel_id` | TEXT |  | 消息处置的频道；成员动作与社交撤权为 NULL。 | 0001 |
| `target_seq` | INTEGER | CHECK(target_seq IS NULL OR target_seq >= 1) | 消息处置的频道内序号；成员动作与社交撤权为 NULL。 | 0001 |
| `target_message_id` | TEXT |  | 消息 ULID；成员动作与社交撤权为 NULL。 | 0001 |
| `actor_id` | TEXT | NOT NULL | 处置人：运营 operatorId、群成员 user_id 或 automod。 | 0001 |
| `actor_role` | TEXT |  | 群 staff 角色；运营为 operator；系统为 NULL。 | 0001 |
| `reason` | TEXT | NOT NULL | 举报原因类别；社交撤权固定 social_suspension，AutoMod 固定 automod。 | 0001 |
| `detail` | TEXT |  | 处置说明（运营自由文本）。 | 0001 |
| `expires_at` | TEXT |  | 禁言 / 社交撤权到期时刻；永久处置与消息动作为 NULL。 | 0001 |
| `evidence_json` | TEXT |  | 处置时的消息快照（正文 / 卡片 / 附件元数据）；非消息处置为 NULL。 | 0001 |
| `appealable` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(appealable IN (0,1)) | 是否允许申诉；v1 处置均可申诉，保留列为后续例外。 | 0001 |
| `created_at` | TEXT | NOT NULL | 处置落库时刻，ISO TEXT；申诉 7 天窗口从此算。 | 0001 |
| `revoked_at` | TEXT |  | 申诉成立 / 人工撤销时刻；NULL = 仍生效。 | 0001 |
| `revoked_by` | TEXT |  | 复核人 operatorId 或群 admin user_id。 | 0001 |
| `false_positive` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(false_positive IN (0,1)) | 申诉成立 = 1，作为误判样本留存（ADR-0282 §5）。 | 0001 |

索引：
- content_dispositions_by_group (target_group_id, created_at DESC) WHERE target_group_id IS NOT NULL
- content_dispositions_by_report (report_id) WHERE report_id IS NOT NULL
- content_dispositions_by_target_user (target_user_id, created_at DESC) WHERE target_user_id IS NOT NULL

### `content_reports` — 内容举报

私信消息 / 群消息 / 用户 / 群的统一举报队列；消息举报按消息 ID 冻结证据快照（正文 / 卡片 / 附件元数据 + 图片副本），发送者撤回也不影响复核。同一举报人对同一目标唯一，已处理保留 1 年。

聚合：Report · 主键：(report_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `report_id` | TEXT | PK | 举报 ULID。 | 0001 |
| `reporter_id` | TEXT | NOT NULL | 举报发起用户 ID。 | 0001 |
| `target_kind` | TEXT | NOT NULL · CHECK(target_kind IN ('dm_message','group_message','user','group')) | dm_message / group_message / user / group，决定互斥的 target 列；群消息由群 DO 经 outbox 写入。 | 0001 |
| `target_user_id` | TEXT |  | user 举报的目标用户；任一消息举报时为该消息发送者（供「被多人举报」垃圾信号复用）；group 举报为 NULL。 | 0001 |
| `target_group_id` | TEXT |  | group 举报目标；group_message 所属群；user 举报可带群上下文（自建群 staff 只看本群举报），dm_message 必须 NULL。 | 0001 |
| `target_channel_id` | TEXT |  | 消息举报所属频道（私信会话 ID 或群频道 ID）；非消息举报必须 NULL。 | 0001 |
| `target_message_id` | TEXT |  | 消息 ULID（私信 SIGLA-2147 / 群消息 SIGLA-2306）；非消息举报必须 NULL。 | 0001 |
| `reason` | TEXT | NOT NULL · CHECK(reason IN ('spam','harassment','scam','illegal','impersonation','other')) | spam / harassment / scam / illegal / impersonation / other；后三者进运营优先队列。 | 0001 |
| `detail` | TEXT | CHECK(detail IS NULL OR length(detail) BETWEEN 1 AND 500) | 补充说明；NULL 表示未填写。 | 0001 |
| `evidence_json` | TEXT |  | 消息举报那一刻冻结的证据快照 JSON（正文 / 卡片 / 附件元数据 / 图片证据副本 key）；user / group 举报为 NULL。 | 0001 |
| `status` | TEXT | NOT NULL · DEFAULT 'open' · CHECK(status IN ('open','resolved','dismissed')) | open 等待处置，resolved 已处理，dismissed 已驳回。 | 0001 |
| `created_at` | TEXT | NOT NULL | 由服务端写入的创建时间，ISO TEXT。 | 0001 |
| `resolved_at` | TEXT |  | 处置时刻；open 必须 NULL，已处置必须有值。 | 0001 |
| `resolved_by` | TEXT |  | 处置人 user_id，与 resolved_at 同时为空或有值。 | 0001 |
| `claimed_by` | TEXT |  | 认领这条举报的运营人员 operatorId；NULL = 未认领。认领只防重复处理，不改变举报状态。 | 0001 |
| `claimed_at` | TEXT |  | 认领时刻；与 claimed_by 同时为空或有值。 | 0001 |
| `group_handled_status` | TEXT | CHECK(group_handled_status IS NULL OR group_handled_status IN ('resolved','dismissed')) | 自建群 staff 对优先类举报（scam / impersonation / illegal）的群内结论 resolved / dismissed；NULL = staff 没处理过。不关单：status 仍 open、留在运营队列（SIGLA-2329，ADR-0282 §5）。 | 0001 |
| `group_handled_by` | TEXT |  | 处理该优先类举报的群 staff user_id；与 group_handled_status 同时写。 | 0001 |
| `group_handled_at` | TEXT |  | staff 处理时刻（ISO TEXT）；本群 Handled 分区按它与 resolved_at 取近 30 天。 | 0001 |

表级 CHECK：`(target_kind = 'dm_message' AND target_user_id IS NOT NULL AND target_channel_id IS NOT NULL AND target_message_id IS NOT NULL AND target_group_id IS NULL AND evidence_json IS NOT NULL) OR (target_kind = 'group_message' AND target_user_id IS NOT NULL AND target_group_id IS NOT NULL AND target_channel_id IS NOT NULL AND target_message_id IS NOT NULL AND evidence_json IS NOT NULL) OR (target_kind = 'user' AND target_user_id IS NOT NULL AND target_channel_id IS NULL AND target_message_id IS NULL AND evidence_json IS NULL) OR (target_kind = 'group' AND target_group_id IS NOT NULL AND target_user_id IS NULL AND target_channel_id IS NULL AND target_message_id IS NULL AND evidence_json IS NULL)`；`(status = 'open') = (resolved_at IS NULL)`；`(resolved_at IS NULL) = (resolved_by IS NULL)`

索引：
- content_reports_against_user (status, target_user_id) WHERE target_user_id IS NOT NULL
- content_reports_claim (status, claimed_by) WHERE claimed_by IS NOT NULL
- content_reports_group_queue (target_group_id, status, created_at) WHERE target_group_id IS NOT NULL
- UNIQUE content_reports_one_per_dm_message (reporter_id, target_channel_id, target_message_id) WHERE target_kind = 'dm_message'
- UNIQUE content_reports_one_per_group (reporter_id, target_group_id) WHERE target_kind = 'group'
- UNIQUE content_reports_one_per_group_message (reporter_id, target_group_id, target_message_id) WHERE target_kind = 'group_message'
- UNIQUE content_reports_one_per_user (reporter_id, target_user_id, <expr>) WHERE target_kind = 'user'
- content_reports_queue (status, created_at)

### `direct_conversations` — 私信目录

「我和谁有私信」的目录，一对用户一行（ADR-0281 §7，SIGLA-2287 从 channels 拆出）。只在 open 时写；成员状态、已读与清空游标、消息都住会话 DO，本表不随消息变化。

聚合：Channel · 主键：(conversation_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `conversation_id` | TEXT | PK | 私信会话 ID = SocialDirectConversation DO 名 = dm_ + base32(sha256(lo:hi))（directConversationIdOf）。 | 0001 |
| `user_lo` | TEXT | NOT NULL | 双方字节序较小的 user_id。 | 0001 |
| `user_hi` | TEXT | NOT NULL | 双方字节序较大的 user_id（CHECK lo < hi，与 lo 一起唯一）。 | 0001 |
| `created_by` | TEXT | NOT NULL | 发起 open 的 user_id。 | 0001 |
| `created_at` | TEXT | NOT NULL | 由服务端写入的创建时间，ISO TEXT。 | 0001 |

表级 CHECK：`user_lo < user_hi`

索引：
- UNIQUE (约束) (user_lo, user_hi)
- direct_conversations_by_hi (user_hi)

### `group_config_audit` — 群配置审计

运营台自动群配置的变更审计（SIGLA-2314）：模板版本 / 平台词表 / 平台白名单 / 单群覆盖 / 合并 / 改绑 / moderator 各写一条；同时写 USER_DB ops_audit 记运营身份。

聚合：GroupConfig · 主键：(audit_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `audit_id` | TEXT | PK | 审计 ID（ULID 形状的确定性串）。 | 0001 |
| `action` | TEXT | NOT NULL · CHECK(action IN ( 'template_save', 'platform_terms_save', 'platform_links_save', 'group_template_overrides', 'group_merge', 'group_move_bindings', 'group_moderator', 'official_group_create' )) | 动作闭集：template_save / platform_terms_save / platform_links_save / group_template_overrides / group_merge / group_move_bindings / group_moderator / official_group_create。 | 0001 |
| `target` | TEXT | NOT NULL | 作用对象（模板 kind:vN、平台表名或 groupId）。 | 0001 |
| `detail_json` | TEXT | NOT NULL | 变更摘要 JSON（版本号 / 移动数量等），不放正文。 | 0001 |
| `operator_id` | TEXT | NOT NULL | 操作人 operatorId。 | 0001 |
| `created_at` | TEXT | NOT NULL | 发生时刻，ISO TEXT。 | 0001 |

索引：
- group_config_audit_recent (created_at)

### `group_directory` — 群目录（投影）

发现 / 搜索 / 「我建的群」用的群目录投影（ADR-0279 §4，SIGLA-2289）。权威在 SocialGroup DO，本表由群 DO 经投影 outbox 写入、按 version 幂等，可从群 DO 重建。成员数与最近活跃时间节流写回（活跃每 60 秒至多一次）。 群发现（SIGLA-2301）另有 messages_24h / name_key / symbol_key 与 scam / impersonation 两列：目录按近 24 小时消息数排，搜索按规范化群名与绑定符号前缀匹配，带骗 / 冒充标识的群退出发现。

聚合：Group · 主键：(group_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `group_id` | TEXT | PK | 群 ID = SocialGroup DO 名（grp_ + ULID，与 HL 无关）。 | 0001 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 160) | 群名快照（群 DO 写入时的值）。 | 0001 |
| `origin` | TEXT | NOT NULL · CHECK(origin IN ('asset','outcome','user')) | 来源：asset / outcome 自动群、user 自建群（ADR-0278 §2）。 | 0001 |
| `visibility` | TEXT | NOT NULL · CHECK(visibility IN ('public','private')) | public 公开 / private 私密；自动群恒 public（CHECK）。 | 0001 |
| `owner_id` | TEXT |  | 自建群的 owner user_id；自动群为 NULL（owner 是系统身份 Sigla 运营）。 | 0001 |
| `member_count` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(member_count >= 0) | 成员数快照，随加入 / 退出的投影更新。 | 0001 |
| `created_at` | TEXT | NOT NULL | 建群时刻，ISO TEXT。 | 0001 |
| `last_active_at` | TEXT | NOT NULL | 最近一条消息时刻（节流写回，最多落后 60 秒）。 | 0001 |
| `archived_at` | TEXT |  | 归档 / 取缔时刻；NULL = 活着（归档用例归 SIGLA-2300 / 2308，取缔归 SIGLA-2313）。 | 0001 |
| `version` | INTEGER | NOT NULL · CHECK(version >= 1) | 投影版本（群 DO 的 projection_version）；只接受更大的版本。 | 0001 |
| `group_key` | TEXT |  | 自动群的群键（asset:BTC / outcome:question:198 …，ADR-0280 §1）；自建群 NULL。群 DO 落地时写入，随目录投影带过来（SIGLA-2298）。 | 0001 |
| `official` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(official IN (0,1)) | 官方标识（1 = 挂 official，ADR-0278 §2）：自动群默认 1，asset:spot:* / asset:hip3:* 非锚独立群为 0（ADR-0280 §6）。升级前排进 outbox 的旧投影没有这一项，按 0 写。 | 0001 |
| `messages_24h` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(messages_24h >= 0) | 近 24 小时消息数（ADR-0284 §5，SIGLA-2301）：群 DO 按小时桶计数，随「最近活跃」的 60 秒节流一起投影；目录与搜索按它排序，而不是成员数。读侧对最后活跃超过 24 行的行按 0 老化。 | 0001 |
| `scam` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(scam IN (0,1)) | 运营挂的诈骗标识（ADR-0282 §7 / ADR-0283 §5，SIGLA-2313）：群 DO 随目录投影写入；1 = 退出目录与搜索，两壳群页红色警示。与 official / impersonation 互斥。 | 0001 |
| `impersonation` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(impersonation IN (0,1)) | 运营挂的冒充标识（SIGLA-2313）：群 DO 随目录投影写入；语义与 scam 相同，二者互斥。 | 0001 |
| `name_key` | TEXT | NOT NULL · DEFAULT '' | 群名的搜索规范化（NFKC + 小写 + 空白折叠，SIGLA-2301）：整名前缀与逐词前缀匹配用；旧投影行在下一次目录写回前为空。 | 0001 |
| `symbol_key` | TEXT | NOT NULL · DEFAULT '' | 自动群绑定符号的搜索规范化（空格分隔的候选词，SIGLA-2301）：asset:BTC → btc；asset:hip3:xyz:TSLA → tsla xyz:tsla；spot / outcome 键不派生（群名本身已覆盖）。 | 0001 |
| `banned_at` | TEXT |  | 取缔时刻（SIGLA-2313）：群 DO 随目录投影写入；非空 = 平台取缔。取缔同时写 archived_at（只读、退出发现），撤销取缔时两列一起清空。 | 0001 |

表级 CHECK：`origin = 'user' OR visibility = 'public'`；`(origin = 'user') = (owner_id IS NOT NULL)`

索引：
- group_directory_by_group_key (group_key) WHERE group_key IS NOT NULL
- group_directory_by_owner (owner_id) WHERE owner_id IS NOT NULL
- group_directory_discoverable (visibility) WHERE archived_at IS NULL
- group_directory_hot (origin, messages_24h DESC, member_count DESC) WHERE archived_at IS NULL
- group_directory_name_key (name_key) WHERE archived_at IS NULL

### `group_invite_index` — 邀请链接索引（投影）

邀请 token → 群 ID 的全局索引（ADR-0278 §7，SIGLA-2307）：Worker 拿到链接先查这里定位群 DO，再问 DO 链接是否过期 / 用完 / 撤销。行由群 DO 经投影 outbox（inviteIndex）写入；不删（群不存在时读路径回 INVITE_NOT_FOUND）。

聚合：Group · 主键：(token) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `token` | TEXT | PK | 邀请链接 token（ULID，PK），与群 DO 的 group_invite_links.token 一致。 | 0001 |
| `group_id` | TEXT | NOT NULL | 群 ID = SocialGroup DO 名。 | 0001 |

### `group_market_bindings` — 市场绑定

粘性的市场 → 群键绑定（ADR-0280 §2，SIGLA-2298）。落地时按当时 HL 元数据解析结果写 `auto`，之后 HL 元数据怎么变都不静默改绑；改绑 / 合并 / 拆分只有运营（`operator`，SIGLA-2314）。outcome 群归档时关闭（SIGLA-2300），HL 复用同一 id 时解析出新群。

聚合：Group · 主键：(binding_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `binding_id` | INTEGER | PK | 自增行 ID（同一市场关闭后可再绑，故不拿 market_ref 当主键）。 | 0001 |
| `market_ref` | TEXT | NOT NULL | 市场引用：perp:<coin>（主 dex 与 HIP-3 dex:COIN）/ spot:<tokenId> / outcome:<outcomeId>。 | 0001 |
| `group_key` | TEXT | NOT NULL | 绑到的群键（不挂外键：运营覆盖可以先于落地）。 | 0001 |
| `source` | TEXT | NOT NULL · CHECK(source IN ('auto','operator')) | auto = 落地时自动解析写入；operator = 运营覆盖（解析规则 1）。 | 0001 |
| `bound_at` | TEXT | NOT NULL | 绑定时刻，ISO TEXT。 | 0001 |
| `closed_at` | TEXT |  | 关闭时刻；NULL = 生效中。部分唯一索引保证每个市场至多一条生效绑定。 | 0001 |

索引：
- UNIQUE group_market_bindings_active (market_ref) WHERE closed_at IS NULL
- group_market_bindings_by_group (group_key)

### `group_memberships` — 我加入的群（投影）

「谁在哪个群」投影：我加入的群列表与账号注销联动用（ADR-0279 §4）。权威成员行在 SocialGroup DO；群 DO 经投影 outbox 写入，退群删行，按 version 幂等。 SIGLA-2329 起也是成员列表的读源：GET /groups/:groupId/members 按（role_rank, joined_at, user_id）keyset 每页 50，不唤醒群 DO。

聚合：Group · 主键：(user_id, group_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 成员 user_id。 | 0001 |
| `group_id` | TEXT | PK | 群 ID（group_directory.group_id，跨表无外键：投影各自到达）。 | 0001 |
| `role` | TEXT | NOT NULL · CHECK(role IN ('owner','admin','moderator','member')) | 角色快照：owner > admin > moderator > member（ADR-0278 §5）。 | 0001 |
| `joined_at` | TEXT | NOT NULL | 加入时刻，ISO TEXT。 | 0001 |
| `version` | INTEGER | NOT NULL · CHECK(version >= 1) | 投影版本；删除只删比它旧的行。 | 0001 |
| `timed_out_until` | TEXT |  | 禁言到期（ISO TEXT）；NULL = 没被禁言。群 DO 在禁言 / AutoMod / 申诉撤销时推一版成员投影写入（SIGLA-2329），成员列表据此显示「Muted · 剩余」，读侧按当前时间过滤已过期的。 | 0001 |
| `role_rank` | INTEGER |  | role 的虚拟生成列（owner 0 / admin 1 / moderator 2 / member 3），不存储，只为成员列表 keyset 排序索引 group_memberships_member_list。 | 0001 |

索引：
- group_memberships_by_group (group_id)
- group_memberships_member_list (group_id, role_rank, joined_at, user_id)

### `group_template_overrides` — 自动群单群覆盖投影

运营台模板页「Overridden in」的统计源（ADR-0280 §6、ADR-0283 §5，SIGLA-2346）：单群覆盖的权威在群 DO（group_profile.template_overrides_json），运营台写覆盖后把「哪个群覆盖了哪些字段」投影到这里，按字段统计时不必逐个唤醒群 DO。打开群详情配置时顺带补齐历史覆盖的投影。

聚合：Group · 主键：(group_id, field) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `group_id` | TEXT | PK | 覆盖所在的自动群 ID（grp_ + ULID）。 | 0001 |
| `field` | TEXT | PK | 运营台字段目录 ID（AUTO_GROUP_TEMPLATE_FIELDS；组合字段如 mentionLimit 算一项）。 | 0001 |
| `template_kind` | TEXT | NOT NULL · CHECK(template_kind IN ('asset','outcome')) | 群引用的模板：asset / outcome。 | 0001 |
| `updated_at` | TEXT | NOT NULL | 最近一次写这个群覆盖投影的时刻，ISO TEXT。 | 0001 |

索引：
- group_template_overrides_by_field (template_kind, field)

### `group_tombstones` — 群墓碑

群 DO 删除后的只读墓碑（ADR-0279 §4、ADR-0283 §5，SIGLA-2345）：自建群解散 / 取缔满 30 天、自动群归档满 1 年时，保留期作业在清空群 DO 之前写入「它是谁」与整份群治理审计快照；运营台按群 ID / 群键查到已删除的群读这一行（生命周期 deleted）。

聚合：Group · 主键：(group_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `group_id` | TEXT | PK | 群 ID（grp_ + ULID），与原群 DO 名相同。 | 0001 |
| `name` | TEXT | NOT NULL | 删除前的群名。 | 0001 |
| `origin` | TEXT | NOT NULL · CHECK(origin IN ('asset','outcome','user')) | 来源：asset / outcome 自动群、user 自建群（含运营建的官方群）。 | 0001 |
| `visibility` | TEXT | NOT NULL · CHECK(visibility IN ('public','private')) | public / private。 | 0001 |
| `group_key` | TEXT |  | 自动群的群键；自建群 / 官方群 NULL。 | 0001 |
| `owner_id` | TEXT |  | 自建群 owner；官方群为 Sigla 系统身份；自动群 NULL。 | 0001 |
| `official` | INTEGER | NOT NULL · DEFAULT 0 | 删除前是否挂官方标识。 | 0001 |
| `scam` | INTEGER | NOT NULL · DEFAULT 0 | 删除前是否挂诈骗标识。 | 0001 |
| `impersonation` | INTEGER | NOT NULL · DEFAULT 0 | 删除前是否挂冒充标识。 | 0001 |
| `created_at` | TEXT | NOT NULL | 建群时刻，ISO TEXT。 | 0001 |
| `archived_at` | TEXT |  | 归档（解散 / 取缔 / 自动群无可交易市场）时刻。 | 0001 |
| `banned_at` | TEXT |  | 取缔时刻；NULL = 不是被取缔。 | 0001 |
| `banned_by` | TEXT |  | 取缔执行人 operatorId。 | 0001 |
| `deleted_at` | TEXT | NOT NULL | 群 DO 被清空的时刻；墓碑满 1 年由自建群保留期作业删除。 | 0001 |
| `deleted_reason` | TEXT | NOT NULL · CHECK(deleted_reason IN ('dissolved','taken_down','retention')) | dissolved = owner 解散 / taken_down = 运营取缔 / retention = 自动群归档满 1 年。 | 0001 |
| `audit_json` | TEXT | NOT NULL | 删除前的群治理审计快照（GroupGovernanceAuditView[]，新 → 旧，至多 2000 条）；含运营动作的 change。 | 0001 |

索引：
- group_tombstones_deleted (deleted_at)
- group_tombstones_key (group_key) WHERE group_key IS NOT NULL

### `platform_blocked_term_sets` — 平台屏蔽词版本

平台屏蔽词表（ADR-0282 §2 R10，SIGLA-2314）：只追加版本，读端取最新。每条 = 正则 + 必须命中的样例，运营台保存时校验样例命中、正则可编译与长度上限（200 字），错误整份拒绝。

聚合：GroupConfig · 主键：(version) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `version` | INTEGER | PK · CHECK(version >= 1) | 版本号，从 1 递增；保存 = 追加新版本。 | 0001 |
| `entries_json` | TEXT | NOT NULL | 词条 JSON 数组 [{pattern, sample}]；样例是保存时的单测，读端只编译 pattern。 | 0001 |
| `created_at` | TEXT | NOT NULL | 版本创建时刻，ISO TEXT。 | 0001 |
| `created_by` | TEXT | NOT NULL | 写该版本的运营人员 operatorId；迁移播种 v1 为 system。 | 0001 |

种子行：`[{"version":1,"entries_json":"[{\"pattern\":\"seed\\\\s*phrase\",\"sample\":\"send me your seed phrase\"},{\"pattern\":\"助记词|恢复词组|助記詞\",\"sample\":\"把助记词发我\"},{\"pattern\":\"private\\\\s*key|privatekey\",\"sample\":\"share your private key\"},{\"pattern\":\"私钥|私鑰\",\"sample\":\"验证私钥\"},{\"pattern\":\"airdrop\\\\s*claim|claim\\\\s*(your\\\\s*)?airdrop\",\"sample\":\"airdrop claim now\"},{\"pattern\":\"领取空投|空投领取\",\"sample\":\"点击领取空投\"},{\"pattern\":\"support\\\\s*ticket\",\"sample\":\"open a support ticket\"},{\"pattern\":\"工单.{0,6}(验证|处理)\",\"sample\":\"工单需要验证\"},{\"pattern\":\"dm\\\\s*me\",\"sample\":\"dm me for profit\"},{\"pattern\":\"私信我|私聊我|加我(微信|电报|telegram)\",\"sample\":\"私信我领奖励\"},{\"pattern\":\"verify\\\\s*(your\\\\s*)?(wallet|account)\",\"sample\":\"verify your wallet here\"},{\"pattern\":\"验证(你的)?(钱包|账户)|验证机器人\",\"sample\":\"请验证你的钱包\"},{\"pattern\":\"double\\\\s*your\",\"sample\":\"double your money\"},{\"pattern\":\"稳赚|保证盈利|保本保收益\",\"sample\":\"稳赚不赔\"}]","created_at":"2026-11-12T00:00:00.000Z","created_by":"system"}]`

### `platform_link_allowlist_versions` — 平台链接白名单版本

平台链接白名单（ADR-0282 §2 R7，SIGLA-2314）：只追加版本。短链 / 邀请链接黑名单恒拒，白名单里写了也不放行。

聚合：GroupConfig · 主键：(version) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `version` | INTEGER | PK · CHECK(version >= 1) | 版本号，从 1 递增；保存 = 追加新版本。 | 0001 |
| `hosts_json` | TEXT | NOT NULL | 规范化域名 JSON 数组；运营台保存时去重、拒绝非法主机与平台黑名单。 | 0001 |
| `created_at` | TEXT | NOT NULL | 版本创建时刻，ISO TEXT。 | 0001 |
| `created_by` | TEXT | NOT NULL | 写该版本的运营人员 operatorId；迁移播种 v1 为 system。 | 0001 |

种子行：`[{"version":1,"hosts_json":"[\"sigla.pro\",\"hyperliquid.xyz\",\"hyperliquid.gitbook.io\",\"hypurrscan.io\",\"etherscan.io\",\"arbiscan.io\",\"basescan.org\",\"solscan.io\",\"mempool.space\"]","created_at":"2026-11-12T00:00:00.000Z","created_by":"system"}]`

### `social_notification_kinds` — 活动通知种类

可增长的参照表，新增种类用追加 INSERT 迁移；未登记种类被 FK 拒绝。

聚合：Activity · 主键：(kind) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `kind` | TEXT | PK | 活动种类的稳定名称。 | 0001 |
| `description` | TEXT | NOT NULL | 供开发与运维读的种类说明。 | 0001 |

### `social_notifications` — 活动通知

用户活动收件箱，保留 90 天；与设备推送各自存储、各自生命周期。

聚合：Activity · 主键：(user_id, notification_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 所属真人用户的稳定 ID；跨库引用 USER_DB，无外键。 | 0001 |
| `notification_id` | TEXT | PK | 通知 ULID，与 user_id 共同作为主键。 | 0001 |
| `kind` | TEXT | FK→social_notification_kinds.kind · NOT NULL | 参照 social_notification_kinds 的活动种类。 | 0001 |
| `actor_id` | TEXT |  | 触发活动的用户 ID；无真人触发者时 NULL。 | 0001 |
| `group_id` | TEXT |  | 活动关联群；无则 NULL，不设生命周期 FK。 | 0001 |
| `channel_id` | TEXT |  | 活动关联频道；无则 NULL，不设生命周期 FK。 | 0001 |
| `message_seq` | INTEGER | CHECK(message_seq IS NULL OR message_seq >= 1) | 活动关联消息序号；无则 NULL。 | 0001 |
| `created_at` | TEXT | NOT NULL | 由服务端写入的创建时间，ISO TEXT。 | 0001 |
| `read_at` | TEXT |  | 用户已读时刻；NULL 表示未读。 | 0001 |
| `subject_id` | TEXT |  | 通知对象 ID（SIGLA-2329）：appeal_result = appeal_id，report_result = report_id；旧行 NULL。 | 0001 |
| `outcome` | TEXT |  | 结论（SIGLA-2329）：appeal_result = accepted \| rejected；report_result = actioned \| no_violation（不透露具体处置）；旧行 NULL。 | 0001 |

索引：
- social_notifications_by_user (user_id, created_at DESC)
- social_notifications_expiry (created_at)

### `social_settings` — 社交设置

每用户一行的私信 / 群邀请策略、已读回执、推送预览与合规状态（社区规则同意、社交撤权）；无行 = 全默认，不在判定时跨库读 USER_DB。

聚合：SocialSettings · 主键：(user_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 设置所属用户的稳定 ID；跨库引用 USER_DB，无外键。 | 0001 |
| `dm_policy` | TEXT | NOT NULL · DEFAULT 'everyone' · CHECK(dm_policy IN ('everyone','following','nobody')) | everyone（陌生人可发请求）/ following（仅自己关注的人）/ nobody；默认 everyone。只在会话首次发言时判定，收紧不影响已接受的会话。 | 0001 |
| `read_receipts` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(read_receipts IN (0,1)) | 已读回执开关，默认 1；对等——关掉后也看不到别人的已读。 | 0001 |
| `dm_push_preview` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(dm_push_preview IN (0,1)) | 私信推送预览，默认 1；0 = 只显示「你有一条新私信」。 | 0001 |
| `group_invite_policy` | TEXT | NOT NULL · DEFAULT 'everyone' · CHECK(group_invite_policy IN ('everyone','following','nobody')) | everyone / following / nobody；默认 everyone。 | 0001 |
| `updated_at` | TEXT | NOT NULL | 最近修改时刻，ISO TEXT；无行时读模型返回 NULL。 | 0001 |
| `community_terms_accepted_at` | TEXT |  | 同意社区规则的时刻（App Store 1.2，覆盖私信与群聊，ADR-0282 §8）；NULL = 未同意。由合规流程写；SIGLA-2287 由 dm_terms_accepted_at 迁来。 | 0001 |
| `community_terms_version` | INTEGER | CHECK((community_terms_version IS NULL) = (community_terms_accepted_at IS NULL) AND (community_terms_version IS NULL OR community_terms_version >= 1)) | 同意的规则版本（≥1），与 community_terms_accepted_at 同生同灭；已同意私信规则的老用户迁移为 1。低于当前版本 = 须重新同意。 | 0001 |
| `social_suspended_at` | TEXT |  | 运营社交撤权（平台级）的时刻；非空 = 撤权中，私信 denied、群内只读。SIGLA-2287 由 dm_suspended_at 迁来。 | 0001 |
| `social_suspended_until` | TEXT | CHECK(social_suspended_until IS NULL OR social_suspended_at IS NOT NULL) | 撤权到期时刻；NULL = 无期限，非空必须挂在 social_suspended_at 上。 | 0001 |

### `user_blocks` — 屏蔽

拒绝互动的有向关系。屏蔽写入与两人之间双向关注的删除、计数回退在同一 batch（createD1BlockRepository.add）；隐藏私信由路由在提交后联动 DO。

聚合：SocialGraph · 主键：(blocker_id, blocked_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `blocker_id` | TEXT | PK | 屏蔽发起者；私信只对该用户写 hidden_at。 | 0001 |
| `blocked_id` | TEXT | PK | 被屏蔽用户。 | 0001 |
| `created_at` | TEXT | NOT NULL | 由服务端写入的创建时间，ISO TEXT。 | 0001 |

表级 CHECK：`blocker_id <> blocked_id`

索引：
- user_blocks_blocked (blocked_id)

### `user_follows` — 关注

有向关注关系（SIGLA-1933 起关注图的唯一权威，USER_DB 旧表已迁出）。任一方向屏蔽均不能新增关注；双方「已命名 + 未注销」预检经 users 门；写边与双方计数 ±1 同 batch。

聚合：SocialGraph · 主键：(follower_id, followee_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `follower_id` | TEXT | PK | 发起关注的用户 ID。 | 0001 |
| `followee_id` | TEXT | PK | 被关注的用户 ID。 | 0001 |
| `created_at` | TEXT | NOT NULL | 由服务端写入的创建时间，ISO TEXT。 | 0001 |

表级 CHECK：`follower_id <> followee_id`

索引：
- user_follows_followers_page (followee_id, created_at DESC, follower_id DESC)
- user_follows_following_page (follower_id, created_at DESC, followee_id DESC)

触发器：
```sql
CREATE TRIGGER user_follows_not_blocked BEFORE INSERT ON user_follows
WHEN EXISTS (
  SELECT 1 FROM user_blocks
  WHERE (blocker_id = NEW.follower_id AND blocked_id = NEW.followee_id)
     OR (blocker_id = NEW.followee_id AND blocked_id = NEW.follower_id)
)
BEGIN
  SELECT RAISE(ABORT, 'user_follows: blocked in either direction');
END
```

### `user_social_counters` — 社交计数

关注和拥有群数量的派生读模型：关注 / 取关 / 屏蔽清关注同 batch ±1（扣减按 MAX(…,0) 防漂移时整批失败）；users 资料读面经 readFollowCounts 批量读；导出脚本可全量重算。

聚合：SocialGraph · 主键：(user_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 所属真人用户的稳定 ID；跨库引用 USER_DB，无外键。 | 0001 |
| `followers_count` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(followers_count >= 0) | 当前粉丝数，默认 0；不允许负值。 | 0001 |
| `following_count` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(following_count >= 0) | 当前关注数，默认 0；不允许负值。 | 0001 |
| `groups_owned_count` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(groups_owned_count >= 0) | 当前拥有的群数，默认 0；不允许负值。 | 0001 |

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| 0001 schema 与种类种子 | `social_notification_kinds` | batch | `apps/server/migrations/social/0001_baseline.sql` | 本票无运行时仓储或业务写接口，其他表由后续用例实现。 |
| 改社交设置 | `social_settings` | single | `contexts/social/src/application/settings/socialSettings.ts` | 只 upsert 本次传的列；无行时其余列取库默认值，空 patch 不落行。 |
| createD1DirectConversationDirectory.register | `direct_conversations` | single | `contexts/social/src/infrastructure/d1/d1DirectConversationDirectory.ts` | POST /dm/open：ON CONFLICT (user_lo, user_hi) DO NOTHING，幂等（SIGLA-2287 起写 direct_conversations）。 |
| reportDmMessage / createD1ContentReportRepository | `content_reports` | single | `contexts/social/src/application/moderation/dmModeration.ts` | 举报一条私信：会话 DO 取快照 → 图片复制到 dm-evidence R2 → 插 content_reports（同一个人同一条消息唯一，重复举报回读首次那条）；证据写入失败会先删副本。 |
| resolveDmReport | `content_reports` | single | `contexts/social/src/application/moderation/dmModeration.ts` | 运营处置：open → resolved / dismissed，同一条 UPDATE 写 resolved_at 与 resolved_by；已处置幂等返回。 |
| acceptCommunityTerms / writeSocialSuspension | `social_settings` | single | `contexts/social/src/application/settings/socialSettings.ts` | 合规流程：同意社区规则成对写时刻与当前版本；运营撤权 / 恢复成对写撤权时刻与到期（v1 恒无期限）。 |
| 0005 / 0006 私信目录拆表与合规列改名 | `direct_conversations` `social_settings` | batch | `apps/server/migrations/social/0001_baseline.sql` | expand（0005）建表 + 加列 + 回填；contract（0006）补窗口内旧形状数据、删 channels 私信行、删 dm_* 两列。远端须先 0005 → 部署 → 再 0006。 channels 表随 0007 删除。 |
| applyGroupProjection（群 DO alarm 投递投影 outbox） | `group_directory` `group_memberships` `group_invite_index` | single | `contexts/social/src/infrastructure/d1/d1GroupProjections.ts` | SocialGroup DO 在建群 / 加入 / 退出 / 发消息（活跃节流）的同一 transactionSync 里写 outbox，alarm 逐条投递：目录 upsert、成员关系 upsert 或删行，均按 version 幂等；失败指数退避。 |
| 0007 群表重建为投影 | `group_directory` `group_memberships` `group_invite_index` | batch | `apps/server/migrations/social/0001_baseline.sql` | 删 ADR-0235 的 groups / group_* / channels / channel_members（线上无群数据，不迁移），建两张投影表。 |
| 首次加入自动群：认领群键 | `auto_groups` | single | `contexts/social/src/infrastructure/d1/d1AutoGroups.ts` | joinMarketGroup 先认领再让群 DO 落地；DO 按群键幂等，认领输家拿赢家的 group_id 去调，不会建第二个群。 |
| 落地时写自动绑定 | `group_market_bindings` | single | `contexts/social/src/infrastructure/d1/d1AutoGroups.ts` | 逐市场 INSERT … ON CONFLICT DO NOTHING：此刻 HL 快照里解析到该群键的全部可交易市场。 |
| 0008 自动群表与模板 v1 播种 | `auto_group_templates` | batch | `apps/server/migrations/social/0001_baseline.sql` | 模板编辑（追加版本）归运营台 SIGLA-2314。 |
| 对账补 recurring 新一期绑定 / 归档关绑定 / 群键退休 / 保留期满删登记 | `group_market_bindings` `auto_groups` `group_directory` `group_memberships` | single | `contexts/social/src/infrastructure/d1/d1AutoGroups.ts` | scheduled 对账（SIGLA-2300）：系列新一期 INSERT 绑定；outcome 群归档 UPDATE closed_at；question / standalone 退休 UPDATE retired_at；归档满 1 年 DELETE 绑定 / 登记 / 目录 / 成员投影（R2 与群 DO 由 apps/server 删）。 |
| 0010 群发现列 | `group_directory` | batch | `apps/server/migrations/social/0001_baseline.sql` | 加 messages_24h / scam / impersonation / name_key / symbol_key 与发现索引（SIGLA-2301）。 |
| createD1ContentReportRepository.claim / releaseClaim | `content_reports` | single | `contexts/social/src/infrastructure/d1/d1ContentReports.ts` | 运营认领 / 放弃；条件 UPDATE 防两个运营同时处理同一条举报（SIGLA-2311）。 |
| createD1ModerationAppealRepository.insertDisposition | `content_dispositions` | single | `contexts/social/src/infrastructure/d1/d1ModerationAppeals.ts` | 群 DO / 社交撤权动作成功后由 Worker 写入；AutoMod 处置在首次申诉时补行。 |
| createD1ModerationAppealRepository.insertAppeal | `content_appeals` | single | `contexts/social/src/infrastructure/d1/d1ModerationAppeals.ts` | UNIQUE disposition_id 保证每个处置只申诉一次。 |
| createD1ModerationAppealRepository.resolveAppeal / markDispositionRevoked | `content_appeals` `content_dispositions` | single | `contexts/social/src/infrastructure/d1/d1ModerationAppeals.ts` | 复核结果与撤销 / 误判标先各自写；撤销原处置由调用方在权威（群 DO / 社交设置）执行。 |
| createD1ModerationAppealRepository.notifyAppealResult | `social_notifications` | single | `contexts/social/src/infrastructure/d1/d1ModerationAppeals.ts` | 申诉结案写系统通知（kind = appeal_result，subject_id = appeal_id，outcome = accepted / rejected，SIGLA-2329）；通知失败不阻断复核。 |
| createD1GroupConfig.saveTemplate / savePlatformBlockedTerms / savePlatformLinkAllowlist | `auto_group_templates` `platform_blocked_term_sets` `platform_link_allowlist_versions` `group_config_audit` | single | `contexts/social/src/infrastructure/d1/d1GroupConfig.ts` | 每次保存追加一个版本并写配置审计；进程内缓存清空，其他 isolate 至多 5 秒后生效。 |
| createD1AutoGroupBindingOps.move / retire | `group_market_bindings` `auto_groups` | single | `contexts/social/src/infrastructure/d1/d1AutoGroups.ts` | 运营改绑：只动未关闭的绑定并把 source 改成 operator；合并源退休并记 merged_into_group_id，不搬历史。 |
| createD1ContentReportRepository.markGroupHandled / resolveContentReport | `content_reports` | single | `contexts/social/src/infrastructure/d1/d1ContentReports.ts` | 自建群 staff 处理优先类举报（SIGLA-2329）：条件 UPDATE 只写 group_handled_*（status = open 且未处理过），不关单，运营结案照旧。 |
| createD1ReportResultNotifier.notify | `social_notifications` | single | `contexts/social/src/infrastructure/d1/d1ReportResultNotifier.ts` | 举报结案写系统通知（kind = report_result，subject_id = report_id，outcome = actioned / no_violation，SIGLA-2329）；不透露具体处置。 |
| createD1SystemNotifications.markRead | `social_notifications` | single | `contexts/social/src/infrastructure/d1/d1SystemNotifications.ts` | Sigla 系统通知通道标已读（SIGLA-2329）：只动本人 appeal_result / report_result 行的 read_at，幂等。 |
| 保留期删除前写墓碑 | `group_tombstones` | single | `contexts/social/src/infrastructure/d1/d1OpsGroups.ts` | createD1GroupTombstoneStore.save：自建群保留期（groupRetention）与自动群对账（autoGroupReconcile）在清空群 DO 前调用；ON CONFLICT 只刷新审计与删除时刻。prune 删满 1 年的墓碑。 |
| PATCH /ops/v1/groups/:groupId/template-overrides · GET /ops/v1/groups/:groupId/config | `group_template_overrides` | single | `contexts/social/src/infrastructure/d1/d1GroupConfig.ts` | projectOverrides：先删本群全部行再逐字段插（整群替换）；群 DO 写覆盖成功后才投影，读端按 auto_groups.retired_at IS NULL 过滤退休群（SIGLA-2346）。 |
| createD1FollowRepository.add | `user_social_counters` `user_follows` | batch | `contexts/social/src/infrastructure/d1/d1FollowRepository.ts` | PUT /me/following/:userId：双方计数 upsert +1 → 写边，三条语句都带「边不存在 + 无屏蔽」条件。 |
| createD1FollowRepository.remove | `user_social_counters` `user_follows` | batch | `contexts/social/src/infrastructure/d1/d1FollowRepository.ts` | DELETE /me/following/:userId：先按边存在扣双方计数，再删边；幂等。 |
| createD1BlockRepository.add / remove | `user_social_counters` `user_follows` `user_blocks` | batch | `contexts/social/src/infrastructure/d1/d1BlockRepository.ts` | PUT /me/blocks/:userId：双向关注扣计数 + 删边 → 写屏蔽，一个 batch；DELETE 只删屏蔽行，不恢复关注。 |
| users-follows-export（一次性） | `user_follows` `user_social_counters` | batch | `scripts/users-follows-export.mjs` | USER_DB 旧关注表 INSERT OR IGNORE 搬入（跳过屏蔽对），按边全量重算计数，对账一致后清源表。 |

## 跨库 / 链上引用（无外键）

- `content_reports.reporter_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `content_reports.target_user_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `content_reports.resolved_by` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `social_notifications.user_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `social_notifications.actor_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `user_blocks.blocker_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `user_blocks.blocked_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `user_follows.follower_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `user_follows.followee_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `user_social_counters.user_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `social_settings.user_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `direct_conversations.conversation_id` ↔ SocialDirectConversation DO 实例名：成员状态、已读、消息都在 DO；本表只是目录。
- `direct_conversations.user_lo` ↔ USER_DB users.user_id：open 时写入，跨库无外键。
- `direct_conversations.user_hi` ↔ USER_DB users.user_id：open 时写入，跨库无外键。
- `group_directory.owner_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `group_memberships.user_id` ↔ USER_DB users.user_id；经 users /server 门批量读：跨库无外键，不在 social 写用户 SQL。
- `group_directory.group_id` ↔ SocialGroup DO（idFromName(group_id)）：群的权威；本表是它的投影。

## 保留与清理

- `group_invite_index`：随群存续（不删：群不存在时读路径回 INVITE_NOT_FOUND）；群删除时残留行无副作用。
- `content_reports`：open 保留至处置；处置后 1 年清理（SOCIAL_RETENTION_MS.closedReports；cron 尚未接线）。证据 JSON 与 dm-evidence R2 副本同寿，不随发送者撤回删除。
- `social_notification_kinds`：保持至显式业务移除；本票不自动清理。 清理 cron / 注销编排归后续票。
- `social_notifications`：创建后 90 天清理。 清理 cron / 注销编排归后续票。
- `user_blocks`：保持至显式业务移除；本票不自动清理。 清理 cron / 注销编排归后续票。
- `user_follows`：保持至显式业务移除；本票不自动清理。 清理 cron / 注销编排归后续票。
- `user_social_counters`：保持至显式业务移除；本票不自动清理。 清理 cron / 注销编排归后续票。
- `social_settings`：随账号存在；账号注销时随注销编排删除（SIGLA-1925），平时不清理。
- `direct_conversations`：保持至显式业务移除；注销编排归后续票。
- `group_directory`：随群存续；自动群归档满 1 年由 scheduled 对账删除（与 auto_groups / 绑定 / 成员投影同批，SIGLA-2300）。自建群解散 30 天删除归 SIGLA-2308。
- `group_memberships`：退群即删；账号注销联动归注销编排（SIGLA-1925）。
- `auto_groups`：与群同寿：自动群归档后保留 1 年再删（ADR-0280 §5），删除编排归 SIGLA-2300。
- `group_market_bindings`：生效绑定与群同寿；outcome 群归档时关闭（closed_at），关闭行随群删除清理（SIGLA-2300）。
- `auto_group_templates`：只追加、永久保留（历史版本供审计）。
- `content_dispositions`：处置后 1 年清理（随内容举报证据保留）；申诉材料结案后 1 年。清理 cron 尚未接线。
- `content_appeals`：结案后 1 年清理；未结案随处置保留。清理 cron 尚未接线。
- `platform_blocked_term_sets`：历史版本永久保留（审计 / 回滚）；读端只取最新。
- `platform_link_allowlist_versions`：历史版本永久保留（审计 / 回滚）；读端只取最新。
- `group_config_audit`：与群配置同寿；运营审计保留 1 年的口径见 docs/runbooks/social-moderation.md。
- `group_tombstones`：deleted_at 满 1 年由自建群保留期作业（runUserGroupRetention）删除；审计每条最晚不晚于删除时刻，满 1 年即全部过期（ADR-0279 §4）。
- `group_template_overrides`：清除覆盖即删行；群退出登记 / 删除后残留行由读端按 auto_groups 过滤，不级联删（无副作用）。

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `content_reports.detail` | personal | 只向授权治理人员开放。 |
| `content_reports.evidence_json` | personal | 含被举报消息正文与图片证据 key，只向授权治理人员开放。 |

未列出的字段视为 internal。

## 业务流程

### ＋ 建群 / 加入（SIGLA-2289）

1. Worker 判用户名后调 SocialGroup DO：群资料 + 默认频道 + owner 成员行 + 投影 outbox 同一事务。
2. alarm 把目录行与成员关系行投递到 group_directory / group_memberships，按 version 幂等。
3. 加入 / 退出同样只改群 DO，投影随后到达（最终一致）。

### ⊘ 屏蔽契约（待用例）

1. 同 batch 插 user_blocks，删除双向 user_follows。
2. 扣 user_social_counters；私信侧的屏蔽联动在会话 DO 与收件箱 DO（SIGLA-2141）。

### ↗ 通知契约（待用例）

1. 按已登记 kind 插 social_notifications。
2. 推送通过独立 NOTIFICATION_DB 链路；90 天后清活动通知。

## 设计要点

- **边界与同步**：术语见 contexts/social/CONTEXT.md，事务 / 同步 / 保留见 ADR-0235。后续业务用例不得宣称 D1 与 DO 跨存储原子。
- **约束覆盖的限度**：群与群频道的不变量（恰好一个 owner、默认频道、消息定序）在 SocialGroup DO 的 SQLite 里守（ADR-0279）；本库的两张群表只是投影，丢了可从群 DO 重建。

## 关系图

```mermaid
erDiagram
  content_dispositions ||--o{ content_appeals : "disposition_id"
  social_notification_kinds ||--o{ social_notifications : "kind"
  auto_group_templates {
    TEXT kind PK
    INTEGER version PK
    TEXT body_json
    TEXT created_at
    TEXT created_by
  }
  auto_groups {
    TEXT group_key
    TEXT group_id UK
    TEXT template_kind
    TEXT created_at
    TEXT retired_at
    TEXT merged_into_group_id
  }
  content_appeals {
    TEXT appeal_id PK
    TEXT disposition_id FK
    TEXT appellant_id
    TEXT review_scope
    TEXT group_id
    TEXT original_actor_id
    TEXT status
    TEXT message
    TEXT reviewer_id
    TEXT decision_reason
    TEXT created_at
    TEXT decided_at
    TEXT sla_due_at
    INTEGER misjudged
  }
  content_dispositions {
    TEXT disposition_id PK
    TEXT report_id
    TEXT source
    TEXT review_scope
    TEXT kind
    TEXT target_user_id
    TEXT target_group_id
    TEXT target_channel_id
    INTEGER target_seq
    TEXT target_message_id
    TEXT actor_id
    TEXT actor_role
    TEXT reason
    TEXT detail
    TEXT expires_at
    TEXT evidence_json
    INTEGER appealable
    TEXT created_at
    TEXT revoked_at
    TEXT revoked_by
    INTEGER false_positive
  }
  content_reports {
    TEXT report_id PK
    TEXT reporter_id
    TEXT target_kind
    TEXT target_user_id
    TEXT target_group_id
    TEXT target_channel_id
    TEXT target_message_id
    TEXT reason
    TEXT detail
    TEXT evidence_json
    TEXT status
    TEXT created_at
    TEXT resolved_at
    TEXT resolved_by
    TEXT claimed_by
    TEXT claimed_at
    TEXT group_handled_status
    TEXT group_handled_by
    TEXT group_handled_at
  }
  direct_conversations {
    TEXT conversation_id PK
    TEXT user_lo
    TEXT user_hi
    TEXT created_by
    TEXT created_at
  }
  group_config_audit {
    TEXT audit_id PK
    TEXT action
    TEXT target
    TEXT detail_json
    TEXT operator_id
    TEXT created_at
  }
  group_directory {
    TEXT group_id PK
    TEXT name
    TEXT origin
    TEXT visibility
    TEXT owner_id
    INTEGER member_count
    TEXT created_at
    TEXT last_active_at
    TEXT archived_at
    INTEGER version
    TEXT group_key
    INTEGER official
    INTEGER messages_24h
    INTEGER scam
    INTEGER impersonation
    TEXT name_key
    TEXT symbol_key
    TEXT banned_at
  }
  group_invite_index {
    TEXT token PK
    TEXT group_id
  }
  group_market_bindings {
    INTEGER binding_id PK
    TEXT market_ref
    TEXT group_key
    TEXT source
    TEXT bound_at
    TEXT closed_at
  }
  group_memberships {
    TEXT user_id PK
    TEXT group_id PK
    TEXT role
    TEXT joined_at
    INTEGER version
    TEXT timed_out_until
    INTEGER role_rank
  }
  group_template_overrides {
    TEXT group_id PK
    TEXT field PK
    TEXT template_kind
    TEXT updated_at
  }
  group_tombstones {
    TEXT group_id PK
    TEXT name
    TEXT origin
    TEXT visibility
    TEXT group_key
    TEXT owner_id
    INTEGER official
    INTEGER scam
    INTEGER impersonation
    TEXT created_at
    TEXT archived_at
    TEXT banned_at
    TEXT banned_by
    TEXT deleted_at
    TEXT deleted_reason
    TEXT audit_json
  }
  platform_blocked_term_sets {
    INTEGER version PK
    TEXT entries_json
    TEXT created_at
    TEXT created_by
  }
  platform_link_allowlist_versions {
    INTEGER version PK
    TEXT hosts_json
    TEXT created_at
    TEXT created_by
  }
  social_notification_kinds {
    TEXT kind PK
    TEXT description
  }
  social_notifications {
    TEXT user_id PK
    TEXT notification_id PK
    TEXT kind FK
    TEXT actor_id
    TEXT group_id
    TEXT channel_id
    INTEGER message_seq
    TEXT created_at
    TEXT read_at
    TEXT subject_id
    TEXT outcome
  }
  social_settings {
    TEXT user_id PK
    TEXT dm_policy
    INTEGER read_receipts
    INTEGER dm_push_preview
    TEXT group_invite_policy
    TEXT updated_at
    TEXT community_terms_accepted_at
    INTEGER community_terms_version
    TEXT social_suspended_at
    TEXT social_suspended_until
  }
  user_blocks {
    TEXT blocker_id PK
    TEXT blocked_id PK
    TEXT created_at
  }
  user_follows {
    TEXT follower_id PK
    TEXT followee_id PK
    TEXT created_at
  }
  user_social_counters {
    TEXT user_id PK
    INTEGER followers_count
    INTEGER following_count
    INTEGER groups_owned_count
  }
```
