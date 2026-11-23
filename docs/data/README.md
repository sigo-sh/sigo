# 数据存储总览

Sigla 所有持久化存储都列在这里，每个存储一行。新建 / 改表前先读 [`CONVENTIONS.md`](./CONVENTIONS.md)（数据约定）；有表结构的存储，表 / 字段 / 聚合 / 写路径看各自的数据字典（`schema-docs` skill 生成）。

🔒 金融状态（订单 / 仓位 / 成交 / 资产 / 保证金）的权威源**永远**是 Hyperliquid L1，下表没有任何一个存储是金融权威源（ADR-0083）。

- **登记**：`scripts/schema-docs/stores.mjs`。`STORES` 是有字典的存储，`PENDING_STORES` 是待建字典的存储，`UNTABULATED_STORES` 是没有表结构的存储。
- **守护**：`pnpm arch:data-dictionaries`（已纳入 `pnpm arch:audit`）。`apps/*/wrangler{,.local}.jsonc` 里新增的 D1 / SQLite DO / R2 / KV 绑定，没有登记、没有出现在本表、或字典与迁移不一致，都会报红。
- **部署环境**：除特别说明外，staging 和 production 物理隔离，各用一份（约定 2）；下表的名字取 staging 配置。

## 有表结构的存储

| 存储 | 绑定 | 引擎 | 归属 context | 权威于 | 保留 | 敏感度 | 字典 |
|---|---|---|---|---|---|---|---|
| USER_DB | `USER_DB`（apps/server） | D1 `sigla-users-testnet` / `sigla-users-mainnet` | `users` | 用户身份、用户名、登录会话与设备、关注、收藏 | 用户以 deactivated_at 墓碑注销，跨存储编排待 SIGLA-1925；挑战 / 会话 / 连接由 5 分钟 cron 过期清理 | secret（`token_hash`）· personal | [user-db.md](./user-db/user-db.md) |
| SOCIAL_DB | `SOCIAL_DB`（apps/server；当前仅 local，远端待手动创建） | D1 `sigla-social-local` | `social` | 社交图、私信目录、群目录与成员关系投影（权威在 SocialGroup DO）、活动通知、举报 | 通知 90 天、审计和已决举报 1 年；其他见字典，清理用例后续交付 | personal | [social-db.md](./social-db/social-db.md) |
| BILLING_DB | `BILLING_DB`（apps/server；当前仅 local，远端待手动创建） | D1 `sigla-billing-local` | `billing` | 档位与权益目录、付费订阅、营收账本、加密预付订单、通道事件、运维授予与权益投影（ADR-0236；法币侧权威在 Stripe / Apple，本库是投影 + 对账） | 账本 / 订阅 / 授予永久；通道事件 1 年；加密订单过期 / 取消 90 天；清理 cron 后续交付 | personal（Stripe 邮箱、付款地址、事件负载） | [billing-db.md](./billing-db/billing-db.md) |
| SocialDirectConversation DO | `SOCIAL_DIRECT_CONVERSATION`（apps/server） | DO SQLite，每私信会话一实例 | `social` | 消息正文、附件元数据、表情、提及、置顶与同步头；私信成员 / 游标与 fan-out outbox | 消息行永久保留；软删清正文与卡片快照 | personal | [social-direct-conversation-do.md](./social-direct-conversation-do/social-direct-conversation-do.md) |
| SocialInbox DO | `SOCIAL_INBOX`（apps/server） | DO SQLite，每用户一实例 | `social` | 私信会话列表投影（每会话一行摘要 / 未读）与按用户 rev 事件日志 | 行随会话永久；事件日志 7 天或 1000 条 | personal | [social-inbox-do.md](./social-inbox-do/social-inbox-do.md) |
| SocialGroup DO | `SOCIAL_GROUP`（apps/server） | DO SQLite，每群一实例 | `social` | 群资料、成员行、频道目录、本群全部频道的消息定序与投影 outbox（ADR-0279）；连接在无状态的 SocialGroupFanout | 热窗口内消息行永久保留，冷历史归档 R2 待 SIGLA-2296 | personal | [social-group-do.md](./social-group-do/social-group-do.md) |
| NOTIFICATION_DB | `NOTIFICATION_DB`（apps/server） | D1 `sigla-push-testnet` | `apps/server` 推送面 | 推送设备、订阅、推送种类（参照表 `push_kinds`）、投递意图与回执（ADR-0174） | 见字典 | personal（推送 token） | [notification-db.md](./notification-db/notification-db.md) |
| BotOwner DO | `BOT_OWNER`（apps/bot） | DO SQLite，每个所有者一个实例 | `bot` | Bot / 线程 / Routine / Run / 模型凭证；交易审批只存投影（ADR-0083 · ADR-0188 · ADR-0320） | 所有者非活跃 180 天后整库 purge（`owner.purge_at` → `deleteAll()`）；Run 90 天 / 配额计数的清理方法已写好但**尚未接线**，见字典 | secret（API key 密文）· personal | [bot-owner-do.md](./bot-owner-do/bot-owner-do.md) |
| ExecutionOwner DO | `EXECUTION_OWNER`（apps/execution） | DO SQLite，每个所有者一个实例 | `trade-execution` | 委托授权（委托私钥密文）、交易策略与 kill switch、执行账本、交易审批结算、写审计、bot 申报的来源事实快照（ADR-0320，SIG-88） | 行不删除；所有者硬删的跨 Worker 清理待 SIG-92 / SIG-48 | secret（委托私钥密文、DEK）· personal | [execution-owner-do.md](./execution-owner-do/execution-owner-do.md) |
| StrategyOwner DO | `STRATEGY_OWNER`（apps/strategy） | DO SQLite，每个所有者一个实例 | `strategy` | 策略脚本 / 版本 / 运行配置 / 回测 / 模拟部署（ADR-0227） | 目前没有清理路径（脚本、版本、回测、部署事件都不删）；回测全量结果在 R2 `BACKTEST_RESULTS` | personal（用户脚本源码） | [strategy-owner-do.md](./strategy-owner-do/strategy-owner-do.md) |
| ArchiveCollector DO | `ARCHIVE_COLLECTOR`（apps/strategy） | DO SQLite，全局单例 | `strategy` | 行情采集游标、任务队列、HL 权重流水、盘中 1m（ADR-0227） | 权重流水保留两个 60 秒窗口；对账记录 / 序列 / 币表不清理；其余见字典 | internal | [strategy-collector-do.md](./strategy-collector-do/strategy-collector-do.md) |
| NotificationStream DO | `NOTIFICATION_STREAM`（apps/server） | DO SQLite（`fillWindows.ts` 用 `CREATE TABLE IF NOT EXISTS` 建表，没有版本数组） | `apps/server` 推送面 | 成交提醒的去重与合并窗口（只是派生，不是成交权威） | 窗口发出后即删；`seen` 按 TTL 裁剪；账户停用时整组删除 | internal（主钱包地址） | 待建（`PENDING_STORES`） |
| RecallEvalIndex DO | `RECALL_EVAL`（apps/bot，只在 staging 绑定） | DO SQLite（`openOwnerDatabase` 建表，结构同 BotOwner DO），一份快照一个实例 | `bot` nightly 召回评测（SIGLA-2021） | 冻结的合成快照灌成的回读索引（FTS5 + bm25），不含任何用户的线程与凭证 | 快照换了就换实例（DO 名 = 快照哈希）；旧实例无清理路径 | internal（合成数据） | 待建（`PENDING_STORES`），表结构见 [bot-owner-do.md](./bot-owner-do/bot-owner-do.md) |

