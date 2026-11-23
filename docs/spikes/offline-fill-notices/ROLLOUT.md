# 离线成交提醒：运行与验收

> ⚠️ **已被取代（2026-10-24，SIGLA-1662）**：钱包 SIWE + 设备证明的 challenge / bindings 协议与 `notification_*` 表已退役，改为 users 会话开通 + 管理凭据、`push_*` 四张表与 Queue 意图投递。现行口径见 [ADR-0174「2026-10-23 修订」](../../adr/0174-offline-fill-notices-product-scope-and-authority-boundary.md) 与 `apps/server/src/routes/notifications/`；本文只作 pilot 历史记录。

2026-10-14 · SIGLA-721 / SIGLA-722。代码已实现免费 testnet pilot；此文是启用步骤，不表示已部署或通过真机推送验收。

首次配置、Apple 管理同伴交接与 iPhone 测试，请先看 [配置手册（含 Apple 操作与交接单）](./SETUP-HANDBOOK.md)。本文保留后端绑定、运行与完整发布验收细节。

## 当前交付与边界

- HL 公共 `userFills` / `userFillsByTime`，整个部署最多 5 个不同主钱包；同钱包多安装共用一个订阅。一个 SQLite DO 协调全部账户，不能通过加实例绕开配额。
- Worker 的 `NOTIFICATIONS_ENABLED` 和 iOS / Android 构建开关均默认 false。主网强制不开放。
- EOA 主钱包首次签 SIWE；管理与撤订凭据由手机生成，先写 SecureStore，server 仅存 SHA-256。签名后还须收到本次设备验证推送，避免用自己的钱包替别人的 token 注册。
- 设备验证是静音 alert，在 App 前台由 handler 隐藏。若验证期间离开 App，系统可能显示「验证通知」；不能用 iOS data-only 推送冒充 `willPresent` 接收事件。此行为依据安装的 Expo 57.0.22 iOS emitter 源码，仍须真机确认。
- token 轮换用当前绑定管理凭据，再做设备证明；不自动重签钱包。平台已报告旧 token 失效并撤销绑定时，需要用户重新开启。合约钱包 EIP-1271 首版未支持。
- 固定首事件起 30 秒窗口；首次开启前的历史不进入窗口。每个设备只获得其开启后事件。发送时再核对绑定、token 和原事件 5 分钟期限。
- Queue 仅放 delivery ID。D1 CAS 抢发送权；明确限流可重试，超时/5xx/崩溃形成 `unknown`，不盲目重发。取舍是可能漏提醒，避免主动制造重复；不承诺 exactly-once。
- 手机先停用并保存最小撤订任务，再退出身份；断网后靠前台/恢复联网重试。平台清通知、注销 token、server 撤订分别执行。已提交 Expo 的通知不可召回。
- 通知 payload 仅类型、coin、testnet、随机绑定 ID、通知 ID、版本、期限。客户端白名单投影；金融字段即使混入也被丢弃。Spot / Perp 用当前 HL 市场数据定位，Outcome 进入当前只读详情；不存在的市场显式提示，不落到 BTC。

## API 与存储

| API | 授权及语义 |
| --- | --- |
| GET `/api/notifications/capabilities` | 公开能力查询；不包含钱包数据 |
| POST `/api/notifications/challenge` | 安装、owner、token、locale、候选绑定 ID、两种随机凭据；IP/token 限流，返回 3 分钟 SIWE。轮换可附 previousBindingId + 旧管理 bearer |
| POST `/api/notifications/bindings` | 新管理 bearer + challengeId；第一次提交 signature 发送设备证明，第二次提交 deviceProof 原子激活。候选绑定 ID 保证结果丢失可撤回 |
| GET `/api/notifications/bindings/:id` | 管理 bearer；active 与 listening |
| POST `/api/notifications/bindings/:id` | 管理 bearer；仅更新 locale，不能换 owner/token |
| DELETE `/api/notifications/bindings/:id` | 该代管理或撤订 bearer；原子作废 pending challenge 与绑定；旧代不能撤新代 |

API 全部 `no-store`。钱包签名不用于交易，也不沿用 Strategy Studio JWT。外部钱包经现有 `ensureWalletChain` 处理 Arbitrum Sepolia；embedded 钱包按现有能力谓词直接签指定 SIWE 域。两条钱包腿均须真机 QA。

D1 migration：`apps/server/migrations/0001_notifications.sql`。已撤销绑定、投递记录、challenge 保留不超过约 24 小时供幂等和诊断；过期 challenge 的 token/消息在下一次维护时擦除。DO 去重窗口最多 5 分钟，账户解绑后下次同步清理其窗口；不建立成交账本。凭据和地址不进 Queue 或结构化投递日志。

## 本地验证

仓根用 Node 24 与 pnpm：

```sh
pnpm -F server test
pnpm -F server check-types
pnpm -F server lint
pnpm -F mobile test
pnpm exec tsc --noEmit -p apps/mobile/tsconfig.json
pnpm exec tsc --noEmit -p apps/mobile/tsconfig.test.json
pnpm react-doctor --scope changed --project mobile --base HEAD
pnpm -F server i18n:extract
pnpm -F server i18n:compile
```

