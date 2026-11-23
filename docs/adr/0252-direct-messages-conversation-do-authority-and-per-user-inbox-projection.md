---
status: accepted
date: 2026-11-08
supersedes: []
amends:
  - 0235-social-storage-and-channel-sync
  - 0237-unified-conversation-protocol-and-store-package
superseded_by: []
amended_by:
  - 0281-unified-conversation-inbox-entries-private-read-state-and-pulled-group-heads
  - 0282-group-chat-moderation-sync-rules-trust-tiers-reports-appeals
  - 0283-ops-console-cloudflare-access-operator-directory-and-operator-persona
  - 0365-unified-chat-surface-chat-kernel-message-view-and-rich-text-entities
codified_in: []
---

# 0252. 私信：会话 DO 为唯一权威、每用户收件箱 DO 为投影、陌生人走消息请求

Date: 2026-11-08

## Status

Accepted（2026-11-08 设计会话，大佬授权「不考虑历史负担、不怕改动大、结合技术栈与产品形态都你帮我决策」；方案经 Bluesky Chat / Matrix / Zulip / Mattermost / Rocket.Chat / Discord / Cloudflare 官方聊天样例调研与一轮终审）。术语见 `contexts/social/CONTEXT.md`「私信会话」「私信策略」「消息请求」「收件箱 / 请求箱」「已读回执」「清空记录」。

修订 [ADR-0235](./0235-social-storage-and-channel-sync.md)：§3 私信标识、§7 `dm_policy` 归属与取值、§协议契约「DO append 后写回 D1 `channels.last_message_*`」、「未读分界是 `channel_members.last_read_seq`」——私信的热路径全部移出 D1。修订 [ADR-0237](./0237-unified-conversation-protocol-and-store-package.md) §6：待发送队列上提进 `packages/conversation-store`；`ConversationSummary` 增加分区字段。承 [ADR-0232](./0232-product-positioning-personal-trading-agent-chat-first.md)（聊天是主入口）、[ADR-0230](./0230-bot-thread-local-replica-encrypted-at-rest.md)（本地加密副本）、[ADR-0251](./0251-trader-page-for-any-address-and-unified-trader-search.md)（交易员页与找人）。

## Context

个人页要能「直接问这个交易员」。ADR-0235 交付了存储骨架（每频道一个 SocialChannel DO + D1 目录），但按私信场景细看有五处问题：每条消息与每次已读都要写回 D1（全局单写点、与 DO 不同事务）；没有陌生人的消息请求；清空记录、已读回执、成员 / 屏蔽状态在 DO 里都不存在，发一条消息要回查 D1；会话列表与角标没有实时通道；`dm_key` 是要靠 `instr` 拆的拼接串。客户端发送中 / 失败 / 重试这一层在 ADR-0237 里只留给了 bot。

## Decision

### 产品

