---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0174-offline-fill-notices-product-scope-and-authority-boundary
superseded_by: []
amended_by: []
codified_in: []
---

# 0330. 推送域独立成 `contexts/notifications`；DO 外发一律经 `packages/durable-work` 的事务 outbox；推送按用途分两条 Queue；Worker 路由只留装配并机检；周期任务先排下一拍再干活

Date: 2026-11-18

## Status

Accepted（2026-11-18，SIG-52 打磨会话代拍板，大佬授权「不背历史包袱、按最佳实践代拍板」）。

- **推广** [ADR-0279](./0279-group-chat-storage-topology-group-do-authority-fanout-shards-r2-archive.md) §5「DO 内一律 outbox + alarm，每条队列消息都由某个 DO 的 outbox 投出」：从群 DO 推广到全部 Worker 的全部 DO，机制收进一个包，social 现有的几份手写 outbox 迁过去。
- **修订** [ADR-0174](./0174-offline-fill-notices-product-scope-and-authority-boundary.md) 的单条推送 Queue（拆成两条按用途分开的 Queue，§4），以及 2026-11-02 修订里「`StrategyPushIntent` 契约住 `@sigla/strategy/server`」：推送意图的形状改由 notifications 的 `/contract` 发布（§1）。
- 与 [ADR-0317](./0317-sentry-error-reporting-scrub-allowlist-and-explicit-rpc-trace-carrier.md) 配套：Queue 信封的 `trace: TraceCarrier`、push 消费端死信与最后一次重试上报以 ADR-0317 §4 §5（SIG-56）为准，本文只把死信从一条队列扩到两条，并规定 outbox 在入队时就存下 carrier。
- 与 [ADR-0320](./0320-trade-execution-environment-own-context-and-worker.md) 配套：`EXECUTION_EVENTS` 的「至少一次投递」由 `ExecutionOwner` 经本文的 outbox 实现，队列本身与消息形状以 ADR-0320 §5 为准。
- 与 [ADR-0325](./0325-session-assertion-revocation-queue-session-rate-limits-worker-dag.md) §4 一致：`SESSION_EVENTS` 不用 outbox（断言 TTL 已封顶丢失后果），是本文 §3 规则的显式例外。
- 与 [ADR-0319](./0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md) 配套：推送意图与端点形状住 `@sigla/notifications/contract`。

## Context

2026-11-17 全仓架构评审（SIG-52）。以下都只证到「代码这么写」，未做端到端验证，一律按「潜在」处理：

