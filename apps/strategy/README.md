# apps/strategy — Sigla 策略脚本 Worker

StrategyOwner DO（DO 名 = users 的 `user_id`）+ 回测 API。架构见
[ADR-0227](../../docs/adr/0227-strategy-runtime-on-cloudflare-dynamic-workers.md)，领域与引擎在
[`contexts/strategy`](../../contexts/strategy/CONTEXT.md) 的 `/server` 门，工作规则见 [`AGENTS.md`](./AGENTS.md)。

## 本地开发

```bash
pnpm -F server dev     # 终端 1：本地 server（会话 RPC，:8787）
pnpm -F strategy dev   # 终端 2：strategy（:8789，端口用 SIGLA_STRATEGY_PORT 改）
pnpm -F strategy test  # unit（迁移快照）+ integration（workerd）
```

`dev`（`scripts/dev.mjs`，registry 与 server / bot 的 dev 同一处、本地 state 落 `apps/strategy/.wrangler/state`，SIGLA-2509）/ `test` / `cf:deploy` 先跑 `pnpm -F strategy sandbox:build`：把沙箱里跑的引擎入口和屏蔽层打成 `src/sandbox/generated/*.txt`
（不入库）。⚠️ 本地 workerd 不执行沙箱的 CPU / 内存上限，保存一个死循环脚本去回测会把本地 dev server 整个卡死。

service binding `SERVER → sigla-local-api#SessionRpc` 经 wrangler dev registry 连本地 server（会话可用 `apps/bot/scripts/dev-session.mjs` 造）。
本地 bot（`pnpm -F bot dev`）的 `STRATEGY → sigla-local-strategy#StrategyRpc` 同样经 dev registry 连到这里；反方向本 Worker 的
`EXECUTION → sigla-local-execution#TradeExecutionRpc`（实盘写，SIG-90）要 `apps/execution` 也起着，没起时实盘启动预检报 `bot_unavailable`、收盘下单按结果不明暂停。

## 命名 RPC 入口 `StrategyRpc`（SIGLA-1876，ADR-0231 §2）

apps/bot 的 strategy tool 经 service binding 调（不对公网开放，App / Web 走下面的 HTTP 面）。所有者身份由调用方给（它验过会话），
入口先按线上契约 `strategyRpcContract`（`@sigla/strategy/contract`，对象入参宽进，ADR-0319）剥掉不认识的字段、再按领域 zod 校验规则，
按所有者转到 StrategyOwner DO；入参对不上回 `invalid_request`，不抛。调用方端口 `StrategyRpcPort`（`@sigla/strategy/server`）只做加法。

| 方法 | 说明 |
|---|---|
| `guide()` | DSL 指南（与本 Worker 的校验器同一版本） |
| `listStrategies(ownerId, { botId? }?)` | 策略概览：版本数、最新版本、活跃部署；给了 `botId` 只留归属这个 Bot 的（SIGLA-2187） |
| `getStrategy(ownerId, { scriptId, versionId? })` | 策略详情：版本、该版本源码、运行配置、最近 5 次回测、活跃部署 |
| `saveStrategyVersion(ownerId, { scriptId, source, bot? } \| { name, description?, source, bot? })` | 存版本；给名字 = 新建策略连带 v1（校验不过不建）。`bot: { botId, threadId? }` 记进版本的出处（SIGLA-2187）；不在某段对话里发起的（如 Bot 的 Routine）只带 `botId`、对话记 `null`（SIGLA-2188）；不带记 `null` |
| `runStrategyBacktest(ownerId, { versionId, config, from+to \| lookback })` | 回测；运行配置按内容在同一脚本下找现成的、没有才新建；结果带降采样到 60 点的权益曲线（回测卡迷你线） |
| `listCustomObservations(ownerId)` · `getCustomObservation(ownerId, { observationId, revision? })` | 观察点库（SIG-202，spec §14.9）：库里每条的最新修订（不带代码），带白话说明、`output`、`inputs`、代码读到的行情 `reads`，以及 `usedBy`（各策略的最新版本与在跑部署所用的版本里引用它的那些：钉的哪个修订、`behind` = 落后于库里最新、`latestVersion`、跑在这一版上的部署 `deployments`）；读一条带代码，不给修订号 = 最新，不存在 → `observation_not_found` |
| `saveCustomObservation(ownerId, { observationId?, baseRevision?, name, description, output, inputs?, code, bot? })` | 新建（不给 `observationId`）或追加修订（`observationId` 与读到的修订号 `baseRevision` 成对给；库里已有更新的修订 → `revision_conflict` + `latestRevision`）；代码按策略脚本同一套静态校验，不过 → `invalid_observation` + `issues`（行列号相对代码）；内容与最新修订相同不追加。不改任何策略版本 |
| `updateStrategyObservations(ownerId, { scriptId, observationIds?, bot? })` | 「更新到新版观察点」：策略最新版本里落后的自定义观察点（缺省全部）改到库里最新修订，存成新的策略版本 → `{ version, updates }`；都已最新 → `up_to_date`；新修订读了归档里没有的币 → `unknown_market` |
| `checkPaperDeployment(ownerId, { versionId, config, maxDrawdownPct? })` | 模拟部署（SIGLA-1880）启动前检查：活跃部署没满、版本存在、币在归档里、杠杆不超上限；只读，Bot 据此建确认卡 |
| `getPaperDeployment(ownerId, { deploymentId, versionId? })` | 部署快照（策略、在跑的版本、按最近收盘价的账户）；给了 `versionId` 一并校验它是同一脚本的版本；不判状态 |
| `startPaperDeployment(ownerId, { versionId, config, maxDrawdownPct?, bot? })` | 启动；运行配置按内容复用（同回测），模拟资金 = 配置里的初始资金；`bot` 记进部署的出处（同上） |
| `pausePaperDeployment` · `stopPaperDeployment(ownerId, deploymentId)` · `switchDeploymentVersion(ownerId, { deploymentId, versionId })` | 暂停 / 停止 / 换版本，规则同 HTTP 面 |
| `checkLiveDeployment(ownerId, { versionId, config, maxDrawdownPct? })` | 实盘部署（SIGLA-2056）启动前检查：实盘开放、配额、版本存在，再走开实盘的全部检查（回测过、没有同币实盘部署、市场 / 杠杆、Bot 侧写管线就绪）；回全部原因，只读，不判端 |
| `getLiveDeployment(ownerId, { deploymentId })` | 实盘部署快照（同 `getPaperDeployment`）；不是实盘部署一律 `deployment_not_found` |
| `startLiveDeployment(ownerId, { versionId, config, maxDrawdownPct?, bot? }, client)` | 启动实盘；`bot` 记进部署的出处（同上）；`client` = 批准确认卡的那一端，不是 `mobile` 回 `phone_only`（spec §11.7）；运行配置按内容复用 |
| `pauseLiveDeployment(ownerId, deploymentId)` · `stopLiveDeployment(ownerId, deploymentId, "close" \| "keep")` | 暂停 / 停止实盘，规则同 HTTP 面；模拟部署的 id 一律 `deployment_not_found`（实盘、模拟两组入口互相碰不到） |

