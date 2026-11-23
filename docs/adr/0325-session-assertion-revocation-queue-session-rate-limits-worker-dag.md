---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0188-bot-server-hosted-agent-key-execution-topology
  - 0310-bot-session-revocation-pushed-from-server
superseded_by: []
amended_by: []
codified_in: []
---

# 0325. 会话断言本地验签、撤销改投 Queue、会话面统一限流、Worker 依赖成 DAG 并机检

Date: 2026-11-18

## Status

Accepted（2026-11-18，SIG-48 打磨会话代拍板，大佬授权「不背历史包袱、按最佳实践代拍板」）。

- **修订** [ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md) 与 [ADR-0236](./0236-billing-subscriptions-entitlements-and-revenue-ledger.md) 决策 13 中「会话每次直查、不缓存」「权益随每次会话验证下发」：bot / strategy / execution 改为本地验 server 签发的 60 秒会话断言，权益快照随断言下发。只有 §5 列出的动钱环节保留实时复验。
- **取代** [ADR-0310](./0310-bot-session-revocation-pushed-from-server.md) §1 的 server → bot 方向（`SessionRevokeRpc` / `BOT_SESSIONS` 删除）与 §3 的「每条消息直查 server」。撤销推送改投 Queue（§4）。ADR-0310 Consequences 里「推送失败时空闲连接无断连上限」的取舍随 §3 的惰性过期作废，最坏上限收紧到断言 TTL。
- **收口** [ADR-0318](./0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback.md) §3：`cycleAllowlist` 清零后从 `release.targets.json` 的 schema 中删除，环即红，不再有豁免。
- 与 [ADR-0320](./0320-trade-execution-environment-own-context-and-worker.md) 配套：strategy 的写入口改道 execution、`EXECUTION_EVENTS` Queue、密钥三根都以 ADR-0320 为准，本文不重定。会话断言签名密钥不属于 ADR-0320 §9 的三根之一，它只绑 `apps/server`。
- 与 [ADR-0319](./0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md) 配套：断言端点与 Queue 消息的形状住 `@sigla/users/contract`，消息解析宽进。

## Context

2026-11-17 全仓架构评审（SIG-48）。以下都只证到「代码这么写」：

- **service binding 成环**：bot → server（`SessionRpc`）、bot → strategy（`StrategyRpc`）、server → bot（`SessionRevokeRpc`）、strategy → bot（`StrategyWriteRpc`）、strategy → server（`SessionRpc`）。见各 `apps/*/wrangler.jsonc` 的 `services`。
- **会话每次直查**：bot / strategy 的每个 HTTP 请求（`apps/bot/src/routes/session.ts`、`apps/strategy/src/routes/session.ts`）和每条聊天帧（`BotOwner.verifySession`）都调 `SessionRpc.verifySession`，即一跳 RPC + 一次 USER_DB 主库读 + 一次 BILLING_DB 读（`apps/server/src/routes/users/sessionRpc.ts`、`apps/server/src/routes/billing/sessionEntitlement.ts`）。server 或 D1 抖动时 bot 全部 HTTP 回 503，聊天回 `service_unavailable`。
- **限流**：server 已在会话后的多数路由接 Rate Limiting binding（`USER_LIMIT_*`、`BUILDER_SIGN_LIMITER`，`middleware/userRateLimit.ts`）；未鉴权的公开读（prediction / market / builder）仍用 `middleware/ipRateLimit.ts` 的 per-isolate `Map`。bot 只在 webhook 与 Telegram 入口有 binding；strategy 没有任何限流。
- **重入**：bot → strategy → bot 的 `livePreflight` 回调（`contexts/strategy/src/application/deployment/livePreflight.ts`）靠 DO 等 I/O 时放开输入门才不死锁。ADR-0320 §6 改道后这条路径变成 bot → strategy → execution。
- 客户端拿到的会话是 1 小时不透明 access token（ADR-0249），server 凭哈希查 `user_sessions`；Worker 无法本地判断它是否有效。

Cloudflare 平台事实（官方文档，2026-11-18 读）：

- Rate Limiting binding：`period` 只能是 10 或 60 秒；计数按 Cloudflare 节点本地、最终一致，用于防滥用，不适合精确计费配额。<https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/>
- Queues：至少一次投递；消费失败按 `max_retries` 重试，超过后进死信队列（如配置）。<https://developers.cloudflare.com/queues/reference/delivery-guarantees/>、<https://developers.cloudflare.com/queues/configuration/dead-letter-queues/>
- Workers WebCrypto 支持 Ed25519 签名与验签。<https://developers.cloudflare.com/workers/runtime-apis/web-crypto/>

## Decision

### 1. 会话断言：客户端向 server 取，Worker 本地验

