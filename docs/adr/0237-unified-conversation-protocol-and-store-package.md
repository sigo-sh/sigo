---
status: accepted
date: 2026-11-03
supersedes: []
amends:
  - 0229-bot-thread-incremental-sync-protocol-and-shell-neutral-thread-store
superseded_by: []
amended_by:
  - 0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection
  - 0281-unified-conversation-inbox-entries-private-read-state-and-pulled-group-heads
  - 0365-unified-chat-surface-chat-kernel-message-view-and-rich-text-entities
codified_in: []
---

# 0237. 统一会话协议与 store：`packages/conversation-store` 上提、`ConversationSummary` 契约、bot / social 各自注入

Date: 2026-11-03

## Status

Accepted（SIGLA-1929，决策由创始人授权、2026-11-02 定稿）。本票只做工程部分；会话列表 / 私信页 / 群频道页的渲染与设计稿归 SIGLA-1930。

**部分** superseded by [ADR-0252](./0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection.md)（私信）。2026-11-08 补：ADR-0252 第 17 条把待发送队列上提到本包，并给 `ConversationSummary` 加 `folder`（见文末 Addendum）。

修订 [ADR-0229](0229-bot-thread-incremental-sync-protocol-and-shell-neutral-thread-store.md) §1：线程 store 不再住 `contexts/bot/src/headless`，住 `packages/conversation-store`，bot 注入连接器。承 [ADR-0230](0230-bot-thread-local-replica-encrypted-at-rest.md)（本地加密副本）、[ADR-0235](0235-social-storage-and-channel-sync.md)（社交存储与频道同步契约，协议已对齐 ADR-0229）、[ADR-0232](0232-product-positioning-personal-trading-agent-chat-first.md)（聊天是主入口）、[ADR-0102](0102-four-buckets-apps-contexts-packages-tooling.md)（四桶判据）。

## Context

ADR-0232：聊天是主入口。Bot 线程（ADR-0229 / 0230）与社交的私信 / 群频道（ADR-0235）在用户视角应是**同一个会话列表**。存储不合并——Bot 线程所有者私有、带加密副本；社交频道多人共享、每频道一个 DO——合并的是**协议、store 与投影形状**。

SIGLA-1897 落地时线程 store 住 `contexts/bot/src/headless`，但它没有任何 Bot 领域不变量：同步态机、增量合并、游标、分页、副本读写、落点与未读分界的定位，全是「一条会话在设备上怎么缓存与对账」。社交频道要的恰是同一套。按 ADR-0102 四桶判据——`packages/` 跨 context 复用且无领域不变量——它属于 `packages/`。

## Decision

1. **线程 store 上提到 `packages/conversation-store`**（`@sigla/conversation-store`，React-free，zustand/vanilla）。内容：同步态 `hydrating | syncing | synced`、消息、`hasOlder / loadOlder`、[[未读分界]]、[[阅读锚点]]、落点与跟随策略的纯判定（ADR-0229 §1 / §5：`landingOf` / `isEmptyConversation` / `unreadDividerOf` / `unreadAboveCount`）、本地加密副本的端口（ADR-0230；加密实现仍在两壳 `platform/bot/threadReplica.ts`）。会话身份 = `ConversationKey { source: 'bot' | 'dm' | 'group', id }`；注册表按「所有者 × 会话键」各一份；副本端口按来源绑定（`bindConversationReplica`），全清时每个来源都清。两壳各自渲染器不变。
2. **连接器由各 context 注入**。store 对连接器的契约 `ConversationConnector<M, B>`：`handshake(since, sink) → 帧流`、`loadOlder(oldest, limit)`、`markRead(message)`。`M` 是消息形状、`B` 是未读分界形状（Bot `last_read_at` ISO 串、社交 `last_read_seq`）——契约只搬运分界，不重算。`loadOlder` / `markRead` 传整条消息而不是 id：Bot 按 id 翻页、社交按 `seq`。
   - `contexts/bot/src/headless`：`BotThreadConnector`（原 `<ThreadSync>` 的帧订阅与 `loadOlder` RPC 迁入；`markRead` 为空操作——Bot 服务端在 WS 连上时自己标已读，ADR-0229 §2，客户端没有独立的阅读推进动作，分界与未读同源、多设备一致）。`<ThreadSync>` 保留为建 WS 的 React 壳，在途层 / 发送 / 停止 / 票据预取这些聊天专属留在 bot。
   - `contexts/social/src/headless`：`SocialChannelConnector`，吃一个 `ChannelSyncTransport` 端口（`open(channelId, since)` / `loadOlder(channelId, beforeSeq)` / `markRead(channelId, seq)`）。线上传输随社交实现票；本票 `@sigla/social/testing` 提供 `createFakeSocialChannel()`——**真 schema（`node:sqlite` + `CHANNEL_SCHEMA_MIGRATIONS`）+ 真同步判定（`application/sync/channelSync`）+ 假传输**，连接器契约测试跑在它上面，将来接真 WS 时判定代码不变。
