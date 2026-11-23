# Spike：Think 连接推送覆盖与线程增量同步可行性（SIGLA-1895）

**状态**：五个问题都有结论，都能做。ADR-0229 的方向不用推翻，有五处落地细节和原文写法不一样，已回填 ADR-0229「后果」节，见文末「偏离 ADR-0229」。

**依据**：`agents@0.30.0` 的 dist 源码（apps/bot 锁定的精确版本），加两组本地实测：

- 服务端探针 [`probes/server.probe.integration.test.ts.txt`](./probes/server.probe.integration.test.ts.txt)，跑在 workers 池，真 workerd + 真 ThinkChat + provider 替身。输出见 [`probes/server.probe.log`](./probes/server.probe.log)。
- 客户端探针 [`probes/client.probe.test.tsx.txt`](./probes/client.probe.test.tsx.txt)，jsdom 里跑真 `useAgentChat`，agent 用替身，手工喂帧。输出见 [`probes/client.probe.log`](./probes/client.probe.log)。

复跑方法：把两个 `.txt` 去掉后缀，分别放回 `apps/bot/src/` 和 `contexts/bot/src/headless/hooks/`。P5 还要先打上 [`probes/configureSession.patch`](./probes/configureSession.patch)，它会临时暴露 Session 句柄。之后跑 `vitest --silent=false --reporter=verbose`。

下文引用的 dist 行号都以 `node_modules/agents/dist/` 为根，版本 0.30.0。

---

## 先说明现状：全量推送不只发生在「连上」时

实测（P1 / P2）结果如下：

| 时机 | 谁收到 | 帧 |
|---|---|---|
| 连上 | 这条连接 | `cf_agent_identity` → `cf_agent_chat_messages{connect:true}`（全量） |
| 用户消息落线程（placed） | 除发起方以外的同 bot 连接 | `cf_agent_chat_messages`（全量） |
| 每一轮结束 | 同 bot 的所有连接 | `cf_agent_chat_messages`（全量）→ done 帧 |
| 闸拒收（凭证 / 附件） | 发起方 | `cf_agent_chat_messages`（全量）→ done(error) |
| 审批结算（`BotOwner.broadcastThread`） | 同 bot 的所有连接 | `cf_agent_chat_messages`（全量；**直接调 `connection.send`，不经过 `threadConnection` 代理**） |
| 本轮期间有审批结算过，done 之后 | 同 bot 的所有连接 | `cf_agent_chat_messages`（全量，`transcriptAfterDone` 补推） |

对应代码在 `harness/think/index.js`：`_onConnect` 2424、`_onEvent` 的 `case "message"` 2628、`_broadcastTranscript` 2667、`_finish` 2693。

所以「首推大小与线程长度无关」只改连上那一帧是不够的。**发给客户端的每一个 `cf_agent_chat_messages` 都要换成增量**，否则每一轮仍按线程全长推给每条连接。

还有一笔成本是反方向的，也随线程长度增长：`useAgentChat` 的 transport 每次发消息，都把自己持有的整个 `messages` 放进 request body 上传（`ws-chat-transport-cqMKq3IY.js:447`）。ThinkChat 收到后，再读一遍全量线程来算 `known`，从而过滤出新消息（`harness/think/index.js:2465`）。今天客户端 chat 状态里就是全量线程，所以**每发一条消息都要上传整条线程**。这条也要一起改，见 Q4。

---

## Q1：能否覆盖「连上即推全量」？

**结论：Think 没有扩展点。但是 BotOwner 已经有一个现成的、在用的拦截点：传给 ThinkChat 的连接门面 `threadConnection` 代理。在这里改写帧即可，不需要截到 BotRouter 那一层。**

证据：

- `ThinkChat` 的构造参数只有 `{ harness, webSockets, session }`（`harness/think/index.js:2385` 起）。`_onConnect` 是私有 brand 方法，帧内容写死为 `{type: CHAT_MESSAGES, messages: await session.messages(), connect: true}`（2424–2433）。没有 hook 能改。
- BotOwner 本来就没有把真 `WebSockets` 交给 ThinkChat，而是交了一个门面 `{ getConnections, use }`（`apps/bot/src/owner/BotOwner.ts` 的 `chatHandlerFor`）。ThinkChat 写给客户端的每一帧，都要经过 `getConnections()` 返回的 `threadConnection` Proxy，或者经过 `gateChat` 的 `wrap`（`apps/bot/src/owner/chatGate.ts` 的 `threadConnection`）。回执投影和 done 后补推现在就挂在这里。
- **不能绕开 `ThinkChat.onConnect` 自己发帧**：中途加入的连接要靠 `_onConnect` 里的 `_offerResume`（2439）。它会把连接放进私有的 `_awaitingAck`，直到客户端 ack 之后再回放；没有这一步，`_broadcastChunk` 会先把实时 chunk 推给它，回放就会重复。
- P6 实测，中途加入的帧顺序是 `identity → chat_messages(connect) → stream_resuming`。快照和续流邀请在同一次 `onConnect` 里**同步先后**写出。所以在代理的 `send` 里**原地替换**快照帧，顺序不会变：同步帧一定先于续流帧到达客户端。