## HTTP 面（Bearer = users 会话；所有 id 只在会话所属所有者的 DO 里查，查不到一律 404）

下表路径都挂在 `/v1` 下（ADR-0319 §3，`@sigla/strategy/contract` 的 `STRATEGY_API_BASE`），唯一例外是 `/version`。

| 端点 | 说明 |
| --- | --- |
| `GET /templates` | 官方模板包含 id、名称、描述、源码和参数声明 `params`。结构化项（`kind: "structured"`）带 `definition`，三个保留的纯代码项（`kind: "code"`）带 `supersededBy` 指向相应的结构化项。用 `POST /scripts` 建脚本，再以 `{ templateId }` 存成版本即可回测 |
| `GET /scripts?botId=` · `POST /scripts` | 列出（概览，SIGLA-1976）/ 新建策略脚本（`{ name, description? }`）。列表 `{ scripts: [{ script, versionCount, latestVersion, deployments, liveDeployments, bot, performance, activeRuns, latestBacktest }], summary }`；`activeRuns` = 各活跃部署的 `{ deployment, equity, netPnl, returnPct, todayPnl }`（新启动的在前），`latestBacktest` = 最近一次回测（同 `GET /backtests/:id`，没有为 `null`），`templateId` = 第一版来自哪个官方模板（不是模板建的为 `null`）；`bot` = 归属 Bot `{ botId, threadId } \| null`（SIGLA-2187，见下「出处」），`?botId=` 只看归属这个 Bot 的（`summary` 随之只算这些）：`latestVersion` 不含源码，`deployments` / `liveDeployments` 只列活跃（运行中 + 暂停中）的模拟 / 实盘摘要。运行汇总（SIGLA-2186，见下「运行表现」）：`performance: { live, paper }` 各为该模式活跃部署的合计 `{ deployments, capital, equity, netPnl, returnPct, todayPnl, curve }`（没有为 `null`）；`summary: { activeDeployments, pausedDeployments, live, paper }` 是名下全部活跃部署的合计（同上，不带曲线） |
| `GET /bots/:botId/strategies` | 某个 Bot 的策略（SIGLA-2187，Bot 资料页、删 Bot 提示用）→ `{ strategies: [{ script, threadId, activeDeployments, liveDeployments }] }`：`threadId` = 建这条策略的对话（不在某段对话里建的为 `null`，SIGLA-2188）；`activeDeployments` = 运行中 + 暂停中的部署数，`liveDeployments` = 其中实盘的数；没有或 Bot id 形状不对 → 空列表 |
| `GET /scripts/:scriptId` | 脚本 + 版本列表（不含源码，每个版本带出处 `provenance`）+ 运行配置 + 归属 Bot `bot` + 运行表现（SIGLA-2186）：`performance`（同列表）、`deploymentRuns: [{ deployment, equity, netPnl, returnPct, todayPnl, curve }]`（活跃部署 + 最近停止的至多 10 个，新启动的在前；已停止的 `todayPnl` 为 `"0"`；`curve` 降采样到 60 点）、`stoppedDeployments`（已停止的总数） |
| `PATCH /scripts/:scriptId` | 改名，`{ name }` 沿用创建的名称校验。成功 → 200 `{ script }`，校验失败 → 400 `VALIDATION_ERROR` |
| `DELETE /scripts/:scriptId` | 软删成功 → 204。存在运行中或暂停中的模拟或实盘部署 → 409 `STRATEGY_HAS_ACTIVE_DEPLOYMENTS`。已停止部署仍可读，已用的当日回测额度保留 |
| `POST /scripts/:scriptId/versions` | 保存新版本，`{ templateId }` 或 `{ source }`（TypeScript DSL，≤ 64 KB）二选一；两者都先静态校验再转译，不合法 → 422 `INVALID_SCRIPT` + `issues: [{ line, column, message }]`（全部问题，`detail` 是第一条）。每次保存都是新版本，版本不可修改 |
| `GET /versions/:versionId` | 版本详情（含源码、转译产物、来源、参数声明、DSL 版本） |
| `GET /observations` · `GET /observations/:observationId?revision=` | 观察点库（SIG-202，spec §14.9；新建 / 修改只经 AI，这里没有写库的入口）：列表 `{ observations }` 同 `StrategyRpc.listCustomObservations`；详情 `{ observation }` 带代码（⋯ → View code）与 `latestRevision`，不存在 → 404 `OBSERVATION_NOT_FOUND` |
| `POST /scripts/:scriptId/observation-updates` | 「Update」`{ observationIds? }`（可省略请求体）：策略最新版本里落后的观察点更新到库里最新修订，存成新版本（出处记所有者自己）→ 201 `{ version, updates: [{ observationId, name, fromRevision, toRevision }] }`；在跑的部署不动。都已最新 → 409 `UP_TO_DATE`；新修订让定义校验不过 → 422 `INVALID_DEFINITION` + `issues`，读了归档里没有的币 → 422 `UNKNOWN_MARKET` |
| `POST /scripts/:scriptId/run-configs` · `GET` / `PUT /run-configs/:id` | 运行配置（标的、周期、杠杆、初始资金、参数、成本假设）；改它不产生新版本 |
| `POST /backtests` | `{ versionId, runConfigId, from, to }`（ms，`[from, to)`）或 `{ versionId, runConfigId, lookback: { amount, unit: days \| weeks \| months \| years } }`；运行配置也可以直接给内容 `{ versionId, config, from+to \| lookback }`（同一个脚本下按内容找现成的、没有才新建，两壳的回测表单用这种，SIGLA-1883）→ 200 `{ backtest, reused }`（`reused` = 命中结果复用；成功码由契约固定，SIG-228）。记录带报告摘要（`completed`）或错误码、出错 K 线与源码位置 `location: { line, column } \| null`（脚本层失败为 `failed`，含被沙箱掐掉的 `cpu_limit_exceeded` / `memory_limit_exceeded`） |
| `GET /backtests/:backtestId` | 取回回测记录（报告摘要） |
| `GET /backtests/:backtestId/details` | 大块结果 `{ details: { equityCurve, trades, fills, skippedOrders } }`（R2）；失败的回测没有 → 404 `DETAILS_NOT_FOUND` |
| `GET /scripts/:scriptId/backtests?versionId=&limit=&before=` | 回测历史（SIGLA-1976）：该策略各版本的回测，新的在前 → `{ backtests, nextBefore }`（记录同 `GET /backtests/:id`，只带报告摘要）；`versionId` 只看某个版本（不属于这个策略 → 404 `VERSION_NOT_FOUND`）。分页见下 |
| `POST /deployments` | 启动模拟部署 `{ versionId, runConfigId, capital?, maxDrawdownPct? }`（模拟资金 USDC，缺省 10,000；回撤上限 %，可选）→ 201 `{ deployment }`；运行中 + 暂停中已有 10 个 → 409 `DEPLOYMENT_QUOTA_EXCEEDED`。先在沙箱里用历史 K 线预热，之后每根收盘由 DO 的 alarm 推进；预热时脚本出错 → 422 `SCRIPT_FAILED` + `failure: { code, message, barTime, location }` |
| `GET /live-start-checks?fromDeploymentId=` · `?versionId=&runConfigId=` | 开实盘流程的检查步（SIGLA-2053，只读）：照抄一个模拟部署，或版本 + 运行配置，二选一（不全 / 混用 → 400）。按预填的初始资金与回撤上限跑一遍实盘启动检查（与启动同一份判定）→ `{ subject, checks: [{ code, status: "pass" \| "fail" \| "warn", capital }], problems, blocked, failing: { blocking, capital }, facts }`：`checks` 按稿逐条（Bot / 主账户读不到时相关行不出），`capital` = 取决于初始资金、可在设置步降资金解决；`problems` = 清单外挡启动的原因；`blocked` = 检查步走不下去（有清单外原因，或有和初始资金无关的行没过），`failing` = 两类没过的行数；`facts` = 最近一次成功的同币同周期回测、Bot 风控、主账户（仓位 / 挂单 / 可用 USDC）、单笔与开平一次的名义、该币已有的实盘部署、活跃名额。实盘开关关着 → 403 `LIVE_DISABLED`；来源找不到 → 404，不是模拟部署 → 409 `SOURCE_NOT_PAPER` |
| `GET /deployments/:deploymentId` | 当前状态 `{ deployment, account: { cash, equity, fees, funding, position }, events, engineUpgrades, scriptName?, versionNumber? }`。策略软删后仍可读取已停止部署的名称和版本号。`events` 是最近 100 条事件，新的在前，`engineUpgrades` 是全部引擎升级记录，带变更说明 |
| `GET /deployments/:deploymentId/equity` | 权益曲线 `{ equityCurve: [{ time, equity, buyAndHold }] }`（每根收盘一点，停止时再记一点） |
| `GET /deployments/:deploymentId/performance` | 运行表现（SIGLA-2186）`{ performance: { stats, distribution, daily } }`：`stats` 同回测报告口径（笔数 / 赢亏、胜率、盈亏比、Profit factor、净盈亏、多空分开、最大回撤、年化、Sharpe、Sortino、Calmar，外加 `initialCapital` / `equity` / `totalReturnPct`）；`distribution: [{ from, to, count }]` 每笔净盈亏分桶；`daily: [{ day, pnl }]` 最近 30 个 UTC 日 |
| `GET /deployments?status=&limit=&before=` | 部署列表（SIGLA-1976）：新启动的在前 → `{ deployments: [{ deployment, account }], nextBefore }`（`account` 同部署详情，按最近收盘价）；`status=active`（运行中 + 暂停中）\| `stopped`，不给 = 全部 |
| `GET /deployments/:deploymentId/events?kind=&limit=&before=` | 事件翻页（SIGLA-1976）：新的在前 → `{ events: [{ seq, kind, time, … }], nextBefore }`；`seq` = 部署内编号（从 1 起）；`kind` 逗号分隔多选，`?kind=fill,trade` = 成交记录（SIG-228：契约查询串只收标量）。部署详情里的 `events` 仍是最近 100 条 |
| `POST /deployments/:deploymentId/pause` · `POST /deployments/:deploymentId/resume` | 暂停（之后只走账本，不再开新仓）/ 恢复（用历史重新预热，脚本出错 → 422 `SCRIPT_FAILED`）→ `{ deployment }`；已停止 → 409 `DEPLOYMENT_STOPPED`。实盘（SIGLA-2047）：暂停任何端都行，撤掉未成交的开仓单，持仓与交易所上的离场单保留，每根收盘照样判回撤上限；恢复只接受手机会话（其他端 403 `PHONE_ONLY`），预热到最近收盘的那根、从下一根收盘继续。仓位偏差（SIGLA-2048）：报过的偏差没清掉时直接恢复 → 409 `POSITION_DRIFT` `{ recorded, actual }`（两边的有符号仓位与开仓价）；请求体 `{ drift: "actual" }` 按交易所上的实际仓位继续（手动成交按 HL 价格记进账本），另一个选择是停止。下单结果不明、还没查清（SIGLA-2049，分钟对账按 cloid 查 HL）→ 409 `OUTCOME_UNKNOWN`；委托不在有效状态 → 409 `DELEGATION_INACTIVE`，离到期不到 24 小时 → 409 `DELEGATION_EXPIRING`（SIGLA-2050） |
| `POST /deployments/:deploymentId/version` | 换版本 `{ versionId }`（同一脚本的版本，否则 404 `VERSION_NOT_FOUND`）：账户与持仓留着，旧版本的挂单与 `state` 清零，用历史预热新版本 → `{ deployment }`。实盘只接受手机会话（其他端 403 `PHONE_ONLY`）：撤掉未成交的开仓单，旧离场单继续保护当前仓位（spec §11.6） |
| `POST /deployments/:deploymentId/mute` | `{ muted }`：静音常规推送（含规则通知，自动暂停 / 停止照常推）→ `{ deployment }` |
| `POST /dormant-deployments/resume` | 所有者回来后一键恢复因 30 天没打开 App 而暂停的部署 → `{ resumed, failed }` |
| `POST /deployments/:deploymentId/stop` | 停止：按最近一根已收盘 15m 的收盘价加滑点平仓、挂单全撤 → `{ deployment }`；已停止的原样返回；归档里最近一小时没有收盘的 15m（采集落后）→ 503 `NO_PRICE`，部署照常运行，稍后再停。实盘（SIGLA-2047）请求体可选 `{ position: "close" \| "keep" }`（缺省 `close`，模拟忽略）：先对一次账（对账时发现已被强平 → 按被强平停止，SIGLA-2048）；`close` 市价只减仓平掉、平干净后撤掉本部署全部挂单，没平干净 → 409 `CLOSE_FAILED`，部署照常运行、离场单留在交易所；`keep` 只撤未成交的开仓单，仓位和离场单交给所有者；两种撤开仓单失败都 → 409 `CANCEL_FAILED`，部署照常运行 |
| `GET /archive/range?coin=BTC&interval=4h` | 可回测区间：`{ range: { coin, interval, from, to, funding: { from, to } \| null } }`（`[from, to)`，ms）；归档里没有 → 404 `RANGE_NOT_FOUND` |
| `GET /quota` | 配额（SIGLA-1976）：`{ backtests: { used, limit, resetsAt }, deployments: { active, limit }, liveEnabled }`（`liveEnabled` = 实盘开关 `STRATEGY_LIVE_ENABLED`，App 据此显隐开实盘入口，SIGLA-2053）。`used` = 本 UTC 日已新跑的回测（失败的也算，命中复用的不算），`resetsAt` = 下一个 UTC 日 00:00（ms）；`active` = 运行中 + 暂停中。只做提示，拒绝仍由发起回测（429）/ 启动部署（409）判 |