3. **`ConversationSummary` 契约**放 `packages/conversation-store`，各 context 实现：`{ source, id, title, avatar: { kind: 'preset' | 'upload' | 'bot', key }, lastMessageAt, preview, unreadCount, pinnedAt, muted, badge? }`。bot 的来源 = `GET /bots` 的 `BotView`（服务端由 `bots.last_message_*` + `last_read_at` 算好 `unread`），`useBotConversationSummaries()`；social 的来源 = `channels.last_message_*` + `channel_members.last_read_seq`，`useSocialConversationSummaries()` 读 runtime 槽注入的 `SocialConversationSummaryPort`，端口为 null（频道列表 API 尚未落地）时摘要流为空。
4. **列表装配在壳**：`apps/web` / `apps/mobile` 各一个 `useConversationList()`，合并两个 context 的摘要流，排序归包的 `sortConversationSummaries`（`pinnedAt DESC, lastMessageAt DESC`，同刻按 `source` / `id` 稳定排）。两个 context 互不依赖，只经本包契约相遇。
5. **未读口径**：bot 沿用 `isBotUnread`（只算 bot 产出；客户端只有「有 / 无」，`unreadCount` 有 = 1）；social = `last_message_seq − last_read_seq`。包里的分界线定位吃来源给的规则 `ConversationUnreadRule { isInbound, isUnread }`（bot `botUnreadRule`、social `channelUnreadRuleFor(selfUserId)`）。
6. **不做**：把 Bot 线程迁进 SocialChannel DO；统一列表库（web `virtua`、mobile FlashList 各自保留，ADR-0229 已否决）；bot 接真 `markRead` RPC（无需求：服务端连上即标已读）。

## 边界与闸

- `packages/conversation-store` 不 import 任何 `@sigla/*`、不 import react（lint 12d，`CONVERSATION_STORE_PACKAGE_FILES`，空集探针登记）。React 侧订阅（`useSyncExternalStore` / `useStore`）住各 context 的 `headless/`。
- `@sigla/social/server` 不再整体转发 `.` 门：`.` 门自本票起带 headless（react-query / runtime-registry），Worker 只能看见 domain + 同步用例（`arch-headless-purity` 守）。
- 两壳 import 直接改到 `@sigla/conversation-store`，bot 不留转发导出（无存量用户，不留技术债）。副本端口第二个参数从 `botId` 变成扁平会话键 `bot:<botId>`——旧副本键读不到即按「没有副本」处理，是缓存不是数据。

## Consequences

- 社交频道页（SIGLA-1930）只写渲染：同步态 / 分页 / 落点 / 分界线 / 副本全部现成；Bot 线程页行为零变化（两壳 verify 截图对比见票面评论）。
- `contexts/social` 开了 headless 层（加 react / react-query / runtime-registry 依赖，tsconfig 加 DOM / jsx），`.` 门从「纯 domain 类型」变成平台中立 headless 门，与其他 context 同形。
- 包里的 `markConversationRead(store, messageId)` 按 id 在 store 里找整条消息再交给连接器；不在 store 的不写；传输失败只 warn。
- Bot 的握手游标走升级 URL（`useAgent` 建 socket，ADR-0229 spike 结论），所以 `BotThreadConnector.handshake` 忽略契约传来的 `since`、`<ThreadSync>.fetchTicket` 自己读 `conversationCursorOf`——两处都在副本读完之后取游标，是同一条规则的两个落点。连接器接管 socket 创建要改 `agents/react` 的用法，留给升级 `agents` 时一并处理。
- `useSocialConversationSummaries(session, demand)` 的缓存 key 按 `userId` 分（与 bot 的 `botsKey` 同口径），换账户不会看到上一位的摘要。
- 被否决的方案：
  - **store 留在 bot、social 复制一份**：两份状态机迟早分叉；
  - **包里放两个来源的具体 wire 解码**：横向包变成「在 kernel 集中解码」的翻版（ARCHITECTURE 禁止项）；
  - **`useSocialConversationSummaries` 现写 REST 占位端点**：超出本票 out of scope，且会造一个没有数据的假 API。

## Addendum（2026-11-08，ADR-0252 第 17 条 / SIGLA-2132）

- **待发送队列上提到本包**（修订决策 6 的边界）：`ConversationState.outbox` 与副本里的 `outbox` 覆盖 pending → confirmed、failed → 重试、离线按序续发；幂等键是客户端生成的 `messageId`，重试复用同一个 id，服务端按 id 幂等；经 ADR-0230 副本端口持久化，杀进程不丢。队列只负责排队 / 顺序 / 持久化，传输由来源注入；Bot 的流式在途 / 停止 / 票据预取仍留在 bot。
- **`ConversationSummary.folder`**（决策 3 的契约扩展）：`'primary' | 'requests' | 'spam'`，列表分区按它分组；bot 恒 `primary`。
- 实现：`packages/conversation-store/src/state/outgoing.ts`（状态机）、`src/store/conversationStore.ts`（动作与 `flushNextOutgoing` / `flushOutgoing`）；Bot 的载荷与线程合并在 `contexts/bot/src/headless/thread/{threadStore,ThreadSync}.ts` 与 `headless/hooks/useBotChat.ts`。
