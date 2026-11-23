---
status: accepted
date: 2026-11-17
supersedes: []
amends:
  - 0188-bot-server-hosted-agent-key-execution-topology
  - 0206-mobile-installation-scoped-login-device-management
superseded_by: []
amended_by:
  - 0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback
  - 0325-session-assertion-revocation-queue-session-rate-limits-worker-dag
codified_in: []
---

# 0310. Bot 会话撤销改由 server 推送，取消 15 s 续租轮询

Date: 2026-11-17

## Status

Accepted（SIGLA-1906。triage 时大佬已拍板按票面方案走；实现细节经大佬授权按最佳实践代拍）。

**修订** [ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md) §2.7「与 server 的边界 = service binding RPC，单向 bot → server（server 不调 bot）」：改为双向，每个方向一个命名入口（见 §1）。ADR-0188 的其余条款不变，包括「`USER_DB` 只绑 server」「契约住 context 的 `/server` 门」。

**修订** [ADR-0206](./0206-mobile-installation-scoped-login-device-management.md) 第 19 行「空闲在线连接也必须失效，不能只等下一条用户消息再验」：推送成功时秒级断连，满足原文；推送失败时退化为「下一条消息复验即断」，这是 triage 时已确认的取舍（见 Consequences）。

[ADR-0262](./0262-bot-desktop-node-identity-enrollment-and-revocation.md) 在「Rejected」里否决过「给 server 加通知 bot 的 service binding」，理由是要打破单向边界、需要新 ADR。本文就是那份新 ADR。不过本文只覆盖聊天连接，桌面节点仍按 ADR-0262 §4 处理（见 §4）。

## Context

撤销前的做法：

- bot 在 `BotOwner` 上有聊天 WS 连接时，用 Agents SDK 的持久调度器挂一条 15 s interval（`checkSessionConnections`）。每次触发，对每条连接调一次 `SessionRpc.renewSessionConnection`，续 30 s 租约，写 USER_DB 的 `user_session_connections`。
- server 撤设备、撤会话或登出时只改 `user_sessions`，不通知 bot。bot 要等下一次续租失败才发现撤销，最多 30 s。
- `DELETE /me/devices/:id` 和 `/revocation` 只要租约还活着就回 `revoking`。

这样做的代价：每条在线连接（包括后台标签页）每 15 s 要唤醒一次 DO，外加一次跨 Worker RPC 和一次 D1 写，一天约 5.7k 次，随在线连接数线性增长，DO hibernation 基本失效。dashboard 上 BotOwner 的 29.35k 请求主要来自这里。

[ADR-0206](./0206-mobile-installation-scoped-login-device-management.md) 要求撤销后空闲的在线连接也必须失效，并且要给出可验证的断连时限。

## Decision

### 1. 拓扑：两个方向各一个命名入口

- bot → server：沿用 `SessionRpc`，用于验会话、读订阅数与活跃度、领额度、读榜单。契约 `UserSessionVerifier` 等住 `@sigla/users/server`。
- server → bot：新开 `SessionRevokeRpc`（`apps/bot/src/routes/sessionRevokeRpc.ts`），**只**用于推送会话撤销。契约 `BotSessionRevoker.closeSessions(userId, sessionIds)` 住 `@sigla/bot/server`，server 引入，不跨 app import。
- server 的绑定名是 `BOT_SESSIONS`，testnet / mainnet / local 各指向同 env 的 bot Worker（`sigla-bot-testnet` / `sigla-bot-mainnet` / `sigla-local-bot`）。server 不直接跨脚本绑 bot 的 DO 命名空间：入口先校验形状（`userId` 必须是 UUID，最多 100 个会话 id），再经 `BOT_OWNER.getByName(userId)` 调 DO 的 `closeSessions`。
- 发布顺序：两个 Worker 都已存在，service binding 指向现有 Worker 即可。改 `BotSessionRevoker` 契约时先发 bot（被调方），改 `SessionRpc` 契约仍先发 server。入口没上线或不可达时，推送失败只记日志（见 §2），所以任意顺序发版都不会让撤销失败。
- 🔴 本次上线（从租约版本切过来）的零中断顺序是 **bot → server → D1 0008**。旧版 bot 每 15 s 调 `renewSessionConnection`，新版 server 已删掉这个方法；如果先发 server，在 bot 发完之前，每条聊天连接都会在下一次续租时被 1013 踢掉、重连后再被踢。先发 bot 就没有这个问题：新 bot 只调旧 server 也有的 `verifySessionReference`，旧 server 不推送，撤销由兜底复验收口。testnet 实际按 server → bot 发的，部署窗口内有过这种抖动；mainnet 照 bot → server → D1 发。

### 2. server：会话结束统一收口

`apps/server/src/routes/users/sessions/sessionsEnded.ts` 的 `sessionsEnded(env, userId, sessionIds, now)` 是唯一收口，做两件事：作废这些会话挂着的待签（原 `endSessionRequests`），并推 bot 关掉它们的聊天连接。调用方共四类五处：

