---
status: accepted
date: 2026-11-01
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0237-unified-conversation-protocol-and-store-package
  - 0336-bot-owner-interjection-yields-running-turn
codified_in: []
---

# 0229. Bot 线程增量同步协议与壳无关的线程 store

Date: 2026-11-01

## Status

Accepted（2026-11-01，大佬拍板）。

延续：一 bot 恒一条线程、服务端是线程权威（SIGLA-1656）· 屏需求决定连接（[ADR-0130](0130-shell-wide-screen-demand-boundary-screens-stay-mounted-data-detaches.md)）· desktop 渲染层即 web 构建产物（[ADR-0210](0210-desktop-shell-v1-electron-web-build-target.md)）。配套：[ADR-0230](0230-bot-thread-local-replica-encrypted-at-rest.md)（本地副本）。

## 修订（2026-11-05，长对话压缩）

[ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) §1 修订：`loadOlder` 跨热尾和归档翻页，帧协议不变。reset 帧的 `hasOlder` = 热尾超过 50 条或冷归档非空（SIGLA-2069 起热尾不设行数下限）。压缩不产生 reset 帧。上线压缩前先删 `thread=2` 之外的旧协议路径（SIGLA-1905）。

## 背景

进入 Bot 线程页时画面跳三次（2026-11-01 testnet 录屏逐帧确认）：

1. **转圈**：`useAgent` 的异步 ticket query 让整条线程挂在 Suspense 里。
2. **错误的空线程**：WS 已连上、ThinkChat 的 `cf_agent_chat_messages` 还没到，`messages.length === 0` 就渲染了起手提示。
3. **历史整块出现**后，`useBotRuns`（另一路 REST）回来，再给每条 bot 回复插入运行详情行，高度又变一次。另外贴底写在 `useEffect` 里，有绘制后才滚的窗口。

结构性原因有三：
- 线程状态被 `useAgentChat` 私有持有，UI 只能等连接；
- 连接时推全量线程，线程随 Routine 无限增长，首推只会越来越慢；
- 同一条消息的展示数据（正文、Run 摘要）来自两个各自到达的数据源。

调研了 12 个开源项目：Telegram Web A、Signal Desktop、Element、Mattermost、Zulip、Rocket.Chat、assistant-ui、use-stick-to-bottom / AI Elements、Vercel chatbot、LobeChat、Open WebUI、LibreChat。共识是：
- 「空」必须有依据：确认到了最早一条才能说空；
- 先渲染缓存、再对账；
- 首次定位在绘制前、瞬间完成；
- 后到内容按「原本贴底才重新贴底」处理；
- 分页 30–60 条。

调研源码的克隆与结论在本次会话的 scratchpad（未入库）。

## 决策

### 1. 线程 store 外置、壳无关

> **修订（[ADR-0237](0237-unified-conversation-protocol-and-store-package.md)，SIGLA-1929，2026-11-03）**：线程 store 不再住 `contexts/bot/src/headless`，
> 住 `packages/conversation-store`（React-free 横向包，Bot 线程与社交频道共用）；bot 只注入 `BotThreadConnector`（帧订阅 / `loadOlder` RPC /
> `markRead` 空操作）与副本端口，在途层 / 发送 / 票据预取仍留 bot。下文「`contexts/bot/src/headless` 维护」按此读。

- `contexts/bot/src/headless` 为每个 bot 维护一份线程 store，是两壳线程 UI 的唯一数据源，包括：
  - 同步态 `hydrating | syncing | synced`；
  - 消息；
  - `hasOlder` / `loadOlder()`；
  - [[未读分界]]；
  - [[阅读锚点]]。
- `useAgent` / `useAgentChat` 收进一个不渲染任何东西的连接器组件（`<ThreadSync>`），放在 `Suspense fallback={null}` 里，只负责把帧写进 store。连接挂起不再挡住线程画面。
- 渲染各壳原生：DOM 渲染器给 web 与 desktop 共用；RN 渲染器给 mobile。落点规则、跟随策略、空线程判定只在 headless 写一份。
- 只有[[空线程]]（已同步、0 条、没有更早的消息）渲染起手提示；同步中显示[[本地副本]]或占位。
- 意图预取：侧栏 bot 项上悬停或按下（mobile 是按下）就开始换票、建连。

### 2. 增量同步握手

- 客户端连上后发送 `since`：本地副本最后一条消息 id 与线程版本号。服务端只推此后的变化，即新增的消息和被修改的消息（例如确认卡状态翻转）。
- 没有本地副本，或服务端判定游标不连续：推最近 50 条 + `hasOlder`。客户端丢弃本地副本，以服务端为准。
- 握手响应带[[未读分界]]：在 `markRead` 之前的那个 `last_read_at`。分界因此与未读同源，账户级、多设备一致。
- 推送里的消息集合仍取自 Think session，存储不迁移，只改推什么。

### 3. 向前分页

- 走 WS RPC `loadOlder(beforeId, limit = 50)`，复用连接上的鉴权，不另开 HTTP 端点（HTTP `/get-messages` 不带鉴权，本来就不用）。

### 4. Run 摘要随消息走

- Run 收尾时，服务端把摘要回写进消息 metadata，客户端经增量帧收到，与正文同帧渲染：
  - 末条 bot 消息写 `{status, durationMs, tokens, costUsd, toolCount}`；
  - Routine 输入消息写来源与命中条件。