- **取**：`POST /api/user/v1/auth/assertion`，带 access token（Bearer），回 `{ assertion, expiresAt }`。登录与 `/auth/refresh` 的响应顺带一份断言，省掉冷启动多一跳。server 签发前照常查 `user_sessions` 与 BILLING_DB。
- **用**：客户端调 bot / strategy / execution 时带 `Authorization: Bearer <assertion>`；聊天帧的会话字段同样改带断言。access token 只发给 server。
- **验**：Worker 用公钥本地验签，不再为会话调 server。
- **理由**：
  - 对比「Worker 拿 access token 向 server 换断言并按 isolate 缓存」：那样 server 仍在每个 isolate 的冷路径上，断言也无法由客户端统一刷新。客户端持断言后，server 只出现在每分钟一次的刷新上。
  - 对比「把 access token 本身改成签名 token」：access token 寿命 1 小时，撤销延迟会从秒级退到 1 小时；缩短到 60 秒又会让 refresh token 流程每分钟跑一次。
  - 客户端只多一件事：一个单航班（single-flight）的断言源。它放在 users 的 `.` 门，两壳与 desktop 共用（§6）。

### 2. 格式与算法

- JWS compact（JWT），`alg = EdDSA`（Ed25519），header 带 `kid`。用 `jose` 库，不手写编解码。
- 非对称而不用 HMAC：验签方只持公钥，bot / strategy / execution 任一个被攻破都伪造不了别人的会话。
- Claims（schema 住 `@sigla/users/contract`，解析宽进）：

  | claim | 内容 |
  |---|---|
  | `iss` | `sigla-api-<network>` |
  | `aud` | `sigla-<network>`（单一 audience；testnet 断言在 mainnet 必拒，两网密钥也不同） |
  | `sub` | `userId` |
  | `sid` | `sessionId` |
  | `wal` | 会话钱包地址（bot 语言里的 master 地址） |
  | `cli` | 会话签发端 `mobile \| web \| desktop`（ADR-0197 能力表照旧按它查） |
  | `ent` | 可选，`SessionEntitlement`（`planKey` / `accessUntil` / `version` / `features`）。缺省 = 这次 BILLING_DB 没读到，执行方保留上一次的快照，语义同现状 |
  | `iat` / `exp` | `exp = iat + 60`；验签方允许 5 秒时钟偏差 |

### 3. TTL、刷新与过期

- TTL 60 秒，是撤销与权益变更的**最坏延迟上限**。
- 客户端在剩余 < 15 秒时刷新；收到 401 `ASSERTION_EXPIRED` 时强制刷新并重试一次。结账 / IAP 成功后客户端立即强制刷新，升级不用等满 60 秒。
- **聊天 WS 的惰性过期**：BotOwner 给每条聊天连接记 `assertionExp`，每个带断言的帧与新帧类型 `session.renew` 都会更新它。DO 向连接发任何帧前、收任何帧时，先检查 `assertionExp`，过期就以 `SESSION_EXPIRED`（新关闭码，客户端换断言后静默重连）关掉。不挂 alarm，不影响 hibernation（ADR-0310 要保住的性质）。效果是撤销后哪怕 Queue 丢了消息，60 秒后这条连接也收不到任何帧。

### 4. 撤销改投 Queue `SESSION_EVENTS`

- Queue `sigla-session-events-<network>`，死信队列 `sigla-session-events-dlq-<network>`。
- 生产者：server 的 `sessionsEnded`（ADR-0310 §2 的唯一收口）在 D1 提交后投 `{ type: "session.ended", eventId, userId, sessionIds, endedAt }`。投递失败只记 `session_ended_event_unsent`，不让登出 / 撤销失败。
- 消费者：bot，`BOT_OWNER.getByName(userId).closeSessions(sessionIds)`。关已关的连接是空操作，所以至少一次投递下天然幂等。`max_retries = 5`，进死信记日志并告警（ADR-0317 的 queue 上报）。
- 兜底：§3 的惰性过期。Queue 是秒级快路径，断言 TTL 是上限；两者都不依赖对方。
- 删 `SessionRevokeRpc`、server 的 `BOT_SESSIONS` binding 与 `BotSessionRevoker` 契约。消息 schema 由生产方拥有，住 `@sigla/users/contract`。
- 桌面节点连接仍按 ADR-0262 §4（下发前复验 + 5 分钟巡检），不接这条 Queue。
- 不用 outbox：断言 TTL 已经把投递失败的后果封顶在 60 秒，outbox 换来的只是把 60 秒再缩短。

### 5. 保留实时复验的环节

以下环节验完断言后，再调 `SessionRpc.verifySessionReference(sub, sid)` 实时复验，失败即 401：

- execution 的 `venue_write` / `live_deployment` 审批结算（ADR-0320 §5）。
- execution 的委托签发，以及放宽类写：调松额度、解除 kill switch、打开 / 调高 Routine 交易授权（ADR-0320 §2 / §7）。
- bot 桌面节点下发前复验（ADR-0262，不变）。

`SessionRpc.verifySession(bearer)` 在迁移完成后删除；`SessionRpc` 不再读 BILLING_DB。

### 6. 密钥与轮换