**推荐实现**：

1. 客户端在升级 URL 上声明新协议：`/ws?bot=&ticket=&thread=2&since=<lastMessageId>:<version>`。没有本地副本时不带 `since`。Worker 只剥掉 `ticket`，其余参数原样转给 DO（`apps/bot/src/routes/connection.ts`），所以 DO 在 `connection.uri` 上读得到。`since` 由 `fetchTicket`（`useAgent` 的 `query`）在每次（重）连时现读本地 store，不放进 `queryDeps`。
2. **`thread=2` 是兼容开关，必须要**。已发到 App Store / TestFlight 的 mobile 旧包还靠 `cf_agent_chat_messages` 渲染。带 `thread=2` 的连接走增量；不带的连接保持现状。旧路径等旧包自然淘汰后，在清理票里删除（SIGLA-1900，需要一个最低版本闸或者看日志确认）。
3. `threadConnection` 代理拦截发往 v2 连接的**每一个** `cf_agent_chat_messages`，换成我们自己的帧（`useAgentChat` 的 `onAgentMessage` 只认 `cf_agent_*`，未知类型直接忽略；S1 已实测）：
   - `connect: true` 的那帧 → `sigla_thread_sync`：
     - 游标可用：`{ mode: "delta", messages: 变更集, version, readBoundary }`；
     - 游标不可用：`{ mode: "reset", messages: 最近 50, hasOlder, version, readBoundary }`。
   - 其余 → `sigla_thread_delta { messages: 变更集, version }`。变更集为空就不发。
4. `BotOwner.broadcastThread` 改为经过同一个改写函数，不再直接调 `connection.send`。

**已知残余成本**：ThinkChat 每次推送前仍会在服务端读一遍全量线程（`session.messages()`）。也就是说，**线上传输量是 O(变更)，但服务端 CPU 仍是 O(线程长度)**。P5 实测 1000 条、380 KB 的全量读在本地约 7 ms。要彻底去掉这笔成本只能 fork ThinkChat，本 spike 不推荐，留作以后的观察项（Workers Logs 看 CPU）。

---

## Q2：能否按游标高效读出「某条之后」和「某条之前 N 条」？

**结论：「之前 N 条」可以，Think 公开的 Session 句柄能做到 O(N)；「之后的变化」不行，因为 Think 存储里没有更新序，必须自己维护线程版本号。**

`cf_agents_session_messages` 的结构（`sessions-_vN5BEZX.js:828`，P4 实测列名）：

```
session_id, id, seq, parent_id, type, role, content, content_chunks, token_estimate, created_at, content_hash
PRIMARY KEY (session_id, id) WITHOUT ROWID，无二级索引
```

- `seq`：每个 session 单调递增，只在 append 时分配（`append` 1130）。原地更新（`update` 1194）**不会改 `seq` 和 `created_at`，只改 `content_hash`**。P5 实测：更新 `msg-0999` 前后，`seq=1000`、`created_at` 不变，hash 变了。
- 没有 `updated_at`，也没有版本列。所以只靠 Think 的存储，回答不了「某个版本之后改过哪些消息」。
- 表没有二级索引。直接 SQL `WHERE seq > ?` 要全表扫描，而且这是 SDK 内部表，升级时可能变动，**不要直接查**。

「之前 N 条」用公开 API：`ThinkHarness` 的 `configureSession(session, id)` 选项（`harness/think/index.d.ts:458`）会把每个 session 的 `Session` 句柄交出来。句柄上有：

- `history({ newestFirst: true })`：从叶子往根走，按 8 行一个窗口读内容，消费方提前 `break` 就不会读后面的行（`streamHistory` 1017）。
- `history({ leafId: X, newestFirst: true })`：从 X 往前走，**第一条就是 X 本身**，要跳过。
- `getMessage(id)`：O(1) 判断某个 id 在不在线程里，用于游标连续性检查。