1. **定位**：交易员之间的一对一通道，底层是完整 IM，入口、卡片、安全围绕交易。双方都须已命名、未注销、无任一方向屏蔽。
2. **私信策略**三档 `everyone`（默认）/ `following` / `nobody`，去掉 `mutuals`。只在会话首次发言时判定；收紧不影响已接受的会话，屏蔽立即生效。
3. **消息请求**：收件人未关注发送者即为陌生人，会话对收件人处于 `request`（状态按成员各自计）。接受前发送者只能发 1 条纯文本、看不到已读；请求里链接不可点、图片模糊。收件人显式接受或回复即接受；删除 / 屏蔽 / 举报。请求箱分「请求」与「可能是垃圾」两格（新账户、带链接、被多人举报），每收件人最多保留 500 条待处理。
4. **请求门槛与信誉**：发请求须用户名设置满 24 小时或该 HL 账户有过成交；每人每天 20 个新请求（注册 7 天内 5 个）。请求卡展示发送者交易信誉（账户年龄、30D 成交量、账户价值档位、被屏蔽 / 举报信号），数据来自 `PublicUserCard` + 交易员页读模型，金额只给档位。
5. **消息能力**：文本（≤ 4000 字）、回复、表情、15 分钟内编辑与撤回（双方墓碑）、图片（≤ 4 张）、分享卡片（position / order / bot_run / strategy / market）。已读回执与正在输入默认开、可关，**对等**：关掉的人也看不到别人的已读。不做：在线状态、E2EE、语音 / 文件、会话内搜索、Bot 进私信。
6. **会话操作**：置顶（≤ 5）、静音（1h / 8h / 永久）、清空记录（只对自己）、屏蔽、举报。解除屏蔽后恢复可发送，屏蔽期间的消息永不补送。对方注销后会话只读，发送者显示「已注销用户」；删除数据请求软删本人发出的全部消息。
7. **防诈**：服务端只拦强证据——BIP39 校验和通过的 12 / 24 词、`0x` + 64 hex；其余在客户端提示不拦。陌生人会话常驻安全条；外链经中转页显示真实域名。
8. **合规（App Store 1.2）**：首次使用私信同意社区规则；举报 24 小时内处置；运营可撤销个人私信权限；图片过 CSAM 扫描。
9. **推送**：新增种类 `dm`（默认开）与 `dm_request`（默认关）。延迟约 10 秒，期间任一设备读过即取消；任一设备已读后静默推送撤销其他设备的通知并校准角标。静音会话不推。预览可在设置里改为只显示「你有一条新私信」。
10. **信息架构**：会话列表同 ADR-0237 一个列表——mobile Bot tab 改名 Chats、web / 桌面住 Sidebar Bot 区；顶部 All / Bot / People / Requests，自己的 Bot 置顶。列表头有「新建私信」（复用找人搜索）。个人页按钮 `[Follow] [Message] [Ask Bot]`，不可私信时隐藏 Message、不说明原因（不泄露屏蔽）。私信页复用 Bot 线程的列表与输入栏，差异只在头部、左右气泡、Seen、请求横幅。

### 架构

11. **会话标识**：`conversationId = "dm_" + base32(sha256(lo + ":" + hi))`（lo / hi 为两 user_id 字节序），同时是 SocialChannel DO 名。get-or-create 幂等，路由不查 D1；DO 自己校验连接者是成员。私信永不升级为群——群是 Group 概念。
12. **会话 DO 是私信不变量的唯一权威**：消息、成员状态（request / accepted）、已读与清空游标、屏蔽标记、正在输入（只在 WS attachment，TTL 30 秒、全量替换语义）。发送路径零 D1 读。WS 用 Hibernation；每连接令牌桶限流。
13. **事务性 outbox**：会话 DO 的每次变更与 `fanout_outbox` 行在同一 `transactionSync` 写入；DO alarm 投递到双方收件箱，指数退避重试，成功删行。收件箱按 `(conversationId, version)` 幂等。推送也从 outbox 出，因此「已落库未通知」不会发生。
14. **每用户一个 SocialInbox DO 是会话列表的投影**：每会话一行（预览、未读、置顶、静音、隐藏、分区），未读缓存记下它基于哪个已读位置算出，权威仍是会话 DO。维护按用户的有序事件日志 `inbox_log(rev)`，客户端带游标续传；超出保留（7 天或 1000 条）即全量重建。启动顺序：先订阅，再取快照，再回放。请求额度、日计数、推送决策都在这里。可从会话 DO 重建。
15. **D1 SOCIAL_DB 只做跨用户查询**：私信对目录、关注 / 屏蔽、社交设置、举报。只在开会话、屏蔽、举报、改设置时写。
16. **客户端两条 WS**：收件箱 WS 前台常开（列表 / 角标），会话 WS 只连打开的那个。这不是 ADR-0008 禁止的「每 context 各开 HL WS」：两条都连我们自己的 Worker。
17. **待发送队列上提 `packages/conversation-store`**：pending / failed / confirmed，`message_id`（客户端 ULID）为幂等键，经 ADR-0230 副本端口持久化，离线排队按序续发。Bot 的流式在途 / 停止仍留在 bot。`ConversationSummary` 加 `folder: 'primary' | 'requests' | 'spam'`，bot 恒 `primary`。
18. **图片**：客户端压缩并去 EXIF → 预签名直传 R2 `dm/<conversationId>/<ulid>` → Worker 校验成员后读取，缩略图走 Image Transformations。无公开访问。
19. **接口**：`GET /social/dm/availability?peer=`（无副作用，决定按钮）、`POST /social/dm/open`（判定 + 写目录 + 初始化 DO 成员）、会话 / 收件箱 WS 升级（沿用 Bot 的票据式鉴权）、上传预签名。HTTP 限流用现有 `USER_LIMIT_*`。
20. **可观测**：Analytics Engine 记发送 → ack 延迟、outbox 积压与重试、请求接受率与举报率；outbox 积压设告警。

