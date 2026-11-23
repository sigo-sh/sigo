# 交易关键路径 SLO 与告警

关键路径 span、SLO 目标、查询、告警规则与响应人（ADR-0317 §6，SIG-60）。告警规则以本文「告警规则」表为准，
`scripts/sentry-alerts.mjs` 把它幂等同步进 Sentry，不在 Sentry UI 手点。改阈值时先改脚本，再把 `--dry-run` 打印的表贴回本文。
`pnpm sentry-alerts:self-test` 逐行核对两边是否一致，CI 的 fixtures job 也跑这条检查。

## 关键路径 span

名字常量在 `@sigla/observability` 的 `CRITICAL_SPANS`，业务侧只调 `traceCriticalPath`。tracer 由各运行时门在 Sentry
初始化后装上，没配 DSN 时代码照常执行，不开 span。

关键路径 span 一律全采：tracer 以 `forceTransaction` 开 span，即使挂在 `http.server` / DO RPC / pageload 下也是独立 segment
（同一 trace、`parent_span_id` 不变），采样重新经 `tracesSampler` 命中 `trade.` / `funding.` / `bot.approval.` 前缀判 1.0，
不跟父级的 mainnet 0.1（SIG-45 review #2）。

| span | 落点 | 起止 | 算失败（`failure_kind`） | 不算失败（`outcome`） |
|---|---|---|---|---|
| `trade.order.submit` | `packages/shared-kernel` `/exchange` transport（两壳 `order` / `twapOrder`） | 请求发出 → 收到 HL 响应 | `network` / `timeout` / `http_5xx` / `http_4xx` / `unparseable` | `hl_reject`（`status:"err"` 或每条订单状态都是 `error`）、`abandoned`（用户中止） |
| `trade.sign.agent_approve` | 同上（`approveAgent` / `approveBuilderFee`） | 同上 | 同上 | 同上 |
| `funding.deposit.submit` | `contexts/funds` `executeDeposit`（Arbitrum legacy / CCTP）、`executeEvmToCore`（HyperEVM） | 金额校验通过后的切链 + 签名广播 → 拿到 tx hash | `broadcast`（RPC 拒收、gas 被涨穿、切链失败、非 hex 回执） | `user_rejected`（钱包拒签 4001）、`insufficient_funds`（gas 不够） |
| `trade.sign.builder` | `apps/server` `/api/builder/sign` | 请求进（过方法闸后）→ 响应出 | `http_5xx`、`internal` | 4xx（会话 / 限流 / 入参 / 白名单，调用方的问题） |
| `bot.approval.settle` | `contexts/bot` `ApprovalService.answer`（所有者 DO） | 答卡进 DO → 结算落库 | `internal`（执行器异常 / 被打断、答卡路径抛错） | `user_rejected`（拒绝）、`expired`（已过期 / 已答）、`abandoned`、`hl_reject`（执行器报告的业务失败） |

失败的 span 状态是 `internal_error`，带 `failure_kind`。用户侧结局的 span 状态是 `ok`，带 `outcome`。span 只能带白名单里的属性
`failure_kind` / `outcome` / `coin`，脱敏见 `packages/observability/src/scrub.ts`。下单失败的判定以 HL 官方响应形状为准：
<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>。

## 目标（28 天窗口，只看 `environment:mainnet`）

| 路径 | span | 项目 | 可用性 | p95（客户端测） |
|---|---|---|---|---|
| 下单 | `trade.order.submit` | sigla-web / sigla-mobile | ≥ 99.5% | ≤ 2s |
| agent 审批 | `trade.sign.agent_approve` | sigla-web / sigla-mobile | ≥ 99.5% | ≤ 2s |
| 入金 | `funding.deposit.submit` | sigla-web / sigla-mobile | ≥ 99.5% | ≤ 2s |
| builder 签名 | `trade.sign.builder` | sigla-server | ≥ 99.9% | ≤ 300ms |
| 审批结算 | `bot.approval.settle` | sigla-bot | ≥ 99.5% | — |

可用性 = 1 − 失败 span 数 / 全部 span 数。桌面渲染层跑同一套客户端代码，上报到 sigla-desktop，只在 Explore 里查、不建告警（见「告警规则」）。

`trade.order.submit` / `trade.sign.agent_approve` 把 HTTP 4xx（含 429 限流）也记为失败（`http_4xx`）：HL 的业务拒绝走 200 + `status:"err"`，非 2xx 是请求本身没被受理，属于我方或链路问题。

