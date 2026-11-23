# 私信先例调研（ADR-0252 依据）

2026-11-08，三路子 agent 读源码 / 协议定义 / 官方文档所得。标 **[未核实]** 的是推断或记忆，没对上源码。实现 SIGLA-2120 下各票时按需查；判官仍是 ADR-0252。

## Bluesky Chat（`chat.bsky.*`）

源：bluesky-social/atproto `packages/api/lexicons/chat/bsky/**`（HEAD `fe343a1b`）、`lexicons-overrides/chat/bsky/convo/leaveConvo.json`、social-app 客户端、<https://bsky.social/about/blog/05-22-2024-direct-messages>。聊天服务本体闭源（`api.bsky.chat`），只看得到 API 契约。

- **谁能私信**：`chat.bsky.actor.declaration.allowIncoming` = `all | none | following`，默认 `following`；群邀请另有 `allowGroupInvites`。
- **开会话**：`getConvoForMembers` 是 get-or-create，一对人恒返回同一会话；拒绝时返回带类型的错误：`NotFollowedBySender` / `MessagesDisabled` / `BlockedActor` / `BlockedSubject` / `AccountSuspended` / `RecipientNotFound`。`getConvoAvailability` 是无副作用的探测，返回 `canChat` 与已有会话（对应我们的 availability）。
- **请求状态按成员各自记**：`convoView.status` = `request | accepted`，是「当前查看者这个成员的状态」，不是会话整体的属性。`acceptConvo` 幂等；请求箱接口是 `listConvoRequests`。「回复即接受」只是客户端的乐观翻转（social-app `convo/agent.ts` ~L1046）**[服务端未核实]**；我们改在服务端原子判定。
- **离开**：`leaveConvo` 不删成员关系，只把会话从离开者的列表里拿掉。
- **未读**：`muted` 的会话不计入 `getUnreadCounts`（accepted / request 分开计，上限 100）；`updateRead` / `updateAllRead` 推进自己的已读位置。**不对外暴露已读回执。**
- **消息**：text ≤ 10000 字节 / 1000 字素；`replyTo` 必须在同一会话；没有媒体，嵌入只能是帖子或群邀请链接。只有 `deleteMessageForSelf`（墓碑），没有对所有人删除。`addReaction` 单字素、幂等、每人有上限（`ReactionLimitReached`）。
- **同步**：`getLog(cursor)` 是**按用户的单一变更日志**，事件包括 Begin / Accept / Leave / Mute / CreateMessage / DeleteMessage / Add·RemoveReaction / ReadConvo。每个事件带 `rev` 与 `convoId`；游标就是 rev，客户端按字符串比较大小。没有 WS，客户端轮询：会话页 4 秒、后台 60 秒（`convo/const.ts`）。
- **审核**：举报对象是 `{did, convoId, messageId}`；`chat.bsky.moderation.getMessageContext` 只对被举报的消息开放，前后各 ±5 条；`updateActorAccess` 是按用户的私信封禁开关；`getActorMetadata` 按日 / 月 / 总计数收发；`subscribeModEvents` 里有「会话首条消息」和「超出限流」两类事件。
- **推送偏好**：`chat` 与 `chatRequest` 分开设，各自有 `include: all|follows` 和 `push`。

## Matrix / Synapse

源：matrix-org/matrix-spec `content/client-server-api/modules/*.md`、MSC4186、element-hq/synapse `develop`。

- **按用户一条流**：`/sync` 用 `since` / `next_batch` 游标；每个房间带 `unread_notifications`、`ephemeral`、`account_data`。Sliding sync（MSC4186）里，`lists` 是房间列表的窗口，`room_subscriptions` 是正在看的房间（对应我们的「收件箱 WS + 只为打开的会话连会话 WS」）；游标失效返回 `M_UNKNOWN_POS`，客户端重新开始。
- **Synapse 未读的教训**（`storage/databases/main/event_push_actions.py` 头注释）：发消息时按「用户 × 事件」写一行（只给需要通知的事件），后台定期汇总进 `event_push_summary`；已读回执会重置汇总。并发修法：汇总里记下它是基于哪条回执算的，不是最新回执时就直接重算。这就是我们「未读缓存要记来源已读位置」的依据。
- **回执**（`modules/receipts.md`）：`m.read` 公开；`m.read.private` 绝不发给发送者以外的人。两者中走得更远的那个决定自己读到哪，所以私有回执照样清自己的未读。Synapse 在 `handlers/receipts.py` 的 `filter_out_private_receipts` 读取时过滤。**非对等**：关掉的人仍能看到别人的回执。
- **正在输入**（`modules/typing_notifications.md`）：带超时；客户端每 20–30 秒续一次；`m.typing` 每次下发完整的 `user_ids` 名单，客户端整体替换；Synapse 只存内存（`handlers/typing.py`），不落库。
- **私信**（`modules/dm.md`）：就是普通房间，标 `is_direct`；`m.direct` 由客户端维护，只是提示，是重复私信的已知来源 **[未核实]**。请求相当于待处理的邀请。忽略用户（`ignore_users.md`）会从 sync 里过滤；解除忽略后不回填。