### 存储

21. **D1 `SOCIAL_DB` 新迁移**（无数据，重建空表）：`channels` 去掉 `last_message_*`，`dm_key` 换成 `dm_user_lo` / `dm_user_hi`（`CHECK lo < hi`、私信唯一、双列索引）；`channel_members` 只留群成员关系；新表 `social_settings(user_id, dm_policy, read_receipts, dm_push_preview, group_invite_policy, dm_terms_accepted_at, dm_suspended_at, updated_at)`；`content_reports` 改 `target_message_id` 并加 `evidence_json` 快照；`social_notification_kinds` 删 `dm`。USER_DB `user_settings` 删 `dm_policy` / `group_invite_policy`。
22. **SocialChannel DO `schemaV2`**（只追加）：`channel_meta(kind, dm_user_lo, dm_user_hi, blocked_at)`、`members(user_id, status, accepted_at, last_read_seq, read_at, cleared_through_seq)`、`fanout_outbox`；触发器守「请求未接受时发送者至多一条纯文本」。
23. **SocialInbox DO `schemaV1`**：`inbox_entries`、`inbox_log`、`daily_counters`。
24. **NOTIFICATION_DB**：`push_kinds` 插入 `dm` 与 `dm_request`。

### 领域

25. 私信留在 `contexts/social`：domain（资格判定 direct / request / denied、成员状态机、发送限制、编辑撤回时限、置顶上限、密钥检测）、application（开会话、发送、编辑、撤回、接受 / 拒绝、已读、清空、屏蔽联动、收件箱投影、推送决策）、infrastructure（两个 DO 的 SQL 仓储、D1 目录、R2）、headless（`SocialChannelConnector`、`SocialInboxConnector`、`useDirectConversation`、`useDmEntry`；`useSocialConversationSummaries` 改读收件箱 WS）。`apps/server` 只装配 DO、路由、bindings；两壳只写渲染器。users 交出私信策略。

## Considered Options

- **D1 查会话列表 + 轮询**（Mattermost / Bluesky 的形状）：没有实时，且每条消息都写 D1。
- **客户端每会话一条 WS**：连接数不可控。Matrix / Zulip 都是每用户一条流加正在看的会话订阅。
- **复用 BotOwner 的 WS 推社交事件**：破坏 social ⊥ bot。
- **单独 messaging context**：群频道成员由群决定，拆出去要跨 context 同步成员。
- **把 user_id 拼进会话 ID**：Rocket.Chat 已弃用；改用配对哈希（Zulip `huddle_hash` 同形）。
- **E2EE**：举报核实、多设备、web 密钥管理成本高一个量级，并堵死以后让 Bot 读私信。
- **默认只允许关注的人发**（Bluesky 默认）：堵死「看到交易员就问」；请求箱 + 信誉门槛足够防骚扰。
- **只允许仅对自己删除**（Bluesky）：交易场景要防骗子撤回证据，故限 15 分钟撤回 + 举报快照。
- **已读回执非对等**（Matrix / Zulip）：选 WhatsApp 式对等。

