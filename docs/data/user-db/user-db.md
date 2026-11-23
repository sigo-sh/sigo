<!-- 生成文件，勿手改。改语义：docs/data/user-db/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build user-db -->
# USER_DB 数据字典

> Sigla 的身份、会话、设备、公开资料与偏好；旧关注实现待迁到 SOCIAL_DB 后删表。
>
> 不存钱：订单 / 仓位 / 资产 / 交易授权的权威都在 Hyperliquid 链上（ADR-0083）；私钥归 wallet，交易授权归 account。

- 引擎：Cloudflare D1（SQLite）；绑定：USER_DB（apps/server/wrangler.jsonc）
- 迁移：`apps/server/migrations/users`（0001_baseline.sql、0002_ops_auth.sql、0003_ops_auth_throttle.sql）
- 迁移指纹：`sha256:e6ec84fb594781da`（语义层已对齐）
- 通用语言：[contexts/users/CONTEXT.md](../../../contexts/users/CONTEXT.md)
- 人读版：[user-db.html](./user-db.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 时间统一存服务端生成的 ISO 字符串 `YYYY-MM-DDTHH:mm:ss.sssZ`（TEXT），字符串比较即时间比较。
- 钱包 / agent 地址一律小写 hex，由 CHECK 强制；EIP-55 大小写只用于展示。
- 外键由 D1 强制执行（本地 SQLite 要显式 `PRAGMA foreign_keys = ON`）。
- D1 没有交互式事务：多步写操作放进一个 `db.batch([...])` 保证原子，再用 `INSERT … SELECT … WHERE` 加条件防并发。
- 「结束」多用时间戳标记（`ended_at` / `revoked_at` / `held_until`），不立即删行；过期数据与超过保留期的已结束会话、退役 refresh 由 cron（每 5 分钟）`maintainUserData` 分批清理。
- testnet 绑 `sigla-users-testnet`；mainnet 刻意未绑库（用户接口回 503）。

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 身份 | 这个人是谁、叫什么 | `user_external_accounts` `user_settings` `username_registry` `users` |
| 登录与会话 | 凭什么相信你 | `login_challenges` `user_login_clock` `user_session_retired_refresh_tokens` `user_sessions` |
| 设备 | 从哪儿登录的、能不能踢掉 | `user_login_devices` |
| 社交与偏好 | 关注了谁、收藏了什么 | `user_favorite_operations` `user_favorites` |
| 运营人员 | 哪位运营做了什么、看了什么 | `operators` `ops_access_log` `ops_audit` `ops_auth_throttle` `ops_credentials` `ops_login_challenges` `ops_otp_codes` `ops_recovery_codes` `ops_sessions` |

## 聚合（DDD）

### User

- 根：`users`；成员表：`users`、`username_registry`、`user_external_accounts`、`user_settings`
- 用户身份与公开资料。用户名是 User 的一部分，但单独成表以支持「保留旧名」。
- 领域对象：
  - `UserProfile / PublicUser` — `contexts/users/src/domain/user.types.ts`：读模型：users ⋈ 当前用户名 + 关注计数
  - `UsernameClaim` — `contexts/users/src/domain/userRepository.ts`：一条当前名或保留名
  - `userRules` — `contexts/users/src/domain/userRules.ts`：用户名 / 昵称 / 头像规则与期限常量

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一个钱包只对应一个用户，不换绑 | db | `users.wallet_address` UNIQUE |
| 钱包地址存小写 0x hex | db | `users.wallet_address` CHECK |
| 每人至多一个当前用户名 | db | 部分唯一索引 `username_one_current_per_user` |
| 当前名与保留旧名共用一个命名空间 | db | `username_registry.username` PK |
| 改名冷却 14 天；旧名保留 30 天 | sql | `claimUsername` batch（userTransactions.ts） |
| 保留词（admin / api / sigla / official / root / support / system）不可注册 | domain | `isReservedUsername`（userRules.ts） |
| 昵称 1–40 个 code point、NFC、无首尾空白与控制字符 | domain | `displayNameViolation`（userRules.ts），库里只兜底长度 |
| 没有用户名的用户没有公开主页 | domain | `publicProfile()` 抛 USER_NOT_FOUND |
| 用户永不删除（没有删除路径，外键多为 RESTRICT） | sql | 全仓无 `DELETE FROM users` |
| 外链 provider 与用户组成唯一键；社交偏好封闭枚举有效 | db | user_external_accounts / user_settings PK、FK、CHECK |
| 已注销用户公开卡片隐藏资料 | domain | publicUserCard |
| 头像只经 replaceAvatar 改：上传写 avatar_kind=upload 与对象 key，移除写 avatar_kind=preset 与 avatar_key=default | sql | d1UserRepository.replaceAvatar |
| 既有资料读不返回墓碑用户；关注列表对端只换「已命名 + 未注销」的资料，关注前双方预检同规则 | sql | d1UserRepository.findUser / findNamedUsers；followParticipants.requireFollowParticipants |

生命周期「用户名」：当前 / 保留中 / 已释放

- 当前 → 保留中：改名（`held_until` = 现在 + 30 天）
- 保留中 → 当前：本人冷却期满后改回旧名
- 保留中 → 已释放：cron 删除 `held_until` ≤ 现在的行

### Login（辅助）

- 根：`login_challenges`；成员表：`login_challenges`、`user_login_clock`
- 钱包签名登录的一次性挑战与全局取号。不是业务实体，只服务于「兑换会话」这一步。
- 领域对象：
  - `LoginChallenge` — `contexts/users/src/domain/user.types.ts`：服务端视角的挑战
  - `siweWalletProof` — `contexts/users/src/infrastructure/auth/siweWalletProof.ts`：SIWE 验签

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 挑战只能用一次（兑换即删） | sql | `exchangeLogin` / `consumeChallenge` 里的条件 DELETE |
| 挑战 5 分钟过期 | domain | `CHALLENGE_TTL_MS`（userRules.ts）+ CHECK `expires_at > created_at` |
| 验签只认服务端保存的原文 | domain | `login_challenges.message` |
| 取号机永远只有一行 | db | `user_login_clock.id` CHECK = 1 |

### Session

- 根：`user_sessions`；成员表：`user_sessions`、`user_session_retired_refresh_tokens`
- 设备会话（门禁卡）。会话失效与交易授权撤销是两条独立的生命周期；agent 是否仍有效以链上为准。
- 领域对象：
  - `VerifiedSession` — `contexts/users/src/domain/user.types.ts`：SessionRpc 验证后给 bot / strategy 的身份
  - `DeviceSession / ComputerSessionGrant` — `contexts/users/src/domain/device-sessions/deviceSession.ts`：设备页一行 / 电脑会话签发参数
  - `computerAgentCapacity` — `contexts/users/src/domain/device-sessions/agentCapacity.ts`：agent 名额预检（下限 3）与默认顶替对象
  - `UserSessionRecord` — `contexts/users/src/domain/userSession.ts`：客户端安全存储里的会话记录（不在库里）：只有 refresh token + 元数据，access 只在 controller 内存

| 不变量 | 保证方 | 位置 |
|---|---|---|
| access / refresh token 原文都不落库，只存 64 位 hex SHA-256 | db | `access_token_hash` / `refresh_token_hash` CHECK + userCredentials.ts |
| access token 1 小时；refresh 每用一次换新，旧 access 立即失效、旧 refresh 不能再用；判定与替换同一条写入，并发刷新最多一次成功 | sql | `rotateRefreshToken`（d1UserRepository.ts，UPDATE … WHERE refresh_token_hash=? RETURNING）+ `ACCESS_TOKEN_TTL_MS`（userRules.ts） |
| 有效会话 = `expires_at > now` 且 `ended_at IS NULL` | sql | 所有会话查询的 WHERE |
| `client` 签发后不可改；web / desktop 只能经扫码配对签发 | sql | 只有 `issueComputer` 写非 mobile 会话 |
| 同名 agent 的新会话签发时，旧会话被结束并标记已顶替 | sql | `issueComputer` batch（deviceSessionRepository.ts） |
| agent 是否仍有效不存库，展示时查链上 `extraAgents` | external | Hyperliquid（ADR-0083） |

生命周期「会话」：有效 / 已结束 / 待撤销 / agent 已撤销 / 已过期

- 有效 → 已结束：登出 / 设备被撤销 / 同安装重新登录
- 已结束 → 待撤销：电脑会话：agent 还挂在链上
- 待撤销 → agent 已撤销：手机撤销后链上确认 missing（`endByAgent`）或被同名顶替
- 有效 → 有效：电脑续期：换 agent，`expires_at` 延 30 天
- 有效 → 有效：mobile 刷新：`expires_at` 顺延到现在 + 90 天（闲置过期）
- 有效 → 已过期：到达 `expires_at`；cron 清理（agent 未撤销的电脑会话再留 180 天）；已结束的会话结束 30 天后由 cron 清理

### LoginDevice

- 根：`user_login_devices`；成员表：`user_login_devices`
- 手机端「用户 × 安装」的登录记录。
- 领域对象：
  - `LoginDevice / LoginInstallation / DeviceRevocation` — `contexts/users/src/domain/devices/loginDevice.types.ts`：状态由 `revoked_at` 派生为 active / revoking

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同一用户同一安装只有一条设备记录 | db | UNIQUE(`user_id`, `installation_id`) |
| 同一安装新登录会结束该安装上的旧会话 | sql | `deviceEnrollmentStatements`（loginDeviceRepository.ts） |
| 旧挑战（`login_order` 更小）不能覆盖较新的设备登记 | sql | `exchangeLogin` / 设备登记里的 NOT EXISTS 条件 |
| 撤销只作用于指定 generation | sql | `revoke(userId, deviceId, generation)` |
| 撤销的设备要等推送撤订确认到该代后才从列表消失（bot 连接改由 server 推送断开，不再看租约，ADR-0310） | sql | 设备列表 PROJECTION |

生命周期「登录设备」：active / revoking / 不再显示

- active → revoking：远程撤销（同时结束该设备全部会话）
- revoking → 不再显示：推送撤订确认到该代
- revoking → active：同一安装重新登录：`revoked_at` 置空、generation +1

### Favorite

- 根：`user_favorites`；成员表：`user_favorites`、`user_favorite_operations`
- 多设备同步的收藏：版本号做 CAS，操作回执做幂等。
- 领域对象：
  - `UserFavorite / FavoriteChange / FavoriteResult` — `contexts/users/src/domain/favorites/favorites.types.ts`：结果分 applied / converged / conflict
  - `favoriteSyncController` — `contexts/users/src/application/favorites/favoriteSyncController.ts`：客户端离线队列与回放

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 只有 `base_version` 等于当前 `version` 时变更才生效（CAS） | sql | `applyFavorite` batch（favoriteRepository.ts） |
| 同一 `operation_id` 只执行一次，重放返回首次回执 | sql | `user_favorite_operations` PK + NOT EXISTS |
| 重放请求与回执内容不一致时报 VALIDATION_ERROR | sql | `applyFavorite` 读回执后比对 |
| 取消收藏不删行 | sql | `selected` 置 0 |
| 收藏交易员的键必须是小写完整 0x 地址（42 字符、仅 0-9a-f） | sql | `user_favorites` 表级 CHECK + 路由 zod refine |

### Operator

- 根：`operators`；成员表：`operators`
- 运营人员目录（ADR-0283 §4）：团队成员身份，不是用户。
- 领域对象：
  - `Operator / OperatorRole` — `contexts/users/src/domain/operators/operator.ts`：三级角色梯子与目录不变量
  - `operatorDirectory 用例` — `contexts/users/src/application/operators/operatorDirectory.ts`：解析调用方、增改运营人员、审计与访问日志

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 邮箱唯一且恒为小写（一个邮箱一个运营人员） | db | `operators.email` UNIQUE + CHECK(email = lower(email))；写入前 `normalizeOperatorEmail`（operatorDirectory.ts） |
| 一个运营账号至多绑一个运营人员 | db | `operators.persona_user_id` UNIQUE |
| 任何时刻至少一个 active 的权限管理员 | sql | `update` 的条件 UPDATE（EXISTS 另一位 active access_admin），审计同批 `changes()=1` 才写（operatorRepository.ts） |
| 不能改自己的角色或状态 | domain | `changeOperator`（operatorDirectory.ts） |
| 只有权限管理员能看目录、增改运营人员 | domain | `requireOperatorRole(actor, 'access_admin')` |
| 运营人员行永不删除 | domain | 目录仓储无删除方法 |

生命周期「运营人员状态」：active / disabled

- active → disabled：权限管理员停用（离职：目录置 disabled；邮箱随之停发信）
- disabled → active：权限管理员重新启用

### OpsAuth（辅助）

- 根：`ops_credentials`；成员表：`ops_credentials`、`ops_recovery_codes`、`ops_login_challenges`、`ops_sessions`、`ops_otp_codes`、`ops_auth_throttle`
- 运营台自建登录的凭据与会话（ADR-0369 §2 / §3 / §5）：邮箱 OTP 第一因子、TOTP 第二因子、恢复码、会话。全部只存 hash 或密文，明文只在生成的那一次响应里出现。
- 领域对象：
  - `Operator（身份锚 operatorId / email）` — `contexts/users/src/domain/operators/operator.ts`：认证失败 / 停用一律 denied；本轮只建表，用例与仓储由 SIG-260 接线

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 单邮箱同时只有一个有效 OTP 码（重新发起覆盖） | db | `ops_otp_codes.email` PK |
| 验证码 / challenge / 恢复码 / 会话 token 只存 hash | db | `code_hash` / `challenge_hash` / `token_hash` 64 位小写 hex CHECK；无明文列 |
| TOTP secret 只存 AES-GCM 密文 | domain | `OPS_CREDENTIAL_KEY` 加解密（SIG-260 接线）；缺密钥 = 认证接口 503 |
| 最多 5 次尝试后作废 | db | `ops_otp_codes.attempts` / `ops_login_challenges.attempts` CHECK 0–5 |
| challenge 单次使用、5 分钟过期；会话 12 小时绝对过期、不滑动 | domain | SIG-260 用例；DB 只约束 expires_at > created_at |
| 一个运营人员最多一条 TOTP 凭据 | db | `ops_credentials.operator_id` PK |
| `otp/start` 单 IP 每 10 分钟最多 5 次，计数跨 isolate 一致 | domain | `consumeOpsOtpStartQuota`（contexts/users/src/application/operators/auth/otpLogin.ts）+ `recordOtpStart` 的 UPSERT…RETURNING |

生命周期「运营台登录」：anonymous / otp_sent / challenge / session

- anonymous → otp_sent：email OTP start（目录无人 / 停用也发同样响应，只是不发信；行按邮箱落 ops_otp_codes）
- otp_sent → challenge：验证码正确 → 删 ops_otp_codes 行、签 ops_login_challenges（5 分钟、单次）
- challenge → session：TOTP 码正确（或恢复码）→ 删 challenge、插 ops_sessions
- session → anonymous：登出 / 到期 / 目录停用

### OpsLog（辅助）

- 根：`ops_audit`；成员表：`ops_audit`、`ops_access_log`
- 运营审计与个人数据访问日志：只追加、只读查询。
- 领域对象：
  - `OpsAuditEntry / OpsAccessEntry` — `contexts/users/src/domain/operators/operator.ts`：只追加的日志条目

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 只追加、不更新 | domain | 仓储只有 appendAudit / appendAccess 与查询 |
| 读个人数据先写访问日志再返回 | domain | `/api/ops/v1/reports/:reportId`（opsModerationRoutes.ts） |

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `login_challenges` — 登录挑战（SIWE）

服务端签发的待签文本，钱包签名后用来兑换会话。5 分钟有效，兑换即删，只能用一次。

聚合：Login · 主键：(challenge_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `challenge_id` | TEXT | PK | 挑战 ID | 0001 |
| `wallet_address` | TEXT | NOT NULL · CHECK(length(wallet_address) = 42 AND substr(wallet_address, 1, 2) = '0x' AND substr(wallet_address, 3) NOT GLOB '*[^0-9a-f]*') | 要登录的钱包 | 0001 |
| `message` | TEXT | NOT NULL | 服务端签发的完整原文；验签只认它，不接受客户端重建 | 0001 |
| `login_order` | INTEGER | NOT NULL · DEFAULT 0 | 从 `user_login_clock` 取的序号，用来判断登录先后 | 0001 |
| `created_at` | TEXT | NOT NULL | 签发时间 | 0001 |
| `expires_at` | TEXT | NOT NULL · CHECK(expires_at > created_at) | 过期时间（+5 分钟） | 0001 |

索引：
- login_challenges_expiry (expires_at)

### `operators` — 运营人员目录

Sigla 团队里有运营权限的人（ADR-0283 §4 / ADR-0369 §1）。身份锚是规范化邮箱：邮箱 OTP 第一因子与对账都按 `email` 查这里；行永不删除，停用 = status='disabled'，审计要一直能解析出是谁。

聚合：Operator · 主键：(operator_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `operator_id` | TEXT | PK | 不透明 ID：运营台登记的人用 ULID（`newUlid()`）；runbook 直写的首个权限管理员用 uuidgen。审计与访问日志的外键、处置人（content_reports.resolved_by）的取值；登录邮箱换了也不变。 | 0001 |
| `email` | TEXT | UQ · NOT NULL · CHECK(length(email) BETWEEN 3 AND 254 AND email = lower(email)) | 规范化邮箱（trim + 小写，CHECK 强制小写，3–254 字符），UNIQUE；登录标识与目录查找键，一个邮箱对应一个运营人员。`addOperator` 写入前归一；换邮箱 = 换登录标识，走目录更新。 | 0001 |
| `display_name` | TEXT | NOT NULL · CHECK(length(display_name) BETWEEN 1 AND 60) | 运营台显示名，1–60 字符。 | 0001 |
| `role` | TEXT | NOT NULL · CHECK(role IN ('reviewer','lead','access_admin')) | 三级运营角色 reviewer < lead < access_admin（包含关系，ADR-0283 §5）。 | 0001 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('active','disabled')) | active 才能过运营台目录门；disabled 当场 403。 | 0001 |
| `persona_user_id` | TEXT | UQ · FK→users.user_id | 绑定的运营账号 userId（ADR-0283 §6），NULL = 未绑；SIGLA-2312 接线前恒 NULL。UNIQUE 保证一个运营账号至多绑一个运营人员。 | 0001 |
| `created_by` | TEXT | FK→operators.operator_id | 登记人 operator_id；首个权限管理员由 runbook 直写，为 NULL。 | 0001 |
| `created_at` | TEXT | NOT NULL | 登记时刻，ISO TEXT。 | 0001 |
| `updated_at` | TEXT | NOT NULL | 最近一次角色 / 状态 / 显示名变更时刻，ISO TEXT。 | 0001 |

索引：
- UNIQUE (约束) (email)
- UNIQUE (约束) (persona_user_id)

### `ops_access_log` — 个人数据访问日志

运营打开含个人数据的材料（举报详情 / 私信内容 / 申诉）各记一行（ADR-0283 §7）；只记谁、看了哪条、何时，不记内容。先留痕再返回数据。

聚合：OpsLog · 主键：(access_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `access_id` | TEXT | PK | ULID。 | 0001 |
| `operator_id` | TEXT | FK→operators.operator_id · NOT NULL | 访问者。 | 0001 |
| `resource_kind` | TEXT | NOT NULL · CHECK(resource_kind IN ('report','appeal','dm_conversation')) | report / appeal / dm_conversation。 | 0001 |
| `resource_id` | TEXT | NOT NULL · CHECK(length(resource_id) BETWEEN 1 AND 128) | 被访问的举报 / 申诉 / 会话 ID。 | 0001 |
| `request_id` | TEXT | NOT NULL | 请求 ID（同 ops_audit）。 | 0001 |
| `created_at` | TEXT | NOT NULL | 访问时刻，ISO TEXT。 | 0001 |

索引：
- ops_access_log_by_operator (operator_id, created_at DESC)
- ops_access_log_by_resource (resource_id, created_at DESC)
- ops_access_log_by_time (created_at DESC)

### `ops_audit` — 运营审计

运营写动作审计（ADR-0283 §7）：运营人员变更、举报处置、社交撤权等落 D1 的动作各一行。群内处置的审计归群 DO，不在这里。所有运营角色只读。

聚合：OpsLog · 主键：(audit_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `audit_id` | TEXT | PK | ULID，翻页时与 created_at 组成 keyset。 | 0001 |
| `operator_id` | TEXT | FK→operators.operator_id · NOT NULL | 做动作的运营人员。 | 0001 |
| `via` | TEXT | NOT NULL · CHECK(via IN ('console','persona')) | console = 运营台（邮箱 OTP + TOTP 会话，ADR-0369）；persona = 运营账号（钱包会话，SIGLA-2312）。 | 0001 |
| `action` | TEXT | NOT NULL · CHECK(length(action) BETWEEN 1 AND 64) | 动作名，如 operator.create / operator.update / report.resolve / social.suspend / social.unsuspend。 | 0001 |
| `target_kind` | TEXT | NOT NULL · CHECK(length(target_kind) BETWEEN 1 AND 32) | 目标类型：operator / report / user … | 0001 |
| `target_id` | TEXT | NOT NULL · CHECK(length(target_id) BETWEEN 1 AND 128) | 目标 ID，按目标查审计的键。 | 0001 |
| `reason` | TEXT | CHECK(reason IS NULL OR length(reason) BETWEEN 1 AND 500) | 处置原因（处置类必填，运营人员变更为 NULL）。 | 0001 |
| `detail_json` | TEXT | NOT NULL · DEFAULT '{}' · CHECK(json_valid(detail_json)) | 动作专属的前后值 JSON 对象（如 {"role":{"from":…,"to":…}}），不放个人数据正文。 | 0001 |
| `request_id` | TEXT | NOT NULL | 请求 ID（`cf-ray`，缺省 ULID），关联 Worker 日志。 | 0001 |
| `created_at` | TEXT | NOT NULL | 写入时刻，ISO TEXT；查询按 (created_at, audit_id) 倒序 keyset 翻页。 | 0001 |

索引：
- ops_audit_by_operator (operator_id, created_at DESC)
- ops_audit_by_target (target_id, created_at DESC)
- ops_audit_by_time (created_at DESC)

### `ops_auth_throttle` — 运营登录发码限流计数

`otp/start` 的单 IP 固定窗口计数（ADR-0369 §8，SIG-263）：每 10 分钟窗口 5 次，计数落 D1 保证跨请求 / 跨 isolate 一致。不配 Cloudflare 边缘 Rate Limiting Rules——Free plan 的 `http_ratelimit` 只有 1 条，已被 webhook 规则占用。

聚合：OpsAuth · 主键：(bucket) · 引入：0003

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `bucket` | TEXT | PK · CHECK(length(bucket) = 64 AND bucket NOT GLOB '*[^0-9a-f]*') | IP 的 SHA-256（`sha256("ops-otp-start:ip:<IP>")`，64 位小写 hex）；不存明文 IP，每 IP 一行。 | 0003 |
| `window_start` | TEXT | NOT NULL | 窗口起点（10 分钟对齐，ISO TEXT）；同一 bucket 换窗时 `hits` 归 1。 | 0003 |
| `hits` | INTEGER | NOT NULL · CHECK(hits >= 0) | 本窗口内累计次数（含被拒的那一发）；`> 5` 即拒绝。 | 0003 |

索引：
- ops_auth_throttle_by_window (window_start)

### `ops_credentials` — 运营第二因子凭据

运营人员的 TOTP 秘密（ADR-0369 §2 / §5）：一人一行，secret 用 AES-GCM 加密后落库，密钥在 Worker secret `OPS_CREDENTIAL_KEY`（未配置 = 认证接口 503，fail closed）。注册完成前 confirmed_at 为 NULL，不能用于登录；重注册覆盖同一行。

聚合：OpsAuth · 主键：(operator_id) · 引入：0002

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `operator_id` | TEXT | PK · FK→operators.operator_id ON DELETE CASCADE | 凭据所属运营人员（PK，一人最多一条）。 | 0002 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('totp')) | 第二因子类型，当前只有 totp；加 passkey 等再扩枚举。 | 0002 |
| `secret_ciphertext` | TEXT | NOT NULL · CHECK(length(secret_ciphertext) BETWEEN 1 AND 1024) | AES-GCM 密文（base64，含 iv / tag）；明文 secret 永不入库、不出服务端。 | 0002 |
| `confirmed_at` | TEXT |  | 首次用 TOTP 码验证通过的确认时刻；NULL = 注册未完成（只发了 secret，没验过码）。 | 0002 |
| `created_at` | TEXT | NOT NULL | 注册发起时刻，ISO TEXT；重注册时整行替换。 | 0002 |

### `ops_login_challenges` — 运营二因子 challenge

第一因子（邮箱 OTP）通过后签发的一次性 challenge（ADR-0369 §2）：5 分钟、单次使用，只放响应体不进 cookie；凭它 + TOTP 码完成登录。只存 SHA-256，验证成功或超次即删行。

聚合：OpsAuth · 主键：(challenge_id) · 引入：0002

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `challenge_id` | TEXT | PK | ULID。 | 0002 |
| `operator_id` | TEXT | FK→operators.operator_id ON DELETE CASCADE · NOT NULL | challenge 所属运营人员；登录成功时据它建 ops_sessions。 | 0002 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('totp')) | 要完成的第二因子，当前只有 totp。 | 0002 |
| `challenge_hash` | TEXT | UQ · NOT NULL · CHECK(length(challenge_hash) = 64 AND challenge_hash NOT GLOB '*[^0-9a-f]*') | challenge token 的 SHA-256（64 位小写 hex），UNIQUE；凭它反查，DB 不存明文。 | 0002 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(attempts BETWEEN 0 AND 5) | 已尝试次数（0–5）；到上限即作废并删行，防在线爆破。 | 0002 |
| `expires_at` | TEXT | NOT NULL · CHECK(expires_at > created_at) | 过期时刻（签发 + 5 分钟），过期即作废。 | 0002 |
| `created_at` | TEXT | NOT NULL | 签发时刻，ISO TEXT。 | 0002 |

索引：
- UNIQUE (约束) (challenge_hash)
- ops_login_challenges_by_expiry (expires_at)
- ops_login_challenges_by_operator (operator_id)

### `ops_otp_codes` — 运营邮箱验证码

第一因子 6 位邮箱验证码（ADR-0369 §2）：单邮箱同时只有一个有效码，重新发起即覆盖；10 分钟过期，最多 5 次尝试。只存码的 hash。不存邮箱在目录里是否存在——防枚举靠「响应恒定」而不是少写行。

聚合：OpsAuth · 主键：(email) · 引入：0002

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `email` | TEXT | PK · CHECK(length(email) BETWEEN 3 AND 254 AND email = lower(email)) | 规范化邮箱（PK）；与 operators.email 是查找关系而非外键（目录里没有也要能落 challenge 的等价响应，见 ADR-0369 §2）。 | 0002 |
| `code_hash` | TEXT | NOT NULL · CHECK(length(code_hash) = 64 AND code_hash NOT GLOB '*[^0-9a-f]*') | 6 位码的 SHA-256（64 位小写 hex）；DB 不存明文，比对只算 hash。 | 0002 |
| `attempts` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(attempts BETWEEN 0 AND 5) | 已尝试次数（0–5）；到上限即删行，需重新发起。 | 0002 |
| `expires_at` | TEXT | NOT NULL · CHECK(expires_at > created_at) | 过期时刻（签发 + 10 分钟）。 | 0002 |
| `created_at` | TEXT | NOT NULL | 签发时刻，ISO TEXT；重新发起覆盖同一邮箱的行。 | 0002 |

索引：
- ops_otp_codes_by_expiry (expires_at)

### `ops_recovery_codes` — 运营恢复码

注册 TOTP 时一次性下发的 8 个恢复码（ADR-0369 §6）：只存 hash、只展示一次，用一条少一条；唯一 access_admin 丢设备时用它进门。用掉置 used_at 不删行（审计 / 对账要能对上）。

聚合：OpsAuth · 主键：(code_hash) · 引入：0002

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `code_hash` | TEXT | PK · CHECK(length(code_hash) = 64 AND code_hash NOT GLOB '*[^0-9a-f]*') | 恢复码的 SHA-256（64 位小写 hex），PK；DB 不存明文。 | 0002 |
| `operator_id` | TEXT | FK→operators.operator_id ON DELETE CASCADE · NOT NULL | 恢复码所属运营人员。 | 0002 |
| `created_at` | TEXT | NOT NULL | 下发时刻，ISO TEXT；一批 8 条同一时刻。 | 0002 |
| `used_at` | TEXT |  | 使用时刻；NULL = 未用。部分索引只扫未用的。 | 0002 |

索引：
- ops_recovery_codes_unused (operator_id) WHERE used_at IS NULL

### `ops_sessions` — 运营台会话

运营台登录后的会话（ADR-0369 §3）：43 位不透明 token 的 SHA-256，cookie `__Host-sigla_ops`；12 小时绝对过期、不滑动续期，登出即删行。origin 每请求按 token hash 查这里，再查运营人员目录。

聚合：OpsAuth · 主键：(token_hash) · 引入：0002

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `token_hash` | TEXT | PK · CHECK(length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*') | 会话 token 的 SHA-256（64 位小写 hex），PK；DB 不存明文 token。 | 0002 |
| `operator_id` | TEXT | FK→operators.operator_id ON DELETE CASCADE · NOT NULL | 会话属于谁；每请求据此查目录判 active。 | 0002 |
| `created_at` | TEXT | NOT NULL | 登录成功时刻，ISO TEXT。 | 0002 |
| `expires_at` | TEXT | NOT NULL · CHECK(expires_at > created_at) | 绝对过期时刻（创建 + 12 小时）。 | 0002 |
| `user_agent` | TEXT | CHECK(user_agent IS NULL OR length(user_agent) <= 512) | 登录时的 UA（≤512），只做设备/异常排查，不参与鉴权。 | 0002 |
| `totp_verified_at` | TEXT |  | 这段会话完成第二因子的时刻（TOTP 登录 / 恢复码 / TOTP 注册确认）；NULL = 单因子会话（未注册 TOTP 的首次登录），只能打 `/auth/*`，业务 API 由 opsAccess 403 `TOTP_ENROLLMENT_REQUIRED`。 | 0002 |

索引：
- ops_sessions_by_expiry (expires_at)
- ops_sessions_by_operator (operator_id)

### `user_external_accounts` — 外链账号

每用户每 provider 一行，验证归属与写接口归后续用例。

聚合：User · 主键：(user_id, provider) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK · FK→users.user_id | 资料所属用户，挂 users 外键。 | 0001 |
| `provider` | TEXT | PK · CHECK(provider IN ('x','telegram','discord','website')) | x / telegram / discord / website。 | 0001 |
| `handle` | TEXT | NOT NULL · CHECK(length(handle) BETWEEN 1 AND 100) | 该服务上的账号或网站地址，不存密码。 | 0001 |
| `verified_at` | TEXT |  | 归属验证时刻；NULL 表示未验证。 | 0001 |
| `created_at` | TEXT | NOT NULL | 创建时间，ISO TEXT。 | 0001 |

### `user_favorite_operations` — 收藏操作回执

每个客户端操作一条回执，保证幂等：同一 `operation_id` 重放直接返回第一次的结果。

聚合：Favorite · 主键：(user_id, operation_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK · FK→users.user_id | 用户 | 0001 |
| `operation_id` | TEXT | PK | 客户端生成的操作 ID | 0001 |
| `network` | TEXT | NOT NULL | 请求的网络 | 0001 |
| `market_type` | TEXT | NOT NULL | 请求的市场类型 | 0001 |
| `market_key` | TEXT | NOT NULL | 请求的市场 | 0001 |
| `base_version` | INTEGER | NOT NULL | 客户端以为的当前版本 | 0001 |
| `requested_selected` | INTEGER | NOT NULL | 客户端想要的状态 | 0001 |
| `selected` | INTEGER | NOT NULL | 操作后的实际状态 | 0001 |
| `version` | INTEGER | NOT NULL | 操作后的实际版本 | 0001 |
| `cas_applied` | INTEGER | NOT NULL | 1 = applied；0 时按 selected 判 converged / conflict | 0001 |
| `created_at` | TEXT | NOT NULL | 操作时间 | 0001 |

### `user_favorites` — 收藏市场与交易员

按网络 × 收藏类型 × 键逐项收藏（市场三类 + 收藏交易员），多设备同步。交易员收藏的键是小写完整 0x 地址，对方不可见。取消收藏只把 `selected` 置 0，行保留，旧设备上线才能识别已发生的更新。

聚合：Favorite · 主键：(user_id, network, market_type, market_key) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK · FK→users.user_id | 用户 | 0001 |
| `network` | TEXT | PK · CHECK(network IN ('mainnet','testnet')) | 网络 | 0001 |
| `market_type` | TEXT | PK · CHECK(market_type IN ('perps','spot','outcome','trader')) | 市场类型；`trader` = 收藏交易员（ADR-0251） | 0001 |
| `market_key` | TEXT | PK · CHECK(length(market_key) BETWEEN 1 AND 128) | 市场标识（如 coin）；`trader` 时是小写完整 0x 地址 | 0001 |
| `selected` | INTEGER | NOT NULL · CHECK(selected IN (0,1)) | 是否收藏；取消 = 0 | 0001 |
| `version` | INTEGER | NOT NULL · CHECK(version > 0) | 乐观锁版本，每次生效变更 +1 | 0001 |
| `last_operation_id` | TEXT | NOT NULL | 最后一次生效的操作 ID | 0001 |

表级 CHECK：`market_type <> 'trader' OR ( length(market_key) = 42 AND substr(market_key, 1, 2) = '0x' AND substr(market_key, 3) NOT GLOB '*[^0-9a-f]*' )`

### `user_login_clock` — 登录取号机（单行）

全局单行计数器。每签发一个挑战 +1，给 `login_order` 提供单调序号。

聚合：Login · 主键：(id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id=1) | 固定为 1 | 0001 |
| `ordinal` | INTEGER | NOT NULL | 当前序号，初始 0 | 0001 |

种子行：`[{"id":1,"ordinal":0}]`

### `user_login_devices` — 手机登录设备

「某用户在某次 App 安装中的登录」，不是物理手机，也不是硬件身份。`generation` 是代际号，撤销只作用于指定那一代。

聚合：LoginDevice · 主键：(device_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `device_id` | TEXT | PK | 设备记录 ID | 0001 |
| `user_id` | TEXT | FK→users.user_id ON DELETE CASCADE · NOT NULL | 所属用户（用户删除时级联删） | 0001 |
| `installation_id` | TEXT | NOT NULL | App 安装 ID | 0001 |
| `name` | TEXT | NOT NULL | 设备名 | 0001 |
| `platform` | TEXT | NOT NULL | ios / android（只由应用层约束，库里无 CHECK） | 0001 |
| `system` | TEXT | NOT NULL | 系统版本 | 0001 |
| `generation` | INTEGER | NOT NULL · DEFAULT 1 | 代际号：同一安装每次新登录 +1 | 0001 |
| `created_at` | TEXT | NOT NULL | 首次登记 | 0001 |
| `last_seen_at` | TEXT | NOT NULL | 最近活跃（按分钟节流写） | 0001 |
| `revoked_at` | TEXT |  | 被远程撤销的时刻；同安装重新登录时置回 NULL | 0001 |
| `notifications_revoked_generation` | INTEGER |  | 推送端已确认撤销到哪一代 | 0001 |
| `revoked_through_generation` | INTEGER | NOT NULL · DEFAULT 0 | 这一代及更早的登录全部作废 | 0001 |
| `login_order` | INTEGER | NOT NULL · DEFAULT 0 | 最近一次登记时的登录序号 | 0001 |

索引：
- UNIQUE (约束) (user_id, installation_id)

### `user_session_retired_refresh_tokens` — 退役的 refresh token

比「上一个」更早被换掉的 refresh token，以及 60 秒宽限里被作废、客户端没收到的那一枚。任何一枚再出现都判被盗、整条会话结束（ADR-0249 §2）。只存摘要。

聚合：Session · 主键：(refresh_token_hash) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `refresh_token_hash` | TEXT | PK · CHECK(length(refresh_token_hash) = 64 AND refresh_token_hash NOT GLOB '*[^0-9a-f]*') | 退役 refresh token 的 SHA-256；主键，按它查所属会话 | 0001 |
| `session_id` | TEXT | FK→user_sessions.session_id ON DELETE CASCADE · NOT NULL | 所属会话；外键 ON DELETE CASCADE，会话行被清理时一并删除 | 0001 |
| `retired_at` | TEXT | NOT NULL | 退役时刻 | 0001 |

索引：
- user_session_retired_refresh_tokens_session (session_id)

### `user_sessions` — 会话 / 设备会话

一台设备一条会话（门禁卡）。手机经钱包签名登录；网页 / 桌面只能经手机扫码配对签发，并带一把自己的 HL named agent。会话结束只记 `ended_at`，行留着供「待撤销」展示。

聚合：Session · 主键：(session_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `session_id` | TEXT | PK | 主键；对外暴露的会话引用（token 不外露）。bot 建连 / 每条消息兜底复验、server 推 bot 断连都按它（ADR-0310） | 0001 |
| `access_token_hash` | TEXT | UQ · NOT NULL · CHECK(length(access_token_hash) = 64 AND access_token_hash NOT GLOB '*[^0-9a-f]*') | 当前 access token（32 字节随机数，寿命 1 小时）的 SHA-256；原文不落库。非空唯一，所有需要鉴权的接口与 Bot 会话 RPC 按它查（ADR-0249） | 0001 |
| `access_expires_at` | TEXT | NOT NULL | 当前 access token 到期时刻；签发 / 刷新时为 +1 小时、不超过 `expires_at`。过渡形态（SIGLA-2067 收口）：电脑会话 = 会话到期，续期一并延长 | 0001 |
| `refresh_token_hash` | TEXT | UQ · NOT NULL · CHECK(length(refresh_token_hash) = 64 AND refresh_token_hash NOT GLOB '*[^0-9a-f]*') | 当前 refresh token 的 SHA-256；非空唯一。只有 `/auth/refresh` 认它，每用一次换一个新的 | 0001 |
| `previous_refresh_token_hash` | TEXT | CHECK(previous_refresh_token_hash IS NULL OR (length(previous_refresh_token_hash) = 64 AND previous_refresh_token_hash NOT GLOB '*[^0-9a-f]*')) | 最近一次被换掉的 refresh token 的 SHA-256；NULL = 从未刷新过。它在换掉后 60 秒内再出现 = 网络重试（再签一对），之后再出现 = 判被盗（ADR-0249 §2） | 0001 |
| `refresh_rotated_at` | TEXT |  | 上一次刷新轮换的时刻（宽限窗口的起点；宽限内再签不改它）；NULL = 从未刷新过 | 0001 |
| `user_id` | TEXT | FK→users.user_id ON DELETE RESTRICT · NOT NULL | 会话所属用户 | 0001 |
| `device_id` | TEXT | FK→user_login_devices.device_id | 手机会话所在的登录设备；电脑会话为 NULL | 0001 |
| `login_order` | INTEGER | NOT NULL · DEFAULT 0 | 来自挑战的登录序号 | 0001 |
| `client` | TEXT | NOT NULL · DEFAULT 'mobile' · CHECK(client IN ('mobile','web','desktop')) | 签发端，签发后不可改 | 0001 |
| `device_label` | TEXT | CHECK(device_label IS NULL OR length(device_label) BETWEEN 1 AND 80) | 设备名（展示用） | 0001 |
| `ua` | TEXT | CHECK(ua IS NULL OR length(ua) <= 512) | User-Agent（只给本人设备页看） | 0001 |
| `ip_geo` | TEXT | CHECK(ip_geo IS NULL OR length(ip_geo) <= 120) | IP 粗略地理位置（只给本人设备页看） | 0001 |
| `agent_address` | TEXT | CHECK(agent_address IS NULL OR (length(agent_address) = 42 AND substr(agent_address, 1, 2) = '0x' AND substr(agent_address, 3) NOT GLOB '*[^0-9a-f]*')) | 电脑设备 agent 的地址；续期会换 | 0001 |
| `agent_name` | TEXT | CHECK(agent_name IS NULL OR length(agent_name) BETWEEN 1 AND 16) | HL named agent 名 `sigla-xxxxxx`；顶号时沿用旧名 | 0001 |
| `created_at` | TEXT | NOT NULL | 签发时间 | 0001 |
| `expires_at` | TEXT | NOT NULL · CHECK(expires_at > created_at) | 会话到期时间（不是 access token 的）；mobile 闲置过期：登录与每次刷新（含宽限内再签）都设为现在 + 90 天，无绝对上限（SIGLA-2066）；电脑会话 = 设备 agent 有效期，刷新不动，只由续期延长 | 0001 |
| `last_seen_at` | TEXT |  | 最近活跃（按分钟节流写） | 0001 |
| `ended_at` | TEXT |  | 已登出 / 被结束的时刻；非空即失效 | 0001 |
| `agent_revoked_at` | TEXT |  | agent 已确认从链上撤掉或被同名顶替；为空且已结束 = 待撤销 | 0001 |
| `end_reason` | TEXT | CHECK(end_reason IS NULL OR end_reason IN ('signed_out','revoked','compromised')) | 结束原因：`signed_out` 本人退出（当前 / 全部）、`revoked` 设备管理 / 电脑会话 / agent 撤销或顶替、`compromised` refresh 重用判被盗；与 `ended_at` 同时写，迁移 0003 之前结束的行为 NULL | 0001 |

索引：
- UNIQUE (约束) (access_token_hash)
- UNIQUE (约束) (refresh_token_hash)
- user_sessions_agent_slots (user_id, agent_name, expires_at) WHERE agent_name IS NOT NULL AND agent_revoked_at IS NULL
- user_sessions_device (device_id)
- user_sessions_expiry (expires_at)
- user_sessions_owner (user_id)
- user_sessions_previous_refresh (previous_refresh_token_hash) WHERE previous_refresh_token_hash IS NOT NULL

### `user_settings` — 隐私偏好

每用户一行；没行 = 所有默认值。私信策略 / 群邀请策略已迁到 SOCIAL_DB 的 social_settings（SIGLA-2133），这里只剩交易表现与可发现开关。

聚合：User · 主键：(user_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK · FK→users.user_id | 偏好所属用户，挂 users 外键。 | 0001 |
| `show_trading_stats` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(show_trading_stats IN (0,1)) | 「公开交易表现」开关（ADR-0247），默认 1，无行 = 默认。关闭时公开资料接口不返回钱包地址（server 把关）；只控制展示许可，不建立金融权威源。 | 0001 |
| `discoverable` | INTEGER | NOT NULL · DEFAULT 1 · CHECK(discoverable IN (0,1)) | 「可被发现」开关（ADR-0251），默认 1，无行 = 默认。0 时搜索与推荐整行过滤；链接与关注列表进入不受影响。 | 0001 |
| `updated_at` | TEXT | NOT NULL | 最近修改时刻，ISO TEXT。 | 0001 |

### `username_registry` — 用户名登记簿

当前用户名和保留中的旧名共用一个命名空间：`held_until IS NULL` 是当前名，有值是改名后保留到该时刻的旧名。

聚合：User · 主键：(username) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `username` | TEXT | PK · CHECK(length(username) BETWEEN 3 AND 20 AND username NOT GLOB '*[^a-z0-9]*') | 用户名（存小写） | 0001 |
| `user_id` | TEXT | FK→users.user_id ON DELETE RESTRICT · NOT NULL | 占用者 | 0001 |
| `acquired_at` | TEXT | NOT NULL | 取得时间；满 14 天才能再改名 | 0001 |
| `held_until` | TEXT | CHECK(held_until IS NULL OR held_until > acquired_at) | NULL = 当前名；有值 = 旧名保留到此时（改名时设为 +30 天） | 0001 |

索引：
- UNIQUE username_one_current_per_user (user_id) WHERE held_until IS NULL
- username_registry_expiry (held_until) WHERE held_until IS NOT NULL

### `users` — 用户本体

一个钱包对应一个 Sigla 用户，ID 永久不变，不换绑、不合并。用户名不在这张表里（见 `username_registry`），避免两个「当前用户名」权威源。

聚合：User · 主键：(user_id) · 引入：0001

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `user_id` | TEXT | PK | 稳定用户 ID（UUID），永不变；也是 Bot / Strategy 所有者 DO 的名字 | 0001 |
| `wallet_address` | TEXT | UQ · NOT NULL · CHECK(length(wallet_address) = 42 AND substr(wallet_address, 1, 2) = '0x' AND substr(wallet_address, 3) NOT GLOB '*[^0-9a-f]*') | 登录钱包（小写）；一钱包一用户 | 0001 |
| `display_name` | TEXT | CHECK(display_name IS NULL OR length(display_name) BETWEEN 1 AND 40) | 公开昵称，可空、可重复；应用层另校验 NFC 与控制字符 | 0001 |
| `bio` | TEXT | CHECK(bio IS NULL OR length(bio) BETWEEN 1 AND 160) | 可选个人简介（trim 后 1–160 个 code point），NULL = 未填；空串 / 纯空白由 domain normalizeBio 归一为 NULL，经 updateProfile 写入，公开主页读接口返回。 | 0001 |
| `avatar_kind` | TEXT | NOT NULL · DEFAULT 'preset' · CHECK(avatar_kind IN ('preset','upload')) | preset = 默认头像；upload = R2 对象。对客户端不暴露这两列，由 userAvatarOf 派生 avatar 联合（preset 只有 default；upload 的 url 由 server 按 MEDIA_PUBLIC_ORIGIN 拼）。无 avatarId（SIGLA-1935）。 | 0001 |
| `avatar_key` | TEXT | NOT NULL · DEFAULT 'default' · CHECK(length(avatar_key) BETWEEN 1 AND 256) | preset 时恒为 default；upload 时为 R2 key avatars/<userId>/<随机>.<jpg\|png\|webp>。换头像先写新对象，再 UPDATE 本列，成功后删旧对象。 | 0001 |
| `badge` | TEXT | NOT NULL · DEFAULT 'none' · CHECK(badge IN ('none','verified','official')) | none / verified / official，首版运维直写。 | 0001 |
| `deactivated_at` | TEXT |  | 注销墓碑，NULL 表示未注销；公开卡片屏蔽可识别资料。跨存储编排归 SIGLA-1925。 | 0001 |
| `created_at` | TEXT | NOT NULL | 创建时间 | 0001 |
| `updated_at` | TEXT | NOT NULL | 资料最近更新时间 | 0001 |

索引：
- UNIQUE (约束) (wallet_address)

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| saveChallenge | `user_login_clock` `login_challenges` | batch | `contexts/users/src/infrastructure/d1/d1UserRepository.ts` | 取号 +1 后插入挑战 |
| exchangeLogin | `users` `user_sessions` `login_challenges` `user_login_devices` | batch | `contexts/users/src/infrastructure/d1/userTransactions.ts` | 建 / 复用用户 → 发会话 → 删挑战 → 登记设备 |
| findSession / findSessionIdentity | `user_sessions` `user_login_devices` | batch | `contexts/users/src/infrastructure/d1/d1UserRepository.ts` | 顺带写 `last_seen_at`，1 分钟节流 |
| revokeSession / revokeSessions | `user_sessions` | single | `contexts/users/src/infrastructure/d1/d1UserRepository.ts` | 写 `ended_at` + `end_reason='signed_out'` |
| rotateRefreshToken | `user_sessions` `user_session_retired_refresh_tokens` | batch | `contexts/users/src/infrastructure/d1/refreshRotation.ts` | `/auth/refresh`：一个 batch 里按「被盗 → 宽限 → 轮换」判定。被盗 = 结束会话、`end_reason='compromised'`；宽限 = 把没送达的当前 refresh 退役、再签一对；轮换 = 原「上一个」退役、当前降为「上一个」、写 refresh_rotated_at / last_seen_at |
| updateProfile | `users` `user_settings` | batch | `contexts/users/src/infrastructure/d1/d1UserRepository.ts` | 昵称 / 简介（users）；传 showTradingStats / discoverable 时同 batch upsert user_settings，只更新本次传了的列（首次写才落行，ADR-0247 / ADR-0251）。头像只经 replaceAvatar 改。 |
| replaceAvatar | `users` | single | `contexts/users/src/infrastructure/d1/d1UserRepository.ts` | POST/DELETE /me/avatar。先读旧行，再 UPDATE avatar_kind / avatar_key / updated_at：uploadKey 为 null 时写成 preset/default。R2 对象的写入与删除不在本库；库写失败时调用方删掉刚写的新对象，避免库指向不存在的对象。 |
| claimUsername | `username_registry` | batch | `contexts/users/src/infrastructure/d1/userTransactions.ts` | 回收旧名 → 当前名转保留 → 插入新名 |
| enroll（登记设备） | `user_login_devices` `user_sessions` | batch | `contexts/users/src/infrastructure/d1/devices/loginDeviceRepository.ts` | 已有会话补登记设备 |
| revoke（撤销设备） | `user_login_devices` `user_sessions` | batch | `contexts/users/src/infrastructure/d1/devices/loginDeviceRepository.ts` | 标记撤销并结束该设备全部会话；RETURNING 被结束的 session_id，供 server 推 bot 断连（ADR-0310） |
| acknowledgeNotifications | `user_login_devices` | single | `contexts/users/src/infrastructure/d1/devices/loginDeviceRepository.ts` | 推送端确认撤销到某一代 |
| issueComputer | `user_sessions` | batch | `contexts/users/src/infrastructure/d1/sessions/deviceSessionRepository.ts` | 插入电脑会话 + 顶掉同名旧会话 |
| renewComputer / end / endByAgent | `user_sessions` | single | `contexts/users/src/infrastructure/d1/sessions/deviceSessionRepository.ts` | 续期（过渡形态同步延 access_expires_at）/ 登出 / 链上确认撤销 |
| consumeChallenge | `login_challenges` | single | `contexts/users/src/infrastructure/d1/sessions/deviceSessionRepository.ts` | 扫码配对路径一次性消费挑战 |
| applyFavorite | `user_favorites` `user_favorite_operations` | batch | `contexts/users/src/infrastructure/d1/favorites/favoriteRepository.ts` | 插入或 CAS 更新 + 写回执 |
| maintainUserData（cron 每 5 分钟） | `login_challenges` `user_sessions` `user_session_retired_refresh_tokens` `username_registry` | batch | `contexts/users/src/infrastructure/d1/userMaintenance.ts` | 每类每批最多删 500 行 |
| create | `operators` `ops_audit` | batch | `contexts/users/src/infrastructure/d1/operators/operatorRepository.ts` | 登记运营人员 + 审计同批 |
| update | `operators` `ops_audit` | batch | `contexts/users/src/infrastructure/d1/operators/operatorRepository.ts` | 条件 UPDATE（守最后一位权限管理员）+ 审计 changes()=1 才写 |
| appendAudit | `ops_audit` | single | `contexts/users/src/infrastructure/d1/operators/operatorRepository.ts` | 举报处置、社交撤权等动作的审计 |
| appendAccess | `ops_access_log` | single | `contexts/users/src/infrastructure/d1/operators/operatorRepository.ts` | 打开举报详情时先写再返回数据 |
| saveOtp / consumeOtp / recordOtpFailure / deleteOtp | `ops_otp_codes` | batch | `contexts/users/src/infrastructure/d1/operators/opsAuthRepository.ts` | 发码覆盖同邮箱旧码；consume 用 DELETE…changes()=1 原子消费；失败到 5 次自动删行 |
| createChallenge / recordChallengeFailure / deleteChallenge | `ops_login_challenges` | batch | `contexts/users/src/infrastructure/d1/operators/opsAuthRepository.ts` | 只存 challenge hash；登录成功 / 过期即删，失败到 5 次自动删行 |
| createSession / deleteSession / markSessionTotpVerified | `ops_sessions` | single | `contexts/users/src/infrastructure/d1/operators/opsAuthRepository.ts` | 登录成功插会话（单因子 `totp_verified_at` 为 NULL）；登出删行；TOTP 注册确认补记第二因子时刻，不重签 cookie |
| saveCredential / confirmCredential | `ops_credentials` | single | `contexts/users/src/infrastructure/d1/operators/opsAuthRepository.ts` | 注册发起整行替换（`confirmed_at` 回 NULL）；确认只在仍未确认时置位 |
| replaceRecoveryCodes / consumeRecoveryCode | `ops_recovery_codes` | batch | `contexts/users/src/infrastructure/d1/operators/opsAuthRepository.ts` | 确认注册时覆盖未用批次；登录用 UPDATE…changes()=1 原子消耗一条 |
| resetTotp（重置他人 TOTP） | `ops_credentials` `ops_recovery_codes` `ops_sessions` `ops_audit` | batch | `contexts/users/src/infrastructure/d1/operators/opsAuthRepository.ts` | 删凭据 + 作废未用恢复码 + 吊销该运营人员全部会话 + 写 ops_totp_reset，同一批 |
| recordOtpStart | `ops_auth_throttle` | batch | `contexts/users/src/infrastructure/d1/operators/opsAuthRepository.ts` | UPSERT 累加本窗口计数并 RETURNING hits，同批删 24 小时前的旧窗口行；拿不到计数按超限处理（fail closed） |

## 跨库 / 链上引用（无外键）

- `users.avatar_key` ↔ USER_MEDIA R2 key `avatars/<userId>/<随机>.<jpg|png|webp>`：仅 avatar_kind=upload 时指向对象；preset 的 default 不对应对象。公开 URL 由 server 拼，不入库（SIGLA-1935）。
- `users.user_id` ↔ NOTIFICATION_DB `push_subscriptions.user_id` / `push_deliveries.user_id`：不同 D1 库，没有外键
- `users.user_id` ↔ apps/bot `BotOwner` DO 名（`getByName(userId)`）与 `owner.user_id`：每用户一个 DO
- `users.user_id` ↔ apps/strategy `StrategyOwner` DO 名：每用户一个 DO
- `user_login_devices.device_id` ↔ NOTIFICATION_DB `push_subscriptions.login_device_id`（+ `login_generation`）：撤销设备时据此撤推送
- `user_sessions.session_id` ↔ apps/server `PhoneSignInbox` / `PairingSession` DO：待签请求绑定发起会话；会话结束会作废它的待签请求
- `users.wallet_address` ↔ Hyperliquid Master Wallet：链上公开地址
- `user_sessions.agent_address` ↔ Hyperliquid `extraAgents`：agent 是否有效以链上为准
- `ops_audit.target_id` ↔ SOCIAL_DB `content_reports.report_id`（target_kind=report）或 users.user_id（target_kind=user）：按 target_kind 解释，无外键。
- `operators.operator_id` ↔ SOCIAL_DB `content_reports.resolved_by`：运营台处置举报时写入 operatorId（SIGLA-2310）。
- `users.user_id` ↔ SOCIAL_DB `user_follows.follower_id|followee_id` / `user_social_counters.user_id`：关注图与关注计数在 SOCIAL_DB（SIGLA-1933），不同 D1 库，无外键；资料读面经 FollowCountSource 批量取计数。

## 保留与清理

- `users`：永不删除
- `username_registry`：保留名到 `held_until` 后由 cron 删除；当前名不删
- `login_challenges`：兑换即删；过期的由 cron 删除
- `user_login_clock`：单行，永不删除
- `user_sessions`：结束后留 30 天（期间它的 refresh 再出现仍能回报结束原因，ADR-0249 §2）再由 cron 删除；过期后由 cron 删除；agent 未撤销的电脑会话都再留到会话到期后 180 天（HL `valid_until` 上限，期间仍可被顶替）
- `user_session_retired_refresh_tokens`：退役后留 30 天由 cron 删除（更早退役的再出现按 `SESSION_INVALID` 处理、不判被盗，ADR-0249 §2）；所属会话行被 cron 删除时外键级联删除
- `user_login_devices`：不删除；随用户级联（用户不删）
- `user_favorites`：不删除（取消 = `selected` 置 0）
- `user_favorite_operations`：不清理（当前无过期策略）
- `user_external_accounts`：随用户资料保留；注销跨存储清理归 SIGLA-1925，本票只建立 schema。
- `user_settings`：随用户资料保留；注销跨存储清理归 SIGLA-1925，本票只建立 schema。
- `operators`：永不删除（停用置 disabled）
- `ops_audit`：保留 1 年（ADR-0283 §7）；清理 cron 尚未接线
- `ops_access_log`：保留 1 年（ADR-0283 §7）；清理 cron 尚未接线
- `ops_sessions`：登出即删；过期行由 SIG-260 的维护任务清理（12 小时绝对过期）
- `ops_login_challenges`：登录成功或失败到上限即删；过期行随维护任务清理（5 分钟）
- `ops_otp_codes`：验证成功、超次或重新发起即覆盖 / 删除；过期行随维护任务清理（10 分钟）
- `ops_credentials`：随运营人员保留；重注册覆盖同一行，不删除（停用即不能登录）
- `ops_recovery_codes`：不删行；用掉置 used_at。重新注册 TOTP 时旧批次一并作废
- `ops_auth_throttle`：写路径同批删除窗口起点早于 24 小时的行；同一 IP 只有一行（换窗覆盖），不按历史累积

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `user_sessions.access_token_hash` | secret | 凭证派生值，只在服务端比对，任何接口都不返回 |
| `user_sessions.refresh_token_hash` | secret | 凭证派生值，只在服务端比对，任何接口都不返回 |
| `user_sessions.previous_refresh_token_hash` | secret | 凭证派生值，只在服务端比对，任何接口都不返回 |
| `user_session_retired_refresh_tokens.refresh_token_hash` | secret | 凭证派生值，只在服务端比对，任何接口都不返回 |
| `user_sessions.ua` | personal | 只展示给本人设备页 |
| `user_sessions.ip_geo` | personal | 只展示给本人设备页 |
| `user_login_devices.installation_id` | personal | 设备标识，不公开 |
| `users.wallet_address` | personal | 链上公开，但与 Sigla 身份关联；只在 `/me` 返回 |
| `login_challenges.message` | internal | 含钱包地址与 nonce，5 分钟内有效 |
| `user_sessions.agent_address` | public | 链上公开 |
| `users.display_name` | public | 公开资料 |
| `operators.email` | personal | 团队成员邮箱，只在运营台给权限管理员看；同时是登录标识 |
| `ops_credentials.secret_ciphertext` | secret | TOTP secret 的 AES-GCM 密文，任何接口都不返回；解密只在服务端验码时发生 |
| `ops_otp_codes.code_hash` | secret | 邮箱验证码的 hash；明文只在发信那一刻存在 |
| `ops_login_challenges.challenge_hash` | secret | 第二因子 challenge 的 hash；明文只在响应体里出现一次 |
| `ops_sessions.token_hash` | secret | 运营台会话 token 的 hash；明文只在 Set-Cookie 里出现一次 |
| `ops_recovery_codes.code_hash` | secret | 恢复码的 hash；明文只在注册响应里展示一次 |
| `ops_access_log.resource_id` | internal | 只指向被访问材料，不含内容 |

未列出的字段视为 internal。

## 业务流程

### 📱 第一次用手机钱包登录

1. App 请求登录 → 服务端在 `user_login_clock` 取号，写一条 `login_challenges`（原文由服务端保存，验签不接受客户端自己拼的版本）
2. 用户用钱包签名，App 把签名交回来
3. 一个 batch 里一次做完：**没有这个钱包就建 `users`**（有就复用）→ 发 `user_sessions` → 删挑战 → 登记 `user_login_devices`（要么全成功，要么全不做；同一安装上的旧会话被结束）
4. App 拿到一对 token：1 小时的 access 只在内存，refresh 存 Keychain（库里都只有 SHA-256）；access 过期或 401 用 refresh 静默换一对新的，会话到期才需重新登录

### 💻 电脑扫码登录，agent 名额满了要顶掉一台

1. 电脑出二维码 → 已登录的手机扫码确认（配对过程在 `PairingSession` DO，不进 USER_DB）
2. 电脑在本机生成一把 HL agent，手机签 `approveAgent`
3. HL 每账户 named agent 名额已知下限是 3；满了默认顶掉**最久没活跃的那台电脑**，沿用它的 agent 名，同名重批即注销旧 agent
4. 插入新的 `user_sessions`，同名旧会话写上 `ended_at` + `agent_revoked_at`，那台电脑被当场踢下线
5. 到期前 7 天起可续期：换新 agent、手机签一次，会话再延 30 天

### 🏷️ 把用户名从 alice 改成 bob

1. 检查冷却：当前名用满 14 天了吗？没满 → `USERNAME_COOLDOWN`
2. `alice` 的 `held_until` 设为「现在 + 30 天」，变成保留名
3. 插入 `bob`，`held_until = NULL` 即当前名（bob 已被占用 → 整笔回滚，alice 不变（`USERNAME_UNAVAILABLE`））
4. 30 天后 cron 删掉 alice，别人才能注册这个名字

## 设计要点

- **🔐 token 只存哈希**：库泄露也拿不到能用的凭证。对外只暴露 `session_id`。
- **🕰️ 不删行，用时间戳标状态**：`ended_at` / `revoked_at` / `held_until`：能展示「待撤销设备」，旧设备上线也能知道记录已被改过。
- **⚛️ batch 代替事务**：D1 没有交互式事务；多步写放进一个 `db.batch`，配合 `INSERT … SELECT … WHERE` 条件写防并发。
- **🔢 版本号 + 回执 = 多端同步**：收藏用 `version` 做 CAS、每次操作留回执，离线回放不会覆盖新状态。
- **🎫 login_order 排先后**：同一安装并发登录或旧挑战晚到，都不能覆盖较新的设备登记。
- **⛓️ 链上状态不复制**：agent 是否有效实时查 HL `extraAgents`；库里只记「我们已知它被撤掉了」。
- **社交资料扩展**：外链账号 / 偏好暂无运行时写接口。PublicUserCard 只经 users /server 批量发布，注销时隐藏公开资料。社交图归 SOCIAL_DB（SIGLA-1933 迁出，迁移 0009 在源表清空后删表）；资料的 followerCount / followingCount 经装配方注入的 FollowCountSource 读 SOCIAL_DB `user_social_counters`。

## 关系图

```mermaid
erDiagram
  users ||--o{ operators : "persona_user_id"
  operators ||--o{ operators : "created_by"
  operators ||--o{ ops_access_log : "operator_id"
  operators ||--o{ ops_audit : "operator_id"
  operators ||--o{ ops_credentials : "operator_id"
  operators ||--o{ ops_login_challenges : "operator_id"
  operators ||--o{ ops_recovery_codes : "operator_id"
  operators ||--o{ ops_sessions : "operator_id"
  users ||--o{ user_external_accounts : "user_id"
  users ||--o{ user_favorite_operations : "user_id"
  users ||--o{ user_favorites : "user_id"
  users ||--o{ user_login_devices : "user_id"
  user_sessions ||--o{ user_session_retired_refresh_tokens : "session_id"
  users ||--o{ user_sessions : "user_id"
  user_login_devices ||--o{ user_sessions : "device_id"
  users ||--o{ user_settings : "user_id"
  users ||--o{ username_registry : "user_id"
  user_login_clock ||..o{ login_challenges : "取号 login_order"
  login_challenges ||..o{ users : "兑换 → 建用户"
  user_favorites ||..o{ user_favorite_operations : "同一键的操作回执"
  ops_audit ||..o{ operators : "谁做的"
  ops_access_log ||..o{ operators : "谁看的"
  login_challenges {
    TEXT challenge_id PK
    TEXT wallet_address
    TEXT message
    INTEGER login_order
    TEXT created_at
    TEXT expires_at
  }
  operators {
    TEXT operator_id PK
    TEXT email UK
    TEXT display_name
    TEXT role
    TEXT status
    TEXT persona_user_id FK
    TEXT created_by FK
    TEXT created_at
    TEXT updated_at
  }
  ops_access_log {
    TEXT access_id PK
    TEXT operator_id FK
    TEXT resource_kind
    TEXT resource_id
    TEXT request_id
    TEXT created_at
  }
  ops_audit {
    TEXT audit_id PK
    TEXT operator_id FK
    TEXT via
    TEXT action
    TEXT target_kind
    TEXT target_id
    TEXT reason
    TEXT detail_json
    TEXT request_id
    TEXT created_at
  }
  ops_auth_throttle {
    TEXT bucket PK
    TEXT window_start
    INTEGER hits
  }
  ops_credentials {
    TEXT operator_id PK
    TEXT kind
    TEXT secret_ciphertext
    TEXT confirmed_at
    TEXT created_at
  }
  ops_login_challenges {
    TEXT challenge_id PK
    TEXT operator_id FK
    TEXT kind
    TEXT challenge_hash UK
    INTEGER attempts
    TEXT expires_at
    TEXT created_at
  }
  ops_otp_codes {
    TEXT email PK
    TEXT code_hash
    INTEGER attempts
    TEXT expires_at
    TEXT created_at
  }
  ops_recovery_codes {
    TEXT code_hash PK
    TEXT operator_id FK
    TEXT created_at
    TEXT used_at
  }
  ops_sessions {
    TEXT token_hash PK
    TEXT operator_id FK
    TEXT created_at
    TEXT expires_at
    TEXT user_agent
    TEXT totp_verified_at
  }
  user_external_accounts {
    TEXT user_id PK
    TEXT provider PK
    TEXT handle
    TEXT verified_at
    TEXT created_at
  }
  user_favorite_operations {
    TEXT user_id PK
    TEXT operation_id PK
    TEXT network
    TEXT market_type
    TEXT market_key
    INTEGER base_version
    INTEGER requested_selected
    INTEGER selected
    INTEGER version
    INTEGER cas_applied
    TEXT created_at
  }
  user_favorites {
    TEXT user_id PK
    TEXT network PK
    TEXT market_type PK
    TEXT market_key PK
    INTEGER selected
    INTEGER version
    TEXT last_operation_id
  }
  user_login_clock {
    INTEGER id PK
    INTEGER ordinal
  }
  user_login_devices {
    TEXT device_id PK
    TEXT user_id FK
    TEXT installation_id
    TEXT name
    TEXT platform
    TEXT system
    INTEGER generation
    TEXT created_at
    TEXT last_seen_at
    TEXT revoked_at
    INTEGER notifications_revoked_generation
    INTEGER revoked_through_generation
    INTEGER login_order
  }
  user_session_retired_refresh_tokens {
    TEXT refresh_token_hash PK
    TEXT session_id FK
    TEXT retired_at
  }
  user_sessions {
    TEXT session_id PK
    TEXT access_token_hash UK
    TEXT access_expires_at
    TEXT refresh_token_hash UK
    TEXT previous_refresh_token_hash
    TEXT refresh_rotated_at
    TEXT user_id FK
    TEXT device_id FK
    INTEGER login_order
    TEXT client
    TEXT device_label
    TEXT ua
    TEXT ip_geo
    TEXT agent_address
    TEXT agent_name
    TEXT created_at
    TEXT expires_at
    TEXT last_seen_at
    TEXT ended_at
    TEXT agent_revoked_at
    TEXT end_reason
  }
  user_settings {
    TEXT user_id PK
    INTEGER show_trading_stats
    INTEGER discoverable
    TEXT updated_at
  }
  username_registry {
    TEXT username PK
    TEXT user_id FK
    TEXT acquired_at
    TEXT held_until
  }
  users {
    TEXT user_id PK
    TEXT wallet_address UK
    TEXT display_name
    TEXT bio
    TEXT avatar_kind
    TEXT avatar_key
    TEXT badge
    TEXT deactivated_at
    TEXT created_at
    TEXT updated_at
  }
```
