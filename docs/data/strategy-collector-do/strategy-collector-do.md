<!-- 生成文件，勿手改。改语义：docs/data/strategy-collector-do/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build strategy-collector-do -->
# ArchiveCollector DO 数据字典

> 行情归档的「调度台 + 记账本」：全局单例的采集 DO 记着在采哪些币、每条序列采到哪、下一步跑什么任务、HL 权重这一分钟还剩多少，以及盘中检查要盯的价位和连续 1m 归档的缓冲与进度，外加待封存的 assetCtx 分钟样本。
>
> 历史 K 线 / 资金费 / 市场参数 / assetCtx / 覆盖范围索引长期存放在 R2 桶 `MARKET_ARCHIVE`（只追加，更正走数据修订号）；行情权威是 Hyperliquid。部署、模拟账户、成交都在各自的 StrategyOwner DO（strategy-owner-do），这里只存所有者报上来的副本。

- 引擎：Cloudflare Durable Object SQLite（全局单例）；绑定：ARCHIVE_COLLECTOR → ArchiveCollector（apps/strategy/wrangler.jsonc）
- 迁移：`contexts/strategy/src/infrastructure/sqlite/collectorMigrations.ts`（v1、v2、v3、v4、v5、v6、v7）
- 迁移指纹：`sha256:1bcf23572c0da9fc`（语义层已对齐）
- 通用语言：[contexts/strategy/CONTEXT.md](../../../contexts/strategy/CONTEXT.md)
- 人读版：[strategy-collector-do.html](./strategy-collector-do.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 时间统一存 **INTEGER 毫秒时间戳**（UTC epoch ms），不是全仓惯用的 ISO TEXT——已接受的例外：K 线开盘时刻、窗口边界都要做整除对齐与加减，存数字最直接。唯一的例外是 `schema_migrations.applied_at`（迁移 runner 写 ISO 字符串）。
- 价格 / 数量（1m 缓冲的 OHLCV、`intrabar_watches.below` / `above`）一律存十进制字符串，读出后用 `safeBN` 比较，不经 `Number`。
- 布尔存 INTEGER 0 / 1（`active` / `open_pending` / `published`），库里没有 CHECK，只由仓储写 0 或 1。
- 所有读写都是同步的 DO SQLite（`ctx.storage.sql`）；写路径里的 `batch` 指包在 `storage.transactionSync` 里，`single` 指一条或几条独立的 `sql.exec`（不包事务，但同步执行、中间没有 await）。
- 单例：DO 名固定为 `mainnet`（`ARCHIVE_COLLECTOR_NAME`）。production（`ARCHIVE_ROLE = collector`）与 staging（`reader`）各有一个同名实例、各一个库；staging 只为本环境的部署作盘中检查，跨币批次与按币小时表为空，游标单例只记录裁剪水位。
- 迁移：`ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS` 只增不改，DO 构造函数里由 `migrateStrategySchema` 同步跑完才接请求。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 币表与序列 | 在采哪些币、每条序列采到哪了 | `coins` `series` |
| 任务与限流 | 下一步跑什么、HL 权重还够不够 | `jobs` `reconciliations` `weight_spends` |
| 所有者报告 | 哪些币有部署在跑、盘中要盯哪些价位 | `deployed_coins` `intrabar_watches` |
| 1m 缓冲 | 1m 采到了哪、哪些小时已经封存 | `minute_archive_cursors` `minute_archive_hours` `minute_archive_progress` `minute_candles` `minute_coverage` `minute_stream_batches` |
| 运维 | 出过什么告警、库升到第几版 | `events` `schema_migrations` |
| assetCtx 分钟样本 | 每个 UTC 分钟收了什么，哪些小时待封存 | `asset_ctx_minutes` `asset_ctx_state` |

## 聚合（DDD）

### Market（在采币）

- 根：`coins`；成员表：`coins`
- 主 DEX perp 列表的镜像与在采状态。参数的权威在 HL，归档里的市场参数修订在 R2；这里只用来判断「新币 / 参数变了」。
- 领域对象：
  - `MarketSpec` — `contexts/strategy/src/domain/value-objects/marketData.ts`：币名 + szDecimals + maxLeverage + 保证金分档

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一个币一行，下架不删只置 `active = 0` | sql | `syncMarkets`（collectorRepository.ts），全仓无 `DELETE FROM coins` |
| 先写 R2 市场参数（变了生成新修订）、排新币回补，最后才落币表——中途失败重跑仍能认出同一批新币 | domain | `runUniverse`（application/archive/collector.ts） |
| 参数是否变化以三列（含分档 JSON）整体比较 | sql | `sameMarket` / `diffMarkets`（collectorRepository.ts） |
| 只采 mainnet 主 DEX perp；市场参数的权威是 HL `meta` | external | Hyperliquid（`createMainnetMarketData`） |

生命周期「币」：在采 / 停采

- 在采 → 停采：刷新列表时不在 HL 列表里（`active = 0`）
- 停采 → 在采：重新出现在列表里（`active = 1`，不重排回补）

### SeriesCursor（序列游标）

- 根：`series`；成员表：`series`
- 每条序列在 R2 归档里的进度。归档只追加，游标只往后推；可回测区间由它派生。
- 领域对象：
  - `SeriesCursor / SeriesId / coverageOf` — `contexts/strategy/src/domain/archive/coverage.ts`：游标 → 可回测区间
  - `acceptCandles / acceptFunding / needsNativeFill` — `contexts/strategy/src/domain/archive/continuity.ts`：去重、缺口判定、`continuousSince` 推进

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每币每周期一条 K 线序列、每币一条资金费序列（资金费 interval = ''） | db | PK(`coin`, `kind`, `interval`) + `seriesKey` |
| 先追加 R2 再推进游标：游标指向的行一定已在归档里 | domain | `runCandles` / `runFunding` / `aggregateLonger`（collector.ts） |
| `first_time ≤ continuous_since ≤ last_time`，且都是序列里真实存在的行 | domain | `acceptCandles`（continuity.ts） |
| 序列或市场在采状态有变动就重写 R2 覆盖范围和下架币索引 | domain | `drainCollection` 末尾 `writeCoverage`，历史覆盖仍保留 |

### CollectionQueue（采集任务）

- 根：`jobs`；成员表：`jobs`、`reconciliations`
- 待跑的采集任务，加上「哪些日子已对过账」这份去重记录。每个任务只打一次 HL。
- 领域对象：
  - `CollectionJob / jobKey / jobsForTick / JOB_PRIORITY` — `contexts/strategy/src/domain/archive/collectionJobs.ts`：排期表与去重键
  - `reconcileCandles` — `contexts/strategy/src/domain/archive/reconciliation.ts`：聚合 K 线 vs HL 原生逐根比对

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一序列同时只排一个任务 | db | `jobs.key` PK（键由 `jobKey` 生成） |
| 重复排入取更高优先级与更早到期，不降级不推迟 | sql | `enqueue` 的 `ON CONFLICT DO UPDATE … MIN(…)` |
| 取任务顺序 = 优先级 → 到期 → 键 | sql | `nextDueJob` + 索引 `jobs_by_order` |
| 失败退避 1 分钟起翻倍、上限 30 分钟；被 HL 429 限流时整队停一个窗口 | domain | `runSafely`（collector.ts） |
| 对账只记告警、不自动改归档；跑完比对即记已对账 | domain | `runReconcile`（collector.ts） |
| 每币每周期每天至多一条已对账记录 | db | PK(`coin`, `interval`, `day`) + `INSERT OR REPLACE` |

生命周期「任务」：排队 / 运行 / 稍后再跑 / 完成（删除）

- 排队 → 运行：到期且权重预算放行（`nextDueJob` + `checkShare`）
- 运行 → 完成（删除）：`completeJob`
- 运行 → 稍后再跑：分页没拉完 / 等收盘 / 等归档收录 / 请求失败（`rescheduleJob`）
- 稍后再跑 → 运行：`due_at` 到期
- 稍后再跑 → 完成（删除）：对账等满 8 次仍未收录：记 `reconcile_skipped` 后放弃

### WeightLedger（HL 权重账）（辅助）

- 根：`weight_spends`；成员表：`weight_spends`
- 滑动 60 秒窗口的 HL 权重流水，不是业务实体。采集 DO 独占同出口 IP 额度的一半，另一半留给 Bot（[HL rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)）。
- 领域对象：
  - `hlInfoWeight / checkBudget / checkShare / weightShares` — `contexts/strategy/src/domain/archive/throttle.ts`：权重表、窗口判定、两类来源的分额
  - `metered` — `contexts/strategy/src/application/archive/collector.ts`：打 HL 并记账的唯一入口

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 过去 60 秒的权重 + 本次预估 ≤ 预算才放行；production 合计 600 / 分钟，有在盯的部署时盘中 300、15m 让到 300；staging 合计 100 | domain | `checkShare` / `weightShares`（throttle.ts） |
| 每次 HL 请求（含失败）都记一笔 | domain | `metered`（collector.ts） |
| 只保留最近两个窗口（120 秒）的流水 | sql | `recordSpend` 里的 `DELETE … WHERE at <= ?` |
| HL 的真实额度按出口 IP 合并计（Bot 等其他 Worker 同出口），本账只管本 DO 的份额 | external | Hyperliquid REST rate limit |

### DeployedCoins（有部署的币）（辅助）

- 根：`deployed_coins`；成员表：`deployed_coins`
- 所有者 DO 报来的副本，只影响 15m 采集的优先级。部署本身的权威在 strategy-owner-do。
- 领域对象：
  - `DeployedCoinsRegistry / DeploymentReport` — `contexts/strategy/src/application/archive/ports.ts`：整组替换的报告端口

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 按所有者整组替换，同一所有者同一币只一行 | sql | `replace`（deployedCoinsRegistry.ts）transactionSync + PK(`owner`, `coin`) |
| 报告失败只记日志，不影响部署（收盘那一步兜底） | domain | `deploymentReporter`（apps/strategy/src/owner/StrategyOwner.ts） |

### IntrabarWatch（盘中监视）

- 根：`intrabar_watches`；成员表：`intrabar_watches`
- 各部署在当前这根里的触发区间。这里只是筛子：碰到区间就唤醒所有者，成交多少、什么价由所有者 DO 用引擎算。
- 领域对象：
  - `IntrabarWatch / hasLevels / watchTriggered` — `contexts/strategy/src/domain/archive/intrabarWatch.ts`：监视形状与命中判定（BigNumber 比较）
  - `runIntrabarCheck` — `contexts/strategy/src/application/archive/intrabar.ts`：一轮：拉 1m / 采样 → 比对 → 唤醒 → 归档 → 裁剪

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一个部署同时只盯一根 | db | PK(`owner`, `deployment_id`) |
| 同一部署同一根已由所有者定下的区间，不被再次报来的「开盘待定」覆盖 | sql | `replaceWatches`（intrabarRepository.ts）transactionSync 内先读 `open_pending = 0` 的行 |
| 所有者答「没有要盯的」也留行（两侧 NULL），同一根不再唤醒 | sql | `resolveWatch` |
| 开盘以来 1m 收录不完整就不比，留给收盘那一步兜底 | domain | `wakeTriggered`（intrabar.ts） |

生命周期「监视」：开盘待定 / 有区间 / 无价位 / 被替换

- 开盘待定 → 有区间：那根有一分钟就唤醒，所有者回 band（`resolveWatch`）
- 开盘待定 → 无价位：所有者回 null（平掉了 / 不是这一根了）
- 有区间 → 有区间：命中后所有者回新的区间
- 有区间 → 无价位：所有者回 null
- 有区间 → 被替换：所有者推进到下一根后整组重报（`replaceWatches`）
- 无价位 → 被替换：所有者整组重报

### MinuteBuffer（1m 缓冲）

- 根：`minute_coverage`；成员表：`minute_coverage`、`minute_candles`、`minute_archive_progress`、`minute_archive_cursors`、`minute_archive_hours`、`minute_stream_batches`
- 保存连续归档与盘中检查共用的分钟行。production 将已经跨过采集游标的 UTC 小时封存进 R2。
- 领域对象：
  - `MinuteCoverage / candleFetchPlan / sampledCoverage / mergeMidSample / intrabarMode` — `contexts/strategy/src/domain/archive/intrabarWatch.ts`：从哪接着拉、采样怎么并成 1m、按 1m 拉还是 allMids
  - `ArchiveCandle` — `contexts/strategy/src/domain/value-objects/marketData.ts`：time + OHLCV（十进制字符串）
  - `MinuteArchiveProgress / MinuteArchiveBuffer` — `contexts/strategy/src/application/archive/minuteCollector.ts`：连续 1m 采集游标、REST 节流和小时封存。

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 1m 行与收录范围在同一事务里写入 / 裁剪 | sql | `saveMinutes` / `pruneMinutes` 的 transactionSync |
| 行情流的跨币分钟批次与游标同事务提交；REST 回补的小时块与游标同事务提交。 | sql | `createSqliteMinuteArchive.saveStream` / `save` |
| 要归档但还没归档的行不会被裁掉 | sql | `pruneMinutes` 只裁已发布小时块，`compact` 在同一个事务中写入小时块后移除批次。 |
| 只有 HL 原生 1m 进归档，合成行（allMids 采样）不进 | domain | `sampleMids` 传 `archive = false`，`fetchMinutes` 只允许 production 按主 DEX 活跃币归档。 |
| 归档行先收下的值供盘中检查和 R2 共用。已推进的游标之前不能补写归档行。 | sql | `saveArchiveHours` 和 `compact` 保留已收录值，`saveMinutes` 按游标决定能否补进归档。 |
| 只写已收盘的分钟（拉到的进行中那根丢弃）；合成行例外，写的就是当前分钟 | domain | `fetchMinutes` 的 `row.time < currentMinute` 过滤 |

生命周期「1m 行」：待归档 / 已归档 / 本地盘中行 / 已裁剪

- 待归档 → 已归档：归档游标跨过小时末端，R2 条件写入成功后由 `markPublished` 确认。
- 已归档 → 已裁剪：`pruneMinutes` 裁掉已封存且早于 26 小时、不再被监视需要的行。
- 本地盘中行 → 已裁剪：`pruneMinutes` 按盘中保留边界裁剪本地行。

### ArchiveEvents（告警事件）（辅助）

- 根：`events`；成员表：`events`
- 运营告警的近期环形缓冲；更久的看 Workers Logs。
- 领域对象：
  - `ArchiveEvent / ARCHIVE_EVENT_KINDS` — `contexts/strategy/src/application/archive/ports.ts`：事件形状与种类

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 只留最近 2000 条 | sql | `recordEvent` 里按 `MAX(id) - EVENT_RETENTION` 删除 |
| 事件不含用户信息（所有者 / 部署 ID 不进） | domain | `record` / `recordFailure`（collector.ts / intrabar.ts） |

### SchemaMigrations（辅助）

- 根：`schema_migrations`；成员表：`schema_migrations`
- 迁移 runner 的版本记录，不是业务实体。
- 领域对象：
  - `migrateStrategySchema` — `contexts/strategy/src/infrastructure/sqlite/migrate.ts`：与 StrategyOwner DO 共用的 runner

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 版本从 1 起连续，每个版本独立事务，失败整体回滚并抛错（DO 构造失败） | sql | `migrateStrategySchema` 的 transactionSync |
| 已发布的迁移只增不改 | domain | apps/strategy 的迁移快照测试 |

### AssetCtx 分钟归档缓冲（辅助）

- 根：`asset_ctx_state`；成员表：`asset_ctx_state`、`asset_ctx_minutes`
- 采集 DO 对主 DEX 全量 assetCtx 流按自然分钟保留最后一帧，并将已结束小时封存 R2。
- 领域对象：
  - `AssetCtxCollector` — `contexts/strategy/src/application/archive/assetCtxCollector.ts`
  - `AssetCtxSample` — `contexts/strategy/src/domain/archive/assetCtx.ts`

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 采集状态至多一行，每分钟至多一行。 | db | asset_ctx_state.id 的 PRIMARY KEY 与 CHECK (id = 1)，asset_ctx_minutes.minute_start 的 PRIMARY KEY |
| 仅完整帧更新当前分钟，筛选币名时保留 HL meta 下标。 | domain | AssetCtxCollector.record |
| 归档成功后标记时间，待封存的分钟保留至成功重试。 | domain | AssetCtxCollector.flush |
| 已封存的分钟禁止更新，SQLite 清理只删除已封存的行。 | sql | createSqliteAssetCtxRepository 的 saveMinute / prune |

生命周期「UTC 小时封存」：缓冲 / 已封存 / 已清理

- 缓冲 → 已封存：整小时结束且全部 R2 分块写入成功
- 已封存 → 已清理：后续封存完成，超出最近一小时的检查保留范围

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `asset_ctx_minutes` — assetCtx 分钟缓冲

每个 UTC 分钟的最后一帧有效主 DEX 样本。已闭合小时按币写进 R2，近期已归档行用于缺采检查。

聚合：AssetCtx 分钟归档缓冲 · 主键：(minute_start) · 引入：5

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `minute_start` | INTEGER | PK | UTC 分钟开盘毫秒，按收到 WS 帧的时间归入分钟 | 5 |
| `samples_json` | TEXT | NOT NULL | 一帧由数组 [coin, openInterest, markPx, oraclePx, premium, dayNtlVlm] 组成，十进制字符串保留 HL 原值，premium 可以为 null | 5 |
| `archived_at` | INTEGER |  | R2 成功封存同一小时所有币的时间，NULL 表示仍待封存 | 5 |

### `asset_ctx_state` — assetCtx 采集状态

production 采集首次启用的时刻和最近一次 HL 主 DEX 元数据的有序槽位。DO 重启后直接恢复采集与缺采检查。

聚合：AssetCtx 分钟归档缓冲 · 主键：(id) · 引入：5

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 单例键，约束固定为 1 | 5 |
| `started_at` | INTEGER | NOT NULL | 首次启用的 UTC 毫秒时刻，健康检查从这里开始 | 5 |
| `universe_json` | TEXT |  | 按 HL meta 的 universe 下标排列的币名数组。下架位置保留 null，整列为 NULL 表示尚未拿到币表。 | 5 |

### `coins` — 币表

主 DEX perp 列表的本地镜像，由整点的 `universe` 任务刷新；`active = 1` 的币每轮都排 15m / 资金费任务。行不删除：下架只置 `active = 0`。参数列用来和最新的 HL `meta` 比，变了就去 R2 写新的市场参数修订。

聚合：Market（在采币） · 主键：(coin) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `coin` | TEXT | PK | HL 主 DEX perp 的币名（如 `BTC`），也是各序列 / 任务键里的币 | 1 |
| `sz_decimals` | INTEGER | NOT NULL | 数量精度（HL `szDecimals`）；价格小数位上限 = 6 − szDecimals | 1 |
| `max_leverage` | INTEGER | NOT NULL | 最高杠杆（HL `maxLeverage`） | 1 |
| `active` | INTEGER | NOT NULL | 1 = 还在 HL 列表里、在采；0 = 已从列表消失、停采（重新出现时置回 1） | 1 |
| `first_seen_at` | INTEGER | NOT NULL | 第一次在列表里见到它的时刻；之后不变 | 1 |
| `updated_at` | INTEGER | NOT NULL | 参数或 `active` 最近一次变化的时刻（参数没变不刷新） | 1 |
| `margin_tiers` | TEXT |  | 保证金分档的 JSON（`MarketSpec.marginTiers`，按下限升序）。NULL = v2 迁移前写下的旧行；下次刷新时与新 JSON 不等，被当作「市场参数变了」补写一次修订 | 2 (ALTER) |

### `deployed_coins` — 有部署的币

各所有者 DO 报上来的「名下活跃部署（运行中 + 暂停中）用到的币」。采集取所有所有者的并集，这些币的 15m 在 K 线收盘那轮优先抓（优先级 1）。按所有者整组替换，空组 = 该所有者没有在跑的了。

聚合：DeployedCoins（有部署的币） · 主键：(owner, coin) · 引入：3

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `owner` | TEXT | PK | 报告方 StrategyOwner DO 的 id（`ctx.id.toString()`，hex），不是用户 ID | 3 |
| `coin` | TEXT | PK | 该所有者有活跃部署的币 | 3 |

### `events` — 告警 / 运营事件

采集与盘中检查的告警：对账不一致、补不回来的缺口、市场参数修订、对账跳过、请求失败。同时打进 Workers Logs；库里只留最近 2000 条，供 `recentEvents` 回看几天。

聚合：ArchiveEvents（告警事件） · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK | 自增序号；裁剪按它保留最新的 2000 条，读也按它倒序 | 1 |
| `at` | INTEGER | NOT NULL | 发生时刻 | 1 |
| `kind` | TEXT | NOT NULL | `ARCHIVE_EVENT_KINDS` 之一；读出时认不出的（旧版本写的）跳过 | 1 |
| `coin` | TEXT |  | 相关币；NULL = 不针对单个币（如盘中检查失败） | 1 |
| `interval` | TEXT |  | 相关周期；NULL = 不针对周期（资金费、列表刷新、盘中检查） | 1 |
| `detail_json` | TEXT | NOT NULL | 计数 / 时刻 / 阶段 / 异常类名等元数据的 JSON 对象；不含所有者、部署 ID 等用户信息 | 1 |

索引：
- events_by_at (at)

### `intrabar_watches` — 盘中监视

每个模拟部署在正在走的那根 K 线里的触发区间（[盘中检查](../../../contexts/strategy/CONTEXT.md)）：1m 最低价 ≤ `below` 或最高价 ≥ `above` 就唤醒所有者。一个部署同时只有一行。所有者整组替换，所有者答完后按 `resolveWatch` 就地改区间；那根收盘后行不删，直到所有者下次报告把它换掉。

聚合：IntrabarWatch（盘中监视） · 主键：(owner, deployment_id) · 引入：4

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `owner` | TEXT | PK | 报告方 StrategyOwner DO 的 id；唤醒时用 `idFromString` 找回 | 4 |
| `deployment_id` | TEXT | PK | 所有者库里的部署 ID | 4 |
| `coin` | TEXT | NOT NULL | 部署交易的币 | 4 |
| `bar_from` | INTEGER | NOT NULL | 那根的开盘时刻；只比对 `[bar_from, bar_to)` 里已收盘的 1m | 4 |
| `bar_to` | INTEGER | NOT NULL | 那根的收盘时刻；收盘后再留 2 分钟能比，之后 45 分钟内 allMids 模式仍接着采样 | 4 |
| `below` | TEXT |  | 下侧价位（十进制字符串，止损 / 强平等）；NULL = 这一侧没有价位 | 4 |
| `above` | TEXT |  | 上侧价位（十进制字符串，止盈等）；NULL = 这一侧没有价位。两侧都 NULL 且非开盘待定 = 所有者答过「这一根没有要盯的」，留行防重复唤醒 | 4 |
| `open_pending` | INTEGER | NOT NULL | 1 = 开盘要先成交市价单，价位要看开盘价：有一分钟就唤醒，由所有者算出区间后置 0。同一部署同一根已定过区间的，所有者再报「开盘待定」不会把它改回 1 | 4 |

### `jobs` — 任务队列

Cron 每 15 分钟排入、alarm 按 HL 权重预算分摊着跑的采集任务。键按序列去重：同一序列同时只排一个任务，重复排入取更高优先级和更早的到期时刻。完成即删；失败或要稍后再跑就改 `due_at` 留在队里。

聚合：CollectionQueue（采集任务） · 主键：(key) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `key` | TEXT | PK | 去重键（`jobKey`）：`universe` / `candles:<coin>:<interval>` / `funding:<coin>` / `reconcile:<coin>:<interval>:<day>` | 1 |
| `job_json` | TEXT | NOT NULL | `CollectionJob` 的 JSON；读出时按 zod 判别联合校验。重复排入不覆盖它（键相同，内容也相同） | 1 |
| `priority` | INTEGER | NOT NULL | 数值越小越先跑：0 刷新列表 · 1 有部署的币的 15m · 2 其余 15m · 3 资金费 · 4 新币回补 · 5 对账（`JOB_PRIORITY`） | 1 |
| `due_at` | INTEGER | NOT NULL | 最早可跑的时刻；排入时一般是本轮收盘 + 5 秒，失败后按指数退避（1 分钟起、上限 30 分钟）后移 | 1 |
| `attempts` | INTEGER | NOT NULL | 连续失败 / 等待前置条件的次数，排入时为 0。分页没拉完重排时清零；对账「归档还没收录到那天」每等一次 +1，满 8 次放弃 | 1 |

索引：
- jobs_by_order (priority, due_at)

### `minute_archive_cursors` — 连续 1m 进度

把币表的 1m 归档游标跨币合写；行情流或回补写入与游标推进同事务，重启后从已经收录处恢复。

聚合：MinuteBuffer（1m 缓冲） · 主键：(id) · 引入：7

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 单例键，取值 1。 | 7 |
| `progress` | BLOB | NOT NULL | 按币名索引的 SQLite JSONB 对象。每币记 cursor（first、last、continuousSince）、最近收盘价 close 和 REST 重试时刻 nextRestAt（缺省为 0）。未收录时 cursor 和 close 可空。 | 7 |
| `pruned_before` | INTEGER | NOT NULL · DEFAULT 0 | 已发布分钟的裁剪水位；跨过整小时之前，读路径据此过滤小时里已过期的分钟。 | 7 |

种子行：`[{"id":1,"progress":"{}","pruned_before":0}]`

### `minute_archive_hours` — 按币小时缓冲

压实后的行情流数据与 REST 回补。游标越过小时末端才可写 R2；写成功后该块继续供盘中检查与 recentMinutes 使用。

聚合：MinuteBuffer（1m 缓冲） · 主键：(coin, hour) · 引入：7 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `coin` | TEXT | PK | 主 DEX 永续币名。 | 7 |
| `hour` | INTEGER | PK | UTC 小时起点。 | 7 |
| `first_time` | INTEGER | NOT NULL | 当前分块最早分钟的开盘时刻。 | 7 |
| `candles` | BLOB | NOT NULL | SQLite JSONB 对象，由开盘时间索引。每个值为单元素数组，包住原样的 ArchiveCandle（OHLCV 为十进制字符串、n 缺失表示未知），合并时整根保留先收录值。 | 7 |
| `published` | INTEGER | NOT NULL · DEFAULT 0 | 0 表示待封存，1 表示已在 R2 确认，用于识别可清理的块。 | 7 |

### `minute_archive_progress` — 旧版连续 1m 进度

v6 归档状态。v7 初次迁移时复制到跨币游标单例，旧 Worker 回滚时从该表的最后进度继续补采。

聚合：MinuteBuffer（1m 缓冲） · 主键：(coin) · 引入：6

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `coin` | TEXT | PK | 主 DEX 永续币名。 | 6 |
| `first_time` | INTEGER |  | 第一根收录的开盘时刻，未回补时为 NULL。 | 6 |
| `last_time` | INTEGER |  | 最后一根收录的开盘时刻，未回补时为 NULL。 | 6 |
| `continuous_since` | INTEGER |  | 最新连续区间的起点，未回补时为 NULL。 | 6 |
| `last_close` | TEXT |  | 最近一根收盘价，未回补时为 NULL。 | 6 |
| `next_rest_at` | INTEGER | NOT NULL · DEFAULT 0 | v6 最早可发下一次 REST 的时刻，0 表示尚未发过。 | 6 |

### `minute_candles` — 盘中本地 1m

供盘中检查的 allMids 合成行、staging 原生 REST 行，以及生产归档游标之前补到的盘中行。旧版归档行保留供 Worker 回滚。v7 将新收录的原生分钟写入另一张缓冲表，盘中读时优先用实测值。

聚合：MinuteBuffer（1m 缓冲） · 主键：(coin, time) · 引入：4

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `coin` | TEXT | PK | 币名 | 4 |
| `time` | INTEGER | PK | 这一分钟的开盘时刻 | 4 |
| `open` | TEXT | NOT NULL | 开盘价（十进制字符串）；合成行 = 这一分钟第一笔采样 | 4 |
| `high` | TEXT | NOT NULL | 最高价；合成行 = 采样里的最高 | 4 |
| `low` | TEXT | NOT NULL | 最低价；合成行 = 采样里的最低 | 4 |
| `close` | TEXT | NOT NULL | 收盘价；合成行 = 最近一笔采样 | 4 |
| `volume` | TEXT | NOT NULL | 成交量；合成行固定 `"0"`（allMids 不给成交量） | 4 |
| `archive` | INTEGER | NOT NULL | v6 归档标志，1 为原生待归档或已归档行，0 为本地盘中行。v7 写本地行时显式填 0。 | 4 |
| `archived` | INTEGER | NOT NULL | v6 封存确认，1 为已封存进 R2。v7 写本地行时显式填 0。 | 4 |
| `n` | INTEGER |  | HL 该分钟的成交笔数。NULL 表示未取得，包括迁移前缓存的行和 allMids 合成行。 | 6 (ALTER) |

索引：
- minute_candles_by_time (time)
- minute_candles_pending (coin, time) WHERE archive = 1 AND archived = 0

### `minute_coverage` — 1m 收录范围

盘中 REST 或 allMids 本地检查的覆盖区间。读取时与连续归档缓冲的已知区间合并，按需补查。

聚合：MinuteBuffer（1m 缓冲） · 主键：(coin) · 引入：4

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `coin` | TEXT | PK | 币名 | 4 |
| `covered_from` | INTEGER | NOT NULL | 收录起点（分钟开盘时刻）；接不上要的起点时从那里重新算起，裁剪时跟着后移 | 4 |
| `covered_through` | INTEGER | NOT NULL | 收录到哪一分钟（不含，通常是当前那一分钟） | 4 |

### `minute_stream_batches` — 跨币收盘批次

一条 SQLite 行接住同一分钟各币的已收盘根，提交后立即可读；小时结束后合并到按币小时缓冲。

聚合：MinuteBuffer（1m 缓冲） · 主键：(time) · 引入：7

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `time` | INTEGER | PK | 已收盘根的 UTC 开盘时间。 | 7 |
| `candles` | BLOB | NOT NULL | 由币名索引的 SQLite JSONB 对象。每个值为含一根原样 ArchiveCandle 的数组，合并时保留先收录值。 | 7 |

### `reconciliations` — 已对账日

某币某长周期的某个 UTC 日已经和 HL 原生 K 线对过账（跑完比对即记，不论有没有不一致）。整点排任务时回看最近 2 天，记过的不再排。

聚合：CollectionQueue（采集任务） · 主键：(coin, interval, day) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `coin` | TEXT | PK | 币名 | 1 |
| `interval` | TEXT | PK | 聚合周期（`1h` / `4h` / `1d`） | 1 |
| `day` | INTEGER | PK | UTC 日 00:00 的毫秒时刻 | 1 |
| `done_at` | INTEGER | NOT NULL | 对完账的时刻。没有可对的序列（游标为空）也直接记上 | 1 |

### `schema_migrations` — 迁移版本

已跑过的迁移版本，每个版本和它的 `up` 同一个事务写入。

聚合：SchemaMigrations · 主键：(version) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `version` | INTEGER | PK | 迁移版本号（从 1 连续递增） | 1 |
| `applied_at` | TEXT | NOT NULL | 执行时刻，ISO 字符串（本库唯一的 TEXT 时间） | 1 |

### `series` — 序列游标

每条序列（某币某周期的 K 线，或某币的资金费）在 R2 归档里采到哪。任务从游标之后接着抓，所以漏跑的轮次下次自动补上；全部游标拼起来就是可回测区间（写进 R2 的覆盖范围索引）。

聚合：SeriesCursor（序列游标） · 主键：(coin, kind, interval) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `coin` | TEXT | PK | 币名 | 1 |
| `kind` | TEXT | PK | `candles` 或 `funding` | 1 |
| `interval` | TEXT | PK | K 线周期（`15m` / `1h` / `4h` / `1d`）；资金费序列固定为空串 `''` | 1 |
| `first_time` | INTEGER | NOT NULL | 归档里第一行的时刻（K 线开盘 / 资金费结算时刻）；回补定下后基本不变 | 1 |
| `last_time` | INTEGER | NOT NULL | 最后一行的时刻；下次从它之后接着抓，长周期聚合也从这里往后推 | 1 |
| `continuous_since` | INTEGER | NOT NULL | 从这一行起到 `last_time` 连续无缺口。15m 出现补不回来的缺口时跳到缺口之后；长周期的桶早于它（落在缺口里）就改抓 HL 原生 | 1 |
| `updated_at` | INTEGER | NOT NULL | 游标最近一次推进的时刻 | 1 |

### `weight_spends` — HL 权重流水

每打一次 HL info 请求记一笔权重，供滑动 60 秒窗口判断放不放行（[HL REST 限额](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)：每 IP 1200 权重 / 分钟，采集只用一半）。15m 采集与盘中检查记同一本账、按 `source` 分开限额。

聚合：WeightLedger（HL 权重账） · 主键：(id) · 引入：1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK | 自增流水号，只用来区分同一毫秒的多笔 | 1 |
| `at` | INTEGER | NOT NULL | 请求发起的时刻（不是响应时刻） | 1 |
| `weight` | INTEGER | NOT NULL | 按实际返回条目数算的权重（`hlInfoWeight`）；请求失败也按基础权重记一笔，因为 HL 照样计数 | 1 |
| `source` | TEXT | NOT NULL · DEFAULT 'collection' | `collection` = 常规采集，`intrabar` = 盘中检查，`account` = 实盘账户预检，`predictedFundings` = 预测资金费，`minuteArchive` = 连续 1m REST 回补或核对，`minuteFeed` = staging 给 1m / 5m 部署按需拉近期 1m（SIG-206）。v4 前默认 `collection`。 | 4 (ALTER) |

索引：
- weight_spends_by_at (at)

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| syncMarkets | `coins` | single | `contexts/strategy/src/infrastructure/sqlite/collectorRepository.ts` | 新币 INSERT、参数变了或重新上架 UPDATE、不在列表里的置 `active = 0`；多条语句，未包事务 |
| saveSeries | `series` | single | `contexts/strategy/src/infrastructure/sqlite/collectorRepository.ts` | UPSERT 整个游标 |
| enqueue | `jobs` | single | `contexts/strategy/src/infrastructure/sqlite/collectorRepository.ts` | 逐个 UPSERT，冲突时 priority / due_at 取 MIN，attempts 不动。assetCtx 请求刷新元数据时保留已存在任务的到期时间与重试退避。 |
| completeJob | `jobs` | single | `contexts/strategy/src/infrastructure/sqlite/collectorRepository.ts` | 按键删除 |
| rescheduleJob | `jobs` | single | `contexts/strategy/src/infrastructure/sqlite/collectorRepository.ts` | 改 `due_at` 与 `attempts` |
| markReconciled | `reconciliations` | single | `contexts/strategy/src/infrastructure/sqlite/collectorRepository.ts` | `INSERT OR REPLACE` |
| recordSpend | `weight_spends` | single | `contexts/strategy/src/infrastructure/sqlite/collectorRepository.ts` | 插入一笔，顺带删掉 120 秒以前的流水 |
| recordEvent | `events` | single | `contexts/strategy/src/infrastructure/sqlite/collectorRepository.ts` | 插入一条，顺带裁到最近 2000 条；DO 外壳另打一份到 Workers Logs |
| DeployedCoinsRegistry.replace | `deployed_coins` | batch | `contexts/strategy/src/infrastructure/sqlite/deployedCoinsRegistry.ts` | 删该所有者全部行再插入去重后的币 |
| replaceWatches | `intrabar_watches` | batch | `contexts/strategy/src/infrastructure/sqlite/intrabarRepository.ts` | 删该所有者全部行再插入；已定区间的同一根保留旧区间 |
| resolveWatch | `intrabar_watches` | single | `contexts/strategy/src/infrastructure/sqlite/intrabarRepository.ts` | 按 owner + 部署 + `bar_from` 改区间、`open_pending = 0`；不是这一根则不命中 |
| saveMinutes | `minute_candles` `minute_archive_hours` `minute_coverage` | batch | `contexts/strategy/src/infrastructure/sqlite/intrabarRepository.ts` | 盘中行和本地覆盖在同一事务内更新。 |
| markPublished | `minute_archive_hours` | single | `contexts/strategy/src/infrastructure/sqlite/minuteArchiveRepository.ts` | R2 封存成功后确认该币的这个小时。 |
| pruneMinutes | `minute_candles` `minute_coverage` `minute_archive_hours` `minute_archive_cursors` | batch | `contexts/strategy/src/infrastructure/sqlite/intrabarRepository.ts` | 删除过期本地分钟及已确认的 v6 分钟，推进已发布分钟的裁剪水位，再按整小时回收已发布块；本地覆盖起点随界限后移。 |
| migrateStrategySchema | `schema_migrations` | batch | `contexts/strategy/src/infrastructure/sqlite/migrate.ts` | 每个版本：`up` + 版本行同一事务 |
| start | `asset_ctx_state` | single | `contexts/strategy/src/infrastructure/sqlite/assetCtxRepository.ts` | 首次启用时写入，重复启动保留原时刻。 |
| saveUniverse | `asset_ctx_state` | single | `contexts/strategy/src/infrastructure/sqlite/assetCtxRepository.ts` | 主 DEX 元数据刷新后的有序槽位。 |
| saveMinute | `asset_ctx_minutes` | single | `contexts/strategy/src/infrastructure/sqlite/assetCtxRepository.ts` | 按 UTC 分钟 UPSERT 最近的有效帧。 |
| finishHour | `asset_ctx_minutes` | single | `contexts/strategy/src/infrastructure/sqlite/assetCtxRepository.ts` | 全部币的 R2 分块写入后，给同一小时的分钟标记封存时刻。 |
| prune | `asset_ctx_minutes` | single | `contexts/strategy/src/infrastructure/sqlite/assetCtxRepository.ts` | 保留告警窗口内的分钟与待封存的分钟。 |
| save | `minute_archive_hours` `minute_archive_cursors` | batch | `contexts/strategy/src/infrastructure/sqlite/minuteArchiveRepository.ts` | 进度与连续 1m 包在同一事务内。 |
| deferRest | `minute_archive_cursors` | single | `contexts/strategy/src/infrastructure/sqlite/minuteArchiveRepository.ts` | 更新该币的 REST 最早重试时刻。 |
| saveStream | `minute_stream_batches` `minute_archive_cursors` | batch | `contexts/strategy/src/infrastructure/sqlite/minuteArchiveRepository.ts` | 每个收盘分钟的全部币合写一行，同事务更新各币游标。 |
| compact | `minute_stream_batches` `minute_archive_hours` | batch | `contexts/strategy/src/infrastructure/sqlite/minuteArchiveRepository.ts` | 找可封存块前，将过去小时的跨币批次转置合并成按币小时块。 |

## 跨库 / 链上引用（无外键）

- `deployed_coins.owner` ↔ apps/strategy `StrategyOwner` DO 的 id（`ctx.id.toString()`）：是 DO id 的 hex，不是 DO 名（DO 名才是 USER_DB 的 `users.user_id`）
- `intrabar_watches.owner` ↔ apps/strategy `StrategyOwner` DO 的 id：唤醒时 `STRATEGY_OWNER.idFromString(owner).checkIntrabar(…)`
- `intrabar_watches.deployment_id` ↔ strategy-owner-do `deployments.id`：不同 DO 的库，没有外键
- `coins.coin` ↔ Hyperliquid 主 DEX `meta.universe[].name`：参数与分档同时写进 R2 `MARKET_ARCHIVE` 的市场参数修订
- `series.last_time` ↔ R2 `MARKET_ARCHIVE` 的 K 线 / 资金费分块与覆盖范围索引：游标是归档进度；覆盖范围索引由全部游标派生，回测读它求可回测区间
- `minute_archive_hours.published` ↔ R2 `MARKET_ARCHIVE` 的不可变 UTC 小时分块：只有 production 写
- `weight_spends.weight` ↔ Hyperliquid REST 权重限额（按出口 IP）：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
- `events.kind` ↔ Workers Logs `archive_<kind>`：同一事件结构化打日志，库里只留近 2000 条
- `asset_ctx_minutes.archived_at` ↔ R2 MARKET_ARCHIVE 的 asset-ctx/<coin>/<UTC 小时>.json：只追加分块，小时内全部币成功后再标记。部分写入失败时校验已有对象并重试。

## 保留与清理

- `coins`：永不删除；下架只置 `active = 0`
- `series`：永不删除（无删除路径）；停采币的游标保留，可回测区间仍有效
- `jobs`：任务完成即删（`completeJob`）；失败 / 稍后再跑的留在队里改 `due_at`
- `reconciliations`：永不删除（无清理路径）；排期只回看最近 2 天，更早的行不再被读，随时间按 币数 × 3 周期 × 天数 增长
- `weight_spends`：每次 `recordSpend` 顺带删掉 `at ≤ 本笔 − 120 秒`（2 × `WEIGHT_WINDOW_MS`）的行
- `events`：每次 `recordEvent` 顺带裁到最近 2000 条（`EVENT_RETENTION`，按 id）
- `deployed_coins`：所有者每次报告整组替换，空组即删光该所有者的行；没有 TTL，所有者 DO 不再报告时行会残留
- `intrabar_watches`：所有者每次报告整组替换；收盘后的行不删（读时按 `bar_to` 过滤），直到该所有者下次报告。没有 TTL
- `minute_candles`：生产的本地行和已发布 v6 行至少保留 26 小时，有在盯的监视时保留到最早所需开盘。Staging 依整点与在盯监视裁剪。待发布 v6 行保留供旧 Worker 回滚时重试。
- `minute_coverage`：随 `pruneMinutes` 一起：收录末端早于界限的删行，起点早于界限的推到界限
- `schema_migrations`：永不删除
- `asset_ctx_state`：采集首次启用时刻与最新币表随 DO 持久保留。
- `asset_ctx_minutes`：每次封存后清理当前 UTC 小时之前超过一小时且已成功归档的行，待封存行保留至写完。
- `minute_archive_progress`：在旧 Worker 的回滚窗口内保留。v7 不推进该表，旧 Worker 自行推进自己的游标。
- `minute_archive_cursors`：持续保留各币游标，下架后再次纳入可从已知游标补洞。裁剪水位单调前进。
- `minute_stream_batches`：该 UTC 小时结束后合并到小时缓冲，批次在同事务清除。
- `minute_archive_hours`：待发布块保留到 R2 成功。已发布分钟沿用盘中保留边界，整小时过期时回收 SQLite 行。

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `intrabar_watches.below` | internal | 用户部署的止损 / 强平价位，不对外展示，也不写进事件 |
| `intrabar_watches.above` | internal | 用户部署的止盈价位，同上 |
| `intrabar_watches.owner` | internal | DO id，可间接关联到用户；事件里刻意不记 |
| `deployed_coins.owner` | internal | 同上 |
| `minute_candles.close` | public | HL 公开行情（或由公开 allMids 合成），OHLCV 各列同级 |
| `coins.margin_tiers` | public | HL `meta` 公开的市场参数 |
| `asset_ctx_state.universe_json` | public | HL 主 DEX 公开市场名。 |
| `asset_ctx_minutes.samples_json` | public | HL 公开行情字段。 |

未列出的字段视为 internal。

## 业务流程

### ⏱️ 一轮 15m 采集

1. Cron（`*/15 * * * *`，只有 production）调 `tick` → `jobsForTick` 读 `coins`（在采）、`deployed_coins`（先抓）、`reconciliations`（已对的跳过），`enqueue` 进 `jobs`（同键已在队里只会提前、提优先级）
2. alarm 到 → `drainCollection` 循环：`nextDueJob` 取任务，读 `weight_spends` 过去 60 秒的账，`checkShare` 不放行就把 alarm 拨到能放行的时刻
3. 放行 → 按 `series` 游标打一次 HL `candleSnapshot`，`recordSpend` 记一笔 `weight_spends`（来源 `collection`）（权重按实际返回条目算：20 + 每 60 根 +1）
4. 新 K 线追加进 R2 → `saveSeries` 推进游标；15m 之后顺带把 1h / 4h / 1d 能聚合的桶聚合并推进各自游标
5. `completeJob` 删任务；本轮有游标变动就重写 R2 覆盖范围索引（可回测区间）

### 🆕 HL 新上一个币

1. 整点的 `universe` 任务打 `meta`（20 权重）→ `diffMarkets` 对比 `coins`，发现新币
2. 先往 R2 写市场参数（修订 1）；参数变了的老币生成新修订，记一条 `events`（`market_revised`）
3. 给新币 `enqueue` 一次性回补：15m / 1h / 4h / 1d 原生 K 线 + 资金费全量（优先级 4）
4. 最后 `syncMarkets` 插入 `coins`（`active = 1`）（顺序保证中途失败重跑时还能认出它是新币）

### 🎯 模拟部署的盘中止损检查

1. 所有者 DO 推进部署后调 `replaceDeployments`：整组替换 `deployed_coins` 与 `intrabar_watches`，有监视就把 alarm 拨到下一分钟收盘后，production 等 5 秒，staging 等 2 秒
2. production 按收盘价更新连续 1m 缓冲，`runIntrabarCheck` 优先读缓冲。仍缺覆盖时按 1m 拉，币多时经 allMids 采样；请求计入 `intrabar` 权重。
3. 按币比对 `intrabar_watches`：1m 低点 ≤ `below` 或高点 ≥ `above` 才按所有者分组唤醒，带上那根开盘以来的 1m（开盘以来收录不完整的不比，留给收盘兜底）
4. 所有者用引擎算成交，回新的区间 → `resolveWatch` 改行（回 null 则两侧清空、留行防重复唤醒）
5. production 另有连续 1m 任务封存已完成的 UTC 小时；`pruneMinutes` 裁掉不再需要的本地行。

### 🧾 每日对账发现不一致

1. 整点排期回看最近 2 个 UTC 日，`reconciliations` 里没有的 币 × 周期 × 天 排 `reconcile` 任务（日终后 30 分钟起，优先级 5）
2. 归档还没收录到那天 → 每 15 分钟再看一次（`attempts` +1），满 8 次记 `reconcile_skipped` 放弃
3. 收录到了 → 拉那天的 HL 原生 K 线逐根比对，不一致记 `events`（`reconcile_mismatch`，最多列 20 条）（不自动改归档；更正由人工确认后生成新数据修订号）
4. 不论一致与否都 `markReconciled` 写 `reconciliations`，之后不再排

## 设计要点

- **🗄️ 状态在 SQLite，数据在 R2**：R2 MARKET_ARCHIVE 是行情归档；SQLite 保存采集调度和短期 1m 数据。1m 游标在缓冲落盘时前进，覆盖范围只公布已在 R2 完成的连续区间。
- **⚖️ 一本权重账，两份限额**：15m 采集与盘中检查记进同一张 `weight_spends`，`source` 区分。放行要同时过「本来源那一份」和「合计」两道（`checkShare`）；有在盯的部署时 15m 采集让出盘中那 300。依据 [HL rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)。
- **🔑 任务按序列去重**：`jobs.key` 由 `jobKey` 生成，一条序列同时只有一个任务；任务按游标决定从哪抓，所以 Cron 漏几轮也只是下一个任务多抓几根。
- **📨 所有者报告整组替换**：`deployed_coins` 与 `intrabar_watches` 都按 owner 先删后插，不做增量对账——报告是幂等的，丢一次下次补上。两张表各自一个事务，不在同一事务里。
- **🧮 价格存字符串**：1m OHLCV 与触发价位都是十进制字符串，比对走 `safeBN`（金融算术全程 BigNumber）；SQL 里从不对价格做比较或排序。

## 关系图

```mermaid
erDiagram
  coins ||..o{ jobs : "每轮排任务"
  deployed_coins ||..o{ jobs : "先抓"
  reconciliations ||..o{ jobs : "已对不再排"
  jobs ||..o{ series : "推进游标"
  jobs ||..o{ weight_spends : "记权重"
  intrabar_watches ||..o{ minute_candles : "按区间比对"
  minute_coverage ||..o{ minute_candles : "coin"
  deployed_coins ||..o{ intrabar_watches : "同一 owner"
  asset_ctx_minutes {
    INTEGER minute_start PK
    TEXT samples_json
    INTEGER archived_at
  }
  asset_ctx_state {
    INTEGER id PK
    INTEGER started_at
    TEXT universe_json
  }
  coins {
    TEXT coin PK
    INTEGER sz_decimals
    INTEGER max_leverage
    INTEGER active
    INTEGER first_seen_at
    INTEGER updated_at
    TEXT margin_tiers
  }
  deployed_coins {
    TEXT owner PK
    TEXT coin PK
  }
  events {
    INTEGER id PK
    INTEGER at
    TEXT kind
    TEXT coin
    TEXT interval
    TEXT detail_json
  }
  intrabar_watches {
    TEXT owner PK
    TEXT deployment_id PK
    TEXT coin
    INTEGER bar_from
    INTEGER bar_to
    TEXT below
    TEXT above
    INTEGER open_pending
  }
  jobs {
    TEXT key PK
    TEXT job_json
    INTEGER priority
    INTEGER due_at
    INTEGER attempts
  }
  minute_archive_cursors {
    INTEGER id PK
    BLOB progress
    INTEGER pruned_before
  }
  minute_archive_hours {
    TEXT coin PK
    INTEGER hour PK
    INTEGER first_time
    BLOB candles
    INTEGER published
  }
  minute_archive_progress {
    TEXT coin PK
    INTEGER first_time
    INTEGER last_time
    INTEGER continuous_since
    TEXT last_close
    INTEGER next_rest_at
  }
  minute_candles {
    TEXT coin PK
    INTEGER time PK
    TEXT open
    TEXT high
    TEXT low
    TEXT close
    TEXT volume
    INTEGER archive
    INTEGER archived
    INTEGER n
  }
  minute_coverage {
    TEXT coin PK
    INTEGER covered_from
    INTEGER covered_through
  }
  minute_stream_batches {
    INTEGER time PK
    BLOB candles
  }
  reconciliations {
    TEXT coin PK
    TEXT interval PK
    INTEGER day PK
    INTEGER done_at
  }
  schema_migrations {
    INTEGER version PK
    TEXT applied_at
  }
  series {
    TEXT coin PK
    TEXT kind PK
    TEXT interval PK
    INTEGER first_time
    INTEGER last_time
    INTEGER continuous_since
    INTEGER updated_at
  }
  weight_spends {
    INTEGER id PK
    INTEGER at
    INTEGER weight
    TEXT source
  }
```
