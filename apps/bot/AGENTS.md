# apps/bot — Sigla Bot Worker 工作规则

命令、端点、部署事实见 [`README.md`](./README.md)。本单元零 UI、零 React；消费方 = mobile 原生 + 白名单 origin 的 web / 桌面渲染进程（SIGLA-1813）。

## 定位

独立 Worker，**只放壳**：DO 类装配、路由、bindings、（SIGLA-1657 起）colo 缓存装饰器。领域、应用、schema 与
repository 全在 `@sigla/bot/server`（[ADR-0188](../../docs/adr/0188-bot-server-hosted-agent-key-execution-topology.md) §2.7）。
独立于 `apps/server` 发版：Worker 发版会重启名下全部 DO、断开全部 WebSocket。

## 边界

- **bot 不持委托 key、不签名**（SIG-88）：venue 写意图经 `EXECUTION` binding 交给交易执行环境（apps/execution，ADR-0320），bot 只存交易审批投影、消费 Queue `EXECUTION_EVENTS`。`hl__*` 读 tool 的网络 = 执行环境报的委托网络，无委托 = 部署 Worker 的 `HL_NETWORK`；条件检查迁移前仍固定 mainnet。
- **只吃 `/server` 门**、禁 React：`eslint.config.mjs` block 12a（`SERVER_RUNTIME_FILES` 含 `apps/bot/src/**`），
  产物另由 `pnpm -F bot ci:bundle` 守。
- **与 server 只经 service binding RPC，两个方向各一个命名入口**（ADR-0310）：bot → server 走 `SessionRpc`（验会话等），契约住
  `@sigla/users/contract`（`sessionRpcContract`，对象入参宽进，ADR-0319）；server → bot 只推会话撤销，走本 Worker 的 `SessionRevokeRpc`（`src/routes/sessionRevokeRpc.ts`），契约
  `sessionRevokeRpcContract` 住 `@sigla/bot/contract`（SIG-76）。都不跨 app import。**`USER_DB` 永不绑到本 Worker**（`wranglerConfig.test.ts` 守）。
- **bot → strategy 只经 service binding RPC**（`StrategyRpc` 命名入口，SIGLA-1876 / ADR-0231 §2）：strategy
  tool 代所有者存版本 / 跑回测、（确认卡批准后）管理模拟部署（SIGLA-1880）与实盘部署（SIGLA-2056：开实盘的卡只认手机上批准，
  审批服务按动作把关、批准端带给 strategy 再核），所有者身份由 bot 给；线上契约 `strategyRpcContract` 住
  `@sigla/strategy/contract`、调用方端口 `StrategyRpcPort` 住 `@sigla/strategy/server`（strategy 不知道 bot）。
- **strategy 不再经 bot 下单**（SIG-90）：实盘写直连 `EXECUTION`（`TradeExecutionRpc`），bot 的转发入口 `StrategyWriteRpc` 已删；bot 只在开实盘确认卡上向执行环境提议（`live_deployment` 审批，批准后消费 `approval.changed` 再带授权调 strategy 开部署）。
- **路由全挂 `/v1`**（ADR-0319 §3，除 `/version`；外部回调地址常量在 `@sigla/bot/contract`）。
- **DO 迁移只增不改**：schema 迁移按命名空间分集（`@sigla/do-sqlite`，ADR-0327 §4），组合在 `src/owner/migrationSets.ts`，
  wrangler class migrations 在 `wrangler.jsonc`；两者都被 `src/doMigrations.snapshot.test.ts` 快照比对。
- **`agents` 锁精确版本**（experimental）：升级 = 改 `package.json`（apps/bot、apps/mobile、contexts/bot 三处同值）+ 走
  AgentRuntime port 回归（`chat.integration.test.ts`），并核对 `chatGate.ts` 手抄的协议帧名、驱逐恢复测试拨到期的 `cf_agents_jobs` `think-wake:*` job（SDK 内部表）。Think 只出现在
  `owner/thinkRuntime.ts`、`owner/think/`（adapter 拆出的模块）与 `BotOwner` 的 ThinkChat 装配里；唯一例外是 Think 私有表的直接读写（冷归档搬家删热尾行、回读索引对账，ADR-0242 §1 接受此依赖）：
  SQL 只许写在 `@sigla/bot/server` 的 `ThinkTranscriptRepository`（壳里零 SQL，ADR-0330 §5），表结构由 `owner/thinkSchema.integration.test.ts` 断言。
  冷归档正文在 R2 `BOT_ARCHIVE`（ADR-0328，`owner/r2ArchiveStore.ts`），编排在 `owner/coldArchive.ts`。
- 运营日志只记结构化事件名与 `user_id` 级元数据，**不含用户内容 / master 地址 / token**（SIGLA-1646）。

## 目录结构

