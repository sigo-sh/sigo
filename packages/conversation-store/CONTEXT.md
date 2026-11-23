# Conversation Store

Bot 线程与社交频道共用的会话 store 横向包（`@sigla/conversation-store`，[ADR-0237](../../docs/adr/0237-unified-conversation-protocol-and-store-package.md)；待发送队列与 `folder` 分区见 [ADR-0252](../../docs/adr/0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection.md) 第 17 条）。React-free（zustand/vanilla），不 import 任何 context 或壳（lint 12d 钉死）。它**没有领域不变量**：只定「一条会话在设备上怎么缓存、对账、翻页、落点、待发送」——按 ADR-0102 四桶判据归 `packages/`。

存储不合并（Bot 线程所有者私有、带加密副本；社交频道多人共享、每频道一个 DO），合并的是**协议、store 与投影形状**。连接器、副本端口、`ConversationSummary` 由 `contexts/bot` / `contexts/social` 各自实现并注入；两壳只渲染、只合并。

## Language

**会话（Conversation）**:
用户视角的一条对话流：Bot 线程、私信、群频道各是一种来源。身份 = `ConversationKey { source: 'bot' | 'dm' | 'group', id }`；注册表按「所有者 × 会话键」各持一份 store。
_Avoid_: 把来源藏进 id 字符串、跨来源共用 id

**连接器（Connector）**:
`ConversationConnector<M, B>`——store 对传输的全部要求：`handshake(since, sink)` 带增量游标建帧流、`loadOlder(oldest, limit)`、`markRead(message)`。`M` 是消息形状，`B` 是[[未读分界]]的形状（Bot 是 `last_read_at` ISO 串、社交是 `last_read_seq`）。传整条消息而不是 id：Bot 按 id 翻页、社交按 `seq`。
_Avoid_: 在本包里解码任何一种 wire 帧、认识 WS / RPC

**同步态（Sync State）**:
`hydrating`（读本地副本中）→ `syncing`（可画副本、不能判空）→ `synced`（收到过服务端同步帧，重连不回退）。承 ADR-0229 §1。

**本地副本（Local Replica）**:
`ConversationReplicaPort<M>` 端口：最近 50 条 + 版本号 + 阅读锚点 + 待发送队列，按来源绑定（`bindConversationReplica`），加密实现在壳（ADR-0230）。只作展示、从不参与判定；登出 / 会话被拒 / 切换账户每个来源都清。

**待发送队列（Outbox）**:
`ConversationState.outbox`——与来源无关的待发送消息：`pending`（排队 / 发送中）→ `confirmed`（服务端确认，等线程回显后移除）、`failed`（发送失败，可重试）或 `rejected`（服务端策略性拒收，终态：重连不重排、重试无效，但条目留着给线程画「未送达」；用户删掉一条或清空记录时由 `dropOutgoing` / `dropRejectedOutgoing` 清掉）。幂等键 = 客户端生成的 `messageId`（ULID），重试复用同一个 id，服务端按 id 幂等；按入队顺序续发，队首 `failed` 即停，`rejected` / `confirmed` 跳过（`isOutgoingQueued`）。载荷 `payload` 由来源解释（Bot = 文本 + 附件 + 乐观消息），本包只排队、排序、持久化；传输由来源注入。
_Avoid_: 把流式在途 / 停止 / 重传策略塞进本包（Bot 专属）、按数组下标而不是 messageId 对账

**未读规则（Unread Rule）**:
`ConversationUnreadRule<M, B> { isInbound, isUnread }`——来源告诉本包「哪条是对方产出、哪条晚于分界」，本包据此画分界线、数「↑ N 条未读」。未读**数**不在这里算（ADR-0237 决策 5）。

**会话摘要（Conversation Summary）**:
会话列表的一行 = 一个**收件箱条目**：`{ source, id, title, avatar, lastMessageAt, activityAt, preview, unreadCount, mentionCount, pinnedAt, notify, folder, state, badge? }`（ADR-0281 §8）。群是一个条目（`id = groupId`）、下含多个频道会话（`ConversationKey.id = channelId`）；`activityAt` 是排序键（`pinnedAt DESC, activityAt DESC`），`mentionCount` 是未读的 @ / 回复数，`notify: 'all' | 'mentions' | 'none'` 一个轴替代「静音」，`state: 'active' | 'invited' | 'archived'` 区分群邀请与已归档的群。各来源算好发布，壳用 `sortConversationSummaries` 合并、`conversationBadgeCount` 数角标（`all` 计未读 / `mentions` 计 @ 数 / `none` 计 0）、`conversationUnreadHint` 选列表行的未读样式（数字 / 点 / @ 数）。
_Avoid_: 本包重算未读、本包拉任何数据、把群频道当作列表行

## Relationships

- **bot → conversation-store**、**social → conversation-store**：各自注入连接器 / 副本端口 / 摘要；本包不认识它们。
- **bot ⊥ social**：只经本包契约相遇（CONTEXT-MAP）。
- 壳：`useConversationList()` 合并两流；React 订阅（`useSyncExternalStore` / `useStore`）住各 context 的 `headless/`。