本地数据库：在 `apps/server` 执行 `pnpm exec wrangler d1 migrations apply sigla-notifications-local --local --config wrangler.local.jsonc`。本地配置的 database ID 只供模拟；不能用于远端部署。`wrangler types --config wrangler.local.jsonc --strict-vars false --env-interface NotificationWorkerBindings src/worker-configuration.d.ts` 生成 Workers 类型；不要手改。

临时探针、采样 JSON、截图和执行日志统一留在已忽略的 `.test-evidence/`，不提交到代码仓库。自动化测试代码、配置步骤和发布验收要求随实现保留。

## 启用前需要的配置

本次没有创建远端资源、写密钥或发布 Worker。不得把当前默认关闭的配置当作已运行服务。

1. 在 testnet Worker 所在 Cloudflare 账户创建 D1 `sigla-notifications-testnet`、Queue 同名；记录 D1 实际 UUID。保留现有 builder / CORS 配置。
2. 将以下字段并入 `apps/server/wrangler.jsonc` 的 testnet 顶层；不要并入 `env.mainnet`。实际 UUID 必须替换占位值后才能部署。

```json
{
  "d1_databases": [{"binding":"NOTIFICATION_DB","database_name":"sigla-notifications-testnet","database_id":"REPLACE_WITH_REAL_UUID","migrations_dir":"migrations"}],
  "durable_objects": {"bindings":[{"name":"NOTIFICATION_STREAM","class_name":"NotificationStream"}]},
  "migrations": [{"tag":"notification-v1","new_sqlite_classes":["NotificationStream"]}],
  "queues": {
    "producers":[{"binding":"NOTIFICATION_QUEUE","queue":"sigla-notifications-testnet"}],
    "consumers":[{"queue":"sigla-notifications-testnet","max_batch_size":10,"max_batch_timeout":1,"max_retries":3,"max_concurrency":1}]
  },
  "triggers":{"crons":["* * * * *"]}
}
```

3. 按 server 部署 skill 执行远端 D1 migration、部署与 secret 注入。只给该 Worker 注入 `EXPO_ACCESS_TOKEN`；在 Expo 控制台启用 enhanced push security，凭据所属 project 与 App 的 EAS project 必须一致。客户端永远不配置这个 secret。
4. 在 EAS 配置 iOS APNs 与 Android FCM v1 凭据。Android 配置相应 Google services 文件；不要提交凭据文件。Expo project 已有 ID 不代表这些凭据已验收。
5. 设置 testnet `NOTIFICATIONS_ORIGIN=https://api.testnet.sigla.pro`，手机 API origin 与它一致。先在受限测试 build 开对应 `EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS` 或 `...ANDROID`，并在测试 Worker 打开 `NOTIFICATIONS_ENABLED=true`。通过下面平台矩阵后才发布该平台开关。
6. 新 native module 必须 prebuild / pod install / 重编。`dev-slot ios start --build` 只负责编译已有工程，新增 plugin 时先更新 native 工程。开发脚本 stdout 有缓冲上限；如构建日志太大，用本机临时 xcodebuild wrapper 把完整日志写文件，保留真实退出码；不修改用户的 dev-slot 改动。

免费数据源不等于零后端账单；持续出站 WS 的 DO 不能 hibernate。成本与扩容候选见 `PROVIDERS-AND-PRICING.md`。测试期间同一 Expo project 仅此 testnet sender，验证推送和 fill 共享 100 条/秒保守预算；新增其它 sender 前必须合并项目限流。

## 运行诊断与回滚

- 定时任务每分钟补扫，活跃 DO 每 30 秒维护；实际窗口 due time 更早时单独 alarm。失败在 Worker log 中以 `notification_stream`、`notification_send`、`notification_receipt`、`notification_consumer_failed` 等事件输出，不记录原始 HL 帧、token、签名或钱包地址。
- 观察 `GET bindings/:id` 的 listening、DO health、D1 `notification_deliveries` 的 status/reason。`ticket` / `accepted` 仅表示 Expo / 下游受理，不代表手机已显示。
- 为连续断线、恢复失败、`unknown` 增长、receipt 错误与容量拒绝配置平台告警；本次未接外部告警渠道。恢复接口同毫秒满页会报警并保留欠账，不递增毫秒而静默跳过。
- 停用：先置 server 开关 false，再回滚客户端开关；保留 D1/DO/Queue 绑定和 scheduled 清理，撤订端点仍须可用。未发送任务会自然过期，重新开启不补超过 5 分钟的旧事件。不能用删库代替安全回滚。
- 付费迁移只替换 `fillSource.ts` 的监听、补查与归一化；用与原源一致的事件键做重叠去重并重验恢复。无需改 App 绑定协议，不承诺只换 URL。

## 发布验收尚未完成

- iOS 真机：两种钱包首次开启、取消授权/签名、前台 toast 无声音/震动、后台及杀进程接收与正确跳转。
- Android：native build、FCM 凭据、通知权限/静音 channel、后台/杀进程及点击。Android 平台开关保持 false。
- 双设备同钱包、token 轮换、重装、离线退出后再联网、旧通知点击、服务重启、真实 Expo receipt 与告警。
- 非 Sigla 下单，以及 Spot / HIP-3 / Outcome / TP/SL / TWAP / 强平 / backstop / ADL 的充分账户流对照样本；未取到的类别不得宣称已验证。
- 不进行主网签名/成交验收；本实现没有开放主网。