## 查询

在 Sentry **Explore → Traces（spans）** 里查，环境选 `mainnet`，时间范围选 28d：

- 可用性：查询 `span.name:<span>`，可视化 `failure_rate()`，可用性 = 1 − 结果。
- p95：同一查询，可视化 `p95(span.duration)`。
- 失败分布：查询 `span.name:<span> span.status:internal_error`，按 `failure_kind` 分组。
- 用户侧结局：查询 `span.name:<span>`，按 `outcome` 分组。
- 跨服务串联：从客户端 span 进 trace 视图。`trade.order.submit` 是客户端直连 HL，只有客户端 span。bot 审批的答卡请求经
  `sentry-trace` 头串到 `sigla-bot`。

## 告警规则

每条 SLO 分两档：10 分钟失败率 > 5% 记 critical，1 小时失败率 > 1% 记 warning。另有死信三条（server push 死信；bot / strategy 各自所有者 DO 的 outbox 死信），以及「新 issue」告警。

| 规则 | 项目 | 聚合 | 查询 | 窗口 | 阈值 | environment |
|---|---|---|---|---|---|---|
| [slo] trade.order.submit · sigla-web · 10m critical | sigla-web | `failure_rate()` | `span.name:trade.order.submit` | 10m | 失败率 > 5% | mainnet |
| [slo] trade.order.submit · sigla-web · 1h warning | sigla-web | `failure_rate()` | `span.name:trade.order.submit` | 1h | 失败率 > 1% | mainnet |
| [slo] trade.order.submit · sigla-mobile · 10m critical | sigla-mobile | `failure_rate()` | `span.name:trade.order.submit` | 10m | 失败率 > 5% | mainnet |
| [slo] trade.order.submit · sigla-mobile · 1h warning | sigla-mobile | `failure_rate()` | `span.name:trade.order.submit` | 1h | 失败率 > 1% | mainnet |
| [slo] trade.sign.agent_approve · sigla-web · 10m critical | sigla-web | `failure_rate()` | `span.name:trade.sign.agent_approve` | 10m | 失败率 > 5% | mainnet |
| [slo] trade.sign.agent_approve · sigla-web · 1h warning | sigla-web | `failure_rate()` | `span.name:trade.sign.agent_approve` | 1h | 失败率 > 1% | mainnet |
| [slo] trade.sign.agent_approve · sigla-mobile · 10m critical | sigla-mobile | `failure_rate()` | `span.name:trade.sign.agent_approve` | 10m | 失败率 > 5% | mainnet |
| [slo] trade.sign.agent_approve · sigla-mobile · 1h warning | sigla-mobile | `failure_rate()` | `span.name:trade.sign.agent_approve` | 1h | 失败率 > 1% | mainnet |
| [slo] funding.deposit.submit · sigla-web · 10m critical | sigla-web | `failure_rate()` | `span.name:funding.deposit.submit` | 10m | 失败率 > 5% | mainnet |
| [slo] funding.deposit.submit · sigla-web · 1h warning | sigla-web | `failure_rate()` | `span.name:funding.deposit.submit` | 1h | 失败率 > 1% | mainnet |
| [slo] funding.deposit.submit · sigla-mobile · 10m critical | sigla-mobile | `failure_rate()` | `span.name:funding.deposit.submit` | 10m | 失败率 > 5% | mainnet |
| [slo] funding.deposit.submit · sigla-mobile · 1h warning | sigla-mobile | `failure_rate()` | `span.name:funding.deposit.submit` | 1h | 失败率 > 1% | mainnet |
| [slo] trade.sign.builder · sigla-server · 10m critical | sigla-server | `failure_rate()` | `span.name:trade.sign.builder` | 10m | 失败率 > 5% | mainnet |
| [slo] trade.sign.builder · sigla-server · 1h warning | sigla-server | `failure_rate()` | `span.name:trade.sign.builder` | 1h | 失败率 > 1% | mainnet |
| [slo] bot.approval.settle · sigla-bot · 10m critical | sigla-bot | `failure_rate()` | `span.name:bot.approval.settle` | 10m | 失败率 > 5% | mainnet |
| [slo] bot.approval.settle · sigla-bot · 1h warning | sigla-bot | `failure_rate()` | `span.name:bot.approval.settle` | 1h | 失败率 > 1% | mainnet |
| [slo] push 死信 · sigla-server · 1h warning | sigla-server | `count()` | `error.type:[PushConsumerFailed,OutboxDeadLetter]` | 1h | 死信事件 > 0 | mainnet |
| [slo] outbox 死信 · sigla-bot · 1h warning | sigla-bot | `count()` | `error.type:OutboxDeadLetter` | 1h | 死信事件 > 0 | mainnet |
| [slo] outbox 死信 · sigla-strategy · 1h warning | sigla-strategy | `count()` | `error.type:OutboxDeadLetter` | 1h | 死信事件 > 0 | mainnet |

