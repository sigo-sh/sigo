---
status: accepted
date: 2026-11-01
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0231. Bot 接入策略脚本：strategy 适配 Bot 现有 Tool 框架（不新增 effect，并入核心包，HL 红线写进 Bot 的 dataset）

Date: 2026-11-01（2026-11-04 改写）

## Status

Accepted（2026-11-04，大佬拍板，[SIGLA-1868](https://linear.app/forsigner/issue/SIGLA-1868)）。

2026-11-01 的 Proposed 稿要改 Bot 的规则：新增 effect `artifact_write`、把 ADR-0221「核心层一个包」放宽成多个包，HL 红线判定挪到共享包（SIGLA-1867）。这几条都要 Bot 负责人 0xzio 改他定的规则，等确认会卡住 M1 主线。改写后的原则是：**以 Bot 现有框架为准，strategy 来适配**。ADR-0216 / ADR-0218 / ADR-0221 的规则一条都不改，所以不再等确认，知会 0xzio 即可。

spec 见 [`docs/strategy/spec.md`](../strategy/spec.md) §8、§9、§12。起因是 [ADR-0224](./0224-trading-strategy-independent-of-bot-routine-boundary.md) 第 4 条：Bot 通过 strategy Tool 包接入策略脚本。

## Context

- 策略脚本归 strategy context 和独立 Worker `apps/strategy`（ADR-0224 / ADR-0227）。Bot 只是创建、修改、汇报策略的入口之一，需要能读策略、保存新版本、跑回测、管理模拟部署。
- Bot 的事实表（`contexts/bot/src/domain/tools/toolFacts.ts`）有四种 effect：`read` / `venue_write` / `persistent_change` / `computer_effect`。2026-11-04 核过代码，`effect` 只决定两件事：
  - **审批**：`read` 不建审批，其余建同名 `Approval`（`toolRegistry.ts` 的 `approvalKind`）；
  - **驱逐后的恢复**：`read` 缺省 `rerun`，其余 `report`（`recoveryOf`）。只读 tool 可以显式声明 `recovery: "report"`，放弃重跑（ADR-0221 §3，装配断言只拦「非 read 声明 rerun」）。
- 「保存策略版本」和「跑回测」都会写数据，但写出来的是**不可变产物**：新版本不覆盖旧版本，回测结果不改动任何正在运行的部署。spec 用户故事 26 要求 AI 迭代时不用逐次确认。如果按 `rerun` 恢复，驱逐后会重复保存版本、重复扣回测配额。
- ADR-0221 §1：核心层、账户层各一个包，每个 venue 一个包。
- HL 红线（SIGLA-1665）：Bot 的 cron 每小时查本环境的 Analytics Engine dataset，取 `blob1 = 'hl_request'` 的记录，按 colo × 分钟 `SUM(double1)` 算峰值权重，并算当日 429 率（`apps/bot/src/platform/redline.ts`）。策略 Worker 的采集也从 Cloudflare 出口请求 HL，和 Bot 共用同一份 IP 限额，需要合并判定。

## Decision

### 1. 存版本、跑回测：`effect: "read"` + `recovery: "report"`

| tool | effect | recovery | sources | 确认 |
|---|---|---|---|---|
| `get_strategy_guide` | `read`（`exposure: deferred`） | 缺省 `rerun` | user / routine | — |
| `list_strategies` / `get_strategy` | `read` | 缺省 `rerun` | user / routine | — |
| `save_strategy_version` | `read` | **`report`** | user / routine | 免确认 |
| `run_backtest` | `read` | **`report`** | user / routine | 免确认 |
| `start_paper_deployment` / `pause_paper_deployment` / `stop_paper_deployment` / `switch_deployment_version` | `persistent_change` | 缺省 `report` | user / routine | 确认卡（Routine 来源同样进确认卡，spec §8） |

- 效果和 Proposed 稿的 `artifact_write` 相同：不建审批，驱逐后不重跑。Bot 框架零改动。
- **能这样借用 `read` 的判据**，三条必须同时满足：① 写入的东西创建后不可修改；② 它本身不让任何东西开始运行或改变运行；③ 用户随时可以无视它。任一条不满足，就按 `persistent_change` 处理。
- 两个 tool 的契约注释写明「借用 read：只写不可变产物，见 ADR-0231」。strategy tool 的单测钉住它们的 `approvalKind` 为 `null`、`recovery` 为 `report`（SIGLA-1876 落地）。
- 四个部署管理 tool（SIGLA-1880 落地）：建卡前经 `StrategyRpc` 读启动检查 / 部署快照（只读）——不能做的（找不到、已停止、已暂停、同一版本、配额满…）直接回结构化失败、不建卡；能做的建 `persistent_change` 审批，快照存审批的 `preview`。批准后由 Bot 的审批执行表经 `StrategyRpc` 执行，驱逐打断的没有回读，按 `interrupted` 收口。Routine 来源的卡另推 `routine_approval`（原因 `deployment_change`），同 Routine 下单转人审（SIGLA-1835）。

### 2. strategy tool 并入现有 `core` 包

- 不新开包，「核心层一个包」不变。tool 名不带前缀（核心层规则）。核心层恒开（ADR-0221 §4），所有 bot 都看得到，不受「启用的 venue」门控。
- 契约放 `contexts/bot/src/domain/tools/strategy/`，并入 `CORE_TOOL_PACK`。执行放 `contexts/bot/src/application/strategy/`，用 `@sigla/strategy/server` 门的请求契约调 `apps/strategy`（strategy context 不知道 bot，不开 `/bot` 门）。
- `apps/bot` 加一个指向 `apps/strategy` 的 service binding（staging / production 各一，写法同 `SERVER`）。
- 卡片 kind `strategy.backtest`、`strategy.deployment` 按 ADR-0221 §6 做加法，登记进 `CARD_KINDS`，两壳各自渲染。`strategy.backtest` 随 tool 结果出卡，未知 kind 走兜底卡；`strategy.deployment` 是例外：它是部署确认卡的快照（存在审批 `preview` 里），渲染走确认卡读模型（同 venue 写卡），不经 `threadCardsOf`，因此没有兜底卡：没有这个读模型的旧壳不出这张卡（SIGLA-1880）。

### 3. HL 红线合并：strategy 往 Bot 的 dataset 写同格式记录

- strategy Worker 绑定 Bot **同环境**的 Analytics Engine dataset（staging `sigla_bot_testnet` / production `sigla_bot_mainnet`）。每次请求 HL，写一条和 Bot `apps/bot/src/platform/metrics.ts` 的 `hlRequest` 同列位的记录：`blobs = ["hl_request", endpoint, colo]`、`doubles = [weight, status, is429]`；`indexes` 用固定值 `strategy`（Bot 用的是 user ID）。
- Bot 的红线 cron 本来就按 colo × 分钟求和，所以**两边自动合并判定，Bot 代码一行不动**。
- colo 和 Bot 同口径：在 DO 内经 `1.1.1.1/cdn-cgi/trace` 取出口 colo，取不到记 `unknown`。
- strategy 的其他指标（求值、回测、采集延迟等）仍写 strategy 自己的 dataset（ADR-0227 §8）。
- SIGLA-1867 的共享包 `@sigla/hl-redline` 方案不做（分支 `sigla-1867-hl-redline` 留档不合），落地并入 SIGLA-1886。
- SIGLA-1886 落地：写入在采集 DO 的 HL 传输层（`apps/strategy/src/platform/hlInfo.ts` 的计量装饰器 + `metrics.ts` 的
  `botHlRequestPoint`）；staging 的采集 DO 只做盘中检查，它的请求同样写进 `sigla_bot_testnet`。AC2 的「HL 权重逼近上限」告警就由
  Bot 这条红线报，strategy 的告警检查不另判。

### 4. 选落点的规则写进 Bot 的 tool 描述与系统提示

按 ADR-0224 第 2 条：运行时不调用模型的确定性规则落策略脚本，需要临场判断的落 Routine。`contexts/bot/CONTEXT.md` 的 Routine 与策略脚本词条已同步写明（SIGLA-1868）。

## M2 待办（本 ADR 不实现，只登记）

1. **写意图新增来源「策略部署」**（ADR-0218）：实盘部署下单走 Bot 写管线，`WriteIntent` 的来源加一种，审计按来源区分。
2. **策略闸新增「部署覆盖」层**（ADR-0218 / SIGLA-1833）：在所有者 / bot / Routine 三层之外加一层，部署自带的预算、杠杆上限只能比所有者更严。
3. **委托授权扩展到子账户**（可选，ADR-0217）：每个实盘部署用独立 HL 子账户时，API wallet 代子账户签名。
4. **开放更多模型**（看 SIGLA-1876 的评测）：如果 DeepSeek 写 DSL 的质量不达标，按 Bot 现有路径开放：在 `ENABLED_PROVIDERS` 打开对应 provider，并按 SIGLA-1670 的逐模型实测把模型放进 `MODEL_CATALOG`。不为策略单开模型通道，仍用所有者自己的凭证（BYOK）。

M2 这几件都要改 Bot 的写管线，届时和 0xzio 另行对齐。

## Considered Options

- **新增 effect `artifact_write`，并放宽成核心层多包**（2026-11-01 Proposed 稿）：语义最准，但要改 Bot 负责人定的规则，而效果和本方案相同。将来 Bot 给 `read` 加了新含义时再切过去（见 Consequences 代价 1）。
- **存版本、跑回测标 `persistent_change`**：否。每次改脚本、每次回测都弹确认卡，AI 迭代被打断（用户故事 26）。
- **strategy 独立成一个 `layer: core` 的包**：否。违反 ADR-0221 §1「核心层一个包」。
- **strategy 做成 venue 层（`strategy__*`）**：否。策略不是 venue，不碰 venue 账户；放在 venue 层会被「启用的 venue」门控，和「任何 bot 都能调出我的策略」（用户故事 41）冲突。
- **HL 红线判定挪到共享包，多个 dataset 合并判定**（SIGLA-1867）：否。要搬 Bot 的代码；写进同一个 dataset，零改动就能合并。

## Consequences

- Bot 框架的规则零改动，ADR-0216 / ADR-0221 不回填。SIGLA-1876 在 Bot 代码里做的都是加法：核心包加 tool 契约、加执行器、`apps/bot` 加 service binding、`CARD_KINDS` 加 kind。
- **代价 1：`read` 在这两个 tool 上不再等于「无副作用」。** 目前 `effect` 只决定审批和恢复两件事，所以行为正确。如果以后 Bot 按 `read` 做别的事（例如 kill switch 只拦非 read、缓存只读结果、平台暂停时放行只读），这两个 tool 会一起被放行或缓存。到那时改用专用 effect（即 Proposed 稿的 `artifact_write`），改动只有两个 tool 的 facts 和注册表一处。另外，这两个动作不进 Bot 的审批表，记录在 StrategyOwner DO 的版本表和回测表里。
- **代价 2：strategy 依赖 Bot `hl_request` 记录的列位约定，不是共享类型。** Bot 改列位时要同步改 strategy；strategy 侧写入函数的注释指向 `metrics.ts`。
- **代价 3：告警分不出是谁推高的权重。** 红线告警正文只有 colo，看不出是 Bot 还是策略推高的；需要时按 `index` 查 AE 区分。
- **代价 4：跨环境不合并。** staging 和 production 可能共用 Cloudflare 出口，但两边写各自环境的 dataset，红线不合并。这和 Bot 现状一致；staging 采集预算只有 100 / 分钟（ADR-0227 修订，SIGLA-1878）。