P5 实测，1000 条线程：

| 读法 | 结果 | 耗时（本地 miniflare） |
|---|---|---|
| `harness.session().messages()` 全量 | 1000 条 / 382 KB | 7 ms |
| `history({newestFirst})` 取 51 | `msg-0999 … msg-0949` | 1 ms |
| `history({leafId:"msg-0500", newestFirst})` 取 52 | `msg-0500, msg-0499 … msg-0449` | <1 ms |
| `history({leafId:"msg-0002", newestFirst})` | `msg-0002, msg-0001, msg-0000`（到底） | — |

`ThinkHarness.messages()` 本身就是 `handle.getHistory()`（`harness/think/index.js:1011`），压缩覆盖层（compaction overlay）的处理口径相同。Sigla 没配压缩，`regenerate` 也被闸挡掉了，所以活动路径是线性的。

**推荐实现（线程版本号）**：

- owner DB 增量迁移（`OWNER_SCHEMA_MIGRATIONS`，只增不改）：
  - `thread_versions(bot_id, message_id, version, PRIMARY KEY (bot_id, message_id)) WITHOUT ROWID`；
  - bot 级计数器 `thread_version`（加列或单独一张表都可以）。
- `bump(botId, messageIds)`：计数器加 1，对应行 upsert 成新版本。三个来源：
  1. `harness.observe` 的 `message` 事件。它覆盖 Think 的每一次 append / update，包括在途轮次里的每一步，P3 实测一轮 tool 对话有 3 次。按 `db.bots.getBySession(session)` 映射到 bot。
  2. 审批结算：bump 回执的锚点 `approval.receiptAfterMessageId`。
  3. Run 收尾：bump `lastMessageId` 和 `firstMessageId`（见 Q3 的 Run 摘要）。
  4. `reset` / `transcript` 事件：标记该 bot 的线程需要重置，下一帧走 `mode: "reset"`。正常情况下只有删 bot 时会出现，这时连接已经断开。
- 每条连接的游标（已推送到的版本）存在 `connection.state` 里，hibernation 会持久化它。⚠️ `SessionConnections` 现在用 `setState({sessionId, expiresAt})` **整体覆盖** state，要改成合并写入，否则续租时会把游标抹掉。
- 变更集 = 本次快照里 `version > 游标` 的消息，再无条件加上末条消息。加末条是兜底：Think 提交和 observe 回调之间，如果恰好被驱逐，会漏掉一次 bump，末条是最可能受影响的那条。迁移前就存在的消息没有版本行，按 0 处理。
- 连接时用 `since=<lastId>:<V>` 判断游标是否连续：
  - `getMessage(lastId) !== null`、`V ≤ 当前版本`、变更条数 ≤ 50，三条都满足 → `delta`；
  - 任一条不满足 → `reset`，客户端丢弃本地副本。
- `readBoundary`：BotRouter 在 `onConnect` 里**先**调 `onConnected`，后者执行 `markRead`，**然后**才调 ThinkChat 的 `onConnect`。所以要在 `connectedOverWebSocket` 调 `markRead` 之前读出 `last_read_at`，暂存到 `connection.state`，再由 `sigla_thread_sync` 带给客户端。

---

## Q3：「被修改的消息」在 Think 里是原地更新还是追加？

**结论：Think 是原地更新，同一个 id、同一行。我们自己的两类「修改」（确认卡回执、Run 摘要）都不写进 Think，在读出时投影。增量帧一律按「整条消息、按 id upsert」传输。**