列表分页（SIGLA-1976）：`limit` 1–100，缺省 20；`before` 传上一页的 `nextBefore`（不透明串），`nextBefore: null` = 没有更早的了。查询串里不认识的键、超范围的值 → 400 `VALIDATION_ERROR`。

错误体恒 `{ error, detail? }`（保存版本校验不过另带 `issues`）：401 `SESSION_INVALID` / 503 `SERVICE_UNAVAILABLE`（server 不可用，不是会话无效）/ 400 `VALIDATION_ERROR` / 404 `*_NOT_FOUND` / 422 `TEMPLATE_NOT_FOUND`、`INVALID_SCRIPT`、`UNKNOWN_MARKET`、`NO_MARKET_DATA`、`LEVERAGE_EXCEEDS_MARKET`、`SCRIPT_FAILED`（另带 `failure`）/ 409 `DEPLOYMENT_QUOTA_EXCEEDED`、`DEPLOYMENT_STOPPED` / 429 `BACKTEST_QUOTA_EXCEEDED`（带 `Retry-After`）/ 503 `NO_PRICE`。

出处（SIGLA-2187，ADR-0224 Addendum 2026-11-09）：
- 版本与部署都带 `provenance`：Bot 代写 / Bot 确认卡发起的为 `{ kind: "bot", botId, threadId }`（经 `StrategyRpc` 的 `bot` 传入；`threadId` = Bot 的对话，不在某段对话里发起的为 `null`，SIGLA-2188），策略页（本
  HTTP 面）保存 / 发起的为 `{ kind: "user" }`；记出处之前的旧记录、没带 `bot` 的编写入口调用为 `null`，不回填（迁移 v7）。
