# 存储数据字典

本文件回答两个问题：Sigo 真正持久化了什么，以及改哪里时必须回来更新这份清单。它是手工维护的语义索引，不是从代码生成的产物。

**评估结论：手工数据字典有实际收益，生成式工具链没有。** 现有文档只讲状态归属和产品行为，不记录物理文件、key 形状、删除时机与明文/密文边界；这些信息能直接减少误改。现有持久化规模小、结构以内联 DDL 和 KV key 表达、没有迁移目录；生成器要解析 TypeScript 字符串或 import 带副作用的构造函数，维护成本高于结构本身。因此保留这份短清单，不引入 `schema-docs` skill，也不提交生成器。复核记录与依据见下文。

- 复核日期：2026-11-24
- 现有文档：状态所有权与一致性边界见 [领域模型](../domain-model.md) §3、§4；产品行为见 [README](../../README.md)；验收隔离方式见 [acceptance](./acceptance.md)。

## 当前存储与权威源

`SIGO_STATE_DIR` 默认为 `~/.sigo`，Companion 和桌面共用。`openAccessDatabase`（`AccessStore` 构造时调用）与两个环境身份构造函数要求目录为 `0700`；`Notifications` 不自行检查（见下）。

| 存储                    | 所有者                                                    | 物理位置                                                                                                                           | 结构权威源                                                                                                                                                                                                                                                                                  | 写入边界                                                                                                                                                                                                                                                                                                 |
| ----------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access.sqlite`         | `access` / `AccessStore`                                  | `$SIGO_STATE_DIR/access.sqlite`                                                                                                    | `contexts/access/src/infrastructure/access-database.ts` 的 `openAccessDatabase`                                                                                                                                                                                                             | `redeemGrant`、`AddDeviceTickets`（`ticket-store.ts`）、`createSession`、`confirmDevice`、`touchDevice`、`revokeDevice`、`disconnect`、`setPolicy`、`approve`、`deny`                                                                                                                                    |
| `environment.sqlite`    | `environment` 身份                                        | `$SIGO_STATE_DIR/environment.sqlite`                                                                                               | `contexts/environment/src/infrastructure/environment-identity.ts`、`relay-identity.ts`、`core-source.ts`                                                                                                                                                                                    | `loadEnvironmentId`、`loadRelayIdentity` 首次插入后只读；`saveCoreSelection` 覆盖写 core 选择                                                                                                                                                                                                            |
| `notifications.sqlite`  | `notifications` / `Notifications`                         | `$SIGO_STATE_DIR/notifications.sqlite`                                                                                             | `contexts/notifications/src/server.ts` 构造函数、`inbox-marks.ts` 的 `InboxMarks` 构造函数                                                                                                                                                                                                  | `register`、`revoke`、`recordRead`、`run` 内的收据与投递方法；`InboxMarks.mark`、`settle`                                                                                                                                                                                                                |
| `companion.lock`        | `companion` 单实例锁                                      | `$SIGO_STATE_DIR/companion.lock`（WAL，另有 `-wal`、`-shm`）                                                                       | `apps/companion/src/instance-lock.ts`                                                                                                                                                                                                                                                       | `startCompanion` 取锁时写持有者，`stop()` 时删除                                                                                                                                                                                                                                                         |
| `local-credential.json` | `access` / `LocalOwnerAuth`（本机主人）                   | `$SIGO_STATE_DIR/local-credential.json`（0600）                                                                                    | `contexts/access/src/infrastructure/local-owner.ts`                                                                                                                                                                                                                                         | Companion 每次启动监听后 `publish` 覆盖写（先写临时文件再改名），`stop()` 时删除（文件已被下一轮覆盖时不动）                                                                                                                                                                                             |
| 云端 D1 `sigo`          | 云侧 context（`accounts`、`relay`、`notifications` 网关） | Worker binding `DB`；本地由 Miniflare / wrangler 持久化                                                                            | 各 context 的 `src/infrastructure/schema.ts`（Drizzle）；迁移 `apps/relay/migrations/`                                                                                                                                                                                                      | better-auth（经 `drizzleAdapter`）；`linkEnvironment`、`listEnvironmentLinks`                                                                                                                                                                                                                            |
| 中继 Durable Object     | `relay`（云端）                                           | 每个环境一个 `EnvironmentRelay`（按环境 id 命名）                                                                                  | DO KV `lastSeenAt`（毫秒时间戳）；绑定见 `apps/relay/wrangler.jsonc`                                                                                                                                                                                                                        | Companion 通过挑战和断开时写 `lastSeenAt`；连接、延迟只在 WebSocket attachment                                                                                                                                                                                                                           |
| 浏览器 IndexedDB        | `web`                                                     | 当前 origin 的 `sigo-device` v1（桌面渲染进程：session 分区 `persist:sigo-workbench` 下 `sigo-local://workbench` 的同名库）        | `apps/web/src/features/environment/device-key.ts`                                                                                                                                                                                                                                           | `getOrCreateDeviceKey`                                                                                                                                                                                                                                                                                   |
| 浏览器 Web Storage      | `web`                                                     | 当前 origin 的 `localStorage` / `sessionStorage`                                                                                   | `apps/web/src/features/environment/relay-api.ts`、`features/settings/viewport-preferences.ts`、`features/account/account-api.ts`、`features/account/account-session.ts`、`features/settings/appearance.ts`、`features/dev-hud/dev-hud-runtime.ts`、`features/environment/screen-channel.ts` | 见下方 key 清单                                                                                                                                                                                                                                                                                          |
| 浏览器 Cookie           | `web`                                                     | 当前 origin 的 `sidebar_state`                                                                                                     | `apps/web/src/ui/sidebar.tsx`                                                                                                                                                                                                                                                               | `SidebarProvider` 切换侧栏时写入；7 天过期，见下方 cookie 清单                                                                                                                                                                                                                                           |
| 移动端设备钥            | `mobile`                                                  | iOS Secure Enclave（钥串存引用）/ Android Keystore（优先 StrongBox）                                                               | `apps/mobile/modules/device-key/`、`apps/mobile/src/environment/device-key.ts`                                                                                                                                                                                                              | `getOrCreateKey`（原生加锁查找或新建）；旧软件钥在 `loadDevice` 时删除                                                                                                                                                                                                                                   |
| 移动端 SecureStore      | `mobile`                                                  | iOS Keychain / Android Keystore（`expo-secure-store`）                                                                             | `apps/mobile/src/environment-api.ts`、`push-notifications.ts`、`push-credential.ts`、`sigo.tsx`、`settings/preferences.ts`                                                                                                                                                                  | 见下方 key 清单                                                                                                                                                                                                                                                                                          |
| 桌面账号会话            | `desktop` / `DesktopAccount`                              | Electron `userData/account-session.bin`                                                                                            | `apps/desktop/src/account.ts` 的 `storedSessionSchema`                                                                                                                                                                                                                                      | 登录兑换成功后写入（`safeStorage` 加密，`{service, token, account, provider?}`；不可加密时只在内存）；退出登录或 `/v1/account/environments` 回 401 时删除                                                                                                                                                |
| 桌面开机启动选择        | `desktop` / `LoginItem`                                   | Electron `userData/login-item.json`；系统登录项（macOS / Windows 经 Electron，Linux 为 `$XDG_CONFIG_HOME/autostart/sigo.desktop`） | `apps/desktop/src/login-item.ts` 的 `choiceSchema`                                                                                                                                                                                                                                          | `{openAtLogin: boolean}`，只在用户拨动「通用」页「开机时在后台启动 Sigo」时写入；文件不存在表示没选过，系统登录项随账号走（登录开、退出登录关），存在后只认它。没有删除路径（随 userData 一起清）；Companion 不读                                                                                        |
| 首次启动引导            | `companion` / `Onboarding`                                | `$SIGO_STATE_DIR/onboarding.json`（0600）                                                                                          | `apps/companion/src/onboarding.ts`                                                                                                                                                                                                                                                          | `{completedAt}`（毫秒时间戳），本机主人（桌面窗口或本机浏览器）经 `POST /api/onboarding/complete` 走完引导时写入；文件不存在表示还没走完，本机工作台先显示 DeskCoreMissing 引导。没有删除路径（随状态目录一起清）。SIGO-165 前在 Electron `userData/onboarding.json`，未迁移：升级后桌面会再出现一次引导 |
| core 布局文档           | herdr-core                                                | core 自己的 document store，不在 `SIGO_STATE_DIR`                                                                                  | `contexts/layout/src/contract.ts`、`server.ts`                                                                                                                                                                                                                                              | `editLayout` 经 core 的 version CAS 写入                                                                                                                                                                                                                                                                 |