## Consequences

- 每用户收件箱 DO 在调研的开源 / 官方样例里没有先例，是自研层；以「可从会话 DO 重建的投影」+ outbox 幂等来控风险。大群（成员过阈值）以后改为收件箱打开时拉取，归群聊另票。
- 不可逆的部分：服务端可读（非 E2EE）、陌生人可发请求。上线后改 E2EE 或收紧成只限关注，等于改产品承诺。
- 跨 DO 只保证最终一致：会话 DO 与收件箱之间允许秒级延迟，不允许丢。
- mobile 提审前必须完成合规项（第 8 条）。多设备撤销通知依赖 Expo 侧能力，先做 spike。
- 调研全文（含源码行号与未核实标注）见 [`docs/spikes/dm-prior-art.md`](../spikes/dm-prior-art.md)。出处：bluesky-social/atproto `packages/api/lexicons/chat/bsky/**`、bsky.social 2024-05-22 DM 博客；spec.matrix.org receipts / typing / dm 模块与 MSC4186；zulip `zerver/models/recipients.py`、`zerver/lib/message.py`、`zerver/views/read_receipts.py`；mattermost `server/public/model/channel.go` `GetDMNameFromIds`、`sqlstore/channel_store.go`；Rocket.Chat `createDirectRoom.ts`；cloudflare/workers-chat-demo；Discord Message Requests 帮助文档。

## Addendum（2026-11-09，SIGLA-2144）：图片上传改用私有桶 + Worker 一次性票据

§18 原写「预签名直传 R2」。实现时发现两条硬约束：

1. 仓库现有的 `USER_MEDIA` 桶绑了公开自定义域（`media.*.sigla.pro`）。私信图片若写进去，对象 key 可由 `conversationId + messageId` 推导，非成员仍能从公开域直接取到，违反「无公开 URL / 只有会话成员能读」。
2. 真正的 S3 预签名要 R2 S3 访问凭据（账号 ID + access key + secret），当时没有这套 secret，也不愿为一张票新增三个长期凭据。

故实现改为：

- 新增**私有** R2 绑定 `DM_MEDIA`（`sigla-dm-media-testnet` / `sigla-dm-media-mainnet`，无自定义域），key 只住 Worker 与 `SocialChannel DO`。
- 上传 = 客户端压缩去 EXIF 后 `POST /api/social/v1/dm/:conversationId/media`，Worker 校验会话 + 成员 + 魔数 → 向会话 DO 领一张 10 分钟一次性票据 → 写私有 R2 → 标记完成；发送消息时凭票据把对象挂到 `message_attachments`。票据无新 secret，也不需要把对象 key 交给客户端。
- 读取 = `GET /api/social/v1/dm/:conversationId/media/:messageId/:position`，Worker 先验会话，再让会话 DO 校验成员与「这条消息确实有这张」；原图与缩略图都从这里出。缩略图走 `IMAGES` binding（直接吃 R2 字节的 Image Transformations），因此私有桶也能出缩略图。
- 客户端仍只渲染缩略图与点击后的原图，不接触任何 R2 URL；消息请求里图片默认模糊（§3 不变）。

偏离原文的只有「谁签发上传票据」：从 S3 presigned URL 换成会话 DO 的一次性票据 + Worker 写 R2。对产品的可观察行为（压缩、去元数据、按会话分目录、成员鉴权读取、无公开 URL、缩略图）不变。

## Addendum（2026-11-09，SIGLA-2147）：审核与合规落地

§8 的合规项按下面的具体形状交付：