- 归属 Bot = 第一版的 Bot 出处；模板建的、策略页建的没有。只用于展示与筛选，删 Bot 不连带删除或停止策略。

运行表现（SIGLA-2186，公式在 `contexts/strategy` 的 `domain/calculators/deploymentPerformance.ts`）：
- 统计指标与回测报告同一套口径（`tradeStats` / `riskAdjustedReturns`），算在部署已平仓的交易与权益曲线上。部署跑了不满 30 天
  （已停止的算到停止时刻），年化收益、Sharpe、Sortino、Calmar 为 `null`。实盘对账补上的实收手续费（`fee_reconciled`）不回写到
  逐笔交易：统计与分布里的每笔净盈亏是成交当时记下的数，当前权益与收益已含修正。
- 每日盈亏按 UTC 日：当天最后一个权益点 − 前一天最后一个权益点（00:00 收盘的点算前一天），启动前一天按初始资金；没有权益点的日子记 0。
  权益点含未平仓位的浮动盈亏。今日收益 = 今天这一项。
- 分布：桶宽 = 最大那笔的绝对值 ÷ 3 向上取到 1 / 2 / 5 × 10ⁿ，0 一定在桶边上，只留首尾有交易的那一段；桶是 `[from, to)`。
- 运行汇总只算运行中 + 暂停中的部署；实盘（真钱）和模拟（模拟资金）分开合计，不相加。已停止的不进汇总，只在策略详情的
  `deploymentRuns` 里列出。合计曲线：各部署沿用自己最近的权益点（还没有点的按初始资金）相加，降采样到 60 点。