- 免费 Developer 档最多 20 条 metric 监控器（实测），所以客户端 SLO 只给 sigla-web / sigla-mobile 建监控器。桌面渲染层
  跑同一套代码、上报到 sigla-desktop，在 Explore 里用同一查询看，不另建告警。
- 「新 issue」告警不占 metric 监控器名额：告警「[slo] 新 issue」挂在每个项目自带的 issue stream 监控器上，mainnet 任一项目
  出现新 issue（`first_seen_event`）就通知，同一 issue 60 分钟内不重复。免费档没有异常检测，所以没有单独的「激增」阈值。
- 规则名都以 `[slo] ` 开头，脚本只增删改这些。上表全部规则连到同一个告警「[slo] 运营告警」。两条告警的通知动作相同，有两个：
  - 邮件发给活跃成员。
  - 同时走内部集成的 webhook，经中继转发到飞书（集成 id 见 `scripts/sentry-alerts.mjs` 的 `ALERT_APP_IDS` / `ALERT_RELAY`）。
- 验收需要在 testnet 触发时，用 `--env-override '<规则名>=testnet'` 临时改指 testnet，触发后不带这个参数再跑一次即复原。

## 告警送达：Sentry → 飞书

`apps/server` 的 `POST /api/ops/v1/alerts/sentry`（`src/routes/ops/opsSentryAlertRoutes.ts`）负责中继：

1. 用内部集成的 client secret（wrangler secret `SENTRY_WEBHOOK_SECRET`）校验 `Sentry-Hook-Signature`，算法是对原始请求体做 HMAC-SHA256。
   secret 没配回 503，签名不对回 401。
2. 只转发四项：标题、项目、级别、链接（链接只放行 `*.sentry.io`）。
3. 发到 `FEISHU_REDLINE_WEBHOOK`，即 bot 红线告警用的那个飞书群机器人，签名校验 secret 是 `FEISHU_REDLINE_SECRET`。
   没配飞书时只写 `sentry_alert_unrouted` 日志，回 202。

这条路由的门是签名，不走运营台的 Access JWT（Sentry 拿不到 Access 凭据），所以挂在 `opsRoutes` 之前，主机名也不限。

上线前一次性配置：

- 在 Sentry 建内部集成，勾选 Alert Rule Action，webhook 填 `https://<api 主机>/api/ops/v1/alerts/sentry`。
- 把集成的 client secret 录进 `SENTRY_WEBHOOK_SECRET`。
- 把飞书机器人录进 `FEISHU_REDLINE_*`。
- 把集成 id 写进 `scripts/sentry-alerts.mjs` 的 `ALERT_APP_IDS`，`node scripts/sentry-alerts.mjs` 重新同步规则。

现状（2026-11-19）：testnet 集成 192650、mainnet 集成 192667 都已建，两个 server Worker 的 `SENTRY_WEBHOOK_SECRET` / `FEISHU_REDLINE_*` 都已录。mainnet 发版前中继不在 `api.sigla.pro` 上，规则先走 testnet 中继；发版后把 `ALERT_RELAY` 改成 `"mainnet"` 并重新同步。

## 谁响应

| 级别 | 通知到 | 响应 |
|---|---|---|
| critical（10 分钟失败率 > 5%） | 飞书运营群 + 邮件 | 值班工程师 15 分钟内确认。先在 Sentry 按 `failure_kind` 看失败分布，再判断是 HL 侧故障（对照 HL status 页 / 官方前端）还是我方故障 |
| warning（1 小时失败率 > 1%、死信、新 issue） | 飞书运营群 + 邮件 | 工作时间内处理。死信先看 `event` / `errorClass` tag 与 DLQ 积压 |

v1 不做值班轮换，也不自建 SLO 看板，先用 Sentry Explore。
