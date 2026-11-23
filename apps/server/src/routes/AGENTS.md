# apps/server/src/routes — 承载面与 route 契约

写 / 改 route 或调 middleware 顺序前读。壳级规则见 [`apps/server/AGENTS.md`](../../AGENTS.md)。

## 当前承载面

| 面 | 路由 | 为什么必须在服务端 |
|---|---|---|
| 不能进浏览器的密钥 | `/api/builder/v1/sign` | Polymarket builder API key 三元组做 HMAC 签名（ADR-0068） |
| 公开读聚合 | `/api/prediction/v1/*` | 把 N 次上游调用收敛成一次（ADR-0072） |
| 公开读代理 | `/api/market/v1/*` | 第三方行情源（CoinGecko）不能由浏览器直连：CORS / 逐用户打限流 / 无缓存层（SIGLA-429） |
| Mobile 用户数据 | `/api/user/v1/*` + USER_DB | 钱包证明登录、会话、公开资料、用户名和关注（ADR-0189；Mobile 接线另行交付）；关注图与计数在 SOCIAL_DB（SIGLA-1933，发版顺序见 `docs/runbooks/social-follows-migration.md`） |
| 扫码配对 + 设备会话 + 手机待签请求 | `/api/user/v1/pairings/*` · `/me/sessions` · `/me/sign-requests/*` · `/me/agent-removals` + DO `PairingSession` / `PhoneSignInbox` | 配对一次性 / 2 分钟 / 选错作废、先签者胜都要强一致；server 只中转已签 payload 与记录设备关联，不持私钥、不判定 agent 是否有效（ADR-0207） |
| 推送（成交提醒 + bot + 手机待签 + 模拟部署） | `/api/notifications/v1/*` + `NOTIFICATION_DB` / DO / Queue | 订阅 = 设备 × `user_id` × 种类（见 `push_kinds` 表；加种类 = 一条 INSERT，SIGLA-1924）：开通验一次 users 会话、之后只认管理凭据；Queue 消费推送意图按 `intentId` 去重、逐台发 Expo。不建立金融读模型，客户端点击后仍直连 HL（ADR-0174 2026-10-23 修订；staging 开、生产关） |
| 社交存储 + 私信 | `/api/social/v1/*` + `SOCIAL_DB` / DO `SocialDirectConversation` / `SocialInbox` | 社交图、群与频道目录、通知、举报、审计在 D1；消息正文与私信成员态每会话一个 DO（零 D1 读发送），会话列表投影每用户一个收件箱 DO；两条 WS 凭据走 `sigla.bearer` 子协议（ADR-0235 / ADR-0252）。mainnet 未绑 `SOCIAL_DB`，私信接口回 503 |
| 运营台 API | `/api/ops/v1/*`（只在 `OPS_HOSTNAME` 上，公共 API 主机 404）+ USER_DB `operators` / `ops_sessions` / `ops_audit` / `ops_access_log` | 平台级运营动作要按人鉴权：每请求按 `__Host-sigla_ops` cookie 查会话（`expires_at > now`）再现查运营人员目录，审计落到 `operatorId`；无共享 token（ADR-0369 §3 / §4；操作见 `docs/runbooks/social-moderation.md`）。例外：`POST /api/ops/v1/alerts/sentry`（Sentry 告警转飞书，SIG-60）门是 Sentry webhook 签名，不走会话门、不限主机名，见 `docs/agents/slo.md` |
| web CSP 违规上报 | `/api/csp-report/v1` | web 壳 CSP 是强制的，漏列的源在用户侧静默被拦，只有浏览器的违规报告能暴露；静态壳无服务端面，报告只能投到这里。只打结构化日志（`wrangler tail` 看 `csp-violation`），不落库（SIGLA-1397） |
| 订阅与计费 | `BILLING_DB` + `/api/user/v1/me/billing/crypto-orders` | Sigla 自己的营收账本（档位 / 权益 / 付费订阅 / 账本 / 加密预付 / 通道事件），Stripe / Apple webhook 验签与密钥只能在服务端；法币侧权威在 Stripe / Apple，本库是投影 + 对账。加密预付：下单接口 + `*/5` cron 拉收款地址 HL 账本入账（ADR-0236 修订，SIGLA-1932）；收款地址未配置时 503 |

## 写 route 的四条本地契约

- **方法不符回 405**：Hono 对「路径命中、方法不符」返 404，故路由一律 `app.all(path, methodGate("GET"|"POST"), …)`，不用 `app.get()` / `app.post()`。
- **CORS 先于一切业务门**：`corsMiddleware` 在 `methodGate` / 限流之前，否则 OPTIONS 预检被判 405；排在它前面的只有不拦请求的 `requestIdMiddleware`（trace id，ADR-0317）与 users 的 `Cache-Control` 头。它按路径与方法分派两条门：
  - 公开读端（前缀列表 `PUBLIC_READ_PATH_PREFIXES`）的 GET 及其 GET 预检，ACAO 钉 `*`。
  - 其他方法、`/api/builder/v1/sign` 与未知新路由走 allowlist：`@sigla/cors-policy` 按 `vars.SIGLA_ENV`（`local` / `staging` / `production`）判定，与 `apps/bot` 同一份策略（[ADR-0222](../../../../docs/adr/0222-worker-cors-policy-by-deploy-env-staging-allows-localhost.md)）；staging / local 放行 localhost 任意端口，production 永不放行。
  - `SIGLA_ENV` 漏配或非法 = 浏览器全被拦，是故意的早失败；修配置，allowlist 保持原样。
  - 🔴 **可缓存的响应 + 逐请求 ACAO 会串源**：CF 边缘只认 `Vary: Accept-Encoding`，而 RN / curl 那份响应没有 ACAO 头。公开读端钉 `*` 正是为此（ADR-0084 D5）。给任何会随 `Origin` 变的响应加缓存前，先过这一条。
- **进不进边缘共享缓存由响应自己声明**：`middleware/edgeCache.ts`（Cache API，ADR-0084 D5 订正 6 的 L2 层）只缓 **200 + `cache-control` 带 `public` + 无 `Vary`** 的响应。想被缓存照 `surfaceResponse` 发头；不想就不写 `public`。
  - ⚠️ 这一层不是 zone Cache Rule：Workers 跑在 cache 前面，dashboard 上配规则对本服务的响应无效（实测）。验收判据是自家 `x-sigla-cache: HIT|MISS`，不是 `cf-cache-status`。
- **时间只从 context 取**：`c.get("nowMs")`（由 `createServerApp({ now })` 注入）。直接读 `Date.now()` 的 route 对时间不可测。