回测（SIGLA-1875，规则见 spec §4）：
- `requestedRange` 是请求的区间（相对区间在发起时换算）；`range` 是实际数据段（首根开盘 → 末根收盘，截到归档里有数据的部分），
  缺了整根 K 线时 `truncated: true`。`dataRevision` 是读到的行情（K 线、资金费、市场参数）里最大的数据修订号。
- 结果复用：版本 + 运行配置（按内容）+ 数据段（含资金费读到哪）+ 数据修订号 + 引擎版本相同 → 返回已有那条（请求区间、运行配置 id
  与截断标记按本次请求标注）。
- 配额：每个所有者每个 UTC 日最多新跑 100 次，命中复用的不算。
- 报告摘要存所有者 DO；权益曲线、逐笔交易、成交、没成交的单子存 R2 桶 `BACKTEST_RESULTS`（键 `backtests/<回测 id>.json`）。
- 同一所有者的回测在 DO 里排队，一个落完库再判定下一个（复用与配额不会被并发绕过）。

模拟部署（SIGLA-1877，规则见 spec §5「实现细则」）：
- 生命周期（SIGLA-1879）：暂停中的部署按根只走账本、不进沙箱；连续 3 根出错自动暂停；回撤到上限自动停止；所有者 30 天没打开 App
  （users 的 last_seen，经 `SERVER.lastSeenAt` 每天最多查一次）自动暂停。开平仓 / 规则通知 / 出错 / 自动暂停 / 自动停止与部署状态变更同一事务入 outbox，alarm 投进推送 Queue
  （按 `pushLaneOf` 选车道，部署通知走 txn 车道 `PUSH_TXN_QUEUE`，与 apps/bot 同一条，SIG-131；信封 `{ id, topic, payload, trace }`，失败退避重试、满 12 次置 dead 并记
  `strategy_outbox_dead`，SIG-122），apps/server 按 `strategy` 订阅发。
- 每个所有者 DO 只挂一个 alarm，拨到名下活跃部署（运行中 + 暂停中）里最早的下一次推进（下一根收盘后 10 秒）与 outbox 最早到期中的
  较早者；alarm 先排 60 秒兜底再干活（`runAlarm`），任一环节抛错链也不断。alarm 是持久的：发版重启后照常触发，
  晚到的那次把漏掉的几根一次补跑完。归档还没收录这根、或这根时段的资金费还没到，就 30 秒后再看（资金费最多等到收盘后 30 分钟）。
- 两根之间的引擎快照、部署行、事件（成交 / 平仓 / 没成交的单子 / 求值出错 / 暂停 / 恢复 / 换版本 / 停止 / 引擎升级）、权益曲线都在所有者 DO 的
  SQLite（迁移 v4 / v5）。采集 DO 的盘中检查状态（各所有者报的监视、拉到的 1m）在它的 SQLite（迁移 v4）。
- 启动、停止、暂停、恢复、换版本、alarm 推进在 DO 里排成一队（都要 await 沙箱或归档，输入闸挡不住交错）。
- 所有者 DO 把名下部署的情况报给本环境的采集 DO（`replaceDeployments`）：在跑的币（production 采集每轮先抓；staging 报不到
  production，只读归档）与正在走的那根里各部署的触发区间（盘中止损检查）。
- 盘中止损检查（SIGLA-1878 / SIG-193，规则见 spec §5）：production 收盘后 5 秒优先从连续归档的缓冲读 1m，覆盖不足的币仍按预算
  用 REST 或 allMids 补查。采集 DO 按币比对，只唤醒碰到区间的所有者 DO（`checkIntrabar`）。所有者用引擎在那一分钟按触发价成交、
  落库、推送。production 盘中份额 300 权重 / 分钟，staging 在收盘后 2 秒按预算 100 取数据，只为本环境部署检查。

沙箱（SIGLA-1870，ADR-0227 第 3 条，做法照 [SIGLA-1865 FINDINGS](../../docs/spikes/strategy-dynamic-workers/FINDINGS.md)）：
- 脚本（官方模板也一样）只在 Dynamic Workers 里执行：`globalOutbound: null` 断网、关 Node 兼容层、`cpuMs` 分两档——回测与部署
  启动预热 5 s、部署逐根推进 100 ms；屏蔽层在模块层删掉白名单外的全局、`Math.random` 换抛错桩、冻结内建（`src/sandbox/guest/prelude.ts`）。
- 所有者当天（UTC）用到的版本打进同一个 Worker（每档一个），id = 档位 + 构建产物 + 版本 id 的哈希，只用 `get` 不用 `load`；
  回测、预热整段一次 RPC，部署每根一次 RPC。