- 私钥：server 的 secret `SESSION_ASSERTION_SIGNING_KEY`（Ed25519 私钥 JWK，含 `kid`），每网一把，只绑 `apps/server`。
- 公钥：各验签 Worker 的 var `SESSION_ASSERTION_JWKS`（公开值，写在 `wrangler.jsonc`，按网络一份），验签时接受集合里任一 `kid`。
- 常规轮换分三次发布：①验签方 JWKS 加入新公钥；②server 换私钥；③下一次发布从 JWKS 删旧公钥。ADR-0318 的依赖序是 server 先发，第 ① 步保证验签方在 server 换钥前已认识新钥。
- 私钥泄露：同一次发布里从 JWKS 删旧公钥并换私钥。在途断言会被拒，客户端靠 401 强制刷新恢复。

### 7. 会话面限流

- 新包 `packages/rate-limit`（跨 context 复用、无领域不变量）：Hono 中间件 `limitByUser(binding)`（在会话 / 断言门之后，key = `user:<sub>`）、`limitByIp(binding)`（未鉴权入口，key = `CF-Connecting-IP`），以及给 DO 用的 `admit(limiter, key)`。超限回 429 `{ error: "RATE_LIMITED" }`。
- binding 缺失时：`ENVIRONMENT=local` 放行并打一行警告，其他环境 fail closed（503）。删掉 `ipRateLimit.ts` 的 per-isolate `Map` 与 `userRateLimit.ts` 的回退分支。
- 覆盖面：
  - server：未鉴权公开读换 `limitByIp`；`/auth/assertion` 先 IP 后用户双层；已有 `USER_LIMIT_*` 搬到新中间件。
  - bot：全部会话路由、WS 升级、换 ticket；BotOwner 对每个客户端帧 `admit`（每用户每 60 秒的帧数上限）。
  - strategy：全部会话路由。
  - execution：出生即接。
- 档位与数值写在各 Worker 的 `wrangler.jsonc`（`ratelimits`），绑定名按语义（`SESSION_READ_LIMITER` / `SESSION_WRITE_LIMITER` / `CHAT_FRAME_LIMITER` / `ASSERTION_LIMITER` / `PUBLIC_IP_LIMITER`）。这一层是防滥用；计费额度仍由各 DO 精确记账（ADR-0239）。
- wrangler 配置测试：每个挂了会话门的 Worker 在每个网络都声明了它引用的 limiter。

### 8. 依赖方向成 DAG 并机检

目标边（只算 `services`，ADR-0320 改道之后）：

```
bot      → server, strategy, execution
strategy → server, execution
execution→ server
server   → （无）
```

- 机检挂在 ADR-0318 §2 的 `scripts/release/targets.mjs` 单测上：建图后断言①无环；②`apps/server` 的 `services` 为空（server 是会话与用户数据的根，不调任何下游）；③`release.targets.json` 里出现 `cycleAllowlist` 键即红。
- Queue 生产 / 消费不进图：它不产生发布顺序上的同步依赖，形状兼容由 ADR-0319 的宽进与契约兼容测试兜。
- 重入问题随之消失：图无环，就不存在回调同一个 DO 的路径。

## Considered Options

- **断言由 Worker 侧换取并缓存** vs **客户端持断言**：见 §1，选后者。
- **HMAC 共享密钥** vs **Ed25519**：HMAC 让每个验签方都能签，选 Ed25519。
- **公钥从 server 的 JWKS 端点拉** vs **公钥写进各 Worker 配置**：拉取会把 server 放回依赖图，冷启动也多一跳。公钥是公开值，轮换低频，走发布即可。
- **撤销仍走 service binding，只改方向**：方向不能是 bot 拉（拉就是轮询，ADR-0310 已否决），只能 server 推，推就是环。Queue 是唯一既能推又不成环的做法。
- **聊天连接按 alarm 到期断开** vs **惰性过期**：alarm 每 60 秒唤醒一次 DO，正是 ADR-0310 删掉的开销。
- **限流放进 contract-kit 的描述符**：描述符是调用方与实现方共用的线上形状，限流是实现方策略，不放进去。

## Consequences

- 两壳与 desktop 多一个断言源，所有发往 bot / strategy / execution 的请求与聊天帧改带断言。签名活路径的鉴权变了（execution 结算、委托签发），须 testnet 两壳验（根 `CLAUDE.md`）。
- 撤销在 Queue 正常时秒级生效，最坏 60 秒；权益升级靠强制刷新即时，降级 / 到期最坏 60 秒。
- server 或 D1 抖动时，已在用的客户端还有不到 60 秒的余量；之后刷新失败，Worker 照旧回 401 / 503。可用性只是把「每次请求都依赖 server」降为「每分钟依赖一次」。
- 每网新增一个 Queue + 一个死信队列、一把签名私钥、若干 Rate Limiting namespace。mainnet 的预置由大佬做。
- 拆分批次见 SIG-48 子票。