- 登出：`DELETE /auth/session`
- 撤会话：`DELETE /me/sessions/:id`
- 配对顶替：pairing redeem 的 `displacedSessionIds`
- 撤设备：`DELETE /me/devices/:id`。这一处原先**不作废待签**，现在补上；被结束的会话 id 由 `UPDATE … RETURNING session_id` 带回。

推送同步等待，上限 5 s。失败、超时或未绑定时只记 `bot_session_close_unconfirmed`，不让撤销或登出本身失败。

### 3. bot：聊天连接的会话闸

- 删除 15 s interval、`SessionConnections.check / closed`、连接 state 上的租约时刻 `expiresAt`。
- 建连：先把 `sessionId` 记到连接 state（`sessionVerified: false`），再向 server 验一次 `verifySessionReference`，通过后才标 `sessionVerified: true` 并收广播。先记标识是为了覆盖一个窗口：升级时验过会话、连接还没被接管，这期间到达的撤销推送也能按会话找到这条连接。
- 兜底复验：每条客户端消息进来时（`admit`）都向 server 直查一次会话，不缓存。会话失效时以 `BOT_WS_CLOSE.sessionInvalid` / `SESSION_INVALID` 关闭；server 不可达时以 1013 `SESSION_SERVICE_UNAVAILABLE` 关闭，客户端会重连。推送丢失时，靠这一步收口。
- 推送：`closeBySession(sessionIds)` 关掉 state 里 `sessionId` 命中的聊天连接，关闭码同上。
- 已部署的 DO 里可能还挂着旧的 `checkSessionConnections` interval。SDK 对未注册的回调只记一行 `not found`，照样按间隔续排，DO 仍会每 15 s 被唤醒。所以 `BotOwner` 启动时（`retireLegacy`）按名把这条撤掉。

### 4. 范围外：桌面节点

桌面节点连接仍按 ADR-0262 §4 处理：下发前复验，加 5 分钟批量巡检。`closeSessions` 不关节点连接。把节点也接到推送上，可以把「撤销后空连接最多留 5 分钟」缩到秒级，但不在本票范围内。

### 5. USER_DB

追加迁移 `0008_drop_session_connection_leases.sql`，删除 `user_session_connections` 及其索引。同时去掉以下几处对租约的使用：

- 设备列表 PROJECTION 的租约分支
- 登记设备时改写租约 `device_id` 的语句
- `maintainUserData` 的过期租约清理

`/me/devices/:id` 与 `/revocation` 的 `revoking` 只剩一种含义：推送撤订还没收口（`notificationsRevoked = false`）。DELETE 能走到末尾，说明撤订已经写下，所以直接回 `revoked`。

🔴 这条迁移是删表，发布顺序与「D1 先 apply」的惯例相反：先发新版 server 与 bot，再 apply 0008。旧版 server 的设备列表、设备登记和 cron 还读写这张表，旧版 bot 还在续租；先删表会让旧版设备列表 500，聊天连接也会因续租失败被 1013 踢掉。

triage 时的设想是改基线 `0001`、不追加迁移。但 USER_DB 之后又追加了 0002–0007，远端两网都已 apply 过基线，改基线不会删掉远端的表。所以按迁移只增不改的惯例追加 0008。

## Consequences

- 空闲的在线聊天连接不再周期唤醒 BotOwner，也没有每 15 s 一次的 RPC 和 D1 写，hibernation 恢复生效。
- 推送成功时，撤销在秒级生效：连接以 4001 关闭，其他会话的连接不受影响。
- 已知取舍：如果推送失败，而这条连接又一直空闲、不发消息，它没有断连上限。原因是闲置连接不再被复验，它只会收到所有者级广播（Run 帧、草稿状态），不会触发任何写。连接只要发出一条消息，就会被 `admit` 拒掉。失败的推送会留下 `bot_session_close_unconfirmed` 日志供告警。这一点放宽了 ADR-0206「空闲连接不能只等下一条消息再验」：推送成功时有时限，推送失败时时限退化为「下一条消息」。
- 每条客户端消息多一次 bot → server RPC 和一次 D1 读。消息由用户触发，量远小于原先的 15 s 轮询。
- 推送会经 `getByName(userId)` 唤醒该用户的 BotOwner；没开过 bot 的用户也会被实例化一次空 DO。登出和撤销都是低频操作，这个代价可以接受。
- server 多了一条指向 bot 的 service binding。mainnet 的 `sigla-bot-mainnet` 目前只是挂 secret 的占位 Worker，在 bot 上 mainnet 之前，推送会失败并记日志，不影响 server。

## Rejected

- **保留租约，只把间隔拉长**：唤醒次数和 D1 写入仍随连接数线性增长，撤销时限反而变长。
- **server 直接绑 bot 的 `BOT_OWNER` DO 命名空间**：跨脚本暴露 DO 的全部 RPC 面，入口没有地方做形状校验。改用命名入口 `SessionRevokeRpc`。
- **推送失败时让撤销回 5xx / `revoking`，等推送成功**：bot 发版或抖动会卡住登出和撤设备。兜底复验已经能保证撤销后连接拿不到新的轮次。
- **每条消息复验时缓存结果**：撤销后的那条消息还可能被放行，等于把租约换个名字留了下来。
