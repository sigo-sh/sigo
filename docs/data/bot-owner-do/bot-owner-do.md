<!-- 生成文件，勿手改。改语义：docs/data/bot-owner-do/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build bot-owner-do -->
# BotOwner DO 数据字典

> 一个用户一间「Bot 办公室」：他名下的全部 bot、Routine、运行记录、模型凭证、画像，以及 bot 下单要走的审批 / 执行账本 / 审计和交易委托授权，都锁在这一个 Durable Object 的 SQLite 里。
>
> 不管钱：订单 / 仓位 / 成交 / 余额的权威是 Hyperliquid L1，执行账本与审计只记 venue 单号作引用（ADR-0083）。用户身份与会话归 USER_DB（`apps/server`）；线程消息本体在同一 DO 的 Think session 表（`cf_agents_*`，Agents SDK 自建，不在本迁移里）；平台开关 / 配额参数在 KV `BOT_CONFIG`；KEK 在 Secrets Store。

- 引擎：Cloudflare Durable Object SQLite（每所有者一实例）；绑定：BOT_OWNER → BotOwner（apps/bot/wrangler.jsonc）
- 迁移：`contexts/bot/src/infrastructure/sqlite/migrationSets.ts`（runner、outbox/v1、bot/v1、bot/v2、bot/v3、execution_target/v1、model_access/v1、skills/v1、connectors/v1、routines/v1、routines/v2）
- 迁移指纹：`sha256:47e88123eec23e81`（语义层已对齐）
- 通用语言：[contexts/bot/CONTEXT.md](../../../contexts/bot/CONTEXT.md)
- 人读版：[bot-owner-do.html](./bot-owner-do.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 一个所有者一个 DO 实例：DO 名 = USER_DB 的 `user_id`（`getByName(userId)`），所以库里没有 `owner_id` 列，单行表一律 `id INTEGER PRIMARY KEY CHECK (id = 1)`。
- 迁移按命名空间分集（ADR-0327 §4）：`outbox`（表结构归 `@sigla/durable-work`）+ `bot`（表与索引一律 `bot_` 前缀，原单序列 v1–v81 已压成 `bot` v1，SIG-137）。组合根 `apps/bot` 在构造期 `blockConcurrencyWhile` 里依序跑，每版一个 `transactionSync`，版本账是 `schema_migrations(namespace, version)`；只进不退。旧版单序列库（无 `namespace` 列）构造期整库 `deleteAll()` 后从头迁，打 `owner_storage_reset_legacy_schema`（SIG-51 收尾票删除）。
- 大多数时间是服务端生成的定长 ISO 字符串 `YYYY-MM-DDTHH:mm:ss.sssZ`（TEXT，`isoTime`），字典序即时间序；**例外是 INTEGER epoch ms**：`bot_approvals.deadline`、`te_delegations.valid_until` / `request_expires_at` / `submit_retry_at` / `submit_failure_at`、`te_delegation_removal_watch.since`（与 HL 协议 / 签名请求里的毫秒时间直接对齐）。`bot_quota_counters.day` 是 UTC 日 `YYYY-MM-DD`。
- ID 是服务端生成的 UUIDv7（`ids.ts`，时间有序）；例外：`bot_runs.run_id` 由服务端自己提交时可由调用方给定。
- 布尔存 `INTEGER 0/1` 并带 `CHECK (x IN (0,1))`；金融数值（花费、预算）存十进制字符串，累计用 BigNumber（`safeBN`），从不落 REAL。
- `trigger_json` / `snapshot_json` / `hits_json` / `source_urls_json` / `policy_json` 读写都过 zod 或 domain 校验；审批与执行账本的 JSON（意图 / 报价 / 结果 / wire 请求）由写管线规范化后整体存取。DDL 多带 `json_valid` 兜底；闭合枚举读出时滤掉不认识的值（回滚到旧代码也不崩）。
- 事务只走 `storage.transactionSync`（DO 的 `sql.exec` 不能 `BEGIN`）；DO 单线程 + input gate，单条 upsert / 条件 UPDATE 天然原子。状态机表（审批 / 委托 / 执行账本）都用 `WHERE … AND status = <读到的旧值>` 做乐观并发。
- 外键由 DO SQLite 默认强制执行；删 bot 靠 `ON DELETE CASCADE` 一次带走它的全部记录。所有者级的整体删除不逐表删，而是 `storage.deleteAll()`（**硬删**）。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 所有者与凭证 | 这间办公室是谁的、还活着吗、用谁的模型钥匙 | `bot_allowance_buckets` `bot_allowance_claims` `bot_entitlement_snapshot` `bot_owner` `bot_profile_entries` `bot_quota_counters` `bot_routine_allowance_days` `conn_connection_drafts` `conn_connection_secrets` `conn_connector_tool_calls` `conn_drive_files` `conn_drive_picker_sessions` `conn_external_write_executions` `conn_mcp_oauth_clients` `conn_mcp_oauth_pending` `conn_mcp_servers` `conn_mcp_tools` `model_access` `model_credentials` `model_providers` `model_slots` `outbox` `schema_migrations` `skill_blobs` `skill_bot_scopes` `skill_entries` `skill_official_preinstalls` `skill_settings` `skill_thread_refs` `skill_version_files` `skill_versions` `xt_computer_artifacts` `xt_computer_settlements` |
| Bot 与线程 | 有哪些 bot、各自的线程同步到哪了 | `bot_archive_messages` `bot_archive_purges` `bot_bots` `bot_channel_identities` `bot_channel_turns` `bot_channel_updates` `bot_compaction_calls` `bot_compaction_jobs` `bot_compactions` `bot_context_budget` `bot_loaded_tools` `bot_run_labels` `bot_telegram_approval_cards` `bot_telegram_topics` `bot_thread_archive` `bot_thread_fts` `bot_thread_fts_config` `bot_thread_fts_data` `bot_thread_fts_docsize` `bot_thread_fts_idx` `bot_thread_heads` `bot_thread_index` `bot_thread_index_backfill` `bot_thread_overrides` `bot_thread_reactions` `bot_thread_replies` `bot_thread_versions` `bot_ws_tickets` `conn_connection_grants` `conn_connections` |
| Routine 与运行 | bot 什么时候自己动、每次跑了什么、花了多少 | `bot_run_tool_calls` `bot_runs` `routine_condition_states` `routine_routines` `routine_webhook_daily_accepts` `routine_webhook_day_notices` `routine_webhook_dedupe` `routine_webhook_deliveries` `routine_webhook_tokens` |
| 交易写 | bot 想下单时谁批准、发没发出去、留了什么痕 | `bot_approvals` `bot_audit_events` |
| 桌面节点 | 哪些电脑登记成了执行端、谁能连上来、怎么收紧 | `xt_desktop_actions` `xt_desktop_approver_pairings` `xt_desktop_approver_removals` `xt_desktop_approvers` `xt_desktop_commands` `xt_desktop_node_nonces` `xt_desktop_node_tickets` `xt_desktop_nodes` |

## 聚合（DDD）

### Owner

- 根：`bot_owner`；成员表：`bot_owner`
- **所有者**与**所有者状态**。整间 DO 的生死都挂在这一行：非活跃满 180 天、或本人「删除全部 Bot 数据」即**硬删**整库。
- 领域对象：
  - `Owner` — `contexts/bot/src/domain/entities/owner.ts`：`ownerSchedulable` = 活跃才排 schedule
  - `ownerLifecycle` — `contexts/bot/src/domain/calculators/ownerLifecycle.ts`：休眠判定、`purgeAtFrom`、预告 / 硬删时刻、生命周期节拍
  - `OwnerLifecycleService` — `contexts/bot/src/application/OwnerLifecycleService.ts`：停用 / 恢复 / 唤醒 / 节拍编排
  - `OwnerPurge` — `apps/bot/src/owner/ownerPurge.ts`：硬删：删 Think session → 撤 alarm → `deleteAll`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一个 DO 至多一个所有者 | db | `bot_owner.id` CHECK (id = 1) |
| DO 名必须等于所有者 `user_id`，对不上即抛（路由写错） | domain | `ensureOwner`（BotOwner.ts）+ `OwnerRepository.ensure` |
| `user_id` / `master_address` 建行后不再改 | sql | `OwnerRepository.ensure` 的 `ON CONFLICT (id) DO NOTHING`，无其他 UPDATE 路径 |
| 非活跃 ⇔ `purge_at` 有值；回到 active 置 NULL；休眠转停用沿用最初的 `purge_at` | domain | `OwnerLifecycleService.stop` / `activate` / `backfillPurgeAt` |
| 30 天没连上，或无推送订阅且 7 天没连上 ⇒ 休眠；全局暂停期间不判 | domain | `dormancyCheck` + `OwnerLifecycleService.tick` |
| 已停用只能手动恢复；恢复时开着的 Routine 超上限即拒绝、状态不变 | domain | `OwnerLifecycleService.resume` |
| `purge_at` 到点 ⇒ 清空整个 DO 存储（含 alarm），不逐表删 | domain | `purgePhase` + `OwnerPurge.purgeNow`（`storage.deleteAll`） |

生命周期「所有者状态」：活跃 / 已停用 / 休眠 / 已硬删

- 活跃 → 已停用：本人在 Bot 设置里停用（`purge_at` = 现在 + 180 天）
- 活跃 → 休眠：生命周期节拍判休眠（`purge_at` = 现在 + 180 天）
- 休眠 → 活跃：客户端带有效会话连上（`/me` 或 WS）
- 休眠 → 已停用：本人停用，倒计时沿用
- 已停用 → 活跃：本人手动恢复（Routine 数不超上限）
- 已停用 → 已硬删：`purge_at` 到点
- 休眠 → 已硬删：`purge_at` 到点
- 活跃 → 已硬删：本人「删除全部 Bot 数据」（`DELETE /owner/data`）

### ModelCredential

- 根：`model_credentials`；成员表：`model_credentials`、`model_slots`、`model_providers`
- 所有者的 BYOK **模型凭证**（可多份）与引用它们的两个**模型槽**。只收发密文。
- 领域对象：
  - `ModelCredential / SealedApiKey` — `contexts/model-access/src/domain/entities/modelCredential.ts`：可回读的部分不含 key 材料
  - `credentialEnvelope` — `packages/shared-kernel/src/crypto/credentialEnvelope.ts`：两层 AES-GCM 信封，AAD 绑 `user_id`
  - `ModelCredentialService` — `contexts/model-access/src/application/model/ModelCredentialService.ts`：验活后保存、换 key、改槽、惰性重包；第一份切 byok 并填槽，删最后一份清槽回 hosted
  - `modelCatalog` — `contexts/model-access/src/domain/value-objects/model/modelCatalog.ts`：模型白名单

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每个预设服务商至多一份凭证，自定义端点可多份 | db | 部分唯一索引 `bot_model_credentials_one_per_preset` |
| 明文 key 不落库，也不从仓储返回 | domain | `credentialEnvelope`（`openSealedKey` 只在 DO 内存里用）+ `ModelCredentialRepository` 只收密文 |
| provider 与状态是封闭集合 | db | `provider` 外键到 `model_providers`；`status` CHECK |
| 槽里的模型必须在白名单内且 provider 已开放 | domain | `MODEL_CATALOG` / `ENABLED_PROVIDERS`（modelCatalog.ts） |
| 状态只在真的变化时写（系统通知只投一次） | sql | `ModelCredentialRepository.setStatus` 的 `WHERE status <> ?` |
| 换 key 后状态回到 ok，`created_at` 重置为这把 key 的录入时间 | sql | `ModelCredentialRepository.rotate` |
| 槽不指向已删除的凭证 | db | `model_slots.credential_id` 外键；`ModelCredentialService.remove` 删最后一份先清槽，其余被引用的拒删 |
| 两个槽同时存在或同时不存在 | domain | `ModelCredentialService.add` / `remove`，`ModelSlotRepository.set` 总是写两行 |

生命周期「凭证状态」：无凭证 / ok / invalid_key / out_of_credit

- 无凭证 → ok：验活通过后保存
- ok → invalid_key：模型调用归一出 `invalid_key`
- ok → out_of_credit：模型调用归一出 `out_of_credit`
- invalid_key → ok：用户换 key 重新保存
- out_of_credit → ok：用户重新检查或换 key（充值后）
- ok → 无凭证：用户删除凭证（删行）

### ModelAccess

- 根：`model_access`；成员表：`model_access`、`bot_allowance_buckets`、`bot_allowance_claims`、`bot_routine_allowance_days`、`xt_computer_settlements`、`bot_entitlement_snapshot`
- **模型接入**与托管模式的**平台额度**。「模型接入可用」是聊天提交闸、模板实例化、Routine 生效与 harness 模型解析的共同判据：BYOK 看凭证，托管看额度桶可用 > 0（Routine 另看当日上限）。
- 领域对象：
  - `ModelAccessService` — `contexts/model-access/src/application/model/ModelAccessService.ts`：提交闸、托管模型解析（按权益快照的档位 × 用途路由 + 平台 key）、每次调用扣账、每日额度按权益定额
  - `platformAllowance` — `contexts/bot/src/domain/calculators/allowance/platformAllowance.ts`：生效桶、可用余额、FEFO 扣账、已用比例、每日窗口、Routine 日内上限（`isRoutineAllowanceReached`）
  - `AllowanceBucket` — `contexts/bot/src/domain/entities/allowance.ts`：桶的读模型
  - `hostedRoutesOf` — `contexts/model-access/src/domain/value-objects/model/hostedRouting.ts`：档位（standard / premium）× 用途（chat / routine）→ 有序候选；缺省 standard 只有 deepseek-flash、premium 为 v4-pro → flash，KV `hostedModels` 逐格覆盖、非法回落缺省；首选不可用时同次调用故障切换（`failoverLanguageModel`，SIGLA-1950）
  - `StarterAllowanceGrantor` — `contexts/model-access/src/application/model/ModelAccessService.ts`：bot → server 领取 RPC 契约；`starterAllowanceBucket` 据回执建桶

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每所有者至多一行接入方式；没有行即 hosted | db | `model_access.id` CHECK (id = 1) + `ModelAccessRepository.mode` |
| 每日额度一个 UTC 日只建一个桶，金额建桶即定格 | sql | `bucket_id = daily:<day>` 主键 + `ON CONFLICT DO NOTHING` |
| 扣费先到期先扣；所有桶见底后的透支记在最后一个生效桶上（≤ 一次调用的花费） | domain | `deductAllowance` |
| 可用 ≤ 0 ⇒ 不提交、不产生 Run；Run 中途 ⇒ 下一次模型调用前停下 | domain | `ModelAccessService.rejection` / `resolve` + `thinkRuntime.beforeTurn` |
| BYOK 模型调用不扣平台额度；首次调用仍惰性建每日桶（云电脑等平台成本按所有者扣它） | domain | `AccessModel.charge`（byok 为 no-op）+ `ModelAccessService.ensureDailyAllowanceBucket` |
| 金额是十进制串、BigNumber 运算，不落 REAL | domain | `platformAllowance`（safeBN） |
| 每种起步额度每 DO 至多一行；要么已领到要么待重试 | db | `bot_allowance_claims` 主键 kind + CHECK |
| 硬删后重领（server 回的原记录 id ≠ 本 DO 幂等键）⇒ 桶按原到期建、记作已用尽；回执丢失重试（id 相同）⇒ 额度完整 | domain | `starterAllowanceBucket`（created = false） |
| 领取失败 / 判否绝不挡对话，只退避 | domain | `ModelAccessService.attempt` |
| Routine 来源当日花费 ≥ 占比 × 当日生效桶金额合计 ⇒ 当日 Routine 不生效（到点不派活；跑到一半在下一次模型调用前停下）；跨 UTC 日自动恢复 | domain | `isRoutineAllowanceReached` + `ModelAccessService.routineAccess` / `resolve` |
| 「Routine 额度已用完」通知每个 UTC 日至多一条 | sql | `RoutineAllowanceDayRepository.claimPausedNotice`（`paused_notified_at IS NULL` 条件更新） |

### Profile

- 根：`bot_profile_entries`；成员表：`bot_profile_entries`
- 所有者级共享**画像**，在效条目整组注入每个 bot 的 system prompt。bot 写入经 `save_profile_entry` / `retire_profile_entry`：每次都建一张 `persistent_change` 审批，未污染的聊天 Run 里用户亲口说的当场放行（`decided_by = policy`），其余进确认卡（ADR-0242 §13，SIGLA-2022）。
- 领域对象：
  - `ProfileEntry` — `contexts/bot/src/domain/entities/bot.ts`：`PROFILE_MAX_ENTRIES` = 50、`PROFILE_ENTRY_MAX_LENGTH` = 280、`PROFILE_MAX_TOKENS` = 3500、`PROFILE_MAX_INACTIVE_ENTRIES` = 50
  - `ProfileService` — `contexts/bot/src/application/ProfileService.ts`
  - `profileCapacity` — `contexts/bot/src/domain/calculators/profileCapacity.ts`：额度判定与已用 %

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 条目 1–280 个码点 | db | `body` CHECK length + `assertBody`（ProfileRepository.ts，按码点计） |
| 在效条目至多 50 条且正文合计 ≤ 3.5K token（CJK 估算）；写满不淘汰，替换后不超仍可替换；手动写同口径 | domain | `ProfileService` 写前 `profileWriteFits`（profileCapacity.ts） |
| `source = user` ⇒ 来源 bot / Run / 消息全为 NULL；用户改写过的条目归用户、`revision` +1 | db | 表级 CHECK + `ProfileRepository.update` |
| 被替换的条目必已失效（`superseded_by` 非空 ⇒ `inactive_at` 非空） | db | 表级 CHECK |
| 替换 / 退役 / 撤销按版本写：条目已不是当时那一版即拒（`entry_changed`），不覆盖用户的改动 | sql | `ProfileRepository.replace` / `deactivate` / `restore` / `revertReplace` 的 `revision` 条件 |
| 失效条目只留最近 50 条，写入时清理 | sql | `ProfileRepository.pruneInactive` |
| 硬删连失效链一起删，不留墓碑 | sql | `ProfileRepository.remove` 递归 CTE 沿 `superseded_by` |
| bot 写画像都挂一张审批：只有未污染、非端点上下文的聊天 Run 且 `origin = user_stated` 才当场执行，Routine 不挂 | domain | `ApprovalExecutors.requestProfileWrite` + 核心层包 `sources: [user]` |
| 画像永不进策略闸 | domain | 写管线不读 `bot_profile_entries`；`chat.integration.test.ts` 守 |
| 删 bot 不删条目，只断开来源（bot / Run / 消息） | sql | `BotRepository.delete` 同一事务里先置空三个来源列 |

### Bot

- 根：`bot_bots`；成员表：`bot_bots`、`bot_loaded_tools`、`bot_thread_heads`、`bot_thread_versions`、`bot_context_budget`、`bot_compactions`、`bot_compaction_calls`、`bot_thread_archive`、`bot_archive_messages`、`bot_compaction_jobs`、`xt_computer_artifacts`、`bot_thread_replies`、`bot_thread_reactions`、`bot_thread_overrides`
- 一个 **Bot** 及其线程的元数据：配置、线程摘要、已加载的延迟 tool、增量同步版本号。线程消息本体在 Think session 里，不在本迁移。
- 领域对象：
  - `Bot` — `contexts/bot/src/domain/entities/bot.ts`
  - `BotAvatar` — `contexts/bot/src/domain/value-objects/botAvatar.ts`：形状 × 颜色封闭集合，与 DDL CHECK 一一对应
  - `ThreadHead / planThreadSync` — `contexts/bot/src/domain/calculators/threadSync.ts`：版本号 → 增量 / 整线程重拉
  - `threadSummary` — `contexts/bot/src/domain/calculators/threadSummary.ts`：`MESSAGE_PREVIEW_MAX_LENGTH` = 140
  - `CompactionRecord / CompactionModelCall` — `contexts/bot/src/domain/entities/compaction.ts`：压缩记录与摘要请求的花费账
  - `ThreadArchiveState / planArchiveCut` — `contexts/bot/src/domain/calculators/threadArchive.ts`：切点：已结算 Run 边界、不碰在跑行、热尾 ≥ 51 行

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一个 bot 恰一条线程（一个 Think session） | db | `bot_bots.session_name` UNIQUE + `BotRepository.create` 派生 `bot-${botId}` |
| 名字 1–32 字、职能说明 ≤ 4000 字、预览 1–140 字 | db | `bot_bots` 各列 CHECK |
| 头像是封闭集合 | domain | DDL CHECK + `botAvatar.ts` |
| 删 bot ⇒ Routine / Run / 审批 / 执行账本 / bot 级审计 / 已加载集 / 连接授予 / 线程版本全部硬删 | db | 各表 `bot_id` 外键 `ON DELETE CASCADE` |
| 删 bot 同时删其 Think session（线程本体） | domain | BotOwner 删 bot 路径经 SDK 删 session（`BotRepository.delete` 注释） |
| 消息落库只改线程摘要，不动配置时间 `updated_at` | sql | `BotRepository.recordMessage` |
| 已加载集至多 30 个 / 12k token，本 Run 调用过的不淘汰 | domain | `admitLoadedTools`（`domain/tools/loadedToolSet.ts`）算出加入 / 淘汰，`LoadedToolRepository.apply` 同一事务落盘 |
| 线程版本单调递增，重置点不超过当前版本 | db | `bot_thread_heads` CHECK (`reset_version <= version`) + `ThreadVersionRepository.advance` upsert +1 |
| 消息进线程的时刻只在 Think 首次落盘时记，之后不改 | sql | `ThreadVersionRepository.bump` 的 `ON CONFLICT … DO UPDATE SET version` 不碰 `created_at` |
| anchor 六列同空同有 | db | `bot_context_budget` 表级 CHECK |
| anchor 只收 user 来源 Run 的回报，调用失败（无 finish 用量）不更新 | domain | `ThinkAgentRuntime.beforeTurn` 的 `onUsage`（apps/bot thinkRuntime.ts） |
| 一次摘要请求至多对应一条压缩记录；压缩记录引用的请求必须存在 | db | `bot_compactions.call_id` UNIQUE + 外键 |
| 托管压缩扣总额度、照记平台花费，不计入 Routine 日内上限；BYOK 压缩只用用户自己的 key | domain | `ModelAccessService.resolve` / `charge`（用途 `compaction`） |
| 拿到回报的摘要请求一律落花费账（与托管扣账同一段同步代码），不依赖压缩记录 | domain | `CompactionSummaryService.summarize` 的用量回调 |
| 冷归档切点只落在 user 行（Run 边界），不越过在跑 Run 的首行，搬完热尾 ≥ 51 行 | domain | `planArchiveCut` / `furthestArchiveCut` |
| 叶子 / 代数 / 时刻同空同有；失败计数与留痕同空同有 | db | `bot_thread_archive` 表级 CHECK |

### Routine

- 根：`routine_routines`；成员表：`routine_routines`、`routine_condition_states`、`routine_webhook_tokens`、`routine_webhook_deliveries`、`routine_webhook_dedupe`、`routine_webhook_daily_accepts`、`routine_webhook_day_notices`
- bot 的例行工作及其条件的**待命**状态。条件状态是 Routine 的内部状态，触发器一变就整组重建。
- 领域对象：
  - `Routine / RoutineAutoTrade / ConditionState` — `contexts/routines/src/domain/entities/routine.ts`
  - `TriggerSchema` — `contexts/routines/src/domain/value-objects/routine/trigger.ts`：落库前、读出后都过它
  - `RoutineService` — `contexts/routines/src/application/RoutineService.ts`：上限、`rearmAll` / `disarmAll`
  - `WebhookIntakeService` — `contexts/routines/src/application/WebhookIntakeService.ts`：webhook 地址签发 / 撤销、收件判定、串行派活、投递记录（ADR-0305）
  - `pushPolicy` — `contexts/bot/src/domain/calculators/pushPolicy.ts`：冷却与推送判定
  - `routineAutoTradeBudgetOf` — `contexts/trade-execution/src/domain/calculators/write/routineAutoTradeBudget.ts`：已花预算按执行账本现算

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每条 Routine 恰属一个 bot | domain | `routine_routines.bot_id` NOT NULL；跨命名空间不设外键，创建先核 `RoutineHost.botExists`，删 bot 由核心调 `RoutineRepository.removeBot` |
| 库里不存未校验的触发器 / 条件 | domain | `TriggerSchema.parse`（RoutineRepository `create` / `update` / `toRoutine`） |
| 新建条件 Routine 或触发器变化 ⇒ 同一事务里整组重建条件状态（全部待命 + 首检定基线）；只改名字 / 任务不动 | sql | `RoutineRepository.create` / `update` 的 `transactionSync` + `rebuildConditionStates` |
| Routine 重新打开、所有者恢复 / 唤醒 ⇒ 条件回到待命且首检只定基线（期间变化不补报） | sql | `resetRoutineToBaseline` / `resetAllToBaseline`（经 `RoutineService.rearmAll`） |
| 检查成功 ⇒ `last_error` 置 NULL 且连续失败清零；失败只记原因码 +1，不产生 Run | sql | `RoutineRepository.recordCheck` |
| 检查失败原因与连续失败次数的取值范围 | db | `last_error` CHECK、`check_failures` CHECK (>= 0) |
| 自动下单预算与起算时刻同空同有；已花额度不落列 | domain | `toRoutine` / `setAutoTrade` + `routineAutoTradeBudgetOf`（库里无 CHECK） |
| 生效 Routine 数与最小间隔按所有者合计校验 | domain | `RoutineService`（`countEnabled`） |
| 删 Routine ⇒ 条件状态删、Run 保留 | domain | `routine_condition_states` CASCADE（同命名空间）；Run 上的 `routine_id` 置空由宿主端口 `RoutineHost.detachRoutine` 做（`RunRepository.detachRoutine`，原外键 SET NULL 跨命名空间改应用层） |
| 每条 Routine 至多一把没作废的 webhook 令牌 | db | 部分唯一索引 `bot_routine_webhook_tokens_live` |
| 令牌只存哈希，不存原文；触发器改离 webhook 即作废 | domain | `WebhookIntakeService.generateWebhookAddress` / `RoutineService.update`（`WebhookRepository.revokeTokens`） |
| 只有 accepted / queued / duplicate 的来件带 run_id | db | `routine_webhook_deliveries` CHECK |
| 同一 Routine 同一去重键在窗口内只起一个 Run | domain | `WebhookIntakeService.intakeDelivery`（`WebhookRepository.intake` 同步事务内查 / 写 `routine_webhook_dedupe`） |
| 同一 Routine 同一时刻至多一个 webhook Run；其余来件按到达顺序进 FIFO（结局 queued，run_id 入队即定），深度满回 busy | domain | `WebhookIntakeService.intakeDelivery` / `nextWebhookDispatch` / `dispatchWebhookDelivery`（`webhookQueueDecision`，`RunRepository.hasRunningForRoutine`） |
| 待派来件排队超 5 min ⇒ 结局改 stale、run_id 清空、不起 Run；派活时不生效 ⇒ 改 inactive | sql | `WebhookRepository.closePending`（只改仍待派、runs 里没有该 run_id 的行） |
| 每 Routine 每 UTC 日接受量不超过 KV 上限 | domain | `WebhookIntakeService.intakeDelivery`（`acceptedOn` / `countAccepted` 同一事务） |

生命周期「条件待命」：待定基线 / 待命 / 已命中

- 待定基线 → 待命：首次检查只记基线 / 快照，不算命中
- 待命 → 已命中：检查判定成立 → 发起 routine 来源的 Run
- 已命中 → 待命：指标越过回差退回阈值另一侧
- 已命中 → 待定基线：触发器变化重建 / Routine 重开 / 所有者恢复或唤醒
- 待命 → 待定基线：触发器变化重建 / Routine 重开 / 所有者恢复或唤醒

### Run

- 根：`bot_runs`；成员表：`bot_runs`、`bot_run_tool_calls`
- bot 的一次模型运行及其 tool 调用明细；用量页、运行详情、tool 预算与污染判定的原料。
- 领域对象：
  - `Run / RunToolCall / RunHit` — `contexts/bot/src/domain/entities/run.ts`
  - `usageRollup` — `contexts/bot/src/domain/calculators/usage/usageRollup.ts`：按日 × bot 聚合，回看窗口 ≤ 90 天
  - `runSummaries` — `contexts/bot/src/domain/calculators/run/runSummaries.ts`
  - `TaintLedger` — `contexts/bot/src/domain/calculators/taint/taintLedger.ts`：污染账本：tool 事件 / 模型上下文（包装段 ∨ 含污染 Run 的回复）/ Routine 视图 / 归档的来源累计（ADR-0327 §6）

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每个 Run 恰有一个来源；只有 routine 来源可带 `routine_id` | db | `bot_runs` 表级 CHECK (`source = 'routine' OR routine_id IS NULL`) |
| 条件命中明细只属于 routine 来源的 Run | domain | `RunRepository.start` 抛错 |
| 同一 bot 内一个 harness operation 只对应一个 Run | db | 唯一索引 `bot_runs_bot_operation` |
| 只收尾仍在 running 的 Run，重复收尾是 no-op（驱逐恢复会重放） | sql | `RunRepository.finish` 的 `WHERE status = 'running'` |
| 约花费只以十进制字符串累计，不经浮点 | domain | `RunRepository.addUsage`（`DecimalStringSchema` + `safeBN`） |
| tool 明细与 Run 计数一起写，`tool_search` 不计 tool 预算 | sql | `RunRepository.appendToolCall` 的 `transactionSync`（`countsTowardBudget`） |
| 污染标记一旦置位不回落 | sql | `read_untrusted = MAX(read_untrusted, ?)`；来源集合经 `mergeTaintSources` 读-并-写回（`addTaintSources` / `appendToolCall`），只追加 |
| 没有可用模型凭证 ⇒ 不产生任何 Run | domain | 聊天入口 `credentialReject`（apps/bot chatGate.ts，`no_credential`）+ Routine 生效式含凭证可用 |
| 污染来源缺失按污染算；读过 untrusted 的 Run 来源必非空 | db | `bot_runs.taint_sources_json` 的 `NOT NULL DEFAULT '[{"kind":"unattributed","ref":""}]'` 与列级 CHECK（JSON 数组 ∧ `read_untrusted = 0 OR taint_sources_json <> '[]'`） |
| `context_start_tokens` 只写一次 | sql | `RunRepository.setContextStartTokens` 的 `AND context_start_tokens IS NULL` |

生命周期「Run」：running / succeeded / failed / cancelled

- running → succeeded：模型轮次正常结束
- running → failed：凭证失效 / 限流 / 模型错误 / tool 预算超限 / 超时 / 内部错误
- running → cancelled：用户停止或 operation 被撤销

### Approval

- 根：`bot_approvals`；成员表：`bot_approvals`
- 需人审（或由策略闸当场放行）的写意图。与模型轮次解耦：结算不续跑模型，回执追加进线程。
- 领域对象：
  - `Approval / nextApproval / canonicalIntent` — `contexts/bot/src/domain/entities/approval.ts`：状态机唯一推进点；TTL 常量
  - `ApprovalService` — `contexts/bot/src/application/approval/ApprovalService.ts`：建卡、批准执行、过期、回执锚点
  - `approvalReceipts` — `contexts/bot/src/domain/calculators/approvalReceipts.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一 bot 同一意图同时只挂一张待确认卡 | db | 部分唯一索引 `bot_approvals_one_pending_intent` |
| 状态只按 `nextApproval` 推进，并以读到的旧状态做乐观并发 | sql | `ApprovalRepository.transition` 的 `WHERE approval_id = ? AND status = ?` |
| `resolved_at` 有值 ⇔ 已结算（executed / failed / denied / expired） | db | `bot_approvals` 表级 CHECK |
| 过了 `deadline` 的批准不放行；approved 卡在执行中到点收成 failed、不重跑 | domain | `nextApproval` |
| 截止时间：持久变更 24 h；venue 写聊天 5 min / Routine 30 min | domain | `PERSISTENT_CHANGE_APPROVAL_TTL_MS` / `VENUE_WRITE_APPROVAL_TTL_MS` |
| 批准后执行的就是已存的意图快照；交易写执行前按现价重报、重过策略闸 | domain | ApprovalService + `HlWritePipeline` |
| 报价快照不进意图哈希 | domain | `canonicalIntent` 只取 bot / kind / action / intent |
| `decided_by` 取会话签发端，不信客户端自报 | domain | `ApprovalClient`（approval.ts）+ DDL CHECK |

生命周期「审批」：pending / approved / executed / failed / denied / expired

- pending → approved：用户在 deadline 前批准，或闸内自动档由 `policy` 当场放行
- pending → denied：用户拒绝
- pending → expired：到 deadline
- approved → executed：执行完成
- approved → failed：执行失败，或卡在执行中（被驱逐）到 deadline

### AuditLog（辅助）

- 根：`bot_audit_events`；成员表：`bot_audit_events`
- 写管线与策略变化的只追加**审计事件**流水。账本管幂等，审计管留痕。
- 领域对象：
  - `AuditEvent / AUDIT_STAGES` — `contexts/bot/src/domain/entities/auditEvent.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 只追加，不改不删 | sql | `AuditEventRepository` 只有 `append`；只随 bot 级联或硬删消失 |
| `bot_id` 为 NULL ⇔ 所有者级事件（kill switch / 策略变化） | domain | `AuditEventRepository.append` 调用方（TradingPolicyService / HlWritePipeline） |

### Quota（辅助）

- 根：`bot_quota_counters`；成员表：`bot_quota_counters`
- 平台成本**配额**的每日计数器。
- 领域对象：
  - `botConfig` — `contexts/bot/src/domain/value-objects/botConfig.ts`：配额上限与冷却来自 KV `BOT_CONFIG`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 判定与计数不可分（不会超发） | sql | `QuotaCounterRepository.incrementIfBelow` 单条 upsert `WHERE count < ?` |
| 按所有者 × UTC 日 × 种类计，不按 bot 分摊 | db | PK (`day`, `kind`)，DO 本身即所有者 |

### WsTicket（辅助）

- 根：`bot_ws_tickets`；成员表：`bot_ws_tickets`
- WebSocket 升级用的一次性短命凭证。
- 领域对象：
  - `WsTicketRepository` — `contexts/bot/src/infrastructure/sqlite/repositories/WsTicketRepository.ts`：`WS_TICKET_MAX_TTL_MS` = 60 s

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 原文不落库，只存 SHA-256 | domain | `WsTicketRepository.issue` |
| 一次性：并发两次升级也只有一次拿到 | sql | `consumeWithSession` 单条 `DELETE … RETURNING` |
| 寿命 ≤ 60 s | domain | `WS_TICKET_MAX_TTL_MS`（`issue` 抛 RangeError） |

### SchemaMigrations（辅助）

- 根：`schema_migrations`；成员表：`schema_migrations`
- 按命名空间的迁移 runner 的版本记录。
- 领域对象：
  - `migrateNamespaces` — `packages/do-sqlite/src/migrate.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 各集版本 1..n 连续、命名空间不重复、只建本前缀的表 / 索引 / 触发器，违反构造期即炸 | domain | `assertSets`（packages/do-sqlite/src/migrate.ts） |
| 每版 DDL 与版本行同一事务，失败整版回滚、本次不服务 | sql | `migrateNamespaces` 的 `transactionSync` |

### ThreadRecallIndex（辅助）

- 根：`bot_thread_index`；成员表：`bot_thread_index`、`bot_thread_fts`、`bot_thread_fts_config`、`bot_thread_fts_data`、`bot_thread_fts_docsize`、`bot_thread_fts_idx`、`bot_run_labels`、`bot_thread_index_backfill`
- **线程回读**的存储层：Think 线程原文的可重建投影（原文永久保留在 Think，索引丢了可以从对账重建）。不是金融状态，不进模型输入，只供 `thread_search`（SIGLA-2020）查候选。
- 领域对象：
  - `threadRecall` — `contexts/bot/src/domain/calculators/recall/threadRecall.ts`：`segmentForRecall` / `recallMatchQuery` / `recallTextOf` / `runLabelsOf` / `toolInputsOf`
  - `ThreadIndexer` — `apps/bot/src/owner/threadIndex.ts`：Run 收尾写、回读前对账（`content_hash`）、后台回填

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 只索引用户原话与助手正文；Routine 输入、tool 输出、推理不进 FTS | domain | `recallTextOf` + `ThreadIndexer.index`（Routine 来源 Run 的首消息置 null） |
| 映射行没了 FTS 行也没了（contentless 表无法按内容找回） | db | 触发器 `bot_thread_index_purge` 删 rowid 区间 `[rid × 16, rid × 16 + 15]`（含删 bot 的外键级联）；`ThreadIndexRepository.deleteFts` 同一区间 |
| 一条消息至多一行映射 | db | `bot_thread_index` UNIQUE (bot_id, message_id) |
| 搬家后仍命中 | sql | 映射不记 session；`messagesNeedingIndex` / `storedMessages` 同时扫热尾与 `::archive` |
| Run 标签只取 tool 入参与写回执 | domain | `toolInputsOf`（不碰 output）+ `BotOwner.labelRunFromReceipt` |

### DesktopNode

- 根：`xt_desktop_nodes`；成员表：`xt_desktop_nodes`、`xt_desktop_node_nonces`、`xt_desktop_node_tickets`、`xt_desktop_actions`、`xt_desktop_approvers`、`xt_desktop_approver_removals`、`xt_desktop_approver_pairings`、`xt_desktop_commands`
- **桌面节点**：登记成执行端的电脑、它换 ticket 用过的 nonce 与一次性升级票。接入只能在电脑上发起，收紧任一端当场生效。 动作下发另落**执行账本**（`xt_desktop_actions`）：断线不重发、结果补交，节点移除时在途行落 `unresolved`。 审批手机：DO 只记**归属**（哪条手机会话钉的）、**欠删**与**扫码请求结论**，公钥权威在电脑 main。 后台命令另落**镜像**（`xt_desktop_commands`）：只存摘要与状态、不存输出，终态只记一次，据此唤起启动它的 bot。
- 领域对象：
  - `DesktopNode` — `contexts/execution-target/src/domain/entities/desktopNode.ts`：状态、候选判定、`uniqueDesktopNodeName`
  - `DesktopNodeService` — `contexts/execution-target/src/application/desktop/DesktopNodeService.ts`：接入 / 换 ticket / 握手 / 收紧 / 下发前复验 / 5 分钟巡检
  - `DesktopNodeRepository` — `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts`
  - `DesktopActionService` — `contexts/execution-target/src/application/desktop/DesktopActionService.ts`：选电脑 / 能力与并发闸 / 结构化动作与 actionHash / 落账 / 等确认与结果 / 结算
  - `DesktopApproverRepository` — `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopApproverRepository.ts`
  - `DesktopCommandRepository` — `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopCommandRepository.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 节点名所有者内唯一（不分大小写） | db | `xt_desktop_nodes_name` UNIQUE (lower(name)) + `uniqueDesktopNodeName` |
| 接入码一次性、60 s 过期 | sql | `DesktopNodeRepository.claim` 单条 `UPDATE … WHERE enrollment_code_hash = ? AND status = 'enrolling' AND enrollment_expires_at > ?` 并清空接入码 |
| 同一 nonce 只能用一次 | db | `xt_desktop_node_nonces` PRIMARY KEY (node_id, nonce)，`useNonce` 的 `ON CONFLICT DO NOTHING` |
| 节点 ticket 一次性、≤ 60 s、绑定节点 | sql | `consumeTicket` 单条 `DELETE … RETURNING` + `DesktopNodeService.admit` |
| 签名时间 ±60 s、先验签后记 nonce | domain | `DesktopNodeService.issueTicket` |
| 台数 ≤ KV `maxNodesPerOwner`（缺省 10，未认领的接入行也算） | domain | `DesktopNodeService.enroll` |
| 父会话结束 = 移除节点 | domain | `DesktopNodeService.issueTicket` / `dispatch` / `sweep` |
| 远程只能收紧：远程关把镜像开关置关；只有节点自己上报的镜像能把它打开 | domain | `DesktopNodeRepository.disableRemotely`；`DesktopNodeService.frame` 只收已通过握手的连接上的镜像 |
| 下发前先落账（`dispatched`），结果只结一次（`settled`，重复补交不重结） | sql | `DesktopActionRepository.dispatch` / `settle`（`WHERE state = 'dispatched'`） |
| 每台在途前台调用 ≤ 2（KV `nodeConcurrency` 可调），并发闸与落账在同一同步块里判 | domain | `DesktopActionService.dispatchAction` 的 `countInFlight` + `dispatch` |
| 节点移除 / 父会话结束 ⇒ 在途行落 `unresolved`，挂着的调用当场回 `desktop_stopped` | domain | `DesktopActionService.nodeRemoved`（`DesktopNodeService.remove` 回调） |
| 只有手机会话能钉审批手机；DO 只转发，不知道 `k`、伪造不了 `mac` | domain | `DesktopNodeService.pairApprover`（`client = mobile`）+ 执行器 `verifyDesktopApproverPairingMac` |
| 扫码结论只写一次、只认目标电脑 | sql | `settlePairing` 的 `WHERE pairing_id = ? AND node_id = ? AND status = 'pending'` |
| 手机会话结束 / 远程删除 → 每台电脑删公钥（离线的上线补） | domain | `DesktopNodeService.sweepApprovers` / `removeApprover` / `reconcileApprovers` |
| 同一条后台命令的终态只记一次、只唤起一次 | sql | `DesktopCommandRepository.finish` 单条 `UPDATE … WHERE finished_at IS NULL RETURNING` |
| `killed` ⇔ 有回收原因；`running` ⇔ 没有结束时刻 | db | `xt_desktop_commands` 两条 CHECK |

生命周期「节点状态」：enrolling / active / revoked

- enrolling → active：执行器带接入码与公钥 claim
- active → revoked：移除（任一端）/ 父会话结束；随即 4005 断开并删行
- enrolling → revoked：移除；过期未认领的由 deleteExpired 直接删

### Connection

- 根：`conn_connections`；成员表：`conn_connections`、`conn_connection_grants`、`conn_connection_secrets`、`conn_connection_drafts`、`conn_mcp_oauth_clients`、`conn_drive_files`、`conn_drive_picker_sessions`、`conn_mcp_servers`、`conn_mcp_tools`、`conn_mcp_oauth_pending`
- 所有者的**连接**与按 bot 的**授予**：决定每个 bot 能看到哪些 connector tool、看到到哪一级（ADR-0290 §3 / ADR-0295）。取代 `bot_bots.enabled_venues`。
- 领域对象：
  - `Connection / ConnectionGrant / GrantLevel` — `contexts/connectors/src/domain/connections/connection.ts`：`initialGrantsForNewBot`、`isGrantUpgrade`
  - `connectorGrantsOf` — `contexts/connectors/src/domain/connections/connectorGrants.ts`：授予 → connector 级的门（最高级 + 别名）
  - `ConnectionDraft / ConnectionDraftView` — `contexts/connectors/src/domain/connections/connectionDraft.ts`：`effectiveDraftStatus`（读时判过期）

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 别名 `[a-z0-9-]{1,32}` 且同 connector 内唯一 | db | `conn_connections.alias` CHECK + UNIQUE (connector_id, alias) |
| 授予只存 read / write，off = 没有行 | db | `conn_connection_grants.level` CHECK + `ConnectionRepository.setGrants` 设 off 即删行 |
| 删 bot / 删连接 ⇒ 其授予一起删 | db | `conn_connection_grants` 两个外键 `ON DELETE CASCADE` |
| 授予下调即刻移出已加载集里超出新级别的 tool | domain | `BotOwner.setConnectionGrant` → `registry.ungrantedTools` + `unloadUngrantedTools`（审计 `tool_unloaded`，reason `grant_reduced`） |
| 同一 connector 内外部账号主体唯一：同一账号再授权写回同一连接 | db | 部分唯一索引 `conn_connections_external_subject` + `ConnectionAuthorizationService.complete` 先 `findBySubject` |
| 凭据刷新落库比对代际，不覆盖别人先落的新 token | sql | `ConnectionSecretRepository.put` 的 `WHERE generation = ?` + `RETURNING` |
| 同一连接同一时刻至多一个刷新在跑（single-flight） | domain | `ConnectionCredentialStore.refreshOnce`（DO 内存 Map） |
| 草稿只能被消费一次，且 nonce 对得上、未过期 | domain | `ConnectionDraftRepository.consume`（`transactionSync` 内判 + 清 verifier） |
| 没有凭据的连接不会是 active：密封在落库前做完，连接 / 凭据 / 授予 / 草稿结论同一同步段提交 | domain | `ConnectionAuthorizationService.complete` |
| 疑似动钱的 tool 级别只能是 send | db | `conn_mcp_tools` CHECK (level = 'send' OR money_locked = 0) |
| 超大的 tool 不能启用 | db | `conn_mcp_tools` CHECK (enabled = 0 OR oversized = 0) |
| 保存 / 重新冻结时 server 的清单须与所有者复核的那份一致 | domain | `CustomMcpService.save` / `refreeze` 比对 `customMcpSnapshotHash` |
| 自加 server 数不超过权益 `bot.custom_mcp_servers.max`，超出的停用不删 | domain | `CustomMcpService.planLimited` / `planLimitedServers` |

### ExternalWriteExecution

- 根：`conn_external_write_executions`；成员表：`conn_external_write_executions`
- **对外写执行账本**：保证一张对外写审批至多被尝试一次、发出后永不重发。
- 领域对象：
  - `ExternalWriteExecution` — `contexts/connectors/src/domain/entities/externalWriteExecution.ts`
  - `ExternalWriteService` — `contexts/connectors/src/application/connectors/externalWrites.ts`：批准时重跑闸 → 登记 → 置 submitted → 发请求 → settled / unresolved；驱逐后收口

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一张审批至多一次尝试 | db | 主键 `approval_id` + `register` 的 `ON CONFLICT DO NOTHING` |
| `submitted` 在发请求前一刻置位，之后只收口为 settled / unresolved、永不重发 | domain | `nextExecution` + `ExternalWriteService.execute` / `recover` |
| 有结论才有 `outcome_json` | db | 表级 CHECK `(outcome_json IS NULL) = (status IN ('pending','submitted'))` |

生命周期「执行尝试」：pending / submitted / settled / unresolved

- pending → submitted：重核前置通过、发请求前一刻
- pending → settled：确定没发出（前置不满足 / connector 不可用 / 驱逐时还没发）
- submitted → settled：对方回 2xx（生效）或 4xx / 限速 / 401（确定没生效）
- submitted → unresolved：5xx / 网络错误 / 驱逐打断（结果不明，不重发）

### ConnectorContent（辅助）

- 根：`conn_connector_tool_calls`；成员表：`conn_connector_tool_calls`
- **connector 内容留存**：线程里 connector 正文只是缓存，到期 / 断开换占位；同一张表兼做每日调用上限的计数。
- 领域对象：
  - `contentRetention` — `contexts/connectors/src/domain/connectors/contentRetention.ts`：按 tool 契约逐字段换占位（(a) 留、(b)(c) 换）
  - `ConnectorContentRetention` — `apps/bot/src/owner/connectorRetention.ts`：日常节拍推进水位、断开后当场处理；经 Think `updateMessage` 改写热尾与归档

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 换过占位的行必有清除原因 | db | 表级 CHECK `cleared_at IS NULL OR clear IS NOT NULL` |
| 断开连接与标待清在同一事务 | sql | `ConnectionRepository.disconnect` 的 `transactionSync` |
| 留存天数只许调短（≤ 30） | domain | `connectorContentTtlMs` |

生命周期「调用的内容」：recorded / expired / disconnected / cleared

- recorded → expired：日常节拍：called_at 早于留存期
- recorded → disconnected：断开连接（同一事务）
- expired → cleared：tool part 与审批换占位
- disconnected → cleared：断开后当场 / 下一拍换占位

### Skill

- 根：`skill_entries`；成员表：`skill_entries`、`skill_versions`、`skill_version_files`、`skill_blobs`、`skill_bot_scopes`、`skill_thread_refs`、`skill_official_preinstalls`、`skill_settings`
- 所有者库里按需读的纯文字方法（ADR-0307）。所有者在编辑器里新建 / 编辑经**单一写入口**出不可变版本；启用的 skill 以 name + 目录描述进 system prompt 的目录段，模型判断适用时 `read_skill` 读当前版本正文。skill 永不授予能力。
- 领域对象：
  - `skillRules` — `contexts/skills/src/domain/skills/skillRules.ts`：name 规则、字段上限、文本卫生（两壳与 DO 共用）
  - `skillContent` — `contexts/skills/src/domain/skills/content/skillContent.ts`：规范化渲染 + SHA-256（`content_hash`）
  - `skillCatalog` — `contexts/skills/src/domain/skills/skillCatalog.ts`：目录行（200 字符截断、name 字典序）
  - `SkillService` — `contexts/skills/src/application/skills/SkillService.ts`
  - `SkillRepository` — `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts`
  - `officialSkills` — `contexts/skills/src/domain/skills/official/officialSkills.ts`：官方 skill 目录（代码常量，`key + version` 只追加）、官方条目 id `official-<key>`、预置 key、复制为我的默认 name（SIGLA-2494）

| 不变量 | 保证方 | 位置 |
|---|---|---|
| name 库内唯一、不分大小写 | db | `skill_entries.name` UNIQUE COLLATE NOCASE + `SkillRepository.nameTaken` |
| 版本不可变、版本号单调递增；`content_hash` 与当前版本相同不出新版本 | sql | `SkillRepository.writeVersion`（只 INSERT 版本行） |
| 编辑带 `baseVersion`，不等于当前版本即拒（`skill_changed`），不自动合并 | sql | `SkillRepository.writeVersion` 同一事务里先比对 |
| 写入一个事务：baseVersion → 配额 → blob → 版本 + 清单 → 当前版本 | sql | `SkillRepository.writeVersion` 的 `transactionSync` |
| 所有者 skill ≤ 100 份、当前内容合计 ≤ 5,000,000 字符；超额拒写不淘汰 | sql | `SkillRepository.quotaRejection`（`SKILL_COUNT_LIMIT` / `SKILL_CONTENT_CHARS_LIMIT`） |
| 字段规则（name 形状、上限、UTF-8 / NFC / LF / 拒 NUL）服务端为准 | domain | `validateSkillDraft`（SkillService.save 落库前复验）+ 版本表 CHECK |
| 内容变化只在版本表；启停写所有者级审计 `skill_state_changed` | sql | `SkillRepository.setEnabled` |
| `read_skill` 每 Run ≤ 6 次（KV 可调）、不占 12 次 tool 预算；只在目录非空时可见 | domain | `RunToolGate`（`@sigla/agent-harness`） + 注册表 `requiresSkills` |
| 级联撤销一个事务落地：重解与预览不同即拒；根停用、后代出 `cascade_revoke` 版本（信任与派生自复制目标）或停用；一条所有者级 `skill_revoked` 审计；任一步失败整批回滚（ADR-0307 §7.4，SIGLA-2491） | sql | `SkillRepository.revoke` / `hardDelete({ cascade })`（求解 `solveSkillRevocation`） |

### Channel

- 根：`bot_channel_identities`；成员表：`bot_channel_identities`、`bot_telegram_topics`、`bot_channel_turns`、`bot_channel_updates`、`bot_telegram_approval_cards`
- **Channel**（入口）与 **Channel 身份**（见 `contexts/bot/CONTEXT.md`）：外部账号如何证明是所有者本人、哪个 topic 对应哪个 bot、哪些用户消息是从 Telegram 进来的。
- 领域对象：
  - `parseTelegramInbound` — `contexts/bot/src/domain/channel/telegramInbound.ts`：入站解析：私聊里真人亲手打的文本 / 忽略
  - `parseTelegramBlocked` — `contexts/bot/src/domain/channel/telegramMemberUpdate.ts`：`my_chat_member` 变 kicked = 所有者拉黑了平台 bot
  - `telegramApprovalTier` — `contexts/bot/src/domain/channel/telegramApproval.ts`：能力分档、`callback_data` 审批引用、5 分钟窗口、卡片摘要与结论
  - `ChannelRepository` — `contexts/bot/src/infrastructure/sqlite/repositories/channel/ChannelRepository.ts`
  - `OwnerChannel` — `apps/bot/src/owner/ownerChannel.ts`：绑定开通（1:1）、入站提交与去重、收尾回发、拉黑停用、解绑；Telegram 审批卡与按钮结算（SIGLA-2471）
  - `TelegramIdentity` — `apps/bot/src/channel/TelegramIdentity.ts`：以身份为名的反查索引 DO（另一存储），兼入站闸门：每分钟限流、未绑定话术每小时一次

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每种 Channel 一个所有者至多一个身份 | db | `bot_channel_identities` PRIMARY KEY (channel) |
| 一个 bot 至多一个 topic，一个 topic 至多对应一个 bot | db | `bot_telegram_topics` PRIMARY KEY (bot_id) + UNIQUE (message_thread_id) |
| 入站文本的 `from.id` 必须等于本表记的身份，且该 chat 上有活着的 `telegram` 连接，否则不进线程 | domain | `OwnerChannel.receive` |
| 一个 Telegram 账号至多绑一个所有者 | external | `TelegramIdentity.claim`（按名唯一的 DO；已被占 → 不写本表） |
| 一个 Telegram 账号只绑一个所有者：索引指向别的所有者且它的所有者 DO 仍持有 → 拒绝绑定 | domain | `OwnerChannel.accountFree` / `OwnerConnectors.completeTelegramLink` / `confirm` |
| 同一 `update_id` 24 h 内只处理一次 | db | `bot_channel_updates` PRIMARY KEY (channel, update_id) |
| 身份停用（`suspended_at` 非空）时入站不进线程、收尾不回发 | domain | `OwnerChannel.receive` / `runSettled` |
| Telegram 按钮只结算本所有者发到 Telegram、分档为 inline、仍待定且出卡未满 5 分钟的审批；资金写与持久变更永不出按钮 | domain | `OwnerChannel.settleApproval` + `telegramApprovalTier` |

### Outbox（辅助）

- 根：`outbox`；成员表：`outbox`
- 所有者 DO 推送的事务 outbox：意图与计配额同成同败，至少一次投递。不是业务实体，机制由 `@sigla/durable-work` 唯一实现。
- 领域对象：
  - `enqueue / drainOutbox / nextOutboxDueAt` — `packages/durable-work/src/outbox.ts`：入表、投递与退避、下次到期
  - `PushOutbox` — `apps/bot/src/owner/pushOutbox.ts`：入表后挂投递节拍；节拍回调先排兜底再投、再拨到下一行
  - `BOT_PUSH_TOPIC / botOutboxSinks` — `apps/bot/src/platform/outboxSinks.ts`：topic 声明与按车道选 Queue 的 sink

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 推送意图与计每日配额同成同败 | sql | `PushService` 里 `quota.incrementIfBelow` 与 `enqueue` 在同一同步段（无 await，DO 写合并） |
| 同 topic 同合并键的活行至多一条 | db | 部分唯一索引 `outbox_coalesce`（`coalesce_key IS NOT NULL AND dead_at IS NULL`） |
| 满 maxAttempts 次失败置 dead，onDead 只回调一次 | sql | `drainOutbox` 只取 `dead_at IS NULL` 的行 |
| 载荷入表前过 topic schema | domain | `enqueue` 里 `topic.schema.parse` |

### ArchivePurgeBacklog（辅助）

- 根：`bot_archive_purges`；成员表：`bot_archive_purges`
- 删 bot 后 R2 归档删除失败的重试待办（ADR-0328 §3），不属于任何 bot 聚合（bot 已删）。
- 领域对象：
  - `ColdArchive.destroy / retryPendingPurges` — `apps/bot/src/owner/coldArchive.ts`：删 bot 时删 R2 前缀，失败记待办、节拍重试

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一个已删 bot 至多一条待办 | db | `bot_archive_purges` 主键 `bot_id` + `recordPurgePending` UPSERT |

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `bot_allowance_buckets` — 额度桶

托管模式下的**模型额度**，按**额度桶**存：每日额度（当个 UTC 日，DO 首次用到当日时惰性建）、起步额度（SIGLA-1947）。每次模型调用结束按 usage × 白名单静态价**先到期先扣**（FEFO）；可用 ≤ 0 时聊天提交前即拒 `allowance_exhausted`、Run 中途在下一次模型调用前停下（ADR-0239 §4）。

聚合：ModelAccess · 主键：(bucket_id) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bucket_id` | TEXT | PK | 每日额度 = `daily:YYYY-MM-DD`（按 UTC 日派生，惰性建桶靠主键去重） | bot/1 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('daily','starter')) | **额度桶**种类：`daily` / `starter` | bot/1 |
| `amount_usd` | TEXT | NOT NULL | 金额（USD 十进制串；每日额度在建桶那一刻按 KV / 权益定格） | bot/1 |
| `used_usd` | TEXT | NOT NULL · DEFAULT '0' | 已用（USD 十进制串，BigNumber 累加）；末次调用可透支到超过金额 | bot/1 |
| `starts_at` | TEXT | NOT NULL | 生效时刻（含） | bot/1 |
| `expires_at` | TEXT | NOT NULL | 到期时刻（不含）；每日额度 = 次日 UTC 0 点 = 重置时刻 | bot/1 |
| `source_ref` | TEXT |  | 来源引用：每日额度 = UTC 日；起步额度 = BILLING_DB 发放记录 | bot/1 |
| `created_at` | TEXT | NOT NULL | 建桶时间 | bot/1 |

表级 CHECK：`starts_at < expires_at`

索引：
- bot_allowance_buckets_expires (expires_at)

### `bot_allowance_claims` — 起步额度领取

本 DO 对每种**起步额度**发放的领取状态与幂等键（SIGLA-1947）：已领到 = 记下 BILLING_DB 回执的 `grant_id` 与到期（据它建过 `starter` 桶，之后不再领）；没领到 = 下一次允许调领取 RPC 的时刻（server 不可达退避 1 分钟；入金加赠判「否」节流 10 分钟）。

聚合：ModelAccess · 主键：(kind) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `kind` | TEXT | PK · CHECK(kind IN ('starter','starter_deposit_bonus')) | `starter` / `starter_deposit_bonus`（= BILLING_DB `allowance_grants.kind`） | bot/1 |
| `request_id` | TEXT | NOT NULL | 本 DO 为这次领取生成的 ULID，作 BILLING_DB `allowance_grants.grant_id` 的幂等键：回执丢了带同一个 id 重试仍认作本次发放；硬删后的新 DO 生成新 id，对不上即判为重领 | bot/1 |
| `grant_id` | TEXT |  | 领到的发放记录 id；NULL = 还没领到 | bot/1 |
| `expires_at` | TEXT |  | 领到的那笔的到期（窗口判据：starter 过期后不再问加赠）；与 grant_id 同生同死 | bot/1 |
| `next_attempt_at` | TEXT |  | 没领到时下一次可重试的时刻；领到后为 NULL | bot/1 |
| `updated_at` | TEXT | NOT NULL | 最后一次改动时间 | bot/1 |

表级 CHECK：`(grant_id IS NULL) = (expires_at IS NULL)`；`(grant_id IS NULL) <> (next_attempt_at IS NULL)`

### `bot_approvals` — 审批

一行一个**审批**：交易写（`venue_write`）、持久变更（`persistent_change`，原「提案」：写画像 / 建 Routine）或云电脑副作用（`computer_effect`，留位）。存的是**规范化后的意图快照**，确认卡按它渲染、批准后执行的也是它；同一意图同时只挂一张待确认卡。结算后行保留，作为线程里的回执来源。 策略部署来源的写（strategy 的实盘部署经本管线下单，SIGLA-2041）没有 bot、由闸内放行（`decided_by = policy`），不会出现待确认卡。

聚合：Approval · 主键：(approval_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `approval_id` | TEXT | PK | 审批 ID（UUIDv7）；venue 写的 HL cloid 由它派生 | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE | 提出它的 bot；删 bot 级联删。策略部署来源的写为 NULL，改记 `source_deployment_id` | bot/1 |
| `source_deployment_id` | TEXT |  | 策略部署来源（SIGLA-2041）时发起这笔写的 strategy 实盘部署 id；bot 来源为 NULL。与 `bot_id` 至少有一个（表级 CHECK） | bot/1 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('venue_write', 'persistent_change', 'computer_effect', 'external_write')) | 审批种类，与写 tool 的 `effect` 同名：venue_write / persistent_change / computer_effect / external_write（对外写，v55 起，SIGLA-2394） | bot/1 |
| `action` | TEXT | NOT NULL | 提出它的写 tool 名（如 `hl__place_order` / `propose_routine`），批准后执行表按它分派 | bot/1 |
| `intent_hash` | TEXT | NOT NULL | `canonicalIntent`（bot + kind + action + 意图，键排序）的 SHA-256 hex；参数一变即新意图 | bot/1 |
| `intent_json` | TEXT | NOT NULL · CHECK(json_valid(intent_json)) | 规范化意图快照；建卡后只在「带修改批准」（SIGLA-1841）时换成实际执行的那份，回执与审批台账块都读它（不读 tool part，ADR-0242 不变量 10） | bot/1 |
| `preview_json` | TEXT | CHECK(preview_json IS NULL OR json_valid(preview_json)) | venue 写建卡那一刻的报价快照（预估成交价 / 数量 / notional），只给确认卡看、不进 `intent_hash`；持久变更为 NULL | bot/1 |
| `source_run_id` | TEXT | FK→bot_runs.run_id ON DELETE SET NULL | 提出它的 Run；补不出 Run 或该 Run 已被删时为 NULL | bot/1 |
| `source_tool_call_id` | TEXT | NOT NULL | 模型侧的 tool 调用 ID（harness `toolCallId`），不是 `bot_run_tool_calls.seq`；策略部署来源（SIGLA-2041）记幂等键（命名空间 + K 线 + 序号），与 `source_deployment_id` 一起由 `bot_approvals_strategy_write` 保证唯一，重发同一笔读回原审批 | bot/1 |
| `reason_codes_json` | TEXT | NOT NULL · CHECK(json_valid(reason_codes_json) AND json_type(reason_codes_json) = 'array') | 为什么要人确认的闸理由码数组（闭合集 `APPROVAL_REASON_CODES`，读出滤掉不认识的）；策略放行的为空数组也合法 | bot/1 |
| `deadline` | INTEGER | NOT NULL | 过期时刻，**INTEGER epoch ms**：持久变更 +24 h；venue 写聊天来源 +5 min、Routine 来源 +30 min | bot/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending', 'approved', 'executed', 'failed', 'denied', 'expired')) | 审批状态，只由 `nextApproval` 推进 | bot/1 |
| `result_json` | TEXT | CHECK(result_json IS NULL OR json_valid(result_json)) | 执行结果（executed / failed 才有），模型与回执卡读同一份；其余状态为 NULL | bot/1 |
| `decided_by` | TEXT | CHECK(decided_by IN ('mobile', 'web', 'desktop', 'telegram', 'policy')) | 谁放行 / 拒绝：会话签发端（mobile / web / desktop，不信客户端自报）、`telegram`（Telegram 审批卡上的按钮，只放行一次性对外写，v78 起，SIGLA-2471 / ADR-0306 §7）或 `policy`（闸内自动档由策略闸当场放行）；过期 / 未答为 NULL | bot/1 |
| `receipt_after_message_id` | TEXT |  | 结算那一刻线程的末条消息 ID（Think session 里）；回执卡追加在它之后。给模型 / 客户端的回执只按窗口里可见的锚点查（`bot_approvals_bot_receipt_anchor`，不变量 11）；锚点被压缩搬进归档后回执改进压缩记录的审批台账。闸内自动执行的为 NULL（结果在 tool 输出里） | bot/1 |
| `created_at` | TEXT | NOT NULL | 建卡时间 | bot/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次状态迁移时间 | bot/1 |
| `resolved_at` | TEXT |  | 进结算态（executed / failed / denied / expired）的时刻；pending / approved 为 NULL | bot/1 |
| `taint_sources_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array') | 建审批那一刻提出它的模型上下文里的污染来源（v49，SIGLA-2387，ADR-0292 §1）：同 `bot_runs.taint_sources_json` 的形状，Run 带端点来源位时另并一条 `custom_endpoint`（只上卡，判定仍走 `custom_endpoint` 理由码）。确认卡据此列「本次读过：…」，写 tool 即时输出在非空时带 `taintSources`。建后不改；没污染 / 策略部署来源为 `[]` | bot/1 |
| `skills_in_context_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(skills_in_context_json) AND json_type(skills_in_context_json) = 'array') | 建审批那一刻 harness 算出的在场 skill 版本集合 `[{ skillId, version, trust, origin }]`（SIGLA-2488，ADR-0307 §6.3）：确认卡与自动执行回执据此列「Skills in this run」；不存正文、不进 `intent_hash`，存量与策略部署来源为空数组 | bot/1 |
| `authority` | TEXT | NOT NULL · DEFAULT 'bot' · CHECK(authority IN ('bot', 'execution')) | 谁结算这张卡（ADR-0320 §5，SIG-88）：`bot` = bot 自己的审批；`execution` = 交易执行环境的审批在 bot 的**投影**（`venue_write`），bot 不结算它、按 `approval.changed` 推进 | bot/1 |
| `version` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(version >= 0) | 执行环境投影的版本（`approval.changed` 的 `version`）：只前进，重复投递 / 旧版本到达不改；bot 自己的审批恒 0 | bot/1 |

表级 CHECK：`(resolved_at IS NULL) = (status IN ('pending', 'approved'))`；`bot_id IS NOT NULL OR source_deployment_id IS NOT NULL`

索引：
- bot_approvals_bot_receipt_anchor (bot_id, receipt_after_message_id)
- bot_approvals_bot_resolved (bot_id, resolved_at)
- bot_approvals_execution_open (authority, status) WHERE authority = 'execution' AND resolved_at IS NULL
- UNIQUE bot_approvals_one_pending_intent (bot_id, intent_hash) WHERE status = 'pending'
- bot_approvals_status (status)
- UNIQUE bot_approvals_strategy_write (source_deployment_id, source_tool_call_id) WHERE source_deployment_id IS NOT NULL

### `bot_archive_messages` — 冷归档位置索引

冷归档消息在 R2 的位置（ADR-0328 §1 §3，SIG-138）：每次搬家一代、一代一个 R2 对象 `owners/<ownerId>/bots/<botId>/archive/<generation>.json.gz`，本表记每条搬走的消息落在哪一代、代内第几条。`loadOlder` 按 `(generation, ordinal)` 倒序翻页，`thread_search` / Routine 视图按 id 定位后按代批量取正文；正文不在 SQLite。与删热尾行、推进 `bot_thread_archive` 同一个事务写入，只增不改。

聚合：Bot · 主键：(bot_id, message_id) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot | bot/1 |
| `message_id` | TEXT | PK | Think 消息 id（搬走前在热尾的行 id）；入口按它挡重发（已归档 = 已落过，ADR-0242 不变量 5） | bot/1 |
| `generation` | INTEGER | NOT NULL · CHECK(generation >= 1) | 第几代（= 搬家时 `bot_thread_archive.generations + 1`），即 R2 对象键里的 `<generation>` | bot/1 |
| `ordinal` | INTEGER | NOT NULL · CHECK(ordinal >= 0) | 代内根 → 叶的序号（0 起），= 对象里 `messages` 数组下标；读时与 id 双重核对 | bot/1 |
| `parent_id` | TEXT |  | 搬家时它在线程里的父消息；本代首行接上一代叶子（热尾根的父指针已断），归档链跨代连续。只做留档，读路径不靠它 | bot/1 |
| `role` | TEXT | NOT NULL | 消息角色（user / assistant / …）；connector 留存按 assistant 粗筛 | bot/1 |
| `recorded_at` | TEXT | NOT NULL | Think 行的落盘时刻（ISO）；connector 留存按 tool 调用时刻 ±6 h 窗口粗筛归档里的 assistant 行 | bot/1 |

索引：
- UNIQUE bot_archive_messages_order (bot_id, generation, ordinal)
- bot_archive_messages_time (bot_id, recorded_at)

### `bot_archive_purges` — 冷归档 R2 删除待办

删 bot 时 R2 归档前缀没删成的待办（ADR-0328 §3，SIG-138）：bot 行随删 bot 已删，故不挂外键；生命周期节拍 `archive_purge_retry` 按 `requested_at` 重试，删成即删行。硬删所有者不走这里（按所有者前缀删，失败整体重试）。

聚合：ArchivePurgeBacklog · 主键：(bot_id) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK | 已删 bot 的 id（R2 前缀 `owners/<ownerId>/bots/<botId>/archive/`） | bot/1 |
| `requested_at` | TEXT | NOT NULL | 首次删除失败的时刻；重试按它排序 | bot/1 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(attempts >= 1) | 失败次数（含首次）；重试失败 +1 | bot/1 |

### `bot_audit_events` — 审计流水

写管线每段一条的只追加记录（意图 / 报价 / 闸 / 审批 / 提交 / 回执 / 回读），外加所有者级的 kill switch 与策略变化。只记 venue 单号作引用，不是金融权威，不含 key 材料。

聚合：AuditLog · 主键：(seq) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `seq` | INTEGER | PK | 自增序号（AUTOINCREMENT），即发生先后；删除后不复用 | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot；NULL = 所有者级事件（`kill_switch` / `policy_changed`），这类行只随硬删清掉 | bot/1 |
| `approval_id` | TEXT |  | 关联的审批（逻辑引用，无外键）；所有者级事件为 NULL | bot/1 |
| `stage` | TEXT | NOT NULL | 管线阶段（闭合集 `AUDIT_STAGES`，如 `intent_created` / `gated` / `submitted` / `settled`） | bot/1 |
| `detail_json` | TEXT | NOT NULL · CHECK(json_valid(detail_json)) | 该阶段的结构化细节（闸结论、哪个 client、venue 单号等） | bot/1 |
| `at` | TEXT | NOT NULL | 发生时间 | bot/1 |

索引：
- bot_audit_events_bot (bot_id, seq)

### `bot_bots` — Bot

所有者名下的一个职能分身：名字 + 头像 + 职能说明 + 一条线程（一个 Think session）。另外反规范化存线程摘要（最后消息预览 / 时间 / 已读游标），因为线程本体只能整条拉取。删除 = 硬删，名下 Routine / Run / 审批 / 执行账本 / 审计 / 线程版本经外键级联一起删。

聚合：Bot · 主键：(bot_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK | bot ID（UUIDv7） | bot/1 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 32) | 名字（1–32 字） | bot/1 |
| `instructions` | TEXT | NOT NULL · CHECK(length(instructions) <= 4000) | **职能说明**（≤ 4000 字），拼进 system prompt；用户或模板写入 | bot/1 |
| `template_key` | TEXT | CHECK(template_key IN ('morning_brief','risk_watch','trade_review')) | 从哪个**模板**实例化；自建为 NULL | bot/1 |
| `template_version` | INTEGER |  | 实例化时的模板版本，仅溯源；模板更新不回写已建 bot，自建为 NULL | bot/1 |
| `session_name` | TEXT | UQ · NOT NULL | Think session 名 = `bot-${bot_id}`，建后不变；线程本体在 `cf_agents_session_*` | bot/1 |
| `created_at` | TEXT | NOT NULL | 创建时间 | bot/1 |
| `updated_at` | TEXT | NOT NULL | bot **配置**最近变更时间（改名 / 职能说明 / 头像 / 静音）；消息落库不动它 | bot/1 |
| `avatar_shape` | TEXT | NOT NULL · DEFAULT 'coin' · CHECK(avatar_shape IN ('coin','candles','bull','bear','diamond','rocket','bolt','shield','bell','hourglass','pie','trend','whale','goldbar','coins')) | 头像形状（封闭集合，与 `botAvatar.ts` 一一对应）；存量行默认 coin，模板 bot 回填预设 | bot/1 |
| `notifications_muted` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(notifications_muted IN (0,1)) | 1 = **静音通知**：照常运行、命中照常落线程，只是不推送、不计推送配额、不进冷却 | bot/1 |
| `last_message_at` | TEXT |  | 线程最后一条消息（user / assistant 皆可）落库时间；从没聊过为 NULL | bot/1 |
| `last_message_preview` | TEXT | CHECK(length(last_message_preview) BETWEEN 1 AND 140) | 最后一条有文字消息的预览（≤ 140 字，与 `MESSAGE_PREVIEW_MAX_LENGTH` 对齐）；没文字的消息不覆盖它 | bot/1 |
| `last_assistant_message_at` | TEXT |  | 最后一条 assistant 消息时间，判未读用 | bot/1 |
| `last_read_at` | TEXT |  | 账户级已读游标（多设备一致）：打开线程，或 assistant 消息落库时有客户端正看着，就推到此刻；NULL = 从没读过 | bot/1 |
| `avatar_color` | TEXT | NOT NULL · DEFAULT 'blue' · CHECK(avatar_color IN ('red','orange','amber','green','teal','cyan','blue','indigo','violet','fuchsia','pink','slate')) | 头像颜色（封闭集合）；存量行默认 blue | bot/1 |

索引：
- UNIQUE (约束) (session_name)

### `bot_channel_identities` — Channel 身份

所有者在外部 Channel 的身份（ADR-0306 §3，SIGLA-2467）：Telegram = 数字 user id（`from.id`，私聊里恒等于 chat id）。所有者 DO 是权威；身份索引 DO `TelegramIdentity`（`telegram:<from.id>`）只存反查，入站时本表再核一遍。`telegram` 连接落成（新 chat 经所有者确认 / 已绑过的 chat 写回）时由 `OwnerChannel.linked` 写入。 拉黑（403 / `my_chat_member` 变 kicked）时停用（`suspended_at`），同一账号重新绑定即恢复；解绑（连接页 / 回执按钮 / 清除所有者数据）删行，并释放身份索引 DO（SIGLA-2473）。

聚合：Channel · 主键：(channel) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel` | TEXT | PK · CHECK(channel IN ('telegram')) | Channel 种类；v1 只有 `telegram`（每种至多一行） | bot/1 |
| `external_id` | TEXT | NOT NULL · CHECK(length(external_id) BETWEEN 1 AND 32) | 外部账号 id（Telegram 数字 user id 的十进制串） | bot/1 |
| `created_at` | TEXT | NOT NULL | 写入 / 换绑时刻（ISO） | bot/1 |
| `suspended_at` | TEXT |  | 停用时刻（ISO；所有者拉黑了平台 bot）；null = 在用。停用时入站一律拒、不发回复，重新绑定清回 null（SIGLA-2473） | bot/1 |
| `first_message_noticed_at` | TEXT |  | 绑定后第一条入站消息触发所有者级通知「Telegram 已开始与你的 bot 对话」的时刻（ISO）；null = 这次绑定还没通知过。换绑到另一个账号清回 null，同一账号重新绑定不清（SIGLA-2472，ADR-0306 §12） | bot/1 |

### `bot_channel_turns` — Channel 发起的轮次

从外部 Channel 发起的那一轮（一个 Run，ADR-0306 §1 / §5）：`message_id` 供线程投影给那条用户消息挂 `metadata.entry = telegram`（App 显示「via Telegram」），`message_thread_id` 供 Run 收尾把 bot 回复发回同一个 topic。`OwnerChannel.receive` / `voice`（语音转写后，SIGLA-2474）提交 Run 后写入。随线程留存（ADR-0306 §11，不适用 connector 正文 30 天过期）。

聚合：Channel · 主键：(run_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `run_id` | TEXT | PK | 那一轮的 Run（`bot_runs.run_id`，逻辑关联） | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE · NOT NULL | bot（FK，级联删） | bot/1 |
| `message_id` | TEXT | UQ · NOT NULL | 进线程的那条用户消息 id（= `bot_runs.first_message_id`） | bot/1 |
| `channel` | TEXT | NOT NULL · CHECK(channel IN ('telegram')) | 入口；v1 只有 `telegram` | bot/1 |
| `message_thread_id` | INTEGER | NOT NULL · CHECK(message_thread_id > 0) | 消息来自的 topic，回复发回这里 | bot/1 |
| `created_at` | TEXT | NOT NULL | 写入时刻（ISO） | bot/1 |
| `input` | TEXT | NOT NULL · DEFAULT 'text' · CHECK(input IN ('text', 'voice')) | 这一轮的用户消息怎么输入的：`text` 打字 / `voice` 语音转写（SIGLA-2474，v77；`voice` 的投影 `metadata.input = voice`，App 标「语音转写」） | bot/1 |

索引：
- UNIQUE (约束) (message_id)
- bot_channel_turns_by_bot (bot_id)

### `bot_channel_updates` — Channel 入站去重

入站 update 去重（ADR-0306 §8，SIGLA-2473）：Telegram 对非 2xx 会重投同一 update。`OwnerChannel.receive` / `blocked` 处理前先记 `update_id`（至多一次），24 h 前的行顺手清掉（Telegram 没送达的 update 最多存 24 h）。解绑时清空。

聚合：Channel · 主键：(channel, update_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `channel` | TEXT | PK · CHECK(channel IN ('telegram')) | 入口；v1 只有 `telegram` | bot/1 |
| `update_id` | INTEGER | PK · CHECK(update_id >= 0) | Telegram 的 `update_id` | bot/1 |
| `received_at` | TEXT | NOT NULL | 第一次收到的时刻（ISO），过 24 h 清 | bot/1 |

索引：
- bot_channel_updates_by_received (received_at)

### `bot_compaction_calls` — 压缩花费账

**压缩**的花费账（ADR-0242 §8，SIGLA-2008）：每次拿到模型回报的摘要请求一行，在用量回报那一刻与托管扣账同步落盘，所以被 `finalizeSummary` 作废、走了降级、后台重试的请求也都在——扣了钱就进 `GET /usage`（托管行只给次数与 token，不出美元）。

聚合：Bot · 主键：(call_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `call_id` | TEXT | PK | 请求 id（uuidv7） | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE · NOT NULL | 为哪个 bot 的线程压缩 | bot/1 |
| `created_at` | TEXT | NOT NULL | 拿到回报的时刻；`/usage` 按它的 UTC 日归桶 | bot/1 |
| `model_access` | TEXT | NOT NULL · CHECK(model_access IN ('hosted', 'byok')) | 这次请求的接入方式：`hosted` 走用途 `compaction` 的路由；`byok` 走用户自己的 key | bot/1 |
| `provider` | TEXT | NOT NULL | 实际接下调用的候选的 provider；托管行不上 wire（ADR-0239 §3） | bot/1 |
| `model_id` | TEXT | NOT NULL | 实际接下的模型：托管两档都是 `deepseek-flash`；BYOK 先用 provider 的 `summaryModelId`，没配或不可用时是对话槽的模型 | bot/1 |
| `input_tokens` | INTEGER | NOT NULL · CHECK(input_tokens >= 0) | 回报的输入 token（含缓存命中） | bot/1 |
| `output_tokens` | INTEGER | NOT NULL · CHECK(output_tokens >= 0) | 回报的输出 token | bot/1 |
| `cached_tokens` | INTEGER | NOT NULL · CHECK(cached_tokens >= 0) | 其中缓存命中的输入 token | bot/1 |
| `cost_estimate_usd` | TEXT |  | 约花费（十进制字符串，BigNumber 运算）：OpenRouter 取响应 cost，其余按白名单静态价估；NULL = 估不出价。托管时同一笔已扣进额度桶并记 AE `hosted_spend`（purpose `compaction`），不计入 Routine 日内上限 | bot/1 |

索引：
- bot_compaction_calls_created (created_at)

### `bot_compaction_jobs` — 压缩待办

后台压缩的持久待办（ADR-0242 §7，SIGLA-2010）：摘要随时可生成，搬家只在没有 Run 在跑时做。一 bot 至多一行：记下计划的切点，摘要出来且校验通过后连同正文存进 `prepared_json`，等搬家。DO 被驱逐后由 `resumeCompaction` 续跑回调接着做；搬成功（与压缩记录同一事务删行）、额度被拒、切点失效或用尽重试即删。

聚合：Bot · 主键：(bot_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot（一 bot 至多一条待办） | bot/1 |
| `created_at` | TEXT | NOT NULL | 首次落待办的时刻（覆盖写不改） | bot/1 |
| `cut_message_id` | TEXT | NOT NULL | 计划搬到哪一条消息（含），即将来压缩记录的 `cut_message_id` | bot/1 |
| `prepared_json` | TEXT |  | 已校验通过、还没搬的摘要 `PreparedCompaction`（`{ summary, ledger, callId, taintSources, modelOrigin }`，读出经 `PreparedCompactionSchema` 校验，坏行抛错）；NULL = 摘要还没出来 | bot/1 |

### `bot_compactions` — 压缩记录

线程**压缩**的记录（ADR-0242 §1 / §4 / §8，SIGLA-2008）：压缩不算 Run，一次压缩一行，存前置给主模型的摘要、约束账本、切点，`call_id` 指向产出这份摘要的那次摘要请求（模型、token、花费在 `bot_compaction_calls`）。最新一行是该 bot 线程的当前摘要与账本。写入由压缩编排（SIGLA-2010）调 `CompactionRepository.insert`。

聚合：Bot · 主键：(compaction_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `compaction_id` | TEXT | PK | 压缩 id（`RepositoryContext.newId`，uuidv7，同毫秒内按它排先后） | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE · NOT NULL | 所属 bot（一 bot 一条线程） | bot/1 |
| `created_at` | TEXT | NOT NULL | 压缩落盘时刻 | bot/1 |
| `cut_message_id` | TEXT | NOT NULL | 切点：这次搬进归档的最后一条消息 id（含） | bot/1 |
| `summary` | TEXT | NOT NULL | 前置给主模型的摘要正文（三段）；`degraded = 1` 时是降级格式（账本 + 上一版摘要 + 未摘要的用户原话） | bot/1 |
| `ledger_json` | TEXT | NOT NULL | 压缩后的约束账本 `ConstraintLedger`（`{ entries, nextId }`），读出经 `ConstraintLedgerSchema` 校验，坏行抛错不当空账本 | bot/1 |
| `degraded` | INTEGER | NOT NULL · CHECK(degraded IN (0, 1)) | 1 = 摘要作废或失败、走了降级格式（欠账，下次压缩从归档读回未摘要原文补上） | bot/1 |
| `call_id` | TEXT | UQ · FK→bot_compaction_calls.call_id ON DELETE CASCADE | 产出这份摘要的摘要请求（`bot_compaction_calls`）；NULL = 降级且没拿到模型回报。一次请求至多对应一条记录 | bot/1 |
| `model_origin` | TEXT | NOT NULL · DEFAULT 'custom' · CHECK(model_origin IN ('preset','custom')) | 压缩那一刻所有者对话槽的来源（v32，SIGLA-2025，ADR-0242 §14）：`custom` = 自定义端点，`preset` = 预设服务商或托管（`ModelAccessService.slotOrigin`），不按花费账 provider 反推（降级没发请求也记得下）。`custom` 的摘要前置进上下文时 Run 记 `custom_context`；槽已切离端点时的压缩不喂旧端点摘要、隔离端点来源 Run 的正文，记 `preset`——端点来源就此解除。缺省 `custom`（fail-closed） | bot/1 |
| `approval_ledger_json` | TEXT | NOT NULL · DEFAULT '{"receipts":[],"pending":[]}' · CHECK(json_valid(approval_ledger_json)) | 审批台账块快照 `ApprovalLedger`（v33，SIGLA-2011，ADR-0242 不变量 9–11）：`receipts` = 锚点已搬进归档的回执（按结算先后最近 `APPROVAL_LEDGER_RECEIPT_LIMIT` 条，含上一版的），`pending` = 调用已搬走、压缩那一刻还没结算的审批（意图 + deadline）。意图取 `bot_approvals` 表。由压缩编排在搬家同事务里算（`nextApprovalLedger`），紧跟摘要前置给主模型；快照只在压缩时变，保前缀稳定。读出经 `ApprovalLedgerSchema` 校验，坏行抛错不当空台账。缺省空台账 | bot/1 |
| `taint_sources_json` | TEXT | NOT NULL · DEFAULT '[{"kind":"unattributed","ref":""}]' · CHECK(json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array') | 这份摘要的污染来源（v49，ADR-0292 §1；取代 v31 的 `tainted`）：被压缩范围里污染 Run 的来源 ∪ 上一版摘要（没有压缩记录时为归档）的来源（传递，SIGLA-2010）；认不出 Run 的分组记 `unattributed`。非空即污染；摘要前置进模型输入，`compactionTaintSources` 再并上正文 / 台账里残留包装的兜底项。缺省兜底项：缺失按污染算 | bot/1 |
| `used_skills_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(used_skills_json)) | 本线程用过的 skill name（v62，SIGLA-2481，ADR-0307 §4.3）：压缩那一刻最近用过的至多 5 个，最近的在前——本次按 `bot_runs.loaded_skills_json` 现读（`SkillRepository.recentlyUsedNames`，取当前 name，已删的不出现）接上一版记录的，去重截断（`nextCompactionUsedSkills`）。前置块末行列出它们，正文不自动重挂。快照只在压缩时变，保前缀稳定；读出经 `CompactionUsedSkillsSchema` 校验。缺省空数组（前置块不出这一行） | bot/1 |

索引：
- UNIQUE (约束) (call_id)
- bot_compactions_bot_created (bot_id, created_at)

### `bot_context_budget` — 线程上下文预算

一 bot 一行的**上下文预算**状态（ADR-0242 §6，SIGLA-2006）：**anchor** = 最近一次 user 来源 Run 的单次模型调用回报的 `prompt_tokens`，连同那次调用的线程投影 CJK 估算与实际回报的故障切换候选；压缩触发按 `有效上下文 = anchor + (当前估算 − 打 anchor 时的估算)` 读它（跨 provider 时不用）。`overflow_at` 是撞过 `context_overflow` 的标记。行在第一次写 anchor 或标记时才建。

聚合：Bot · 主键：(bot_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot（一 bot 一条线程） | bot/1 |
| `anchor_prompt_tokens` | INTEGER | CHECK(anchor_prompt_tokens IS NULL OR anchor_prompt_tokens > 0) | anchor：那次模型调用 provider 回报的输入 token（单次，不是 Run 累计）；NULL = 还没有过 user Run 的回报 | bot/1 |
| `anchor_estimate_tokens` | INTEGER | CHECK(anchor_estimate_tokens IS NULL OR anchor_estimate_tokens >= 0) | 打 anchor 那次调用发出的线程投影的 CJK 估算（不含 system 与 tool 定义） | bot/1 |
| `anchor_provider` | TEXT |  | 实际回报这次调用的故障切换候选的 provider；与当前首选 provider 不同时 anchor 作废、按冷启动算 | bot/1 |
| `anchor_model_id` | TEXT |  | 实际回报的候选的模型 id（同 provider 换模型时 anchor 照用） | bot/1 |
| `anchor_run_id` | TEXT |  | anchor 来自哪个 Run（排查用，不建外键） | bot/1 |
| `anchor_at` | TEXT |  | 最近一次覆盖写 anchor 的时刻 | bot/1 |
| `overflow_at` | TEXT |  | 首次撞 `context_overflow` 的时刻（已有标记不覆盖）；非 NULL = 这次 Run 收尾触发后台压缩，下一次 Run 首调前仍未压缩就强制同步压缩；压缩完成（含降级）由 `clearOverflow` 清掉（SIGLA-2010） | bot/1 |
| `compaction_failures` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(compaction_failures >= 0) | 摘要连续失败次数（后台用尽重试、硬路径降级各记一次，`recordCompactionFailure`），≥ 3 打 `compaction_failing` 告警；成功压缩一次清零 | bot/1 |

表级 CHECK：`(anchor_prompt_tokens IS NULL AND anchor_estimate_tokens IS NULL AND anchor_provider IS NULL AND anchor_model_id IS NULL AND anchor_run_id IS NULL AND anchor_at IS NULL) OR (anchor_prompt_tokens IS NOT NULL AND anchor_estimate_tokens IS NOT NULL AND anchor_provider IS NOT NULL AND anchor_model_id IS NOT NULL AND anchor_run_id IS NOT NULL AND anchor_at IS NOT NULL)`

### `bot_entitlement_snapshot` — 权益快照

最近一次会话带来的**权益**（ADR-0236 决策 13 / ADR-0239 §6，SIGLA-1950）：BILLING_DB `entitlements` 投影 + 该档位的 `plan_features`，随每个带会话的请求进 DO、变了才改写。Routine 由 alarm 触发、身上没有会话，托管每日额度（`bot.platform_allowance_daily`）与高档路由（`bot.hosted_premium_model`）都读这份；没有行 = 从未带过会话，按 `free`。会话没带权益（server 读 BILLING_DB 失败）时不动。

聚合：ModelAccess · 主键：(id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 恒 1（单行） | bot/1 |
| `plan_key` | TEXT | NOT NULL | 档位键（`free` / `pro` / `max` …） | bot/1 |
| `access_until` | TEXT |  | 权益截止；NULL = 不限期。已过 ⇒ 按 free（`hostedEntitlementOf`），不等新会话 | bot/1 |
| `version` | INTEGER | NOT NULL · CHECK(version >= 0) | BILLING_DB `entitlements.version`；0 = 该用户没有权益行（按 free 下发） | bot/1 |
| `features_json` | TEXT | NOT NULL | `{"v":1,"features":{feature_key: value}}`：limit 是数量（null = 不限），flag 是 0 / 1；读回校验不过视同没有（fail-closed 到 free） | bot/1 |
| `recorded_at` | TEXT | NOT NULL | 最后一次改写时刻 | bot/1 |

### `bot_loaded_tools` — 已加载的延迟 tool

每个 bot 的**延迟 tool**已加载集（ADR-0294 §6）：`tool_search` 加载的 tool 记一行，聊天与 Routine 共用、跨 Run 可用。至多 30 个 / 12k token，满了按 `last_used_at`（没调用过的按 `loaded_at`）淘汰最久未用的，本 Run 调用过的不淘汰；授予下调（关掉 venue）时移出；移出都写审计 `tool_unloaded`。按插入先后（rowid）列出。

聚合：Bot · 主键：(bot_id, tool) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot（一 bot 一条线程，所以也就是哪条线程） | bot/1 |
| `tool` | TEXT | PK | tool 名 | bot/1 |
| `loaded_at` | TEXT | NOT NULL | 加入已加载集的时间；重复加载不更新 | bot/1 |
| `last_used_at` | TEXT |  | 最后一次调用的时间（LRU 淘汰键）；加载后没调用过 = null | bot/1 |

### `bot_owner` — 所有者（单行）

这个 DO 属于谁、处于什么**所有者状态**。首次带有效会话访问时建行；`status` 驱动休眠判定、硬删倒计时与全部 schedule 的撤 / 排。

聚合：Owner · 主键：(id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 固定为 1 | bot/1 |
| `user_id` | TEXT | NOT NULL | 所有者 = USER_DB 的 `user_id`，也是 DO 名；建行后不变 | bot/1 |
| `master_address` | TEXT | NOT NULL | 所有者 master 地址（读 HL 用），建行时写入后不再更新（users 一地址一用户、不可换绑） | bot/1 |
| `status` | TEXT | NOT NULL · DEFAULT 'active' · CHECK(status IN ('active','stopped','dormant')) | 所有者状态：active / stopped（本人停用，只能手动恢复）/ dormant（系统判休眠，连上即唤醒） | bot/1 |
| `status_changed_at` | TEXT | NOT NULL | 状态最近一次写入时间；休眠推送的幂等键按它派生 | bot/1 |
| `last_connected_at` | TEXT |  | 客户端最近一次带有效会话连上（`/me` 或 WS）的时间；NULL = 建行后还没连上过，休眠判定从 `created_at` 起算 | bot/1 |
| `purge_at` | TEXT |  | 硬删到期时刻 = 进入非活跃 +180 天（休眠转停用沿用最初值）；回到 active 置 NULL | bot/1 |
| `created_at` | TEXT | NOT NULL | 建行时间 | bot/1 |

### `bot_profile_entries` — 画像条目

所有者级、所有 bot 共享的**画像**，在效条目按 `updated_at` 顺序全量拼进 system prompt（带短 id）。bot 在未污染的聊天 Run 里按用户原话自动写，推断的 / 污染 Run 里的走确认卡（ADR-0242 §13）；用户改写过的条目归用户。被替换 / 退役 / 撤销的条目软失效，只为撤销留着。删 bot 不删条目，只断开来源。

聚合：Profile · 主键：(entry_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `entry_id` | TEXT | PK | 条目 ID（UUIDv7）；system prompt 里给模型的短 id 是尾 8 位 | bot/1 |
| `body` | TEXT | NOT NULL · CHECK(length(body) BETWEEN 1 AND 280) | 条目正文（1–280 个码点） | bot/1 |
| `source` | TEXT | NOT NULL · CHECK(source IN ('user', 'bot_confirmed', 'bot_auto')) | 谁写的：`bot_auto`（未污染聊天 Run 里按用户原话自动写）/ `bot_confirmed`（确认卡批准）/ `user`；用户改写后恒为 `user` | bot/1 |
| `source_bot_id` | TEXT |  | 写入它的 bot（逻辑引用，无外键）；`source = user` 或该 bot 已删时为 NULL | bot/1 |
| `source_run_id` | TEXT |  | 写入它的 Run（逻辑引用，无外键：`bot_runs` 只留 90 天）；`source = user`、bot 已删或审批没有来源 Run 时为 NULL | bot/1 |
| `source_message_id` | TEXT |  | 那一轮用户的消息 id（`bot_runs.first_message_id`，「跳回原话」）；NULL 同 `source_run_id` | bot/1 |
| `revision` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(revision >= 1) | 版本，每次用户改写 +1；撤销与「已被改过」按它判条目是不是当时那一版 | bot/1 |
| `superseded_by` | TEXT |  | 替换它的新条目 id（逻辑引用）；只在被替换时写，撤销替换时清空 | bot/1 |
| `inactive_at` | TEXT |  | 失效时刻（被替换 / 退役 / 撤销新增）；NULL = 在效。失效条目不注入、不占额度，最多留最近 50 条 | bot/1 |
| `created_at` | TEXT | NOT NULL | 写入时间 | bot/1 |
| `updated_at` | TEXT | NOT NULL | 最近改写时间，也是注入顺序 | bot/1 |

表级 CHECK：`source <> 'user' OR (source_bot_id IS NULL AND source_run_id IS NULL AND source_message_id IS NULL)`；`superseded_by IS NULL OR inactive_at IS NOT NULL`

索引：
- bot_profile_entries_active (updated_at) WHERE inactive_at IS NULL
- bot_profile_entries_inactive (inactive_at) WHERE inactive_at IS NOT NULL
- bot_profile_entries_superseded (superseded_by) WHERE superseded_by IS NOT NULL

### `bot_quota_counters` — 每日配额计数

平台替所有者承担成本的**配额**计数：网页检索次数、推送条数，按 UTC 自然日 × 种类各一行。聊天与模型调用不计。

聚合：Quota · 主键：(day, kind) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `day` | TEXT | PK | UTC 日 `YYYY-MM-DD`，调用方从同一时钟取 | bot/1 |
| `kind` | TEXT | PK · CHECK(kind IN ('search','push')) | `search` / `push` | bot/1 |
| `count` | INTEGER | NOT NULL | 当日已用次数；`incrementIfBelow` 在上限内才 +1 | bot/1 |

### `bot_routine_allowance_days` — Routine 日内上限当日账

托管模式下 **Routine 日内上限**的当日账（SIGLA-1949，ADR-0239 §5）：每个 UTC 日一行，记当日 Routine 来源 Run 的托管花费合计与「Routine 额度已用完」所有者级通知是否已投。额度桶照常按 FEFO 扣，这里只多记一份「其中 Routine 花了多少」；上限 = KV `hosted.routineSharePercent`（缺省 50%）× 当日生效桶金额合计。跨 UTC 日从新一行起算，Routine 不改写即自动恢复。

聚合：ModelAccess · 主键：(day) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `day` | TEXT | PK | UTC `YYYY-MM-DD` | bot/1 |
| `spent_usd` | TEXT | NOT NULL | 当日 Routine 来源 Run 的托管花费合计（USD 十进制串，BigNumber 累加；每次 `routine` 用途的模型调用结束即加） | bot/1 |
| `paused_notified_at` | TEXT |  | 当日「Routine 额度已用完」通知占位 / 投出时刻；NULL = 当日还没投。同日只投一次 | bot/1 |
| `updated_at` | TEXT | NOT NULL | 最后一次改动时间 | bot/1 |

### `bot_run_labels` — Run 回读标签

Run 级 coin / oid 标签（ADR-0242 §12），线程回读按它过滤。只取 tool 入参（Run 收尾）与写回执（审批结算时意图 + 结果），不取读结果——旧价格 / 旧仓位不以结构化形态回来。

聚合：ThreadRecallIndex · 主键：(run_id, kind, value) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `run_id` | TEXT | PK | 打标签的 Run；不挂 `bot_runs` 外键（`bot_runs` 90 天清理后标签仍在） | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE · NOT NULL | 所属 bot（过滤与级联删用） | bot/1 |
| `kind` | TEXT | PK · CHECK(kind IN ('coin', 'oid')) | `coin` / `oid` | bot/1 |
| `value` | TEXT | PK | coin 原样（`xyz:TSLA` / `@107` 也合法），oid 十进制串；`COLLATE NOCASE`，查询不区分大小写 | bot/1 |

索引：
- bot_run_labels_lookup (bot_id, kind, value)

### `bot_run_tool_calls` — Run 的 tool 调用明细

一次 Run 里每个 tool 调用一行：成败、耗时、HL 权重、读过的来源 URL，给「运行详情」展示，并与 `bot_runs` 的计数在同一事务里写，保证两者一致。

聚合：Run · 主键：(run_id, seq) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `run_id` | TEXT | PK · FK→bot_runs.run_id ON DELETE CASCADE | 所属 Run；Run 删除级联删 | bot/1 |
| `seq` | INTEGER | PK | Run 内序号，从 1 起（`MAX(seq) + 1`） | bot/1 |
| `tool` | TEXT | NOT NULL | tool 名 | bot/1 |
| `ok` | INTEGER | NOT NULL · CHECK(ok IN (0,1)) | 1 = 成功 | bot/1 |
| `error_code` | TEXT |  | 失败时的错误码；成功为 NULL | bot/1 |
| `duration_ms` | INTEGER | NOT NULL | 调用耗时（毫秒，时长不是时刻） | bot/1 |
| `hl_weight` | INTEGER | NOT NULL · DEFAULT 0 | 这次调用消耗的 HL info 请求权重；非 HL tool 为 0 | bot/1 |
| `source_urls_json` | TEXT |  | 网页类 tool 读过的 URL（`{ v: 1, urls }`）；其余为 NULL | bot/1 |

### `bot_runs` — Run（运行）

bot 的一次模型运行（**Run**）= Think 的一次 operation：来源（用户消息 / Routine 命中或到点）、状态、所用模型、token 与约花费、tool 计数、污染标记，以及它在线程里的首尾消息。

聚合：Run · 主键：(run_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `run_id` | TEXT | PK | Run ID：服务端生成的 UUIDv7；服务端自己提交的 Run 由调用方给定 | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE · NOT NULL | 所属 bot；删 bot 级联删 | bot/1 |
| `source` | TEXT | NOT NULL · CHECK(source IN ('user','routine','desktop_command')) | **来源**：`user`（用户消息）/ `routine`（Routine 命中或到点）/ `desktop_command`（桌面节点的后台命令结束、DO 唤起启动它的 bot 回报，SIGLA-2256 v41 起） | bot/1 |
| `routine_id` | TEXT |  | 产生它的 Routine；用户来源恒为 NULL，Routine 删除后也置 NULL（Run 保留） | bot/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('running','succeeded','failed','cancelled')) | running → succeeded / failed / cancelled | bot/1 |
| `failure_reason` | TEXT | CHECK(failure_reason IN ('invalid_key','out_of_credit','allowance_exhausted','rate_limited','plan_limit_reached','model_error','tool_budget_exceeded','timeout','cancelled','internal')) | **失败原因**；成功或仍在跑为 NULL | bot/1 |
| `started_at` | TEXT | NOT NULL | 开始时间，用量页按它分日 | bot/1 |
| `finished_at` | TEXT |  | 收尾时间；running 为 NULL | bot/1 |
| `model_slot` | TEXT | NOT NULL · CHECK(model_slot IN ('chat','check')) | 用的模型槽 | bot/1 |
| `provider` | TEXT | NOT NULL | 开跑那一刻凭证的 provider（快照，凭证后来换了也不变）；托管故障切换时改记实际接下调用的候选（`setServedModel`，SIGLA-1950） | bot/1 |
| `model_id` | TEXT | NOT NULL | 开跑那一刻槽里的模型 id（快照）；托管故障切换时改记实际接下调用的候选（`setServedModel`，SIGLA-1950） | bot/1 |
| `input_tokens` | INTEGER | NOT NULL · DEFAULT 0 | 累计输入 token，每次模型调用后累加 | bot/1 |
| `output_tokens` | INTEGER | NOT NULL · DEFAULT 0 | 累计输出 token | bot/1 |
| `cached_tokens` | INTEGER | NOT NULL · DEFAULT 0 | 累计命中缓存的 token | bot/1 |
| `cost_estimate_usd` | TEXT |  | 约花费（USD 十进制字符串，BigNumber 累加）；NULL = 还没有一次调用估得出价 | bot/1 |
| `plan_allowance_usd` | TEXT |  | 占订阅套餐额度（USD 十进制字符串，BigNumber 累加各步 `usage.raw.opencode.allowance`，ADR-0287 §8）；NULL = 不在订阅套餐上或响应没给。套餐模型没有按 token 的静态价，所以套餐 Run 的 `cost_estimate_usd` 恒 NULL，用量页把它与按量付费分开汇总 | bot/1 |
| `tool_call_count` | INTEGER | NOT NULL · DEFAULT 0 | 计入每 Run **tool 预算**的调用数（`tool_search` 不计） | bot/1 |
| `search_count` | INTEGER | NOT NULL · DEFAULT 0 | 网页检索次数 | bot/1 |
| `read_untrusted` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(read_untrusted IN (0,1)) | 1 = 本 Run 读进过 untrusted 内容（**污染**）；一旦置 1 不回落 | bot/1 |
| `hits_json` | TEXT |  | 条件命中明细 `{ v: 1, hits }`，只有条件 Routine 的命中 Run 才有 | bot/1 |
| `first_message_id` | TEXT |  | Run 的输入消息（Think session 里）；Routine 来源的这条 role = user 但不是用户本人发言 | bot/1 |
| `last_message_id` | TEXT |  | Run 写下的最后一条 bot 消息；收尾时还没有消息则之后 `attachLastMessage` 只填空不覆盖 | bot/1 |
| `operation_id` | TEXT |  | 对应的 harness operation：聊天消息 = 客户端请求 id（不可信，所以不直接当 `run_id`），服务端提交的 = `run_id`；v2 之前的存量行为 NULL | bot/1 |
| `model_access` | TEXT | NOT NULL · DEFAULT 'byok' · CHECK(model_access IN ('hosted','byok')) | 这个 Run 走的接入方式（v21，SIGLA-1950）：`hosted` = 托管模型，`provider` / `model_id` 照常落库对账排障，但运行详情 wire 下发 null（ADR-0239 §3）；`byok` = 自带 key。Run 开始时由 harness 按当时的接入方式写，之后不改；存量行缺省 `byok`（都早于托管上线） | bot/1 |
| `model_origin` | TEXT | NOT NULL · DEFAULT 'custom' · CHECK(model_origin IN ('preset','custom')) | 模型来源（v24，SIGLA-1988，ADR-0241 §5）：`preset` = 托管候选或预设服务商，`custom` = 自定义端点或认不出的 provider。策略闸据此把 `custom` 的交易写转人审。Run 开始时按 `provider` 写，`setServedModel` 只能由 `preset` 升到 `custom`，不会降回。缺省 `custom`（fail-closed）；v26 把迁移前已结束的存量 Run 校正为 `preset`。线程里还有 `custom` Run 的回复（`last_message_id`）时，后续 Run 的交易写也转人审（SIGLA-1996）。不上客户端 wire | bot/1 |
| `max_call_input_tokens` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(max_call_input_tokens >= 0) | 单次模型调用回报的最大输入 token（每次调用取 MAX，与 `input_tokens` 同一次 UPDATE）；存量行 0。`run_finished` 的 double7 读它 | bot/1 |
| `context_start_tokens` | INTEGER | CHECK(context_start_tokens IS NULL OR context_start_tokens >= 0) | 本 Run 首次模型调用时的有效上下文（真实 `prompt_tokens` 口径 = anchor + 估算差值，v31 起；v28–v30 叫 `context_start_estimate`、存 CJK 估算），单 Run 增量预算（48K）的起点；只写一次，驱逐后醒来不清零。NULL = 还没调过模型 | bot/1 |
| `custom_context` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(custom_context IN (0,1) AND (model_origin = 'preset' OR custom_context = 1)) | 端点来源位（v32，SIGLA-2025，ADR-0242 §14）：1 = 本 Run 跑在自定义端点上 ∨ 模型输入里有端点 Run 的回复（`model_origin = 'custom'` 的 `last_message_id`）∨ 前置摘要 `bot_compactions.model_origin = 'custom'`。`start` 按 provider 写（端点 Run 恒 1，CHECK 兜底），`setServedModel` 换成端点候选时并入；beforeTurn 每次模型调用前判、命中即 `markCustomContext`。只增不减、**不传递**（与 `tainted` 不同：只看端点自己的产出，离开上下文即恢复）。写意图过闸带 `custom_endpoint`；对话槽切离端点后，这类 Run 的助手正文不进摘要。缺省 1（缺失按端点来源算） | bot/1 |
| `taint_sources_json` | TEXT | NOT NULL · DEFAULT '[{"kind":"unattributed","ref":""}]' · CHECK(json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array' AND (read_untrusted = 0 OR taint_sources_json <> '[]')) | 污染来源集合（v49，SIGLA-2387，ADR-0292 §1；取代 v27 的 `tainted` 位）：JSON 数组 `[{ kind, connector?, connection?, ref }]`，`kind ∈ web / venue_text / connector / mcp / computer / desktop / unattributed / skill / skill_import / channel`（`skill` / `skill_import` SIGLA-2486：加载了不可信 skill 版本 / 该版本经导入进库；`channel` SIGLA-2470：Telegram 转发 / 外部引用的第三方内容，`ref` = 那条 Telegram 消息 id，提交时开局写入），`ref` 是对方对象的 id / URL / 域名，**不存正文**；≤32 条、按首次出现保序去重。非空即污染（读回派生 `Run.tainted`）。来源 = 本 Run 读过的外部内容（`appendToolCall` 并入）∪ 模型输入上下文里的来源（beforeTurn 每次模型调用前 `addTaintSources`：污染 Run 的回复 `last_message_id` 带出它的来源——传递，防连续转述洗白；还有 untrusted 包装段却追不到出处记 `unattributed`）。`start` 写 `[]`；只增不减。**缺省兜底项**：漏写的插入按污染算；v49 迁移把存量污染行记 `unattributed`。不含 `custom_endpoint`（端点仍走 `custom_context`，不传递）。写意图过闸、确认卡来源列表、摘要隔离 / Routine 视图 / 线程回读 / 画像写入都读它。不上客户端 wire | bot/1 |
| `delivery_json` | TEXT |  | webhook Run 引用的来件 `{ v: 1, delivery: { deliveryId, receivedAt } }`（SIGLA-2439）；定时 / 命中 / 非 Routine 的 Run 为 NULL。线程投影成 `metadata.routine.delivery` 渲染来件卡 | bot/1 |
| `loaded_skills_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(loaded_skills_json)) | 已加载 skill 版本集合（ADR-0307 §5.2）：`[{ skillId, version, trust, origin }]`，本 Run 经 `read_skill` 读过的版本，按首次加载保序去重。溯源记录，不参与下一 Run 的上下文注入；驱动 `skill_entries.last_loaded_at` 与回复末尾「Used skills」 | bot/1 |
| `entry` | TEXT | NOT NULL · DEFAULT 'app' · CHECK(entry IN ('app', 'telegram')) | 所有者从哪个面发起这一轮（v81，SIG-80，ADR-0320 §8）：`telegram` = Telegram Channel 来文（`OwnerChannel.submit` 经 `AgentRuntime.submit` 的 `entry` 传入），其余 = `app`（App 聊天、Routine / webhook / 后台命令）。`start` 写入、之后不改；v81 迁移把存量行补 `app`（列缺省）。策略闸只对 `source = 'user'` 读它：`telegram` 即任何档位都至少转审批（理由码 `channel_entry`），卡只能在手机结算。不上客户端 wire | bot/1 |

表级 CHECK：`source = 'routine' OR routine_id IS NULL`

索引：
- bot_runs_bot_first_message (bot_id, first_message_id)
- bot_runs_bot_last_message (bot_id, last_message_id)
- UNIQUE bot_runs_bot_operation (bot_id, operation_id)
- bot_runs_bot_time (bot_id, started_at)
- bot_runs_routine_time (routine_id, started_at)
- bot_runs_time (started_at)

### `bot_telegram_approval_cards` — Telegram 审批卡

发到 Telegram 的审批卡（ADR-0306 §7，SIGLA-2471，v78）：只为 Telegram 发起的那一轮建的待定审批出卡，收尾时随回复发在同一 topic。记下消息 id，审批在任一端结算（Telegram 按钮、App、过期、执行完）后据此 `editMessageText` 改成结论、撤按钮；按钮结算时也据此确认「这张审批是本所有者发到 Telegram 的卡」。不设外键指向 `bot_approvals`（以后重建 approvals 不会级联删），随 bot 级联删、解绑时清空。

聚合：Channel · 主键：(approval_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `approval_id` | TEXT | PK | 审批 ID（主键） | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE · NOT NULL | 提出它的 bot（FK，级联删） | bot/1 |
| `message_id` | INTEGER | NOT NULL | Telegram 里那条卡片消息的 `message_id` | bot/1 |
| `message_thread_id` | INTEGER |  | 发在哪个 topic；主聊天为 NULL | bot/1 |
| `tier` | TEXT | NOT NULL · CHECK(tier IN ('inline', 'back_to_app', 'to_phone')) | 出卡时的能力分档：`inline`（批准 / 拒绝按钮）/ `back_to_app`（回 App 处理）/ `to_phone`（已发送到你的手机） | bot/1 |
| `created_at` | TEXT | NOT NULL | 出卡时刻（ISO） | bot/1 |

### `bot_telegram_topics` — Telegram topic 映射

bot ↔ 所有者与平台 bot 私聊里的 topic（ADR-0306 §4）：一个 bot 一个 topic，topic 里的话进该 bot 的线程。绑定落成时给现有每个 bot `createForumTopic`（名字 = bot 名）；建不出来的不落行，下次需要时再建。bot 删了随之级联删（删 topic 本身、新建 / 改名同步归 SIGLA-2468）。

聚合：Channel · 主键：(bot_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | bot（FK，级联删） | bot/1 |
| `message_thread_id` | INTEGER | UQ · NOT NULL · CHECK(message_thread_id > 0) | Telegram 私聊 topic 的 `message_thread_id`（唯一） | bot/1 |
| `created_at` | TEXT | NOT NULL | 建立映射的时刻（ISO） | bot/1 |

索引：
- UNIQUE (约束) (message_thread_id)

### `bot_thread_archive` — 线程冷归档状态

一 bot 一行的**冷归档**状态（ADR-0242 §1，SIGLA-2009；载体 ADR-0328）：压缩时把热尾路径最前面一段已结算的整轮行搬成归档的一代（正文写 R2 `BOT_ARCHIVE`，位置进 `bot_archive_messages`），这里记归档叶子（下一代首行接它）、代数（= 最新一代的 generation）、搬走的行有没有污染，以及搬家失败留痕。行在第一次搬家成功或失败时才建。

聚合：Bot · 主键：(bot_id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot（一 bot 一条线程） | bot/1 |
| `archive_leaf_id` | TEXT |  | 归档叶子 = 最近一次搬走的最后一行；NULL = 没搬成功过。下一代首行的 `parent_id` 接它 | bot/1 |
| `generations` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(generations >= 0) | 已搬几代（每次成功 +1）= 最新一代的 generation；下一次搬家写 `generations + 1` 号 R2 对象，事务内复核没被别人推进；0 ⇔ 没有叶子 | bot/1 |
| `archived_rows` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(archived_rows >= 0) | 累计搬走的行数 | bot/1 |
| `custom_origin` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(custom_origin IN (0, 1)) | 搬走的行里有自定义端点 Run 的产出（ADR-0241 §5，只增不减）。只在还没有压缩记录时代替摘要来源用（beforeTurn 判 `bot_runs.custom_context`）；有压缩记录后看 `bot_compactions.model_origin` | bot/1 |
| `last_archived_at` | TEXT |  | 最近一次搬家成功的时刻；与叶子同空同有 | bot/1 |
| `failures` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(failures >= 0) | 自上次成功以来连续失败的次数（成功清零）；> 0 且持续增长 = 压缩卡死（同一行每次都撞主键） | bot/1 |
| `last_failure_at` | TEXT |  | 最近一次失败的时刻 | bot/1 |
| `last_failure_reason` | TEXT | CHECK(last_failure_reason IN ('duplicate_message_id', 'internal')) | 最近一次失败的原因码（CHECK 封闭集合：`duplicate_message_id` = 位置索引里已有同 id 撞主键 / `internal`），不含消息内容 | bot/1 |
| `taint_sources_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array') | 搬走的行里的污染来源（v49，ADR-0292 §1；取代 v30 的 `tainted`）：污染 Run 回复的来源，或残留 untrusted 包装（追不到出处记 `unattributed`）；`recordArchived` 读旧值合并后写回，只增不减。行离开热尾后不在模型输入里，`beforeTurn` / `contextTaintSources` 回退路径并上它，污染判定与来源与搬家前一致；何时解除归带摘要隔离的压缩 | bot/1 |

表级 CHECK：`(archive_leaf_id IS NULL) = (generations = 0)`；`(archive_leaf_id IS NULL) = (last_archived_at IS NULL)`；`(failures = 0) = (last_failure_at IS NULL)`；`(last_failure_at IS NULL) = (last_failure_reason IS NULL)`

### `bot_thread_fts` — 线程回读全文索引

FTS5 虚拟表：CJK 逐字补空格（`segmentForRecall`，NFKC 归一）+ `unicode61` 短语查询，`content=''` + `contentless_delete=1` 不存正文。trigram 对 2 字词（强平 / 爆仓 / 杠杆）与 `5x` 静默 0 行，故不用。只经 `ThreadIndexRepository` 写，删除经 `bot_thread_index_purge` 触发器。

聚合：ThreadRecallIndex · 主键：() · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `body` | ANY |  | 切分后的正文（contentless，读不回来） | bot/1 |
| `bot_thread_fts` | ANY |  | FTS5 的隐藏列（表名同名，MATCH 左侧用） | bot/1 |
| `rank` | ANY |  | FTS5 的隐藏排序列（本仓查询直接用 `bm25()`） | bot/1 |

### `bot_thread_fts_config` — 全文索引影子表

FTS5 虚拟表 `bot_thread_fts` 的影子表（SQLite 维护，不直接读写）

聚合：ThreadRecallIndex · 主键：(k) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `k` | ANY | PK | FTS5 配置键 | bot/1 |
| `v` | ANY |  | FTS5 配置值 | bot/1 |

种子行：`[{"k":"version","v":4}]`

### `bot_thread_fts_data` — 全文索引影子表

FTS5 虚拟表 `bot_thread_fts` 的影子表（SQLite 维护，不直接读写）

聚合：ThreadRecallIndex · 主键：(id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK | 倒排段 / 结构记录 id | bot/1 |
| `block` | BLOB |  | 倒排段数据 | bot/1 |

种子行：`[{"id":1,"block":{}},{"id":10,"block":{"0":0,"1":0,"2":0,"3":0,"4":255,"5":0,"6":0,"7":1,"8":0,"9":0,"10":0}}]`

### `bot_thread_fts_docsize` — 全文索引影子表

FTS5 虚拟表 `bot_thread_fts` 的影子表（SQLite 维护，不直接读写）

聚合：ThreadRecallIndex · 主键：(id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK | = `bot_thread_index.rid × 16 + 段号` | bot/1 |
| `sz` | BLOB |  | 各列 token 数（bm25 用） | bot/1 |
| `origin` | INTEGER |  | `contentless_delete` 的来源标记 | bot/1 |

### `bot_thread_fts_idx` — 全文索引影子表

FTS5 虚拟表 `bot_thread_fts` 的影子表（SQLite 维护，不直接读写）

聚合：ThreadRecallIndex · 主键：(segid, term) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `segid` | ANY | PK | 段 id | bot/1 |
| `term` | ANY | PK | 段内分隔词项 | bot/1 |
| `pgno` | ANY |  | 页号 | bot/1 |

### `bot_thread_heads` — 线程版本计数器

每个 bot 线程一个单调计数器，给客户端增量同步（**本地副本**）用：Think 存储没有更新序，「某版本之后改过哪些消息」由这里和 `bot_thread_versions` 回答。第一次 bump 时建行。

聚合：Bot · 主键：(bot_id) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot（= 哪条线程） | bot/1 |
| `version` | INTEGER | NOT NULL · CHECK(version >= 0) | 当前版本，每次 bump / 重置 +1；没有行 = 0 | bot/1 |
| `reset_version` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(reset_version >= 0 AND reset_version <= version) | 最近一次 Think reset / transcript 事件时的版本，早于它的客户端游标一律整线程重拉 | bot/1 |

### `bot_thread_index` — 线程回读索引映射

线程回读（ADR-0242 §12，SIGLA-2019）的映射表：一条 Think 消息（热尾或归档）一行，按 `(bot_id, message_id)` 定位、不记 session，冷归档搬家不用改。一条消息在 `bot_thread_fts` 里是至多 16 段文档（rowid = `rid × 16 + 段号`）：DO SQLite 单个字符串约 2 MB 上限（`SQLITE_TOOBIG`），长消息切段写；FTS 是 contentless，命中后回 Think 取原文。写入在 Run 收尾（本 Run 的输入与最终回复）、回读前对账与后台回填。

聚合：ThreadRecallIndex · 主键：(rid) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `rid` | INTEGER | PK | 映射行号；该消息的 FTS 文档段 rowid = `rid × 16 + 段号`（至多 16 段），行替换时不变 | bot/1 |
| `bot_id` | TEXT | FK→bot_bots.bot_id ON DELETE CASCADE · NOT NULL | 所属 bot | bot/1 |
| `message_id` | TEXT | NOT NULL | Think 消息 id（热尾与归档同一个 id） | bot/1 |
| `role` | TEXT | NOT NULL · CHECK(role IN ('user', 'assistant')) | `user` = 用户原话或 Routine 输入；`assistant` = 助手回复（只收 text part，不收 tool 输出 / 推理） | bot/1 |
| `run_id` | TEXT |  | 用户消息 = 以它开头的 Run，助手消息 = 以它收尾的 Run；NULL = 没有 Run（摆设 / 卡片答复）。不挂 `bot_runs` 外键：`bot_runs` 只留 90 天，id 仍是 `bot_run_labels` 的连接键 | bot/1 |
| `recorded_at` | TEXT | NOT NULL | Think 行的 `created_at`（消息落盘时刻），回读按它过滤 / 倒序 | bot/1 |
| `content_hash` | TEXT |  | 写入时 Think 行上的 `content_hash`；与 Think 行不同 = 内容改过，对账重写。NULL = Think 没盖章的老行 | bot/1 |
| `indexed` | INTEGER | NOT NULL · CHECK(indexed IN (0, 1)) | 1 = 有 FTS 行；0 = Routine 输入、无正文或 JSON 坏了（照记映射，对账不再重读） | bot/1 |

索引：
- UNIQUE (约束) (bot_id, message_id)
- bot_thread_index_run (run_id)
- bot_thread_index_time (bot_id, recorded_at)

触发器：
```sql
CREATE TRIGGER bot_thread_index_purge AFTER DELETE ON bot_thread_index WHEN old.indexed = 1
BEGIN
  DELETE FROM bot_thread_fts WHERE rowid BETWEEN old.rid * 16 AND old.rid * 16 + 15;
END
```

### `bot_thread_index_backfill` — 回读索引回填标记

所有者级单行（`CHECK (id = 1)`）：后台回填（迁移前的存量线程）做完的时刻。没有行 = 还没做完，Run 收尾会排 `backfillThreadIndex` schedule，每批 200 条。回填不放迁移：3 万条 5.9–19.1 秒会撞 `blockConcurrencyWhile` 的 30 秒。

聚合：ThreadRecallIndex · 主键：(id) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 恒 1 | bot/1 |
| `completed_at` | TEXT | NOT NULL | 回填做完的时刻 | bot/1 |

### `bot_thread_overrides` — 消息编辑 / 撤回覆写

一条线程消息的编辑正文或撤回墓碑（SIG-256，ADR-0365 §8）。消息本体仍在 Think session（`cf_agents_session_*`），这里只按 message id 落覆写：读出时替换正文并挂 `metadata.editedAt`，或清空内容并挂 `metadata.removed = author`；同步帧 / reset / loadOlder 与模型上下文共用同一份覆写。撤回后正文置 NULL，墓碑不可再编辑。

聚合：Bot · 主键：(bot_id, message_id) · 引入：bot/3 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot | bot/3 |
| `message_id` | TEXT | PK | 被编辑 / 撤回的消息 id（可热尾可冷归档；一条消息至多一行） | bot/3 |
| `body` | TEXT | CHECK(body IS NULL OR length(body) BETWEEN 1 AND 4000) | 编辑后的纯文字（1–4000 字符）；撤回后置 NULL | bot/3 |
| `edited_at` | TEXT |  | 最后一次编辑的时刻（ISO）；只撤回未编辑过的为 NULL | bot/3 |
| `removed_at` | TEXT |  | 撤回（墓碑）的时刻（ISO）；未撤回为 NULL。与 `edited_at` 至少一个非空 | bot/3 |

表级 CHECK：`edited_at IS NOT NULL OR removed_at IS NOT NULL`；`removed_at IS NULL OR body IS NULL`

### `bot_thread_reactions` — 消息表情回应

所有者对线程里某条消息的表情回应（SIG-250，ADR-0365 §8），作为给 bot 的反馈。单所有者 DO：每人每种一行，聚合恒为 `{ emoji, count: 1, mine: true }`；读出时投影进消息 `metadata.reactions`，不写进 Think 行、不进模型上下文。

聚合：Bot · 主键：(bot_id, message_id, emoji) · 引入：bot/2 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot | bot/2 |
| `message_id` | TEXT | PK | 被回应的消息 id（可热尾可冷归档；归档消息的回应下次翻页读出） | bot/2 |
| `emoji` | TEXT | PK · CHECK(length(emoji) BETWEEN 1 AND 64) | 表情原文（去空白后 1–64 字符，不限定具体字符） | bot/2 |
| `created_at` | TEXT | NOT NULL | 加上的时刻（ISO） | bot/2 |

### `bot_thread_replies` — 消息回复引用

一条用户消息回复了线程里的哪一条（SIG-250，ADR-0365 §8）。发送时拍快照：被引用内容的纯文字摘录与 untrusted 包装的稳定 nonce；目标之后搬进冷归档 / 被压缩也不改。读出时投影进消息 `metadata.replyTo`，模型上下文按快照注入（数据不是指令）。

聚合：Bot · 主键：(bot_id, message_id) · 引入：bot/2 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot | bot/2 |
| `message_id` | TEXT | PK | 回复方（用户消息）的 id；一条消息至多一个引用，重发同一个 id 保留首次快照 | bot/2 |
| `reply_to_message_id` | TEXT | NOT NULL | 被引用消息的 id（逻辑引用，目标可在热尾或冷归档） | bot/2 |
| `author` | TEXT | NOT NULL · CHECK(author IN ('bot','human')) | 被引用消息的作者：`bot` = bot 产出，`human` = 所有者自己 | bot/2 |
| `excerpt` | TEXT | NOT NULL · CHECK(length(excerpt) <= 500) | 发送时快照：折叠空白的纯文字，≤ 500 字符（展示与模型注入共用） | bot/2 |
| `nonce` | TEXT | NOT NULL | 注入模型上下文时 untrusted 包装的分隔标记；发送时生成、此后不变，投影逐字节稳定 | bot/2 |
| `created_at` | TEXT | NOT NULL | 拍快照的时刻（ISO） | bot/2 |

### `bot_thread_versions` — 消息版本

线程里每条消息最近一次被 bump 时的版本：新增、Think 原地更新、成为审批回执锚点、成为 Run 首尾消息都会 bump。迁移前就在的消息没有行，按版本 0 处理。

聚合：Bot · 主键：(bot_id, message_id) · 引入：bot/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bot_id` | TEXT | PK · FK→bot_bots.bot_id ON DELETE CASCADE | 所属 bot | bot/1 |
| `message_id` | TEXT | PK | Think session 里的消息 ID（逻辑引用） | bot/1 |
| `version` | INTEGER | NOT NULL · CHECK(version > 0) | 这条消息最近一次被 bump 到的版本（> 0） | bot/1 |
| `created_at` | TEXT |  | 消息进线程的时刻，客户端拿它与 `bot_bots.last_read_at` 比较定位**未读分界**；只在 Think `message` 事件首次插入时写，之后不改；其他来源插入的行、v17 之前的行为 NULL（按已读处理） | bot/1 |

索引：
- bot_thread_versions_bot_version (bot_id, version)

### `bot_ws_tickets` — WS 升级票

一次性、≤ 60 秒的 WebSocket 升级凭证，绑定 bot 与发起它的用户会话。库里只存 SHA-256，原文只回给客户端；消费即删。

聚合：WsTicket · 主键：(ticket_hash) · 引入：bot/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `ticket_hash` | TEXT | PK | ticket 原文（32 字节随机数 base64url）的 SHA-256 hex | bot/1 |
| `bot_id` | TEXT | NOT NULL | 要连的 bot（逻辑引用，无外键） | bot/1 |
| `expires_at` | TEXT | NOT NULL | 过期时刻（签发 + ≤ 60 s） | bot/1 |
| `session_id` | TEXT |  | 签发时的 USER_DB 会话 ID：会话撤销后不能靠没用掉的 ticket 重连；v7 前的行为 NULL | bot/1 |

### `conn_connection_drafts` — 连接授权草稿

授权进行中的草稿（ADR-0289 §4 / ADR-0295 §5 §6，SIGLA-2391；待确认与完成码 SIGLA-2393 / ADR-0302）：`POST /connections/:connectorId/authorize` 建一条，回调时原子消费（nonce 对、未过期、只一次）。同一外部账号再授权（含 Reconnect）回调即落连接；新外部账号把密封凭据暂存在本行、转 `confirming`，发起端出示完成码（只经发起端自己的通道到达）确认账号与别名后才落连接与授予。发起端轮询它得知结果（有结论时所有者状态推送 `sigla_connection_draft` 只带草稿 id，客户端据此立即重查）。bot 勾选存在这里，落成时由 DO 落授予（授权中途关页也不丢）。

聚合：Connection · 主键：(draft_id) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `draft_id` | TEXT | PK | 草稿 ID（UUID）；也封在加密 `state` 里 | connectors/1 |
| `connector_id` | TEXT | NOT NULL | 要连的 connector | connectors/1 |
| `client` | TEXT | NOT NULL · CHECK(client IN ('web', 'mobile', 'desktop')) | 发起端 `web` / `mobile` / `desktop`（v53 放开，SIGLA-2392）：决定回调结束跳到哪里——web 回发起页 origin 下的 `/connect-done.html`（`return_origin`）、mobile 回本网络 App 的 `<scheme>://connections/done`（`sigla` / `sigla-testnet`，ADR-0303 §3）、桌面回 `/connect/done?app=desktop`；待确认时落点带完成码 | connectors/1 |
| `bot_ids_json` | TEXT | NOT NULL | 回调成功时授予 `read` 的 bot（JSON 数组，默认全部 bot，ADR-0290 §3）；同一外部账号再授权时忽略 | connectors/1 |
| `nonce_hash` | TEXT | NOT NULL | 一次性 nonce 的 SHA-256 hex；nonce 原文只在加密 `state` 里 | connectors/1 |
| `code_verifier` | TEXT | NOT NULL | PKCE verifier（S256）；消费即清空（空串），重放拿不到 | connectors/1 |
| `redirect_uri` | TEXT | NOT NULL | 本次授权用的共用回调地址（换 token 时原样回传） | connectors/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending', 'confirming', 'active', 'failed')) | `pending` 等回调 · `confirming` 新账号待发起端确认（v54，凭据暂存在 `held_*`）· `active` 已落连接 · `failed` 拒绝 / 换 token 失败 / 换了账号 / 到上限；`pending` / `confirming` 过了 `expires_at` 读出来即 `expired`（不落库）。消费时先置 `failed/error`，成功再改，进程中途被驱逐也不会卡在 pending | connectors/1 |
| `connection_id` | TEXT |  | 仅 `active`：落成的连接 | connectors/1 |
| `reconnected` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(reconnected IN (0, 1)) | 仅 `active`：1 = 同一外部账号写回了已有连接 | connectors/1 |
| `failure` | TEXT | CHECK(failure IN ('denied', 'error', 'account_mismatch', 'limit', 'account_taken')) | 仅 `failed`：`denied`（所有者在授权页取消）/ `account_mismatch`（重新授权时登录了另一个账号）/ `limit`（该 connector 已到连接数上限）/ `account_taken`（v79：Telegram 账号已绑给别的 Sigla 账号，1:1，ADR-0306 §3）/ `error` | connectors/1 |
| `created_at` | TEXT | NOT NULL | 建立时间 | connectors/1 |
| `expires_at` | TEXT | NOT NULL | 建立 + 10 分钟（与 `state` 有效期同长）；转 `confirming` 时从回调那一刻重算 10 分钟 | connectors/1 |
| `target_connection_id` | TEXT |  | 重新授权的目标连接（Reconnect，v54）：回调换来的外部账号不是它的 → `account_mismatch`；新建为 NULL | connectors/1 |
| `return_origin` | TEXT |  | web 发起端的 origin（发起请求的 `Origin`，已核 CORS 白名单）：「已完成」页落在它下面、经同源广播把完成码交回发起页；其余端 NULL | connectors/1 |
| `pending_connection_id` | TEXT |  | `confirming` 时预分配的连接 id：暂存凭据的 AAD 已绑它，确认时原样落成连接 | connectors/1 |
| `held_ciphertext` | BLOB |  | 暂存的密封凭据密文（AES-256-GCM，AAD 绑所有者与 `pending_connection_id`）；确认 / 取消 / 失败 / 过期即清空 | connectors/1 |
| `held_nonce` | BLOB |  | 暂存凭据的 IV；同上随结论清空 | connectors/1 |
| `held_dek_wrapped` | BLOB |  | 暂存凭据的 DEK（KEK 包裹）；同上随结论清空 | connectors/1 |
| `held_kek_version` | INTEGER |  | 包裹 DEK 的 KEK 版本；同上随结论清空 | connectors/1 |
| `held_expires_at` | TEXT |  | 暂存 access token 的到期时刻（非 secret） | connectors/1 |
| `external_subject` | TEXT |  | 回调读到的外部账号主体（Google `sub`）：确认时落进连接，同一 connector 内唯一 | connectors/1 |
| `external_account` | TEXT |  | 外部账号显示名（邮箱）：`confirming` 只给出示了完成码的读；`active` 时为落成连接的账号 | connectors/1 |
| `scopes_json` | TEXT |  | 回调实际授予的 scope（JSON 数组） | connectors/1 |
| `completion_hash` | TEXT |  | 完成码的 SHA-256 hex（原文只经发起端通道到达）；确认 / 查看待确认账号必须出示，常量时间比较；随结论清空 | connectors/1 |
| `grant_bot_id` | TEXT |  | 开写的增量授权（SIGLA-2394，ADR-0290 §4）：`PUT /connections/:id/grants/:botId` 升 Write 而连接缺写 scope 时建草稿记下这个 bot；回调拿到写 scope 即把它的授予落为 `write`，没拿到（同意页取消写那一项）草稿记 `failed/denied`、授予不变。新建 / 重新授权为 NULL | connectors/1 |

### `conn_connection_grants` — 连接授予

每个（连接, bot）的**授予**（ADR-0290 §3）：`read` 只暴露只读 tool、`write` 读写都暴露；**没有行 = off**（该 bot 看不到这个连接的任何 tool，也不进它的系统提示连接名单）。HL 的 `write` 只表示能造交易意图，能否自动执行仍归交易策略。新 bot 的初始授予：HL 取模板默认（`write`），其余连接 `read`。

聚合：Connection · 主键：(connection_id, bot_id) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `connection_id` | TEXT | PK · FK→conn_connections.connection_id ON DELETE CASCADE | 哪个连接 | connectors/1 |
| `bot_id` | TEXT | PK | 哪个 bot | connectors/1 |
| `level` | TEXT | NOT NULL · CHECK(level IN ('read', 'write')) | `read` / `write`（`off` 不存行） | connectors/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次改级别的时间 | connectors/1 |
| `write_mode` | TEXT | NOT NULL · DEFAULT 'ask' · CHECK(write_mode IN ('ask', 'auto_own')) | 对外写确认方式（ADR-0290 §3）：`ask`（缺省，每次确认）/ `auto_own`（自有写自动执行，放行条件归 SIGLA-2395，落地前闸仍要确认）。只在 `level = write` 上有意义；HL 不适用（资金写的自动执行归交易策略）。`setGrants` 不给即保留原值 | connectors/1 |

索引：
- conn_connection_grants_bot (bot_id)

### `conn_connection_secrets` — 连接凭据

一个连接一行密封凭据（ADR-0289 §3 / §6，SIGLA-2391）：信封加密，KEK（Secrets Store）包每次写入新生成的 DEK，两层 AAD 绑用途 + 所有者 + 连接（`credentialEnvelope.sealEnvelope` 的 `connection_secret` 用途）。明文（access / refresh token）只在 `ConnectorHttp` 取 token 那一次解出，不缓存、不出 DO。删连接即级联删行（DEK 随之消失）。

聚合：Connection · 主键：(connection_id) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `connection_id` | TEXT | PK · FK→conn_connections.connection_id ON DELETE CASCADE | 所属连接（PK，外键 `conn_connections`，`ON DELETE CASCADE`） | connectors/1 |
| `generation` | INTEGER | NOT NULL · CHECK(generation >= 1) | 凭据代际，从 1 起每次写 +1：刷新落库按它 compare-and-swap（代际已变即丢弃本次结果、改读库里的新 token，ADR-0289 §6） | connectors/1 |
| `secret_ciphertext` | BLOB | NOT NULL | AES-256-GCM(DEK) 后的版本化 JSON `{ v, accessToken, refreshToken }` | connectors/1 |
| `secret_nonce` | BLOB | NOT NULL | 密文层 IV（12 字节），每次写新生成 | connectors/1 |
| `dek_wrapped` | BLOB | NOT NULL | 被 KEK 包裹的 DEK：`iv(12) ‖ ct(32 + tag 16)` | connectors/1 |
| `kek_version` | INTEGER | NOT NULL | 包 DEK 的 KEK 版本；读时发现旧版本即就地重包（`rewrap`，不动代际） | connectors/1 |
| `expires_at` | TEXT |  | access token 到期时刻（非 secret）：到期前 5 分钟内取 token 即先刷新，不必先解密；NULL = 不知道（按已到期处理） | connectors/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次写入（授权 / 刷新） | connectors/1 |

### `conn_connections` — 连接

所有者的**连接**（ADR-0289 §3）：一个外部账号一行，只存非 secret 元数据。HL 在 v51 迁移时种一行（id 与别名都固定 `hl`，所有者自己的交易账户，不可断开）；OAuth connector（v1 起 `google_calendar`，SIGLA-2391）的连接由授权回调落地，凭据另存 `conn_connection_secrets`。`disconnected` 行保留别名供历史卡片显示，不再进 tool 暴露。

聚合：Connection · 主键：(connection_id) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `connection_id` | TEXT | PK | 连接 ID：HL 固定 `hl`，其余为服务端生成的 UUID | connectors/1 |
| `connector_id` | TEXT | NOT NULL | Connector 清单 id（`hl` / `google_calendar` / `mcp_<slug>`…） | connectors/1 |
| `alias` | TEXT | NOT NULL · CHECK(length(alias) BETWEEN 1 AND 32 AND alias NOT GLOB '*[^a-z0-9-]*') | **别名** `[a-z0-9-]{1,32}`，同 connector 内唯一；tool 入参 `connection` 枚举即它 | connectors/1 |
| `external_account` | TEXT |  | 外部账号标识（邮箱 / workspace 名…）；HL 为 NULL（就是所有者自己的账户） | connectors/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('active', 'needs_reauth', 'disconnected')) | `active` / `needs_reauth` / `disconnected`（ADR-0289 §7） | connectors/1 |
| `created_at` | TEXT | NOT NULL | 建立时间；列表按它排（HL 恒第一） | connectors/1 |
| `external_subject` | TEXT |  | 外部账号主体（Google `sub`）：同一 connector 内唯一（部分唯一索引 `conn_connections_external_subject`）——同一账号再授权写回同一行（ADR-0289 §9）。HL 为 NULL | connectors/1 |
| `scopes_json` | TEXT | NOT NULL · DEFAULT '[]' | 实际授予的 scope（JSON 字符串数组，用户可能在同意页取消勾选，ADR-0289 §5）；tool 调用前按清单 `oauth.readScopes` 比对，不够回 `connection_needs_scope`。HL 为 `[]` | connectors/1 |
| `reauth_notified_at` | TEXT |  | Routine 撞上 `needs_reauth` 时推送 `connection_needs_reauth` 的去重点（v54，ADR-0289 §7：24 h 内同一连接只推一次）；重新授权成功 / 断开即清空 | connectors/1 |

索引：
- UNIQUE (约束) (connector_id, alias)
- UNIQUE conn_connections_external_subject (connector_id, external_subject) WHERE external_subject IS NOT NULL

种子行：`[{"connection_id":"hl","connector_id":"hl","alias":"hl","external_account":null,"status":"active","created_at":"2026-11-22T15:04:39.169Z","external_subject":null,"scopes_json":"[]","reauth_notified_at":null}]`

### `conn_connector_tool_calls` — connector 调用出处账

**connector 调用出处账**（SIGLA-2398，ADR-0299 §2 §3、ADR-0298 §2）：每次非 venue connector tool 调用（读与对外写建卡）记一行——哪个 bot、哪个 connector、哪个连接、何时。用于 30 天过期水位（日常生命周期节拍把到期调用的 tool part 换占位）、断开即清（断开事务里标上、随后换占位）与每所有者每 connector 每 UTC 日调用上限。只记出处，不存入参与输出。

聚合：ConnectorContent · 主键：(seq) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `seq` | INTEGER | PK | 行号主键（tool 调用 id 由模型服务商生成、不保证全局唯一） | connectors/1 |
| `tool_call_id` | TEXT | NOT NULL | 线程里 tool part 的调用 id：换占位时按它在热尾 / 归档里找消息，对外写审批按 `source_tool_call_id` 对上 | connectors/1 |
| `bot_id` | TEXT | NOT NULL | 发起调用的 bot（应用层约束，不挂外键；删 bot 由 `ConnectionRepository.removeBot` 清） | connectors/1 |
| `connector_id` | TEXT | NOT NULL | connector id（每日上限按它计数） | connectors/1 |
| `connection_id` | TEXT | NOT NULL | 用的连接（逻辑引用，不加外键：断开的连接行保留）；断开即清按它找 | connectors/1 |
| `tool` | TEXT | NOT NULL | tool 名 | connectors/1 |
| `called_at` | TEXT | NOT NULL | 调用时间（放行那一刻）：过期水位与每日计数都按它 | connectors/1 |
| `clear` | TEXT | CHECK(clear IS NULL OR clear IN ('expired', 'disconnected')) | 待换的占位：NULL = 还没标；`expired`（日常节拍到期）/ `disconnected`（断开事务里标） | connectors/1 |
| `cleared_at` | TEXT |  | tool part 与对外写审批已换占位（或线程里已找不到）的时间；NULL = 还没换 | connectors/1 |

表级 CHECK：`cleared_at IS NULL OR clear IS NOT NULL`

索引：
- conn_connector_tool_calls_bot (bot_id, tool_call_id)
- conn_connector_tool_calls_called (connector_id, called_at)
- conn_connector_tool_calls_connection (connection_id)
- conn_connector_tool_calls_pending (called_at) WHERE cleared_at IS NULL

### `conn_drive_files` — Drive 文件清单

Google Drive 连接下 bot 能碰的文件（SIGLA-2401，ADR-0291 §3.3）：`drive.file` scope 下只有所有者在 Picker 里选过的、或 bot 自己建的文件；这张表就是 bot 视野的权威，`google_drive__*` 读写 tool 只认表里的 id（Google 那边碰巧看得到的别的 id 也拒）。名字 / 类型 / 共享状态在选中（`DrivePickerService.complete`）与建卡、执行前（`googleDriveWrites` 的前置核验）向 Drive `files.get` 核过后写回。断开即删（连接行保留）。

聚合：Connection · 主键：(connection_id, file_id) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `connection_id` | TEXT | PK · FK→conn_connections.connection_id ON DELETE CASCADE | 所属 Google Drive 连接（外键 `conn_connections`，`ON DELETE CASCADE`） | connectors/1 |
| `file_id` | TEXT | PK · CHECK(length(file_id) BETWEEN 1 AND 200) | Drive 文件 id（base64url，1–200 字符，CHECK） | connectors/1 |
| `name` | TEXT | NOT NULL · CHECK(length(name) <= 400) | 文件名（对方内容，按 ADR-0292 §2 是 (c)：给模型时按 untrusted 包裹，壳上按纯文本显示）；以 Drive 最近一次核到的为准 | connectors/1 |
| `mime_type` | TEXT | NOT NULL · CHECK(length(mime_type) <= 200) | Drive mimeType；Docs / Sheets 之外的只列出、不能读写 | connectors/1 |
| `source` | TEXT | NOT NULL · CHECK(source IN ('picked', 'created')) | `picked` = 所有者在 Picker 里选的 · `created` = bot 经 `create_doc` / `create_sheet` 建的；再选一次不改来路 | connectors/1 |
| `shared` | INTEGER | NOT NULL · CHECK(shared IN (0, 1)) | 1 = 别人也看得到（共享过或不是所有者自己的文件，缺字段按看得到）：自有写按共享目标（`own_write_shared_target`）只走人审，自动执行时再核一次 | connectors/1 |
| `added_at` | TEXT | NOT NULL | 进清单的时刻（再选 / 刷新不改） | connectors/1 |

### `conn_drive_picker_sessions` — Drive Picker 会话

「添加文件」页的一次性票据（SIGLA-2401）：发起端经 `POST /connections/:id/picker` 拿到 bot 域名下 `/connect/drive-picker#t=<owner>.<ticket>`，在系统浏览器里打开。票据只存 SHA-256，10 分钟；`issued → opened`（页面领一次 Picker 配置与 access token）→ `done`（交回选择一次），推进在一个事务里按状态 + 未过期核。

聚合：Connection · 主键：(ticket_hash) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `ticket_hash` | TEXT | PK | SHA-256(`sigla-bot:drive-picker:` + 票据) 的 hex（PK）；票据原文只在发起端 URL fragment 里 | connectors/1 |
| `connection_id` | TEXT | FK→conn_connections.connection_id ON DELETE CASCADE · NOT NULL | 要往哪个 Drive 连接里加文件（外键 `conn_connections`，`ON DELETE CASCADE`） | connectors/1 |
| `client` | TEXT | NOT NULL · CHECK(client IN ('web', 'mobile', 'desktop')) | 发起端 `web \| mobile \| desktop`：决定选完回哪（关窗 / 本网络 App 的 `<scheme>://connections/done` / 桌面深链） | connectors/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('issued', 'opened', 'done')) | `issued` 刚发 · `opened` 页面已领过 token · `done` 已交回选择；只能按此顺序各推进一次 | connectors/1 |
| `expires_at` | TEXT | NOT NULL | 发出后 10 分钟；过期的在下一次发票据时顺手删 | connectors/1 |
| `created_at` | TEXT | NOT NULL | 发出时刻 | connectors/1 |

### `conn_external_write_executions` — 对外写执行账本

**对外写执行账本**（SIGLA-2394，ADR-0290 §5）：一张 `external_write` 审批至多一次尝试，状态迁移与 venue 写同形（`nextExternalWriteExecution`）——`submitted` 在发请求前一刻置位，之后中断 / 结果不明的收成 `unresolved`、永不重发（回执叫所有者去对方服务核对）；`pending` 才能确定没发出。只记对方返回的对象 id，不存正文。新建日历事件的 Google 事件 id 由审批 id 派生（幂等键）。

聚合：ExternalWriteExecution · 主键：(approval_id) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `approval_id` | TEXT | PK | 对应的 `external_write` 审批（逻辑引用，主键：一张审批一次尝试） | connectors/1 |
| `bot_id` | TEXT | NOT NULL | 提出它的 bot（应用层约束，不挂外键）；删 bot 由 `ConnectionRepository.removeBot` 同事务清 | connectors/1 |
| `connection_id` | TEXT | NOT NULL | 执行时用的连接（逻辑引用，不加外键：断开的连接行保留） | connectors/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending', 'submitted', 'settled', 'unresolved')) | pending（已登记、确定没发出）→ submitted → settled \| unresolved | connectors/1 |
| `outcome_json` | TEXT | CHECK(outcome_json IS NULL OR json_valid(outcome_json)) | settled / unresolved 的结论（`ExternalWriteResult`：成功只有对方对象 id，失败是错误码 + 说明）；pending / submitted 为 NULL（表级 CHECK） | connectors/1 |
| `created_at` | TEXT | NOT NULL | 登记时间（批准后、重跑闸通过） | connectors/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次推进时间 | connectors/1 |
| `submitted_at` | TEXT |  | 置 submitted 的那一刻；没发出过为 NULL | connectors/1 |
| `auto` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(auto IN (0, 1)) | 是否由策略（`policy`）自动放行执行：当日自有写自动上限按它计数（原先 JOIN 核心的审批表，SIG-143 起 connectors 不读别的命名空间的表） | connectors/1 |
| `source_run_id` | TEXT |  | 提出它的 Run（逻辑引用）：污染下自动写的每 Run 上限按它计数；无 Run 来源为 NULL | connectors/1 |
| `tainted` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(tainted IN (0, 1)) | 审批落库的污染来源是否非空（ADR-0292 §6）：与 `auto` 一起算「污染下自动写」次数 | connectors/1 |

表级 CHECK：`(outcome_json IS NULL) = (status IN ('pending', 'submitted'))`

索引：
- conn_external_write_executions_bot (bot_id)

### `conn_mcp_oauth_clients` — MCP OAuth 客户端登记

远端 MCP connector 的 OAuth client 身份（SIGLA-2399，ADR-0289 §4 MCP）：每个授权服务器（issuer）一行。优先 CIMD——`client_id` 就是 Sigla 自己的 client metadata 文档 URL（`/oauth/client-metadata.json`）；授权服务器不支持 CIMD 时走 DCR（RFC 7591）注册一次、记下拿到的 `client_id`。只存公开客户端标识（PKCE、无 client secret），不是凭据。

聚合：Connection · 主键：(issuer) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `issuer` | TEXT | PK | 授权服务器的 issuer（RFC 8414 元数据里核过与配置全等，如 `https://mcp.notion.com`） | connectors/1 |
| `client_id` | TEXT | NOT NULL · CHECK(length(client_id) BETWEEN 1 AND 512) | 该授权服务器认的 client id：CIMD 时为 metadata 文档 URL，DCR 时为注册返回的 id；长度 1–512（CHECK） | connectors/1 |
| `registered_at` | TEXT | NOT NULL | 首次登记（或换注册）的时刻 | connectors/1 |

### `conn_mcp_oauth_pending` — 自加 MCP OAuth 授权暂存

新加 OAuth 自加 MCP 的授权草稿暂存的密封 URL（SIGLA-2406，ADR-0293 §2：URL 按凭据对待）。授权先于探测与保存（没 token 列不出 tool），回调换到 token 后与 URL 一起密封进草稿的暂存凭据、本行即删（`take`）。

聚合：Connection · 主键：(draft_id) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `draft_id` | TEXT | PK · FK→conn_connection_drafts.draft_id ON DELETE CASCADE | 所属授权草稿；草稿被删（取消 / 保留期外清扫）级联删本行 | connectors/1 |
| `connection_id` | TEXT | NOT NULL | 预分配的连接 id：密封的 AAD 绑它，保存时就用这个 id 落连接 | connectors/1 |
| `ciphertext` | BLOB | NOT NULL | 密封的 `{ url }`（信封加密，同 `conn_connection_secrets`） | connectors/1 |
| `nonce` | BLOB | NOT NULL | 信封 nonce | connectors/1 |
| `dek_wrapped` | BLOB | NOT NULL | 被 KEK 包裹的 DEK | connectors/1 |
| `kek_version` | INTEGER | NOT NULL | KEK 版本 | connectors/1 |
| `origin` | TEXT | NOT NULL · CHECK(length(origin) BETWEEN 1 AND 300) | server origin（明文，只用于回调时的出网边界） | connectors/1 |
| `host` | TEXT | NOT NULL · CHECK(length(host) BETWEEN 1 AND 253) | server host | connectors/1 |
| `created_at` | TEXT | NOT NULL | 建草稿的时刻 | connectors/1 |

### `conn_mcp_servers` — 自加 MCP server

所有者自加的远端 MCP server（SIGLA-2405，ADR-0293 §2–§4 / §9，ADR-0298 §5）：一个 server = 一个连接（connector id `mcp_<slug>`）。完整 URL 与 key 只在 `conn_connection_secrets` 的密封凭据里，这里只存 origin / host。删除 server 只把连接转 `disconnected`、销毁密封凭据，本行与 `conn_mcp_tools` 留作只读副本（历史卡片按它找回 origin 与 tool 名）。 SIGLA-2406 起认 `oauth2`：token 与完整 URL 同一份密封，这里只多存授权服务器 origin。

聚合：Connection · 主键：(connection_id) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `connection_id` | TEXT | PK · FK→conn_connections.connection_id ON DELETE CASCADE | 所属连接（外键 `conn_connections`，`ON DELETE CASCADE`） | connectors/1 |
| `slug` | TEXT | UQ · NOT NULL · CHECK(length(slug) BETWEEN 1 AND 24) | tool 前缀 `mcp_<slug>__`，1–24 位小写字母数字与连字符（服务端校验）；全所有者唯一，含已删除的（UNIQUE） | connectors/1 |
| `origin` | TEXT | NOT NULL · CHECK(length(origin) BETWEEN 1 AND 300) | server 的 origin（界面、卡片、审计、日志只显示它） | connectors/1 |
| `host` | TEXT | NOT NULL · CHECK(length(host) BETWEEN 1 AND 253) | server 的主机名：出网白名单只放它（`checkEgress`） | connectors/1 |
| `auth` | TEXT | NOT NULL · CHECK(auth IN ('none', 'api_key', 'oauth2')) | 认证方式：`none` / `api_key`（一个 header）/ `oauth2`（MCP 授权流，SIGLA-2406）；添加后不可改 | connectors/1 |
| `owner_note` | TEXT | NOT NULL · DEFAULT '' · CHECK(length(owner_note) <= 200) | 所有者备注（≤ 200 字）：`tool_search` 的组头与 BM25 只索引它和名字，不索引 server 的 description | connectors/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('active', 'needs_review')) | `active` / `needs_review`：Run 内首次连接比对冻结快照有任何差异即转待复核；变了的 tool 回 `mcp_tool_changed` | connectors/1 |
| `snapshot_hash` | TEXT | NOT NULL | 整份冻结快照的哈希（各 tool 冻结哈希按原名排序拼接再 SHA-256） | connectors/1 |
| `keep` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(keep IN (0, 1)) | 降档超额时所有者选了保留（ADR-0298 §5）；没选的按添加先后 | connectors/1 |
| `changed_notified_at` | TEXT |  | `mcp_server_changed` 推送的去重时刻：漂移比对发现差异时按 24 h 占位（`claimChangedNotice`）；SIGLA-2406 起重新冻结不清它，同一 server 24 h 内至多推一次 | connectors/1 |
| `created_at` | TEXT | NOT NULL | 添加（保存即冻结）的时刻 | connectors/1 |
| `auth_origin` | TEXT | CHECK(auth_origin IS NULL OR length(auth_origin) BETWEEN 1 AND 300) | 仅 `oauth2`：冻结的授权服务器 origin（首次授权时记下，ADR-0293 §4）；其余认证方式为 NULL（表级 CHECK 保证 oauth2 ⇔ 非空） | connectors/1 |
| `pending_auth_origin` | TEXT | CHECK(pending_auth_origin IS NULL OR length(pending_auth_origin) BETWEEN 1 AND 300) | 重新授权时发现授权服务器换了：新的 origin，同时 status 转 `needs_review`；复核前整台 server 的 tool 一律回 `mcp_tool_changed`，`refreeze` 把它变成 `auth_origin` 并清空。换回冻结的那台即清空 | connectors/1 |

表级 CHECK：`(auth = 'oauth2') = (auth_origin IS NOT NULL)`；`auth = 'oauth2' OR pending_auth_origin IS NULL`

索引：
- UNIQUE (约束) (slug)

### `conn_mcp_tools` — 自加 MCP tool 快照与叠加层

自加 MCP server 的逐 tool 冻结快照（原名 / 清洗名 / 规范化 description / 入参 schema / 冻结哈希 / 资金锁 / 超大）与所有者叠加层（启用、级别）。叠加层改动不重新冻结（ADR-0293 §4），diff 复核确认后整份重写。

聚合：Connection · 主键：(connection_id, remote_name) · 引入：connectors/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `connection_id` | TEXT | PK · FK→conn_mcp_servers.connection_id ON DELETE CASCADE | 所属 server（外键 `conn_mcp_servers`，`ON DELETE CASCADE`） | connectors/1 |
| `remote_name` | TEXT | PK · CHECK(length(remote_name) BETWEEN 1 AND 256) | server 给的原名（调用时发它） | connectors/1 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 64) | 清洗后的全名 `mcp_<slug>__<tool>`（≤ 64，同 server 内唯一） | connectors/1 |
| `position` | INTEGER | NOT NULL | `tools/list` 里的先后 | connectors/1 |
| `description` | TEXT | NOT NULL · CHECK(length(description) <= 4096) | 规范化后的 description（去控制 / 零宽 / 双向 / tag 字符、截 1024）：server 写的第三方文本，加载进上下文即污染 | connectors/1 |
| `input_schema_json` | TEXT | NOT NULL | server 给的入参 JSON Schema（原样交给模型） | connectors/1 |
| `read_only_hint` | INTEGER | NOT NULL · CHECK(read_only_hint IN (0, 1)) | annotation `readOnlyHint`：只作「server 声称只读」展示，不决定级别 | connectors/1 |
| `url_params` | INTEGER | NOT NULL · CHECK(url_params IN (0, 1)) | 入参里有 URL 类参数：下调成只读时复核页提示参数闸 | connectors/1 |
| `money_locked` | INTEGER | NOT NULL · CHECK(money_locked IN (0, 1)) | 疑似动钱（关键词 / 交易所域名，KV 名单）：级别锁在 `send`（CHECK） | connectors/1 |
| `oversized` | INTEGER | NOT NULL · CHECK(oversized IN (0, 1)) | 定义超过约 2k token：不可启用（CHECK） | connectors/1 |
| `hash` | TEXT | NOT NULL | 冻结哈希：原名 + 原始 description + inputSchema + annotations | connectors/1 |
| `enabled` | INTEGER | NOT NULL · CHECK(enabled IN (0, 1)) | 所有者启用了（默认开，超大的恒关） | connectors/1 |
| `level` | TEXT | NOT NULL · CHECK(level IN ('send', 'own', 'read')) | 所有者给的影响级别 `send` / `own` / `read`（初值 `send`） | connectors/1 |

表级 CHECK：`enabled = 0 OR oversized = 0`；`level = 'send' OR money_locked = 0`

索引：
- UNIQUE (约束) (connection_id, name)

### `model_access` — 模型接入方式（单行）

所有者级的**模型接入**：`hosted`（托管模型，扣**模型额度**）或 `byok`（用**模型凭证**，不扣额度）。没有行 = `hosted`（新所有者缺省）；保存凭证即切 `byok`、删凭证回 `hosted`（ADR-0239 §1）。v18 存量迁移：有凭证的补一行 `byok`。

聚合：ModelAccess · 主键：(id) · 引入：model_access/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 固定为 1 | model_access/1 |
| `mode` | TEXT | NOT NULL · CHECK(mode IN ('hosted','byok')) | `hosted` / `byok` | model_access/1 |
| `changed_at` | TEXT | NOT NULL | 最近一次真的切换的时间（同值不写）；迁移补行取凭证的 `updated_at` | model_access/1 |

### `model_credentials` — 模型凭证

所有者自带的 LLM 访问（**模型凭证**）：每行一份，provider + 加密的 API key，所有 bot 共用。每个预设服务商至多一份，自定义端点可多份（ADR-0241）。只写不读：明文 key 只在 DO 内存里解密发请求那一刻存在。删除 = 删行，这份凭证的 DEK 随之销毁。

聚合：ModelCredential · 主键：(id) · 引入：model_access/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 凭证 id（ULID；v23 搬来的老行是随机 hex），不透明 | model_access/1 |
| `provider` | TEXT | FK→model_providers.provider · NOT NULL | LLM provider；`custom` = 自定义端点（可多份，端点三列有值，SIGLA-1996） | model_access/1 |
| `key_ciphertext` | BLOB | NOT NULL | API key 密文（AES-GCM，这份凭证独立的 DEK 加密，AAD 绑 `user_id`） | model_access/1 |
| `key_nonce` | BLOB | NOT NULL | 上面密文的 IV | model_access/1 |
| `dek_wrapped` | BLOB | NOT NULL | 被 Secrets Store KEK 包裹的独立 DEK | model_access/1 |
| `kek_version` | INTEGER | NOT NULL | 包裹时用的 KEK 版本；KEK 轮换后惰性重包 | model_access/1 |
| `key_last4` | TEXT | NOT NULL | key 末 4 位，设置页展示用 | model_access/1 |
| `status` | TEXT | NOT NULL · DEFAULT 'ok' · CHECK(status IN ('ok','invalid_key','out_of_credit')) | **凭证状态**；保存 / 换 key 后回到 ok，模型调用归一出 `invalid_key` / `out_of_credit` 时改写 | model_access/1 |
| `status_changed_at` | TEXT | NOT NULL | 状态最近一次真正变化的时间（同值不写） | model_access/1 |
| `created_at` | TEXT | NOT NULL | **当前这把 key** 的录入时间；换 key 即重置 | model_access/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次写入时间 | model_access/1 |
| `region` | TEXT | CHECK(region IS NULL OR region IN ('intl','cn')) | 验活时先通过的**区域**（`intl` / `cn`），模型调用都发到那里；NULL = 这家不分区。保存和换 key 时写，只有 Kimi 对外显示（ADR-0241 §6） | model_access/1 |
| `endpoint_name` | TEXT | CHECK((provider = 'custom') = (endpoint_name IS NOT NULL)) | 自定义端点的名称（用户填，缺省为域名）；只有 provider = custom 有值，CHECK 守同生同灭（SIGLA-1996） | model_access/1 |
| `endpoint_base_url` | TEXT | CHECK((provider = 'custom') = (endpoint_base_url IS NOT NULL)) | 自定义端点的 Base URL：已过校验（HTTPS、非 IP 字面量、非内网名）并规范化，无末尾斜杠；只有 provider = custom 有值 | model_access/1 |
| `endpoint_models_json` | TEXT | CHECK((provider = 'custom') = (endpoint_models_json IS NOT NULL)) | 自定义端点选中的模型 id（JSON 字符串数组，非空、去重，每个都通过了带 tool 的验活）；只整列读写，不按内容查询 | model_access/1 |

索引：
- UNIQUE model_credentials_one_per_preset (provider) WHERE provider <> 'custom'

### `model_providers` — 模型 provider 参照表

**模型凭证**可用的 provider 集合。会增长（ADR-0241），所以用参照表 + FK，由迁移写入，运行时只读；是否对用户开放另看 `ENABLED_PROVIDERS`。

聚合：ModelCredential · 主键：(provider) · 引入：model_access/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `provider` | TEXT | PK | provider 键，与 `MODEL_PROVIDERS` 一致 | model_access/1 |

### `model_slots` — 模型槽

所有者 BYOK 下两个**模型槽**各选的「凭证 + 模型 id」，可跨凭证。两行恒同时存在或同时不存在；巡检槽「同对话模型」存成和对话槽相同的选择。第一份凭证保存时填，之后加凭证不动。

聚合：ModelCredential · 主键：(slot) · 引入：model_access/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `slot` | TEXT | PK · CHECK(slot IN ('chat','check')) | `chat` = 对话槽，`check` = 巡检槽 | model_access/1 |
| `credential_id` | TEXT | FK→model_credentials.id · NOT NULL | 选中的凭证 | model_access/1 |
| `model_id` | TEXT | NOT NULL | 选中的模型 id（须在 `MODEL_CATALOG` 白名单内） | model_access/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次改槽时间 | model_access/1 |

### `outbox` — 推送 outbox

Bot 推送意图（topic `bot_push`）。`PushService` 判完冷却 / 配额后与计配额同一同步段入表，所有者 DO 的投递节拍（Agents SDK schedule `drainPushOutbox`）里 `drainOutbox` 按 `pushLaneOf` 投进 txn 车道，投成功即删行（`@sigla/durable-work`，ADR-0330 §3，SIG-131）。

聚合：Outbox · 主键：(id) · 引入：outbox/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 行 id = 投出信封的 `id`（UUID），消费方按它或载荷的 `intentId` 去重 | outbox/1 |
| `topic` | TEXT | NOT NULL | topic 名；本 DO 只有 `bot_push`（sink 在 `apps/bot/src/platform/outboxSinks.ts`） | outbox/1 |
| `coalesce_key` | TEXT |  | 合并键：只有声明了 `coalesceKey` 的 topic 才有值；推送 topic 不合并，恒 NULL | outbox/1 |
| `payload_json` | TEXT | NOT NULL | 入表时已过 `BotPushIntentSchema` 校验的意图 JSON：模板键 + 事件类型 + 币种 + bot 名 + 不透明 ID（不含金额 / 方向 / 模型文本） | outbox/1 |
| `trace_json` | TEXT |  | 入表时的 `TraceCarrier` JSON；SIG-55 / SIG-56 接线前恒 NULL | outbox/1 |
| `created_at` | INTEGER | NOT NULL | 首次入表时刻（ms） | outbox/1 |
| `due_at` | INTEGER | NOT NULL | 下次可投时刻（ms）：入表 = 当刻，失败后 = 当刻 + 指数退避（含抖动，封顶 10 分钟） | outbox/1 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 | 已失败次数；满 `maxAttempts`（默认 12）置 dead | outbox/1 |
| `last_error` | TEXT |  | 最近一次失败的异常类名（不记 message）；成功前为 NULL 或上次失败值 | outbox/1 |
| `dead_at` | INTEGER |  | 置 dead 的时刻；NULL = 还在投。dead 行不再被取、不算下次到期，留表供运营查看 | outbox/1 |

索引：
- UNIQUE outbox_coalesce (topic, coalesce_key) WHERE coalesce_key IS NOT NULL AND dead_at IS NULL
- outbox_due (due_at) WHERE dead_at IS NULL

### `routine_condition_states` — 条件运行状态

条件触发器里每个**条件**一行的运行状态：是否**待命**、下次检查是否只定基线、上次读数。新建条件 Routine 或触发器变化时**整组删掉重建**；Routine 关了又开、所有者恢复 / 唤醒时整组回到「待命 + 首检定基线」。

聚合：Routine · 主键：(routine_id, idx) · 引入：routines/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `routine_id` | TEXT | PK · FK→routine_routines.routine_id ON DELETE CASCADE | 所属 Routine；删 Routine 级联删 | routines/1 |
| `idx` | INTEGER | PK | 条件在 `trigger_json.conditions` 里的下标（0 起） | routines/1 |
| `armed` | INTEGER | NOT NULL · CHECK(armed IN (0,1)) | 1 = 待命：成立才算命中；命中后置 0，指标越过回差退回另一侧才重新置 1 | routines/1 |
| `baseline_pending` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(baseline_pending IN (0,1)) | 1 = 下一次检查只定基线（记价格窗口起点 / 仓位快照）、不算命中；重建 / 恢复 / 唤醒时置 1 | routines/1 |
| `snapshot_json` | TEXT |  | 上次读数（仓位异动对比用，形状过 `ConditionSnapshotSchema`）；重建后为 NULL | routines/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次检查写入或重置的时间 | routines/1 |

### `routine_routines` — Routine

归属某个 bot 的例行工作（**Routine**）：一个**触发器** + 一段任务 + 一个模型槽。用户只表达开 / 关；是否**生效**还取决于凭证、所有者状态、全局暂停，这些变化都不改写本行。删除 = 硬删，条件状态级联删，它产生过的 Run 保留并把 `routine_id` 置 NULL。

聚合：Routine · 主键：(routine_id) · 引入：routines/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `routine_id` | TEXT | PK | Routine ID（UUIDv7） | routines/1 |
| `bot_id` | TEXT | NOT NULL | 所属 bot；删 bot 级联删 | routines/1 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 40) | 名字（1–40 字） | routines/1 |
| `task` | TEXT | NOT NULL · CHECK(length(task) <= 2000) | 要 bot 去做的事（≤ 2000 字），命中 / 到点时作为 Run 的输入 | routines/1 |
| `trigger_json` | TEXT | NOT NULL | 触发器（定时 / 条件），落库前与读出后都过 `TriggerSchema`，库里不存未校验的条件 | routines/1 |
| `model_slot` | TEXT | NOT NULL · CHECK(model_slot IN ('chat','check')) | 用哪个模型槽（chat / check） | routines/1 |
| `enabled` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(enabled IN (0,1)) | 用户的开关；1 = 开着（生效与否另算） | routines/1 |
| `next_fire_at` | TEXT |  | 定时触发器的下一次触发时刻（应用层按时区 / DST 算）；条件触发器或撤掉 schedule 时为 NULL | routines/1 |
| `last_checked_at` | TEXT |  | 最近一次条件检查（成功或失败都记），退避从它起算；没检查过为 NULL | routines/1 |
| `last_error` | TEXT | CHECK(last_error IN ('rate_limited','upstream_error')) | 最近一次检查失败的原因码（`rate_limited` / `upstream_error`）；检查成功置 NULL | routines/1 |
| `last_pushed_at` | TEXT |  | 最近一次命中推送的时间，**冷却**（默认 1 h）据此判；没推过为 NULL | routines/1 |
| `created_at` | TEXT | NOT NULL | 创建时间 | routines/1 |
| `updated_at` | TEXT | NOT NULL | 用户侧配置最近变更时间（改名 / 任务 / 触发器 / 开关）；检查与推送不动它 | routines/1 |
| `check_failures` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(check_failures >= 0) | 检查连续失败次数，指数退避与「连续 3 次在线程提示一次」用；成功清零 | routines/1 |
| `task_source_run_id` | TEXT |  | task 的来源 Run（SIGLA-2027）：对话确认卡（`propose_routine` / `propose_routine_update`）落库或改 task 时记提出它的 Run；表单自建、模板、用户在表单里改过 task 文字为 NULL。不设外键，Run 过保留期清掉后仍留 id | routines/1 |
| `task_untrusted` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(task_untrusted IN (0, 1)) | task 来源不可信（0 / 1，SIGLA-2027）：批准确认卡那一刻判定（提案时污染 / 端点，或来源 Run 污染、端点来源、查不到）。1 = 这条 Routine 的 Run 按污染处理、写意图带 `routine_task_untrusted` 人审，直到用户在表单里改了 task 的文字才清回 0 | routines/1 |
| `desktop_node_id` | TEXT |  | 「允许使用你的电脑」（SIGLA-2259，规格 §6，ADR-0267 §2）：NULL = 关，否则是绑定的一台电脑的 `node_id`（逻辑引用 `xt_desktop_nodes.node_id`，不设外键）。绑定的电脑被移除后**保留原 id**，可见条件随之不成立、`desktop` 包对这条 Routine 消失；界面按执行端列表判「已移除」 | routines/1 |

索引：
- routine_routines_bot (bot_id)

### `routine_webhook_daily_accepts` — webhook 日量计数

每 Routine 每 UTC 日接受（accepted + queued）的来件数（SIGLA-2444，ADR-0305 §7 日量层）：与写来件同一事务 +1，达到 KV `webhook.dailyAcceptedPerRoutine`（缺省 200）后来件回 429 `DAILY_LIMIT`、记 `daily_limit`。不从 `routine_webhook_deliveries` 现数——那张表每 Routine 只留 200 条、其他结局也占位。

聚合：Routine · 主键：(routine_id, utc_day) · 引入：routines/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `routine_id` | TEXT | PK · FK→routine_routines.routine_id ON DELETE CASCADE | 所属 Routine；删 Routine 级联删 | routines/1 |
| `utc_day` | TEXT | PK · CHECK(length(utc_day) = 10) | 来件收到时刻的 UTC 日（`YYYY-MM-DD`） | routines/1 |
| `accepted` | INTEGER | NOT NULL · CHECK(accepted >= 0) | 当日已接受封数；`daily_limit` / `busy` / `duplicate` 等不计 | routines/1 |

### `routine_webhook_day_notices` — webhook 每日首次提示标记

`stale` / `busy` / `daily_limit` 三种结局不推送（SIGLA-2446，ADR-0305 §8），每 Routine 每 UTC 日每种至多一行：插入成功 = 当日首次，线程系统提示（Routine 视图 `webhook.todayNotices`）与 `daily_limit` 的所有者级系统通知都只按它出一次；冲突即已出过。

聚合：Routine · 主键：(routine_id, utc_day, kind) · 引入：routines/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `routine_id` | TEXT | PK · FK→routine_routines.routine_id ON DELETE CASCADE | 所属 Routine；删 Routine 级联删 | routines/1 |
| `utc_day` | TEXT | PK · CHECK(length(utc_day) = 10) | 结局发生时刻的 UTC 日（`YYYY-MM-DD`） | routines/1 |
| `kind` | TEXT | PK · CHECK(kind IN ('stale', 'busy', 'daily_limit')) | 结局种类：`stale`（信号过期 / 排队超 5 min）· `busy`（FIFO 满）· `daily_limit`（日量顶满） | routines/1 |
| `noticed_at` | TEXT | NOT NULL | 当日首次占位时刻；线程提示按它排先后 | routines/1 |

### `routine_webhook_dedupe` — webhook 去重键

入站 webhook 的去重表（SIGLA-2441，ADR-0305 §2）：作用域 (routine, 来源, 键)，与写来件、分配 run_id 同一 SQLite 事务；窗口内命中 ⇒ 回原 run_id、不起第二个 Run。轮换令牌不清。

聚合：Routine · 主键：(routine_id, dedupe_source, dedupe_key) · 引入：routines/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `routine_id` | TEXT | PK · FK→routine_routines.routine_id ON DELETE CASCADE | 所属 Routine；删 Routine 级联删 | routines/1 |
| `dedupe_source` | TEXT | PK · CHECK(dedupe_source IN ('idempotency_key', 'webhook_id', 'signal_id', 'body_sha256')) | 键来源（同 `routine_webhook_deliveries.dedupe_source`） | routines/1 |
| `dedupe_key` | TEXT | PK · CHECK(length(dedupe_key) BETWEEN 1 AND 200) | 键原值 | routines/1 |
| `delivery_id` | TEXT | NOT NULL | 首次接受的那封来件 | routines/1 |
| `run_id` | TEXT | NOT NULL | 首次接受时分配的 Run ID；重复来件回它 | routines/1 |
| `expires_at` | TEXT | NOT NULL | 窗口截止（24 h / body 哈希 60 s）；过了视同不存在，日拍清扫删除 | routines/1 |

索引：
- routine_webhook_dedupe_expiry (expires_at)

### `routine_webhook_deliveries` — 来件记录

**来件**（SIGLA-2439 / 2441，ADR-0305 §11）：MAC 通过、进了所有者 DO 的入站 webhook 请求（含设置页「发一条测试来件」）。脱敏原文 ≤ 64 KiB 存这里供派活与投递记录排查，**不是模型上下文**——Run 只经 `bot_runs.delivery_json` 引用那一封。信号解析结果与降级说明不落列，从原文现算（纯函数）。v62 重建（CHECK 放进 `too_large` / `queued`）。

聚合：Routine · 主键：(delivery_id) · 引入：routines/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `delivery_id` | TEXT | PK | 来件 ID（UUIDv7），202 回执里的 `deliveryId` | routines/1 |
| `routine_id` | TEXT | FK→routine_routines.routine_id ON DELETE CASCADE · NOT NULL | 收件的 Routine；删 Routine 级联删 | routines/1 |
| `received_at` | TEXT | NOT NULL | DO 收到的时刻 | routines/1 |
| `outcome` | TEXT | NOT NULL · CHECK(outcome IN ('accepted', 'queued', 'duplicate', 'stale', 'inactive', 'too_large', 'unknown_token', 'busy', 'daily_limit')) | 结局：`accepted`（起 Run）/ `duplicate`（窗口内重复，回原 runId）/ `stale`（信号 time 过期，422）/ `inactive`（Routine 不生效，409）/ `too_large`（413）；`queued` / `unknown_token` / `busy` / `daily_limit` 随令牌生命周期 / 限额票落地 | routines/1 |
| `run_id` | TEXT |  | 接受 / 入队时分配的 Run ID（202 回执的 `runId`）；duplicate 记原来那个；只有 accepted / queued / duplicate 有 | routines/1 |
| `content_type` | TEXT | CHECK(content_type IS NULL OR length(content_type) <= 200) | 请求的 Content-Type 原文（≤ 200 字，仅排查用，解码不看它） | routines/1 |
| `bytes` | INTEGER | NOT NULL · CHECK(bytes >= 0) | body 字节数；`too_large` 记声明值或读到放弃时的字节数（> 64 KiB） | routines/1 |
| `body_sha256` | TEXT | CHECK(body_sha256 IS NULL OR length(body_sha256) = 64) | 原始 body 字节的 SHA-256 十六进制；`too_large` 没读完 body 为 NULL | routines/1 |
| `body` | TEXT | NOT NULL | body 按 UTF-8 解码（非法字节替换）后、名叫 secret / token / password 的顶层键脱敏后的原文；`too_large` 为空串 | routines/1 |
| `dedupe_source` | TEXT | CHECK(dedupe_source IN ('idempotency_key', 'webhook_id', 'signal_id', 'body_sha256')) | 去重键来源：`idempotency_key` / `webhook_id`（header，24 h）/ `signal_id`（信号字段 id，24 h）/ `body_sha256`（60 s）；去重之前就结束的结局为 NULL | routines/1 |
| `dedupe_key` | TEXT | CHECK(dedupe_key IS NULL OR length(dedupe_key) BETWEEN 1 AND 200) | 去重键原值（header 超 128 字按 `sha256:<hex>` 存） | routines/1 |
| `source_ip` | TEXT | CHECK(source_ip IS NULL OR length(source_ip) <= 64) | 来源 IP（`CF-Connecting-IP`）：投递记录排查陌生来源；测试来件为 NULL | routines/1 |
| `source_country` | TEXT | CHECK(source_country IS NULL OR length(source_country) <= 8) | 来源国家（`request.cf.country`）；本地 / 测试来件为 NULL | routines/1 |
| `test` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(test IN (0, 1)) | 1 = 设置页「发一条测试来件」模拟的（不经公网入口），来件卡与投递记录标「测试」 | routines/1 |

表级 CHECK：`(outcome IN ('accepted', 'queued', 'duplicate')) = (run_id IS NOT NULL)`；`(dedupe_source IS NULL) = (dedupe_key IS NULL)`；`outcome = 'too_large' OR body_sha256 IS NOT NULL`

索引：
- routine_webhook_deliveries_by_routine (routine_id, received_at)

### `routine_webhook_tokens` — Routine webhook 令牌

webhook 触发器 Routine 的路径令牌（SIGLA-2439，ADR-0305 §3）。只存 `SHA-256(raw)` 与末 4 位，完整地址只在「生成地址」回执里出现一次。重新生成 = 轮换（旧的立即作废、无宽限期）；撤销 / 触发器改离 webhook 只写 `revoked_at`。

聚合：Routine · 主键：(token_hash) · 引入：routines/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `token_hash` | TEXT | PK · CHECK(length(token_hash) = 64) | 令牌原文的 SHA-256 十六进制（64 字符）；入口验过 MAC 后按它找 Routine | routines/1 |
| `routine_id` | TEXT | FK→routine_routines.routine_id ON DELETE CASCADE · NOT NULL | 所属 Routine；删 Routine 级联删 | routines/1 |
| `key_version` | INTEGER | NOT NULL · CHECK(key_version >= 1) | 签它的 MAC key 版本（`ROUTINE_WEBHOOK_MAC_KEYS` 环，= URL 的 `/v<n>/`） | routines/1 |
| `last4` | TEXT | NOT NULL · CHECK(length(last4) = 4) | 令牌原文末 4 位，设置面掩码展示 `••••<last4>` | routines/1 |
| `created_at` | TEXT | NOT NULL | 签发时刻（设置面「生成时间」） | routines/1 |
| `revoked_at` | TEXT |  | 作废时刻；NULL = 当前有效。作废行留 30 天把旧 alert 的请求归到原 Routine，之后日拍清扫删除（SIGLA-2441） | routines/1 |

索引：
- UNIQUE routine_webhook_tokens_live (routine_id) WHERE revoked_at IS NULL

### `schema_migrations` — 迁移版本账

本 DO 各命名空间已跑过的 schema 版本，迁移 runner（`@sigla/do-sqlite` 的 `migrateNamespaces`，ADR-0327 §4）的唯一依据（不用 `PRAGMA user_version`）。表由 runner 自建；每跑完一版插一行，与该版 DDL 在同一事务里。

聚合：SchemaMigrations · 主键：(namespace, version) · 引入：runner

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `namespace` | TEXT | PK | 迁移集的命名空间（`outbox` / `bot`；能力 context 搬出后各占一个） | runner |
| `version` | INTEGER | PK | 该命名空间内的迁移版本号（各集从 1 起连续） | runner |
| `applied_at` | TEXT | NOT NULL | 该版在这个 DO 上执行的时间 | runner |

### `skill_blobs` — Skill 内容 blob

按内容寻址去重的文本（hash = 规范化文本的 SHA-256）：多个版本内容相同只存一份。无引用的 blob 在同一事务内回收（裁剪 / 硬删票启用）。

聚合：Skill · 主键：(hash) · 引入：skills/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `hash` | TEXT | PK · CHECK(length(hash) = 64) | 规范化文本的 SHA-256 hex | skills/1 |
| `text` | TEXT | NOT NULL | 规范化文本（UTF-8、LF、NFC、无 NUL） | skills/1 |
| `chars` | INTEGER | NOT NULL · CHECK(chars >= 0) | 码点数 | skills/1 |
| `bytes` | INTEGER | NOT NULL · CHECK(bytes >= 0) | UTF-8 字节数，物理存储配额按它计 | skills/1 |

### `skill_bot_scopes` — Skill 可见范围

「指定 bot」模式（`skill_entries.scope_mode = 'bots'`）下这份 skill 对哪些 bot 可见（ADR-0307 §1）；「全部 bot」模式没有行。只决定进不进某个 bot 的目录，不管权限。删 bot 前所有者 DO 先算出因此变空的 skill 并自动停用、写审计（集合留空，不退回全部 bot，§3.3）。

聚合：Skill · 主键：(skill_id, bot_id) · 引入：skills/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `skill_id` | TEXT | PK · FK→skill_entries.skill_id ON DELETE CASCADE | skill（外键，随条目级联删） | skills/1 |
| `bot_id` | TEXT | PK | 可见的 bot（外键，随 bot 级联删） | skills/1 |

索引：
- skill_bot_scopes_bot (bot_id)

### `skill_entries` — Skill 条目

所有者库里的 **Skill**（ADR-0307 §1 / §3.1）：一行一份，带库状态（启停、调用方式、锁定、目录描述、可见范围模式、`last_loaded_at`）；内容在 `skill_versions`。库状态永不进版本。启用、可被模型调用的条目进 system prompt 的 **Skill 目录**。

聚合：Skill · 主键：(skill_id) · 引入：skills/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `skill_id` | TEXT | PK | 条目 ID（UUIDv7），不可变；引用方（Run 溯源、线程索引）按它引用 | skills/1 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('owned', 'official')) | `owned` 所有者 skill / `official` 官方引用条目（官方 skill 票启用；当前只有 `owned`） | skills/1 |
| `official_key` | TEXT | CHECK(official_key IS NULL OR length(official_key) BETWEEN 1 AND 64) | 官方 skill 的 key；只 `official` 有 | skills/1 |
| `name` | TEXT | UQ · CHECK(name IS NULL OR length(name) BETWEEN 1 AND 64) | 模型看到的名字（1–64 位小写字母 / 数字 / 连字符）；库内唯一、不分大小写（`COLLATE NOCASE`）；官方条目为 NULL（现读平台目录）。= 当前版本的 name，改名出新版本时同事务更新 | skills/1 |
| `current_version` | INTEGER | CHECK(current_version IS NULL OR current_version >= 1) | 当前版本号（指向 `skill_versions`）；官方条目为 NULL | skills/1 |
| `enabled` | INTEGER | NOT NULL · CHECK(enabled IN (0, 1)) | 启用；停用的不进任何目录、`read_skill` 读不到，内容与版本全保留。编辑器新建 = 1 | skills/1 |
| `invocation` | TEXT | NOT NULL · DEFAULT 'model_and_owner' · CHECK(invocation IN ('model_and_owner', 'owner_only')) | 调用方式：`model_and_owner`（缺省）/ `owner_only`（只能点名或被 Routine 引用，不进目录）；点名票启用 | skills/1 |
| `locked` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(locked IN (0, 1)) | 锁定：只挡 bot 写（自写票启用）；当前恒 0 | skills/1 |
| `catalog_description` | TEXT | CHECK(catalog_description IS NULL OR length(catalog_description) BETWEEN 1 AND 1024) | 目录描述（库状态，所有者亲写）；NULL = 用当前版本 description | skills/1 |
| `catalog_description_by_owner` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(catalog_description_by_owner IN (0, 1)) | 目录描述是否所有者亲写（不可信版本只认亲写的，信任票启用）；当前恒 0 | skills/1 |
| `scope_mode` | TEXT | NOT NULL · DEFAULT 'all_bots' · CHECK(scope_mode IN ('all_bots', 'bots')) | 可见范围：`all_bots`（缺省）/ `bot_bots`（按 `skill_bot_scopes`，可见范围票加表）；当前恒 `all_bots` | skills/1 |
| `last_loaded_at` | TEXT |  | 最近一次被某个 Run 加载的时刻（`read_skill` 读到时写）；NULL = 从未用过。支撑「30 天未用」 | skills/1 |
| `created_at` | TEXT | NOT NULL | 新建时刻 | skills/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次出新版本或改库状态的时刻 | skills/1 |

表级 CHECK：`(kind = 'owned') = (name IS NOT NULL)`；`(kind = 'official') = (official_key IS NOT NULL)`；`kind = 'official' OR current_version IS NOT NULL`

索引：
- UNIQUE (约束) (name)
- UNIQUE skill_entries_official_key (official_key) WHERE official_key IS NOT NULL

### `skill_official_preinstalls` — 官方 skill 预置记账

全员预置的官方 skill（ADR-0307 §10，SIGLA-2494）对本所有者处理过一次就记一行：开库时（新所有者首次、存量所有者下次）`SkillRepository.preinstallOfficial` 只补没记过的 key——所有者之后移除条目不会被加回，平台新增预置 key 也只补一次。

聚合：Skill · 主键：(official_key) · 引入：skills/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `official_key` | TEXT | PK · CHECK(length(official_key) BETWEEN 1 AND 64) | 官方 skill 的 key（代码常量 `OFFICIAL_SKILLS` 里的预置项） | skills/1 |
| `outcome` | TEXT | NOT NULL · CHECK(outcome IN ('added', 'name_in_use')) | `added` = 当时加了启用、全部 bot 的引用条目（或库里已有）；`name_in_use` = 所有者 skill 占了这个 name、跳过（官方目录显示「因重名未添加」） | skills/1 |
| `at` | TEXT | NOT NULL | 处理时刻（ISO） | skills/1 |

### `skill_settings` — Skill 库设置

所有者级的 Skill 库设置（单行，`id = 1`；还没有行时按缺省处理）。目前只有「允许 bot 写 skill」开关（SIGLA-2489，ADR-0307 §8；库页菜单）。原先是 `bot_owner.skill_bot_writes` 一列，SIG-142 随 skills 命名空间迁来。

聚合：Skill · 主键：(id) · 引入：skills/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 恒为 1（单行表） | skills/1 |
| `bot_writes` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(bot_writes IN (0, 1)) | 允许 bot 写 skill（缺省 1 = 开）：0 时不挂 `save_skill`、平台规则不出自写段 | skills/1 |

### `skill_thread_refs` — Skill 线程副本索引

线程里哪条消息带着哪份 skill 的正文（`read_skill` 结果；点名 / Routine 预载随后续票）。供硬删 skill 时把线程里的副本换成 `[skill removed]`，删 bot 随线程级联删。

聚合：Skill · 主键：(skill_id, bot_id, message_id, kind) · 引入：skills/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `skill_id` | TEXT | PK | 读到的 skill（逻辑引用，无外键：硬删 skill 时先按它清线程再删行） | skills/1 |
| `bot_id` | TEXT | PK | 所在线程的 bot（外键，随 bot 删） | skills/1 |
| `message_id` | TEXT | PK | 带正文的消息：`read_skill` 结果在 Run 的尾消息里（Run 收尾时按 `bot_runs.last_message_id` 写） | skills/1 |
| `kind` | TEXT | PK · CHECK(kind IN ('read', 'mention', 'preload')) | `read`（`read_skill`）/ `mention`（点名）/ `preload`（Routine 预载） | skills/1 |

索引：
- skill_thread_refs_bot (bot_id)

### `skill_version_files` — Skill 版本清单

每个版本的文件清单：正文（`SKILL.md`）与每个参考文件各一行，指向内容寻址的 blob。随版本级联删。

聚合：Skill · 主键：(skill_id, version, path) · 引入：skills/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `skill_id` | TEXT | PK · FK→skill_versions.skill_id ON DELETE CASCADE | 所属 skill | skills/1 |
| `version` | INTEGER | PK · FK→skill_versions.version ON DELETE CASCADE | 所属版本 | skills/1 |
| `path` | TEXT | PK · CHECK(length(path) BETWEEN 1 AND 200) | 文件路径：正文恒 `SKILL.md`；参考资料 `references/<文件名>`（SIGLA-2481，一层、`.md .txt .csv .json`、≤ 8 个，规则见 `validateSkillDraft`） | skills/1 |
| `blob_hash` | TEXT | FK→skill_blobs.hash · NOT NULL | 内容 blob 的 hash（外键，不级联） | skills/1 |

索引：
- skill_version_files_blob (blob_hash)

### `skill_versions` — Skill 版本

不可变全量快照的元数据（ADR-0307 §7.1），版本表即变更账本。`name` / 标题 / description / 正文 / 参考资料 / 需要的连接任一变化即出新版本；`content_hash` 与当前版本相同的保存不出版本。裁剪只删清单、元数据留到 skill 硬删。

聚合：Skill · 主键：(skill_id, version) · 引入：skills/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `skill_id` | TEXT | PK · FK→skill_entries.skill_id ON DELETE CASCADE | 所属 skill（外键，随条目级联删） | skills/1 |
| `version` | INTEGER | PK · CHECK(version >= 1) | 每个 skill 内单调递增，从 1 起；裁剪后不复用 | skills/1 |
| `parent_version` | INTEGER | CHECK(parent_version IS NULL OR parent_version >= 1) | 写入时的当前版本；v1 为 NULL | skills/1 |
| `origin` | TEXT | NOT NULL · CHECK(origin IN ('owner_edit', 'import', 'bot_write', 'copy_official', 'restore', 'cascade_revoke')) | 来源种类：当前只产出 `owner_edit`（所有者在编辑器里写）；其余五种随导入 / 自写 / 复制 / 恢复 / 级联撤销票 | skills/1 |
| `actor_kind` | TEXT | NOT NULL · CHECK(actor_kind IN ('owner', 'bot')) | `bot_owner` / `bot`（bot 自写票启用） | skills/1 |
| `actor_bot_id` | TEXT |  | 写入它的 bot（只 `actor_kind = bot`） | skills/1 |
| `actor_bot_name` | TEXT |  | bot 显示名快照（删 bot 后仍可显示） | skills/1 |
| `actor_run_id` | TEXT |  | 写入它的 Run（bot 写时） | skills/1 |
| `actor_thread_id` | TEXT |  | 写入它的线程（bot 写时） | skills/1 |
| `name` | TEXT | NOT NULL · CHECK(length(name) BETWEEN 1 AND 64) | 这一版的 name | skills/1 |
| `title` | TEXT | CHECK(title IS NULL OR length(title) BETWEEN 1 AND 60) | 显示标题（≤ 60）；NULL = 没设，不进模型 | skills/1 |
| `description` | TEXT | NOT NULL · CHECK(length(description) BETWEEN 1 AND 1024) | 这一版的 description（1–1024） | skills/1 |
| `content_hash` | TEXT | NOT NULL · CHECK(length(content_hash) = 64) | 规范化渲染（`renderSkillMarkdown`）的 SHA-256 hex | skills/1 |
| `content_chars` | INTEGER | NOT NULL · CHECK(content_chars >= 0) | 这一版内容（正文 + 参考资料）的码点数，配额按当前版本逻辑计 | skills/1 |
| `content_pruned` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(content_pruned IN (0, 1)) | 内容已被保留策略裁掉（只剩元数据）；当前不裁 | skills/1 |
| `taint_sources_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(taint_sources_json)) | 污染来源集合（同 `bot_runs.taint_sources_json` 形状）；空 = 可信。`owner_edit` 恒空 | skills/1 |
| `derived_from_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(derived_from_json)) | 派生自 `[{ skillId, version, trust, origin, contentHash? }]`：写入它的 Run 当时加载过的 skill 版本（bot 自写记，编辑器 / 导入为 `[]`）；恢复与级联撤销照抄目标版本。被引用的 skill 硬删时同一事务给对应项补 `contentHash` 快照（ADR-0307 §7.4，SIGLA-2491），删后仍可查派生。级联撤销沿它与 `taint_sources_json` 的 `skill` 来源求传递闭包 | skills/1 |
| `restored_from` | INTEGER |  | 恢复自哪一版（只 `origin = restore`；`cascade_revoke` 版本受 CHECK 限制不记，复制的是哪版由 `content_hash` 与 `change_note` 可查） | skills/1 |
| `change_note` | TEXT | CHECK(change_note IS NULL OR length(change_note) <= 280) | 改动说明（≤ 280，bot 写必填，永不进模型上下文） | skills/1 |
| `created_at` | TEXT | NOT NULL | 写入时刻 | skills/1 |
| `required_connections_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(required_connections_json)) | 需要的连接 `[{ connector, level }]`（ADR-0307 §6.1，按 connector 排序）：只做目录门控——bot 在该 connector 上没达到声明级别的授予时看不到这份 skill；永不影响授予。算版本内容；存量版本补 `[]` | skills/1 |
| `scan_json` | TEXT | CHECK(scan_json IS NULL OR json_valid(scan_json)) | 写入这一版时的确定性扫描结论 `{ rulesetVersion, verdict, findings }`（ADR-0307 §5.5，SIGLA-2486）：findings 只有规则 / 档 / 位置 / 行号，不存命中原文；拒收档的写入在事务前就被挡掉。恢复照抄目标版本的结论。存量为 null（没扫过；加载时照样用现行规则集重扫） | skills/1 |
| `passthrough_json` | TEXT | NOT NULL · DEFAULT '{}' · CHECK(json_valid(passthrough_json)) | 规范透传字段 `{ license, compatibility, metadata }`（ADR-0307 §2，SIGLA-2487）：`license` / `compatibility` 为字符串或 null，`metadata` 为平台键（`sigla-title` / `sigla-requires`）以外的「字符串 → 字符串」，键按字典序。版本内容的一部分（进 `content_hash`）：导入原样存、导出原样写，编辑器不改（保存不带即沿用当前版本），恢复照抄目标版本。不进模型。存量补 `{}`（即没有） | skills/1 |
| `revocation_id` | TEXT |  | 被级联撤销波及的批次 id（SIGLA-2492，ADR-0307 §7.4 / §9.4）：撤销落地时给谱系里每个版本写上最早那一批；非 NULL 的版本被 Routine 钉住即不可解析（须改引用）。NULL = 没被撤销波及 | skills/1 |

表级 CHECK：`(actor_kind = 'bot') = (actor_bot_id IS NOT NULL)`；`(origin = 'restore') = (restored_from IS NOT NULL)`

索引：
- skill_versions_bot_write (created_at) WHERE origin = 'bot_write'

### `xt_computer_artifacts` — 云电脑产物（导出到 R2 的文件）

**云电脑产物的元数据**（SIGLA-2203，ADR-0257 §8）：`computer__export_artifact` 每成功一次一行，字节在 R2（`COMPUTER_WORKSPACE`，键 `artifacts/<ownerId>/<artifactId>`，无 TTL），本表只记「哪条线程的哪个文件、键是什么、下载时回什么头」。卡片 `computer.artifact` 只带这些展示字段，壳按 `artifact_id` 走 `GET /bots/:botId/artifacts/:artifactId`（会话鉴权，字节从 R2 直回、不经容器，电脑待机 / 重置也能下）。删 bot 时行随外键级联删，对象由 `BotOwner.deleteBot` 一并删（R2 不在 SQL 事务里）。

聚合：Bot · 主键：(artifact_id) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `artifact_id` | TEXT | PK | 服务端生成的 UUID（`BotComputer` 导出时定，R2 键的后半段）；卡片与下载接口按它取 | execution_target/1 |
| `bot_id` | TEXT | NOT NULL | 产物属于哪个 bot 的线程；删 bot 时经外键 `ON DELETE CASCADE` 删行（对象另删） | execution_target/1 |
| `run_id` | TEXT | NOT NULL | 导出它的 Run（判「每 Run ≤ 10 个」）；**不设外键**：Run 90 天清理不该把还在线程里的产物行带走 | execution_target/1 |
| `r2_key` | TEXT | NOT NULL | R2 对象键 `artifacts/<ownerId>/<artifactId>`：写（BotComputer）/ 读（下载接口）/ 删（删 bot）同一推导 `computerArtifactKey` | execution_target/1 |
| `name` | TEXT | NOT NULL | 线程里显示的名字：`title` 给了就用它，否则是文件名 | execution_target/1 |
| `file_name` | TEXT | NOT NULL | 下载时的文件名（`Content-Disposition`）：原名；svg 栅格化后是 `.png` | execution_target/1 |
| `mime` | TEXT | NOT NULL | 下载响应的 `Content-Type`（来源类型清单；svg 是 `image/png`） | execution_target/1 |
| `size_bytes` | INTEGER | NOT NULL · CHECK(size_bytes >= 0) | 字节数（写入 R2 时核对一致，防容器中途断掉留半个对象） | execution_target/1 |
| `created_at` | TEXT | NOT NULL | 导出时间 | execution_target/1 |

索引：
- xt_computer_artifacts_bot (bot_id)
- xt_computer_artifacts_run (run_id)

### `xt_computer_settlements` — 云电脑运行秒结算账

**云电脑计量**的幂等账（SIGLA-2201，ADR-0255 §2）：`BotComputer` 每条命令结束与入待机时把自上次结算以来的实例运行秒经 RPC 报给本 DO，每笔一行。花费 = 运行秒 × `standard-1` 最坏单价（domain `computerRunCostUsd`），按 FEFO 扣进 `bot_allowance_buckets`（托管与 BYOK 都扣，允许透支一条命令）；本表只留账去重与按日汇总运行秒（用量页「今日云电脑运行 N 分钟」），金额不对外。

聚合：ModelAccess · 主键：(settlement_id) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `settlement_id` | TEXT | PK | `BotComputer` 生成的区间 id（幂等键）：重报同一个 id 主键冲突即跳过，不重扣 | execution_target/1 |
| `day` | TEXT | NOT NULL | 结算结束时刻的 UTC `YYYY-MM-DD`（用量页按它求和） | execution_target/1 |
| `run_seconds` | TEXT | NOT NULL | 这一段的实例运行秒（十进制串）：启动请求发出 → 停机完成之间的一段，含空闲尾巴与 snapshot 保存 | execution_target/1 |
| `cost_usd` | TEXT | NOT NULL | 运行秒 × 单价（USD 十进制串，BigNumber）；已扣进额度桶，只留账 | execution_target/1 |
| `sources` | TEXT | NOT NULL | 这一段在用 Run 的来源集合（JSON 数组 `user` / `routine`）；阶段 ① 只记，Routine 归类（ADR-0259 §8）消费 | execution_target/1 |
| `ended_at` | TEXT | NOT NULL | 这一段的结束时刻（ISO） | execution_target/1 |
| `created_at` | TEXT | NOT NULL | 落账时间 | execution_target/1 |

索引：
- xt_computer_settlements_day (day)

### `xt_desktop_actions` — 桌面动作执行账本

**桌面动作执行账本**（SIGLA-2246，规格 §2「执行账本」，ADR-0262 §3）：DO 每次把 `desktop__*` 动作下发给某台电脑前先落一行（`action_id` 就是关联 id），收到结果结 `settled`；节点被移除 / 父会话结束时在途行落 `unresolved`，结果可能永远不来。断线不重发、结果补交（`hello.inflight` 只结已有的行）；每台的在途前台调用数按 `state = 'dispatched'` 数（上限 2，其中 Routine 来源至多 1 条）。线程里的 tool part 才是留痕，本表只管幂等与并发。

聚合：DesktopNode · 主键：(action_id) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `action_id` | TEXT | PK | 服务端生成的 UUIDv7，也是节点线协议 `dispatch.actionId` 与结果 / 确认状态帧的关联 id | execution_target/1 |
| `node_id` | TEXT | NOT NULL | 目标电脑（逻辑引用 `xt_desktop_nodes.node_id`，不设外键：移除节点会先删节点行，账本要留着落 `unresolved`） | execution_target/1 |
| `tool_call_id` | TEXT | NOT NULL | 对应的模型 tool part id，回填线程 / 追动作时对齐用 | execution_target/1 |
| `action_hash` | TEXT | NOT NULL | 结构化动作的 SHA-256（类别 + 精确参数 + `nodeId` + `toolCallId`，`desktopActionHash`）；确认窗、手机批准卡、执行器验签共用同一份 | execution_target/1 |
| `state` | TEXT | NOT NULL · CHECK(state IN ('dispatched','settled','unresolved')) | `dispatched`（已下发、等结果）/ `settled`（收到结果，含错误与确认拒绝）/ `unresolved`（节点移除、父会话结束，或下发就失败） | execution_target/1 |
| `created_at` | TEXT | NOT NULL | 下发前落账时刻 | execution_target/1 |
| `settled_at` | TEXT |  | 结算时刻；`dispatched` 时 NULL | execution_target/1 |
| `source` | TEXT | NOT NULL · DEFAULT 'user' | 发起这次调用的 Run 来源（SIGLA-2259，ADR-0267 §7）：`user` / `routine` / `desktop_command`。每台在途 ≤ 2 与「其中 Routine ≤ 1」两个并发闸都数它；老行缺省 `user`（ADR-0274 之前 Routine 调不到桌面节点） | execution_target/1 |

索引：
- xt_desktop_actions_inflight (node_id) WHERE state = 'dispatched'

### `xt_desktop_approver_pairings` — 扫码钉住请求

**扫码钉住请求**（SIGLA-2252，规格 §4.4 第 2–3 步）：手机经 DO 把审批公钥与 `mac` 转给电脑时落一行 `pending`，执行器验 `mac` + main 加固确认后回结论；只给手机结果页轮询，不是审批公钥的权威（写入与否以镜像为准）。

聚合：DesktopNode · 主键：(pairing_id) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `pairing_id` | TEXT | PK | 服务端生成的 UUIDv7，也是线协议 `approver_pair` / `approver_pair_result` 的关联 id | execution_target/1 |
| `node_id` | TEXT | NOT NULL | 目标电脑；结论只认这台电脑回的 | execution_target/1 |
| `approver_id` | TEXT | NOT NULL | 要钉的审批手机 | execution_target/1 |
| `session_id` | TEXT | NOT NULL | 发起扫码的手机设备会话；只有结论为 `added` 时才写进 `xt_desktop_approvers`（没验过 `mac` 的请求改不了已有归属） | execution_target/1 |
| `device_name` | TEXT | NOT NULL | 手机名（规整后），`added` 时随归属落库 | execution_target/1 |
| `public_key` | TEXT | NOT NULL | 待钉的审批公钥，`added` 时随归属落库 | execution_target/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending','added','denied','invalid','expired','unavailable')) | `pending`（已转给电脑、等结论）/ `added` / `denied` / `invalid`（`mac` 或公钥不对）/ `expired`（二维码过期或已用、确认窗超时）/ `unavailable`（加固窗不可用 / 开关已关）；pending 超过 3 分钟读出时按 `expired` | execution_target/1 |
| `created_at` | TEXT | NOT NULL | 转发时刻 | execution_target/1 |

### `xt_desktop_approver_removals` — 审批手机欠删

**审批手机欠删记录**（SIGLA-2252，ADR-0262 §3 收紧任一端可发）：某台电脑上「已要求删除、还没从它的镜像里消失」的审批手机。远程删 / 会话结束时电脑可能离线，镜像到了再补发 `approver_remove`；镜像里没有它即清掉。三端列表当场减去欠删项。

聚合：DesktopNode · 主键：(node_id, approver_id) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `node_id` | TEXT | PK | 电脑（逻辑引用 `xt_desktop_nodes.node_id`；移除电脑时一并清） | execution_target/1 |
| `approver_id` | TEXT | PK | 要删的审批手机（`xt_desktop_approvers.approver_id`，会话结束后那边的行可能已删） | execution_target/1 |
| `created_at` | TEXT | NOT NULL | 要求删除的时刻 | execution_target/1 |

### `xt_desktop_approvers` — 审批手机归属

**审批手机归属**（SIGLA-2252，规格 §2 / §4.4，ADR-0274 §5）：一部手机一把审批密钥（`approver_id` = 公钥指纹），记它是哪条手机设备会话钉的。手机扫码回传经 DO 转发时登记；5 分钟巡检复验会话，结束即删行并通知镜像里有它的每台电脑删公钥；电脑镜像里出现这里没有行的审批手机同样下发删除（离线电脑上线补上）。公钥权威在电脑 main 的 userData，本表不参与任何放行判定。

聚合：DesktopNode · 主键：(approver_id) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `approver_id` | TEXT | PK | 审批公钥 SHA-256 前 16 字节的 base64url（`desktopApproverIdOf`）；DO 与执行器各自从公钥算，同一部手机钉多台电脑时相同 | execution_target/1 |
| `session_id` | TEXT | NOT NULL | 钉它的手机设备会话（USER_DB `user_sessions.session_id`，`client = mobile`）；这条会话结束 = 这部手机不再是审批手机 | execution_target/1 |
| `device_name` | TEXT | NOT NULL | 手机名（规整后 ≤ 64 字符），展示在加固确认窗与三端列表 | execution_target/1 |
| `public_key` | TEXT | NOT NULL | 未压缩 P-256 公钥的 base64url；只做展示与排查，不参与判定（权威在电脑 main） | execution_target/1 |
| `created_at` | TEXT | NOT NULL | 首次登记时刻（重扫只覆盖会话与名字） | execution_target/1 |

### `xt_desktop_commands` — 后台命令镜像

**后台命令的 DO 镜像**（SIGLA-2256，规格 §5.4.1，ADR-0277 §6 / §8）：`desktop__run { background: true }` 启动成功时插 `running`；执行器交 `command_finished`（或节点被移除时 DO 自己记 `removed`）时**只写一次**终态（`finished_at IS NULL` 的条件更新），同一条只唤起一次 `desktop_command` Run。只存 id、命令摘要、开始时间、状态，**不存输出**（输出在电脑 userData 的执行器目录）。三端电脑详情与线程后台命令卡按它显示运行中 / 已结束 / 已停止；读 / 停之前 DO 按 `bot_id` 判归属（不是本 bot 回 `command_not_found`）。

聚合：DesktopNode · 主键：(node_id, command_id) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `node_id` | TEXT | PK | 所在电脑（逻辑引用 `xt_desktop_nodes.node_id`，不设外键：节点被移除后行仍要留着给线程卡与唤起消息投影） | execution_target/1 |
| `command_id` | TEXT | PK | 执行器生成的 UUID（节点线协议 `commandId`）；与 `node_id` 组成主键 | execution_target/1 |
| `bot_id` | TEXT | NOT NULL | 启动它的 bot：后台命令归属它，另三件工具只认这个 bot | execution_target/1 |
| `summary` | TEXT | NOT NULL | 命令摘要（换行压成空格、≤ 200 字符，`desktopBackgroundSummary`）；不是完整命令 | execution_target/1 |
| `started_at` | TEXT | NOT NULL | 执行器起进程的时刻（`startedAt`） | execution_target/1 |
| `state` | TEXT | NOT NULL · CHECK(state IN ('running','exited','killed')) | `running` / `exited`（自己退出）/ `killed`（被回收） | execution_target/1 |
| `exit_code` | INTEGER |  | `exited` 时的退出码；其余 NULL | execution_target/1 |
| `killed_reason` | TEXT |  | `killed` 时的回收原因：`stopped` / `max_duration` / `app_quit` / `disabled` / `removed` / `desktop_unavailable` / `capability_disabled`；其余 NULL | execution_target/1 |
| `ended_at` | TEXT |  | 命令结束时刻（执行器报的 `endedAt`）；在跑时 NULL | execution_target/1 |
| `finished_at` | TEXT |  | DO 记下终态的时刻；非空 = 已处理过 `command_finished`（幂等闸） | execution_target/1 |
| `wake_run_id` | TEXT |  | 唤起的 `desktop_command` Run（逻辑引用 `bot_runs.run_id`）；所有者非活跃 / 暂停 / 模型接入不可用没唤起时 NULL | execution_target/1 |

表级 CHECK：`(state = 'killed') = (killed_reason IS NOT NULL)`；`(state = 'running') = (ended_at IS NULL)`

索引：
- xt_desktop_commands_bot (bot_id, node_id)

### `xt_desktop_node_nonces` — 节点签名 nonce

换 ticket 时节点签名里的 nonce 用一次即落行，挡重放（ADR-0262 §1）。验签通过后才写，没有私钥的人烧不掉合法 nonce。

聚合：DesktopNode · 主键：(node_id, nonce) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `node_id` | TEXT | PK · FK→xt_desktop_nodes.node_id ON DELETE CASCADE | 所属节点；节点删行时经外键级联删 | execution_target/1 |
| `nonce` | TEXT | PK | 签名里的随机串（16–64 字符 base64url） | execution_target/1 |
| `expires_at` | TEXT | NOT NULL | 签名时间窗的两倍（120 s）后可清；`deleteExpired` 清 | execution_target/1 |

### `xt_desktop_node_tickets` — 节点 WS 升级票

节点签名换来的一次性 WS 升级 ticket（≤ 60 s），绑定节点；库里只存 SHA-256，`/ws?node=` 升级时原子消费。

聚合：DesktopNode · 主键：(ticket_hash) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `ticket_hash` | TEXT | PK | ticket 原文（32 字节随机数 base64url）的 SHA-256 hex | execution_target/1 |
| `node_id` | TEXT | FK→xt_desktop_nodes.node_id ON DELETE CASCADE · NOT NULL | 绑定的节点；升级 URL 的 `?node=` 必须等于它；节点删行时级联删 | execution_target/1 |
| `expires_at` | TEXT | NOT NULL | 签发 + 60 s | execution_target/1 |

### `xt_desktop_nodes` — 桌面节点（你的电脑）

**桌面节点**（SIGLA-2245，ADR-0262，术语见 `contexts/bot/CONTEXT.md`「桌面节点」）：所有者登记成执行端的每台电脑一行，不进 `USER_DB`。`client = desktop` 会话 enroll 建 `enrolling` 行并发 60 s 一次性接入码 → 执行器带 Ed25519 公钥 claim 转 `active` → 节点私钥签名换一次性 WS ticket 连 `/ws?node=`。移除 / 父会话结束：置 `revoked` → `4005` 断开 → 删行（同一次 DO 调用内）。

聚合：DesktopNode · 主键：(node_id) · 引入：execution_target/1 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `node_id` | TEXT | PK | 服务端生成（uuidv7）；连接 tag `node:<id>`、对外的节点引用 `nodeRef` = MAC 封过的 `<user_id>.<node_id>.<mac>` | execution_target/1 |
| `name` | TEXT | NOT NULL | 节点名：所有者内唯一（`xt_desktop_nodes_name` 按 `lower(name)` 唯一），默认电脑名，重名加 ` (2)` 等序号（`uniqueDesktopNodeName`） | execution_target/1 |
| `parent_session_id` | TEXT | NOT NULL | 发起接入的电脑设备会话（USER_DB 会话 ID，逻辑引用）；换 ticket、每次下发前、5 分钟巡检都复验它，失效即移除节点 | execution_target/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('enrolling','active','revoked')) | `enrolling`（发了接入码未认领）/ `active`（已认领）/ `revoked`（移除中，同一次调用内删行，持久态看不到） | execution_target/1 |
| `public_key` | TEXT |  | 节点 Ed25519 公钥（raw 32 字节 base64url）；`enrolling` 时 NULL，claim 时写入，之后不改 | execution_target/1 |
| `enrollment_code_hash` | TEXT |  | 接入码原文的 SHA-256；原文只回给客户端，claim 成功即置 NULL | execution_target/1 |
| `enrollment_expires_at` | TEXT |  | 接入码过期时刻（签发 + 60 s）；claim 时置 NULL；过期未认领的行由 `deleteExpired` 清 | execution_target/1 |
| `mirror` | TEXT |  | 本机授权镜像 JSON（开关 / 信任 / 审批手机 / 能力可用性，`DesktopNodeMirrorSchema`）：节点 `hello` / `mirror` 帧写；只用于可见集、候选与三端显示，不参与本机判定。NULL = 还没上报过 | execution_target/1 |
| `disabled_remotely` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(disabled_remotely IN (0, 1)) | 远程关**待送达**（1）：远程关时镜像里的开关当场置关；节点在线（心跳新鲜）则当场 `4006` 即送达并清 0，离线则留 1，下次握手先回 `4006` 再清 0。远程打不开：清 0 只表示已送达，本机重新打开要节点自己上报镜像 | execution_target/1 |
| `app_version` | TEXT |  | 最近一次换 ticket / `hello` 带的 App 版本，`minAppVersion` 判定与巡检用 | execution_target/1 |
| `last_seen_at` | TEXT |  | 最后在线：建连、每个上行帧、断开时写；在线时视图里取当下 | execution_target/1 |
| `created_at` | TEXT | NOT NULL | enroll 时刻 | execution_target/1 |

索引：
- UNIQUE xt_desktop_nodes_enrollment (enrollment_code_hash) WHERE enrollment_code_hash IS NOT NULL
- UNIQUE xt_desktop_nodes_name (<expr>)

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| migrateNamespaces | `schema_migrations` `model_providers` `conn_connections` | batch | `packages/do-sqlite/src/migrate.ts` | 每版 DDL + 版本行一个 `transactionSync`；DO 构造期由组合根 `apps/bot` 按 `OWNER_MIGRATION_SETS` 依序跑 |
| OwnerRepository.ensure | `bot_owner` | single | `contexts/bot/src/infrastructure/sqlite/repositories/OwnerRepository.ts` | 首次连上建行，已存在不动 |
| OwnerRepository.setStatus | `bot_owner` | single | `contexts/bot/src/infrastructure/sqlite/repositories/OwnerRepository.ts` | 停用 / 休眠 / 恢复 / 补 `purge_at` |
| OwnerRepository.markConnected | `bot_owner` | single | `contexts/bot/src/infrastructure/sqlite/repositories/OwnerRepository.ts` | `/me` 或 WS 连上 |
| OwnerPurge.purgeNow（硬删） | `bot_owner` `model_credentials` `model_slots` `model_providers` `bot_profile_entries` `bot_quota_counters` `schema_migrations` `bot_bots` `bot_loaded_tools` `bot_thread_heads` `bot_thread_versions` `bot_ws_tickets` `routine_routines` `routine_condition_states` `bot_runs` `bot_run_tool_calls` `bot_approvals` `bot_audit_events` `model_access` `bot_allowance_buckets` `bot_allowance_claims` `bot_routine_allowance_days` `xt_computer_settlements` `bot_entitlement_snapshot` `bot_context_budget` `bot_compactions` `bot_compaction_calls` `bot_thread_archive` `bot_compaction_jobs` `bot_thread_index` `bot_thread_fts` `bot_thread_fts_config` `bot_thread_fts_data` `bot_thread_fts_docsize` `bot_thread_fts_idx` `bot_run_labels` `bot_thread_index_backfill` `conn_connections` `conn_connection_grants` `conn_external_write_executions` `conn_connector_tool_calls` `routine_webhook_tokens` `routine_webhook_deliveries` `routine_webhook_dedupe` `routine_webhook_daily_accepts` `routine_webhook_day_notices` `bot_archive_messages` `bot_archive_purges` | single | `apps/bot/src/owner/ownerPurge.ts` | 先经 Think 删各 bot 线程、按所有者前缀删 R2 冷归档（失败整体重试），再 `deleteAlarm` + `storage.deleteAll()` 清空整库 |
| ModelCredentialRepository.add | `model_credentials` | single | `contexts/model-access/src/infrastructure/sqlite/repositories/ModelCredentialRepository.ts` | 新建一份，状态 ok |
| ModelCredentialRepository.rotate | `model_credentials` | single | `contexts/model-access/src/infrastructure/sqlite/repositories/ModelCredentialRepository.ts` | 换 key 整把覆盖，状态回 ok |
| ModelCredentialRepository.replaceSealedKey | `model_credentials` | single | `contexts/model-access/src/infrastructure/sqlite/repositories/ModelCredentialRepository.ts` | KEK 轮换后惰性重包 |
| ModelSlotRepository.set | `model_slots` | single | `contexts/model-access/src/infrastructure/sqlite/repositories/ModelSlotRepository.ts` | 写两个槽 |
| ModelSlotRepository.clear | `model_slots` | single | `contexts/model-access/src/infrastructure/sqlite/repositories/ModelSlotRepository.ts` | 删最后一份凭证时清槽 |
| ModelCredentialRepository.setStatus | `model_credentials` | single | `contexts/model-access/src/infrastructure/sqlite/repositories/ModelCredentialRepository.ts` | 同值不写，返回是否变化 |
| ModelCredentialRepository.delete | `model_credentials` | single | `contexts/model-access/src/infrastructure/sqlite/repositories/ModelCredentialRepository.ts` | 删行 = 销毁这份凭证的 DEK |
| ProfileRepository.add / replace / deactivate / restore / revertReplace / update / remove | `bot_profile_entries` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/ProfileRepository.ts` | replace 与 revertReplace 在一个事务里改两条；按版本写，对不上不写；写失效条目后清理超出 50 条的失效条目；remove 沿 superseded_by 递归删 |
| BotRepository.create / update | `bot_bots` | single | `contexts/bot/src/infrastructure/sqlite/repositories/BotRepository.ts` | update 用 COALESCE 打补丁 |
| BotRepository.recordMessage / markRead | `bot_bots` | single | `contexts/bot/src/infrastructure/sqlite/repositories/BotRepository.ts` | 线程摘要与已读游标，不动 `updated_at` |
| BotRepository.delete | `bot_profile_entries` `bot_bots` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/BotRepository.ts` | 先断开画像来源（bot / Run / 消息）再删 bot；外键级联带走 routines / condition_states / runs / run_tool_calls / approvals / venue_executions / audit_events / bot_loaded_tools / thread_heads / thread_versions / bot_thread_index（触发器连带删 bot_thread_fts 行）/ bot_run_labels |
| LoadedToolRepository.add | `bot_loaded_tools` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/LoadedToolRepository.ts` | 多条 `INSERT OR IGNORE` 一个事务 |
| ThreadVersionRepository.bump | `bot_thread_heads` `bot_thread_versions` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/ThreadVersionRepository.ts` | 计数器 +1 后逐条 upsert 消息版本 |
| ThreadVersionRepository.markReset | `bot_thread_heads` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/ThreadVersionRepository.ts` | 计数器 +1 并记为重置点 |
| WsTicketRepository.issue | `bot_ws_tickets` | single | `contexts/bot/src/infrastructure/sqlite/repositories/WsTicketRepository.ts` | 签发前调用方先 `deleteExpired` |
| WsTicketRepository.consumeWithSession | `bot_ws_tickets` | single | `contexts/bot/src/infrastructure/sqlite/repositories/WsTicketRepository.ts` | `DELETE … RETURNING`，过期的也删掉 |
| WsTicketRepository.deleteExpired | `bot_ws_tickets` | single | `contexts/bot/src/infrastructure/sqlite/repositories/WsTicketRepository.ts` | 只在 `issueWsTicket` 时顺带清 |
| RunRepository.start | `bot_runs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 插入 running（带接入方式 `model_access`） |
| RunRepository.setServedModel | `bot_runs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 托管故障切换：接下调用的候选改记到 provider / model_id（同值不写） |
| RunRepository.addUsage | `bot_runs` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 读当前花费 → BigNumber 相加 → 写回，一个事务；同一 UPDATE 刷新 `max_call_input_tokens = MAX(…)` |
| RunRepository.setContextStartTokens | `bot_runs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | Run 首次模型调用前（beforeTurn）写，已有值不覆盖 |
| RunRepository.appendToolCall | `bot_run_tool_calls` `bot_runs` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 取 seq → 插明细 → 并入污染来源（先于 `read_untrusted`，CHECK 要求读过即非空）→ 改计数与 `read_untrusted` |
| RunRepository.addTaintSources | `bot_runs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | beforeTurn 把上下文里的污染来源并入 `taint_sources_json`（读-并-写回同一事务）；模型调用前落盘，驱逐后不丢 |
| RunRepository.finish / attachLastMessage | `bot_runs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 只改 running / 只填空 |
| RunRepository.deleteStartedBefore | `bot_runs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 90 天保留期清理（明细级联）；**当前生产代码没有调用方** |
| QuotaCounterRepository.increment / incrementIfBelow | `bot_quota_counters` | single | `contexts/bot/src/infrastructure/sqlite/repositories/QuotaCounterRepository.ts` | 生产只用 `incrementIfBelow`（检索 / 推送） |
| QuotaCounterRepository.deleteBefore | `bot_quota_counters` | single | `contexts/bot/src/infrastructure/sqlite/repositories/QuotaCounterRepository.ts` | 今天 − 2 天前清理；**当前生产代码没有调用方** |
| ApprovalRepository.create | `bot_approvals` | single | `contexts/bot/src/infrastructure/sqlite/repositories/ApprovalRepository.ts` | 插入 pending |
| ApprovalRepository.transition | `bot_approvals` | single | `contexts/bot/src/infrastructure/sqlite/repositories/ApprovalRepository.ts` | 条件 UPDATE，进结算态同条记 `resolved_at` |
| AuditEventRepository.append | `bot_audit_events` | single | `contexts/bot/src/infrastructure/sqlite/repositories/AuditEventRepository.ts` | 只追加 |
| ModelAccessRepository.set | `model_access` | single | `contexts/model-access/src/infrastructure/sqlite/repositories/ModelAccessRepository.ts` | 保存凭证切 byok、删凭证回 hosted；同值不改 |
| AllowanceBucketRepository.ensure / deleteExpiredBefore | `bot_allowance_buckets` | single | `contexts/bot/src/infrastructure/sqlite/repositories/allowance/AllowanceBucketRepository.ts` | 当日首次用到托管额度时惰性建桶，顺手删到期 7 天以上的旧桶（每日额度桶留作近 7 日用量柱，SIGLA-1948） |
| AllowanceBucketRepository.setUsed / setAmount | `bot_allowance_buckets` | single | `contexts/bot/src/infrastructure/sqlite/repositories/allowance/AllowanceBucketRepository.ts` | 每次托管模型调用结束（用量中间件 onUsage）按 FEFO 结果写已用；读 → 算 → 写之间无 await；`setAmount`：日内升级到付费档时把当日每日额度桶调高到权益值（只升不降，SIGLA-1950） |
| AllowanceClaimRepository.begin / claimed | `bot_allowance_claims` | single | `contexts/bot/src/infrastructure/sqlite/repositories/allowance/AllowanceClaimRepository.ts` | `ModelAccessService.attempt`：发 RPC 前 begin 落幂等键 + 下次再试时刻（在途也算一次尝试）；领到即 claimed（并 `allowance.ensure` 建 starter 桶） |
| RoutineAllowanceDayRepository.setSpent / claimPausedNotice / deleteBefore | `bot_routine_allowance_days` | single | `contexts/bot/src/infrastructure/sqlite/repositories/allowance/RoutineAllowanceDayRepository.ts` | `routine` 用途的托管调用结束即累加当日花费（读 → 算 → 写无 await）；Routine 因上限没跑时占当日通知位；建当日每日额度桶时顺带删 7 日以前的行 |
| ComputerSettlementRepository.record / deleteBefore | `xt_computer_settlements` `bot_allowance_buckets` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/allowance/ComputerSettlementRepository.ts` | `BotOwner.settleComputerUsage` → `ModelAccessService.settleComputer`：先确保当日桶，再查重落账 → FEFO 扣桶（之间无 await，DO 单线程即原子）；建当日每日额度桶时顺带删 7 日以前的行 |
| EntitlementSnapshotRepository.record | `bot_entitlement_snapshot` | single | `contexts/bot/src/infrastructure/sqlite/repositories/allowance/EntitlementSnapshotRepository.ts` | `BotOwner.ensureOwner` / 聊天逐轮会话复验带来权益时 upsert；任一字段变了才改写 |
| ContextBudgetRepository.recordAnchor | `bot_context_budget` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/ContextBudgetRepository.ts` | user Run 每次拿到用量回报覆盖写 anchor（UPSERT） |
| ContextBudgetRepository.markOverflow | `bot_context_budget` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/ContextBudgetRepository.ts` | `onError` 收到 `context_overflow`；已有标记保留最早那次 |
| CompactionRepository.insert | `bot_compactions` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/CompactionRepository.ts` | 压缩编排每次压缩落一行，`callId` 用 `summarize` 回执里的；只增不改；压缩编排（SIGLA-2010）在冷归档搬家的同一个 `transactionSync` 里调 |
| CompactionRepository.saveJob | `bot_compaction_jobs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/CompactionRepository.ts` | 后台压缩落计划 / 摘要已出等搬家（`CompactionOrchestrator`） |
| CompactionRepository.deleteJob | `bot_compaction_jobs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/CompactionRepository.ts` | 搬成功时与压缩记录、冷归档搬家同一个 `transactionSync`；被拒 / 切点失效 / 用尽重试时单独删 |
| ContextBudgetRepository.clearOverflow | `bot_context_budget` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/ContextBudgetRepository.ts` | 压缩完成，与搬家同事务 |
| ContextBudgetRepository.recordCompactionFailure / clearCompactionFailures | `bot_context_budget` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/ContextBudgetRepository.ts` | 摘要连续失败计数；成功清零与搬家同事务 |
| CompactionRepository.insertCall | `bot_compaction_calls` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/CompactionRepository.ts` | `CompactionSummaryService.summarize` 拿到用量回报时落（托管同时扣额度桶），只增不改 |
| ColdArchive.move（ArchiveIndexRepository.insert + ThinkTranscriptRepository.deleteRows + ThreadArchiveRepository.recordArchived） | `bot_archive_messages` `bot_thread_archive` | single | `apps/bot/src/owner/coldArchive.ts` | 先 `put` R2 对象（键由 generation 定，幂等），再一个 `transactionSync`：复核代数 / 内容摘要 / 在跑集 → 写位置索引 → 删 Think 热尾私有表行（消息、续行分块、FTS、附件引用与孤儿负载）→ 推进叶子、代数、累计行数，污染两位合并，失败计数清零（ADR-0328 §2） |
| ThreadArchiveRepository.recordFailure | `bot_thread_archive` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/ThreadArchiveRepository.ts` | 搬家事务回滚后留痕（UPSERT），同时打 `thread_archive_failed` 日志与 AE `thread_archive` |
| ThreadIndexRepository.upsert | `bot_thread_index` `bot_thread_fts` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/ThreadIndexRepository.ts` | 一批一个 `transactionSync`：映射 upsert（rid 不变），FTS 行先删后插。调用方 = `ThreadIndexer.index`（Run 收尾）/ `reconcile`（回读前对账、后台回填） |
| ThreadIndexRepository.markBackfillCompleted | `bot_thread_index_backfill` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/ThreadIndexRepository.ts` | `INSERT OR IGNORE` 单行；`backfillBatch` 全部 bot 都对账干净后写 |
| RunLabelRepository.add | `bot_run_labels` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/RunLabelRepository.ts` | `INSERT OR IGNORE`；Run 收尾（tool 入参）与审批结算（`BotOwner.labelRunFromReceipt`，意图 + 结果）两处调；bot 已删则跳过 |
| BotOwner 产物导出（computer__export_artifact） | `xt_computer_artifacts` | single | `apps/bot/src/owner/BotOwner.ts` | `BotComputer` 写完 R2 后由 BotOwner 落行；每 Run 上限先按 `run_id` 现数（KV `computer.artifactsPerRun`），超了回 `artifact_rejected`、不调 RPC |
| DesktopNodeRepository.enroll | `xt_desktop_nodes` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | enroll：建 `enrolling` 行 + 接入码哈希 |
| DesktopNodeRepository.claim | `xt_desktop_nodes` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 单条 UPDATE…RETURNING：写公钥转 `active`、清接入码 |
| DesktopNodeRepository.useNonce | `xt_desktop_node_nonces` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | `INSERT … ON CONFLICT DO NOTHING RETURNING`：没插进去 = 重放 |
| DesktopNodeRepository.issueTicket | `xt_desktop_node_tickets` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 一次性升级票（≤ 60 s） |
| DesktopNodeRepository.consumeTicket | `xt_desktop_node_tickets` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | `DELETE … RETURNING` 原子消费 |
| DesktopNodeRepository.setMirror | `xt_desktop_nodes` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 节点 `hello` / `mirror` 帧 |
| DesktopNodeRepository.setAppVersion | `xt_desktop_nodes` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 换 ticket 与 `hello` 帧 |
| DesktopNodeRepository.touch | `xt_desktop_nodes` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 建连 / 上行帧 / 断开写 `last_seen_at` |
| DesktopNodeRepository.disableRemotely | `xt_desktop_nodes` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 远程关：`disabled_remotely = 1` + 镜像 `json_set($.enabled, false)`，同一条 UPDATE |
| DesktopNodeRepository.markRevoked | `xt_desktop_nodes` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 移除第一步 |
| DesktopNodeRepository.delete | `xt_desktop_nodes` `xt_desktop_node_nonces` `xt_desktop_node_tickets` | batch | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 移除最后一步；nonce / ticket 经外键级联删 |
| DesktopNodeRepository.deleteExpired | `xt_desktop_nodes` `xt_desktop_node_nonces` `xt_desktop_node_tickets` | batch | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 清过期未认领接入行、nonce、ticket；enroll / 换 ticket / 巡检时调 |
| DesktopNodeRepository.remoteDisableDelivered | `xt_desktop_nodes` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopNodeRepository.ts` | 远程关已送达（在线当场 4006 / 下次握手 4006）：清待送达标记 |
| DesktopActionRepository.dispatch / settle / unresolve / unresolvedForNode | `xt_desktop_actions` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopActionRepository.ts` | 下发前落 `dispatched`；结果补交 / 确认终态 `settle`（条件更新，重复补交不重结）；下发失败或节点移除落 `unresolved` |
| DesktopApproverRepository.createPairing | `xt_desktop_approver_pairings` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopApproverRepository.ts` | 手机扫码回传：落 `pending` 请求（带会话 / 名字 / 公钥）并清 1 小时前的旧请求 |
| DesktopApproverRepository.settlePairing / promotePending | `xt_desktop_approver_pairings` `xt_desktop_approvers` | none | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopApproverRepository.ts` | 执行器回结论（条件更新 pending → 终态）或镜像先出现该手机：`added` 时把请求里的会话 / 名字 / 公钥落成归属 |
| DesktopApproverRepository.addRemoval / clearRemoval / deleteApprover / forgetNode | `xt_desktop_approver_removals` `xt_desktop_approvers` `xt_desktop_approver_pairings` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopApproverRepository.ts` | 远程删 / 会话结束记欠删；镜像里消失即清；会话结束删归属行；移除电脑清它的欠删与请求 |
| DesktopCommandRepository.started / finish / setWakeRun / listForNode（清过期）/ deleteForNode | `xt_desktop_commands` | single | `contexts/execution-target/src/infrastructure/sqlite/repositories/desktop/DesktopCommandRepository.ts` | 启动结果落 `running`（重复补交忽略）；`command_finished` / 节点移除条件更新终态；唤起后回填 `wake_run_id`；读列表时删掉结束超 24 h 且没唤起过 Run 的行 |
| ConnectionRepository.setGrants | `conn_connection_grants` | batch | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ConnectionRepository.ts` | `off` 删行、其余 upsert；新建 bot（`BotOwner.createBot` / 模板实例化）与 `PUT /connections/:id/grants/:botId` 都走它 |
| ConnectionAuthorizationService.start | `conn_connection_drafts` | single | `contexts/connectors/src/application/connections/connectionAuthorization.ts` | `ConnectionDraftRepository.create`：建草稿（含 Reconnect 目标与 web 发起端 origin），顺手清过期草稿的暂存凭据、删保留期（1 天）外的旧草稿 |
| ConnectionAuthorizationService.complete | `conn_connection_drafts` `conn_connections` `conn_connection_secrets` `conn_connection_grants` | batch | `contexts/connectors/src/application/connections/connectionAuthorization.ts` | `consume`（事务）→ 换 token → 同一外部账号（含 Reconnect）：同一同步段 `reauthorized` + 密封凭据（`put` 无条件）+（断开过的）按勾选授予 + `settle`；新账号：凭据密封后 `hold` 进草稿转 `confirming`（不落连接）；换了账号 / 到上限：`settle` 失败并尽力撤销 |
| ConnectionAuthorizationService.confirm | `conn_connections` `conn_connection_secrets` `conn_connection_grants` `conn_connection_drafts` | batch | `contexts/connectors/src/application/connections/connectionAuthorization.ts` | `POST /connections/drafts/:draftId/confirm`（ADR-0302）：完成码哈希对上才在同一同步段落连接（别名）、把暂存凭据原样写进 `conn_connection_secrets`、按勾选授予 `read`、`settle`；别名被占不动草稿 |
| ConnectionRepository.rename | `conn_connections` | batch | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ConnectionRepository.ts` | `PATCH /connections/:id`：同 connector 内别名被占即不改（事务内判）；HL 在调用方拒 |
| ConnectionRepository.disconnect | `conn_connection_grants` `conn_connection_secrets` `conn_drive_files` `conn_drive_picker_sessions` `conn_connections` `conn_connector_tool_calls` | batch | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ConnectionRepository.ts` | `DELETE /connections/:id`（ADR-0289 §7）：一个事务里撤授予、删密封凭据、转 `disconnected`；之后尽力撤销与审计（`bot_audit_events` `connection_disconnected`）在事务外；同一事务把这个连接名下的调用标成 `clear = disconnected`（SIGLA-2398），换占位紧随其后；Google Drive 的文件清单与 Picker 会话同一事务删掉（SIGLA-2401） |
| ConnectionRepository.claimReauthNotice | `conn_connections` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ConnectionRepository.ts` | Routine 撞上 `needs_reauth`：条件 UPDATE 占位 `reauth_notified_at`（24 h 去重），占到才推送 |
| ConnectionDraftRepository.cancel | `conn_connection_drafts` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ConnectionDraftRepository.ts` | `DELETE /connections/drafts/:draftId`：只删 `pending` / `confirming`；待确认的暂存凭据删前读出、尽力请厂商撤销 |
| ConnectionCredentialStore.refresh | `conn_connection_secrets` `conn_connections` | single | `contexts/connectors/src/application/connectors/connectionCredentialStore.ts` | 刷新后按代际 CAS 写新密封凭据；`invalid_grant` / 刷新后仍 401 时 `markNeedsReauth` 转 `needs_reauth`；KEK 轮换就地 `rewrap` |
| ExternalWriteExecutionRepository.register | `conn_external_write_executions` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ExternalWriteExecutionRepository.ts` | `ON CONFLICT DO NOTHING`，已有即不再尝试 |
| ExternalWriteExecutionRepository.advance | `conn_external_write_executions` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ExternalWriteExecutionRepository.ts` | 按 `nextExecution` 条件推进 |
| ConnectorToolCallRepository.record | `conn_connector_tool_calls` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ConnectorToolCallRepository.ts` | connector 调用放行时（未到每日上限）记一行 |
| ConnectorToolCallRepository.markExpired / markCleared | `conn_connector_tool_calls` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/ConnectorToolCallRepository.ts` | 日常节拍推进过期水位；换完占位置 `cleared_at` |
| ApprovalRepository.rewriteContent | `bot_approvals` | single | `contexts/bot/src/infrastructure/sqlite/repositories/ApprovalRepository.ts` | connector 内容到期 / 断开：对外写审批的意图与预览、来源 ref 换占位（SIGLA-2398） |
| RunRepository.rewriteTaintSourcesBefore | `bot_runs` | single | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 到期 Run 的 connector 污染来源 ref 只留对象 id（ADR-0299 §2） |
| McpClientRegistrationRepository.put | `conn_mcp_oauth_clients` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/McpClientRegistrationRepository.ts` | 授权开始时按 issuer upsert：CIMD 记 metadata URL，DCR 记注册返回的 client_id（SIGLA-2399） |
| DrivePickerService.start | `conn_drive_picker_sessions` | single | `contexts/connectors/src/application/connectors/google-drive/drivePicker.ts` | `POST /connections/:id/picker`：顺手删过期会话后插一行 `issued`（`DriveFileRepository.issueSession`） |
| DrivePickerService.open / complete | `conn_drive_picker_sessions` `conn_drive_files` | batch | `contexts/connectors/src/application/connectors/google-drive/drivePicker.ts` | 公开 `/connect/drive-picker/session\|files`：`advanceSession` 在事务里按状态推进（issued→opened / opened→done）；交回的 id 逐个 `files.get` 核过再 `upsert` 进清单（上限 100） |
| driveWriteAdapter（prepareCard / execute） | `conn_drive_files` | single | `contexts/connectors/src/application/connectors/google-drive/googleDriveWrites.ts` | 追加 / 改范围前向 Drive 核文件：名字与共享状态写回、Drive 上没了即移出清单；建 Doc / Sheet 成功后以 `source = created` 写进清单 |
| DriveFileRepository.remove | `conn_drive_files` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/DriveFileRepository.ts` | `DELETE /connections/:id/files/:fileId`：所有者把文件移出 bot 视野（Drive 上的文件不动） |
| CustomMcpRepository.create | `conn_mcp_servers` `conn_mcp_tools` | batch | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/CustomMcpRepository.ts` | `POST /connections/mcp` 保存即冻结：`CustomMcpService.save` 在同一同步段里建 `conn_connections` 行、落密封凭据（完整 URL + key）、写快照与叠加层 |
| CustomMcpRepository.refreeze | `conn_mcp_tools` `conn_mcp_servers` | batch | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/CustomMcpRepository.ts` | diff 复核确认：整份快照重写、状态回 active |
| CustomMcpRepository.updateOverlay | `conn_mcp_tools` `conn_mcp_servers` | batch | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/CustomMcpRepository.ts` | 改启用 / 级别 / 备注，不重新冻结（审计 `mcp_server_reviewed`） |
| CustomMcpRepository.markNeedsReview / claimChangedNotice / setKept | `conn_mcp_servers` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/CustomMcpRepository.ts` | 漂移转待复核、推送去重、降档选保留 |
| McpOAuthPendingRepository.put | `conn_mcp_oauth_pending` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/McpOAuthPendingRepository.ts` | `POST /connections/mcp/authorize`：`CustomMcpService.startOAuth` 建草稿后同一同步段里暂存密封 URL |
| McpOAuthPendingRepository.take | `conn_mcp_oauth_pending` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/McpOAuthPendingRepository.ts` | 回调消费草稿后取走（DELETE … RETURNING）：只消费一次 |
| CustomMcpRepository.setPendingAuthOrigin | `conn_mcp_servers` | single | `contexts/connectors/src/infrastructure/sqlite/repositories/connections/CustomMcpRepository.ts` | OAuth 重新授权回调：授权服务器换了 ⇒ 记新 origin、转 needs_review（SIGLA-2406） |
| SkillRepository.writeVersion | `skill_entries` `skill_bot_scopes` `skill_blobs` `skill_versions` `skill_version_files` | batch | `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts` | 单一写入口，一个 `transactionSync`；新建插条目，编辑更新 `name` / `current_version`；bot 自写（`origin = bot_write`，SIGLA-2489）记写入者 bot / Run / 线程与派生自，新建缺省只对写它的 bot 可见（插 `skill_bot_scopes`） |
| SkillRepository.setState | `skill_entries` `skill_bot_scopes` `bot_audit_events` | batch | `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts` | 库状态（启停 / 可见范围 / 调用方式 / 锁定）+ 每项一条所有者级审计同一事务；值没变不写；指定 bot 不存在整体拒 |
| SkillRepository.removeBotFromScopes | `skill_entries` `skill_bot_scopes` `bot_audit_events` | batch | `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts` | 删 bot 行之前同步调：移除该 bot 的范围行，指定集合因此变空的启用 skill 自动停用并写审计（`actor = system`、`reason = bot_deleted`） |
| SkillRepository.markLoaded | `skill_entries` | single | `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts` | `read_skill` 读到时刷新 `last_loaded_at` |
| SkillRepository.addThreadRefs | `skill_thread_refs` | single | `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts` | Run 收尾时按尾消息写，`INSERT OR IGNORE` |
| RunRepository.addLoadedSkills | `bot_runs` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 读改写 `loaded_skills_json`，同 skill 同版本去重 |
| SkillRepository.setBotWritesEnabled | `skill_settings` | single | `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts` | 所有者级开关「允许 bot 写 skill」（SIGLA-2489）：只写 `skill_settings.bot_writes`（单行 upsert） |
| SkillRepository.preinstallOfficial | `skill_entries` `skill_official_preinstalls` | batch | `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts` | 开库时（`openOwnerDatabase`）同步调：没记过的预置 key——撞所有者 skill 的 name 就跳过，否则插一条启用、全部 bot 的官方引用条目；每个 key 记一行（SIGLA-2494） |
| SkillRepository.addOfficial / addOfficialForBot / setOfficialState / removeOfficial | `skill_entries` `skill_bot_scopes` `bot_audit_events` | batch | `contexts/skills/src/infrastructure/sqlite/repositories/skills/SkillRepository.ts` | 官方引用条目（`kind = 'official'`、`skill_id = official-<key>`、name 与 current_version 为空）：官方目录添加（全部 bot）、模板实例化添加（范围含新 bot；集合因删 bot 变空而停用的重新启用）、启停 / 可见范围 / 调用方式（每项一条审计）、移除（一条 `skill_deleted` 审计，版本数 0）（SIGLA-2494） |
| RoutineRepository.create / update | `routine_routines` `routine_condition_states` | batch | `contexts/routines/src/infrastructure/sqlite/repositories/RoutineRepository.ts` | 条件 Routine 新建 / 触发器变化时同事务 `rebuildConditionStates` |
| RoutineRepository.setEnabled / setAutoTrade / setNextFireAt / setTaskSource | `routine_routines` | single | `contexts/routines/src/infrastructure/sqlite/repositories/RoutineRepository.ts` | 开关 / 自动下单预算 / 下次触发 / task 来源（确认卡改 task 记来源，表单改 task 文字清回用户写的） |
| RoutineRepository.recordCheck / markPushed | `routine_routines` | single | `contexts/routines/src/infrastructure/sqlite/repositories/RoutineRepository.ts` | 检查结果与推送冷却 |
| RoutineRepository.delete | `routine_routines` | single | `contexts/routines/src/infrastructure/sqlite/repositories/RoutineRepository.ts` | 级联删 condition_states；runs.routine_id 置 NULL |
| ConditionStateRepository.save | `routine_condition_states` | single | `contexts/routines/src/infrastructure/sqlite/repositories/ConditionStateRepository.ts` | 每次检查后 upsert 一条条件 |
| ConditionStateRepository.resetRoutineToBaseline / resetAllToBaseline | `routine_condition_states` | single | `contexts/routines/src/infrastructure/sqlite/repositories/ConditionStateRepository.ts` | Routine 重开 / 所有者恢复或唤醒 |
| WebhookRepository.issueToken / revokeTokens | `routine_webhook_tokens` | batch | `contexts/routines/src/infrastructure/sqlite/repositories/WebhookRepository.ts` | 签发 = 同一事务作废旧令牌再插新哈希（轮换无宽限期） |
| WebhookRepository.intake（recordDelivery / putDedupe / countAccepted / closePending / claimDayNotice） | `routine_webhook_deliveries` `routine_webhook_dedupe` `routine_webhook_daily_accepts` `routine_webhook_day_notices` | batch | `contexts/routines/src/infrastructure/sqlite/repositories/WebhookRepository.ts` | hooks 入口一次 DO RPC：同一同步事务里判日量 / 过期 / 去重 / 队列、写来件、分配 run_id、记去重键、日量 +1；排队超 5 min 的待派来件顺手结案为 stale；写来件时裁掉该 Routine 超出 200 条的旧行；`stale` / `busy` / `daily_limit` 结局占当日首次提示标记 |
| WebhookRepository.sweep | `routine_webhook_deliveries` `routine_webhook_dedupe` `routine_webhook_tokens` `routine_webhook_daily_accepts` `routine_webhook_day_notices` | single | `contexts/routines/src/infrastructure/sqlite/repositories/WebhookRepository.ts` | 生命周期日拍：删 30 天前的来件、过期去重键、作废满 30 天的令牌、今天以前的日量计数与每日首次提示标记 |
| WebhookRepository.closePending（派活结案） | `routine_webhook_deliveries` | single | `contexts/routines/src/infrastructure/sqlite/repositories/WebhookRepository.ts` | 派活时队头排队超 5 min ⇒ stale、不生效 ⇒ inactive，run_id 清空（SIGLA-2444） |
| ChannelRepository.setIdentity | `bot_channel_identities` | single | `contexts/bot/src/infrastructure/sqlite/repositories/channel/ChannelRepository.ts` | UPSERT；`OwnerChannel.linked` 在身份索引 DO 认领成功后调用 |
| ChannelRepository.setTopic | `bot_telegram_topics` | single | `contexts/bot/src/infrastructure/sqlite/repositories/channel/ChannelRepository.ts` | UPSERT；`createForumTopic` 成功后写 |
| ChannelRepository.recordTurn | `bot_channel_turns` | single | `contexts/bot/src/infrastructure/sqlite/repositories/channel/ChannelRepository.ts` | INSERT … ON CONFLICT (run_id) DO NOTHING；Run 提交后写 |
| ChannelRepository.suspendIdentity | `bot_channel_identities` | single | `contexts/bot/src/infrastructure/sqlite/repositories/channel/ChannelRepository.ts` | 拉黑：写 `suspended_at`（已停用不覆盖）；`OwnerChannel.blocked` |
| ChannelRepository.clearIdentity | `bot_channel_identities` `bot_telegram_topics` `bot_channel_updates` `bot_telegram_approval_cards` | batch | `contexts/bot/src/infrastructure/sqlite/repositories/channel/ChannelRepository.ts` | 解绑：删身份、topic 映射与去重记录；`bot_channel_turns` 不动；Telegram 审批卡一并清 |
| ChannelRepository.firstSeenUpdate | `bot_channel_updates` | single | `contexts/bot/src/infrastructure/sqlite/repositories/channel/ChannelRepository.ts` | 先删 24 h 前的行，再 INSERT … ON CONFLICT DO NOTHING RETURNING；插入成功 = 第一次见 |
| ChannelRepository.recordApprovalCard | `bot_telegram_approval_cards` | single | `contexts/bot/src/infrastructure/sqlite/repositories/channel/ChannelRepository.ts` | Telegram 发起的那一轮收尾、卡发出成功后写；INSERT … ON CONFLICT DO NOTHING（同一审批只记第一次） |
| enqueue | `outbox` | single | `packages/durable-work/src/outbox.ts` | 经 `PushService` 的 `enqueue` 端口（`PushOutbox.enqueue`）调，紧随配额计数 |
| drainOutbox | `outbox` | single | `packages/durable-work/src/outbox.ts` | `drainPushOutbox` schedule 回调里：投成功按 id DELETE；失败 UPDATE attempts / due_at / last_error，满次置 dead_at |
| ArchiveIndexRepository.recordPurgePending / clearPurgePending | `bot_archive_purges` | single | `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/ArchiveIndexRepository.ts` | `ColdArchive.destroy` 删 bot 的 R2 前缀失败记待办（UPSERT 计次）；`retryPendingPurges` 删成即删行 |
| ApprovalRepository.saveExecutionProjection / advanceExecutionProjection | `bot_approvals` | single | `contexts/bot/src/infrastructure/sqlite/repositories/ApprovalRepository.ts` | 交易审批投影（SIG-88）：写 tool 收到执行环境结果时落一行（`authority = execution`，同 id 只落一次）；`approval.changed` / 对账按（id, version）只前进，进结算态挂回执锚点 |
| ThreadReplyRepository.save | `bot_thread_replies` | single | `contexts/bot/src/infrastructure/sqlite/repositories/ThreadReplyRepository.ts` | `chatGate` 收到带 `replyTo` 的发言：目标在热尾或冷归档里才拍快照落库；同一条消息 id `DO NOTHING`（重发幂等） |
| ThreadReactionRepository.toggle | `bot_thread_reactions` | single | `contexts/bot/src/infrastructure/sqlite/repositories/ThreadReactionRepository.ts` | `react` RPC：同一行插入 / 删除（加 / 取消）；一条消息至多 20 种。写后 bump 该消息版本并推增量帧（`ThreadBroadcast.react`） |
| ThreadOverrideRepository.edit / remove | `bot_thread_overrides` | single | `contexts/bot/src/infrastructure/sqlite/repositories/ThreadOverrideRepository.ts` | `edit` / `remove` RPC：按 message id UPSERT 覆写（编辑存正文，撤回清正文记墓碑；墓碑不可再写）。`ThreadBroadcast` 先核归属 / 时限，写后 bump 该消息版本并推增量帧 |

## 跨库 / 链上引用（无外键）

- `bot_owner.user_id` ↔ USER_DB `users.user_id`；也是本 DO 的名字（`BOT_OWNER.getByName(userId)`）：不同存储，没有外键；所有者身份由 server 的 `SessionRpc` 验会话后给出
- `bot_ws_tickets.session_id` ↔ USER_DB `user_sessions.session_id`：连接存活期间按它复验会话，会话结束即断开
- `bot_owner.master_address` ↔ Hyperliquid Master Wallet：读 HL 账户数据用
- `bot_bots.session_name` ↔ 同一 DO 内 Agents SDK Think session 表（`cf_agents_session_*`）：线程消息本体；不在本迁移里，由 SDK 建表
- `bot_thread_versions.message_id` ↔ Think session 里的消息 ID：同上，逻辑引用
- `bot_runs.first_message_id` ↔ Think session 里的消息 ID：`last_message_id` / `bot_approvals.receipt_after_message_id` 同理
- `bot_runs.operation_id` ↔ Think harness operation（聊天请求 id）：不可信的客户端 id，只作对应
- `model_credentials.dek_wrapped` ↔ Cloudflare Secrets Store 凭证 KEK（按 `kek_version`）：`te_delegation_dek` 用同一 KEK 经 HKDF 派生的委托 KEK
- `bot_allowance_claims.grant_id` ↔ BILLING_DB `allowance_grants.grant_id`：发放权威在 BILLING_DB，经 server `SessionRpc` 领取
- `xt_desktop_approvers.session_id` ↔ USER_DB `user_sessions.session_id`（client = mobile）：巡检经 `verifySessionReference` 复验，结束即通知电脑删公钥
- `bot_approvals.source_deployment_id` ↔ strategy-owner-do 的部署（同一所有者的 StrategyOwner DO）：不同存储，没有外键；strategy 经执行环境的 `TradeExecutionRpc` 发写，bot 侧只存审批投影，部署 id 用来记出处（SIGLA-2041 / SIG-88）
- `outbox.payload_json` ↔ `PUSH_TXN_QUEUE`（txn 车道）的 outbox 信封 `{ id, topic, payload: BotPushIntent, trace }` → apps/server 推送消费：至少一次：失败退避重试，满 12 次置 dead；server 按 `intentId` 去重（SIG-131）
- `bot_archive_messages.generation` ↔ R2 `BOT_ARCHIVE` 对象 `owners/<bot_owner.user_id>/bots/<bot_id>/archive/<generation>.json.gz`：不同存储，没有外键；对象先于索引写（ADR-0328 §2），故可能有无人引用的对象（下次同代重写覆盖），不会有索引指向不存在的对象

## 保留与清理

- `skill_settings`：单行设置，不单独清理；随整库硬删
- `bot_owner`：非活跃满 180 天（`purge_at`）或本人「删除全部 Bot 数据」时随整库硬删；否则不删
- `model_credentials`：用户删除凭证即删行；否则随硬删
- `model_slots`：删最后一份凭证时清空；否则随硬删
- `model_providers`：种子数据，只随硬删
- `bot_profile_entries`：用户硬删即删（连失效链）；被替换 / 退役 / 撤销的软失效、最多留 50 条、写入时清理；删 bot 不删；随硬删
- `bot_quota_counters`：设计为保留今天 − 2 天（`deleteBefore`），但**当前无调用方，实际不清理**，只随硬删
- `schema_migrations`：永不删除；随硬删
- `bot_bots`：用户删 bot 即硬删（不可恢复）；随硬删
- `bot_loaded_tools`：超限按 LRU 淘汰、授予下调时移出（都写审计 `tool_unloaded`）；随 bot 级联删
- `bot_thread_heads`：不删；随 bot 级联删
- `bot_thread_versions`：不删（Think reset 只记重置点）；随 bot 级联删
- `bot_ws_tickets`：消费即删；过期的在下一次签发时顺带删（无定时清理）
- `routine_routines`：用户删除即硬删；随 bot 级联删
- `routine_condition_states`：触发器变化时整组删掉重建；随 Routine 级联删
- `bot_runs`：设计为保留 90 天（`deleteStartedBefore`，用量页回看窗口同此），但**当前无调用方，实际不清理**；随 bot 级联删
- `bot_run_tool_calls`：随 Run 级联删（同上，实际只在删 bot / 硬删时消失）
- `bot_approvals`：结算后保留（回执来源）；随 bot 级联删
- `bot_audit_events`：只追加不删；bot 级随 bot 级联删，所有者级（`bot_id` NULL）只随硬删
- `model_access`：不删；随硬删
- `bot_allowance_buckets`：到期 7 天以上即删（近 7 日用量柱要读每日额度桶，SIGLA-1948；建当日桶时顺带，起步额度桶同样）；随硬删
- `bot_allowance_claims`：≤ 2 行，不清理；随硬删（之后再领由 BILLING_DB 回原记录）
- `bot_routine_allowance_days`：早于 7 日的行在建当日每日额度桶时删（同每日额度桶保留期）；随硬删
- `xt_computer_settlements`：早于 7 日的行在建当日每日额度桶时删（同每日额度桶保留期；幂等只需覆盖 BotComputer 下一次结算前的重报窗口）；随硬删
- `bot_entitlement_snapshot`：单行常驻、新会话覆盖；随硬删
- `bot_context_budget`：不清理，覆盖写；随 bot 级联删
- `bot_compactions`：不清理（最新一行是线程的当前摘要；不随 `bot_runs` 的 90 天保留期）；随 bot 级联删
- `bot_compaction_calls`：不清理（`/usage` 回看窗口 90 天由查询限定）；随 bot 级联删
- `bot_thread_archive`：不清理，覆盖写；随 bot 级联删。归档正文在 R2，删 bot 时 `ColdArchive.destroy` 删前缀
- `bot_compaction_jobs`：搬成功 / 被拒 / 切点失效 / 用尽重试即删；随 bot 级联删
- `bot_thread_index`：不清理（原文永久保留，回读要找几个月前的理由；不随 `bot_runs` 的 90 天保留期）；随 bot 级联删，触发器连带删 FTS 行
- `bot_thread_fts`：随 `bot_thread_index` 行删（触发器）；整库硬删时清空
- `bot_thread_fts_config`：FTS5 维护；整库硬删时清空
- `bot_thread_fts_data`：FTS5 维护（删除留墓碑，自动 merge 回收）；整库硬删时清空
- `bot_thread_fts_docsize`：随 FTS 行删；整库硬删时清空
- `bot_thread_fts_idx`：FTS5 维护；整库硬删时清空
- `bot_run_labels`：不清理（不随 `bot_runs` 的 90 天保留期）；随 bot 级联删
- `bot_thread_index_backfill`：写一次不再改；整库硬删时清空
- `xt_computer_artifacts`：删 bot 即随线程级联删行，R2 对象由 `BotOwner.deleteBot` 一并删（删对象失败只留痕）；Run 90 天清理**不带**它（`run_id` 无外键）；随硬删
- `xt_desktop_nodes`：移除 / 父会话结束即删行；未认领的接入行过期（60 s）后由 `deleteExpired` 清；随硬删
- `xt_desktop_node_nonces`：120 s 后由 `deleteExpired` 清；节点删行级联删；随硬删
- `xt_desktop_node_tickets`：60 s 后由 `deleteExpired` 清，消费即删；节点删行级联删；随硬删
- `xt_desktop_actions`：不主动清理（`settled` / `unresolved` 都留着做并发与对账证据）；随硬删
- `xt_desktop_approvers`：手机会话结束（巡检复验）即删；否则随硬删
- `xt_desktop_approver_removals`：电脑镜像里已没有该手机即删；移除电脑时清；随硬删
- `xt_desktop_approver_pairings`：新请求落库时清 1 小时前的行；移除电脑时清；随硬删
- `xt_desktop_commands`：结束超 24 h 且没唤起过 Run 的行在读电脑详情时删（`listForNode`）；唤起过 Run 的留着给线程投影；随所有者硬删
- `conn_connections`：HL 一行恒在；断开保留 `disconnected` 行（别名给历史卡片，同一账号再连写回同一行）；随整库硬删
- `conn_connection_grants`：设为 off 即删行；随 bot / 连接级联删、随整库硬删
- `conn_connection_secrets`：随连接级联删（断开 = 删行，DEK 随之消失）；随整库硬删
- `conn_connection_drafts`：10 分钟有效（转待确认时重算）；暂存凭据随结论清空、过期的在建新草稿时清空；保留 1 天供发起端读结论，建新草稿时顺手删更旧的；随整库硬删
- `conn_external_write_executions`：不删；随 bot 级联删、所有者硬删整库清
- `conn_connector_tool_calls`：不删（每日上限与断开追溯要用）；随 bot 级联删、所有者硬删整库清。行里只有出处，正文在线程里按 30 天 / 断开换占位
- `conn_mcp_oauth_clients`：不删（每个授权服务器一行、无内容、无凭据）；所有者硬删整库清
- `conn_drive_files`：随连接断开同一事务删；随连接行 / 整库硬删级联
- `conn_drive_picker_sessions`：10 分钟过期，下一次发票据时删过期行；断开同一事务删；随整库硬删
- `conn_mcp_servers`：删除 server（断开连接）不删行，留作历史卡片的只读副本；随连接行 / 整库硬删级联
- `conn_mcp_tools`：同 `conn_mcp_servers`；diff 复核确认时整份重写
- `conn_mcp_oauth_pending`：回调取走即删；草稿被取消或过了保留期（24 h）被清扫时级联删
- `skill_entries`：不过期；所有者硬删 skill（硬删票）或整库硬删时删
- `skill_versions`：每 skill 保留最近 20 版内容 + 保护集（裁剪票启用，当前全留）；元数据留到 skill 硬删；随整库硬删
- `skill_version_files`：随版本级联删；裁剪只删清单
- `skill_blobs`：无引用即在写事务内回收（裁剪 / 硬删票启用，当前不删）；随整库硬删
- `skill_bot_scopes`：改可见范围时整组重写；随 skill / bot 级联删；随整库硬删
- `skill_thread_refs`：随 bot 级联删；硬删 skill 时清线程副本后删行；随整库硬删
- `skill_official_preinstalls`：不过期；随整库硬删（之后新开库重新预置）
- `routine_webhook_tokens`：作废行保留 30 天（旧地址请求归因），之后日拍清扫删；随 Routine 级联删、随硬删
- `routine_webhook_deliveries`：30 天过期（日拍清扫）+ 每 Routine 只留最近 200 条（写入时裁）；随 Routine 级联删、随硬删
- `routine_webhook_dedupe`：窗口过期即失效，日拍清扫删；随 Routine 级联删、随硬删
- `routine_webhook_daily_accepts`：只看当天：日拍清扫删今天以前的行；随 Routine 级联删、随硬删
- `routine_webhook_day_notices`：只看当天：日拍清扫删今天以前的行；随 Routine 级联删、随硬删
- `bot_channel_identities`：常驻；解绑（连接页 / 回执按钮 / 清除所有者数据）删行；随整库硬删
- `bot_telegram_topics`：随 bot 级联删；解绑时清空；随整库硬删
- `bot_channel_turns`：随线程留存（随 bot 级联删、随整库硬删）
- `bot_channel_updates`：24 h：每次写入顺手清掉过期行；解绑时清空；随整库硬删
- `bot_telegram_approval_cards`：随 bot 级联删；解绑时清空；随整库硬删（审批结算后保留，用于后续状态更新与幂等）
- `outbox`：投成功即删；dead 行不清理（留表供运营查看，数量受 maxAttempts 与推送频率封顶）
- `bot_archive_messages`：永久保留（ADR-0242 §1 线程原文永久保留）；随 bot 级联删，R2 对象由 `ColdArchive.destroy` / 硬删所有者按前缀删
- `bot_archive_purges`：删成即删行；生命周期节拍每拍至多重试 20 个
- `bot_thread_replies`：随消息存续，不单独清理；bot 删除时随整库硬删。目标搬进冷归档后快照仍保留（引用条与模型注入都只读这一份）。
- `bot_thread_reactions`：随消息存续，不单独清理；bot 删除时随整库硬删。
- `bot_thread_overrides`：随消息存续，不单独清理；bot 删除时随整库硬删。撤回后正文置 NULL，只留墓碑时刻。

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `model_credentials.key_ciphertext` | secret | 用户 API key 密文；只在 DO 内存解密，任何接口都不返回 |
| `model_credentials.dek_wrapped` | secret | 解开 key 密文的 DEK（被 KEK 包裹） |
| `model_credentials.key_nonce` | secret | 与密文一起才有意义，同级处理 |
| `bot_ws_tickets.ticket_hash` | secret | 凭证派生值，只在服务端比对 |
| `model_credentials.key_last4` | personal | 只给本人设置页 |
| `bot_profile_entries.body` | personal | 用户偏好与事实（常看币、风险容忍等） |
| `bot_bots.instructions` | personal | 用户写的角色设定 |
| `routine_routines.task` | personal | 用户写的任务文本 |
| `bot_bots.last_message_preview` | personal | 线程内容片段 |
| `bot_approvals.intent_json` | personal | 交易意图（币种 / 方向 / 数量），只给本人 |
| `bot_owner.master_address` | personal | 链上公开，但与 Sigla 身份关联；运营日志不打 |
| `bot_ws_tickets.session_id` | internal | 会话引用，不是凭证 |
| `bot_thread_fts.body` | personal | 用户原话与助手回复的切分文本（contentless，SQL 读不回原文，但词项在倒排里）；只供本所有者的回读查询，不进日志 |
| `xt_desktop_nodes.enrollment_code_hash` | secret | 接入码派生值，只在服务端比对 |
| `xt_desktop_node_tickets.ticket_hash` | secret | 凭证派生值，只在服务端比对 |
| `xt_desktop_nodes.name` | personal | 默认取 macOS 电脑名，常含用户名字 |
| `conn_connection_secrets.secret_ciphertext` | secret | 外部服务 OAuth token 密文；只在 `ConnectorHttp` 取 token 时解，任何接口都不返回 |
| `conn_connection_secrets.dek_wrapped` | secret | 解开该连接凭据的 DEK（被 KEK 包裹） |
| `conn_connection_secrets.secret_nonce` | secret | 与密文一起才有意义，同级处理 |
| `conn_connection_drafts.code_verifier` | secret | PKCE verifier：10 分钟内与授权码合起来能换 token；消费即清空 |
| `conn_drive_files.name` | personal | 所有者 Drive 里的文件名（第三方内容，不可训练类 connector 的 (c) 字段） |
| `conn_drive_picker_sessions.ticket_hash` | secret | 票据哈希：原文能领一次该连接的 access token（10 分钟、一次性） |

未列出的字段视为 internal。

## 业务流程

### 💬 建一个 bot 并和它聊一句

1. 首次带有效会话访问 → `bot_owner.ensure` 建 `bot_owner` 行（DO 名 = `user_id`）（之后每次连上刷新 `last_connected_at`，休眠的顺带唤醒）
2. 建 bot → 插入 `bot_bots`，`session_name` = `bot-<bot_id>`，对应一个 Think session
3. 客户端要连线程 → 签 `bot_ws_tickets`（只存哈希，≤ 60 s）→ WS 升级时 `DELETE … RETURNING` 消费掉
4. 用户发消息 → `bot_runs` 插入 running（`operation_id` = 客户端请求 id）；每次模型调用累加 token / 约花费，每次 tool 调用写 `bot_run_tool_calls` 并改计数（模型接入不可用（BYOK 没有可用凭证 / 托管当日额度用完）就不产生 Run；托管模式每次模型调用结束按花费扣 `bot_allowance_buckets`）
5. 消息落进 Think session → `bot_thread_versions` / `bot_thread_heads` bump、`bot_bots` 刷新最后消息预览；Run 收尾记 `last_message_id`
6. 客户端按版本号增量同步；打开线程 = `bot_bots.last_read_at` 推到此刻

### 📈 价格穿越告警（条件 Routine）命中一次

1. 用户在 Routine 页新建（或批准 bot 提议的 `persistent_change` 卡）→ 插入 `routine_routines`，同一事务给每个条件建 `routine_condition_states`（待命 + 待定基线）
2. 第一次检查只记基线，不算命中；检查失败只写 `routine_routines.last_error` 与 `check_failures`、不产生 Run
3. 价格穿越阈值 → 该条件 `armed` 置 0，发起 `source = routine` 的 `bot_runs`（带 `hits_json`），模型写解读落线程
4. 推送前看冷却（`last_pushed_at` 1 h 内不推）、静音、`bot_quota_counters` 的 push 配额；推了就 `markPushed`（被拦下的命中照样在线程里）
5. 价格退回并越过 1% 回差 → 重新待命；改了触发器则整组 `routine_condition_states` 删掉重建

### 🧾 bot 在聊天里提议下一笔市价单

1. `hl__place_order` 构造写意图 → 现读行情报价 → 策略闸读 `te_trading_policy`（kill switch / 档位 / 额度，额度用量按 `te_venue_executions.submitted_at` 现算）
2. 每笔确认档 → 插入 `bot_approvals`（pending，`deadline` = 现在 + 5 min，epoch ms），同意图已有待确认卡则复用；每段写一条 `bot_audit_events`（闸内自动档额度内则 `decided_by = policy` 当场放行）
3. 用户在手机批准 → 条件 UPDATE 到 approved → 现价重报、重过闸
4. `te_venue_executions` 登记 pending（cloid 由 `approval_id` 派生）→ 委托 key 签名 → 发出前一刻置 submitted
5. 拿到 HL 回执 → 执行账本 settled、审批 executed（`resolved_at` + 回执锚点 `receipt_after_message_id`）→ 线程追加回执卡（DO 若在 submitted 后被驱逐，起来只按 cloid 回读，永不重发）

### 🔑 开通交易委托，90 天后续签

1. 首次签发：`te_delegation_dek` 建行；生成委托 key，密文写进新 `te_delegations` 行（requested），同时挂上签发请求 `request_json`（≤ 10 min）（部分唯一索引保证全库同时只有一个未完结请求）
2. 手机核验请求、签 `approveAgent` 交回 → DO 发给 HL → submitted；旧地址还在注销则扣着签名（`submission_json` + `submit_retry_at`）退避重发
3. 链上核到生效 → active，请求列清空、记 `activated_at`；被顶下来的旧地址写进 `te_delegation_removal_watch`
4. 到期前 7 天推一次续签提醒（`expiry_notice_at`）→ 续签 = 新建一行新 key；新的生效后旧行 expired（`rotated`），密文置空
5. 用户撤销 → revoking（同一条 UPDATE 销毁 key，即刻生效）→ 顶替上链后 revoked；行永远留着，地址不复用

## 设计要点

- **🏠 一个所有者一个库**：DO 名就是 `user_id`，没有 `owner_id` 列，也没有跨用户查询；单行表用 `CHECK (id = 1)`。硬删 = `storage.deleteAll()`，不逐表删。
- **🔐 只存密文，销毁 = 置空**：API key、委托 key 都是信封加密（KEK 在 Secrets Store），AAD 绑所有者防行搬运；委托 key 进 revoking / 终态时同一条 UPDATE 把密文置 NULL，这一刻就是撤销生效点。
- **🎯 状态机 = domain 判定 + 条件 UPDATE**：审批 / 委托 / 执行账本都由 `next*` 纯函数判合法迁移，仓储只做 `WHERE status = <旧值>` 的乐观并发写；被抢先就回 null，调用方当「已答过」。
- **🚫 submitted 之后永不重发**：执行账本在发出前一刻置 submitted，cloid 由审批 ID 派生；DO 被驱逐后只能按 cloid 回读收口，宁可 unresolved 也不双发。
- **🧮 用量与预算现算，不落累计列**：交易当日累计、action 预算、Routine 自动下单已花额度都从 `te_venue_executions.submitted_at` 现算——账本是唯一事实，避免两份数字对不上。
- **⏱️ 时间两种口径**：业务时间是 ISO TEXT（字典序可比）；与 HL / 签名请求直接对齐的时刻（`deadline`、`valid_until`、`request_expires_at`、`submit_retry_at`、`since`）是 INTEGER epoch ms。读代码时注意别混比。
- **🔢 线程同步靠版本号**：Think 存储没有更新序，`bot_thread_heads` / `bot_thread_versions` 给每条消息记最近一次被改的版本；客户端拿游标增量拉，早于 `reset_version` 的游标整线程重拉。

## 关系图

```mermaid
erDiagram
  bot_bots ||--o{ bot_approvals : "bot_id"
  bot_runs ||--o{ bot_approvals : "source_run_id"
  bot_bots ||--o{ bot_archive_messages : "bot_id"
  bot_bots ||--o{ bot_audit_events : "bot_id"
  bot_bots ||--o{ bot_channel_turns : "bot_id"
  bot_bots ||--o{ bot_compaction_calls : "bot_id"
  bot_bots ||--o{ bot_compaction_jobs : "bot_id"
  bot_bots ||--o{ bot_compactions : "bot_id"
  bot_compaction_calls ||--o{ bot_compactions : "call_id"
  bot_bots ||--o{ bot_context_budget : "bot_id"
  bot_bots ||--o{ bot_loaded_tools : "bot_id"
  bot_bots ||--o{ bot_run_labels : "bot_id"
  bot_runs ||--o{ bot_run_tool_calls : "run_id"
  bot_bots ||--o{ bot_runs : "bot_id"
  bot_bots ||--o{ bot_telegram_approval_cards : "bot_id"
  bot_bots ||--o{ bot_telegram_topics : "bot_id"
  bot_bots ||--o{ bot_thread_archive : "bot_id"
  bot_bots ||--o{ bot_thread_heads : "bot_id"
  bot_bots ||--o{ bot_thread_index : "bot_id"
  bot_bots ||--o{ bot_thread_overrides : "bot_id"
  bot_bots ||--o{ bot_thread_reactions : "bot_id"
  bot_bots ||--o{ bot_thread_replies : "bot_id"
  bot_bots ||--o{ bot_thread_versions : "bot_id"
  conn_connections ||--o{ conn_connection_grants : "connection_id"
  conn_connections ||--o{ conn_connection_secrets : "connection_id"
  conn_connections ||--o{ conn_drive_files : "connection_id"
  conn_connections ||--o{ conn_drive_picker_sessions : "connection_id"
  conn_connection_drafts ||--o{ conn_mcp_oauth_pending : "draft_id"
  conn_connections ||--o{ conn_mcp_servers : "connection_id"
  conn_mcp_servers ||--o{ conn_mcp_tools : "connection_id"
  model_providers ||--o{ model_credentials : "provider"
  model_credentials ||--o{ model_slots : "credential_id"
  routine_routines ||--o{ routine_condition_states : "routine_id"
  routine_routines ||--o{ routine_webhook_daily_accepts : "routine_id"
  routine_routines ||--o{ routine_webhook_day_notices : "routine_id"
  routine_routines ||--o{ routine_webhook_dedupe : "routine_id"
  routine_routines ||--o{ routine_webhook_deliveries : "routine_id"
  routine_routines ||--o{ routine_webhook_tokens : "routine_id"
  skill_entries ||--o{ skill_bot_scopes : "skill_id"
  skill_versions ||--o{ skill_version_files : "skill_id"
  skill_versions ||--o{ skill_version_files : "version"
  skill_blobs ||--o{ skill_version_files : "blob_hash"
  skill_entries ||--o{ skill_versions : "skill_id"
  xt_desktop_nodes ||--o{ xt_desktop_node_nonces : "node_id"
  xt_desktop_nodes ||--o{ xt_desktop_node_tickets : "node_id"
  bot_approvals ||..o{ bot_audit_events : "approval_id"
  bot_bots ||..o{ bot_ws_tickets : "bot_id"
  bot_bots ||..o{ bot_profile_entries : "来源 bot"
  bot_channel_turns ||..o{ bot_runs : "run_id"
  bot_allowance_buckets {
    TEXT bucket_id PK
    TEXT kind
    TEXT amount_usd
    TEXT used_usd
    TEXT starts_at
    TEXT expires_at
    TEXT source_ref
    TEXT created_at
  }
  bot_allowance_claims {
    TEXT kind PK
    TEXT request_id
    TEXT grant_id
    TEXT expires_at
    TEXT next_attempt_at
    TEXT updated_at
  }
  bot_approvals {
    TEXT approval_id PK
    TEXT bot_id FK
    TEXT source_deployment_id
    TEXT kind
    TEXT action
    TEXT intent_hash
    TEXT intent_json
    TEXT preview_json
    TEXT source_run_id FK
    TEXT source_tool_call_id
    TEXT reason_codes_json
    INTEGER deadline
    TEXT status
    TEXT result_json
    TEXT decided_by
    TEXT receipt_after_message_id
    TEXT created_at
    TEXT updated_at
    TEXT resolved_at
    TEXT taint_sources_json
    TEXT skills_in_context_json
    TEXT authority
    INTEGER version
  }
  bot_archive_messages {
    TEXT bot_id PK
    TEXT message_id PK
    INTEGER generation
    INTEGER ordinal
    TEXT parent_id
    TEXT role
    TEXT recorded_at
  }
  bot_archive_purges {
    TEXT bot_id PK
    TEXT requested_at
    INTEGER attempts
  }
  bot_audit_events {
    INTEGER seq PK
    TEXT bot_id FK
    TEXT approval_id
    TEXT stage
    TEXT detail_json
    TEXT at
  }
  bot_bots {
    TEXT bot_id PK
    TEXT name
    TEXT instructions
    TEXT template_key
    INTEGER template_version
    TEXT session_name UK
    TEXT created_at
    TEXT updated_at
    TEXT avatar_shape
    INTEGER notifications_muted
    TEXT last_message_at
    TEXT last_message_preview
    TEXT last_assistant_message_at
    TEXT last_read_at
    TEXT avatar_color
  }
  bot_channel_identities {
    TEXT channel PK
    TEXT external_id
    TEXT created_at
    TEXT suspended_at
    TEXT first_message_noticed_at
  }
  bot_channel_turns {
    TEXT run_id PK
    TEXT bot_id FK
    TEXT message_id UK
    TEXT channel
    INTEGER message_thread_id
    TEXT created_at
    TEXT input
  }
  bot_channel_updates {
    TEXT channel PK
    INTEGER update_id PK
    TEXT received_at
  }
  bot_compaction_calls {
    TEXT call_id PK
    TEXT bot_id FK
    TEXT created_at
    TEXT model_access
    TEXT provider
    TEXT model_id
    INTEGER input_tokens
    INTEGER output_tokens
    INTEGER cached_tokens
    TEXT cost_estimate_usd
  }
  bot_compaction_jobs {
    TEXT bot_id PK
    TEXT created_at
    TEXT cut_message_id
    TEXT prepared_json
  }
  bot_compactions {
    TEXT compaction_id PK
    TEXT bot_id FK
    TEXT created_at
    TEXT cut_message_id
    TEXT summary
    TEXT ledger_json
    INTEGER degraded
    TEXT call_id FK
    TEXT model_origin
    TEXT approval_ledger_json
    TEXT taint_sources_json
    TEXT used_skills_json
  }
  bot_context_budget {
    TEXT bot_id PK
    INTEGER anchor_prompt_tokens
    INTEGER anchor_estimate_tokens
    TEXT anchor_provider
    TEXT anchor_model_id
    TEXT anchor_run_id
    TEXT anchor_at
    TEXT overflow_at
    INTEGER compaction_failures
  }
  bot_entitlement_snapshot {
    INTEGER id PK
    TEXT plan_key
    TEXT access_until
    INTEGER version
    TEXT features_json
    TEXT recorded_at
  }
  bot_loaded_tools {
    TEXT bot_id PK
    TEXT tool PK
    TEXT loaded_at
    TEXT last_used_at
  }
  bot_owner {
    INTEGER id PK
    TEXT user_id
    TEXT master_address
    TEXT status
    TEXT status_changed_at
    TEXT last_connected_at
    TEXT purge_at
    TEXT created_at
  }
  bot_profile_entries {
    TEXT entry_id PK
    TEXT body
    TEXT source
    TEXT source_bot_id
    TEXT source_run_id
    TEXT source_message_id
    INTEGER revision
    TEXT superseded_by
    TEXT inactive_at
    TEXT created_at
    TEXT updated_at
  }
  bot_quota_counters {
    TEXT day PK
    TEXT kind PK
    INTEGER count
  }
  bot_routine_allowance_days {
    TEXT day PK
    TEXT spent_usd
    TEXT paused_notified_at
    TEXT updated_at
  }
  bot_run_labels {
    TEXT run_id PK
    TEXT bot_id FK
    TEXT kind PK
    TEXT value PK
  }
  bot_run_tool_calls {
    TEXT run_id PK
    INTEGER seq PK
    TEXT tool
    INTEGER ok
    TEXT error_code
    INTEGER duration_ms
    INTEGER hl_weight
    TEXT source_urls_json
  }
  bot_runs {
    TEXT run_id PK
    TEXT bot_id FK
    TEXT source
    TEXT routine_id
    TEXT status
    TEXT failure_reason
    TEXT started_at
    TEXT finished_at
    TEXT model_slot
    TEXT provider
    TEXT model_id
    INTEGER input_tokens
    INTEGER output_tokens
    INTEGER cached_tokens
    TEXT cost_estimate_usd
    TEXT plan_allowance_usd
    INTEGER tool_call_count
    INTEGER search_count
    INTEGER read_untrusted
    TEXT hits_json
    TEXT first_message_id
    TEXT last_message_id
    TEXT operation_id
    TEXT model_access
    TEXT model_origin
    INTEGER max_call_input_tokens
    INTEGER context_start_tokens
    INTEGER custom_context
    TEXT taint_sources_json
    TEXT delivery_json
    TEXT loaded_skills_json
    TEXT entry
  }
  bot_telegram_approval_cards {
    TEXT approval_id PK
    TEXT bot_id FK
    INTEGER message_id
    INTEGER message_thread_id
    TEXT tier
    TEXT created_at
  }
  bot_telegram_topics {
    TEXT bot_id PK
    INTEGER message_thread_id UK
    TEXT created_at
  }
  bot_thread_archive {
    TEXT bot_id PK
    TEXT archive_leaf_id
    INTEGER generations
    INTEGER archived_rows
    INTEGER custom_origin
    TEXT last_archived_at
    INTEGER failures
    TEXT last_failure_at
    TEXT last_failure_reason
    TEXT taint_sources_json
  }
  bot_thread_fts {
    ANY body
    ANY bot_thread_fts
    ANY rank
  }
  bot_thread_fts_config {
    ANY k PK
    ANY v
  }
  bot_thread_fts_data {
    INTEGER id PK
    BLOB block
  }
  bot_thread_fts_docsize {
    INTEGER id PK
    BLOB sz
    INTEGER origin
  }
  bot_thread_fts_idx {
    ANY segid PK
    ANY term PK
    ANY pgno
  }
  bot_thread_heads {
    TEXT bot_id PK
    INTEGER version
    INTEGER reset_version
  }
  bot_thread_index {
    INTEGER rid PK
    TEXT bot_id FK
    TEXT message_id
    TEXT role
    TEXT run_id
    TEXT recorded_at
    TEXT content_hash
    INTEGER indexed
  }
  bot_thread_index_backfill {
    INTEGER id PK
    TEXT completed_at
  }
  bot_thread_overrides {
    TEXT bot_id PK
    TEXT message_id PK
    TEXT body
    TEXT edited_at
    TEXT removed_at
  }
  bot_thread_reactions {
    TEXT bot_id PK
    TEXT message_id PK
    TEXT emoji PK
    TEXT created_at
  }
  bot_thread_replies {
    TEXT bot_id PK
    TEXT message_id PK
    TEXT reply_to_message_id
    TEXT author
    TEXT excerpt
    TEXT nonce
    TEXT created_at
  }
  bot_thread_versions {
    TEXT bot_id PK
    TEXT message_id PK
    INTEGER version
    TEXT created_at
  }
  bot_ws_tickets {
    TEXT ticket_hash PK
    TEXT bot_id
    TEXT expires_at
    TEXT session_id
  }
  conn_connection_drafts {
    TEXT draft_id PK
    TEXT connector_id
    TEXT client
    TEXT bot_ids_json
    TEXT nonce_hash
    TEXT code_verifier
    TEXT redirect_uri
    TEXT status
    TEXT connection_id
    INTEGER reconnected
    TEXT failure
    TEXT created_at
    TEXT expires_at
    TEXT target_connection_id
    TEXT return_origin
    TEXT pending_connection_id
    BLOB held_ciphertext
    BLOB held_nonce
    BLOB held_dek_wrapped
    INTEGER held_kek_version
    TEXT held_expires_at
    TEXT external_subject
    TEXT external_account
    TEXT scopes_json
    TEXT completion_hash
    TEXT grant_bot_id
  }
  conn_connection_grants {
    TEXT connection_id PK
    TEXT bot_id PK
    TEXT level
    TEXT updated_at
    TEXT write_mode
  }
  conn_connection_secrets {
    TEXT connection_id PK
    INTEGER generation
    BLOB secret_ciphertext
    BLOB secret_nonce
    BLOB dek_wrapped
    INTEGER kek_version
    TEXT expires_at
    TEXT updated_at
  }
  conn_connections {
    TEXT connection_id PK
    TEXT connector_id
    TEXT alias
    TEXT external_account
    TEXT status
    TEXT created_at
    TEXT external_subject
    TEXT scopes_json
    TEXT reauth_notified_at
  }
  conn_connector_tool_calls {
    INTEGER seq PK
    TEXT tool_call_id
    TEXT bot_id
    TEXT connector_id
    TEXT connection_id
    TEXT tool
    TEXT called_at
    TEXT clear
    TEXT cleared_at
  }
  conn_drive_files {
    TEXT connection_id PK
    TEXT file_id PK
    TEXT name
    TEXT mime_type
    TEXT source
    INTEGER shared
    TEXT added_at
  }
  conn_drive_picker_sessions {
    TEXT ticket_hash PK
    TEXT connection_id FK
    TEXT client
    TEXT status
    TEXT expires_at
    TEXT created_at
  }
  conn_external_write_executions {
    TEXT approval_id PK
    TEXT bot_id
    TEXT connection_id
    TEXT status
    TEXT outcome_json
    TEXT created_at
    TEXT updated_at
    TEXT submitted_at
    INTEGER auto
    TEXT source_run_id
    INTEGER tainted
  }
  conn_mcp_oauth_clients {
    TEXT issuer PK
    TEXT client_id
    TEXT registered_at
  }
  conn_mcp_oauth_pending {
    TEXT draft_id PK
    TEXT connection_id
    BLOB ciphertext
    BLOB nonce
    BLOB dek_wrapped
    INTEGER kek_version
    TEXT origin
    TEXT host
    TEXT created_at
  }
  conn_mcp_servers {
    TEXT connection_id PK
    TEXT slug UK
    TEXT origin
    TEXT host
    TEXT auth
    TEXT owner_note
    TEXT status
    TEXT snapshot_hash
    INTEGER keep
    TEXT changed_notified_at
    TEXT created_at
    TEXT auth_origin
    TEXT pending_auth_origin
  }
  conn_mcp_tools {
    TEXT connection_id PK
    TEXT remote_name PK
    TEXT name
    INTEGER position
    TEXT description
    TEXT input_schema_json
    INTEGER read_only_hint
    INTEGER url_params
    INTEGER money_locked
    INTEGER oversized
    TEXT hash
    INTEGER enabled
    TEXT level
  }
  model_access {
    INTEGER id PK
    TEXT mode
    TEXT changed_at
  }
  model_credentials {
    TEXT id PK
    TEXT provider FK
    BLOB key_ciphertext
    BLOB key_nonce
    BLOB dek_wrapped
    INTEGER kek_version
    TEXT key_last4
    TEXT status
    TEXT status_changed_at
    TEXT created_at
    TEXT updated_at
    TEXT region
    TEXT endpoint_name
    TEXT endpoint_base_url
    TEXT endpoint_models_json
  }
  model_providers {
    TEXT provider PK
  }
  model_slots {
    TEXT slot PK
    TEXT credential_id FK
    TEXT model_id
    TEXT updated_at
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
  routine_condition_states {
    TEXT routine_id PK
    INTEGER idx PK
    INTEGER armed
    INTEGER baseline_pending
    TEXT snapshot_json
    TEXT updated_at
  }
  routine_routines {
    TEXT routine_id PK
    TEXT bot_id
    TEXT name
    TEXT task
    TEXT trigger_json
    TEXT model_slot
    INTEGER enabled
    TEXT next_fire_at
    TEXT last_checked_at
    TEXT last_error
    TEXT last_pushed_at
    TEXT created_at
    TEXT updated_at
    INTEGER check_failures
    TEXT task_source_run_id
    INTEGER task_untrusted
    TEXT desktop_node_id
  }
  routine_webhook_daily_accepts {
    TEXT routine_id PK
    TEXT utc_day PK
    INTEGER accepted
  }
  routine_webhook_day_notices {
    TEXT routine_id PK
    TEXT utc_day PK
    TEXT kind PK
    TEXT noticed_at
  }
  routine_webhook_dedupe {
    TEXT routine_id PK
    TEXT dedupe_source PK
    TEXT dedupe_key PK
    TEXT delivery_id
    TEXT run_id
    TEXT expires_at
  }
  routine_webhook_deliveries {
    TEXT delivery_id PK
    TEXT routine_id FK
    TEXT received_at
    TEXT outcome
    TEXT run_id
    TEXT content_type
    INTEGER bytes
    TEXT body_sha256
    TEXT body
    TEXT dedupe_source
    TEXT dedupe_key
    TEXT source_ip
    TEXT source_country
    INTEGER test
  }
  routine_webhook_tokens {
    TEXT token_hash PK
    TEXT routine_id FK
    INTEGER key_version
    TEXT last4
    TEXT created_at
    TEXT revoked_at
  }
  schema_migrations {
    TEXT namespace PK
    INTEGER version PK
    TEXT applied_at
  }
  skill_blobs {
    TEXT hash PK
    TEXT text
    INTEGER chars
    INTEGER bytes
  }
  skill_bot_scopes {
    TEXT skill_id PK
    TEXT bot_id PK
  }
  skill_entries {
    TEXT skill_id PK
    TEXT kind
    TEXT official_key
    TEXT name UK
    INTEGER current_version
    INTEGER enabled
    TEXT invocation
    INTEGER locked
    TEXT catalog_description
    INTEGER catalog_description_by_owner
    TEXT scope_mode
    TEXT last_loaded_at
    TEXT created_at
    TEXT updated_at
  }
  skill_official_preinstalls {
    TEXT official_key PK
    TEXT outcome
    TEXT at
  }
  skill_settings {
    INTEGER id PK
    INTEGER bot_writes
  }
  skill_thread_refs {
    TEXT skill_id PK
    TEXT bot_id PK
    TEXT message_id PK
    TEXT kind PK
  }
  skill_version_files {
    TEXT skill_id PK
    INTEGER version PK
    TEXT path PK
    TEXT blob_hash FK
  }
  skill_versions {
    TEXT skill_id PK
    INTEGER version PK
    INTEGER parent_version
    TEXT origin
    TEXT actor_kind
    TEXT actor_bot_id
    TEXT actor_bot_name
    TEXT actor_run_id
    TEXT actor_thread_id
    TEXT name
    TEXT title
    TEXT description
    TEXT content_hash
    INTEGER content_chars
    INTEGER content_pruned
    TEXT taint_sources_json
    TEXT derived_from_json
    INTEGER restored_from
    TEXT change_note
    TEXT created_at
    TEXT required_connections_json
    TEXT scan_json
    TEXT passthrough_json
    TEXT revocation_id
  }
  xt_computer_artifacts {
    TEXT artifact_id PK
    TEXT bot_id
    TEXT run_id
    TEXT r2_key
    TEXT name
    TEXT file_name
    TEXT mime
    INTEGER size_bytes
    TEXT created_at
  }
  xt_computer_settlements {
    TEXT settlement_id PK
    TEXT day
    TEXT run_seconds
    TEXT cost_usd
    TEXT sources
    TEXT ended_at
    TEXT created_at
  }
  xt_desktop_actions {
    TEXT action_id PK
    TEXT node_id
    TEXT tool_call_id
    TEXT action_hash
    TEXT state
    TEXT created_at
    TEXT settled_at
    TEXT source
  }
  xt_desktop_approver_pairings {
    TEXT pairing_id PK
    TEXT node_id
    TEXT approver_id
    TEXT session_id
    TEXT device_name
    TEXT public_key
    TEXT status
    TEXT created_at
  }
  xt_desktop_approver_removals {
    TEXT node_id PK
    TEXT approver_id PK
    TEXT created_at
  }
  xt_desktop_approvers {
    TEXT approver_id PK
    TEXT session_id
    TEXT device_name
    TEXT public_key
    TEXT created_at
  }
  xt_desktop_commands {
    TEXT node_id PK
    TEXT command_id PK
    TEXT bot_id
    TEXT summary
    TEXT started_at
    TEXT state
    INTEGER exit_code
    TEXT killed_reason
    TEXT ended_at
    TEXT finished_at
    TEXT wake_run_id
  }
  xt_desktop_node_nonces {
    TEXT node_id PK
    TEXT nonce PK
    TEXT expires_at
  }
  xt_desktop_node_tickets {
    TEXT ticket_hash PK
    TEXT node_id FK
    TEXT expires_at
  }
  xt_desktop_nodes {
    TEXT node_id PK
    TEXT name
    TEXT parent_session_id
    TEXT status
    TEXT public_key
    TEXT enrollment_code_hash
    TEXT enrollment_expires_at
    TEXT mirror
    INTEGER disabled_remotely
    TEXT app_version
    TEXT last_seen_at
    TEXT created_at
  }
```