- **推送域没有 context**：订阅、设备、投递、fills 窗口、推送文案都写在 `apps/server/src/routes/notifications/`（`subscriptions.ts` / `delivery.ts` / `NotificationStream.ts` / `fillWindows.ts` / `dmDelivery.ts` / `groupDelivery.ts` / `notificationText.ts` 等，非测试源码约 80 处原始 SQL）。推送意图的 schema 反向住在生产方（`BotPushIntentSchema` 在 `@sigla/bot/server`，`StrategyPushIntentSchema` 在 `@sigla/strategy/server`），server 的 `contracts.ts` 去 import 它们——消费方 Conformist 于每个生产方。
- **DO → Queue 尽力而为**：`StrategyOwner.deploymentNotifier`（`apps/strategy/src/owner/StrategyOwner.ts:248-262`）`sendBatch` 失败只记日志；`BotOwner` 的 `PushService.send` 直接 `PUSH_QUEUE.send`；`SocialInbox`（`apps/server/src/routes/social/SocialInbox.ts:141-157`）先 `queue.send` 再 `applyInboxUpdate`，入队与状态变更不在一个事务里，且更新没生效时推送已经发出。
- **一条队列混用**：`sigla-push-<net>` 同时承载 fills、Bot 审批、手机待签、策略通知、私信、群 @ / 回复 / 摘要；consumer `max_concurrency: 1`、`max_retries: 5`、无死信（`apps/server/wrangler.jsonc` 两个 env 的 `queues`）。群摘要爆发会排在审批推送前面。
- **Worker 路由不瘦**：`scripts/arch-thin-routes.mjs` 只管 web / mobile 的文件路由。Worker 侧原始 SQL 散在 `routes/notifications/**`、`routes/ops/**`（`opsRoutes.ts:168`、`opsPeopleRoutes.ts:172-193`、`opsModerationRoutes.ts:116,619` 直查 SOCIAL_DB）、`routes/social/**`（SIG-23 分支已清掉 `groupRoutes` 的两处）、`apps/bot/src/owner/coldArchive.ts`、`apps/strategy/src/platform/alerts.ts` 等。
- **周期链先干活后排下一拍**：bot 生命周期节拍 `BotOwner.lifecycleTick`（Agents SDK 一次性 schedule 回调）在 `OwnerLifecycleService.tick` 末尾才 `armNextTick`，之前的 `warnIfStorageLarge` / `clearRemovedSkillCopies` / `readBotAccess` 任一抛错，这条链就断，要等所有者下次连上（`connected()`）才续——而生命周期恰恰是为不再连上的所有者（休眠 / 硬删倒计时）准备的。`ArchiveCollector.alarm` 的 `drain()`、`SocialGroup.alarm` 的 `processArchiveWork` / `processMediaWork` 抛错时同样跳过末尾的重挂；DO alarm 抛错会由平台退避重试（见下），但重试用尽后就停了。
- **`ArchiveCollector` 是全局单例 DO**：全部所有者的盘中止损监视、15m 采集、HL 权重账本、常驻 WS 行情流都在 `ARCHIVE_COLLECTOR_NAME = "mainnet"` 一个实例里。

平台与协议事实：

- HL 限额**按 IP**：REST 每分钟合计权重 1200；`allMids` / `l2Book` 权重 2，其余 info 20（`candleSnapshot` 每 60 条另加）；WS 每 IP 最多 10 条连接、1000 个订阅、每分钟 2000 条发送。<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>
- DO alarm：`alarm()` 抛错时平台按指数退避重试，次数有上限；同一时刻每个 DO 只有一个 alarm。<https://developers.cloudflare.com/durable-objects/api/alarms/>
- DO SQLite `transactionSync` 内的写同成同败。<https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/>
- Queues：至少一次投递；`sendBatch` 每批至多 100 条；超过 `max_retries` 进死信队列（如配置）。<https://developers.cloudflare.com/queues/reference/delivery-guarantees/>、<https://developers.cloudflare.com/queues/platform/limits/>、<https://developers.cloudflare.com/queues/configuration/dead-letter-queues/>

## Decision

### 1. `contexts/notifications`（`@sigla/notifications`）是推送域的 Supplier

- **拥有的不变量**：推送种类登记与每种的载荷 schema、种类 → 车道（§4）、订阅与设备上限（`MAX_DEVICES_PER_ACCOUNT` 等）、fills 窗口与通知 TTL、投递状态机（意图受理 → 逐设备占位 → 外部提交 → 回执）、按 locale 渲染推送文案（`.po` 目录随之搬家）。
- **分层**：`domain/`（种类、车道、上限、窗口、文案渲染）、`application/`（受理意图、投递、订阅用例、fills 流处理）、`infrastructure/`（NOTIFICATION_DB 的 D1 仓储、Expo push adapter、HL fills 流解码）。
- **门**：`/contract` = 推送意图信封与各种类载荷 schema（含 `examples`）、两壳用的订阅端点描述符；`/server` = 用例与仓储工厂；`.` = 两壳要的 headless（没有就只导出类型，门恒在）；`/testing` = 内存仓储与假 Expo。
- **关系（写进 `CONTEXT-MAP.md`）**：
  - **bot / strategy / social / users / trade-execution → notifications**：Customer–Supplier，notifications 是 Supplier（Open Host Service + Published Language）。生产方只 import `@sigla/notifications/contract` 组意图；`BotPushIntentSchema` / `StrategyPushIntentSchema` / `DmPushIntent` 搬进 notifications，生产方删除自有定义。
  - **notifications → users**：Conformist，只经 users 的门取 locale / 用户卡，禁止 USER_DB SQL。
  - **notifications ⊥ social / bot / strategy 内部**：推送文案要的会话预览、群名之类经 notifications 定义的端口取，由 `apps/server` 壳用 social 的 `/server` 门实现适配器；notifications 不 import 任何生产方。