- 真终止（死循环 / 超内存）本地测不了，部署后用 `node scripts/sandbox-smoke.mjs <base-url> <会话 token>` 验。

## 行情归档（SIGLA-1871，spec §6）

回测只读 R2 行情归档（桶 `sigla-strategy-market-archive`，两 env 绑同一个），从不直接请求 HL。只有 production（`env.mainnet`，
`ARCHIVE_ROLE = collector`）跑采集并写桶；staging（`reader`）没有 Cron，只读同一份（它的采集 DO 只为本环境部署做盘中止损检查，
见上）。行情在所有环境都用 HL mainnet。

**采集**：Cron `*/15 * * * *` 只唤醒单例采集 DO `ArchiveCollector`（名 `mainnet`）排任务，任务由 DO 的 alarm 按 HL 权重预算分摊着跑：

| 何时 | 任务 |
| --- | --- |
| 每轮（15m 收盘后 5 s） | 每个主 DEX perp 的 15m K 线（有活跃模拟部署的币先抓：production 的所有者 DO 报上来，SIGLA-1877）：行情流覆盖得了就从流里取、不打 HL，覆盖不了走 `candleSnapshot`（见下「行情流」）；收完把能齐的 1h / 4h / 1d 桶聚合出来 |
| 整点 | 刷新主 DEX perp 列表（`meta`，新币自动纳入、下架的停采、市场参数变了生成新修订）+ 每个币的资金费 |
| 新币 / 首次上线 | 一次性回补：15m / 1h / 4h / 1d 原生 K 线（`candleSnapshot` 只给最近 5000 根）+ 资金费全量（每页 500 条，翻到底） |
| 每个整点 | 最近 2 个 UTC 日里还没对过账的那天（日终后 30 分钟起）：1h / 4h / 1d 与 HL 原生逐根对账，对不上只记告警事件（不自动更正）；漏跑的下个整点补上 |

- **补洞**：每次都从序列游标之后抓到现在，漏跑的轮次下一轮自动补齐（15m 回溯窗口 ≈ 52 天）。超出窗口的 15m 缺口补不回来：记
  `gap_unrecoverable` 事件，落在缺口里的长周期桶改抓 HL 原生。
- **节流**：HL 每 IP 1200 权重 / 分钟（[rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)），
  采集只用 600（另一半留给同出口的 Bot），按滑动 60 秒窗口记账：请求前按预估放行，请求后按实际条目记账；不够就把 alarm 拨到窗口腾出来的时刻。
  一轮 15m 约 180 币 × 20 = 3600 权重，约 6 分钟摊完；整点加资金费约 12 分钟。被 429 时整队停一个窗口，任务指数退避。首次上线的全量回补
  （资金费从 2023-05 起约 48 万权重）在常规轮次的空档里跑，约一天。
- **行情流**（SIGLA-2268，ADR-0227 2026-11-12 修订）：采集 DO 经共享 realtime（`createHyperliquidRealtime`，ADR-0008；保活、重连与重订归
  SDK）常驻一条到 HL mainnet `/ws` 的连接，按币订阅 15m `candle`；有流时 alarm 至少每分钟一次（同步币表）。订阅确认早于这根开盘、
  之后一直连着的根从流里取；没推送的根等后面有了推送才按前收平推补（同 REST「下一笔成交时才生成」，[FINDINGS](../../docs/spikes/strategy-ws-candles/FINDINGS.md)），
  停住超过 2 根改用 REST 核对。刚连上、断线重连、新币、推送解码不了（日志 `archive_stream_decode_failed`）的币照旧走 REST。
  流稳定后 15m 采集的 REST 份额降到 150，让给实盘账户读取。部署 Worker 会断开连接，DO 重建后重连。
- **assetCtx 分钟取样**（SIG-191）：同一条 HL WebSocket 订阅一个 `allDexsAssetCtxs`，约 15 秒一帧。主 DEX 按现有 `meta` 的
  universe 下标对齐，仅采在交易的永续。元数据缺失或帧长度错位时，复用现有 `meta` 任务并按每次 20 权重计入采集预算。
  每个 UTC 分钟保留最后一帧有效数据，缺帧分钟留空。分钟样本先存 SQLite，每个 UTC 小时结束后按币封存到 R2。
- **连续 1m K 线**（SIG-193）：同一条 WebSocket 按币加订 1m，沿用 15m 的收盘口径。REST 首轮回补与流覆盖不足时的核对记
  `minuteArchive` 权重，每滚动分钟最多用 120，给 15m 和盘中检查留够份额。分钟行在 SQLite 与盘中检查共用，游标通过小时末尾才封存。
  查 `archive_gap_unrecoverable` 或 `archive_collect_failed` 时用 `interval=1m` 区分分钟采集。规模估算与部署后验收见
  [SIG-193 归档报告](../../docs/spikes/strategy-minute-archive/FINDINGS.md)。
- **告警 / 运营事件**：对账不一致、补不回来的缺口、数据更正、市场参数修订、请求失败——写采集 DO 的 SQLite（`recentEvents` RPC 可查，
  留最近 2000 条），同时以 `archive_<kind>` 结构化日志进 Workers Logs（Observability 里按 `event` 查）。飞书推送是 SIGLA-1886，
  与 Bot 合并 HL 权重判定是往 Bot 的 dataset 写 `hl_request` 记录（ADR-0231 §3，也在 SIGLA-1886）。

**格式与修订号**（`@sigla/strategy/server`，`contexts/strategy/src/infrastructure/archive/chunkFormat.ts`）：

