---
status: accepted
date: 2026-11-17
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0317. 全端错误上报走 Sentry：白名单脱敏统一在 `packages/observability`，trace 经显式 `TraceCarrier` 穿过跨 Worker RPC 与 Queue

Date: 2026-11-17

## Status

Accepted（2026-11-17，SIG-45 代拍板，依据大佬「按最佳实践定、不背历史包袱」授权）。

## Context

web / mobile / desktop 三壳与 server / bot / strategy 三个 Worker 没有任何线上错误上报：mobile `reportBoundaryError` 只在 `__DEV__` 下 `console.error`；`apps/server` 没有 `observability` 块、没有 `app.onError`，只有 `/api/user/v1` 给响应打了随机 `X-Request-Id`；queue 消费端 `max_retries: 5` 无死信，`catch {}` 不记错误类。跨 Worker 调用有四条 service binding RPC（bot→server `SessionRpc`、strategy→server `SessionRpc`、strategy→bot `StrategyWriteRpc`、server→bot `SessionRevokeRpc`）和一条 Queue（bot / strategy / server → `sigla-push-*`），一次用户操作的错误散落在多个 Worker 日志里无法串起。

产品是钱包自托管的交易 Agent：master 地址、订单内容、聊天内容、签名都不能离开我们的系统边界。

## Decision

1. **厂商 = Sentry SaaS**。一个组织，按运行时分 6 个项目：`sigla-web`、`sigla-mobile`、`sigla-desktop`、`sigla-server`、`sigla-bot`、`sigla-strategy`。网络不分项目，用 Sentry `environment`（`testnet` / `mainnet`；本地 dev 不初始化）。`release` = `<project>@<版本>+<构建号或 git sha>`。
2. **DSN 注入**：客户端按构建期公开变量注入——web / desktop renderer 用 `SIGLA_PUBLIC_SENTRY_DSN`（前缀入口天然过 vite，turbo `build.env` 必须同时声明，受 `scripts/build-env-allowlist.mjs` 双白名单闸约束）；mobile 用 `EXPO_PUBLIC_SENTRY_DSN`，钉在 `eas.json` 各 profile；desktop main 进程读打包期常量。Worker 用 `SENTRY_DSN` wrangler secret（每网络每 Worker 一份）。**DSN 缺失 = SDK 不初始化**（no-op，启动打一条 `telemetry_disabled` 结构化日志），代码先合、账号后开。
3. **脱敏 = 白名单，单点实现，机检兜底**。`packages/observability` 的 `.` 门导出纯函数 `scrubEvent` / `scrubBreadcrumb` 与 `buildSentryOptions(runtime)`；后者固定 `sendDefaultPii: false`、关 Session Replay、关 console breadcrumb，并把 `beforeSend` / `beforeSendTransaction` / `beforeBreadcrumb` 接到脱敏函数。事件只保留：异常类型、栈帧（文件 / 函数 / 行列，不带 `vars`）、经正则遮蔽并截断到 200 字符的异常消息、路由模板、release / environment / runtime、`user.id = hashUserId(user_id)`（`sha256("sigla-user:" + user_id)` 前 16 hex）。`request.data` / cookies / headers / query / `extra` / 未登记的 `contexts` 与 tags 一律丢弃。消息遮蔽项：0x 开头 ≥40 hex（地址 / 签名 / 哈希 / 私钥）、Bearer / JWT、邮箱、URL query。
   - 机检两层：① 单测——每类事件（异常 / 消息 / transaction / 各类 breadcrumb）各一份带金丝雀值（master 地址、agent 私钥、签名、订单 payload、聊天正文、邮箱、bearer）的夹具，断言 `JSON.stringify(scrubbed)` 不含任何金丝雀；② 每个壳与 Worker 各一条接线测试——用假 transport 初始化真 SDK、抛一个带金丝雀的错误，断言送出的 envelope 不含金丝雀。
   - 接线闸：ESLint `no-restricted-imports` 禁止在 `packages/observability/**` 与各壳唯一的 `platform/observability/sentry.ts` 之外 import `@sentry/*`；初始化必须吃 `buildSentryOptions`。