```
apps/bot/
├── src/
│   ├── index.ts      # Worker 入口：唯一 default export + DO 类导出
│   ├── app.ts        # composition root（Hono）
│   ├── bindings.ts   # Env：生成的 BotWorkerBindings + SERVER 换成 RPC 契约
│   ├── cors.ts       # 浏览器 / 桌面 CORS 白名单门（@sigla/cors-policy 按 vars.SIGLA_ENV 判定，ADR-0222；/v1/ws 不过 CORS）
│   ├── http.ts       # methodGate（405）/ 错误体 `{ error }`
│   ├── computer/     # 云电脑 DO：BotComputer（按所有者 id 命名、挂容器，BotOwner 经 RPC 调）+ ComputerMachine 的真容器
│   │                 #   适配器（containerMachine.ts，SIGLA-2196）；容器配置只在 wrangler.jsonc（不进 wrangler.local.jsonc），
│   │                 #   集成测经 vitest 配置的 COMPUTER_MACHINE binding 接 `@sigla/bot/testing` 内存替身
│   ├── channel/      # Channel 身份索引 DO：TelegramIdentity（按 `telegram:<from.id>` 命名，只存绑给了哪个所有者，ADR-0306 §3）
│   ├── owner/        # 所有者 DO：BotOwner 只装配分派（每 context 一个 RpcTarget 门面 facades/，ADR-0327 §5）、kernel/ 组合根、
│   │                 #   跨 context 编排（executionBridge / routineRuns …）、BotRouter、thinkRuntime + think/、chatGate、ownerPurge
│   ├── platform/     # CF 平台适配：KV 配置读取（fail-closed）、Secrets Store KEK 钥匙圈 + provider 出站配置、
│   │                 #   HL InfoClient（网络由调用方显式给，缓存键带网络）+ colo Cache API 装饰器 + HL 权重计量（hlInfo.ts，SIGLA-1657）、
│   │                 #   Analytics Engine 五类指标 + DO 出口 colo（metrics.ts）、HL 红线 cron → 飞书（redline.ts，SIGLA-1665）
│   ├── eval/         # 行为 eval 的 Run 驱动 / 用例 / 打分（cassette 闸与 nightly 共用，无 node API）+ staging nightly
│   │                 #   Workflow（NightlyEvalWorkflow，只绑 staging，SIGLA-2017）
│   └── routes/       # /v1 下；JSON 端点按契约 mountEndpoint（鉴权在 before）；非契约入口在 uncontracted/
├── tests/            # cloudflare:test 的 server 替身 + 测试工具；eval/ = 行为 eval 质量闸（SIGLA-1839）
├── computer/         # 云电脑镜像 Dockerfile（清单单一来源 = contexts/bot 的 COMPUTER_IMAGE，src/computer/computerImage.test.ts 对照）
└── scripts/          # dev（计划 local-dev-plan.ts）/ dev-session / bot-smoke / CI 闸
```

## 测试分层（ADR-0051）

unit（node 池）只放不需要 workerd 的闸（迁移快照、配置不变量）；所有者 DO / KV / service binding / WS 升级一律
`*.integration.test.ts`（workers 池，server 由 `tests/fakeServer.js` 顶替契约；真入口在 apps/server 的
`sessionRpc.integration.test.ts`；strategy 由 `tests/fakeStrategy.js` 顶替 `StrategyRpc`，真入口在 apps/strategy 的
`routes/strategyRpc.integration.test.ts`，实盘入口在 `routes/strategyRpcLive.integration.test.ts`；交易执行环境跑真身（vitest 配置加载时打包 apps/execution 当辅助 worker，SIG-88）。行为 eval（tool 选择 + 写误触发，SIGLA-1839）是 ADR-0051「test 贴着被测代码」的登记例外：
被测对象是 `src/owner` 的 prompt + tool 装配整体、且带 cassette 资产，故住 `tests/eval/`，随 unit 项目回放（见其 README）。`@vitest/expect` 是解析钉，理由见 [`apps/server/vitest.config.ts`](../server/vitest.config.ts) 顶部注释。

🔒 **测试不打真网**：workers 池的全部出站 fetch 经 miniflare `outboundService` 落到 `@sigla/bot/testing` 的
HL `/info` 预录响应（mainnet / testnet 同一套）+ `/exchange` 的 `approveAgent` 与 `userRole` 名册替身（真 ecrecover，SIGLA-1827）+ L1 `order`（真 ecrecover 出签名者须是名册里的 agent、须带 builder，收下的单按 cloid 回 `orderStatus`，SIGLA-1832）（`fakeHyperliquid.ts`）、Exa / Tavily 检索替身（`fakeWebSearch.ts`）与四家 provider 替身（`vitest.config.ts`），未知主机回 599。
HL 读 / 网页类 tool 的模型侧用 provider 替身的 `[tool:NAME*N@{json}]`（可多个、按序）/ `[tool-forever:NAME]` 脚本驱动。配置要 import 工作区 TS，故 `test` 脚本带
`--configLoader runner`（直接 `npx vitest` 也要带上）。