- Think 的修改是原地 upsert（`_commit` → `sync.upsert`，`harness/think/index.js` 1983 起）。P3 实测，一轮带 tool 的对话里，同一个 assistant id 经历了 3 次 `message` 事件，parts 数依次是 2 → 2 → 4。存储里仍然只有 2 行（user + assistant），assistant 那行的 `seq=2` 不变。会被原地改的只有某个 operation 自己的 assistant 消息，场景包括多步、驱逐恢复续写、abandon 时保留的半截消息。
- 在途轮次（有 framing）里的 `message` 事件不会触发全量推送（`_onEvent` 2628）。所以旁观连接一轮只收到两帧：placed 一帧、finish 一帧（P2）。
- 确认卡回执：今天就是投影。`attachApprovalReceipts` 按 `receiptAfterMessageId` 锚点，把回执挂到 metadata 上，Think transcript 里没有回执。
- **Run 摘要也走投影，不要对 Think 行调 `updateMessage`**，理由有三条：
  1. 外部写入会触发 harness 的 `message` 事件（`_bindOwned` 1893），ThinkChat 会再做一次全量广播；
  2. 会和 Think 自己对同一条 assistant 的最后一次 upsert 竞争。harness 先唤醒 waiter，再调 `onTurnEnd`，见 `thinkRuntime.wait` 的注释；
  3. 和 ADR §2「存储不迁移、只改推什么」一致，也和回执的先例一致。

  投影口径如下：
  - 末条 bot 消息（`runs.last_message_id`）挂 `metadata.run = { runId, status, durationMs, inputTokens, outputTokens, costUsd, toolCount }`。**`costUsd` 用十进制字符串**，和 `RunView.costEstimateUsd` 同口径，遵守金融算术规则，不传 number。
  - Routine 输入消息（`runs.first_message_id`，`source = routine`）挂 `metadata.routine = { routineId, hits }`。`hits` 来自 `runs.hits_json`；Think 里已有的 `ROUTINE_INPUT_METADATA` 原样保留。
- 增量帧的语义：`messages` 按线程顺序排列，客户端按 id 替换；遇到新 id，追加到末尾。不存在插到中间的情况，因为活动路径是线性的。Sigla 线程不删消息（`clear` 被闸挡掉，只有删 bot 时 reset），所以帧里不需要 `removed` 字段。

---

## Q4：`useAgentChat` 能否由外部 store 驱动？

**结论：能，但不要把本地副本整份 `setMessages` 注入 `useAgentChat`。推荐把它降成「在途层」：只持有正在发送的那条用户消息和正在流式输出的 assistant。已同步的消息全部归外置线程 store。**

客户端实测（真 `useAgentChat`，`getInitialMessages: null`，服务端不再推 `cf_agent_chat_messages`）：

| # | 场景 | 结果 |
|---|---|---|
| S1 | 喂 `sigla_thread_sync` / `sigla_thread_delta` 自定义帧 | 被忽略，`messages` 保持 `[]` |
| S1 | 本端发一轮，全程没有快照帧 | `[user:<客户端 id>, assistant:a1]`，`status=ready`。服务端保留客户端 user id（P3 存储里是 `m-r1`），assistant 用 start chunk 带的服务端 id，**和 store 按 id 能对上** |
| S2 | 空闲时 `setMessages([])`，再发一条 | 清空有效（渲染晚一拍）；第二次 request body 里**只有新那一条** |
| S3 | 旁观别的设备 / routine 发起的流 | 在途消息 id = 服务端 id（`srv-1`），done 后内容完整 |
| S4 | 续写（驱逐恢复，`continuation: true`）回放 | 不管有没有先注入前文，都**多出一条随机 id 的 assistant**，只含续写部分 |
| S5 / S5b | 本端流式中途 `setMessages` 往前插 / 往后追加 | 流仍然写进正确的那条（a1），没有串位 |

为什么不整份注入：

1. 注入后 chat 状态就是整条线程，transport 每次发消息都会上传整个 `messages`（见开头那条成本）。`loadOlder` 翻出来的页也会被一起上传。
2. 同一份数据存在 store 和 chat 两处，每帧都要双写，`loadOlder` 也要双写，容易出现分叉。
3. S5 / S5b 说明这个版本里注入本身不会串流，但前两条成本是结构性的。

推荐渲染口径（headless 票 SIGLA-1897）：

- `<ThreadSync>` 用 `agent.addEventListener("message")` 接收 `sigla_thread_*` 帧，写进 store。`useAgentChat` 只作为发送和流式引擎。
- 视图 = `store.messages` ⊕ 在途层：
  - chat 里 id 不在 store 中的消息，追加在末尾；
  - `busy` 期间，在途层里同 id 的消息覆盖 store 里的那条，因为流式进度比快照新；
  - done 之后以 store 为准。
- 每轮结束、`busy` 回落后调 `chat.setMessages([])` 清空在途层（S2 证明安全）。done 之后能保证 store 里已经有本轮消息：ThinkChat `_finish` 先发快照、后发 done 帧（2693），代理把快照替换成 delta，顺序不变。
- 续写（S4）：在途层会出现一条 id 不在 store 里的「后半截」。处理方式：`isRecovering` 或续写期间，把这条并到 store 末条 assistant 后面显示；最低限度也会在 done 之后清掉在途层，自动恢复正常。这是驱逐恢复才有的边界，频率很低。
- 拒收路径（凭证 / 附件）：服务端那帧快照替换后变成空 delta，等于不发；被拒的乐观消息只存在于在途层，沿用 `withoutRejectedTail`，下次发送前清掉即可。

