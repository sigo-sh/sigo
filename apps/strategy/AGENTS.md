# apps/strategy — Sigla 策略脚本 Worker 工作规则

命令与端点见 [`README.md`](./README.md)。本单元零 UI、零 React。

## 定位

独立 Worker（[ADR-0227](../../docs/adr/0227-strategy-runtime-on-cloudflare-dynamic-workers.md)），**只放壳**：StrategyOwner DO 装配、
行情归档采集 DO 与 Cron、R2 / HL 出站装配、Hono 路由、bindings。领域、用例、引擎核心、DO 存储、行情归档的格式 / 聚合 / 对账 /
补洞 / 修订号全在 `@sigla/strategy/server`
（[`contexts/strategy`](../../contexts/strategy/CONTEXT.md)）。独立于 `apps/bot` / `apps/server` 发版：Worker 发版会重启名下全部 DO。
spec：[`docs/strategy/spec.md`](../../docs/strategy/spec.md)。

## 边界

- **回测与模拟运行只算模拟账本**（金融状态权威见根文件「权威源」）；实盘（M2）经交易执行环境的写管线下单（SIGLA-2041 / SIG-90，见下「strategy → 交易执行环境」）。
- **只吃 `/server` 门**、禁 React：`eslint.config.mjs` 的 `SERVER_RUNTIME_FILES` 含 `apps/strategy/src/**`（block 12a）。
- **与 server 只走两条单向通道**（做法同 apps/bot）：service binding RPC（strategy → server：`SessionRpc.verifySession`，契约住
  `@sigla/users/contract`（ADR-0319）；`SessionRpc.lastSeenAt` 供模拟部署的休眠判定，契约 `UserLastSeenReader` 由消费方定义、住
  `@sigla/strategy/server`，同 bot 的 `BotPushSubscriptionCounter`），以及推送车道（`PUSH_TXN_QUEUE` / `PUSH_SOCIAL_QUEUE`，按 `pushLaneOf` 选，投 `StrategyPushIntent`，
  SIGLA-1879，ADR-0174 2026-11-02 修订；经 DO 事务 outbox 投信封，唯一直投点 `src/platform/outboxSinks.ts`，SIG-122 / ADR-0330）。
  不跨 app import。
- **strategy → 交易执行环境 只经 `EXECUTION` service binding**（apps/execution 的命名入口 `TradeExecutionRpc`，SIG-90；原 `BOT` / bot 的转发入口 `StrategyWriteRpc` 已删）：
  实盘部署的写端口 `LiveTradingGateway` 的真适配器在 `src/platform/liveTradingGateway.ts`（`submit` = `strategy_deployment` 来源的写意图、`readiness`、
  `retireDeployment`、`grantLiveStart`、`deploymentOfGrant`）；契约是这个端口（住 `@sigla/strategy/server`），strategy 不 import bot。RPC 断了重发一次同一个幂等键（执行环境按键幂等），
  还断着按结果不明回、cloid 自己算。执行环境按**实盘部署名册**对照部署（ADR-0320 §6）：启动那笔写带手机上批的授权 `grantId`（Bot 确认卡路径由 RPC 带来，
  手机会话直开由 `grantLiveStart` 向执行环境要），停止 / 启动没成时 `retireDeployment`；名册外的部署写被拒 `deployment_not_granted`。
- **kill switch 事件**（SIG-90）：执行环境的事务 outbox 投 Queue `sigla-execution-strategy-events-*`，本 Worker 是唯一消费者（`src/routes/executionEvents.ts`）：
  `kill_switch.changed` 拉下 → 暂停该所有者全部运行中的实盘部署（先向执行环境 `readiness` 确认确实拉着）；解除不自动恢复。
- **apps/bot 只经命名 RPC 入口 `StrategyRpc` 进来**（`src/routes/strategyRpc.ts`，SIGLA-1876 / ADR-0231 §2）：线上契约
  `strategyRpcContract` 住 `@sigla/strategy/contract`（对象入参宽进：契约剥字段、领域 schema 判规则，`parseWireRequest`；出参是与 HTTP 响应共用视图的完整宽进 schema，SIG-228），
  调用方端口 `StrategyRpcPort` 住 `@sigla/strategy/server`，只做加法；strategy 不知道 bot（不开 `/bot` 门）；所有者身份由调用方给，入口只校验
  形状并按所有者分派到 StrategyOwner DO。
- **DO 迁移只增不改**：schema 迁移在 `contexts/strategy` 的 `STRATEGY_SCHEMA_MIGRATIONS`（StrategyOwner）与
  `ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS`（ArchiveCollector），wrangler class migrations 在 `wrangler.jsonc`；都被
  `src/doMigrations.snapshot.test.ts` 快照比对。
- **行情归档只有 production 写**：`ARCHIVE_ROLE = collector` 且只有 `env.mainnet` 配 Cron；staging / 本地只读同一个桶。行情只用 HL mainnet。
  staging 的采集 DO 只为本环境部署的盘中止损检查与 1m / 5m 部署的近期 1m 请求 HL（SIGLA-1878 / SIG-206，同一本账、预算 100 / 分钟），不写归档。
