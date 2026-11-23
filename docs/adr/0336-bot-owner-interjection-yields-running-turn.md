---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0218-bot-write-action-pipeline
  - 0229-bot-thread-incremental-sync-protocol-and-shell-neutral-thread-store
superseded_by: []
amended_by: []
codified_in:
  - contexts/bot/CONTEXT.md
---

# 0336. 所有者插话：在跑的 Run 在下一次模型调用前让位，插话前的写一律转人审

Date: 2026-11-18

## Status

Accepted（2026-11-18）。大佬要求对标 Grok Bot 做「bot 干活时插话 / 停止」；harness 选型（继续用 Think，不换 Pi）与实现路径按最佳实践代拍板；资金边界三条（§5 A / B / C）大佬拍板「都按推荐」。证据见 SIG-163 spike：[`.scratch/bot-steer/FINDINGS.md`](../../.scratch/bot-steer/FINDINGS.md)，原型与 5 个集成用例在分支 `claude/spike-sig163-steer-6b0203`（不合入 develop）。

- **补充** `0218-bot-write-action-pipeline`：写意图策略闸加一条「本线程有排队的所有者插话 ⇒ `needs_approval`」（理由码 `owner_interjected`，§5 A）；停止不打断在途写（§5 B）。
- **补充** `0229-bot-thread-incremental-sync-protocol-and-shell-neutral-thread-store`：客户端在 Run 进行中也发出队首消息（§4）。
- `0188-bot-server-hosted-agent-key-execution-topology` 的 harness 选择（ThinkHarness，Pi 为备胎 adapter）不变，本 ADR 补一条选型理由（§1）。

## Context

Grok Bot 官方文档（<https://docs.x.ai/grok-bot/chat-and-collaboration>）：用户可以 "Send another instruction while work is in progress"，且 "A direct message from you takes priority over background work and can redirect the current turn"；发 "Stop now" 立即停，已做完的不撤销。Sigla 是对标它的个人交易 Agent（ADR-0232），聊天是主入口，插话是核心体验。

现状：

- bot 在所有者 DO 里跑 ThinkHarness（`agents/harness/think`，`agents@0.33.0`）+ `ThinkChat`。ThinkHarness **不支持 steer**：`submit(..., { whenBusy: "steer" })` 抛 `SteerNotSupportedError`，忙时只排队（`node_modules/agents/docs/harnesses/think.md`「Not supported yet」）。
- 两壳共用的 `contexts/bot/src/headless/thread/ThreadSync.ts` 在 Run 进行中（`busy`）不发消息，插话被客户端扣到 Run 结束。
- 停止已有：`session.abort(operationId)`。

Cloudflare 官方把 Pi harness 列为大多数新 agent 的起点（<https://developers.cloudflare.com/agents/harnesses/>），Pi 原生支持 `whenBusy: "steer"`。是否因插话换 Pi，是本 ADR 要先回答的问题。

## Decision

### 1. 留在 ThinkHarness，不为插话换 Pi

对 bot 的硬需求逐项比过（SIG-163 前的评估）：两壳流式聊天协议（`ThinkChat` + `useAgentChat`，AI SDK `UIMessage` 贯穿客户端）、每次模型调用前现定模型 / 凭证 / 可见 tool（`beforeTurn` 返回 `model` / `system` / `activeTools` / `messages`；Pi 的模型、prompt、tool 在请求准备时固定，改动下一次请求才生效）、AI SDK 多 provider 直连（DeepSeek / OpenRouter / Anthropic / OpenAI），Think 都是现成的，Pi 都要自补。Pi 多出的只有原生 steer 与子会话；两者都是 experimental，Pi 由第三方维护且新 minor 的存储格式不可回滚。SIG-163 实测插话能在 Think 上以 ~40 行自建（§2），所以不换。若将来 Think 的扩展口撑不住（例如 `beforeTurn` 拿不到排队信息），再按 ADR-0188 的 port 换 adapter。

### 2. 插话 = 让位

- **谁算插话**：所有者的直接消息（`ThinkChat` 聊天、Channel 转进来的所有者消息，即 `source = user`），在一个 `source = user` 的 Run 进行中到达。
- **收件箱就是 harness 的 operation 队列**。插话照常经 `ThinkChat` 提交，harness 把它排成 queued operation，与消息内容同事务落盘。不加新表，不写 SDK 私有表，不改 Think 的消息树。
- **让位时机**：在跑的 operation 在 `beforeTurn` 开头现查队列；有排队的所有者消息，就 `session.abort(自己)` 并返回不发请求的占位模型，harness 走 aborted 收尾。即**当前一轮 tool 全部落盘之后、下一次模型调用之前**让位，与 Pi steer 的插入点相同。已落盘的 tool 结果保留；正在流式输出的模型调用不打断。
- 排队的插话成为下一个 operation：模型看到原请求 + 已有 tool 结果 + 插话，在这一轮改方向。
- **连发多条**天然合并：中间那条在首次模型调用前（Run 行补建之前）就让位，不产生 Run 行，最后一条的 Run 一次看到全部插话。
- **驱逐**：让位判定每次 `beforeTurn` 现查持久队列，无内存状态；`abort` 与 aborted 收尾同事务。abort 后、settle 前被驱逐，醒来再走一次 `beforeTurn` 再让位一次，结果幂等。SIG-163 Q2 实测不丢、不重、不多跑一轮。
- **不走「收件箱 + Session 句柄写进对话记录」**：一个 operation 的所有 step 写在同一条 assistant 消息里，插话夹不进去；`_callModel` 先读 history 再调 `beforeTurn`，hook 里写的内容会被本次 `put(final)` 覆盖；收件箱消费与对话记录写入不在同一事务（FINDINGS「为什么不走候选做法」）。
- **与 Pi steer 的差异只在记账**：Pi 并进同一 run，本方案新开一个 Run。新 Run 的 `maxSteps`、tool 预算、单 Run 上下文增量预算重新计——插话是所有者本人的新指令，重置合理；成本上限仍由托管额度与每日配额兜。

