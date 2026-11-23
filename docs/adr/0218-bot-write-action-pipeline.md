---
status: accepted
date: 2026-10-30
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0220-bot-venue-third-party-text-trust-tiers
  - 0242-bot-long-thread-cold-archive-compaction-and-recall
  - 0336-bot-owner-interjection-yields-running-turn
  - 0370-routine-drops-skill-refs-keeps-auto-trade-open-catalog
codified_in: []
---

# 0218. Bot 写操作管线：单入口、意图哈希绑定审批、执行账本不重放

Date: 2026-10-30

## Status

**来源扩展**（[ADR-0285](./0285-strategy-deployment-writes-through-bot-write-pipeline.md)，2026-11-13）：新增写意图来源 `strategy_deployment`（strategy 的实盘部署经 `StrategyWriteRpc` 进来）：按部署幂等、闸多一层部署覆盖、只减仓的写免额度、「要审批」即拒。

**补充（[ADR-0307](./0307-skills-owner-library-on-demand-methods.md)，2026-11-15，Skill）**：§5 Routine 自动写加第 5 条——本 Run 的在场 skill（`skillsInContext`）每项都是该 Routine 钉住的可信版本，否则 `needs_approval`、理由码 `unpinned_skill`（0307 §6.4）；§3 所有确认卡与回执在有在场 skill 时列出其版本，意图审计记 `skillsInContext`（0307 §6.3）；`persistent_change` 新增 skill 写与 Routine 引用更新两类，拒绝码加 `skill_changed`、`skill_ref_unavailable`。

**适用范围补充**（[ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md) §11，2026-11-10）：写管线管 venue 写与资金；桌面节点动作自己的对外副作用由动作确认管，不进写管线。