- **理由**：载荷形状是投递方渲染与校验的输入，由投递方统一发布才能保证「一个种类一份 schema、一份文案、一个车道」；反过来让 N 个生产方各自定义，消费方就要追着 N 个包改。

### 2. `packages/durable-work`（`@sigla/durable-work`）：事务 outbox 与「先排后干」的唯一实现

落点按 [ADR-0102](./0102-directory-four-buckets-and-slicing-constitution.md) 四桶：跨 ≥ 4 个 context 复用（social、notifications、bot、strategy、trade-execution），无领域不变量，不进客户端 → `packages/`。不进 `shared-kernel`（那是 HL SDK / 协议 VO，会被打进客户端）。只依赖 DO SQLite 的结构类型与 `@sigla/observability` 的 `TraceCarrier` 类型。

**design-it-twice**：

- 版本 A：每个生产方一张专用表 + 专用 due / ack / fail 函数（social 现状：`projection_outbox`、提及、摘要各一套，`outboxBackoffMs` 被互相 import）。类型最贴身，但退避、预算、死信、alarm 合成每份各写一遍，已经出现三份。
- 版本 B：一张通用表 + 类型化的 topic 声明，sink 在 DO 装配时注册。
- **选 B**。接口：

```ts
/** 声明一个 topic：载荷 schema + 可选合并键（同键只留最新一版，用于投影类）。 */
defineOutboxTopic<T>(name: string, schema: ZodType<T>, opts?: { coalesceKey?: (payload: T) => string }): OutboxTopic<T>;

/** 建表迁移片段：各 DO 把它并进自己的 schema 迁移（只增不改）。 */
OUTBOX_SCHEMA_MIGRATION;

/** 同步写一行；调用方必须在变更的同一 transactionSync 里调。入队时存下当前 TraceCarrier。 */
enqueue<T>(sql: SqlStorage, topic: OutboxTopic<T>, payload: T, ctx: { now: number; trace: TraceCarrier | null }): void;

/** alarm 里调：按到期时刻取一批，交给 topic 对应的 sink；成功删行，失败退避，满 maxAttempts 置 dead 并回调 onDead。 */
drainOutbox(deps: { sql: SqlStorage; sinks: SinkRegistry; now: () => number; budget: number; maxAttempts: number; onDead: (row: DeadRow) => void }): Promise<{ delivered: number; nextDueAt: number | null }>;

/** alarm 合成用：最早的下次到期时刻。 */
nextOutboxDueAt(sql: SqlStorage): number | null;

/** Queue sink：按 ≤100 条分批 sendBatch，信封 = { id, topic, payload, trace }。 */
queueSink(queue: Queue): Sink;
```

- **语义**：至少一次。信封 `id` 是 outbox 行 id（UUID），消费方按 `id`（或载荷自带的业务幂等键，如推送的 `intentId`、执行事件的 `(id, version)`）去重。退避 = 指数 + 抖动，上限 10 分钟；`maxAttempts` 默认 12。dead 行留在表里供运营查看，`onDead` 由壳接到 ADR-0317 的上报（只带 topic 与 errorClass，不带载荷）。
- **先排后干**（`beat` 模块）：`runAlarm(storage, { fallbackMs, tasks })` 先把 alarm 设到 `now + fallbackMs`（兜底），再逐个跑 task（每个 task 自己 catch、记 `errorClass`），最后把 alarm 拨到各 task 回报的最早下次时刻。Agents SDK 的 schedule 回调同理：回调第一行先排下一拍。
- **理由**：事务 outbox 是「状态变更与外发同成同败」的标准做法（[ADR-0252](./0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection.md) §13 / ADR-0279 §5 已在 social 验证）；把它做成唯一实现，规则才能机检（§5），新 Worker（execution）不再各写一份。

