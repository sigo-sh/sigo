# 数据约定

新建表、加列、新建存储时，review 对照这一页。规则来自 2026-11-02 数据模型系统评审（SIGLA-1926）：评审发现时间表示有三种、ID 生成有四种、幂等回执有四种实现、「环境」一词有三个意思、枚举值域有时用 CHECK 有时用参照表。规则以前散在 ADR-0080、各迁移注释和口头约定里，现在统一写在这里。

- **适用范围**：新表、新列、新存储。既有表不符合的，不在这次顺手改，各自开票（见文末「已接受例外与存量债」）。
- **机器化部分**：ID / 幂等走 kernel（`newUlid()` / `IdempotentCommand`，lint `no-direct-id-lib` 守）；每个存储有数据字典（`pnpm arch:audit` 的「数据字典登记」探针守）。其余条目只能靠 review。
- **全存储总览**：[`README.md`](./README.md)。字典生成：`schema-docs` skill。

| # | 约定 | 一句话 |
|---|---|---|
| 1 | [存储选型](#1-存储选型) | D1 跨用户、DO 单聚合、R2 大块不可变、KV 只放配置 |
| 2 | [三根环境轴](#2-三根环境轴) | 部署环境不进列；`network` / `provider_mode` 按需进列；禁止 `environment` / `env` |
| 3 | [时间](#3-时间) | ISO 8601 UTC TEXT；HL 协议原值 INTEGER 毫秒且带 `_ms` |
| 4 | [ID](#4-id) | 新业务 ID 用 `newUlid()`；DO 内序号用 `INTEGER PRIMARY KEY`；D1 禁止自增 |
| 5 | [金额与地址](#5-金额与地址) | TEXT 十进制 + `currency`；地址小写 hex + CHECK |
| 6 | [枚举](#6-枚举) | 会增长的用参照表 + FK，封闭集合用 CHECK |
| 7 | [墓碑词汇](#7-墓碑词汇) | `*_at` 记事实，`status` 只在 ≥ 3 态时用，二者不重复 |
| 8 | [计数读模型](#8-计数读模型) | 同 batch 维护 + cron 对账，热路径禁止 `COUNT(*)` |
| 9 | [幂等](#9-幂等) | 客户端 ULID `operation_id`，按聚合唯一索引拒重，重放返回首次回执 |
| 10 | [跨库引用](#10-跨库引用) | 无外键，只引 `user_id` 或不透明 ID；最终一致 + 对账 |
| 11 | [主体](#11-主体) | 唯一身份锚是 `user_id`，各 context 用角色名 |
| 12 | [数据字典](#12-数据字典) | 每个存储都有 `docs/data/<id>/` |

---

## 1. 存储选型

| 引擎 | 放什么 | 不放什么 |
|---|---|---|
| **D1** | 多租户、要跨用户查询的目录和读模型（用户名查人、谁关注了我、公开策略目录） | 只属于一个聚合、从来不跨用户查的高频内部状态 |
| **DO SQLite** | 单个聚合的内部状态（某个所有者的 bot / routine / run、某个部署的事件流）。允许 `*_json` 文档列，但**不对 JSON 建索引、不按 JSON 内容查询** | 需要跨实例查询的东西：DO 之间无法 JOIN |
| **R2** | 大块、写一次后不再改的数据（回测结果全量、行情归档、策略快照） | 会被原地修改的状态 |
| **KV** | 运行配置（开关、额度上限、红线） | 业务状态：KV 最终一致、没有条件写 |

**为什么**：每种引擎只在一种访问模式下又便宜又正确。D1 按读取行数计费、单库串行写；DO 强一致但只在实例内部；KV 跨 colo 传播有分钟级延迟。

- ✅ 关注关系放 SOCIAL_DB `user_follows`（SIGLA-1933 从 USER_DB 迁来）：「谁关注了 X」要跨用户查询。
- ✅ Run 账本放 BotOwner DO `runs`：只有这个所有者自己会读。
- ✅ 回测全量结果放 R2 `BACKTEST_RESULTS`，DO 里的 `backtests.outcome_json` 只存摘要。
- ❌ 每个用户的关注列表放在各自的 DO 里：「谁关注了我」需要扇出到所有 DO。
- ❌ 在 KV 里存订阅状态或额度余额：两个 colo 同时写，后写的直接覆盖前一个。

## 2. 三根环境轴

「环境」只能指下面三根轴中的一根。列名必须说清是哪一根。

| 轴 | 取值 | 进不进列 |
|---|---|---|
| **部署环境** | staging / production | **永不进列**：靠物理隔离（不同的 Worker、D1、bucket、KV），见 `wrangler.jsonc` 的 `env` |
| **HL 网络** | `network TEXT NOT NULL CHECK (network IN ('mainnet','testnet'))` | 数据和网络相关时进列（收藏的市场、委托授权、地址的链上身份） |
| **支付通道模式** | `provider_mode TEXT NOT NULL CHECK (provider_mode IN ('live','sandbox'))` | 支付通道的数据进列 |

**禁止**列名用 `environment` / `env`，以及任何不说明是哪根轴的同义词。

**为什么**：staging 的 Worker 同样可以连 HL mainnet，三根轴彼此独立。写一个 `environment` 列，读的人分不清它是哪根轴，迟早写错过滤条件；部署环境写进列，还会诱导两个环境共用一个库。

- ✅ USER_DB `user_favorites.network CHECK (network IN ('mainnet','testnet'))`。
- ✅ BotOwner DO `delegations.network`：同一个所有者在两个网络上各有一份委托。
- ❌ `subscriptions.environment TEXT`：说不清是 live/sandbox 还是 mainnet/testnet。
- ❌ `users.deploy_env = 'staging'`：staging 和 production 本来就是两个库。

## 3. 时间

- 墙钟时间存 **ISO 8601 UTC TEXT**，格式 `YYYY-MM-DDTHH:mm:ss.sssZ`，由服务端生成（`new Date(nowMs).toISOString()`）。字符串比较等同于时间比较。列名用 `*_at`。
- 只有 **HL 协议原值**（HL 回给我们或我们发给 HL 的毫秒时间戳，例如 fill 的 `time`、委托的有效期）保留 INTEGER 毫秒，**列名带 `_ms`**。HL 时间字段是毫秒：<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint>。
- 时长不是时间点：用 INTEGER 并带单位后缀（`duration_ms`）。

**为什么**：同一个库里 TEXT 和 INTEGER 混用，比较和排序会静默出错（`'2026…' > 1793…` 在 SQLite 里恒为真）。ISO TEXT 人眼可读、跨引擎无歧义。HL 原值保留整数，是为了和协议逐位对账。

- ✅ USER_DB `users.created_at TEXT`（`2026-11-02T15:37:04.923Z`）。
- ✅ BotOwner DO `run_tool_calls.duration_ms INTEGER`。
- ❌ D1 新表写 `created_at INTEGER`。
- ❌ HL 原值存成 INTEGER 却不带 `_ms`：读的人分不清单位是秒还是毫秒，也分不清它是不是 HL 原值。

**已接受例外**：StrategyOwner DO 和 ArchiveCollector DO 的业务时间全部是 INTEGER 毫秒（迁移账本 `schema_migrations.applied_at` 和其他 DO 一样是 ISO TEXT）。这两个库内部一致、只跟 K 线 / 引擎时间轴打交道，**不迁移**；往这两个库加新列时延续 INTEGER 毫秒。

## 4. ID

- 新业务 ID 一律用 **ULID**：`@sigla/shared-kernel`（或 `/server` 门）的 `newUlid()`。按时间可排序，索引局部性好。直接 import `ulid` / `uuid` / `nanoid` 是 lint error（`no-direct-id-lib`）。
- DO 内部的单调序号用 `INTEGER PRIMARY KEY`（rowid 别名），**不加 `AUTOINCREMENT`**。实例单写者，rowid 已经单调，`AUTOINCREMENT` 只会多一张 `sqlite_sequence` 表。
- **D1 禁止自增 ID**（ADR-0080）：ID 由应用层生成，不依赖隐式 `rowid`。
- 业务自然键（`(script_id, number)`、`(coin, interval, day)`）可以直接做复合主键，不必另加代理 ID。

**为什么**：评审时 ID 有四种生成方式（`crypto.randomUUID()`、`ulid` 包、`randomblob`、自增），排序和格式校验都各写一套。统一成 ULID 后，`isUlid()` 一个函数就能校验所有新 ID。

- ✅ `const runId = newUlid();`
- ✅ `deployment_events (deployment_id, seq)`：DO 内由所有者分配的序号。
- ❌ D1 `id INTEGER PRIMARY KEY AUTOINCREMENT`。
- ❌ `import { ulid } from "ulid";`（lint 拦）。

**存量**：ArchiveCollector DO 的 `weight_spends.id` / `events.id` 用了 `AUTOINCREMENT`；既有的 UUID 列（`crypto.randomUUID()`）保留。两者都不迁移，新表不准再这样写。

## 5. 金额与地址

- 金额 / 价格 / 数量存 **TEXT 十进制字符串**，同一行带 `currency`（或 `asset`）列说明单位。读出后直接进 BigNumber（铁律 3，[`financial-arithmetic.md`](../../.claude/skills/coding-standards/references/financial-arithmetic.md)）。
- 地址存**小写 hex**，用 CHECK 强制：`length(x) = 42 AND substr(x,1,2) = '0x' AND substr(x,3) NOT GLOB '*[^0-9a-f]*'`。EIP-55 大小写只用于展示。

**为什么**：REAL 会丢精度，INTEGER 最小单位要另外约定小数位，TEXT 十进制和 HL wire 格式一致，没有转换环节。地址大小写不统一，唯一索引就拦不住同一个地址的两种写法。

- ✅ `amount TEXT NOT NULL, currency TEXT NOT NULL`。
- ✅ USER_DB `users.wallet_address` 的三段 CHECK。
- ❌ `amount REAL`、`price_cents INTEGER`。
- ❌ 不带 CHECK 的 `address TEXT`，靠应用层 `.toLowerCase()` 兜底。

## 6. 枚举

- 值域**会增长**（套餐档位、权益、模型供应商、通知种类）：建**参照表 + FK**，加一个值就是加一行。
- 值域**封闭**、由协议或状态机定死（`network`、`side`、`status` 状态机、布尔 `IN (0,1)`）：用 **CHECK**。

**为什么**：SQLite 不能修改 CHECK，往 CHECK 里加一个值就得重建表（BotOwner DO v12 为了给 `end_reason` 加一个值重建了 `delegations`）。参照表加值只要一条 INSERT，还可以带展示名、排序、上下架这些属性。

- ✅ `CHECK (network IN ('mainnet','testnet'))`。
- ✅ NOTIFICATION_DB `push_kinds` 参照表：推送种类由 CHECK 改为 FK，加一种 = 一条 INSERT（SIGLA-1924）。
- ❌ `tier TEXT CHECK (tier IN ('free','pro'))`：下个月加 `team` 就得重建表。

## 7. 墓碑词汇

- `*_at` 记录**状态变迁发生的事实**：`revoked_at`、`ended_at`、`archived_at`，NULL 表示还没发生。
- `status` 只在状态 **≥ 3 个**时使用（例如 `requested → submitted → active → revoked`）。只有两态的，用一个 `*_at` 就够了。
- 同一个事实**不要同时**用 `status` 和 `*_at` 表达。可以有 `status` 加记录「何时进入当前态」的 `status_changed_at`，但不能 `status = 'revoked'` 和 `revoked_at` 各自独立写。
- 软删除不另造 `is_deleted` 布尔列。

**为什么**：两列表达同一个事实，迟早会出现 `status = 'active' AND revoked_at IS NOT NULL` 这种矛盾行，而且无法判断哪一列是对的。

- ✅ USER_DB `user_sessions` 用 `ended_at` 标记会话结束。
- ✅ BotOwner DO `owner.status`（三态）+ `status_changed_at`。
- ❌ `status IN ('active','revoked')` 再加一个 `revoked_at`。
- ❌ `is_deleted INTEGER` 再加一个 `deleted_at`。

## 8. 计数读模型

- 「粉丝数 / 成员数 / 订阅数」这类计数存成计数列或计数表，**和源行在同一个 `db.batch([...])`（D1）或同一个 `transactionSync`（DO）里维护**，再由 cron 定期对账，按源表重算后修正。
- **热路径禁止 `COUNT(*)`**。D1 按读取行数计费，`COUNT(*)` 每次读取都要扫一遍全部匹配行。

**为什么**：读多写少的计数，每读一次就重算一次，成本会随数据量线性增长。同 batch 维护保证原子；cron 对账兜底历史 bug 和手工修数据。

- ✅ `INSERT INTO follows …` 和 `UPDATE user_counters SET follower_count = follower_count + 1 …` 放在同一个 batch 里，每日 cron 按 `user_follows` 重算校正。
- ❌ 资料页每次请求都执行 `SELECT COUNT(*) FROM user_follows WHERE followee_id = ?`（SIGLA-1933 已改读 `user_social_counters`）。

## 9. 幂等

- 会被重试的写命令，**由客户端在发起时生成 ULID `operation_id`**，用 kernel 的 `withOperationId(cmd)` 盖戳，类型是 `IdempotentCommand`。重试时原样重发同一个 `operation_id`。
- 服务端**按聚合建唯一索引**（`PRIMARY KEY (user_id, operation_id)` 或 `UNIQUE (<聚合根>, operation_id)`）拒绝重复。**重放时返回首次请求的回执**，不报错，也不再执行一遍。
- 回执（首次执行的结果）存在同一行，和业务写入在同一个 batch / 事务里落库。

**为什么**：评审时幂等回执有四种实现（按 payload 哈希、按内存 Map、按 `intentId`、按 `operation_id`），重放时有的报 409、有的重复执行。统一以后，客户端只需要一种重试策略：同一个 ID 重发，拿到同一个回执。

- ✅ USER_DB `user_favorite_operations PRIMARY KEY (user_id, operation_id)`，存 `selected` / `version` 作为回执。
- ❌ 按 `(user_id, payload_hash)` 去重：用户连续两次合法地做同一件事，第二次会被误判成重复。
- ❌ 由服务端生成幂等键：客户端第一次请求超时后，就拿不到这个键了。

## 10. 跨库引用

- 不同存储之间**没有外键**，只能引用 `user_id` 或不透明 ID（DO 名、R2 key、ULID）。
- 跨库不变量**只能最终一致 + 对账**，例如「BotOwner DO 的 `owner.user_id` 在 USER_DB 存在」由清理 / 对账任务兜底。
- **需要原子性的数据放进同一个库**。不要设计「先写 D1 再写 DO，失败了补偿」的流程来伪造事务。

**为什么**：D1、DO、R2、KV 之间没有分布式事务。假装有，最终会出现写了一半的数据。在数据字典里明确标出跨库引用（`crossStore`），对账任务才知道要扫哪些列。

- ✅ BotOwner DO `owner.user_id` 是指向 USER_DB `users.user_id` 的不透明字符串，字典 `crossStore` 有登记。
- ❌ 在 SOCIAL_DB 里写 `REFERENCES users(user_id)`：USER_DB 是另一个库，D1 跨库外键无法生效。
- ❌ 一次请求先扣 BILLING_DB 的余额、再往 DO 写权益，中间失败了靠 try/catch 回滚。

## 11. 主体

- 跨 context 的**唯一身份锚**是 USER_DB 的 `user_id`。
- 各 context 用**自己的角色名**指代同一个人：bot 的 `owner`、社交频道的 `member`、计费的 `subscriber`。列名用角色名（`owner_user_id` / `member_user_id` 或语境明确时直接写 `user_id`），值都是同一个 `user_id`。
- **不另建** `Principal` / `Actor` 这类通用身份类型，也不用钱包地址代替身份（地址只是 `users.wallet_address` 上的一个属性）。

**为什么**：每个 context 的通用语言不同（CONTEXT.md），强行统一成 `principal` 会抹掉语义；另一方面，身份必须只有一个锚，否则同一个人会在三个 context 里各有一个 ID。

- ✅ BotOwner DO `owner.user_id`：在 bot 的语言里叫「所有者」；SocialDirectConversation DO 成员表（SIGLA-1922）同样存 `user_id`，在 social 的语言里叫「成员」。
- ❌ 新建 `principals` 表，给每个 context 映射一份。
- ❌ 用 `master_address` 做跨 context 的 join 键。

## 12. 数据字典

- **每个存储都必须有数据字典**：`docs/data/<id>/`，在 `scripts/schema-docs/stores.mjs` 登记，`pnpm schema-docs check <id>` 通过。
- 没有表结构的存储（R2 / KV / KV 型 DO）在 [`README.md`](./README.md) 总览里写清键空间。
- 新存储和字典**同一个 PR 交付**。迁移改了，同一个 PR 里重新生成字典（`schema-docs` skill）。
- 已应用到远端的迁移只增不改。唯一例外：存储正式上线前（没有真实用户、mainnet 未绑），可以把迁移链压成一个基线 `0001` 并重置远端库，省掉只为搬存量数据而存在的 expand / migrate / contract。USER_DB 已在 SIGLA-1927 这样做过。

**为什么**：评审的前提是能把全部存储摊开对着看。字典缺失的存储，等于对 review 和 agent 不可见。

- ✅ 新建 D1 = 改 `wrangler.jsonc` + 写迁移 + `stores.mjs` 登记 + `scaffold` → 补语义 → `build`，一个 PR。
- ❌ 先上线存储，字典「后面补」：`pnpm arch:audit` 会报红。

---

## 已接受例外与存量债

| 存储 | 偏离 | 处理 |
|---|---|---|
| StrategyOwner DO · ArchiveCollector DO | 时间全部是 INTEGER 毫秒（约定 3） | 已接受，不迁移，库内延续 |
| ArchiveCollector DO | `weight_spends.id` / `events.id` 用了 `AUTOINCREMENT`（约定 4） | 不迁移，新表不准 |
| BotOwner DO | `delegations.valid_until` 等 HL 毫秒原值不带 `_ms`（约定 3）；`audit_events.seq` 用了 `AUTOINCREMENT`（约定 4） | 不迁移，新列照约定 |
| StrategyOwner DO | ID 用 `crypto.randomUUID()`（约定 4）；`status` / `kind` / `*_reason` / `origin_kind` 没有 CHECK（约定 6） | 不迁移，新表照约定 |
| ArchiveCollector DO | `owner` 列存 StrategyOwner 的 DO id（`ctx.id.toString()`），不是 `user_id`（约定 11） | 不迁移；新的跨库引用用 `user_id` |
| USER_DB | 资料页计数走热路径 `COUNT(*)`（约定 8） | 另票清理 |
| BotOwner DO | 策略部署来源的写（SIGLA-2041）的幂等键不是 ULID `operation_id`，是 strategy 给的确定性键 `命名空间:K 线:序号`，记在 `approvals.source_tool_call_id`，唯一索引 `approvals_strategy_write (source_deployment_id, source_tool_call_id)`（约定 9） | 已接受：HL cloid 要由部署 + 键派生、两边都算得出来（spec §12 第 7 条，RPC 断了 strategy 自己查单），随机 ULID 做不到；仍是调用方生成、重放回首次回执 |
| BILLING_DB | `plan_subscriptions` 的 `status = 'revoked'` 与 `revoked_at` 并存（约定 7），由 CHECK `(status = 'revoked') = (revoked_at IS NOT NULL)` 绑成同一事实；`channel` / `enforced_by` 用 CHECK 表达可能增长的集合（约定 6） | 已接受（ADR-0236）：`revoked_at` 留作审计时刻，CHECK 保证不出矛盾行；加收款通道本来就要新的处理器与迁移，届时重建表的成本可以接受 |
| BILLING_DB | `plan_features.value` 是 INTEGER，`bot.platform_allowance_daily` 借它存 **micro-USD 整数**金额（约定 5；ADR-0255 从 `bot.model_allowance_daily` 改名） | 已接受（ADR-0239 §6，SIGLA-1950）：权益值一列通吃 limit / flag，单位由权益键约定；执行方（bot DO）读出即转十进制串、全程 BigNumber。新的金额列仍照约定 TEXT |
| NotificationStream DO | 尚无数据字典（约定 12） | `stores.mjs` 的 `PENDING_STORES` 登记待建，探针放行 |

## 新表 review 清单

- [ ] 引擎选对了吗（约定 1）？
- [ ] 有没有 `environment` / `env` 列？`network` / `provider_mode` 该不该进列（约定 2）？
- [ ] 时间列是 ISO TEXT `*_at` 吗？INTEGER 的是 HL 原值且带 `_ms` 吗（约定 3）？
- [ ] ID 是 `newUlid()` 吗？DO 序号有没有写 `AUTOINCREMENT`（约定 4）？
- [ ] 金额是 TEXT + `currency` 吗？地址有小写 hex CHECK 吗（约定 5）？
- [ ] 每个枚举是封闭集合（CHECK）还是会增长（参照表）（约定 6）？
- [ ] `status` 和 `*_at` 有没有重复表达同一个事实（约定 7）？
- [ ] 热路径有没有 `COUNT(*)`（约定 8）？
- [ ] 会被重试的写命令有 `operation_id` 唯一索引和回执吗（约定 9）？
- [ ] 有没有跨库外键或伪造的跨库事务（约定 10）？
- [ ] 身份用的是 `user_id` 吗（约定 11）？
- [ ] 字典登记并 `check` 通过了吗（约定 12）？