4. **trace 贯穿**：客户端 SDK 的 `tracePropagationTargets` 只列我们自己的 api / bot / strategy 主机（绝不含 HL / Polymarket / 第三方），三个 Worker 的 CORS `allowHeaders` 加 `sentry-trace`、`baggage`。Worker 每个响应带 `X-Request-Id = 当前 trace id`（取代 users 路由的随机 UUID）。**跨 Worker RPC 用显式 `TraceCarrier`**（`{ sentryTrace, baggage }`）作为每个 `WorkerEntrypoint` 公开方法的**末位必填参数**，被调方用 `withRpcSpan(carrier, name, fn)`（内部 `continueTrace` + `startSpan`）接续；类型闸 `TracedRpc<T>` 映射类型要求契约里每个方法末位参数是 `TraceCarrier`。Queue 消息信封加 `trace: TraceCarrier` 字段，消费端同样接续。
5. **服务端基线**：三个 Worker 的每个 wrangler env 都开 `observability`；`app.onError` 上报并回 `{ error: "internal", requestId }` 500；scheduled / queue 的 `catch` 改记 `{ event, errorClass, … }` 并上报，不再记 `error.message` 原文；push queue 配 `dead_letter_queue`（`sigla-push-dlq-<net>`），最后一次重试失败时上报。
6. **SLO 与告警**：交易关键路径打命名 span（`trade.order.submit`、`trade.sign.builder`、`trade.sign.agent_approve`、`funding.deposit.submit`、`bot.approval.settle`），失败定义排除用户侧拒单（HL 业务 reject、用户取消）。告警 = Sentry metric alert，仅 `environment:mainnet`，经 `apps/server` 运营 API 的 Sentry webhook 中继（验 Sentry 签名）转飞书运营群；告警规则以脚本声明并幂等同步，不在 UI 手点。
7. **采样**：`tracesSampler` 对 `trade.*` / `funding.*` / `bot.approval.*` 根 span 采 1.0，其余 mainnet 0.1、testnet 1.0；错误事件不采样。

## Considered Options

- **trace 跨 RPC：靠 `@sentry/cloudflare` 自动注入（`rpcTracePropagationBindings`）** vs **显式 `TraceCarrier`**。前者零签名改动，但依赖 SDK 版本，且社区报过 DO RPC span 不并入调用方 trace（getsentry/sentry-javascript#19327）；本仓 Worker 用纯 wrangler 构建、拿不到 vite 插件的自动推导。显式参数由类型系统强制、与 SDK 版本解耦、可在单测里断言同一 trace id，选后者。
- **脱敏：黑名单（列敏感字段删）** vs **白名单（只留登记字段）**。黑名单漏一个新字段就外泄，选白名单。
- **按网络分项目** vs **按运行时分项目 + environment**。source map / dSYM / SDK 平台按运行时天然分组，网络用 environment 过滤即可，选后者。
- **客户端事件经 `apps/server` tunnel 转发** vs **直连 Sentry ingest**。tunnel 能绕广告拦截，但让 server 进入错误数据路径、增加负载；v1 直连，CSP `connect-src` 放 Sentry ingest 主机。

## Consequences

- 每个 RPC 方法与调用点、`apps/*/tests/fake*.js` 都要加末位 `TraceCarrier`。
- 隐私页增「崩溃与诊断」节并列 Sentry 为服务商；App Store 隐私标签补 Crash Data / Performance Data（关联用户：哈希 user id）。
- mainnet 构建在 DSN / auth token 缺失时只是没有遥测，不会失败；由 SIG-45 末段子票把 mainnet 构建改为 fail-closed。
- 不做 Session Replay、Profiling、用户侧遥测开关；若进入要求显式同意的法域再立新 ADR。