### 3. 规则：伴随 DO 状态变更的外发一律经 outbox

- 适用：DO → Queue、DO → D1 投影、DO → 别的 DO 的可重建写。生产方是持有该状态的 DO；没有 DO 的 Worker 路由不得直接投伴随状态变更的消息，要么把投递移进持有状态的 DO，要么证明它不伴随状态变更。
- 迁移清单：`StrategyOwner` 策略通知、`BotOwner.PushService`、`SocialInbox` 私信 / 读同步、`NotificationStream` fills 意图、手机待签（`signRequestRoutes.ts:93` 改由持有待签状态的 DO 投）、`ExecutionOwner` 的 `EXECUTION_EVENTS`（SIG-88 实现时直接用）、social 的投影 / 提及 / 摘要 outbox。
- 不适用：
  - `SESSION_EVENTS`（ADR-0325 §4，丢失后果被断言 TTL 封顶）；
  - 不伴随状态变更的工作调度（social 的 R2 媒体回收、归档段封存）——它们是到期表，不是外发，留原样，只改用 `runAlarm` 合成。

### 4. 推送 Queue 按用途分两条车道，各带死信

| 车道 | Queue | 种类 | consumer |
|---|---|---|---|
| `txn` | `sigla-push-txn-<net>`，死信 `sigla-push-txn-dlq-<net>` | `fills`、`bot`（含审批）、`sign`、`strategy`，以及后续交易执行事件派生的推送 | 不设 `max_concurrency`（平台自动扩），`max_retries: 5` |
| `social` | `sigla-push-social-<net>`，死信 `sigla-push-social-dlq-<net>` | `dm`、`dm_request`、`group_mention`、`group_reply`、`group_digest` | 视 D1 写压力设上限，`max_retries: 5` |

- 种类 → 车道由 notifications 的 `pushLaneOf(kind)` 唯一决定；生产方的 outbox sink 按它选 Queue，不自己判断。
- 去掉 `max_concurrency: 1` 的前提是投递在并发下幂等（同一 `intentId` 对同一设备只提交一次 Expo）——由实现票先用并发重复投递测试证明；证不了就保留上限并在票里写明原因。
- 交易执行事件（`EXECUTION_EVENTS`）、会话事件（`SESSION_EVENTS`）本来就是独立 Queue，不并入推送车道。
- **理由**：车道按「延迟敏感度 × 爆发性」分；审批 / 待签 / fills 不能排在群摘要后面。两条比按种类一条一队少运维面，又足以隔离爆发。

### 5. Worker 路由只留装配，机检

`arch:thin-routes` 加 Worker 段，覆盖 `apps/{server,bot,strategy,execution}/src/**`（排除测试、`tests/`、`testing/`）：

- **原始 SQL**：以 `SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|REPLACE` 开头的字符串 / 模板字面量、`.prepare(` 调用、`.sql.exec(` 调用 → 红。SQL 只许住 `contexts/*/src/infrastructure/**` 与 `apps/*/migrations/**`。
- **Queue 直投**：对 `Queue` 绑定调 `.send(` / `.sendBatch(` 只许出现在 `@sigla/durable-work` 的 `queueSink` 与各壳唯一的 `platform/outboxSinks.ts`；消费端的 `message.retry` / `ack` 不受限。
- **棘轮基线**：落闸时把现存违规写进 `scripts/arch-thin-routes.baseline.json`，基线只许减不许增（新增违规即红，删掉违规不更新基线也红，逼着同步收紧）；收尾票删除基线文件与读取逻辑。
- **理由**：「路由只留装配」本身无法机检，但「壳里没有 SQL、不直投 Queue」可以，且正好覆盖本票的两个症状。

