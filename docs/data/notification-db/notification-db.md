<!-- 生成文件，勿手改。改语义：docs/data/notification-db/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build notification-db -->
# NOTIFICATION_DB 数据字典

> Sigla 的「推送收发室」：记着哪台手机、替哪个账户、收哪种推送，以及每条推送有没有发出去、Expo 回执怎么说。
>
> 不存钱、不存交易：成交 / 订单 / 仓位的权威在 Hyperliquid（ADR-0083 / ADR-0174），推送只带 templateKey + 安全参数 + 不透明 ID，点开后客户端仍直连 HL；用户与登录设备归 USER_DB。

- 引擎：Cloudflare D1（SQLite）；绑定：NOTIFICATION_DB（apps/server/wrangler.jsonc）
- 迁移：`apps/server/migrations`（0001_baseline.sql）
- 迁移指纹：`sha256:926c552114fb2993`（语义层已对齐）
- 通用语言：[docs/adr/0174-offline-fill-notices-product-scope-and-authority-boundary.md](../../../docs/adr/0174-offline-fill-notices-product-scope-and-authority-boundary.md)
- 人读版：[notification-db.html](./notification-db.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 时间统一存服务端生成的 ISO 字符串 `YYYY-MM-DDTHH:mm:ss.sssZ`（TEXT），字符串比较即时间比较。
- `user_id` 跨库（USER_DB `users.user_id`）不设外键；库内外键由 D1 强制执行（本地 SQLite 要显式 `PRAGMA foreign_keys = ON`）。
- 推送种类走参照表 `push_kinds`（SIGLA-1924）：加一种推送 = 一条 INSERT 迁移，不再重建表；能开通 / 投递的种类 = 代码里有发送逻辑的 ∩ 表里登记的。
- D1 没有交互式事务：多步写放进一个 `db.batch([...])`，并发下的容量上限靠 `push_subscriptions` 上的 BEFORE INSERT 触发器原子裁决。
- 「结束」用时间戳标记（`revoked_at` / `disabled_at`），不立刻删行；过期数据由 cron `maintainNotifications` 清理。
- testnet 绑库并开启；mainnet 绑了库但 `NOTIFICATIONS_ENABLED=false`，连清理都不跑。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 种类目录 | 有哪几种推送 | `push_kinds` |
| 设备与订阅 | 推给哪台手机、替谁收、收哪种 | `push_devices` `push_subscriptions` |
| 投递与回执 | 这条推送发没发、到没到 | `push_deliveries` `push_delivery_tickets` |

## 聚合（DDD）

### PushKind（辅助）

- 根：`push_kinds`；成员表：`push_kinds`
- 推送种类的登记目录，只被外键与开通 / 消费时的种类校验读取。
- 领域对象：
  - `PUSH_KINDS / pushKind` — `contexts/notifications/src/domain/pushKinds.ts`：代码里有发送逻辑的种类（zod 校验）
  - `pushKindRegistry` — `contexts/notifications/src/domain/pushKinds.ts`：每请求 / 每批次读一次 push_kinds

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 订阅与投递的 kind 必须在 push_kinds 里登记 | db | `push_subscriptions.kind` / `push_deliveries.kind` 外键 |
| 开通与 Queue 消费只接受代码已知且库里登记的种类 | domain | `openSubscriptionSchema` + `pushKindRegistry`（subscriptions.ts / delivery.ts） |

### PushSubscription

- 根：`push_subscriptions`；成员表：`push_devices`、`push_subscriptions`
- 设备与它上面替各账户开的订阅。
- 领域对象：
  - `PushDevice / PushSubscription` — `contexts/notifications/src/domain/subscriptions.ts`：行类型
  - `openSubscription / revokeSubscription` — `contexts/notifications/src/application/subscriptions.ts`：开通、换发、撤订

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一设备 × 账户 × 种类至多一条活跃订阅 | db | 部分唯一索引 `push_subscription_active` |
| 一台设备最多替 10 个账户收推送；一个账户最多 10 台未失效设备 | db | 触发器 `push_device_accounts_capacity` / `push_account_devices_capacity` |
| fills 最多 5 个账户（NotificationStream 单条 WS 配额） | db | 触发器 `push_fills_capacity`，应用层先给可读拒绝 |
| 同一 Expo token 只属于一个安装；别人的活跃订阅占着时不能接管 | sql | `RELEASABLE_TOKEN_HOLDER`（subscriptions.ts） |
| 开通后只认管理凭据，库里只存哈希 | domain | `matchesSecret` / `hashSecret`（security.ts） |

### PushDelivery

- 根：`push_deliveries`；成员表：`push_deliveries`、`push_delivery_tickets`
- 一条推送意图及其逐设备的外部提交与回执。
- 领域对象：
  - `PushIntentSchema / PushDelivery` — `contexts/notifications/src/contract/pushIntents.ts`：意图契约与行类型
  - `acceptPushIntent / deliverPushIntent` — `contexts/notifications/src/application/delivery.ts`：去重落库、逐台投递

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一 intent_id 只落库一次 | db | `push_deliveries.intent_id` PK + `ON CONFLICT DO NOTHING` |
| 同一意图对同一设备至多提交一次（宁缺不重） | db | `push_delivery_tickets` PK (intent_id, device_id) + 先占行再调 Expo |
| payload 不含敏感金融数据 | domain | `storedPayload`（delivery.ts） |

生命周期「投递状态」：pending / sent / expired / failed

- pending → sent：至少一台设备被 Expo 受理（或无目标设备）
- pending → expired：投递时已过 expires_at
- pending → failed：所有目标设备都被拒

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `push_deliveries` — 推送意图（投递去重）

一条推送意图 = 给某账户某种类的一次通知。`intent_id` 是幂等键：Queue 重投 / bot 重试撞同一个键什么都不改。状态机 pending → sent / expired / failed。

聚合：PushDelivery · 主键：(intent_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `intent_id` | TEXT | PK | 意图幂等键（生产方生成，如 `run-…:0` / `strategy:…`） | 0001 |
| `user_id` | TEXT | NOT NULL | 收件账户（跨库无外键） | 0001 |
| `kind` | TEXT | FK→push_kinds.kind · NOT NULL | 推送种类，外键到 `push_kinds` | 0001 |
| `payload_json` | TEXT | NOT NULL | 只含 templateKey + 安全参数 + 不透明 ID，不含金额 / 地址等敏感值；私信只存会话 ID 与 seq，名字 / 预览在投递那一刻现取，正文不落库（SIGLA-2143） | 0001 |
| `expires_at` | TEXT | NOT NULL | 过期时间；过期未发直接标 expired；私信到点回查收件箱（读过 / 静音 / 有更新的消息）取消的也标 expired（不再相关） | 0001 |
| `status` | TEXT | NOT NULL · DEFAULT 'pending' · CHECK(status IN ('pending','sent','expired','failed')) | `pending` / `sent` / `expired` / `failed` | 0001 |
| `created_at` | TEXT | NOT NULL | 落库时间；7 天后连同回执清理 | 0001 |
| `attempted_at` | TEXT |  | 最近一次投递尝试时间；回执在其后 15 分钟起查 | 0001 |

索引：
- push_deliveries_outbox (status, created_at)

### `push_delivery_tickets` — 逐设备投递回执

一行 = 这条意图对这台设备的一次外部提交。先占行再调 Expo：重复投递 / 并发消费只有一个能占到；结果不明的那台不重发（宁缺不重）。

聚合：PushDelivery · 主键：(intent_id, device_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `intent_id` | TEXT | PK · FK→push_deliveries.intent_id ON DELETE CASCADE | 所属意图，级联删除 | 0001 |
| `device_id` | TEXT | PK | 目标设备（不设外键：设备被清理后回执仍按意图保留到期） | 0001 |
| `expo_ticket_id` | TEXT |  | Expo 受理后回的 ticket；为空 = 已占行未受理 | 0001 |
| `receipt_status` | TEXT | CHECK(receipt_status IN ('ok','error')) | `ok` / `error`；为空 = 还没查回执 | 0001 |
| `receipt_error` | TEXT |  | 错误原因（如 `DeviceNotRegistered` / `receipt_missing`） | 0001 |
| `checked_at` | TEXT |  | 回执查询 / 判定时间 | 0001 |

### `push_devices` — 推送设备

一台装了 App 的手机（一个 installation）及其 Expo push token。设备本身不属于任何账户——账户关系在 `push_subscriptions` 上，一台手机可替多个账户收推送。

聚合：PushSubscription · 主键：(device_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `device_id` | TEXT | PK | 设备 ID（UUID），服务端生成 | 0001 |
| `installation_id` | TEXT | UQ · NOT NULL | App 安装 ID（客户端生成的 UUID）；重装即新安装 | 0001 |
| `expo_token` | TEXT | UQ · NOT NULL | Expo push token；同一 token 只属于一个安装，换机 / 重装时按规则接管 | 0001 |
| `platform` | TEXT | NOT NULL · CHECK(platform IN ('ios','android')) | `ios` / `android` | 0001 |
| `locale` | TEXT | NOT NULL | 推送文案语言，随 App 同步 | 0001 |
| `disabled_at` | TEXT |  | Expo 判定 `DeviceNotRegistered` 的时间；非空即不再投递、不占容量名额 | 0001 |
| `created_at` | TEXT | NOT NULL | 创建时间 | 0001 |
| `updated_at` | TEXT | NOT NULL | 最近一次换 token / 重开通的时间；晚于发送时间的旧回执不再停用设备 | 0001 |

索引：
- UNIQUE (约束) (expo_token)
- UNIQUE (约束) (installation_id)

### `push_kinds` — 推送种类目录

推送种类的参照表，取代原先写在 `push_subscriptions.kind` / `push_deliveries.kind` 上的 CHECK（SIGLA-1924）。只读种子表：由迁移 INSERT，运行时只读不写。登记 ≠ 可用：`social` / `billing` 已登记但发送逻辑另票接。0006 插入私信两种 `dm`（默认开，App 拿到通知权限即自动开通）/ `dm_request`（默认关）；已读后的跨设备同步不是种类，跟着 dm 订阅走、不落 push_deliveries（SIGLA-2143）。0007 插入群里被 @ / 被回复两种 `group_mention` / `group_reply`（默认开，同 dm 自动开通；真推不推由收件箱按群的通知级别 / 限时静音判，SIGLA-2293）。

聚合：PushKind · 主键：(kind) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `kind` | TEXT | PK | 种类键：`fills` / `bot` / `sign` / `strategy` / `social` / `billing` / `dm` / `dm_request` / `group_mention` / `group_reply` | 0001 |
| `description` | TEXT | NOT NULL | 这种推送是什么、出自哪张票（给人看） | 0001 |
| `created_at` | TEXT | NOT NULL | 登记时间 | 0001 |

### `push_subscriptions` — 推送订阅

设备 × 账户（user_id）× 种类的一条订阅。开通时用 users 会话证明一次归属，之后只认回给设备的管理凭据（库里只存哈希）。撤订写 `revoked_at`，不删行。

聚合：PushSubscription · 主键：(subscription_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `subscription_id` | TEXT | PK | 订阅 ID（UUID），管理接口路径参数 | 0001 |
| `device_id` | TEXT | FK→push_devices.device_id ON DELETE CASCADE · NOT NULL | 所在设备 | 0001 |
| `user_id` | TEXT | NOT NULL | 订阅的账户（USER_DB `users.user_id`，跨库无外键） | 0001 |
| `kind` | TEXT | FK→push_kinds.kind · NOT NULL | 推送种类，外键到 `push_kinds` | 0001 |
| `management_hash` | TEXT | NOT NULL | 管理凭据的 SHA-256；凭据只在开通响应里出现一次 | 0001 |
| `created_at` | TEXT | NOT NULL | 开通时间；fills 不补开通之前的成交 | 0001 |
| `revoked_at` | TEXT |  | 撤订 / 被换发 / 远程退出的时间；非空即失效 | 0001 |
| `login_device_id` | TEXT |  | 开通时的 USER_DB 登录设备 ID，用于判定登录是否仍有效 | 0001 |
| `login_generation` | INTEGER |  | 开通时的登录代次；旧代订阅在重新登录后不会复活 | 0001 |

索引：
- UNIQUE push_subscription_active (device_id, user_id, kind) WHERE revoked_at IS NULL
- push_subscription_user (user_id) WHERE revoked_at IS NULL

触发器：
```sql
CREATE TRIGGER push_account_devices_capacity BEFORE INSERT ON push_subscriptions
WHEN NEW.revoked_at IS NULL
AND NOT EXISTS (SELECT 1 FROM push_subscriptions WHERE revoked_at IS NULL AND user_id=NEW.user_id AND device_id=NEW.device_id)
AND (SELECT COUNT(DISTINCT s.device_id) FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
  WHERE s.revoked_at IS NULL AND d.disabled_at IS NULL AND s.user_id=NEW.user_id)>=10
BEGIN SELECT RAISE(ABORT, 'push account capacity'); END
```
```sql
CREATE TRIGGER push_device_accounts_capacity BEFORE INSERT ON push_subscriptions
WHEN NEW.revoked_at IS NULL
AND NOT EXISTS (SELECT 1 FROM push_subscriptions WHERE revoked_at IS NULL AND device_id=NEW.device_id AND user_id=NEW.user_id)
AND (SELECT COUNT(DISTINCT user_id) FROM push_subscriptions WHERE revoked_at IS NULL AND device_id=NEW.device_id)>=10
BEGIN SELECT RAISE(ABORT, 'push device capacity'); END
```
```sql
CREATE TRIGGER push_fills_capacity BEFORE INSERT ON push_subscriptions
WHEN NEW.revoked_at IS NULL AND NEW.kind='fills'
AND NOT EXISTS (SELECT 1 FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
  WHERE s.revoked_at IS NULL AND d.disabled_at IS NULL AND s.kind='fills' AND s.user_id=NEW.user_id)
AND (SELECT COUNT(DISTINCT s.user_id) FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
  WHERE s.revoked_at IS NULL AND d.disabled_at IS NULL AND s.kind='fills')>=5
BEGIN SELECT RAISE(ABORT, 'push fills capacity'); END
```

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| openSubscription | `push_devices` `push_subscriptions` | batch | `contexts/notifications/src/infrastructure/d1/d1NotificationStore.ts` | 接管失效 token → upsert 设备 → 撤同种旧订阅 → 插新订阅（触发器裁决容量） |
| updateSubscriptionDevice | `push_devices` | batch | `contexts/notifications/src/infrastructure/d1/d1NotificationStore.ts` | 换 token / 同步 locale，只认管理凭据 |
| rotate / revokeSubscription | `push_subscriptions` | single | `contexts/notifications/src/infrastructure/d1/d1NotificationStore.ts` | 换发凭据哈希 / 写 revoked_at |
| revokeUserDeviceNotifications | `push_subscriptions` | single | `contexts/notifications/src/infrastructure/d1/d1NotificationStore.ts` | 远程退出：结束目标安装上该用户的旧代订阅 |
| acceptPushIntent | `push_deliveries` | single | `contexts/notifications/src/infrastructure/d1/d1NotificationStore.ts` | Queue 消费：意图去重落库 |
| deliverPushIntent | `push_delivery_tickets` `push_deliveries` `push_devices` | single | `contexts/notifications/src/infrastructure/d1/d1NotificationStore.ts` | 逐台占行 → 调 Expo → 记 ticket / 错误；DeviceNotRegistered 停用设备；最后改状态 |
| collectPushReceipts | `push_delivery_tickets` `push_devices` | single | `contexts/notifications/src/infrastructure/d1/d1NotificationStore.ts` | cron 查 Expo 回执，DeviceNotRegistered 停用设备 |
| maintainNotifications | `push_deliveries` `push_subscriptions` `push_devices` | batch | `contexts/notifications/src/infrastructure/d1/d1NotificationStore.ts` | cron：补投卡住的意图 + 按保留期清理 |

## 跨库 / 链上引用（无外键）

- `push_subscriptions.user_id` ↔ USER_DB `users.user_id`：不同 D1 库，没有外键；开通时验 users 会话
- `push_deliveries.user_id` ↔ USER_DB `users.user_id`：由 apps/bot / NotificationStream / strategy 投意图时带上
- `push_subscriptions.login_device_id` ↔ USER_DB `user_login_devices`：投递前核对登录代次仍有效

## 保留与清理

- `push_kinds`：永不删除（只读种子表）
- `push_devices`：`disabled_at` 超过 30 天由 cron 删除（级联删其订阅）；token 被接管时删旧行
- `push_subscriptions`：`revoked_at` 超过 7 天由 cron 删除
- `push_deliveries`：`created_at` 超过 7 天由 cron 删除
- `push_delivery_tickets`：随所属意图级联删除

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `push_subscriptions.management_hash` | secret | 凭证派生值，只在服务端比对，任何接口都不返回 |
| `push_devices.expo_token` | secret | 拿到即可向该手机推送；不出服务端 |
| `push_deliveries.payload_json` | internal | 只含模板键与安全参数，设计上不含金融敏感值 |

未列出的字段视为 internal。

## 业务流程

### 🔔 手机开通 Bot 推送，之后收到一条

1. App 带 users 会话开通 `bot`：校验种类在 `push_kinds` 登记过 → 一个 batch 里 upsert `push_devices`、撤同种旧订阅、插 `push_subscriptions`（容量上限由触发器在同一条 INSERT 里裁决）
2. 服务端回一次性管理凭据，库里只存哈希；之后换 token / 撤订都只认它
3. apps/bot 往 Queue 投意图 → 消费者按 `intent_id` 去重写 `push_deliveries`
4. 逐台先占 `push_delivery_tickets` 行再调 Expo，记下 ticket；15 分钟后 cron 查回执（DeviceNotRegistered → 设备写 disabled_at，不再投递）

### ➕ 加一种新推送（如 social）

1. 写一条迁移：`INSERT INTO push_kinds` 登记种类（不再重建订阅 / 投递表（SIGLA-1924））
2. 代码里补 `PUSH_KINDS` 与发送逻辑；两边都有才可开通 / 投递

## 设计要点

- **📚 会增长的枚举用参照表**：0003 / 0004 为加种类各重建了一次订阅与投递表；0005 改成 `push_kinds` 参照表后，加种类只要一条 INSERT。
- **🧮 容量上限放在触发器里**：D1 没有交互式事务，并发开通只能在同一条 INSERT 里原子裁决；应用层的检查只为给出可读的拒绝。
- **🙅 宁缺不重**：每台设备先占回执行再调 Expo；崩溃或结果不明的那台不重发，避免重复推送。

## 关系图

```mermaid
erDiagram
  push_kinds ||--o{ push_deliveries : "kind"
  push_deliveries ||--o{ push_delivery_tickets : "intent_id"
  push_devices ||--o{ push_subscriptions : "device_id"
  push_kinds ||--o{ push_subscriptions : "kind"
  push_kinds ||..o{ push_subscriptions : "种类"
  push_kinds ||..o{ push_deliveries : "种类"
  push_subscriptions ||..o{ push_deliveries : "按 user_id × kind 选目标"
  push_deliveries {
    TEXT intent_id PK
    TEXT user_id
    TEXT kind FK
    TEXT payload_json
    TEXT expires_at
    TEXT status
    TEXT created_at
    TEXT attempted_at
  }
  push_delivery_tickets {
    TEXT intent_id PK
    TEXT device_id PK
    TEXT expo_ticket_id
    TEXT receipt_status
    TEXT receipt_error
    TEXT checked_at
  }
  push_devices {
    TEXT device_id PK
    TEXT installation_id UK
    TEXT expo_token UK
    TEXT platform
    TEXT locale
    TEXT disabled_at
    TEXT created_at
    TEXT updated_at
  }
  push_kinds {
    TEXT kind PK
    TEXT description
    TEXT created_at
  }
  push_subscriptions {
    TEXT subscription_id PK
    TEXT device_id FK
    TEXT user_id
    TEXT kind FK
    TEXT management_hash
    TEXT created_at
    TEXT revoked_at
    TEXT login_device_id
    INTEGER login_generation
  }
```
