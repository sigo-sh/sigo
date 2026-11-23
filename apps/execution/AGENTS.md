# apps/execution — Sigla 交易执行环境 Worker 工作规则

命令与部署事实见 [`README.md`](./README.md)。本单元零 UI、零 React。

## 定位

独立 Worker（[ADR-0320](../../docs/adr/0320-trade-execution-environment-own-context-and-worker.md) §1），**只放壳**：`ExecutionOwner` DO
装配（DO 名 = users 的 `user_id`）、命名 RPC 入口 `TradeExecutionRpc`、会话鉴权的 HTTP 路由、bindings、HL 出站与计量。领域、用例、
schema 与 repository 全在 [`@sigla/trade-execution/server`](../../contexts/trade-execution/CONTEXT.md)（`TradeExecutionEnvironment`）。
**委托 key 只在本 Worker**：委托根 `DELEGATION_KEK` 与 attestation key 只绑这里（`wranglerConfig.test.ts` 守）。🔴 先于 apps/bot 发版。

## 边界

- **调用方只能提交写意图**（ADR-0320 §2 D3）：`TradeExecutionRpc` 只有 `request` / `readiness` / `approvals` / `routineGrants` / `revokeRoutineGrant`，
  没有执行 / 回读——结算后执行与驱逐后回读只由本 Worker 自己发起。`origin.claims` 只收「收紧类事实」；放宽类（委托、档位、额度、
  kill switch）一律自己读。契约住 `@sigla/trade-execution/server`，入口按 zod 再校验一遍，对不上按「没发出」回、不抛。
- **交易审批结算权威**（ADR-0320 §5 D2）：两壳会话直连 `POST /approvals/:id/answer`，会话每次经 `SERVER` 实时复验（失败 401 不结算），
  资金写只认手机批准。结算后经 DO 事务 outbox（ADR-0330）投 Queue `EXECUTION_EVENTS`；🔒 唯一直投点 `src/platform/outboxSinks.ts`。
- **Worker 依赖成 DAG**：只绑 server（会话复验），不绑 bot / strategy。事件的消费者是 apps/bot（Queue `EXECUTION_EVENTS`：投影 / 续期推送）与
  strategy（Queue `EXECUTION_STRATEGY_EVENTS`：kill switch，SIG-90；一条 Queue 只许一个消费者，所以两条，topic 选择在 `outboxSinks.ts` 的 `topicOf`）。
- **实盘部署名册**（SIG-90，ADR-0320 §6）：`TradeExecutionRpc` 另有 `proposeLiveDeployment`（bot 建 `live_deployment` 审批，只认手机批准，批准即写名册 `granted`）、
  `grantLiveDeployment`（手机会话在 App 直开，strategy 代要）、`liveDeploymentOfGrant`（授权已绑的部署，开部署幂等）、`retireDeployment`（按授权只退没绑的）；`strategy_deployment` 来源的写先过名册闸：名册外 / 非 `live` / 币或网络不符 /
  授权 10 分钟没绑 → `deployment_not_granted`（只减仓的写也要过）。所有者经 `GET /live-deployments` 查、`POST /live-deployments/:id/revoke`（只手机）撤销。
- **Routine 交易授权**（SIG-91，ADR-0320 §7）：「允许自动下单」预算住 `te_routine_trade_grants`，已花按执行账本自带的 `routine_id` / `auto` 列现算。所有者经 `PUT /routine-grants/:routineId`（开 / 调高只手机）、`POST /routine-grants/:routineId/close`（三端）改；bot 只读现值（RPC `routineGrants`）并在删 Routine / 改 webhook 时 `revokeRoutineGrant`。`origin.claims` 里没有预算字段（strict schema 拒）。
- **只吃 `/server` 门**、禁 React（`SERVER_RUNTIME_FILES` 含 `apps/execution/src/**`）。**不碰 `USER_DB` 与 bot 的 KV**。
- **DO 迁移只增不改**：schema 迁移是 `TRADE_EXECUTION_MIGRATIONS`，wrangler class migrations 在 `wrangler.jsonc`；都被
  `src/doMigrations.snapshot.test.ts` 快照比对。
- 运营日志只记事件名、`user_id`、结局码（委托提交另带抹过地址的 HL 原文），**不含意图内容 / master 地址 / key 材料**（SIGLA-1646）。
- HL 请求计量写 Bot 同环境的 dataset（`hl_request`，列位照抄 apps/bot `metrics.ts`，Bot 改列位要同步改 `src/platform/metrics.ts`）。

## 目录结构

```
apps/execution/
├── src/
│   ├── index.ts      # Worker 入口：唯一 default export + DO 类与 RPC 入口导出（Sentry 包裹）
│   ├── app.ts        # composition root（Hono）：委托 / 交易策略 / 答交易审批 / /version
│   ├── bindings.ts   # Env：生成的 ExecutionWorkerBindings + SERVER 换成 RPC 契约
│   ├── owner/        # ExecutionOwner DO：迁移、密钥现读、TradeExecutionEnvironment 装配、alarm（审批 deadline / 委托巡检 / outbox）
│   ├── rpc/          # TradeExecutionRpc 命名入口（bot / strategy 经 service binding 调）
│   ├── routes/       # 会话门 + HTTP 路由（delegations / trading-policy / approvals）
│   └── platform/     # HL 出站（计量的 InfoClient、执行网关、approveAgent 网关）、KEK / attestation 现读、指标、outbox sink
├── tests/            # cloudflare:test 的 server 替身（SessionRpc + 事件 Queue 消费者）
└── scripts/          # dev（seed 本地 Secrets Store）/ build-test-worker（给 apps/bot 集成测打辅助 worker）
```

## 测试分层（ADR-0051）

unit（node 池）放迁移快照、配置不变量、计量 fetch；ExecutionOwner DO / service binding / Queue 一律 `*.integration.test.ts`（workers
池，server 由 `tests/fakeServer.js` 顶替）。🔒 测试不打真网：出站经 miniflare `outboundService` 落到 `@sigla/trade-execution/testing`
的 HL 替身（真 ecrecover）。配置要 import 工作区 TS，`test` 脚本带 `--configLoader runner`。apps/bot 的集成测把本 Worker 打包成辅助
worker 跑真身（`scripts/build-test-worker.mjs`）。
