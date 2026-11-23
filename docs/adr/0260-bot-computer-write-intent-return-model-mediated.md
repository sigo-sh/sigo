---
status: accepted
date: 2026-11-09
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0260. 云电脑交易意图回传：只经模型调 venue 写 tool、批量一批一张卡、分析脚本不进策略运行时

Date: 2026-11-09

## Status

Accepted（2026-11-09，SIGLA-2183 设计会话；大佬授权「不考虑历史设计负担，按最佳实践代为决策」）。所属 map：SIGLA-2154「Bot 云电脑（Computer）系统设计」。承 ADR-0216 §5、ADR-0217 §6、ADR-0218、ADR-0220、ADR-0224、ADR-0227、ADR-0256、ADR-0257，不改它们。术语见 `contexts/bot/CONTEXT.md`「云电脑」「分析脚本」「审批」「污染」。 规格见 [`docs/bot/computer.md`](../bot/computer.md)。

## 修订（2026-11-10，执行端建模）

[ADR-0261](./0261-bot-desktop-node-tool-surface-and-execution-target-model.md) §9：来源标注 `computerInvolved: boolean` 改为 `executionTargets: ("computer" | "desktop")[]`，桌面节点的输出同样适用本 ADR。

## 修订（2026-11-09，批量下单不混 perp 与 spot）

SIGLA-2194 testnet 实测（[`FINDINGS`](../spikes/hl-mixed-perp-spot-order/FINDINGS.md)）：一个 `order` action（grouping `na`）同时含 perp 与 spot 单，HL 拒绝整个 action，外层 `status: "ok"`，`statuses` 只回 1 条 `{"error":"Order action has different asset classes."}`；换顺序、去掉 builder 结果相同，两笔都没挂上。故 §3「范围」定为**同一批限同一 `marketType`**，由入参校验在建意图前拦，不再待放开。

实测里 action 级拒绝时 `statuses` 条数少于笔数；§3「回执」逐笔映射不能假设两者等长，具体映射由实现票的 testnet QA 定。

## Context

- 核心场景「跑分析」的终点常是下单：脚本算出再平衡 / 加减仓清单，用户想直接照着下。
- 已定约束：云电脑层永不签名，意图回 Worker 走 venue 写 tool（ADR-0216 §5）；写 tool 只构造 `WriteIntent` 交给唯一写服务，审批卡由意图结构渲染、不由模型复述（ADR-0218 §1、§3）；`computer__*` 输出一律 untrusted，用过云电脑的 Run 恒为污染 Run，写意图一律 `needs_approval`（ADR-0218 §7、ADR-0256 §4）；venue 写端点在出网层硬拦（ADR-0256 §3）。
- 每 Run ≤ 12 次 tool 调用（`RUN_TOOL_CALL_BUDGET`），`computer__*` 计入（ADR-0257 §11）。现有 `hl__place_order` 一次一笔（`docs/bot/tool-architecture.md` §3）。
- HL `order` action 的 `orders` 是数组，一次可提交多笔，grouping 取 `na` / `normalTpsl` / `positionTpsl`；响应按笔给 `statuses`，各笔独立成败（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>，Place an order）。
- 策略脚本（ADR-0224 / 0225 / 0227）是另一种「脚本」：DSL、不可变版本、引擎按 K 线求值、可回测 / 模拟 / 实盘，住 strategy context。

## Decision

### 1. 回传路径：只经模型，不开专用通道

脚本把结果打印到 stdout 或写成文件 → 模型读到 `computer__*` 的结果 → 模型调 `hl__place_order` 等 venue 写 tool → `WriteIntent` → 六段管线（ADR-0218 §1）。

- **不做**任何从工作区直通写服务的通道（如 `computer__submit_intents`、Worker 读 `/workspace/intents.json` 转意图、脚本回调 Worker）。资金动作的入口只有 venue 写 tool 这一个。
- 防注入不靠模型「识破」，靠人审：脚本输出被注入或算错，改出来的参数会原样出现在按意图结构渲染的审批卡上，由用户核对。
- 云电脑里不提供任何「下单」辅助库或 CLI；脚本只产出数据。

### 2. 污染与来源标注

- 降档无新规则：用过云电脑的 Run 已是污染 Run，其写意图恒 `needs_approval`，闸内自动与 Routine 自动写都不例外（ADR-0218 §7、ADR-0256 §4）。不加「云电脑来源一律 deny」：那会废掉核心场景，人审已经是该防线。
- **来源标注**：写服务在构造意图时由服务端（不由模型）记 `computerInvolved`：本 Run 调用过 `computer__*` 即为真。审批卡据此显示一行「本次对话用过云电脑，参数可能来自脚本输出，请逐项核对」，与 untrusted 来源域名一行并列（ADR-0218 §3）。`AuditEvent` 的意图创建事件带同一字段。
- 不把字段算进 `intentHash`（它不是经济参数）。

### 3. 批量下单：新增 `hl__place_orders`，一批一张卡、整批批准