`wrangler.jsonc` 的 `new_sqlite_classes` 只声明 DO 的部署形态，不是应用表结构。DO 不写 `ctx.storage`。

结构变化来源与代价：

- 服务端表结构只来自 5 个构造函数或打开函数，以及 `instance-lock.ts` 里的 DDL 字符串。没有迁移目录、`schema` 版本或 `PRAGMA user_version`；`CREATE TABLE IF NOT EXISTS` 不会给已有库加列，改列必须另写迁移或重建状态目录。
- D1 结构来自 Drizzle schema，迁移由 `drizzle-kit generate` 生成、`wrangler d1 migrations apply` 应用；`pnpm db:check` 拦截 schema 与已提交迁移不一致。决策见 [ADR-0003](../adr/0003-drizzle-on-d1.md)。
- 浏览器和移动端的 key scope 参与查找旧凭据；改 scope 等于让旧数据失效，需要兼容或让设备经账号重新接入。

## access.sqlite

| 表                   | 字段                                                                                                       | 语义                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `devices`            | `id` PK、`name`、`kind`、`added_via`、`added_at`、`last_active_at`、`confirmed`                            | 受信设备。`id` 是 SPKI DER 公钥的 SHA-256 十六进制，不存公钥。`name`/`kind`（phone、tablet、computer、browser）是设备在兑换 grant 时自报的，可为 NULL；`added_via` 为 `account`（grant，直接信任或经批准）或 `ticket`（扫「添加手机」二维码，直接已确认）；`added_at`、`last_active_at` 为毫秒时间戳，最近活跃按分钟粒度写入；`confirmed` 为 0 表示经账号自动信任、还没人选「是我」（「新设备已连接」待处理） |
| `sessions`           | `digest` PK、`device_id`、`expires_at`                                                                     | 访问会话 token 的摘要；8 小时过期；`createSession` 顺手清理过期行                                                                                                                                                                                                                                                                                                                                             |
| `used_grants`        | `jti` PK、`expires_at`                                                                                     | 已兑换的 BootstrapGrant 的 `jti`；保留到 grant 过期后 30 秒（时钟偏差），兑换时顺手清理过期行                                                                                                                                                                                                                                                                                                                 |
| `revoked_devices`    | `id` PK、`revoked_at`                                                                                      | 本机撤销或拒绝过的设备标识；账号代签的 grant 不能让它重新受信，只有本机 `sigo devices restore`（所有者的明确操作）会移除该行                                                                                                                                                                                                                                                                                  |
| `access_policy`      | `singleton`（固定 1）、`policy`                                                                            | AccessPolicy：`trust`（直接信任）或 `approve`（新设备需批准）；没有行即 `trust`。只由本机 CLI 或桌面「账号与设备」页（都经 `setLocalPolicy`，桌面由托管的 Companion 执行）或受信设备（`/api/policy`，要 AccessSession 加 `policy` 证明）写入                                                                                                                                                                  |
| `pending_approvals`  | `device_id` PK、`session_digest` UNIQUE、`name`、`kind`、`code`、`requested_at`、`expires_at`、`denied_at` | PendingApproval。`session_digest` 是 `/api/grant` 回 202 时下发的 token 摘要，批准前不是会话；`code` 是环境一侧算出的核对码；`expires_at` = 请求时 + 10 分钟；`denied_at` 非空即已拒绝。同一设备再请求时整行替换（旧 token 失效）；兑换时顺手删除到期超过 1 小时的行                                                                                                                                          |
| `add_device_tickets` | `digest` PK、`expires_at`、`redeemed_at`、`device_id`                                                      | AddDeviceTicket（「添加手机」二维码）。只存 ticket 的 SHA-256；`expires_at` = 签发时 + 5 分钟，作废时改为作废时刻；`redeemed_at`/`device_id` 非空即已被该设备兑换。签发时顺手删除到期超过 1 小时的行                                                                                                                                                                                                          |

- 设备身份由 `contexts/access/src/domain/device-proof.ts` 从 DPoP 证明的公钥推导，不是客户端自报 ID。
- `sessions.device_id` 外键没有级联。撤销设备必须在同一事务里先删 `sessions` 与附加的 `notifications.registrations`，再删 `devices` 并记入 `revoked_devices`，由 `AccessStore.revokeDevice` 保证。
- 兑换 grant 在同一事务里检查撤销记录、登记 `jti`、写 `devices`、建 `sessions`（`AccessStore.redeemGrant`）；`jti` 主键冲突即重放。
- 旧库启动时由 `CREATE TABLE IF NOT EXISTS` 补上 `used_grants`、`revoked_devices`；补表前撤销的设备没有记录。
- 旧库的 `devices` 只有 `id`，启动时按 `PRAGMA table_info` 用 `ALTER TABLE ADD COLUMN` 补列（旧行 `added_via` 记为旧版本机配对 `invite`）。随后启动迁移删除旧版本机配对留下的 `invites` 表，以及 `added_via='invite'` 的设备与其会话：它们的设备钥属于已删除的本机直连入口，之后经账号重新接入。
- 兑换 AddDeviceTicket（`redeemTicket`）在同一事务里标记 `redeemed_at`、写 `devices`（`added_via='ticket'`、`confirmed=1`，已受信设备改为已确认）、撤回该设备未处理的批准请求并建会话；不看 AccessPolicy。设备在 `revoked_devices` 里时拒绝且不消耗 ticket。
- 「新设备需批准」时 `redeemGrant` 在同一事务里登记 `jti` 并写 `pending_approvals`（已受信设备不受影响，直接建会话）。批准（`approve`）同一事务删请求、写 `devices`（`confirmed=1`）、把 `session_digest` 插入 `sessions`；拒绝（`deny`）同一事务写 `denied_at` 并记入 `revoked_devices`。`disconnect`（退出或取消等待）一并删除该 token 未处理的请求。
- 写入方：`redeemGrant`（账号，未确认，或建批准请求）、`approve`（批准，已确认）、`deny`、`setPolicy`、`confirmDevice`（「是我」）、`touchDevice`（建会话和每次带会话的证明）、`revokeDevice`、`restoreDevice`（删撤销记录与已拒绝的请求）。
- 库内没有原始会话 token 或设备私钥，泄露这份 SQLite 不能直接重放登录。

## environment.sqlite

四个模块（`environment-identity.ts`、`relay-identity.ts`、`account-login.ts`、`core-source.ts`）用各自连接打开同一个文件，只共享 `busy_timeout`，没有统一 schema 入口。