- **回测大块结果按环境各一个桶**（`BACKTEST_RESULTS`，SIGLA-1875）：策略数据不跨环境，不和行情归档共用桶；只由所有者 DO 按回测 id 读写。
- **日志不记脚本内容**（spec §9）：只记结构化事件名与类名。
- **往 Bot 的 Analytics Engine dataset 写 `hl_request`**（SIGLA-1886，ADR-0231 §3）：采集 DO 每个打到 HL 的请求按 Bot
  `apps/bot/src/platform/metrics.ts` 的列位写一条（`src/platform/metrics.ts`），HL 红线由 Bot 的 cron 合并判定。列位是约定、不是共享
  类型：Bot 改列位要同步改这里。strategy 自己的指标与告警见 README「监控与告警」。
- **引擎核心是纯函数**：不碰网络、存储、时间、随机数；回测只读行情归档，从不直接请求 HL（spec §6）。
- **脚本只在沙箱里执行**（SIGLA-1870）：官方模板也一样，进程内不执行任何脚本。沙箱外壳在 `src/sandbox/`（Dynamic Workers 装配、
  屏蔽层、沙箱里的引擎入口）；换 Workers for Platforms / Containers 只换这一层（ADR-0227 第 6 条）。屏蔽层白名单必须覆盖静态校验
  白名单（`preludeGlobals.test.ts`）。

## 目录结构

```
apps/strategy/
├── src/
│   ├── index.ts      # Worker 入口：唯一 default export（fetch + 按 Cron 分派采集 / 每小时告警检查）+ DO 类与入口导出
│   ├── app.ts        # composition root（Hono）
│   ├── bindings.ts   # Env：生成的 StrategyWorkerBindings + SERVER 换成 RPC 契约
│   ├── cors.ts       # 浏览器 / 桌面 CORS 白名单门（@sigla/cors-policy，ADR-0222）
│   ├── http.ts       # methodGate（405）/ 请求体与查询串校验（400 + detail）/ 错误体 `{ error, detail? }`
│   ├── owner/        # StrategyOwner DO（迁移 + RPC 方法 + 模拟部署的 alarm，DO 名 = users 的 user_id）
│   ├── collector/    # ArchiveCollector DO（单例 `mainnet`）：Cron 排任务、alarm 按 HL 权重预算跑采集与盘中止损检查、
│   │                 # production 常驻 HL WebSocket 行情流取 15m（SIGLA-2268，取不到走 REST）、
│   │                 # 登记有部署的币与各部署的触发区间、唤醒碰到区间的所有者 DO
│   ├── platform/     # R2 归档桶适配、HL mainnet InfoClient 装配（带请求计量）、运营指标（AE 两个 dataset）、告警检查与飞书投递
│   ├── routes/       # 会话门、脚本 / 版本 / 运行配置、回测、模拟部署、可回测区间、配额
│   └── sandbox/      # 脚本沙箱：ScriptSandbox 的 Dynamic Workers 实现、WorkerCode 装配、CPU 上限、求值 / 回测计量与 tail 入口
│                     #（SandboxTailer）；guest/ 是打进沙箱的引擎入口与屏蔽层；generated/ 是它们的打包产物（不入库）
├── scripts/          # dev.mjs（本地 dev：打包沙箱 + 按检出隔离的 dev registry）、build-sandbox.mjs（打包 guest/）、sandbox-smoke.mjs（部署后验死循环 / 超内存被掐）
└── tests/            # cloudflare:test 的 server 替身 + 测试工具
```

## 测试分层（ADR-0051）

unit（node 池）放不需要 workerd 的：闸（迁移快照、两道白名单比对），以及壳里的纯适配（SIGLA-1886：指标列位、HL 请求计量、告警查询与
飞书投递、沙箱计量，替身端口驱动）；StrategyOwner / ArchiveCollector DO、R2、Cron、service binding 一律 `*.integration.test.ts`
（workers 池，server 由 `tests/fakeServer.js` 顶替契约，执行环境由 `tests/fakeExecution.js` 顶替 `TradeExecutionRpc`——实盘用例在 DO 里换成
`FakeLiveTradingGateway`，替身只让 binding 解析得到）。引擎、账本、黄金回测、告警判定、归档的聚合 / 补洞 / 修订号 / 节流在
`contexts/strategy` 的单测里。
🔒 **测试不打真网**：workers 池的全部出站 fetch 经 miniflare `outboundService`——HL mainnet `/info` 回 `@sigla/strategy/testing`
的预录替身，其余 599。回测用例把样例分块灌进本地 R2。
⚠️ **沙箱上限本地不生效**：workerd / miniflare 不执行 `cpuMs` 和 128 MB 内存上限，真死循环会卡死测试进程——测试里不许写；超 CPU /
超内存只用替身 loader 注入报错原文验归类，真终止部署后跑 `scripts/sandbox-smoke.mjs`。