一次产出多笔（再平衡、分档挂单）时，逐笔调 `hl__place_order` 会撞 12 次预算，用户也要连点 N 张卡。新增批量写 tool，云电脑与普通聊天都可用：

| 项 | 规则 |
|---|---|
| 入参 | `orders: [...]`，2–10 笔（KV 可调）；每笔同 `hl__place_order` 的 `coin / marketType / side / size \| notionalUsd / orderType / limitPx? / tif? / reduceOnly?`，**不带 `tp` / `sl`**（grouping 固定 `na`；要止盈止损事后用 `hl__set_position_tpsl`） |
| 范围 | 同一 network、同一账户；混合 perp 与 spot 未实测，实现票先 spike，未证实前限同一 `marketType` |
| 意图 | 整批一个 `WriteIntent`，`intentHash` = 按入参顺序的规范化逐笔经济参数的哈希 |
| 闸 | 每笔照单笔维度判（notional、隐含杠杆、市场白名单、价格保护、reduce-only）；当日累计 notional 计整批合计；action 预算按**笔数**计（比按 L1 action 计保守）；整批取最严结论：任一笔 `deny` 即整批 `deny`，任一笔 `needs_approval` 即整批 `needs_approval` |
| 审批 | 一张卡，按意图结构渲染逐笔表格 + 合计 notional；**整批批准或整批拒绝**，不支持逐笔勾选（勾选即改参数，等于新意图）。批准时整批重过一次闸，任一笔不过整批 `failed`、一笔都不提交 |
| 执行 | 一个 HL `order` action（grouping `na`），builder code 照常注入；每笔 cloid 由 `approvalId`（或自动执行的 intent id）+ 序号确定性派生；执行账本每笔一行 |
| 回执 | 逐笔（挂上 / 成交 / 被拒 + 原因 / 未知），卡片写明「各笔独立成交，可能部分成功」；HL 不保证整批原子成交 |
| 元数据 | `effect: venue_write`，`sources: user / routine`，`exposure: deferred`（日常单笔仍走 `hl__place_order`） |

需要持续挂撤的网格、按 K 线反复执行的规则不是「一批意图」，归策略脚本（§4）。

### 4. 分析脚本与策略脚本的边界

- **分析脚本**：bot 在[[云电脑]]里写、任意语言、在一个 Run 内跑完的程序；产出是给人或模型看的结果、[[产物]]，或供模型照着下的一次性意图。没有版本，不能部署，不能定时或按行情触发。
- **策略脚本**：strategy context 的 DSL 版本，由引擎求值，走回测 / 模拟 / 实盘（ADR-0224 / 0227）。
- **互不引用**：云电脑不调用 strategy 引擎、不读行情归档；策略脚本与引擎读不到[[工作区]]。两边不共享代码或文件。
- **迁移 = 重写**：用户想把分析逻辑变成自动运行，由模型读分析脚本，用 `strategy__*` tool 重写为 DSL 新版本，再照常走回测与实盘启动门槛（spec §11：同标的同周期回测过、实盘只在手机批准）。不做自动转换、导入或「从工作区发布为策略」：两者运行时、精度边界（ADR-0226）与安全模型都不同，转换器只会制造看似等价、实则不等价的版本。
- **判据**：运行时还要模型判断的是 Routine；不要模型、按规则自动下单的是策略脚本；人在场、一次性「算一下再下这几笔」的是分析脚本 + 本 ADR §1。Routine 能否用云电脑由 SIGLA-2184 定。

## Consequences

- `contexts/bot`：`WriteIntent` 来源元数据加 `computerInvolved`；HL 执行适配器新增批量下单（一个意图对多行执行账本、逐笔回执）；策略闸 calculator 支持批量结论聚合。
- 两壳审批卡新增来源提示行与批量表格形态。
- `docs/bot/tool-architecture.md` §3 首批 HL 写 tool 表加 `hl__place_orders` 一行（随实现票）。
- `exec` description（ADR-0257 §9）写明：云电脑里不能下单，算出的单子交回对话，由 bot 调写 tool 并经用户确认。
- 签名活路径照常：批量下单须 testnet QA 跑通方可上生产，web 与 mobile 各自验。

## Rejected

- **专用回传通道（工作区意图文件 / `computer__submit_intents` / 脚本回调）**：第二个写入口，入参直接来自不可信脚本；即使下游仍进同一写服务，也多出一种「意图生产者」要单独审计与限流。省下的只是几次 tool 调用，批量 tool 已解决。
- **云电脑来源一律 deny 或另加冷却期**：核心场景作废；污染规则已强制人审，冷却期只增摩擦、不增信息。
- **批量逐笔勾选批准**：勾选即改参数，审批就不再绑定那份意图；要改就让模型重出一批。
- **批量审批按笔各一张卡**：N 张卡用户只会一路点同意，失去整批核对的意义。
- **分析脚本可「发布为策略」/ 策略引擎读工作区**：见 §4。