| 表               | 字段                                                                       | 语义                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `environment`    | `singleton`（固定 1）、`id`                                                | 环境的 UUID；首次创建后不变，Companion 与桌面读同一个值                                                                                                                                                                                                                                                                                                                                                                    |
| `relay_identity` | `singleton`（固定 1）、`secret`、`public`                                  | ECDSA P-256 私钥的 PKCS#8 BLOB 与 raw 公钥的 base64url；首次创建后不变                                                                                                                                                                                                                                                                                                                                                     |
| `account_link`   | `singleton`（固定 1）、`service`、`account_id`、`linked_at`、`unlinked_at` | `sigo login` 成功后环境挂在哪个服务（origin）的哪个账号上；再次登录覆盖并清空 `unlinked_at`。`sigo status` 或 Companion 启动时向服务确认（`checkAccountLink`），服务答复已解除时写 `unlinked_at`，之后不再查询，本机提示「账号已解除」。旧表缺该列时启动补列。不存账号会话                                                                                                                                                 |
| `core_selection` | `singleton`（固定 1）、`socket`、`selected_at`                             | 用户在本机工作台（桌面或本机浏览器，经 `POST /api/core/select`）「更改」或「换一个 socket」选的 core socket（绝对路径）与毫秒时间戳。`resolveCoreSource` 按「`HC_SOCKET` → 本行 → 本机扫描」取 core，工作台、桌面托管的 Companion 和命令行 Companion 共用；`saveCoreSelection` 写入前、读回时都校验绝对路径。选中的 core 不在时不删行，也不回退到扫描，界面显示「连不上本机 core」由用户改选。没有删除路径，再次选择即覆盖 |

- `loadRelayIdentity` 在检查库之前先生成密钥对，只在行不存在时写入；没有轮换或删除路径。
- `public` 是 65 字节未压缩点，编码函数在 `packages/relay-tunnel/src/channel.ts`；中继与环境公钥校验共用同一形状。
- `sigo login` 用设备码换到的账号会话只用于登记 EnvironmentLink，登记后立即退出，不落盘。
- 四张表都有 `CHECK (singleton = 1)`，不写 `PRAGMA foreign_keys`，因为没有外键。

## notifications.sqlite

| 表                      | 字段                                                                                                                                                 | 语义                                                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `registrations`         | `device` PK、`registration`、`key`、`token`、`platform`、`registered_at`、`done_only_when_away`                                                      | 设备 ID、随机 UUID 登记标识、AES-256-GCM 密钥的 base64、Expo push token、`ios` / `android`（迁移前的旧登记为 `unknown`）、首次登记时间、设置页「完成 · 只在离开电脑时提醒」（1 开 / 0 关） |
| `deliveries`            | `id` PK、`device`、`request_key`、`request`、`state`、`ticket`、`receipt_due`、`sent_to`、`sent_at`、`read_at`、`handled_at`、`alert`、`replaced_at` | 每次提醒投递的去重与回执记录；`alert` 是 `blocked` / `error` / `done`；`replaced_at` 是请求被别处处理后已发「已在别处处理」替换的时间（每条只替换一次）                                    |
| `inbox_marks`           | (`core_id`, `address`, `kind`) PK、`created_at`、`turn`、`state`、`since`、`until`、`fired`、`marked_at`                                             | 通知标记（已读、稍后提醒、静音），环境持有、所有受信设备一致；每个终端每种标记最多一行，新标记覆盖旧标记                                                                                   |
| `gateway_registrations` | `device` PK、`service`、`token`、`platform`                                                                                                          | 已同步到服务端推送网关的设备登记：登记在哪个服务（origin）、同步时的 token 与平台。不随设备撤销级联删除，推送循环据此去原服务删掉撤销设备、失效 token 或换了服务的登记，网关确认后才删本行 |
| `live_activity_keys`    | `device` PK（外键 `registrations.device`，级联删除）、`installation`、`key`                                                                          | 手机推送登记时附带的实时活动登记（SIGO-82）：账号层安装号（UUID）和展示密钥（AES-256 base64），环境用它密封实时活动里的最前一条等你处理。登记不带这一项时删除                              |
| `done_turns`            | (`day`, `turn`) PK                                                                                                                                   | 「今天完成」：`day` 是电脑本地日期，`turn` 是 `sha256([environmentId, coreId, address, createdAt, turn])` 的前 22 位 base64url；行数即计数。每轮推送循环删掉不是今天的行                   |
| `gateway_credentials`   | `credential` PK、`device`、`gateway`、`registration`、`current`                                                                                      | 登录自建服务的官方 App 随推送登记附来的官方网关推送凭据（SIGO-83）：凭据原文、签发它的官方网关 origin、对应的推送登记号；`current = 1` 是这台设备此刻在用的那份。见下方说明                |

- `request_key` 是去重键：稍后提醒到点补推的那条是 `[原去重键, "remind", until]` 的 JSON，每台设备每次到点只补一次；`blocked` 为 `[environmentId, coreId, address, createdAt, turn]`，`error` / `done` 为 `[environmentId, coreId, address, turn, state]` 的 JSON；`UNIQUE (device, request_key)` 保证同一设备对同一轮请求、同一 turn 的同一结果只建一条投递。
- `request` 是点开提醒时核对的对象：`blocked` 为 `InboxRequest` 的 JSON，`error` / `done` 为 `{"terminal": TerminalReference}`；只含终端引用、时间戳和 turn，不含终端字节或请求正文。Expo 实际收到的是 `sealed`（AES-GCM 密文 + IV + tag，base64 不超过 `MAX_SEALED_PUSH_LENGTH`），明文是 `pushContentSchema`（投递号、状态、标题、问题文本、屏幕末尾几行、终端归组标识）；解密密钥只在环境侧与手机钥匙串，Expo 不持有。
- `state` 取值来自 `contexts/notifications/src/contract.ts` 的 `deliverySchema`。启动时把所有 `pending` 改为 `unknown`，因为上次进程可能没收到 Expo 回执；之后走 `submitted` -> `provider_accepted` / `failed`，或保持 `unknown`。`suppressed` 表示当时有设备在前台查看该终端（`read_at` 同时写入），或这是已完成、设备登记了「只在离开电脑时提醒」而电脑有人在用（`read_at` 不写）；两种都没有推送，之后也不补推。
- `deliveries.via`（SIGO-81）：投递经哪条路发出，空串为直连 Expo，否则是推送网关服务的 origin；回执按同一条路查，换了服务的查不到，到 TTL 作罢。旧行为空串。
- 列迁移：`platform`、`registered_at`、`alert`、`replaced_at`（SIGO-80，旧行为 NULL）、`via`（SIGO-81，旧行为空串）、`done_only_when_away`（SIGO-93，旧行为 `1`）由构造函数按 `PRAGMA table_info` 用 `ALTER TABLE ADD COLUMN` 补齐，旧行分别取 `unknown`、迁移时刻、`blocked`。`unknown` 平台的登记不推送，手机重新登记后按上报平台恢复；`registered_at` 之前进入的 `error` / `done` 不推送。
- `read_at` 是用户打开提醒的时间；`handled_at` 由 core 当前 inbox 的核验结果写入，不由客户端推断。
- `done_only_when_away`：手机每次登记（`/api/push/register`，`pushRegistrationSchema` 的 `doneOnlyWhenAway`，缺省按开）时覆盖；手机在设置页切换时把账号下的电脑都记为待同步（`sigo.push-preference-pending`），若系统已允许通知，就为在线的电脑各重新登记一次；离线的电脑之后连上时补登记。「电脑有人在用」取 Companion 内存里桌面最近一次报告的离开状态（`setDesktopPresence`，桌面启动时按 powerMonitor 的实际空闲 / 锁屏状态先报一次）；没有桌面报告过（命令行宿主）按离开处理。离开状态不落盘。
- `token` 置空表示 Expo 报 `DeviceNotRegistered` 后停止向该设备发新提醒，但保留历史回执。
- 保留策略：撤销设备删除 `registrations` 并级联删除 `deliveries`（Access 以 `notifications` 别名 ATTACH 本文件，在撤销会话与设备的同一事务里删除，见 `PUSH_REGISTRATION_CASCADE`；改表名或主键列时同步它）；除此之外没有定期清理。`PUSH_TTL_SECONDS` 只限制查询与回执窗口，不删除行。
- `inbox_marks`：`kind` 取 `read` / `snooze` / `mute`。已读与稍后提醒记条目身份 `created_at`（终端 `created_ms`）、`turn`、`state`、`since`（`status_ms`），与条目当前身份一致才算，所以新 turn、换状态自动变回未读；静音只记 `created_at`，同一地址上的新终端不受影响。`until` 是稍后提醒的到点时间，由环境按自己的时钟算（`SNOOZE_MS`，1 小时）；`fired = 1` 表示到点时请求仍有效，已清掉同身份的已读并等推送补推一次。写入方：Companion 的 `/api/inbox/mark`（受信设备核对证明后，本机主人即桌面窗口与本机浏览器直接）`InboxMarks.mark`，Companion 是唯一写入者（ADR-0014）；点开提醒核对为 `current` 时记已读。删除方：`unmute`；`InboxMarks.settle`（Companion 的 `marks.run`）在到点时请求已变就删稍后提醒、补推后条目又变就删、core 在而终端已结束（`resolve` 为 `terminal_unavailable`）就删该终端全部标记。core 断开时不删。不含终端字节或问题文本。
- `herdr.seen`：core 的终端标签，值为已经看过的轮次（十进制字符串）。Sigo 新建或重跑终端时设为 `0`，查看完成的轮次后由 Companion 核对再写入；Herdr 也可直接更新此标签。标签随终端结束；SQLite 中的 `read` 行仍用于通知。
- `inbox_marks` 只由 Companion 读写（一台电脑一个环境服务，ADR-0014），写入后直接通知本进程的订阅者。不随设备撤销删除（标记属于环境，不属于设备）。
- `gateway_credentials`（SIGO-83）：只在 `Notifications` 配了 `gateway`（Companion 没有显式直连 Expo）时建表。设备重新登记时旧行全部置 `current = 0`，带了凭据再插入新行。不随设备撤销级联删除：推送循环把不再受信、不再有推送登记、换了登记号或 `current = 0` 的行拿去官方网关 `DELETE /v1/push/credential`，网关确认（或回答凭据本已无效、网关是旧版）后才删本行；投递、回执或上报时网关回 `invalid_credential`（App 已退出、已换新凭据）也直接删行。凭据原文只在本表和手机，官方网关只存它的 SHA-256。经凭据的投递 `deliveries.via` 记为 `credential <官方网关 origin>`，回执用该设备此刻的凭据查。
- 实时活动上报（SIGO-82）不落盘：上次报给网关的内容和时间只在内存，内容没变时每 10 分钟心跳重报；推送循环停止时向网关 `DELETE` 本电脑的上报。经凭据的上报（SIGO-83）同样只在内存，按凭据各记一份。
- `Notifications` 构造函数不检查状态目录权限；Companion 先构造 `Access`，由后者建立并校验 `0700`。单独使用这个类时要自己保证目录私有。