### 3. Run 新增「已转向」

被让位的 Run 收尾为**已转向**，不再记成停止：`status = cancelled`，`failureReason = redirected`（不新增状态值，沿用 cancelled 的「非失败的提前结束」语义），并记录接手的 Run id。运行详情链到接手的 Run。`ThinkChat` 的 `done` 帧仍是 `outcome: "aborted"`；壳按线程里该 Run 的状态显示「已按新消息转向」，不显示「已停止」。

### 4. 客户端：忙时也发

`ThreadSync` 在 Run 进行中也发出队首消息（仍一次一条，失败重试规则不变）。乐观气泡排在当前流式消息之后；收到「已转向」时，在途层的流式消息按已落盘版本定格。一处改两壳生效，web 与 mobile 各自 `verify` / `verify-mobile` 验一次 `useAgentChat` 在流式中再发一个请求时前一请求的在途层不被打断（SIG-163 只在服务端用原始帧验过）。

### 5. 资金边界（大佬拍板）

- **A. 插话之后的写一律转人审。** 写意图策略闸（ADR-0218 管线，`beforeToolCall` 或策略闸内现查 operation 队列）：本线程有排队的所有者插话 ⇒ 写意图 `needs_approval`，理由码 `owner_interjected`，不走闸内自动档。覆盖「bot 已发出下单调用、命中自动档，用户插话说『等等别下』」的窗口——让位只在下一次模型调用前发生，没有这条，那笔单照样执行。不做：保持原样只靠文案说明。
- **B. 停止不打断在途写。** 已在签名 / 提交的单跑完并落盘（`_runTools` 等全部 tool 返回才收尾；HL 写 tool 执行器不接 `abortSignal`），停止后的回执卡显示真实结果。这是不出现半截状态的前提；执行账本按 cloid 回读、`unknown` 永不重发的规则（ADR-0218 §6）不变。不做：让写 tool 响应 `abortSignal`（会抬高执行账本落入 `unresolved` / `unknown` 的概率）。会响应 `abortSignal` 的非资金 tool（云电脑 / 桌面节点 / connector HTTP）照常被停止取消，副作用由各自确认机制兜底（ADR-0274）。
- **C. Routine 不让位。** Routine / 桌面指令来源的 Run 遇到所有者消息不让位，所有者消息排在它后面，能看到 Routine 的产出；所有者点「停止」仍可打断 Routine。理由：Routine 是窄视图投影（ADR-0242 §11），让位等于丢掉这次例行产出，而且让位前它可能已闸内自动下单（Routine 自动写条件，ADR-0218 §5）。不做 v1：所有者优先、Routine 让位后重排。

### 6. 停止

沿用 `session.abort()`。点「停止」同时撤回已排队的插话（无 id 的 `abort()` 本来就撤回 queued）。壳点击即显示「正在停止…」，`done` 后定格；体感延迟 = 在途 tool 剩余耗时（HL 下单约 1 s）。不做「Stop now」之类文字识别，停止只走按钮 / 快捷入口。

### 7. 审批中不是插话

propose 类 tool 建 `Approval` 后立即返回 `awaiting_approval`，本轮照常收尾（ADR-0218 §3），不存在「Run 卡在审批上」。等审批时用户发的话是普通新消息，卡片照常留在 inbox。

## Consequences

- 用户可见：bot 干活时可以发消息改方向，下一次模型调用即生效；可以随时停，已做的不撤销。运行详情里一次插话多一个 Run。
- 资金安全：插话窗口内的写全部转人审（A）；停止不制造半截写（B）；Routine 产出不被拆（C）。
- 代价：插话后的新 Run 重置单 Run 预算；被让位 Run 的模型调用若正在流式，插话要等它输出完（含随后一轮 tool）才生效。
- 依赖 Think 内部语义（`beforeTurn` 在每次模型调用前跑、`abort` 后 aborted 收尾同事务、tool 全部返回才收尾）。`agents` 升级时，SIG-163 的 5 个用例转成正式回归守住这些语义。
- 现行规则落点（实现票同步）：`contexts/bot/CONTEXT.md`（插话 / 已转向词条）、`apps/bot/AGENTS.md`。

## Alternatives considered

- **换 Pi harness 拿原生 steer**：否，见 §1。
- **收件箱 + Session 句柄写进对话记录**（SIG-163 票面候选）：否，见 §2 末条。
- **插话直接 abort 当前 Run（不等 tool 落盘）**：否。在途写会被中途丢弃或进入未知态，违反 B。
- **Routine 也让位**：v1 否，见 C。