- **社区规则同意**：`social_settings.dm_terms_accepted_at` 是权威；`GET/POST /api/social/v1/dm/terms` 读写。`open` 在未同意时回 403 `DM_TERMS_REQUIRED`（availability 不受影响，两壳进来再弹同意页），同意后重试即可。
- **举报**：`content_reports` 从「`target_message_seq`」改为「`target_message_id` + `evidence_json`」。消息举报同时记 `target_user_id = 发送者`，让「被多人举报」垃圾信号同时覆盖用户举报与消息举报。证据快照包含正文 / 卡片 / 附件元数据；图片复制到私有 R2 `dm-evidence/<reportId>/<position>`，**发送者之后撤回不删证据副本**。同一举报人对同一条消息唯一，重复提交幂等返回首次回执。
- **运营接口**：`/api/social/v1/ops/*` 用独立 `SOCIAL_OPS_TOKEN` Bearer（未配置 503 / 错 token 401）。`GET /ops/reports/:id` 返回举报 + 被举报消息前后各 5 条（`DM_REPORT_CONTEXT_RADIUS`）；`PUT /ops/users/:id/dm-suspension` 写 `social_settings.dm_suspended_at`，再把镜像推给该用户参与的所有会话 DO 并断开在线连接——撤权后 availability 恒 `denied`、`open` 403、发送回 `DM_SUSPENDED`。
- **通知与时限**：新举报写结构化日志并发 `SOCIAL_REPORT_WEBHOOK`（飞书机器人同形）；24 小时处置流程见 `docs/runbooks/dm-moderation.md`。
- **CSAM**：私有 R2 不经过 Cloudflare 缓存，官方 CSAM Scanning Tool 扫不到；上传路径接第三方扫描契约（`POST <CSAM_SCANNER_URL>` 回 `{verdict:'clean'|'match'}`）。命中回 422 且不落 R2；生产未配置 / 扫描失败 fail closed，staging / local 未配置放行以便 QA。
- **媒体保留（衔接 SIGLA-2144 交接）**：撤回消息删附件行并删私有 R2 原件；双方都清空到某条后删该段附件与对象；过期未用票据与孤儿对象由会话 DO 每小时清扫（alarm / 上传触发）。举报证据副本独立保存，不参与清扫。

## Addendum（2026-11-10，SIGLA-2226）：策略性拒收在待发送队列里落终态 `rejected`

§17 的队列原文只有 `pending` / `failed` / `confirmed`。SIGLA-2141 把「屏蔽 / 对方注销」的拒收处理成直接从队列里删掉，目的是「屏蔽期间的消息永不补送」——副作用是发送方眼里消息静默消失（无气泡、无失败态、无提示），违反用户故事 31（失败要可见）与开头的 `Problem Statement`（不能让人以为发出去了）。

补充一条终态，把「不补送」和「失败可见」分开：

- **`rejected`（终态）**：服务端策略性拒收回来的条目（`BLOCKED` / `PEER_DEACTIVATED` / `SECRET_IN_MESSAGE` / `DM_SUSPENDED`）。重连不重排、手动重试不翻回 `pending`，但条目留在队列与本地副本里——线程据此在本人一侧画「未送达」，不静默消失。被拒的消息仍然永不补送（§6 不变）。它是**只在本端存在**的失败记录：用户可在消息动作里 Delete 掉一条（只删本地），清空记录也会清掉本会话的全部未送达条目，与撤回 / 清空的口径一致。
- **`failed`（可重试）** 保持原义：网络 / 传输失败，不挡一次用户手动重试，也不挡重连自动重排。
- 队列挑选队首（`isOutgoingQueued`）只认 `pending` / `failed`，所以一条被拒的消息不会卡住后面的消息。
- 文案不区分「被屏蔽」与「对方注销」：两者都说「对方无法接收你的消息」，与 §2「不可私信时不说明原因」的隐私口径一致；这条发不出去的另外两类（内容命中密钥 / 本人被运营撤权）另给一句同样不点到具体原因的文案。

领域侧不进服务端：拒收码由 `contexts/social` 的 headless 送队列驱动（`application/dm/dmOutgoing.ts`）映射成 `peer-unreachable` / `message-rejected` 两个理由，壳只按理由选文案，不直接认服务端错误码。