## companion.lock

同一个状态目录同一时刻只运行一个 Companion（[ADR-0006](../adr/0006-desktop-hosted-companion.md)）。互斥靠 SQLite 的写锁，不靠文件是否存在：

| 表       | 字段                                                          | 语义                                                                                                                                                                     |
| -------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `holder` | `singleton`（固定 1）、`host`、`pid`、`started_at`、`attempt` | 当前持有者：宿主类型 `desktop` 或 `cli`（调用方传入，Companion 只记录）、进程号、启动时间（毫秒时间戳）；`attempt` 是本次取锁的随机 UUID，只用于区分自己和别人写下的记录 |

- 持有者先提交 `holder` 行，再开一个 `BEGIN IMMEDIATE` 写事务并持有到 `stop()`。WAL 下拿不到写锁的一方仍能读到已提交的行，`startCompanion` 据此返回 `already_running`，`sigo status` 据此显示持有者（只试探写锁后立即回滚，不改数据）。
- 删除时机：`stop()` 关闭本地存储后，在持有的事务里删掉自己的行再提交，锁随之释放。进程崩溃或被强制结束时由操作系统释放写锁，行留下来；下一个启动者拿到写锁后覆盖它，不需要手动删文件。
- 文件本身不删除。手工删除 `companion.lock*` 只在确认没有 Companion 运行时才安全，否则会让两个 Companion 同时运行。

## 云端 D1

accounts 的表由 better-auth 经 `drizzleAdapter` 读写，模型名到表的映射在 `contexts/accounts/src/infrastructure/account-service.ts`。`transaction` 关闭，多步写入不原子，失败路径留下的行见 `apps/relay/test/accounts.test.ts` 的孤儿行用例。首次登录写身份失败时，请求结束前删掉本请求新建、却没有任何登录身份的账号（`removeOrphanAccounts`），避免 email 唯一约束锁死重试。

删除账号（`POST /api/auth/delete-user`，会话须 1 天内签发）：先删该账号的全部 `environment_links`，再由 better-auth 依次删会话、登录身份、账号，`device_authorizations` 随账号级联删除。各步不在同一事务；中途失败时账号仍在，可重试。已签出的账号 JWT 在 15 分钟有效期内仍可验签，但不再有链接可用。