## 没有表结构的存储

| 存储 | 绑定 | 引擎 | 归属 context | 键空间 | 保留 | 敏感度 |
|---|---|---|---|---|---|---|
| PairingSession DO | `PAIRING_SESSION`（apps/server） | DO（只用 `ctx.storage` KV API） | `users` 扫码配对（ADR-0207） | 单键 `state`：一次配对会话 | 2 分钟有效；进入终态 60 秒后由 alarm `deleteAll()` | internal |
| SocialGroupFanout DO | `SOCIAL_GROUP_FANOUT`（apps/server） | DO（无持久状态；只持 Hibernation WebSocket） | `social` 群扇出分片（ADR-0279 §2） | 无存储键：连接身份在 WS attachment（userId / 角色快照） | 分片随时可丢，客户端重连即恢复 | internal |
| PhoneSignInbox DO | `PHONE_SIGN_INBOX`（apps/server） | DO（只用 `ctx.storage` KV API） | `users` 手机待签请求（ADR-0207） | `request:<requestId>` 待签请求；`removals` 待撤销 agent 队列 | 已处理的请求保留 10 分钟、撤销记录保留 1 小时后删除 | internal（只中转已签 payload，不持私钥） |
| 行情归档 | `MARKET_ARCHIVE`（apps/strategy） | R2 `sigla-strategy-market-archive`；**两个部署环境共用一个桶**：公开 mainnet 行情，只有 production 写 | `strategy` | `candles/<coin>/<interval>/<YYYY-MM>.json` · `candles/<coin>/1m/<YYYY-MM-DD>.json` · `funding/<coin>/<YYYY-MM>.json` · `markets/<coin>.json` · `revisions.json` · `coverage.json` · `minute-coverage.json`（连续 1m 已写进 R2 的范围，SIG-206） · `inactive-markets.json`；修订版 `*.r<N>.json` | 行情分块按修订号出新对象，不删除；索引随采集更新 | public |
| 回测结果 | `BACKTEST_RESULTS`（apps/strategy） | R2 `sigla-strategy-results-testnet`（按部署环境各一个） | `strategy` | `backtests/<backtestId>.json`：权益曲线 / 成交 / 跳过的订单 / 规则通知事件 | 写一次不再改，随回测记录保留 | personal |
| BotComputer DO | `COMPUTER`（apps/bot） | DO SQLite（`new_sqlite_classes`），每所有者一实例，挂容器（`scheduling_policy: durable_object`） | `bot` 云电脑（ADR-0254） | 不建表，只用 `ctx.storage` 同步 KV API：单键 `computer.state` = `ComputerSavedState`（`contexts/bot/src/domain/calculators/computer/computerStandby.ts`：是否待机、最新 snapshot 的 id / 镜像版本 / 保存时间、最新 R2 工作区备份记录、在用 Run → 最后调用时间、最后活动时间，SIGLA-2199）+ 入待机 alarm。容器 rootfs 在镜像仓库 snapshot（`rootfs-snapshot-*` / `rootfs-set-*`，只留最新一份），`/workspace` 在 R2 `COMPUTER_WORKSPACE`。结算游标 / 封禁标记随 SIGLA-2201 / 2207 加，若建 SQLite 表届时改建字典 | 常驻到重置 / 硬删（`destroy()` 随 SIGLA-2207 加）；snapshot 另受平台 30 天 TTL | internal（只有 id / 时间戳；工作区文件在容器与 R2 里） |
| TelegramIdentity DO | `TELEGRAM_IDENTITY`（apps/bot） | DO SQLite（`new_sqlite_classes`），DO 名 = `telegram:<Telegram 数字 user id>`，一个 Telegram 账号一实例 | `bot` Channel（ADR-0306 §3） | 不建表，只用 `ctx.storage` KV API：`owner` = 绑定该 Telegram 账号的所有者 id；入站闸门（SIGLA-2473）`window` = 本分钟计数与是否已提示超限、`unbound_hinted_at` = 上次回未绑定 / 停用话术的时刻（每小时至多一次）。所有者 DO 的 `channel_identities` 是权威，本 DO 只是 `from.id → 所有者` 的反查索引（webhook 入站热路径），绑定时两边各写一次（SIGLA-2467） | 常驻；解绑 / 清除所有者数据时 `release` 清空整个实例（SIGLA-2473）；未绑定陌生人只留话术时刻 | personal（Telegram user id ↔ 所有者 id 的对应关系） |
| 云电脑工作区备份 | `COMPUTER_WORKSPACE`（apps/bot） | R2 `sigla-bot-computer-testnet` / `sigla-bot-computer-mainnet`（按部署环境各一个；mainnet 待建） | `bot` 云电脑（ADR-0254 §4） | `<ownerId>/<backupId>.tar.zst`：`/workspace` 的 `@cloudflare/sandbox` DirectoryBackup 归档（tar+zstd），记录存 `BotComputer` 的 `computer.state` | 每次入待机写新对象，新记录落盘后删旧的，每所有者只留最新一份；保留到重置 / 硬删 | personal（用户 / bot 在云电脑里写的文件、用户上传） |
| 冷归档正文 | `BOT_ARCHIVE`（apps/bot） | R2 `sigla-bot-archive-testnet` / `sigla-bot-archive-mainnet`（按部署环境各一个；mainnet 待建） | `bot` 长线程冷归档（ADR-0328） | `owners/<ownerId>/bots/<botId>/archive/<generation>.json.gz`：每次搬家一代，gzip JSON `{ v: 1, messages }`（根 → 叶，附件已水合的 UIMessage + 元数据）；位置索引在 BotOwner DO 的 `bot_archive_messages` | 永久保留（ADR-0242 §1）；connector 留存 / skill 硬删时整代改写；删 bot / 硬删所有者按前缀删 | personal（线程原文） |
| Bot 运行配置 | `BOT_CONFIG`（apps/bot） | KV（按部署环境各一个） | `bot` | `paused` · `quota` · `hlRedline`（`contexts/bot/src/domain/value-objects/botConfig.ts`） | 运营手改，常驻 | internal |
| 用户头像 | `USER_MEDIA`（apps/server） | R2 `sigla-media-testnet` / `sigla-media-mainnet`（按部署环境各一个）；公开读走自定义域 `media.testnet.sigla.pro` / `media.sigla.pro`，本地为 Worker 读路由 | `users` | `avatars/<userId>/<随机>.<jpg\|png\|webp>`：key 不可变、长缓存；库里 `users.avatar_kind='upload'` + `avatar_key` 指向它 | 换头像后写新 key 再删旧对象；移除头像删对象；注销时 `AvatarStore.deleteAllFor(userId)`（SIGLA-1925 第 7 步调用） | personal（用户上传照片，v1 不做内容审核） |
| 私信图片 | `DM_MEDIA`（apps/server） | R2 `sigla-dm-media-testnet` / `sigla-dm-media-mainnet`（按部署环境各一个）；**私有桶、无自定义域**，只经 Worker 校验会话成员后读取；缩略图走 `IMAGES` binding（Image Transformations） | `social` | `dm/<conversationId>/<上传票据>`：上传票据一次性，随消息写入 `SocialDirectConversation DO.message_attachments`；举报证据副本 `dm-evidence/<reportId>/<position>`；对象 key 不出 Worker | 撤回消息即删原件；双方都清空到某条后删该段；过期未用票据与孤儿对象由会话 DO 每小时清扫（alarm / 上传触发）。举报证据副本随举报行保留 1 年（SIGLA-2147） | personal（私信图片，客户端压缩去 EXIF；上传过 CSAM 扫描） |
| 群对象 | `SOCIAL_GROUP_BUCKET`（apps/server） | R2 `sigla-social-groups-testnet` / `sigla-social-groups-mainnet`（按部署环境各一个）；**私有桶、无自定义域**：公开群全体成员频道的图片经 Worker 验 HMAC 签名读（不唤醒群 DO、公开缓存 ≤ 签名剩余期），私密群 / staff 频道经群 DO 校验读者后读；缩略图走 `IMAGES` binding | `social` | `group-media/<groupId>/<channelId>/<uploadUlid>`（图片，上传票据一次性，随消息写入 `SocialGroup DO.group_message_attachments`）；`group-archive/…`（归档段，SIGLA-2296）；`group-evidence/<reportId>/<position>`（举报证据副本，SIGLA-2306）；对象 key 不出服务端 | 图片随消息存续：删消息与过期未用票据经群 DO `media_delete_outbox` 由 alarm 删对象；群删除时整前缀删（编排归后续票） | personal（群图片，客户端压缩去 EXIF；上传过 CSAM 扫描） |
| turbo 远程缓存 | `ARTIFACTS`（apps/turbo-cache） | R2 `sigla-turbo-cache`（APAC，只有一个，不分部署环境；ADR-0316 §4） | 无（CI 基建） | `<teamSlug>/<hash>`（team 恒为 `sigla`）：turbo task 产物 tar；customMetadata `duration` / `tag` 回放 `x-artifact-duration` / `x-artifact-tag`。东京 ducktors 时代写入的对象同布局、无 customMetadata | 桶生命周期 30 天删对象、1 天清未完成分片上传；清空 = 删 `sigla/` 前缀 | internal（构建 / 测试日志与产物，不含用户数据） |

## 规划中

这些存储的表结构已由各自的票定稿，**部署时同一个 PR 交付字典**（约定 12），并登记进 `stores.mjs`：

| 存储 | 引擎 | 归属 context | 票 |
|---|---|---|---|
| STRATEGY_DB · 策略快照 R2 | D1 + R2 | `strategy` | SIGLA-1928 |