**`chatGate.resyncAfterDone` 的前科**：根因是 `useAgentChat` 在本端流式期间，为了保护正在流的 assistant，会忽略 done 之前的快照（`chat/react.js:888` 的 `preserveProtectedStreamingAssistant`），于是这期间结算的回执被吞掉。新协议下，回执经 `sigla_thread_delta` 直接进外置 store，不经过 `useAgentChat` 的保护逻辑。所以 **v2 连接不再需要** `markResync` / `transcriptToResync` / `threadConnection.transcriptAfterDone`。代码要等 v1 路径一起删（SIGLA-1900）。

---

## Q5：`@callable loadOlder` 走 WS RPC 是否可行？怎么复用连接上的鉴权？

**结论：协议上可行，客户端直接用 `agent.call("loadOlder", [beforeId, 50])`。但服务端不要用 `@callable`，也不要用 `WebSockets` 的 `callables` 选项，应该在 BotRouter 的 lease 闸之后拦截 `rpc` 帧，自己作答。**

- `@callable` 是给 `Agent` 子类用的装饰器。BotOwner 是 `Lifecycle` + capability 组装出来的 DO，不是 `Agent`。
- `WebSockets` 的 `callables` 选项在 `_message` 里**先于**所有 `use()` 装上的 handler 执行（`websockets-CyoeosdO.js:852–860`）。用它就会**绕过 BotRouter 的 `sessions.admit`**（会话租约复验），也绕过按 `?bot=` 分发。
- 现状下（P7），我们没有配置 `callables`，`rpc` 帧会落到 BotRouter → 闸 → ThinkChat，ThinkChat 解析不了，直接忽略。**不回帧、不断连**，客户端的 `call()` 会挂到 30 s 默认超时（`react.js:123`）。
- 推荐：在 `gateChat` 的 `onMessage` 里加一个 `case "rpc"`。这里已经在 BotRouter 的 `admit` 之后，而且是 per-bot 的：
  - 只认 `method === "loadOlder"`，参数用 zod 校验 `[beforeId: string, limit ≤ 50]`；
  - 按 rpc 的响应形状回 `{ type: "rpc", id, success: true, done: true, result: { messages, hasOlder } }`；失败回 `{ type: "rpc", id, success: false, error }`（客户端解析见 `react.js:391–415`）；
  - 实现用 Q2 的 `history({ leafId: beforeId, newestFirst: true })`，跳过第一条，取 `limit + 1` 条来判断 `hasOlder`，投影回执和 Run 摘要后按正序返回；`beforeId` 不在线程里时回 `cursor_not_found`，客户端收到后走 reset。
  - rpc 响应直接写连接，不经过 `threadConnection` 的帧改写。
- 鉴权：连接在升级时已经过 ticket 校验（一次性、绑 bot、绑会话），每帧又过 lease 复验。`loadOlder` 只读本连接 `?bot=` 那个 bot 的线程，读不到别的 bot，也不需要每轮的 `sessionToken`（它只读，不产生 Run）。

---

## 偏离 ADR-0229（已回填「后果」节）

1. **截帧位置**：不在 BotRouter，而在传给 ThinkChat 的连接门面（`threadConnection` 代理）。而且要改写的是**全部** `cf_agent_chat_messages`，不只是连上那一帧。
2. **兼容**：新协议需要显式开关 `thread=2`，旧 mobile 包继续走全量快照，直到清理票删除旧路径。
3. **线程版本号**：Think 没有更新序，版本号由 owner DB 自己维护（`thread_versions` + bot 级计数器），每条连接的游标存在 `connection.state`。服务端每次推送仍会读一遍全量线程，传输是 O(变更)，CPU 是 O(n)。
4. **§3 `loadOlder`**：不用 `@callable` / `callables`，在闸里拦截 `rpc` 帧作答，客户端用 `agent.call`。
5. **§4 Run 摘要**：在读出时从 `runs` 表投影进 metadata，和回执同一路径，不回写 Think 行。`costUsd` 是十进制字符串。
6. **§1 连接器**：`useAgentChat` 降为在途层，不注入本地副本。一并去掉「每次发消息上传整条线程」的成本。`resyncAfterDone` 在 v2 下作废。