Accepted（[SIGLA-1808](https://linear.app/forsigner/issue/SIGLA-1808) grilling 会话，大佬授权「不考虑历史负担、借鉴业界最佳实践、都你帮我决策」）。§3 `Approval`（`persistent_change`，propose 类迁移）已由 [SIGLA-1831](https://linear.app/forsigner/issue/SIGLA-1831) 实现；§1 六段 / §3 venue 写审批 / §6 执行账本与串行 / §8 审计由 [SIGLA-1832](https://linear.app/forsigner/issue/SIGLA-1832)（`hl__place_order`，每笔确认档）实现；§2 闸内自动档与 §4 其余维度 / 底线由 [SIGLA-1833](https://linear.app/forsigner/issue/SIGLA-1833) 实现（含下文 2026-10-31 修订）；§7 由 [SIGLA-1834](https://linear.app/forsigner/issue/SIGLA-1834) 实现；§5 Routine 自动写四条件 + inbox 兜底由 [SIGLA-1835](https://linear.app/forsigner/issue/SIGLA-1835) 实现（Routine 预算口径见 spec §3）。spec 见 [`docs/bot/tool-architecture.md`](../bot/tool-architecture.md) §3。

部分取代：

- [ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md) §2.5「LLM → 结构化 `ToolIntent` → 闸 → 内核校验 → 签名」——阶段扩成本 ADR §1 的六段，`ToolIntent` 改名 `WriteIntent`；闸维度清单由 §4 的两组结构取代（原维度全部保留）。
- PRD D1（`.scratch/sigla-bot/PRD.md`）三档自治——收成两档（§2），「全自动」不再是独立模式。
- SIGLA-1658 的 propose 范式（Think `needsApproval` 挂起 tool part、`superseded` 拒绝码）——由 §3 的 `Approval` 取代。

不变：ADR-0201（Web / 桌面应用内确认即下单）、ADR-0197 / 0201 的手机独占操作、ADR-0217（委托授权与签名不抽象）、ADR-0187 / 0204 / 0215（分类回执、未决写尝试语义）。

## 修订（2026-11-05，长对话压缩）

[ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) 修订「回执追加进线程、模型下一轮从历史里看到」：回执锚点被搬进归档后，模型改从审批台账块看到它。台账块的意图读 `approvals` 表，`describeApprovalReceipt` 带 `intent`。

## 修订（2026-11-09，云电脑）

- [ADR-0258](./0258-bot-computer-trail-audit-and-retention.md) §2 补 §8：`AuditEvent` 新增所有者级 stage `computer_reset` / `computer_banned`（`bot_id` 为空）；云电脑本地操作（`computer_local`）不写审计事件。
- [ADR-0260](./0260-bot-computer-write-intent-return-model-mediated.md) §2：意图来源元数据加 `computerInvolved`（服务端判定，不进 `intentHash`），审批卡与意图创建事件带它；管线六段不变。

## Context

- 写 tool 有三类副作用：venue 写（下单 / 撤单 / swap）、持久变更（画像 / Routine）、云电脑副作用（M1 不做，ADR-0216 留位）。三类都要「先产意图、再过闸、必要时人审、执行、留痕」。
- 业界普查（[SIGLA-1805](https://linear.app/forsigner/issue/SIGLA-1805)、[SIGLA-1812](https://linear.app/forsigner/issue/SIGLA-1812)）：
  - AgentKit / GOAT / 社区 HL MCP 写操作无确认。ElizaOS `gateWalletFinancialExecution` 由经济参数派生确认键、状态存 runtime，LLM 改参数绕不过（起因 GHSA-rqm7-f4jc-84x3）；Aave / Coinbase 官方 MCP 只回审批链接。
  - 写工具崩溃恢复：pi-durable（`replay` 默认 unsafe）、Think（`recovery` 默认 report）、OpenClaw（replay 白名单）都不重跑；opencode 自承 at-least-once，OpenHands / Goose 恢复会重执行。业务幂等只有 `@cloudflare/think` Action Ledger（key + input_hash + pending/settled）在框架层做，ThinkHarness 拿不到。
  - 权限：Codex（`prefix_rule` + `PromptUser`）、Gemini（`argsPattern` + 分层优先级，非交互一律 deny）做到参数级；Goose / Cline 只到 tool 名。
  - 不可信内容：OpenClaw 读过外部内容即 turn taint。
  - ThinkHarness 同批 tool 调用 `Promise.all` 并发执行。
- 现 propose 范式把审批生命周期绑在一轮模型调用上：Routine 来源的 Run 没有在场用户，只能 `not_allowed`；用户发新消息就得把卡 `superseded` 掉；推送批准接不上。

## Decision

### 1. 管线：单入口六段

写 tool 的 handler 只构造 `WriteIntent` 并交给 `contexts/bot` application 层唯一的写服务；tool 没有绕过它的路径，也拿不到签名器（ADR-0217 §3）。

1. **意图 `WriteIntent`**：venue 类型化的结构（如 HL `{ venue, network, action: "order", coin, side, size, limitPx?, reduceOnly, tif, … }`），金融值一律十进制字符串，zod 校验。来源记 Run（聊天 / Routine）与 bot。
2. **报价归一 `PricedIntent`**：服务端现读行情，BigNumber 算 notional、预估成交价、对 mark 的偏离；读不到行情即 `deny`（fail-closed）。
3. **策略闸**：domain 纯函数 `(PricedIntent, 生效策略, 当日用量, 污染标记) → allow | needs_approval | deny`，附理由码闭合集。
4. **审批**（`needs_approval` 时）：见 §3。
5. **执行**：venue 执行适配器 + 执行账本（§5），回执沿用该 venue context 的分类器（ADR-0187 / 0204）。
6. **审计**：每段一条 `AuditEvent`（§6）。

**意图哈希 `intentHash`** = 规范化经济参数（venue / network / 账户 / 动作 / 市场 / 方向 / 数量 / 价格 / 触发价 / reduce-only / tif）的哈希。审批绑定 `intentHash`；任何经济参数变动即新意图、旧审批不适用。

### 2. 审批档位：两档

- **每笔确认**（默认，新所有者落此档）：venue 写一律 `needs_approval`。
- **闸内自动**：闸内 `allow`，越界 `needs_approval`，触碰底线 `deny`。
- 想要「全自动」的用户调宽闸额度；调宽只在手机（ADR-0201 §3）。
- 档位归所有者；bot 级、Routine 级覆盖只能更严。持久变更（画像 / Routine）不分档，恒需确认。
- **不可关底线**（两档都在、无开关）：kill switch、日亏上限（可调不可删）、每日 / 每分钟 action 预算、venue 声明的禁用动作（HL `vaultTransfer` / `agentSendAsset`）、`scheduleCancel` 心跳。

> **2026-10-31 修订（SIGLA-1833，大佬授权按最佳实践直接决策）**：`scheduleCancel` 心跳移出底线、不实现。testnet 实测（一次性新地址，委托 key 签）HL 直接拒：`Cannot set scheduled cancel time until enough volume traded. Required: $1000000. Traded: $0.`——绝大多数用户根本设不了；且文档写明到点「all open orders will be canceled」（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint ，Schedule cancel），撤的是 master 账户全部挂单，含用户手动挂的单与 TP/SL 止损单——对 bot 这种非做市、每笔可人审的执行器，心跳断了反而把用户的止损撤掉，是风险放大。bot 失联时的兜底由 kill switch（不碰链）+ 执行账本按 cloid 回读不重发承担。日后若出现「无人值守挂大量簿上单」的形态（做市类 Routine），再以「仅对已达门槛的账户、仅 opt-in」重开。

### 3. 审批：自建 `Approval`，与模型轮次解耦

- 一个实体管所有需人审的写：`kind`（`venue_write` / `persistent_change` / `computer_effect` 留位）、`intentHash`、意图快照、来源 Run 与 bot、闸理由码、`deadline`、状态 `pending → approved → executed | failed`，或 `pending → denied | expired`。
- 写 tool 调用**立即返回** `awaiting_approval { approvalId }`，本轮模型照常收尾；不挂起 tool part，不存在 `superseded`。
- 用户批准 ⇒ 服务端确定性执行**那份已存的意图**：执行前用现价**重跑一次闸**，超价格保护或额度已变即 `failed` 并给理由，不执行。执行结果作为回执卡追加进该 bot 线程，不自动续一轮模型；下一轮模型从历史里看到它。
- 拒绝 / 过期 ⇒ 永不执行，过期不补执行。deadline 用 Agents SDK `schedule`（ADR-0188 §2.1）。聊天来源 venue 写默认短 deadline、Routine 来源按触发器节奏给，具体值归实现票。
- 确认卡由意图结构渲染，不由模型复述；读过 untrusted 内容的 Run 显示来源域名（沿用现有）。
- 在哪确认：HL 等有委托授权的 venue，任一端应用内确认（ADR-0201）；无委托 venue 每笔由手机主钱包签（ADR-0217 §2），`Approval` 批准即生成手机待签请求（ADR-0207）。启用 / 撤销委托授权、调高闸、解除 kill switch 只在手机；拉下 kill switch 任一端。

### 4. 策略闸维度：核心 + venue 声明

- **核心维度**（venue 无关，写服务统一算）：单笔 notional、日累计 notional、日亏上限、每日 action 预算、每分钟 action 上限、市场白名单、价格保护（意图价对 mark 的最大偏离）、kill switch。
- **venue 维度**（执行适配器声明字段与校验函数）：HL 杠杆上限、reduce-only 约束、禁用动作；其余 venue 接入时声明。
- 规则只是类型化字段比较，BigNumber 全程（铁律 3），不引入 DSL / 正则。默认数值归「HL MVP 首批 tool 清单」或实现票。
- 生效策略 = 所有者策略 ∩ bot 覆盖 ∩ Routine 覆盖（逐维取更严）。

### 5. Routine 自动写

Routine 来源的 venue 写在**同时满足**以下四条时可闸内自动执行，否则转 `Approval` 进 inbox 并推送：

1. 该 venue 有 `active` 委托授权（目前只有 HL）；
2. 所有者档位为闸内自动；
3. 该 Routine 在创建 / 修改确认卡上显式开启「允许自动下单」，并带自己的预算（只能比所有者更严）；
4. 本 Run 未被污染（§7）。

### 6. 执行账本、幂等与串行

- 所有写 tool 标 `recovery: "report"`，驱逐打断不重跑，报 interrupted。
- **执行账本**在所有者 DO SQLite：一行一次尝试，key = venue 客户端单号（HL cloid，由 `approvalId` 或自动执行的 intent id 确定性派生），状态 `pending → submitted → settled | unresolved`。语义同 ADR-0215：带身份的尝试、`unknown` 永不重发、结论只结自己那条。
- DO 重启后，`submitted` 且无回执的行按 cloid 回读（HL `orderStatus` 支持 cloid），回读函数复用该 venue context `/server` 门；回读不到落 `unresolved`，提示用户核实，不重发。
- 同一（venue, 网络）的签名执行走 DO 内串行队列：nonce 单调，ThinkHarness 同批并发调用也只能排队。

### 7. 污染降级

Run 读过 untrusted 内容（现有 `readUntrusted`）⇒ 本 Run 之后的全部写意图强制 `needs_approval`，闸内自动与 Routine 自动写均不例外。

> 口径已由 [ADR-0220](./0220-bot-venue-third-party-text-trust-tiers.md) §4 修订：判据改为「本次模型调用的输入上下文里有 untrusted 包装内容」，venue 自由文本字段也算 untrusted。

### 8. 审计

`AuditEvent` 只追加，存所有者 DO SQLite：意图创建、报价、闸结论与理由码、审批（谁、哪个 client、何时）、提交、回执 / 回读结论、kill switch 变化。用户在 Bot 活动里可见。只记 venue 单号作引用，不作金融权威（ADR-0083）。归档到 R2 按需。

## Considered Options

- **沿用 Think `needsApproval`**：审批生命周期绑在一轮模型调用，Routine 与推送批准接不上，新消息必须 `superseded`。否。
- **审批后重跑模型让它再调一次 tool**：模型可能改参数，审批与执行的不是同一份意图。否；执行已存意图，参数变即新 `intentHash`（借 ElizaOS）。
- **每个写 tool 自己调闸**（ElizaOS 形态）：漏调一处即绕过。否；单入口。
- **保留「全自动」独立模式**（PRD D1 ③）：底线两档都在，③ 只是宽额度的 ②；独立开关等于 yolo，资金动作不该有。否。
- **Routine 永不自动写，一律转审批**：DCA 类例行单失去意义（PRD 用户故事 6）。否；四条件放行。
- **非交互路径遇审批即 deny**（Gemini / Codex）：我们有推送与 inbox，转审批 + 过期作废更有用。否。
- **写 tool `recovery: "rerun"` + venue 侧去重**：HL 对重复 cloid 拒单但其余 venue 未必；at-least-once 是 opencode / OpenHands 的坑。否。
- **规则 DSL**（Codex Starlark / Gemini 正则）：金融闸只比类型化字段，DSL 增加误配面。否。

## Consequences

- `contexts/bot` 新增领域：`WriteIntent` / `PricedIntent` / 策略闸 calculator / `Approval` / 执行账本 / `AuditEvent`；`/server` 门暴露写服务给 `apps/bot`。
- propose 类 tool 迁到 `Approval`（`kind: persistent_change`）：`proposalProtocol.ts` 的确认卡协议与 `PROPOSAL_DENIAL_REASONS` 重写，壳侧确认卡按 `Approval` 渲染，`POST /bots/:botId/proposals/:toolCallId` 换成按 `approvalId`。
- Routine 结构加「允许自动下单」与 Routine 预算字段。
- 两壳新增：`Approval` inbox、回执卡、Bot 活动（审计）视图。
- 签名活路径照常：testnet QA 跑通方可上生产，web 与 mobile 各自验。
