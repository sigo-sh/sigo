# Spike：nightly 专用 Workers Builds trigger（SIGLA-2016）

状态：**已结案——nightly 不走 Workers Builds**。只读探测后大佬裁决不做 CF 实测（不建临时 trigger / hook），三问按结论改判，不再需要答案。

探测日期 2026-11-07，账户 `3dfd0b17…`，Worker `sigla-bot-testnet`（script tag `43a9942b36de415b81b3958bb31baa3d`）。全部用 `cf builds … list/get/logs`，没有创建 / 修改 / 删除任何 CF 资源。

## 现状（实测）

- 每个 Worker 目前只有一个 trigger：`Deploy default branch`，`branch_includes=["develop"]`，`path_includes=["*"]`，`build_command=""`，`deploy_command="pnpm run cf:deploy"`，`root_directory=/apps/bot`。
- 三个 Worker 各有一个 deploy hook `drift-reconcile`（SIGLA-1845），hook 只有 `branch` 和 `deploy_hook_name` 两个字段（`cf schema builds deploy-hooks create`）。
- hook 没有「选 trigger」的字段。hook 构建记录里的 `trigger` 是 `Deploy default branch`，与 hook 同分支 `develop`：**hook 跑的是分支匹配到的 trigger，用它的 build / deploy 命令**（build `e000a197-…`，`build_trigger_source: "deploy_hook"`，deploy 日志 `Executing user deploy command: pnpm run cf:deploy`）。
- trigger 有 `branch_includes/excludes`、`path_includes/excludes`、独立 `deploy_command`、独立环境变量子命令（`cf builds triggers environment-variables`）；创建接口全部必填。

## 三个问题（只读探测所得，未实测）

| # | 问题 | 已知 | 未知（需实测） |
|---|---|---|---|
| 1 | deploy 命令能否换成空操作 | `build_command` 可为空（现网即是）。`--dry-run` 只验证客户端，`deploy_command: ""` 会被发出，服务端是否接受、接受后是否回落成默认 `npx wrangler deploy` 不明。官方文档只写默认值 `npx wrangler deploy`，没写能否留空 | 用 `deploy_command: "true"` 或 `echo` 建 trigger，看构建结果；留空另测一次 |
| 2 | hook 构建的是不是分支最新提交 | 文档未写。hook 构建记录的 `commit_hash` / `commit_message` / `author` 全为空串（对比 push 构建有值），所以平台没传 SHA，只传分支。日志里 `cf:deploy` 的 SHA 被 `(hidden)` | 构建命令里 `git rev-parse HEAD` 打印出来，与 `git rev-parse origin/develop` 对比；先推一个新提交再触发，排除缓存 |
| 3 | 如何让 push 不触发这个 trigger | trigger 的 `branch_includes` / `path_includes` 能收窄。hook 只认分支，所以 nightly trigger 要么占一个**不会被 push 的专用分支**（如 `nightly-eval`，由 cron 把它 fast-forward 到 develop 需要写权限，不可取），要么与 develop 的 default trigger **共用 `develop`** | 同分支两个 trigger 时：push 是两个都跑吗？hook 选哪个？用 `path_includes` 指向一个永不改动的路径能否让 push 不触发它而 hook 仍触发？ |

## 已能得出的结构性风险

hook 只带分支，而同分支已有 `Deploy default branch`。若 nightly 用第二个 trigger 共享 `develop`，hook 到底落到哪个 trigger **是未确认的**，选错就会在 nightly 里真部署 Worker，或在 push 时误跑 eval（花 DeepSeek 钱）。不能靠推理，必须实测。

## 裁决

nightly **不走 Workers Builds**。理由：

1. hook 只带分支，落到哪个 trigger、构建哪个提交，官方都没有保证（上表 #2 #3 的「未知」是平台层面的未承诺，实测一次也不构成保证）。
2. 把构建系统当定时器，测到的是构建产物，不是线上部署的 Worker；prompt、tool 装配、绑定与线上可能不同。
3. 误触发有真部署或烧 DeepSeek 钱的风险。

### 选定方案

staging `apps/bot` 现有每日 cron 只启动一个 Cloudflare Workflow 实例（`env.NIGHTLY_EVAL.create()`），不在 `scheduled` 里跑 eval。