| 表                      | better-auth 模型 | 语义                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`              | `user`           | 账号（Account）：名称、邮箱（唯一）、邮箱是否已验证、头像                                                                                                                                                                                                                                                                       |
| `account_sessions`      | `session`        | 账号会话（AccountSession）。`token` 原文就是 Bearer 凭据（明文存放，better-auth 的做法）；7 天过期，使用满 1 天顺延；`account_id` 级联删除                                                                                                                                                                                      |
| `account_identities`    | `account`        | 第三方登录身份：`provider_id` + `provider_account_id` 唯一；`access_token` / `refresh_token` / `id_token` 用服务密钥加密（`encryptOAuthTokens`）；Apple 身份的 `refresh_token` 删号时用于调 Apple 撤销（iOS 原生登录由服务用授权码换来写入，撤销用的 client_id 取 `id_token` 的 aud）；`password` 恒为空；`account_id` 级联删除 |
| `auth_verifications`    | `verification`   | 短期凭据：OAuth state（10 分钟）、Web 登录交接的一次性 token（存 SHA-256，3 分钟，兑换即删）、「添加手机」二维码的一次性登录交接（identifier `add-device-login:<SHA-256 base64url>`，value 为账号 id，5 分钟，兑换或作废（关掉二维码、换新码）即删）                                                                            |
| `signing_keys`          | `jwks`           | 账号 JWT 的 Ed25519 签名钥；`private_key` 用服务密钥 AES-GCM 加密。换 `BETTER_AUTH_SECRET` 会让已有私钥无法解密，需同时清空此表                                                                                                                                                                                                 |
| `device_authorizations` | `deviceCode`     | `sigo login` 的设备码（RFC 8628）：`device_code`、`user_code` 唯一；10 分钟过期，轮询间隔 5 秒；`account_id` 是 Web 确认页认领短码的账号（级联删除）；兑换、拒绝后轮询或过期后轮询时删行                                                                                                                                        |
| `rate_limits`           | `rateLimit`      | 限流计数：better-auth 的 `key` 为 `cf-connecting-ip` 与路径；中继端点的 `key` 为 `sigo:<桶>:<IP>`（`grant`、`environments`，`rate-limit.ts` 固定窗口，`last_request` 存窗口起点）；条件更新保证并发不超额，过期行在窗口重置时清理                                                                                               |

`environment_links`（relay）：

- 一行一个环境，主键 `environment_id`。`account_id` 是 `sigo login` 登记的 accounts 账号 id（共享发现密钥路径已删除）。仍没有外键：删号由 `unlinkAccountEnvironments` 在 better-auth `beforeDelete` 里显式删行；改为外键（`accounts.id`，级联删除）需要重建表，留给后续迁移。
- `name` 是「我的电脑」显示名（Companion 主机名，≤64 字符），同账号同 key 重新登记时更新；旧路径为空。
- 配额：`SIGO_ENVIRONMENT_QUOTA`（默认 3，`contexts/relay` 的 `readEnvironmentQuota` 读取）；`linkEnvironment` 未传配额时的兜底为 `MAX_ENVIRONMENTS`（32）。配额判断与插入是同一条 `INSERT … SELECT … WHERE count < quota ON CONFLICT DO NOTHING`，与改名、回读放在同一个 `db.batch`。同一环境换 key 或被其他账号登记都返回 `different_key`（HTTP 409 `environment_taken`）。删除账号时删掉该账号的全部行（`unlinkAccountEnvironments`）；没有单独解绑或轮换路径。
- 环境用 `POST /v1/environment-link`（`{ environmentId, accountId }` → `{ linked }`）查询自己是否仍挂在账号上，只回答调用方已知的配对是否存在。
- 账号路径登记要带环境私钥对 `Sigo environment link v1\0<服务 origin>\0<账号 id>\0<环境 id>` 的签名（`environmentLinkMessage`），证明不能换账号或换环境重放。
- `public_key` 是环境公钥，不是秘密；`GET /v1/account/environments` 随列表下发给所属账号，浏览器用它核对端到端握手。
- BootstrapGrant 不落库：中继签完即返回，一次性由环境的 `used_grants` 保证。

`push_registrations`、`push_forwards`（notifications 推送网关，SIGO-81，迁移 `0003_push_gateway.sql`；`push_forwards.token` 由 `0006_forward_token.sql` 加入）：

| 表                   | 字段                                                                                                                        | 语义                                                                                                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `push_registrations` | (`environment_id`, `device`) PK、`token`、`platform`、`registered_at`                                                       | 环境登记到网关的设备 Expo push token 与平台（`ios` / `android`）。Companion 用环境签名的 `PUT/DELETE /v1/push/environments/<环境>/registrations/<设备>` 写删；Expo 回 `DeviceNotRegistered` 时网关自己删行（只删仍是那条转发所用 token 的行）                         |
| `push_forwards`      | (`environment_id`, `id`) PK、`device`、`token`、`ticket`、`forwarded_at`；索引 (`environment_id`, `ticket`)、`forwarded_at` | 转发记录：环境给的转发 id（重放同一 id 返回 409；Expo 调用失败时删行，同一 id 可重试）、发给哪台设备的哪个 token、Expo 回的 ticket。查回执只转发本环境的 ticket，回执报 token 失效时按这里的 token 核对登记。每次转发时清理 7 天前的行（`PUSH_FORWARD_RETENTION_MS`） |

- 两张表的 `environment_id` 外键指向 `environment_links`，`ON DELETE CASCADE`：删号解除链接后网关不再持有该环境的 token。
- 没有标题、问题文本、屏幕内容或解密密钥：网关只接受 `sealedPushMessageSchema` 形状的消息（可见文案只能是占位文案、`data` 只有登记号和密文），换上 token 转给 Expo 后不落库。
- 网关请求用环境私钥签 `Sigo environment request v1\0<方法>\0<路径>\0<毫秒时间戳>\0<请求体 SHA-256 base64url>`（`environmentRequestMessage`），服务用 `environment_links.public_key` 验签，时间戳偏差超过 5 分钟即拒绝。
- 限流桶 `push`：每 IP 每分钟 600 次，记在 `rate_limits`（`sigo:push:<IP>`）。

`live_activity_reports`、`live_activity_installations`（notifications 网关的锁屏实时活动，SIGO-82，迁移 `0004_live_activity.sql`）：

| 表                            | 字段                                                                                                                                                                               | 语义                                                                                                                                                                                                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `live_activity_reports`       | `environment_id` PK（外键 `environment_links`，级联删除）、`waiting`、`working`、`done_today`、`front_since`、`front_sealed`、`reported_at`                                        | 每台电脑最近一次上报：三个计数，最前一条等你处理进入的时间（只用来在电脑之间挑最前一条），以及按安装号密封的最前一条 `{"<安装号>":"<base64 密文>"}`。Companion 用环境签名的 `PUT/DELETE /v1/push/environments/<环境>/live-activity` 写删；30 分钟没刷新不计入，24 小时后由定时清扫删除                          |
| `live_activity_installations` | `installation` PK、`account_id`（索引）、`apns_environment`、`start_token`、`activity_token`、`started_at`、`sent_state`、`front_seen`、`waiting_seen`、`zero_since`、`updated_at` | 账号下一台手机：APNs 环境（`sandbox` / `production`）、push-to-start token、当前实时活动的更新 token 与开始时间、上次发出的 `content-state`（计数和密文）、看到的最前一条与等你处理数、归零起点。手机用账号会话 `PUT/DELETE /v1/live-activity/installations/<安装号>` 写删；删号时由 `beforeDeleteAccount` 删除 |

- 网关和 APNs 只看得到计数与密文：最前一条的标题和问题由环境用手机的展示密钥密封（附加数据 `Sigo live activity v1\n<安装号>`），网关只按安装号原样转发；`front_seen` 是 `<环境 id>\n<进入时间>`，不含内容。
- APNs token 失效（410 或 `BadDeviceToken`）时：push-to-start token 置空，等手机重新登记；更新 token 置空并视为实时活动已结束。
- Worker 定时任务（`*/5 * * * *`）重算有进行中实时活动或在归零计时的账号：归零满 30 分钟发 `end`，开始满 8 小时视为系统已结束。
- `live_activity_installations.account_id` 自迁移 `0005_self_host_gateway.sql` 起可为空（SIGO-83）：登录自建服务的手机在官方服务上没有账号，用安装密钥 `PUT/DELETE /v1/push/installations/<安装号>/live-activity` 写删，计数来自它的推送凭据上报，定时清扫按安装重算；推送安装删除时一并删掉。

`push_installations`、`push_credentials`、`push_credential_forwards`、`push_credential_reports`（自建服务经官方网关，SIGO-83，迁移 `0005_self_host_gateway.sql`；只有官方服务会有行）：

| 表                         | 字段                                                                                                                                                                           | 语义                                                                                                                                                                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `push_installations`       | `installation` PK、`secret_hash`、`created_at`                                                                                                                                 | 官方 App 的一个推送安装：安装号（UUID，支持实时活动的 iPhone 上就是实时活动安装号）与安装密钥的 SHA-256 base64url。手机第一次领凭据或登记实时活动 token 时以这把密钥建立；`DELETE /v1/push/installations/<安装号>`（App 退出自建服务的账号或删号）删除，凭据、转发记录、上报和没有账号的实时活动安装随之删除                 |
| `push_credentials`         | `registration` PK、`installation`（外键 `push_installations`，级联删除，索引）、`secret_hash`（唯一）、`token`、`platform`、`issued_at`、`window_start`、`window_count`        | 推送凭据：「App 安装 × 环境」一行，以手机给那台电脑的推送登记号为键。只存凭据的 SHA-256、Expo push token、平台和限流窗口。手机 `POST /v1/push/installations/<安装号>/credentials` 签发，同一登记再领会换新凭据（旧的立即失效）；登记号已归别的安装时 409。Companion 用 `DELETE /v1/push/credential` 作废。每个安装最多 64 份 |
| `push_credential_forwards` | (`registration`, `id`) PK（外键 `push_credentials`，级联删除）、`token`（`0006_forward_token.sql`）、`ticket`、`forwarded_at`；索引 (`registration`, `ticket`)、`forwarded_at` | 经凭据的转发记录，语义同 `push_forwards`：重放同一 id 返回 409（Expo 失败时删行可重试），查回执只转发本凭据登记的 ticket；回执报 `DeviceNotRegistered` 且凭据仍是这个 token 时作废凭据。每次转发清理 7 天前的行                                                                                                              |
| `push_credential_reports`  | `registration` PK（外键 `push_credentials`，级联删除）、`waiting`、`working`、`done_today`、`front_since`、`front_sealed`、`reported_at`                                       | 经凭据的实时活动上报，语义同 `live_activity_reports`：一台自建服务的电脑对一台手机一行，密文只有这台手机的那份。`PUT/DELETE /v1/push/credential/live-activity` 写删；30 分钟没刷新不计入，24 小时后由定时清扫删除                                                                                                            |

- 网关只认凭据，不认来源服务器：`Authorization: Bearer <凭据>` 对上哪一行，就只能发给那一行的 token。凭据和安装密钥都是 32 字节随机数的 base64url，库里只有哈希。
- 限流：每份凭据每分钟 120 次（`PUSH_CREDENTIAL_RATE_LIMIT`，`window_start` / `window_count` 固定窗口，一条 `UPDATE … RETURNING` 计数，并发不超额），超出回 429 `rate_limited`；安装密钥的路由另按 IP 限流，桶 `push-installation` 每分钟 60 次。
- 与 `push_registrations` 一样只接受 `sealedPushMessageSchema` 形状的消息，没有标题、问题文本、屏幕内容或解密密钥。

## 中继 Durable Object

- 不持久化任何数据。在线状态、隧道与 WebSocket 归属只在内存与 attachment；进程重启后由 Companion 重连重建。Worker 经 RPC `onlineEnvironments` 查询在线状态。

## local-credential.json

本机主人的凭据（[ADR-0014](../adr/0014-one-environment-service-per-computer.md)，SIGO-160）。JSON：

| 字段     | 语义                                                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `secret` | 32 字节随机数（base64url，43 字符），签本机一次性 token 与本机主人会话的 HMAC 密钥；每次 Companion 启动轮换（`pnpm dev` 在 Companion 自动重启间沿用本次运行的同一份，SIGO-161） |
| `origin` | 本机工作台地址 `http://127.0.0.1:<端口>`，`sigo open` 据此拼地址                                                                                                                |