```
candles/<coin>/<interval>/<YYYY-MM>.json   K 线分块（修订 1）
candles/<coin>/1m/<YYYY-MM-DD>/<HH>.json  连续 1m K 线，封存的 UTC 小时分块（修订 1）
candles/<coin>/1m/<YYYY-MM-DD>.json       SIGLA-1878 的旧盘中日块
funding/<coin>/<YYYY-MM>.json              资金费分块（修订 1）
asset-ctx/<coin>/<YYYY-MM-DDTHH>.json      assetCtx 分钟样本，UTC 小时分块（修订 1）
markets/<coin>.json                        市场参数（szDecimals / maxLeverage / 保证金分档）
<上面任一键>.r<N>.json                     该分块的修订 N（N > 1）
revisions.json                             修订清单：当前计数 + 哪些分块有哪些修订（没有 = 从未更正）
coverage.json                              覆盖范围索引（可回测区间 API 读它）
```

- **只追加**：只写到分块的最新修订上，且只收比块内最后一行更晚的行；已有的行不改，过去的月份收齐后不再变。
- **更正**：整份归档的修订计数 +1，被更正的分块整体另存为新号（先写分块、后写清单），旧号原样保留、之后不再追加。回测记下读到的最大
  修订号 R；按「每块取 ≤ R 的最新修订」（`MarketArchive` 的 `asOfRevision`）读归档即复现当时的数据。
- **assetCtx 分块**：正文为 `{v: 1, revision: 1, coin, hour, samples}`。每条样本为
  `[UTC 分钟开盘毫秒, openInterest, markPx, oraclePx, premium, dayNtlVlm]`，按分钟升序。字段沿用 HL 十进制字符串，允许 `premium: null`。
  `hour` 为 UTC 小时开盘毫秒，样本在对应分钟结束后才可用。整小时封存只创建新对象，重试时保留已有对象。
- **R2 用量估算**：每轮每币约 3 次读、1–2 次写（含聚合），约 150 万次写 / 月、300 万次读 / 月（Class A 免费 100 万、Class B 免费 1000 万）。

## 监控与告警（SIGLA-1886，spec §9）

**指标**写 Analytics Engine，列位定稿在 `src/platform/metrics.ts` 文件头：

- strategy 自己的 dataset `sigla_strategy_testnet` / `sigla_strategy_mainnet`（绑定 `STRATEGY_METRICS`）记五类事件：
  - `evaluation`：逐根求值的耗时与结果；
  - `sandbox_trace`：Dynamic Worker tail 回来的 CPU、墙钟与结局；只是抽样，tail 不保证投回，本地恒为 0；
  - `sandbox_worker`：所有者当天第一次用到某个沙箱包时记一次，按天求和 = 不同 Worker 数（计费单位），去重记在 `owner_state`；
  - `backtest`：耗时、结局与是否复用；
  - `collection`：每轮采集的任务数、HL 权重、落后根数、缺口数与延迟（毫秒，最旧那个币离最近一根收盘多久），外加三个容量信号 `alarmMs`（本次 alarm 全程耗时）、`watchCount`（盘中检查在盯的
    区间数）、`deployedOwners`（有活跃部署的所有者数），见下文「采集 DO 的拆分触发线」。
- Bot 同环境的 dataset `sigla_bot_testnet` / `sigla_bot_mainnet`（绑定 `BOT_METRICS`）：采集 DO 每个打到 HL 的请求写一条
  `hl_request`。列位照抄 Bot `metrics.ts`，index 固定 `strategy`，colo 同 Bot 口径。Bot 的红线 cron 按出口 colo 合并判定（ADR-0231 §3），
  所以 **HL 权重逼近上限由 Bot 的红线告警报**，strategy 不另开一条。
- 🔒 不含脚本内容、策略名、参数、报错原文；index = 所有者 user_id（采集为 `collector`）。

**告警**每小时第 9 分跑一轮（两个环境都配了 Cron；production 另有每 15 分钟的采集 Cron，按 `controller.cron` 分派），判定规则在
`@sigla/strategy/server` 的 `evaluateStrategyAlerts`。命中就推飞书（和 Bot 红线同一个群），一轮一条消息：

| 告警 | 条件 | 环境 |
|---|---|---|
| 采集落后 | 有在采的币 15m 落后超过 1 根 | production |
| 求值失败率突增 | 过去 1 h 求值 ≥ 20 次、非 `ok` 占比 ≥ 20%，且 ≥ 此前 24 h 占比的 2 倍（基线不足 20 次只看前两条） | 两个 |
| 沙箱 Worker 超预算 | 今天（UTC）不同 Worker 数 > `SANDBOX_WORKERS_PER_DAY`（staging 200 / production 2000） | 两个 |
| 聚合对账不一致 | 采集 DO 过去 1 h 记下 `reconcile_mismatch` | production |
| 行情流断开 | 过去 1 h 里采集 DO 的 HL WebSocket 断开（或一直连不上）最长超过 1 根 15m，期间 15m 回退 REST（SIGLA-2268） | production |
| 预测资金费率连续采集失败 | 过去 1 h 记录到连续 ≥ 3 次 `predictedFundings` 请求或解码失败。预算不足让过的分钟留空，成功取样重置计数（SIG-192） | production |
| assetCtx 采集停滞 | 过去 1 h 里连续超过 15 分钟缺采，或已结束的小时等待写入 R2 超过 15 分钟（SIG-191） | production |

Analytics SQL 没有本地实现，本地不跑告警。告警不去重：命中期间每小时报一次（同 Bot 红线）。补不回的缺口只进 `collection` 指标与
采集 DO 的事件，不单独告警（spec §9 的告警清单里没有它）。指标的 index 要 user_id：所有者 DO 按名字寻址时把名字记进
`owner_state`，被采集 DO 按 id 唤醒（盘中检查）时回读。

**采集 DO 的拆分触发线**（ADR-0330 §6）：`ArchiveCollector` 现在是单例、不分片。任一条成立就该立 ADR 拆它：

