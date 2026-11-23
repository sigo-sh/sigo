<!-- 生成文件，勿手改。改语义：docs/data/strategy-owner-do/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build strategy-owner-do -->
# StrategyOwner DO 数据字典

> 每个所有者一间「策略工作室」：写过的策略脚本与不可改的版本、运行配置、回测记录（摘要），以及模拟部署的逐根账本、事件与权益曲线。
>
> 不存钱：回测与模拟部署只算模拟账本，不对应任何 HL 订单，订单 / 仓位 / 资产权威在 Hyperliquid L1（ADR-0083）；行情归 `MARKET_ARCHIVE` 行情归档（采集 DO 写）；回测大块结果归 R2 `BACKTEST_RESULTS`；所有者身份与最近活跃时间归 USER_DB（apps/server）。

- 引擎：Cloudflare Durable Object SQLite（每所有者一实例）；绑定：STRATEGY_OWNER → StrategyOwner（apps/strategy/wrangler.jsonc）
- 迁移：`contexts/strategy/src/infrastructure/sqlite/migrations.ts`（v1、v2、v3、v4、v5、v6、v7、v8、v9、v10、v11）
- 迁移指纹：`sha256:5ad3951822501230`（语义层已对齐）
- 通用语言：[contexts/strategy/CONTEXT.md](../../../contexts/strategy/CONTEXT.md)
- 人读版：[strategy-owner-do.html](./strategy-owner-do.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 一个所有者一个库：DO 名 = USER_DB `users.user_id`（`getByName(userId)`），库里没有 owner 列，不同所有者天然互不可读（ADR-0227 第 2 条）。
- 业务时间一律存 INTEGER epoch 毫秒（UTC），与 K 线 / 引擎时间轴对齐——这是 `docs/data/CONVENTIONS.md` 约定 3（ISO TEXT）的已接受例外，不迁移、新列延续；迁移账本 `schema_migrations.applied_at` 照常是 ISO TEXT，`owner_state.value` 把毫秒存成十进制字符串。
- 金额 / 价格 / 权益 / 回撤百分比一律存十进制字符串（TEXT），读出后进 BigNumber，不经 `number` 中转。
- 运行配置、回测结果摘要、引擎快照、事件都以 JSON 文本列存（`*_json`）；读时 `RunConfigSchema` 校验运行配置、`engineSnapshotOf` 校验快照格式版本。
- 外键由 DO SQLite 强制执行；没有 CHECK 约束，枚举值（`status` / `kind` / `*_reason` / `origin_kind`）只由领域类型约束。
- 多步写：同步、无 `await` 的连续 `sql.exec` 不会被别的请求插进来（DO 输入闸）；部署变更显式用 `transactionSync` 包成一个事务。跨 `await` 的判定 → 落库（回测、部署操作）靠 DO 内排队串行。
- 迁移是 `STRATEGY_SCHEMA_MIGRATIONS` 有序数组，🔒 只增不改（`apps/strategy/src/doMigrations.snapshot.test.ts` 快照守），DO 构造函数里同步跑完才接请求；旧行的新列为 NULL，读时按注明的默认值解释。
- 除了「回测落库后 R2 写失败」的补偿删除与沙箱包的跨日清理，库里没有任何删除路径，也没有 cron / alarm 清理。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 脚本与配置 | 写了什么策略、保存过哪些版本、配了哪些运行参数 | `custom_observation_revisions` `run_configs` `scripts` `versions` |
| 回测 | 这个版本在过去会怎样交易、今天还能跑几次 | `backtests` |
| 模拟部署 | 正在跑的部署走到哪根了、发生了什么、权益怎么变 | `deployment_equity` `deployment_events` `deployments` `outbox` |
| 运行时簿记 | 沙箱今天装了哪些版本、休眠什么时候查过、库迁到第几版 | `owner_state` `sandbox_bundle_versions` `schema_migrations` |

## 聚合（DDD）

### StrategyScript

- 根：`scripts`；成员表：`scripts`、`versions`
- 策略脚本与它只追加的版本序列。版本一经保存不可改，回测与部署按 id 直接钉住某个版本。
- 领域对象：
  - `StrategyScript / StrategyVersion / VersionOrigin` — `contexts/strategy/src/domain/entities/strategy.ts`：脚本、版本（源码 + 产物）与来源
  - `compileScript` — `contexts/strategy/src/domain/script/compileScript.ts`：保存前的静态校验 + 转译 + 参数声明提取
  - `officialTemplate` — `contexts/strategy/src/domain/templates/officialTemplates.ts`：官方模板目录（代码常量，不在库里）
  - `saveVersion / createScript` — `contexts/strategy/src/application/strategyScripts.ts`：用例

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 版本保存后不可修改 | db | 触发器 `versions_immutable`（任何 UPDATE 都 ABORT）；仓储也没有改版本的方法 |
| 同一脚本内版本号唯一，从 1 起递增 | db | UNIQUE `(script_id, number)` + `appendVersion` 的 `COALESCE(MAX(number), 0) + 1`（同步执行，无并发窗口） |
| 版本必须属于已存在的脚本 | db | 外键 `versions.script_id → scripts.id` |
| 版本保存前必须通过静态校验与转译；不在 Worker 里执行脚本 | domain | `saveVersion` → `compileScript`（strategyScripts.ts） |
| 来源：`origin_kind = user` ⇒ `template_id = ''`；`official_template` 或 NULL ⇒ `template_id` 是模板 id | domain | `appendVersion` 写入 / `originOf` 读出（strategyRepository.ts），库里无 CHECK |
| 执行的是转译产物；v3 前旧行无产物时按源码现转译，转译失败即报错 | domain | `compiledOf`（strategyRepository.ts） |
| 脚本删除只写一次 `deleted_at`，保留脚本、版本以及历史回测和部署的关联 | sql | `softDeleteScript` 只更新 `deleted_at IS NULL` 的脚本；`deploymentStrategy` 读取已软删脚本供历史部署显示 |
| 运行中或暂停中的模拟或实盘部署会阻止删除 | domain | `deleteScript` 检查 `listActive`，在 `createDeploymentRunner` 中与部署启停共用队列 |
| 出处：`provenance_kind = bot` ⇒ `bot_id` 有值，`thread_id` 有值或为 NULL（调用方只给了 Bot、不在某段对话里，SIGLA-2188）；`user` 或 NULL ⇒ 两列为 NULL。出处只用于展示与筛选，不影响归属与任何运行规则（ADR-0224 Addendum 2026-11-09） | domain | `provenanceValues` 写入 / `provenanceOf` 读出（infrastructure/sqlite/provenanceColumns.ts）；库里只有 `provenance_kind` 的 CHECK |

### ObservationLibrary

- 根：`custom_observation_revisions`；成员表：`custom_observation_revisions`
- 所有者的观察点库：每条自定义观察点按修订只追加。策略版本按「库 ID + 修订号」抄副本，与库表之间没有外键也不回查。
- 领域对象：
  - `CustomObservation` — `contexts/strategy/src/domain/entities/customObservation.ts`：库条目（某个修订 + 出处）
  - `checkCustomObservationCode` — `contexts/strategy/src/domain/structured/customObservation.ts`：代码的静态校验与「Reads」派生
  - `pinCustomObservations / pinnedRevisions` — `contexts/strategy/src/domain/structured/pinCustomObservations.ts`：保存版本时把引用到的修订抄进定义；读出版本钉住的修订
  - `saveCustomObservation / getCustomObservation / updateStrategyObservations` — `contexts/strategy/src/application/observations/observationLibrary.ts`：用例：新建 / 追加修订 / 列出带 usedBy / 更新到新版

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 修订保存后不可修改 | db | 触发器 `custom_observation_revisions_immutable`（任何 UPDATE 都 ABORT）；仓储也没有改 / 删修订的方法 |
| 同一条内修订号唯一，从 1 起递增 | db | 主键 `(observation_id, revision)` + `appendCustomObservation` 的 `COALESCE(MAX(revision), 0) + 1`（同步执行，无并发窗口） |
| 代码保存前必须通过静态校验；不在 Worker 里执行 | domain | `saveCustomObservation` → `checkCustomObservationCode`（observationLibrary.ts） |
| 内容与最新修订完全相同的保存不追加修订 | domain | `sameContent`（observationLibrary.ts） |
| 库里再加修订不改变任何已有策略版本：版本执行的是保存时钉住的副本 | domain | `pinCustomObservations` 只在保存版本时调用；编译只读 `customObservations`（compileDefinition.ts） |

### RunConfig

- 根：`run_configs`；成员表：`run_configs`
- 脚本名下的运行配置，可原地修改；使用方（回测、部署）各自拍快照，所以修改不追溯。
- 领域对象：
  - `RunConfig / RunConfigSchema` — `contexts/strategy/src/domain/value-objects/runConfig.ts`：zod strictObject：币、周期、杠杆 1–50、初始资金为正的十进制串、参数取值、成本
  - `StoredRunConfig` — `contexts/strategy/src/domain/entities/strategy.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 运行配置必须属于已存在的脚本 | db | 外键 `run_configs.script_id → scripts.id`；`createRunConfig` 用例先查脚本 |
| `config_json` 永远是合法的 `RunConfig` | domain | 路由层 zod 校验写入、`configOf` → `RunConfigSchema.parse` 读出 |
| 回测 / 部署只能用同一脚本的运行配置 | domain | `runBacktest` / `startDeployment` 比对 `runConfig.scriptId !== version.scriptId` → `run_config_not_found`（库里无复合外键） |
| 改运行配置不影响已有回测与部署 | domain | `backtests.config_json` / `deployments.config_json` 存发起时快照 |

### Backtest

- 根：`backtests`；成员表：`backtests`
- 一次回测的身份与报告摘要；大块结果在 R2。写入即终态（completed / failed），不再改。
- 领域对象：
  - `BacktestRecord / backtestReuseKey / isTruncated / splitBacktestResult` — `contexts/strategy/src/domain/entities/strategy.ts`：记录、复用键、截断判定、摘要与大块的拆分
  - `runBacktest / createBacktestRunner / DAILY_BACKTEST_QUOTA` — `contexts/strategy/src/application/backtests.ts`：复用 → 配额 → 沙箱 → 落库 → 写 R2
  - `createBacktestDetailsStore` — `contexts/strategy/src/infrastructure/backtests/backtestDetailsStore.ts`：R2 `backtests/<id>.json`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 「同一次回测」只跑一次，再请求直接返回最早那条，不计配额 | domain | `backtestReuseKey` + `findBacktestByReuseKey`（索引 `backtests_by_reuse_key`）；`reuse_key` 无 UNIQUE，靠 `createBacktestRunner` 串行排队防并发重复 |
| 每个所有者每个 UTC 日最多新跑 100 次（失败也算，复用不算） | sql | `countBacktestsSince(dayStart)`（索引 `backtests_by_created_at`）+ `DAILY_BACKTEST_QUOTA`；同样靠排队防并发绕过 |
| `completed` 的回测在 R2 一定有大块结果；R2 写失败就删掉刚落库的那条（不占配额） | domain | `runBacktest` 的补偿 `deleteBacktest`（backtests.ts） |
| `status` 与 `outcome_json.status` 一致 | sql | `saveBacktest` 从同一个 `record.outcome` 写两列 |
| 数据段只截到当时归档里有数据的部分，之后采进来的行情不会混进旧回测 | domain | `runBacktest` 按首根 / 末根定 `range_*`；复现按 `data_revision` 读归档 |
| 回测引用的版本与运行配置必须存在 | db | 外键 `backtests.version_id` / `backtests.run_config_id` |

### Deployment

- 根：`deployments`；成员表：`deployments`、`deployment_events`、`deployment_equity`
- 模拟部署：部署行（含引擎快照）+ 只追加的事件流 + 权益曲线。每次状态转换三者在一个事务里一起写。
- 领域对象：
  - `Deployment / DeploymentEvent / DeploymentChange` — `contexts/strategy/src/domain/entities/deployment.ts`：部署、事件联合类型、一次变更要写的东西
  - `pausedDeployment / stoppedDeployment / settledBar / intrabarSettled` — `contexts/strategy/src/domain/deployment/transitions.ts`：纯函数状态转换
  - `MAX_ACTIVE_DEPLOYMENTS / MAX_CONSECUTIVE_ERRORS / drawdownBreached / isOwnerDormant` — `contexts/strategy/src/domain/deployment/lifecycle.ts`：生命周期规则
  - `nextRunAfter / ARCHIVE_RETRY_MS` — `contexts/strategy/src/domain/deployment/schedule.ts`：`next_run_at` 的计算
  - `EngineSnapshot` — `contexts/strategy/src/domain/engine/session.ts`：`snapshot_json` 的形状

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 部署行、快照、新事件、新权益点要么一起写下，要么都不写 | sql | `save` 的 `storage.transactionSync`（deploymentRepository.ts） |
| 事件在部署内按 `seq` 连续编号、只追加 | db | PK `(deployment_id, seq)` + `appendEvents` 的 `MAX(seq) + 1`；无 UPDATE / DELETE 路径 |
| 权益点每部署每时刻一条，同时刻再写覆盖 | db | PK `(deployment_id, time)` + `appendEquity` 的 `ON CONFLICT … DO UPDATE` |
| 每人最多 10 个活跃部署（运行中 + 暂停中） | domain | `MAX_ACTIVE_DEPLOYMENTS`（`startDeployment`）；部署操作在 DO 内排队串行 |
| `stopped` 是终态：暂停 / 恢复 / 换版本对已停止的部署一律拒绝 | domain | lifecycle.ts 用例返回 `deployment_stopped`；库里 `status` 无 CHECK |
| `pause_reason` 只在暂停中有值，`stop_reason` / `stopped_at` 只在停止后有值；停止 ⇒ `next_run_at` 为 NULL | domain | `pausedDeployment` / `stoppedDeployment` / `resumeDeployment` |
| 运行中连续 3 根交易根求值出错自动暂停；收盘权益从最高点回撤到上限自动停止 | domain | `settledBar`（transitions.ts）+ `MAX_CONSECUTIVE_ERRORS` / `drawdownBreached` |
| 快照格式版本对不上就报错，不按错的格式推进 | domain | `engineSnapshotOf`（deploymentRepository.ts，只认 `v: 1`） |
| 用户停止按最近一小时内已收盘 15m 的收盘价平仓，拿不到就拒绝 | domain | `stopDeployment` → `no_price`（stop.ts，`STOP_PRICE_MAX_AGE_MS`） |
| 模拟账本不是金融权威，不产生任何 HL 订单 | external | ADR-0083；实盘运行（M2）另走 Bot 写管线 |
| 部署出处启动时定下、之后不变：`bot` ⇒ `bot_id` 有值，`thread_id` 有值或为 NULL（SIGLA-2188）；`user` 或 NULL ⇒ 两列为 NULL | domain | `startDeployment` / `startLiveDeployment` 写入；`save` 把 `provenance` 原样写回（deploymentRepository.ts `rowValues`）；库里只有 `provenance_kind` 的 CHECK |

生命周期「模拟部署」：运行中 / 已暂停 / 已停止

- 运行中 → 已暂停：用户暂停（`user`）/ 连续 3 根出错（`errors`）/ 所有者 30 天没打开 App（`dormant`）
- 已暂停 → 运行中：用户恢复或一键恢复休眠部署：按归档历史重新预热到游标，`consecutive_errors` 清零
- 运行中 → 运行中：alarm 推进一根（游标前移、写事件与权益）/ 换版本（重新预热，撤旧挂单）
- 已暂停 → 已暂停：alarm 推进一根：只走账本（离场单、强平、资金费），不进沙箱
- 运行中 → 已停止：用户停止（`user`）/ 收盘触到回撤上限（`drawdown`）：平仓、撤挂单、`next_run_at` 置空
- 已暂停 → 已停止：用户停止 / 暂停中走账本时触到回撤上限

### SandboxBundle（辅助）

- 根：`sandbox_bundle_versions`；成员表：`sandbox_bundle_versions`
- 当天进过沙箱的版本清单，决定今天的 Dynamic Worker 包 id 与装载内容。不是业务实体，只服务计费与装载。
- 领域对象：
  - `enterSandboxBundle` — `contexts/strategy/src/application/sandboxBundle.ts`：记入当天包并返回包内版本 id 与按需装载产物的函数

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 只保留当天的包；同一天同一版本只记一次 | sql | `addToSandboxBundle`：先 `DELETE … WHERE day < ?` 再 `INSERT OR IGNORE`；PK `(day, version_id)` |
| 只有新跑的回测和运行中部署的推进才记入（复用命中、暂停中走账本不记） | domain | `runBacktest` / `advanceDeployment` 调 `enterSandboxBundle` 的位置 |

### OwnerState（辅助）

- 根：`owner_state`；成员表：`owner_state`
- 所有者级键值。当前只给休眠检查做节流。
- 领域对象：
  - `DORMANCY_CHECK_INTERVAL_MS / isOwnerDormant` — `contexts/strategy/src/domain/deployment/lifecycle.ts`
  - `pauseIfOwnerDormant` — `contexts/strategy/src/application/deployment/advance.ts`：alarm 推进完之后调用

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 休眠检查每天最多向 server 查一次；查不到（server 不可用）不算查过、不暂停 | domain | `pauseIfOwnerDormant`：只在拿到 `lastSeenAt` 后才 `markDormancyChecked` |
| 每个键一行 | db | PK `key` + `ON CONFLICT (key) DO UPDATE` |

### SchemaMigrations（辅助）

- 根：`schema_migrations`；成员表：`schema_migrations`
- 迁移 runner 的版本簿记。
- 领域对象：
  - `migrateStrategySchema` — `contexts/strategy/src/infrastructure/sqlite/migrate.ts`：DO 构造函数里同步调用
  - `STRATEGY_SCHEMA_MIGRATIONS` — `contexts/strategy/src/infrastructure/sqlite/migrations.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 迁移版本从 1 起连续；每版 `up` 与版本行在同一事务里，失败整版回滚、DO 构造失败 | domain | `migrateStrategySchema`（migrate.ts） |
| 已发布的迁移只增不改 | domain | `apps/strategy/src/doMigrations.snapshot.test.ts` 快照比对（CI） |

### Outbox（辅助）

- 根：`outbox`；成员表：`outbox`
- DO 外发的事务 outbox：状态变更与外发同成同败，至少一次投递。不是业务实体，机制由 `@sigla/durable-work` 唯一实现。
- 领域对象：
  - `enqueue / drainOutbox / nextOutboxDueAt` — `packages/durable-work/src/outbox.ts`：入表、投递与退避、下次到期
  - `runAlarm` — `packages/durable-work/src/beat.ts`：StrategyOwner.alarm 合成「部署推进 + drainOutbox」，先排兜底拍
  - `STRATEGY_PUSH_TOPIC / strategyOutboxSinks` — `apps/strategy/src/platform/outboxSinks.ts`：topic 声明与 Queue sink 装配

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 推送意图与部署状态变更同成同败 | sql | `deploymentRepository.save` 的 `transactionSync` 里跑 `alongside`（`saveAndNotify` → `DeploymentNotifier.notify` → `enqueue`） |
| 同 topic 同合并键的活行至多一条 | db | 部分唯一索引 `outbox_coalesce`（`coalesce_key IS NOT NULL AND dead_at IS NULL`） |
| 满 maxAttempts 次失败置 dead，onDead 只回调一次 | sql | `drainOutbox` 只取 `dead_at IS NULL` 的行 |
| 载荷入表前过 topic schema | domain | `enqueue` 里 `topic.schema.parse` |

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `backtests` — 回测记录（摘要）

一次**回测**的身份与报告摘要。大块结果（权益曲线、逐笔交易、成交、未成交单）在 R2 `BACKTEST_RESULTS`，这里只有摘要。行一旦写入不再修改；「同一次回测」靠 `reuse_key` 复用最早那条。

聚合：Backtest · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 回测 ID（UUID）；也是 R2 对象键 `backtests/<id>.json` 的一部分 | 1 |
| `version_id` | TEXT | FK→versions.id · NOT NULL | 跑的策略版本 | 1 |
| `run_config_id` | TEXT | FK→run_configs.id · NOT NULL | 首次发起时用的运行配置；复用命中时返回值会换成这次请求的 id，库里不变 | 1 |
| `config_json` | TEXT | NOT NULL | 发起时的运行配置快照（之后改运行配置不影响这条） | 1 |
| `range_from` | INTEGER | NOT NULL | 实际数据段起点（首根开盘，ms）；区间里没有 K 线时等于请求起点 | 1 |
| `range_to` | INTEGER | NOT NULL | 实际数据段终点（末根收盘，ms，开区间）；即请求截到**可回测区间**后的结果 | 1 |
| `data_revision` | INTEGER |  | 读到的最大**数据修订号**（K 线 / 资金费 / 市场参数取最大）；NULL = 三者都没有修订号 | 1 |
| `engine_version` | TEXT | NOT NULL | 跑这次回测的引擎版本（`ENGINE_VERSION`） | 1 |
| `created_at` | INTEGER | NOT NULL | 发起时间（ms）；每日配额按 UTC 日计数，策略软删后保留当日回测用量 | 1 |
| `status` | TEXT | NOT NULL | `completed` / `failed`，与 `outcome_json.status` 同源写入，冗余出来便于不解析 JSON 判断 | 1 |
| `outcome_json` | TEXT | NOT NULL | 结果摘要：`completed` 时是去掉大块字段的报告（`splitBacktestResult`），`failed` 时是错误。报告的 `sampleComparison` 含样本内外指标与过拟合提示，旧报告缺省，任一段缺收盘点时为 null | 1 |
| `requested_from` | INTEGER |  | 请求的区间起点（相对区间已在发起时换算成具体时刻）；NULL = v2 之前的旧行，按数据段读 | 2 (ALTER) |
| `requested_to` | INTEGER |  | 请求的区间终点；NULL 同上。与数据段比出 `truncated`（不落库，读时 `isTruncated` 现算） | 2 (ALTER) |
| `reuse_key` | TEXT |  | 「同一次回测」的键：版本 + 运行配置内容 + 数据段 + 最后一条资金费时刻 + 数据修订号 + 引擎版本 + 报告版本的规范化 JSON（`backtestReuseKey`）。报告版本不同的记录保留在历史里。NULL = v2 之前的旧行（永不被复用） | 2 (ALTER) |

索引：
- backtests_by_created_at (created_at)
- backtests_by_reuse_key (reuse_key, created_at)

### `custom_observation_revisions` — 观察点库修订（不可改）

所有者的**观察点库**（SIG-202，v10）：每条自定义观察点每保存一次追加一个**观察点修订**，最新修订即库里的当前版本。只经 AI（`StrategyRpc.saveCustomObservation`）写入；策略版本保存时把引用到的修订抄一份进 `versions.definition_json` 的 `customObservations`，执行只读那份副本，所以这张表之后再加修订不影响任何已有版本与部署。

聚合：ObservationLibrary · 主键：(observation_id, revision) · 引入：10

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `observation_id` | TEXT | PK | 库条目 ID（UUID，`saveCustomObservation` 新建时分配）；同一条的各修订共用它 | 10 |
| `revision` | INTEGER | PK | 这一条内的修订号，从 1 起；`appendCustomObservation` 按 `MAX(revision)+1` 分配。界面显示为 v<n> | 10 |
| `created_at` | INTEGER | NOT NULL | 这个修订保存的时刻（ms）；修订 1 的时刻即这一条建立的时刻（读时联出 `createdAt`） | 10 |
| `name` | TEXT | NOT NULL | 白话名称（所有者看的，≤ 80 字符） | 10 |
| `description` | TEXT | NOT NULL | 白话说明（所有者看的，代替代码展示，≤ 1000 字符） | 10 |
| `output` | TEXT | NOT NULL | 输出：`number` / `boolean`（真假型只能用在「为真」条件或真假型输入）；库里无 CHECK，由请求 schema 限定 | 10 |
| `inputs_json` | TEXT | NOT NULL | 输入声明数组 `[{ name, label, kind }]`（最多 8 个）：引用它的策略按 `name` 绑观察点 / 参数 / 数值 | 10 |
| `code` | TEXT | NOT NULL | `function observe(inputs, memory) { … }` 的函数体（≤ 16 KB），保存前已过与策略脚本同一套的静态校验；只在沙箱里随生成脚本执行 | 10 |
| `provenance_kind` | TEXT | CHECK(provenance_kind IN ('bot', 'user')) | 谁存的这个修订：`bot` = 某个 Bot 的对话（`StrategyRpc` 带 `bot`），NULL = 调用没带 Bot 信息。目前没有 `user`（库没有 HTTP 写入口），列沿用版本表的三列存法 | 10 |
| `bot_id` | TEXT |  | 出处为 `bot` 时是 Bot 的 id（不透明串）；其余为 NULL | 10 |
| `thread_id` | TEXT |  | 出处为 `bot` 时的对话 id；不在某段对话里（Routine）或出处不是 `bot` 时为 NULL。界面「Edit with AI」跳回它 | 10 |

触发器：
```sql
CREATE TRIGGER custom_observation_revisions_immutable BEFORE UPDATE ON custom_observation_revisions
  BEGIN
    SELECT RAISE(ABORT, 'custom observation revisions are immutable');
  END
```

### `deployment_equity` — 部署权益曲线

部署的权益点（有交易的那根收盘、停止那一刻），连同同时刻的买入持有基准，画权益曲线用。

聚合：Deployment · 主键：(deployment_id, time) · 引入：4

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `deployment_id` | TEXT | PK · FK→deployments.id | 所属部署 | 4 |
| `time` | INTEGER | PK | 权益点时刻（ms）；同一时刻再写覆盖 | 4 |
| `equity` | TEXT | NOT NULL | 该时刻模拟账户权益（十进制串） | 4 |
| `buy_and_hold` | TEXT | NOT NULL | 同一时刻「启动即买入持有」的基准权益（十进制串） | 4 |

### `deployment_events` — 部署事件流（只追加）

部署上发生的事按先后编号：成交、平掉的交易、没成交的单、规则通知、某根求值出错，以及暂停 / 恢复 / 换版本 / 停止 / 引擎升级。只追加，部署页与推送都从这里来。

聚合：Deployment · 主键：(deployment_id, seq) · 引入：4

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `deployment_id` | TEXT | PK · FK→deployments.id | 所属部署 | 4 |
| `seq` | INTEGER | PK | 部署内序号，从 1 起，`appendEvents` 按 `MAX(seq)+1` 连续分配 | 4 |
| `kind` | TEXT | NOT NULL | `fill` / `trade` / `skipped` / `rule_notification` / `error` / `paused` / `resumed` / `version_switched` / `stopped` / `engine_upgraded` 等 | 4 |
| `time` | INTEGER | NOT NULL | 事件的业务时刻（ms）：成交时刻、平仓时刻、出错那根的开盘、操作时刻等，不是写入时刻 | 4 |
| `event_json` | TEXT | NOT NULL | 完整 `DeploymentEvent` JSON（含 `kind` / `time` 冗余）。`rule_notification` 含触发规则 ID，时刻为 K 线收盘，静音时也落盘 | 4 |

### `deployments` — 部署

一个**部署**：版本 + 启动时的运行配置快照，以**模拟运行**或**实盘运行**的方式按根推进（运行方式见 `mode`）；两根之间的引擎状态存成快照。停止后行保留，供部署页回看。

聚合：Deployment · 主键：(id) · 引入：4

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 部署 ID（UUID）；也是推送意图与采集 DO 盘中检查里的 `deploymentId` | 4 |
| `script_id` | TEXT | FK→scripts.id · NOT NULL | 所属脚本（冗余自版本，便于按脚本展示与换版本时校验同脚本） | 4 |
| `version_id` | TEXT | FK→versions.id · NOT NULL | 当前钉住的版本；换版本时原地改写，换前换后记一条 `version_switched` 事件 | 4 |
| `run_config_id` | TEXT | FK→run_configs.id · NOT NULL | 启动时选的运行配置（只作溯源，执行用的是 `config_json`） | 4 |
| `config_json` | TEXT | NOT NULL | 启动时的运行配置快照，`initialCapital` 已被请求的模拟资金覆盖（缺省 10000） | 4 |
| `status` | TEXT | NOT NULL | `running` / `paused` / `stopped`；`stopped` 是终态 | 4 |
| `started_at` | INTEGER | NOT NULL | 启动时刻（ms）：收盘不晚于它的 K 线只预热、不交易 | 4 |
| `stopped_at` | INTEGER |  | 停止时刻（用户停止 = 操作时刻，回撤停止 = 那根收盘，被强平 = 强平成交时刻）；未停止为 NULL | 4 |
| `cursor` | INTEGER | NOT NULL | 推进到的最后一根 K 线的开盘时刻（ms） | 4 |
| `last_close` | TEXT | NOT NULL | 那根的收盘价（十进制串），权益与未实现盈亏按它算 | 4 |
| `next_run_at` | INTEGER |  | 下一次该推进的时刻（下一根收盘 + 宽限）；归档没跟上 / 推进失败时改为 30 秒后；停止为 NULL。DO 只挂一个 alarm，拨到活跃部署里最早的这个时刻 | 4 |
| `snapshot_json` | TEXT | NOT NULL | 引擎快照（账本 + 信号状态 + 挂单，格式版本 `v: 1`）；每次推进 / 改状态整列覆盖，列表查询不读它。模拟与实盘账本可带 `lastClosedPosition`（上次完全平仓的入场、离场时间，SIG-201）；旧快照缺省时对应历史未知 | 4 |
| `pause_reason` | TEXT |  | 暂停原因 `user` / `errors` / `dormant`；只在 `paused` 时有值，恢复或停止时清空 | 5 (ALTER) |
| `stop_reason` | TEXT |  | 停止原因 `user` / `drawdown` / `liquidated`（被强平，SIGLA-2037）；只在 `stopped` 时有值。NULL 且已停止 = v4 旧行，按 `user` 读 | 5 (ALTER) |
| `max_drawdown_pct` | TEXT |  | 回撤上限（百分比，十进制串），收盘权益从最高点回撤到它就自动停止；NULL = 不设（v4 旧行也是 NULL） | 5 (ALTER) |
| `peak_equity` | TEXT |  | 启动以来最高收盘权益（回撤基准）；NULL = v4 旧行，按初始资金读 | 5 (ALTER) |
| `consecutive_errors` | INTEGER | NOT NULL · DEFAULT 0 | 运行中交易根连续求值出错的根数；成功一根、恢复、换版本都清零，到 3 自动暂停 | 5 (ALTER) |
| `muted` | INTEGER | NOT NULL · DEFAULT 0 | 1 = 静音：开平仓与出错不推送（自动暂停 / 停止照常推送） | 5 (ALTER) |
| `engine_version` | TEXT |  | 上一次推进用的引擎版本；与当前 `ENGINE_VERSION` 不同时下次推进记一条 `engine_upgraded`。NULL = v4 旧行，按 `2026.11.2.1` 读 | 5 (ALTER) |
| `mode` | TEXT | NOT NULL · DEFAULT 'paper' · CHECK(mode IN ('paper', 'live')) | 运行方式：`paper`（模拟运行）/ `live`（实盘运行），建部署时定死、不能原地切换（v6 加列，旧行默认 `paper`；触发器 `deployment_mode_immutable` 拒绝改写）。实盘部署在开关 `STRATEGY_LIVE_ENABLED` 打开前不会产生 | 6 (ALTER) |
| `provenance_kind` | TEXT | CHECK(provenance_kind IN ('bot', 'user')) | 出处（v7，SIGLA-2187）：`bot` = Bot 确认卡批准后发起（经 `StrategyRpc` 带 `bot` 启动），`user` = 所有者在策略页 / App 发起；NULL = v7 之前的旧行，或编写入口没带 Bot 信息。启动时写下，之后每次 `save` 原样写回 | 7 (ALTER) |
| `bot_id` | TEXT |  | 出处为 `bot` 时是 Bot 的 id；其余为 NULL | 7 (ALTER) |
| `thread_id` | TEXT |  | 出处为 `bot` 时是发起它的对话 id；调用方只给了 Bot（不在某段对话里，SIGLA-2188）或出处不是 `bot` 时为 NULL | 7 (ALTER) |

索引：
- deployments_by_next_run (status, next_run_at)

触发器：
```sql
CREATE TRIGGER deployment_mode_immutable BEFORE UPDATE OF mode ON deployments
        WHEN OLD.mode != NEW.mode BEGIN SELECT RAISE(ABORT, 'deployment mode is immutable'); END
```

### `outbox` — 外发 outbox

伴随部署状态变更的外发（当前只有推送意图 topic `strategy_push`）。与状态变更同一 `transactionSync` 入表，alarm 里 `drainOutbox` 投进推送 Queue，投成功即删行（`@sigla/durable-work`，ADR-0330 §2，SIG-122）。

聚合：Outbox · 主键：(id) · 引入：8

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 行 id = 投出信封的 `id`（UUID），消费方按它或载荷的 `intentId` 去重；同合并键覆盖时换新 id | 8 |
| `topic` | TEXT | NOT NULL | topic 名，决定交给哪个 sink（`apps/strategy/src/platform/outboxSinks.ts` 装配） | 8 |
| `coalesce_key` | TEXT |  | 合并键：只有声明了 `coalesceKey` 的 topic 才有值，同 topic 同键的活行至多一条；`strategy_push` 不合并，恒 NULL | 8 |
| `payload_json` | TEXT | NOT NULL | 入表时已过 topic schema 校验的载荷 JSON（推送意图：模板键 + 币种 + 脚本名 + 不透明 id） | 8 |
| `trace_json` | TEXT |  | 入表时的 `TraceCarrier` JSON；SIG-55 / SIG-56 接线前恒 NULL | 8 |
| `created_at` | INTEGER | NOT NULL | 首次入表时刻（ms） | 8 |
| `due_at` | INTEGER | NOT NULL | 下次可投时刻（ms）：入表 = 当刻，失败后 = 当刻 + 指数退避（含抖动，封顶 10 分钟） | 8 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 | 已失败次数；满 `maxAttempts`（默认 12）置 dead | 8 |
| `last_error` | TEXT |  | 最近一次失败的异常类名（不记 message）；成功前为 NULL 或上次失败值 | 8 |
| `dead_at` | INTEGER |  | 置 dead 的时刻；NULL = 还在投。dead 行不再被取、不算下次到期，留表供运营查看 | 8 |

索引：
- UNIQUE outbox_coalesce (topic, coalesce_key) WHERE coalesce_key IS NOT NULL AND dead_at IS NULL
- outbox_due (due_at) WHERE dead_at IS NULL

### `owner_state` — 所有者级键值

所有者级的少量运行状态。四个键：`dormancy_checked_at` 是上次向 server 查所有者最近活跃时间的时刻，用来把休眠检查节流到每天一次；`sandbox_workers_day` 是今天（UTC）用到过的沙箱包 id，当天第一次用到某个包才记一次 `sandbox_worker` 指标，按天求和就是不同 Dynamic Worker 数（计费单位，SIGLA-1886）；`owner_user_id` 是 DO 名（users 的 user_id），按名字寻址时记下，被采集 DO 按 id 唤醒（`ctx.id.name` 为空）时回读，指标的 index（SIGLA-1886）与模拟部署推送、休眠判定（SIGLA-1962）才拿得到 user_id；`live_open_spends` 是过去 60 秒发出的开仓类实盘写，收盘开仓据此按 Bot 每分钟 action 上限排队（SIGLA-2342，[开仓排队](../../../contexts/strategy/CONTEXT.md)）。

聚合：OwnerState · 主键：(key) · 引入：5

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `key` | TEXT | PK | 键：`dormancy_checked_at` / `sandbox_workers_day` / `owner_user_id` / `live_open_spends` | 5 |
| `value` | TEXT | NOT NULL | 值（TEXT）。`dormancy_checked_at` 存 epoch ms 的十进制串，没有这行 = 从没查到过；`sandbox_workers_day` 存 JSON `{ day, ids }`（day = 当天 UTC 0 点的 epoch ms，ids = 当天用过的沙箱包 id），换天即覆盖；`owner_user_id` 存 user_id 原文；`live_open_spends` 存 JSON `[{ at, actions }]`（at = Bot 回执回来的 epoch ms），每记一笔顺手剔掉 60 秒以前的，没有这行 = 没发过 | 5 |

### `run_configs` — 运行配置

**运行配置**：标的、K 线周期、杠杆、初始资金、参数取值、成本假设。属于脚本、不属于版本，可原地修改；回测与部署各自拍快照，改它不影响已有记录。

聚合：RunConfig · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 运行配置 ID（UUID） | 1 |
| `script_id` | TEXT | FK→scripts.id · NOT NULL | 所属脚本 | 1 |
| `created_at` | INTEGER | NOT NULL | 创建时间（ms） | 1 |
| `updated_at` | INTEGER | NOT NULL | 最近一次修改时间（ms）；创建时等于 `created_at` | 1 |
| `config_json` | TEXT | NOT NULL | `RunConfig` JSON；写前经路由层 zod、读时经 `RunConfigSchema.parse` | 1 |

索引：
- run_configs_by_script (script_id, created_at)

### `sandbox_bundle_versions` — 当天沙箱包

所有者当天（UTC）用到的版本——回测新跑的、运行中部署推进的——打进同一个 Dynamic Worker 沙箱包，计费按「每天用到的不同 Worker」算（ADR-0227 第 3 条）。只留当天。

聚合：SandboxBundle · 主键：(day, version_id) · 引入：3

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `day` | INTEGER | PK | UTC 日起点（ms） | 3 |
| `version_id` | TEXT | PK · FK→versions.id | 当天进过沙箱的版本 | 3 |

### `schema_migrations` — 迁移版本

已应用的 schema 迁移版本，`migrateStrategySchema` 据 `MAX(version)` 决定从哪一版接着跑。

聚合：SchemaMigrations · 主键：(version) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `version` | INTEGER | PK | 迁移版本号（1 起连续） | 1 |
| `applied_at` | TEXT | NOT NULL | 应用时刻（ISO TEXT，库里唯一不是 ms 的时间列） | 1 |

### `scripts` — 策略脚本

所有者的一份**策略脚本**的身份与名片。代码保存在 `versions`。脚本可以改名和软删，历史部署仍可读取脚本名和版本号。

聚合：StrategyScript · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 脚本 ID（UUID，`createScript` 生成） | 1 |
| `name` | TEXT | NOT NULL | 脚本名，可通过 `renameScript` 修改；也是部署推送里的标题（取不到时退回币名） | 1 |
| `description` | TEXT | NOT NULL | 说明文字，创建时写入，之后无修改入口 | 1 |
| `created_at` | INTEGER | NOT NULL | 创建时间（ms）；列表按它排序 | 1 |
| `deleted_at` | INTEGER |  | 软删时间（ms），由 `softDeleteScript` 写入。NULL 表示脚本未删除；非 NULL 时从策略列表、详情与观察点引用中隐藏，保留历史关联 | 11 (ALTER) |

### `versions` — 策略版本（不可改）

脚本每保存一次追加一个**策略版本**：源码 + 转译产物 + 静态取出的参数声明，结构化版本同时保存结构化定义。保存后不可修改（触发器兜底），回测与部署都钉在具体版本上。

聚合：StrategyScript · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | TEXT | PK | 版本 ID（UUID） | 1 |
| `script_id` | TEXT | FK→scripts.id · NOT NULL | 所属脚本 | 1 |
| `number` | INTEGER | NOT NULL | 脚本内的版本号，从 1 起；`appendVersion` 按 `MAX(number)+1` 分配 | 1 |
| `created_at` | INTEGER | NOT NULL | 保存时间（ms） | 1 |
| `dsl_version` | INTEGER | NOT NULL | 保存时的 DSL 版本（`DSL_VERSION`） | 1 |
| `source` | TEXT | NOT NULL | 保存时的 DSL 源码（纯代码为原文，官方模板为模板源码，结构化版本为定义编译出的脚本） | 1 |
| `template_id` | TEXT | NOT NULL | 来源模板 id；用户写的版本存空串 `''`（v1 列是 NOT NULL，只能用空串表示「无」），来源以 `origin_kind` 为准 | 1 |
| `params_json` | TEXT | NOT NULL | 静态取出的参数声明数组（`ParamDeclaration[]`） | 1 |
| `compiled` | TEXT |  | 转译产物，沙箱里实际执行的是它；NULL = v3 之前存下的旧行（只可能是官方模板），读时由 `compiledOf` 现转译 | 3 (ALTER) |
| `origin_kind` | TEXT |  | 来源：`user` / `official_template`；NULL = v3 之前的旧行，按官方模板读 | 3 (ALTER) |
| `provenance_kind` | TEXT | CHECK(provenance_kind IN ('bot', 'user')) | 出处（v7，SIGLA-2187）：`bot` = 某个 Bot 的对话代写（经 `StrategyRpc` 带 `bot` 存的），`user` = 所有者在策略页（HTTP）保存；NULL = v7 之前的旧行，或编写入口没带 Bot 信息（出处不明，不回填）。第一版的出处决定策略的「归属 Bot」（`strategyBotOf`） | 7 (ALTER) |
| `bot_id` | TEXT |  | 出处为 `bot` 时是 Bot 的 id（Bot 那边的不透明串，≤ 64 字符）；其余为 NULL。只用于展示与按 Bot 筛选 | 7 (ALTER) |
| `thread_id` | TEXT |  | 出处为 `bot` 时是那个对话的 id（不透明串）；调用方只给了 Bot（不在某段对话里，SIGLA-2188）或出处不是 `bot` 时为 NULL。界面「打开对话」跳回它 | 7 (ALTER) |
| `definition_json` | TEXT |  | 保存时验证并钉住的结构化策略定义（SIG-197，v9）；含 schemaVersion、参数、观察点与规则。引用观察点库的版本另带 `customObservations`：保存那一刻抄进来的库修订副本（SIG-202），编译与执行只读它，不回查 `custom_observation_revisions`。版本详情读回。NULL 表示该版本没有结构化定义 | 9 (ALTER) |

索引：
- UNIQUE (约束) (script_id, number)

触发器：
```sql
CREATE TRIGGER versions_immutable BEFORE UPDATE ON versions
  BEGIN
    SELECT RAISE(ABORT, 'strategy versions are immutable');
  END
```

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| createScript | `scripts` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` |  |
| renameScript | `scripts` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` | 只改未删除脚本的名称，校验与创建共用同一规则 |
| softDeleteScript | `scripts` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` | 确认该脚本无活跃部署后写删除时间，子记录留作历史 |
| appendVersion | `versions` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` | 先 `SELECT MAX(number)` 再 INSERT，同步执行 |
| addToSandboxBundle | `sandbox_bundle_versions` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` | 删前一天及更早的行 + `INSERT OR IGNORE` 当天这条（两条同步语句，未包事务） |
| createRunConfig | `run_configs` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` |  |
| updateRunConfig | `run_configs` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` | `UPDATE … RETURNING id`，没命中返回 false |
| saveBacktest | `backtests` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` | 之后才写 R2 大块 |
| deleteBacktest | `backtests` | single | `contexts/strategy/src/infrastructure/sqlite/strategyRepository.ts` | 只在 R2 写失败时补偿调用 |
| insert（启动部署） | `deployments` | single | `contexts/strategy/src/infrastructure/sqlite/deploymentRepository.ts` | 部署行 + 预热后的快照 |
| save（推进 / 暂停 / 恢复 / 换版本 / 停止 / 盘中成交） | `deployments` `deployment_events` `deployment_equity` | batch | `contexts/strategy/src/infrastructure/sqlite/deploymentRepository.ts` | `transactionSync`：改部署行与快照 → 追加事件 → upsert 权益点 → 有通知时同一事务 `enqueue` 进 outbox |
| reschedule | `deployments` | single | `contexts/strategy/src/infrastructure/sqlite/deploymentRepository.ts` | 只改 `next_run_at`（归档没跟上 / 推进失败 → 30 秒后） |
| setMuted | `deployments` | single | `contexts/strategy/src/infrastructure/sqlite/deploymentRepository.ts` | 只改 `muted`，不碰快照 |
| markDormancyChecked | `owner_state` | single | `contexts/strategy/src/infrastructure/sqlite/deploymentRepository.ts` | upsert `dormancy_checked_at` |
| saveLiveOpenSpends | `owner_state` | single | `contexts/strategy/src/infrastructure/sqlite/deploymentRepository.ts` | upsert `live_open_spends`：收盘开仓类写发出去（Bot 没在闸上拒）之后记一笔（SIGLA-2342） |
| migrateStrategySchema | `schema_migrations` | batch | `contexts/strategy/src/infrastructure/sqlite/migrate.ts` | 每个待跑版本一个 `transactionSync`：DDL + 版本行 |
| enqueue | `outbox` | batch | `packages/durable-work/src/outbox.ts` | 只在调用方的 `transactionSync` 里调（部署 `save` 的 `alongside`）；合并键命中时 UPDATE 换新 id，否则 INSERT |
| drainOutbox | `outbox` | single | `packages/durable-work/src/outbox.ts` | alarm 里：投成功按 id DELETE；失败 UPDATE attempts / due_at / last_error，满次置 dead_at |
| appendCustomObservation | `custom_observation_revisions` | single | `contexts/strategy/src/infrastructure/sqlite/observationLibraryRepository.ts` | 先 `SELECT MAX(revision)` 再 INSERT，同步执行；所有者 DO 里由 `transactionSync` 包住 |

## 跨库 / 链上引用（无外键）

- `backtests.id` ↔ R2 `BACKTEST_RESULTS` 对象 `backtests/<id>.json`（equityCurve / trades / fills / skippedOrders / notifications?）：按环境各一个桶，只由所有者 DO 按回测 id 读写；`failed` 的回测没有对象；对象没有清理。`notifications` 只在有规则通知事件时写入，记录收盘时刻与规则 ID
- `backtests.outcome_json` ↔ R2 `BACKTEST_RESULTS`：库里只存报告摘要，大块字段由 `splitBacktestResult` 拆到 R2（v2 / SIGLA-1875 起）
- `backtests.data_revision` ↔ R2 `MARKET_ARCHIVE` 行情归档的数据修订号：按「每块取不超过这个号的最新修订」读归档即可复现
- `deployments.id` ↔ strategy-collector-do `intrabar_watches.deployment_id`：`reportDeployments` 整份替换上报；采集 DO 的 `owner` 是本 DO 的 `ctx.id.toString()`，不是 user_id
- `deployments.config_json` ↔ strategy-collector-do `deployed_coins.coin`：活跃部署的币去重后上报，production 采集据此优先抓
- `outbox.payload_json` ↔ `PUSH_TXN_QUEUE`（txn 车道，按 `pushLaneOf` 选）的 outbox 信封 `{ id, topic, payload: StrategyPushIntent, trace }` → apps/server 推送：至少一次：alarm 投递，失败退避重试，满 12 次置 dead；server 按 `intentId` 去重（SIG-122）
- `owner_state.value` ↔ USER_DB 最近活跃时间（经 service binding `SessionRpc.lastSeenAt`）：这里只记「上次查的时刻」，不复制对方的值
- `versions.template_id` ↔ `officialTemplates.ts` 官方模板目录（代码常量）：模板只增不删，已有版本永远能找到来源

## 保留与清理

- `scripts`：永不删除（没有删除入口）
- `versions`：永不删除、不可修改
- `custom_observation_revisions`：永不删除、不可修改（没有删除入口；旧修订供回看与 `getCustomObservation` 按修订读）
- `run_configs`：永不删除；只原地修改
- `backtests`：不清理；唯一的删除是落库后 R2 写失败时的补偿删除。R2 里的大块对象也不清理
- `sandbox_bundle_versions`：只留当天：每次记入时顺手删掉 `day` 早于当天的行（没有新记入就留着最后那天）
- `deployments`：停止后不删，永久保留供回看
- `deployment_events`：只追加，不清理
- `deployment_equity`：只追加（同时刻覆盖），不清理
- `owner_state`：单键覆盖写，不删除
- `schema_migrations`：永不删除
- `outbox`：投成功即删；dead 行不清理（留表供运营查看，数量受 maxAttempts 与推送频率封顶）

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `versions.source` | personal | 所有者 / AI 写的脚本原文，只给本人看；日志不记脚本内容（spec §9） |
| `versions.compiled` | personal | 源码的转译产物，同上 |
| `scripts.name` | personal | 用户自填，出现在本人推送里 |
| `scripts.description` | personal | 用户自填 |
| `custom_observation_revisions.code` | personal | AI 按所有者经验写的代码，只给本人看（⋯ → View code）；日志不记代码内容 |
| `custom_observation_revisions.description` | personal | 所有者的交易思路的白话描述 |

未列出的字段视为 internal。

## 业务流程

### ✍️ 写一份策略并保存版本

1. 所有者（或 AI 代写）建脚本 → 插一行 `scripts`
2. 保存：官方模板或用户源码先 `compileScript` 静态校验 + 转译，失败直接返回全部问题，不落库（Worker 里不执行脚本，只在沙箱里执行产物）
3. 通过 → `versions` 追加一行，版本号 = 该脚本 `MAX(number)+1`，源码、产物、参数声明一起存（之后任何 UPDATE 都被 `versions_immutable` 挡下）
4. 建一份运行配置 → `run_configs`；之后改它只更新这一行，不产生新版本

### 🔭 写一个自定义观察点并在策略里引用

1. AI 经 `saveCustomObservation` 存代码：先过静态校验，通过 → `custom_observation_revisions` 追加修订 1（新建 / 修改只经 AI，App 没有写库入口）
2. 保存结构化版本时定义里写 `{ kind: "custom", libraryId }`：平台把库里最新修订抄进 `versions.definition_json.customObservations`，并把修订号写回引用
3. AI 修改这条观察点 → 追加修订 2；已有版本、回测与在跑部署都不变，库列表把该策略标为落后
4. 所有者点「Update」（或 AI 存新版本时提高修订号）→ 以最新版本为底钉住修订 2，`versions` 追加新版本

### 📈 跑一次回测

1. 取版本与运行配置（必须同脚本），读行情归档，按归档实际数据定数据段与数据修订号，算出 `reuse_key`
2. `backtests` 里有同键的 → 直接返回最早那条（不重算、不计配额）
3. 否则数今天（UTC）已新跑几次（`created_at`），满 100 次返回 `quota_exceeded` 与重置时刻
4. 把版本记进 `sandbox_bundle_versions` 当天包，在沙箱里跑引擎
5. 插一行 `backtests`（摘要），再把大块结果写到 R2 `backtests/<id>.json`；R2 失败就删掉这行（同一所有者的回测排成一队，复用与配额判定不会被并发绕过）

### 🤖 启动模拟部署并逐根推进

1. 检查活跃部署不足 10 个 → 用归档里启动前已收盘的 K 线在沙箱里预热 → 插一行 `deployments`（运行配置快照 + 引擎快照），alarm 拨到 `next_run_at`
2. alarm 触发：对每个到点的部署取游标之后已收盘的 K 线逐根推进；归档没跟上就 `reschedule` 到 30 秒后（发版重启、alarm 晚到时一次补跑完漏掉的几根）
3. 每根一个 `transactionSync`：改 `deployments`（游标、收盘价、最高权益、出错计数、快照）+ 追加 `deployment_events` + upsert `deployment_equity`
4. 连续 3 根出错 → 同一事务里转 `paused`（`errors`）；回撤到上限 → 平仓、转 `stopped`（`drawdown`），推送照发（静音压开平仓、出错与规则通知，自动暂停 / 停止照常推）
5. 推进完把活跃部署的币与触发区间报给采集 DO，盘中检查碰到区间时再唤醒本 DO 走 `save`

### 😴 所有者 30 天没打开 App

1. alarm 推进完，若距 `owner_state.dormancy_checked_at` 已满一天，经 service binding 问 server 最近活跃时间（server 不可用 → 不算查过、不暂停）
2. 拿到了 → 写 `dormancy_checked_at`；超过 30 天就把运行中的部署全部转 `paused`（`dormant`）并推送
3. 所有者回来一键恢复：因休眠暂停的部署逐个重新预热到游标、转回 `running`，写 `resumed` 事件

## 设计要点

- **🏠 一个所有者一个库**：DO 名就是 `user_id`，库里没有 owner 列，也不可能查到别人的策略；隔离由 DO 边界给，不靠 WHERE。
- **🔒 版本不可改，用快照解耦**：版本由触发器 `versions_immutable` 兜底不可改；运行配置可改，所以回测与部署各自存 `config_json` 快照，改配置不追溯。
- **♻️ 复用键代替重算**：`reuse_key` 把「同一次回测」的全部身份规范化成一个串；命中就返回最早那条、不计配额。没有 UNIQUE，靠 DO 内排队串行。
- **🪣 摘要进库，大块进 R2**：DO SQLite 只放报告摘要；权益曲线、逐笔交易等大块在 R2 `BACKTEST_RESULTS`。先落库后写 R2，R2 失败补偿删行，不留没有大块的 completed 回测。
- **⚛️ 一次转换一个事务**：部署的每次状态转换（行 + 快照 + 事件 + 权益点）在 `transactionSync` 里一起写；转换本身是 domain 纯函数，仓储只负责落盘。
- **⏱️ 毫秒整数时间（已接受的例外）**：全库时间存 INTEGER epoch ms，便于和 K 线开盘 / 收盘对齐与 alarm 比较；这是对全仓 ISO TEXT 约定的已接受例外，不打算迁移。
- **🧩 旧行靠「读时默认值」兼容**：迁移只加列不回填：v1/v2 版本无产物 / 来源、v4 部署无回撤与引擎版本等，都在仓储读出时按注明的默认值解释（`compiledOf` / `originOf` / `deploymentOf`）。
- **🏷️ 出处只是标签**：版本与部署的 `provenance_kind` / `bot_id` / `thread_id`（v7）记下是哪个 Bot 的哪个对话发起的，或所有者自己。策略仍归所有者、不属于 Bot（ADR-0224 Addendum 2026-11-09），删 Bot 不动这里的任何行；`bot_id` 只是不透明串，库里没有指向 Bot 的外键。旧行三列为 NULL，不回填。

## 关系图

```mermaid
erDiagram
  versions ||--o{ backtests : "version_id"
  run_configs ||--o{ backtests : "run_config_id"
  deployments ||--o{ deployment_equity : "deployment_id"
  deployments ||--o{ deployment_events : "deployment_id"
  scripts ||--o{ deployments : "script_id"
  versions ||--o{ deployments : "version_id"
  run_configs ||--o{ deployments : "run_config_id"
  scripts ||--o{ run_configs : "script_id"
  versions ||--o{ sandbox_bundle_versions : "version_id"
  scripts ||--o{ versions : "script_id"
  backtests {
    TEXT id PK
    TEXT version_id FK
    TEXT run_config_id FK
    TEXT config_json
    INTEGER range_from
    INTEGER range_to
    INTEGER data_revision
    TEXT engine_version
    INTEGER created_at
    TEXT status
    TEXT outcome_json
    INTEGER requested_from
    INTEGER requested_to
    TEXT reuse_key
  }
  custom_observation_revisions {
    TEXT observation_id PK
    INTEGER revision PK
    INTEGER created_at
    TEXT name
    TEXT description
    TEXT output
    TEXT inputs_json
    TEXT code
    TEXT provenance_kind
    TEXT bot_id
    TEXT thread_id
  }
  deployment_equity {
    TEXT deployment_id PK
    INTEGER time PK
    TEXT equity
    TEXT buy_and_hold
  }
  deployment_events {
    TEXT deployment_id PK
    INTEGER seq PK
    TEXT kind
    INTEGER time
    TEXT event_json
  }
  deployments {
    TEXT id PK
    TEXT script_id FK
    TEXT version_id FK
    TEXT run_config_id FK
    TEXT config_json
    TEXT status
    INTEGER started_at
    INTEGER stopped_at
    INTEGER cursor
    TEXT last_close
    INTEGER next_run_at
    TEXT snapshot_json
    TEXT pause_reason
    TEXT stop_reason
    TEXT max_drawdown_pct
    TEXT peak_equity
    INTEGER consecutive_errors
    INTEGER muted
    TEXT engine_version
    TEXT mode
    TEXT provenance_kind
    TEXT bot_id
    TEXT thread_id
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
  owner_state {
    TEXT key PK
    TEXT value
  }
  run_configs {
    TEXT id PK
    TEXT script_id FK
    INTEGER created_at
    INTEGER updated_at
    TEXT config_json
  }
  sandbox_bundle_versions {
    INTEGER day PK
    TEXT version_id PK
  }
  schema_migrations {
    INTEGER version PK
    TEXT applied_at
  }
  scripts {
    TEXT id PK
    TEXT name
    TEXT description
    INTEGER created_at
    INTEGER deleted_at
  }
  versions {
    TEXT id PK
    TEXT script_id FK
    INTEGER number
    INTEGER created_at
    INTEGER dsl_version
    TEXT source
    TEXT template_id
    TEXT params_json
    TEXT compiled
    TEXT origin_kind
    TEXT provenance_kind
    TEXT bot_id
    TEXT thread_id
    TEXT definition_json
  }
```