- 是凭据：能读它的人就能以本机主人身份打开本机工作台（全部权限）。文件 0600，所在状态目录 0700。
- 一次性 token（`<到期毫秒>.<随机数>.<HMAC>`，5 分钟内有效、只兑换一次）不落盘；兑换后的本机主人会话值是 `<随机数>.<HMAC>`（同一 secret 签名），只写在浏览器 cookie 里，Companion 不存；secret 一换（重启）全部失效。
- `pnpm dev`（SIGO-161）的状态目录在 worktree 的 `.scratch/dev/state`（已 gitignore），默认连日常 core（`~/.local/state/herdr-core/default/default.sock`，不改它的存储位置）；`--dev-core` 的共享开发 core 的 socket、core 状态和实例登记（`instances/<pid>.json`，进程退出时删，残留的在 `pnpm dev:core status` 时清）在 `~/.sigo-dev`（`SIGO_DEV_HOME` 可改）。
- 读取：`readLocalCredential(stateDirectory)`（`@sigo/access/server`），`sigo open` 和同机其他进程用它配 `issueLocalOwnerToken` 现签 token。
- 删除时机：`stop()` 关闭存储时删掉自己写的那份；进程崩溃时留下的旧文件由下一次启动覆盖，`sigo open` 先查单实例锁持有者，没有持有者时不用它。

## 浏览器

IndexedDB：

- 数据库 `sigo-device`，版本 1，object store `keys`（无 `keyPath`）。
- key 为 `deviceKeyScope()`：`device:<服务 origin>:<environmentId>`（每台电脑一把钥）。旧版本机直连留下的 `device` 键不再读取。
- value 是不可导出的 `CryptoKeyPair`。关闭页面或刷新不清除；清理站点数据会丢失，只能重新配对。
- 桌面（SIGO-167）：渲染进程复用这一套，库落在 Electron `userData` 里 session 分区 `persist:sigo-workbench` 的存储中。分区名或工作台协议 origin（`sigo-local://workbench`）一变，设备钥就丢，桌面在各电脑上按新设备经 grant 重新接入。主进程不持有设备钥；升级前主进程用 safeStorage 存的 `userData/remote-devices.bin` 在启动时删除（`apps/desktop/src/relay-account.ts` 的 `forgetLegacyDeviceKeys`），不迁移。
- 桌面渲染进程没有账号 Bearer（`sigo-account:*` 不写）：账号会话仍在主进程的 `account-session.bin`，中继 JWT 与 grant 经 IPC 代办。`sigo-relay-session:*`、`sigo-relay-approval:*` 照常写在窗口的 `sessionStorage` 里，关窗即清。

`localStorage`（跨会话保留）：

- `sigo-account:<服务 origin>` -> 账号 Bearer 会话 token（`features/account/account-api.ts`）。是凭据，但要跨标签页和重启保持登录，所以放 `localStorage`；退出或服务判定会话失效时删除。
- `sigo:viewport:<JSON [environmentId, coreId, tabId, paneId, address]>` 及其 `:font`、`:history` 后缀 -> 字号与历史偏移。终端采用统一滚动区域后，不再读写旧的 `:scroll:x` / `:scroll:y` 画布平移位置；完整画面 / 原字号模式只在当前视图存活期间保留，刷新后默认完整画面。
- `sigo:sidebar-collapsed` -> `true` / `false`，工作台侧栏是否收起（`workbench-chrome.tsx`）。底栏收起、⌘\ 或标签栏的展开按钮写入；读不到或坏值时按展开处理。桌面渲染器与 Web 各有自己的 origin / 会话分区，所以这份 key 就是「按设备」保存，不是账号级偏好。
- `sigo:appearance` -> 外观偏好 JSON `{theme: "system"|"dark"|"light", density: "comfortable"|"compact", doneFolded: boolean, terminalFont: "jetbrains-mono"|"sf-mono"|"berkeley-mono", terminalFontSize: 10–20 的整数, terminalScheme: "sigo"|"contrast"|"paper"|"theme"}`（`appearance.ts`，桌面「外观」页写入，终端视图读字体、字号、配色）。读回按 zod 逐项校验，坏值各自落回默认（跟随系统、舒适、折叠、JetBrains Mono、14、跟随主题），其他项保留；不随退出登录删除。窗格自己的 `:font` 调过时优先于 `terminalFontSize`。
- `sigo:keyboard:<host>:<platform>` -> 键盘设备偏好（`features/settings/terminal-keyboard-preferences.ts`）。`host` 为 `web` 或 `desktop`，`platform` 为 `macos`、`windows`、`linux` 或 `other`。Web 可保存 `terminalExit: "F12"|"F9"`，对应 Ctrl+Shift+功能键。v1 Web 保存退出键，自动复制默认关。v2 增加 `autoCopy`；v3 在同一记录增加 `bindings` 和可选 `optionMode: "native"|"leftAlt"|"rightAlt"|"bothAlt"`。桌面 v3 也可选保存 `terminalExit: "Escape"|"F12"|"F9"`。缺省使用精确 Shift+Escape；两个功能键与 Web 使用同一精确修饰。首个用户绑定、Option 保存或桌面退出校准升级到 v3，保留自动复制、退出校准和各项已有值。Option 默认 `native`，生效于 macOS。当前宿主无法确认侧别时，单侧偏好保留在存储中，暂按原生处理。上限 32768 字符，按 `terminalKeyboardPreferencesSchema` 严格校验，宿主和平台必须匹配存储键。
- v3 绑定最多 64 条，按动作唯一。每条保存作用域及绑定、无键、禁用或交给终端的选择。「交给终端」只作用于终端输入。组合保存字符／具名键或物理位置、修饰键、显式别名和用户的程序输入覆盖确认。同 origin 的所有新版本写入方以原存储键为 Web Lock 名称。持锁后读取最新值，编辑、导入与恢复还需核对对应的原快照。完整记录经一次 `setItem` 写入，配额或权限拒写时保留原文。没有 Web Locks 时禁用整份导入与恢复全部。读取和单项写入（包括退出校准、单动作恢复、Option 和选中即复制）保留原有兼容路径，不提供跨窗口互斥。仍运行旧版本代码的标签页或外部存储修改不参与锁。宿主保留键、输入法硬保护与布局冲突由有效绑定解析器处理。
- 快捷键设置可下载 v3 JSON 备份，字段限版本、来源平台与宿主、绑定、`autoCopy`，以及 macOS 的 `optionMode`（缺省导出为 `native`）。备份不携带本机退出校准、程序输入覆盖授权、账号或凭据、终端或剪贴板内容、按键日志和可执行命令。导入先验 UTF-8 大小（32 KiB）、版本、条目数和严格结构，再用目标宿主及当前布局解析候选。未知或不可用条目只在预览停用显示。解决冲突、必要时在本机明确确认覆盖程序输入，持锁再次核对布局和能力后，才替换自定义绑定并写入适用偏好。仅 macOS 来源到 macOS 目标且带值时导入 Option，未识别左右侧时保留目标值并说明，其他情况也保留目标值。文件与预览状态不写入存储。
- 单动作恢复删除该动作覆盖，冲突时保留整份现值。确认恢复全部清空当前键的绑定，关闭 `autoCopy`，移除 Option 覆盖并保留当前宿主有效的退出校准。损坏、错范围、超限或未知版本整份使用安全默认，原始值由显式恢复或重新校准时替换。无法读取存储时提示访问失败。
- Web 退出键只在试按区收到浏览器交付的候选键、用户确认且保存读回成功时启用。保存自动复制保留退出校准，重新校准保留有效自动复制值。整份配置缺失、损坏、版本不受支持或存储不可用时关闭自动复制。Web 没有有效校准时保持输出与菜单可访问并关闭终端输入。遇到无法识别的数据，开关写入失败并保留原值。桌面有效校准缺失时使用默认 Shift+Escape。桌面重新校准沿用同一试按与确认保存流程，持锁复核当前退出组合与候选绑定冲突，备份和恢复保留本机已保存组合。
- 浏览器本机工作台和托管 Web 各按 profile 和 origin 存储，Electron 使用 `persist:sigo-workbench` 分区。刷新或重启保留，不随退出账号删除，清站点数据后恢复默认并需重校 Web 退出键。设备偏好不进入账号、Companion 或 core。
- `sigo:computer-filter` -> 侧栏「全部电脑」筛选：`all` 或某台电脑的环境 id（`computers.ts`，SIGO-112）。下拉选择时写入；读回不是环境 id 时按 `all`，选的那台已不在账号里时显示全部。只有桌面登录账号后才用到，按设备保存，不随退出登录删除。
- `sigo:debug:space-switch` -> 工作台窗口的场景预热调试项（`space-switch.ts`）。值为 `canvas` 时关闭后台预热，其余值或无法读取时默认启用。窗口重新装配后生效。场景交接照常使用准备就绪的实时画布。
- `sigo:debug:tab-retention` -> `prewarm` 时工作台进入 core 后在后台预热其余标签（`retained-tabs.ts`，SIGO-174 原型）；其他值或读不到时按 `recent`，只复用最近看过的标签。没有界面入口，开发和性能验收（`terminal-prewarm.spec.ts`）手工写入，进入工作台时读一次。按设备保存。
- `sigo:dev-hud` -> `1` 时启用开发悬浮面板（按键延迟追踪、长帧、Host 链路计数；`features/dev-hud/dev-hud-runtime.ts` 的 `DEV_HUD_SWITCH_KEY`，SIGO-176）。没有界面入口，开发和性能验收手工写入，页面加载时读一次（改了要刷新）；其他值或读不到时关闭。生产构建同样默认关闭。按设备保存，不随退出登录删除。
- `sigo:new-terminal:last-run` -> `claude` / `codex` / `opencode` / `shell`，新建终端弹窗上次用的运行预设（`new-terminal.tsx`）。创建时写入（命令改成自定义时不写），下次打开时默认选中并标「上次用过」；读不到或坏值时默认 `claude`。按设备保存，不随退出登录删除。