- `collection` 的 `alarmMs` 单次 alarm **p95 > 10 秒**（alarm 是单线程串行，超过它盘中检查与 15m 采集会互相拖）；
- `watchCount` **> 5000**（盘中检查每分钟按它逐个比对）。

`deployedOwners` 只作趋势参考，不单独设线。将来拆分的轴：**价格采样单例**（HL 行情流与 15m 采集留在一个 DO，权重账本只有一份）
+ **按所有者哈希分片比对**（盘中检查的区间比对分到 N 个 DO，各分片读采样单例的价格）。触发线没到之前不动。

## 错误上报（ADR-0317 / SIG-56）

`SENTRY_DSN`（Worker secret，Sentry `sigla-strategy` 项目）：漏了 = Sentry 不初始化，每个 isolate 打一条 `{"event":"telemetry_disabled"}`；
`X-Request-Id` 照样是 trace id。跨 Worker RPC（`SERVER` / `BOT` 及命名入口 `StrategyRpc`）末位带 `TraceCarrier`，调用方一律经
`src/platform/rpcClients.ts`。

```bash
npx wrangler secret put SENTRY_DSN                   # staging；生产加 --env mainnet
```

## 部署

首次部署前确认：`sigla-api-testnet` / `sigla-api-mainnet` 的 `SessionRpc` 入口已在线（service binding 目标），自定义域
`strategy.testnet.sigla.pro` / `strategy.sigla.pro` 由首次 `wrangler deploy` 建。staging = 顶层（`pnpm -F strategy cf:deploy`），
production = `--env mainnet`。

apps/bot 的 `STRATEGY` binding 指向本 Worker 的 `StrategyRpc` 命名入口（SIGLA-1876）：**先发本 Worker、再发 bot**。
反方向本 Worker 的 `EXECUTION` binding 指向同环境 apps/execution 的 `TradeExecutionRpc`（SIG-90，取代 apps/bot 的转发入口）：
**先发 apps/execution、再发本 Worker**（本 Worker 也消费 execution 投的 Queue `sigla-execution-strategy-events-<env>`，🔴 mainnet 发版前先建它与死信队列 `sigla-execution-strategy-events-dlq-mainnet`（本 Worker 消费死信，不存在时部署失败），建前问大佬）；
之后请求形状（`LiveWriteRequest`，含 SIG-90 加的 `grantId`）的改动——哪怕只是加字段、加 `key.source` 命名空间——也要**先发 execution**：入口按严格的
`LiveWriteRequestSchema` 校验，认不出回 `denied: invalid_request`（会计入连续被拒）。回执（`LiveWriteOutcome`）加状态则先发本 Worker。
`StrategyRpc.startLiveDeployment` 的第三个参数从 `client` 改成手机上批准发的授权 `grantId`（SIG-90）：**先发本 Worker、再发 bot**。

模拟部署的推送（SIGLA-1879）要先发 server、再发 strategy（推送意图契约前后兼容的顺序）：先对 `NOTIFICATION_DB` 跑迁移
`0004_strategy_push_kind.sql`（`wrangler d1 migrations apply NOTIFICATION_DB --remote`，同 apps/server 部署步骤）并发
apps/server，再发本 Worker。Queue 用推送两车道 `sigla-push-txn-<net>` / `sigla-push-social-<net>`（SIG-131，与 server / bot 共用）；生产推送栈关着时意图照投、不发。
新增推送种类同理先发 server：kill switch 暂停的 `paused_kill_switch`（SIGLA-2051）。同票 Bot 拉闸时调本 Worker 的
`StrategyRpc.killSwitchEngaged`：先发本 Worker 再发 bot（顺序反了只是这次通知调不到，分钟对账 / 收盘照样会暂停）。
`readiness` 顺带报实盘部署数（SIGLA-2152）：server → bot → 本 Worker（只多一个可选参数，顺序反了只是 Bot 暂时收不到数，续期提醒不带部署数）。

回测大块结果（SIGLA-1875）需要大佬在部署前建桶，按环境各一个（策略数据不跨环境）、不要开公开访问：
`wrangler r2 bucket create sigla-strategy-results-testnet` 与 `wrangler r2 bucket create sigla-strategy-results-mainnet`。
DO 迁移 `v2`（回测加请求区间与复用键列）随发版自动跑。

行情归档（SIGLA-1871）需要大佬在部署前做：

1. **账户升级到 Workers Paid**：采集 DO 每次唤醒要发几十个子请求、用几百毫秒 CPU，Free 计划（每次 50 个子请求、10 ms CPU）跑不动；
   DO 用 SQLite 存储，Free 也有额度限制。
2. **建 R2 桶**（两 env 共用一个）：`wrangler r2 bucket create sigla-strategy-market-archive`。不要开公开访问；无需 CORS。
3. **发版顺序**：先发 production（`--env mainnet`，带 Cron 与新 DO 迁移 `v2`），首轮 Cron 会刷新币列表并开始一次性回补（约一天跑完，
   期间可回测区间逐步变长）；staging 随后发，只读同一个桶。没有新增 secret。

监控与告警（SIGLA-1886）需要大佬在部署后录飞书 webhook，和 Bot 用同一个机器人（交互录入，别用 `--value`）：

```bash
npx wrangler secret put FEISHU_REDLINE_WEBHOOK            # staging；生产加 --env mainnet
npx wrangler secret put FEISHU_REDLINE_SECRET             # 可选：机器人开了签名校验才录
```

没录时告警只记日志（`strategy_alerts_breached`）不投递。两个 Analytics Engine dataset 首次写入时自动创建，不用手动建；
`sigla_bot_*` 是 Bot 已有的 dataset。
4. **上线后核对**：`GET /archive/range?coin=BTC&interval=4h` 有返回；Workers Logs 里没有成片的 `archive_collect_failed`；
   次日 00:30 UTC 后查 `archive_reconcile_mismatch`（正常应为零）。