### 6. `ArchiveCollector` 不按 coin 分片

- **选项**：(a) 按 coin 哈希分 N 个 DO；(b) 保持单例，拆职责；(c) 保持单例，加容量信号，写明将来拆分的轴。
- **选 (c)**。理由：
  - HL 的 REST 权重与 WS 连接 / 订阅都按出口 IP 计。按 coin 分片会把一本按 IP 记的账拆成 N 本，还得再加一个协调者防超发；同 colo 的分片共享出口 IP，各自的预算之和会超限。
  - `allMids` 一次权重 2 就拿全部币价，盘中检查集中做是最省预算的形状；按 coin 分片会把它乘以 N。
  - WS 行情流每 IP 至多 10 条连接，分片越多越接近上限，单条连接 ~180 个 15m 订阅远低于 1000。
  - 无存量用户，单例 DO 的 CPU 远未到顶；没有测量就分片是猜。
- **做的**：`ArchiveCollector.alarm` 改用 `runAlarm`（§2），一个环节失败不再让整条链停摆；在现有 `collection` 指标里加 `alarmMs`、`watchCount`、`deployedOwners`；README「监控与告警」写明拆分触发线（单次 alarm p95 > 10 秒，或 `watchCount` > 5000）。
- **将来拆的轴**（触发后再立 ADR）：保留一个价格采样与权重账本的单例，把「区间比对 + 唤醒所有者」按所有者哈希分片，由采样单例把一次 `allMids` 广播给各分片。

### 7. mainnet 未绑 SOCIAL_DB / BILLING_DB

不在本 ADR 决定：属于大佬动手清单（建库），见 SIG-83 / SIG-59 一类清单票；本 ADR 只要求 notifications 的仓储与 social 一样，绑定缺失时显式 fail-closed（启动日志 + 503），不静默降级。

## Considered Options

- **outbox 放各 context 自己的 `infrastructure/`**：机制重复三份以上（现状），退避与死信口径各不相同，否决。
- **outbox 放 `packages/shared-kernel`**：shared-kernel 是 HL SDK / 协议 VO，会进客户端 bundle；DO SQLite 机制与它无关，否决。
- **outbox 改用 Cloudflare Workflows 投递**：每条消息一个 Workflow 实例，开销与延迟都高，且仍需与 DO 事务对齐，否决。
- **推送意图 schema 留在生产方**：见 §1 理由，否决。
- **推送按种类一条一队**：9 条队列 + 9 条死信，运维面大，隔离收益与两条车道相近，否决。
- **新写一个独立的 `arch:worker-routes` 脚本**：CI 清单多一项、两份 AST 遍历重复，改为在 `arch:thin-routes` 里加 Worker 段。
- **`ArchiveCollector` 按 coin 分片**：见 §6，否决。

## Consequences

- 新包 `packages/durable-work`、新 context `contexts/notifications`；`apps/server/src/routes/notifications/` 收成装配（Hono 挂载、Queue consumer 入口、DO 类壳）。
- 所有 DO 的 schema 迁移多一张 `outbox` 表（无存量用户，testnet / mainnet DO 可清库重建）。
- 生产方 wrangler 的推送 binding 从一个变两个（`PUSH_TXN_QUEUE` / `PUSH_SOCIAL_QUEUE`），server consumer 从一个变两个；testnet 队列由 agent 用 cf CLI 建，mainnet 队列名进大佬清单。
- `arch:thin-routes` 在落闸到收尾之间带一份只减不增的基线。
- 拆分批次见 SIG-52 子票。