- 每个用例 / 每段摘要链 = 一个 `step.do`：可重试、进度持久，耗时主要是等模型 I/O。
- 复用线上 prompt + tool 装配，测的是部署版本。
- 专用 DO 命名空间与测试身份，不碰真实用户线程。
- `BOT_EVAL_DEEPSEEK_API_KEY` 只作 staging Worker secret，不进生产绑定，不进构建变量。
- 每晚开跑前先查花费上限，超 $2 中止并判红（累计 usage，每个 step 后写入实例状态）。
- 结果走 bot 现有飞书出口，一行，成败都发。
- 不新开 app。
- eval 的用例定义与打分抽成 node / Worker 共用模块；本地 cassette 回放闸（`pnpm -F bot eval` / `eval:record`）不变。`eval:nightly` 脚本变成「本地手动触发 / 调试同一套用例」的入口，`eval:year` 同理（上限 $5）。

### 限额（CF 官方文档，2026-11-07 取）

| 项 | 数值 | 出处 |
|---|---|---|
| Cron 触发的 `scheduled` 墙钟 | 15 分钟 / 次 | <https://developers.cloudflare.com/workers/platform/limits/>（2026-10-29 更新） |
| Cron CPU（付费） | 间隔 < 1 小时 30 s；>= 1 小时 15 min | 同上 |
| 每次调用 subrequest（付费） | 10,000，可到 10M | 同上 |
| Workflow 每 step CPU | 30 s 默认，可配到 5 分钟；墙钟不限 | <https://developers.cloudflare.com/workflows/reference/limits/>（2026-11-04 更新） |
| Workflow 每实例 step 数 | 付费 10,000 默认，可到 25,000 | 同上 |
| 单个 step 结果 | 1 MiB | 同上 |
| 每实例持久状态 | 付费 1 GB | 同上 |
| 并发实例（仅 running 计） | 付费 50,000 | 同上 |
| 实例总时长 | 文档无数值，称只要每个 step 不超 CPU 限制且步数不超限即可一直运行 | 同上 |
| 每 step 重试默认值 | **未核实**（文档只给上限 10,000，默认值没写），实现时显式配 `retries` / `timeout` | 同上 |
| 从 `scheduled` 启动 Workflow | 文档列为受支持触发方式；页内代码示例只有 `fetch` handler，**scheduled 内 `create()` 本身未见示例，SIGLA-2017 首次手动触发时确认** | <https://developers.cloudflare.com/workflows/build/trigger-workflows/> |

另：Workflow 绑定还有 `schedules`（wrangler 内置 cron，最多 100 条）可直接定时建实例（同页文档），可省掉 `scheduled` 里那一步；是否采用留给 SIGLA-2017，ADR 只定「cron 只起实例」。

## 对验收的改判

- 「三个问题都有实测答案」→ 改判：只读探测给出已知 / 未知，不做 CF 实测，三问作废（方案不再依赖 hook）。
- 「给出选定方案」→ 达成，见上。
- 「临时 trigger 已删除」→ 改判：未创建，无需删除；CF 账户零变更（`cf builds triggers list` / `deploy-hooks list` 与探测前一致）。

## SIGLA-2017 落地（2026-11-07）

- **触发方式**：选 Workflow 绑定自带的 `schedules`（`"17 19 * * *"`，配 `concurrency.limit = 1`），不在 `scheduled` 里 `create()`。理由：平台原生，少一层转发；绑定只写在 staging 配置里，生产没有绑定也没有定时（`wranglerConfig.test.ts` 守）。wrangler 4.148 的配置 schema 有 `schedules` / `concurrency` / `default_retention`，`wrangler deploy --dry-run` 通过。上表「`scheduled` 内 `create()` 未见示例」一项随之作废。
- **每 step 重试默认值**：仍未核实（没去测默认值），实现里每个 step 都显式配：模型步 `retries: { limit: 2, delay: "30 seconds", backoff: "exponential" }`、`timeout: "10 minutes"`；读配置 / 投飞书步 `limit: 3`、`timeout: "1 minute"`。
- **step 结果上限 1 MiB 的影响**：摘要链夹具约 2 MB，不能作 step 结果。它放在 KV（按内容哈希作键），每次重放现读；各 step 只返回链状态（账本 + 正文，< 2 KB）与本步花费。
- **本地实测**（`wrangler dev` + `wrangler workflows trigger --local`，真 DeepSeek，HL 读 testnet）：实例 `Completed`，50 个 step（budget + 40 段 + 8 个用例 + report），总耗时 3 分钟，花费 $0.186。node 入口同一套用例跑一遍是 $0.246、230 s。staging 首跑（2026-11-07，手动 `wrangler workflows trigger`，实例 `manual-2026-11-07-1`，develop `09f7e845c`）：`Completed`，50 个 step 全部一次成功（无重试），2 分 53 秒，$0.177；`report` 步 `posted:true`；Workers Logs 有 `nightly_eval_finished`（`eventType: workflow`）。