`sessionStorage`（标签页内保留）：

- `sigo-relay-session:<服务 origin>:<environmentId>` -> 环境访问会话 token（AccessSession，只在加密响应头里下发，中继看不到）。写入方两处，都按响应里的 `session` 写或删（`null` 删除）：经中继的加密请求（`features/environment/relay-api.ts`）与远程 Host 通道打开时的 `screen-opened` 回执（`features/environment/screen-channel.ts`，SIGO-189）；key 形状由 `remote-connection.ts` 的 `relaySessionKey` 统一给出。
- `sigo-relay-approval:<服务 origin>:<environmentId>` -> 等待批准中的 `{ code, expiresAt }`（`remote-access.ts`）：本设备算出的核对码与请求到期时间，刷新后仍显示同一个码，被拒绝后显示「已拒绝」。不是凭据；批准、过期、取消或改用已受信连接时删除。
- `sigo-sign-in-return:<服务 origin>` -> 登录后要回到的应用内地址（path + search，`features/account/account-session.ts`）。未登录打开受保护页面时守卫把原地址带到 `/login?redirect=`，点第三方登录按钮时写入；第三方登录的落点固定是 Web 首页，交接回来后守卫取出、按应用内地址校验并删除。不是凭据（`sigo login` 的短码在 `/device?user_code=` 里，本身不能换会话）。

前一项是凭据，关闭标签页即消失；不要写入 `localStorage`。账号 Bearer token 是唯一放在 `localStorage` 的凭据，理由见上。

Cookie（跨会话保留）：

- `sigo_local_<实例标识>` -> 本机主人会话（43 字符 base64url），只在本机工作台（Companion 的 `127.0.0.1` 监听）上由 `/api/local/session` 兑换一次性 token 后下发：`Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`，没有 `Secure`（回环 http）。实例标识是状态目录真实路径的 SHA-256 前 24 个十六进制字符（`localOwnerCookieName`）：cookie 不按端口隔离，同一主机名上多个本机实例靠名字互不覆盖。是凭据；Companion 重启后服务端不再认它，页面提示用 `sigo open` 重新打开。

- `sidebar_state` -> `true` / `false`。`apps/web/src/ui/sidebar.tsx` 的 `SidebarProvider` 在用户切换侧栏时用 `document.cookie` 写入：`path=/; max-age=604800`（7 天），无 `HttpOnly` / `Secure` / `SameSite` 属性。只是 UI 偏好，不是凭据；损坏或缺失时按 `defaultOpen` 处理。

## 移动端 SecureStore

均存放在 `expo-secure-store`：

- 推送登记和登记的电脑使用 `WHEN_UNLOCKED_THIS_DEVICE_ONLY`。
- 推送密钥使用 `keychainService: "sigo.push"`、`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`，iOS 上存在 App Group 访问组 `group.sh.sigo.app`，锁屏时 Notification Service Extension 也能读（`plugins/notification-service/NotificationService.swift` 按 service `sigo.push:no-auth` 和同名 account 查询，改动两边同步）。
- 锁屏动作没送出的标记使用 `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`：锁着时点「标记已读」「1 小时后提醒」也要能记下。
- 最近打开的终端链接未显式传 `keychainAccessible`，使用平台默认。