- `useBotRuns` 只在展开运行详情时懒加载。客户端按消息 id 拼 Run 的逻辑（`runsByLastMessage` / `runsByFirstMessage` / `routineInputMessageIds`）删除。

### 5. 落点与跟随（两壳同一规则）

- 落点优先级：推送点开定位（SIGLA-1663）> [[阅读锚点]] > 贴底。首次定位在绘制前完成，一律瞬间到位。
- 有未读：在[[未读分界]]处画分界线，落点不变。未读在视口上方时给出「↑ N 条未读」入口。
- 跟随：只在原本贴底时，因内容变高而重新贴底。用户向上的意图（滚轮、拖动、选中文字、高度不变时 scrollTop 变小）解除跟随。
- web 列表用 `virtua`，往前插入时开 `shift`；跟随逻辑在 `apps/web` 自写。mobile 保留 FlashList v2：`maintainVisibleContentPosition` + `onStartReached`。

## 后果

- 首次出现内容后零布局偏移；看过的 bot 首帧就是内容；首推大小与线程长度无关。
- Think 默认的「连上推全量」需要被覆盖。能否在 Think 扩展点内干净做到，由 spike 决定。不行就在 BotRouter 层截帧；该结论写进 FINDINGS 并回填本 ADR。
- **spike 结论（SIGLA-1895，[FINDINGS](../spikes/bot-thread-sync/FINDINGS.md)）**：可行。落地时以下几处和上文写法不同，以本条为准：
  - 截帧位置不在 BotRouter，而在传给 ThinkChat 的连接门面（`threadConnection` 代理）。Think 没有扩展点。另外，ThinkChat 不只在连上时推全量，每轮的 placed、finish、闸拒收和审批广播也会推，所以发往新协议连接的**每一个** `cf_agent_chat_messages` 都换成 `sigla_thread_sync` / `sigla_thread_delta`。
  - 新协议靠升级 URL 上的 `thread=2` 开启，`since` 也放在 URL 上。旧 mobile 包继续收全量快照，直到清理票删除旧路径。
  - 线程版本号由 owner DB 自己维护（`thread_versions` + bot 级计数器），因为 Think 存储没有更新序：原地 upsert 时 `seq` 不变，也没有 `updated_at`。每条连接的游标存在 `connection.state`。服务端每次推送仍会读一遍全量线程：传输是 O(变更)，CPU 是 O(n)。
  - §3 `loadOlder` 不用 `@callable`。`WebSockets` 的 `callables` 会先于 BotRouter 执行，绕过会话租约闸，所以改为在闸里拦截 `rpc` 帧作答，客户端用 `agent.call`。分页通过 `configureSession` 拿到的 Session 句柄，用 `history({ leafId, newestFirst })` 读，成本 O(N)。
  - §4 Run 摘要不回写 Think 行，在读出时从 `runs` 表投影进 metadata，和回执同一路径。`costUsd` 用十进制字符串。
  - §1 `useAgentChat` 降为在途层，只放正在发送和正在流式的消息，不注入本地副本；同时去掉「每次发消息上传整条线程」的成本。新协议下不再需要 `chatGate.resyncAfterDone`。
- **headless 落地（SIGLA-1897）**：以下几处补齐了上文没写到的细节，以本条为准：
  - 未读分界的定位：Think 的 UIMessage 不带时间，`thread_versions` 加 `created_at`（schema v17，Think 落盘首次插入时记），读出时投影为 `metadata.createdAt`。客户端把它和 `readBoundary` 比较，口径与 `isBotUnread` 相同，只算 bot 产出。迁移前的消息没有时刻，按已读处理。
  - §4 Run 摘要多带一个 `untrustedDomains`（读过网页的用户来源 Run 的来源域名；没读过为 null），确认卡上的「读过网页」警示随消息同帧到达。运行详情展开时走新端点 `GET /bots/:botId/runs/:runId` 懒加载。`useBotRuns` 只留给 Inspector 面板用。
  - §1 意图预取只做两件事：预换一张票（一次性，45 s 内有效，`<ThreadSync>` 挂上后直接用）、把副本读进 store。真正的 WS 仍由连接器建立，因为连接要随屏需求开合（ADR-0130）。
  - 同步态在重连后不回退到「同步中」。已同步过的线程继续显示，新的同步帧到了按增量对账；回退的话，空线程会闪一下。
  - 清除时机都挂在 headless：会话被拒在 `useBotRuntime` 返回的 runtime 上统一包一层；bot 被删挂在 `bot_deleted` 关闭码、换票 `bot_not_found`、`useDeleteBot` 三处；登出和切换账户由壳在装配根挂 `useThreadStoreLifecycle`。
- 升级 `agents` 时，要回归本协议（连接器、增量帧、分页）。该依赖已有一次「`done` 前快照被忽略」的前科（`chatGate.resyncAfterDone`）。
- 被否决的方案：
  - **`column-reverse`**：12 家无一采用，与 sticky 输入栏、`scrollIntoView` 冲突；
  - **跨端统一列表库**：渲染不统一，统一的是策略；
  - **`use-stick-to-bottom`**：不处理往前插入时的锚定与锚点恢复，默认 smooth 首定位本身就是一次跳；
  - **保留全量推送**：线程无限增长，是迟早要还的债。