## Zulip

源：zulip/zulip `main`。

- **模型**（`zerver/models/recipients.py`）：一对一私信和群私信都是 `DirectMessageGroup`，`huddle_hash` = 排序后 user id 的 SHA-1、唯一（这就是我们配对哈希会话 ID 的先例）。
- **写时扇出**（`zerver/actions/message_send.py`）：每个收件人（含发送者）各写一行 `UserMessage(flags)`，用位标志 read / starred / mentioned / is_private，配部分索引；长期不活跃的用户跳过，之后再回填。
- **未读**（`zerver/lib/message.py` `get_raw_unread_data`）：按会话下发未读消息 ID 列表（上限 50000），之后靠事件增量维护。
- **事件队列**（`zerver/tornado/event_queue.py`、`views/events_register.py`）：`/register` 为每个客户端建一个队列，`GET /events` 用 `last_event_id` 确认，约 45 秒心跳，空闲约 10 分钟回收（`BAD_EVENT_QUEUE_ID` 后重新注册）。启动顺序：**先建队列，再取状态，再 `apply_events` 回放**（我们照抄）。事件只在事务提交后发（`send_event_on_commit`），这就是 outbox 要和变更同事务的依据。
- **已读回执**（`views/read_receipts.py`）：由组织级开关 `enable_read_receipts` 控制；读取时按 `send_read_receipts` 过滤；排除静音关系。关掉的人仍能看别人的 **[据代码推断]**。

## Mattermost

源：mattermost/mattermost `server/`。

- **私信名**：`public/model/channel.go:621` `GetDMNameFromIds`，两个 id 排序后用 `__` 拼接；类型 `ChannelTypeDirect = "D"`；不属于任何 team。
- **未读**：`Channels.TotalMsgCount − ChannelMembers.MsgCount`（`sqlstore/channel_store.go:932`）。私信里每条消息都算提及（`user_store.go`）。标记已读 `UpdateLastViewedAt` 取 `greatest(...)`，单调、并发安全。
- **限制私信**：`TeamSettings.RestrictDirectMessage` = `any | team`；`CheckIfChannelIsRestrictedDM` 会把已有私信改成只读（我们相反：收紧不影响已接受的会话）。

## Rocket.Chat / Discord / Cloudflare

- **Rocket.Chat**（`apps/meteor/server/lib/rooms/createDirectRoom.ts:78-82`）：用排序后的 id 查找私信房间；「用 user id 拼房间 id」已标为 deprecated，现在房间 id 是随机的，因为会妨碍群私信和联邦。每个成员的 subscription 上有自增的 `unread`。
- **Discord**（support.discord.com 7924992471191）：非好友的私信进 Message Requests（有共同好友或小服务器的除外）；预览时不显示图片和文件，链接为纯文本；忽略后无法恢复；另有一个无法关闭的 Spam 子箱。过滤器实现未公开。
- **Cloudflare**：workers-chat-demo `src/chat.mjs` 每个房间一个 DO（`idFromName` / `newUniqueId`），用 `acceptWebSocket` Hibernation，每个连接的元数据存在 `serializeAttachment`（≤ 16384 字节）；按 IP 一个 `RateLimiter` DO 做漏桶；消息键单调递增 `max(now, last+1)`。templates `durable-chat-template` 用 DO SQLite。Rules of Durable Objects：限流按用户或房间分，不要用一个全局 DO；单个 DO 约 1k req/s（纯转发），带存储写约 200–500 req/s。**没有找到任何「每用户一个收件箱 DO」的官方样例或博客**，所以收件箱 DO 是我们自研的一层。

## 落到 ADR-0252 的取舍

| 点 | 先例 | 我们 |
|---|---|---|
| 会话 ID | 配对派生（Mattermost / Zulip / Bluesky） | 配对哈希；私信永不升级为群 |
| 请求 | Bluesky 按成员记状态、Discord 请求箱 | 按成员记 + 请求箱 + 信誉门槛 |
| 默认策略 | Bluesky 默认 `following` | `everyone`，陌生人走请求 |
| 同步 | 按用户日志 / 游标（Bluesky / Zulip / Matrix） | 收件箱 DO 的事件日志加 WS |
| 未读 | 总数 − 水位（Mattermost），缓存记来源（Synapse） | 同 |
| 回执 | 公开 / 私有分开、非对等（Matrix / Zulip） | 分开存，**对等** |
| 删除 | Bluesky 只能仅对自己删除 | 15 分钟内对双方撤回，加举报快照 |
| 媒体 | Bluesky 无 | 图片，请求态模糊 |
| 实时 | Bluesky 轮询 | WS，Hibernation |