- `sigo.push-registration.<sha256({"service","environmentId"} JSON)>` -> 该电脑的推送登记 UUID。
- `sigo.push-key.<registration>` -> 推送 AES-256 密钥。
- `sigo.push-computer.<registration>` -> 登记时的电脑 `{"service":<服务 origin>,"environmentId":…}`；点开提醒时据此经中继连回。
- `sigo.push-installation` -> 不支持实时活动的设备上，官方网关推送安装号（SIGO-83，`push-credential.ts`）；支持实时活动的 iPhone 直接用 `sigo.live-activity.installation`。
- `sigo.push-installation-secret.<安装号>` -> 官方网关推送安装的安装密钥（32 字节 base64url），`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`。只在登录自建服务时生成；退出自建服务的账号、网关确认删除安装后删掉。
- `sigo.live-activity.installation`、`sigo.live-activity.display-key` -> 锁屏实时活动的账号层安装号与展示密钥（SIGO-82，`live-activity-key.ts`），`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`。展示密钥只用于实时活动，不复用推送密钥；同一份另写在 App Group 文件（见下）。
- `sigo.push-pending-marks` -> 锁着时没能送出的通知动作 `[{"envelope":<密封信封>,"action":"read"|"snooze"}]`（最多 50 条，`notification-actions.ts`）。只含密文和登记号；回到前台补发成功后删除。
- `sigo.last-terminal-link` -> 最近打开的终端链接（`sigo://remote?…`），不是秘密但同库保存。
- `sigo.service` -> 用户在登录页选的自定义服务 origin（`account/service-choice.ts`）。切回官方时删除；读回值按 `readRelayOrigin` 校验，不合法时回到官方服务。不是秘密。
- `sigo.push-done-only-when-away` -> 设置页「完成 · 只在离开电脑时提醒」，`1` 开 / `0` 关；没有或读到别的值按开。下次推送登记时带给电脑（权威值在各电脑的 `notifications.sqlite`）。同上。
- `sigo.push-preference-pending` -> 改「只在离开电脑时提醒」后还没同步到的电脑，JSON `{<服务 origin>: [环境 id…]}`（`settings/push-preference-sync.ts`）。改开关时整服务覆盖为账号下全部电脑，补登记成功的电脑随即删掉；损坏时按空处理。平台默认 `keychainAccessible`，不是秘密，没有删除路径（随卸载清除）。
- `<前缀>_cookie`、`<前缀>_session_data` -> expoClient 保存的账号会话 cookie 与缓存（`account/account-client.ts`）。前缀按服务分开（`account/service-storage.ts`）：官方服务 `sigo`，其他服务 `sigo_<scheme>_<host>[_<port>]`。是凭据；退出登录时 expoClient 清掉。

## 移动端 App Group 文件

- `group.sh.sigo.app` 容器里的 `live-activity-key.json` -> `{"installation":<安装号>,"key":<展示密钥 base64>}`（SIGO-82）。主 App 的原生模块 `SigoLiveActivity` 写（`completeUntilFirstUserAuthentication`），锁屏实时活动的 Widget Extension 只读（扩展写 App Group 会得到 513）。放文件而不是钥匙串，因为 Widget 渲染时读钥匙串返回 `-25291`（SIGO-73）。每次 `liveActivityKey()` 都会重写，文件丢了下次打开 App 补回。

## 移动端设备钥

原生模块 `SigoDeviceKey`（`apps/mobile/modules/device-key`）。别名 = `sigo.device.<sha256(作用域)>`，作用域为 `relay:<服务 origin>|<环境 id>`（每台电脑一把）。

- iOS：`kSecClassKey`，`kSecAttrApplicationTag` = 别名，`kSecAttrTokenIDSecureEnclave`，访问控制 `WhenUnlockedThisDeviceOnly` + `privateKeyUsage`。钥串只存 Secure Enclave 包裹的引用，私钥不可导出。只有模拟器回退为钥串里的软件钥（`simulatorKeychain`），真机拿不到 Secure Enclave 直接失败。
- Android：`AndroidKeyStore` 别名，`PURPOSE_SIGN`、`secp256r1`、`SHA-256`；设备声明 StrongBox 时优先 StrongBox，分配失败退回 TEE。
- 删除时机：卸载 App 时随系统清除（iOS 钥串项在重装后可能残留，同别名会被继续使用）；App 不主动删除硬件钥。

## 外部与不覆盖

- **herdr-core**：终端、status、turn、父子关系、屏幕字节、转录和 `herdr-app` 布局文档都归 core。Sigo 只经协议读写；`contexts/layout` 的 schema 是访问契约，不是本地表。
- **未实现的云侧模型**：领域模型中的云端 `PresenceSnapshot` 与 `Delivery` 仍是目标，当前没有对应表或迁移，不要按领域模型补写。本文件的 `deliveries` 是 Companion 本地投递记录，网关的 `push_forwards` 只是转发记录，都不是那个云端聚合。
- **其他后端**：除云端 D1 外，仓库没有 Postgres、Redis、对象存储或消息队列。
- **配置与外部服务**：`BETTER_AUTH_SECRET`、OAuth 凭据、Expo/APNs/FCM、Electron/Chromium profile、OS 缓存都不在数据字典内。
- **线上契约**：`/contract` 的 zod schema 约束线上形状，不约束 SQLite 列。两者改动都需要各自复核。
- **移动端物理格式**：Keychain/Keystore 的加密与备份行为由系统决定，本仓库只验证了调用参数，未在真机读取底层文件。

## 验证方法

结构以真实实例为准。下面的命令只写临时目录，不读写 `~/.sigo`：

```sh
pnpm build
STATE=$(mktemp -d)
STATE="$STATE" node --input-type=module <<'JS'
const state = process.env.STATE;
const { Access } = await import("./contexts/access/dist/server.js");
const { loadEnvironmentId, loadRelayIdentity } = await import("./contexts/environment/dist/server.js");
const { Notifications } = await import("./contexts/notifications/dist/server.js");
const access = new Access(state);
access.createInvitation();
access.close();
loadEnvironmentId(state);
await loadRelayIdentity(state);
new Notifications(state, "https://exp.host").close();
JS
sqlite3 "$STATE/access.sqlite" ".schema"
sqlite3 "$STATE/environment.sqlite" ".schema"
sqlite3 "$STATE/notifications.sqlite" ".schema"
rm -rf "$STATE"
```

核对 `PRAGMA table_info`、`PRAGMA foreign_key_list`、`PRAGMA index_list` 与上文字段、外键、唯一约束一致。语义要读实际写路径，不能只看列名；例如 `notifications.sqlite` 的 `handled_at` 只有在 `run` 核对 core inbox 后才写。

云端 D1 用 Miniflare 验证：`pnpm --filter @sigo/relay-worker test` 把 `apps/relay/migrations/` 套到全新 D1 上跑写路径；结构以 `wrangler d1 migrations apply DB --local --persist-to <临时目录>` 后的 `.schema` 为准。

## 更新触发

出现以下任一变更，必须在同一个提交里更新本文件，并重跑「验证方法」：

1. 改任一 `CREATE TABLE`、列、唯一约束、外键或 `PRAGMA`。
2. 新增或删除存储文件、Durable Object、IndexedDB 数据库或 Web Storage key 前缀。
3. 改过期、清理、撤销、级联或保留策略。
4. 改加密字段、密钥保存位置或敏感数据边界。
5. 改 `InboxRequest`、`PushRegistration` 等会落库的 contract 形状。
6. 改 D1 schema：同一提交带上 `db:generate` 生成的迁移。
7. 引入新的迁移框架、schema 版本或生成器：重新评估本文开头「不生成」的结论。

不要在本文件复制完整 DDL 或逐列类型；类型以 `.schema` 输出和构造函数为准，本文件只保留语义与非显然边界。

## 为什么不采纳生成式数据字典

- **规模**：4 个 SQLite 文件、8 张表、31 列、6 个唯一索引；中继是 1 个 KV 前缀。人工清单可以在一屏内读完。
- **没有可提取的迁移源**：DDL 内联在 4 个 TypeScript 文件的构造函数里，没有 migration 目录、`user_version` 或 schema 版本表。生成器只能解析模板字符串，或 import 模块触发建库副作用；两者都比结构本身更难维护。
- **变化慢**：截至复核时只有 3 次建表提交（SIGO-3 的 access/environment、SIGO-11 的 relay identity 与中继 KV、SIGO-12 的 notifications）；SIGO-5 只改了撤销与会话写路径，没有改 DDL。为这个频率维护提取器、渲染器和一致性门不划算。
- **自动生成不解决主要问题**：价值在「谁写、何时删、密钥在哪、明文还是密文」；这些只能读写路径和测试。生成器仍要人工注解，还会多一份需要守门的产物。
- **守门成本**：要防字典落后，就得接入 `pnpm check` 或 CI；当前 `pnpm check` 的 lint、类型、构建和 Playwright 都不检查列清单。与其新增一个只为 26 列服务的门，不如在改动 DDL 的提交里按「更新触发」复核，并用真实实例输出作证据。

因此不新增 `.agents/skills/schema-docs/`，不提交 `schema.json`、`annotations.json`、渲染脚本或 HTML 产物。
