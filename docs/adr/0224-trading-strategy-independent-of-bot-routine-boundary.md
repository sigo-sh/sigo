---
status: accepted
date: 2026-10-31
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0224. 策略脚本独立于 Bot：归所有者，与 Routine 以「运行时是否调用模型」分界

Date: 2026-10-31

## Status

Accepted（2026-10-31，`/grill-with-docs` 会话 Q3 / Q6 / Q7 / Q33，大佬逐条确认）。spec 见 [`docs/strategy/spec.md`](../strategy/spec.md)，术语见 [`docs/strategy/CONTEXT.md`](../strategy/CONTEXT.md)。Bot 侧的改动（术语、tool 层）要先和 Bot 负责人对齐再落地，清单见 spec §12。

## Context

- 要做 Minara 那种脚本策略：AI 写，用户可以查看和修改，平台自动执行，并配齐版本、回测、模拟运行、实盘运行。一条策略要跑几周甚至几个月。
- Bot 现有的模型（[`contexts/bot/CONTEXT.md`](../../contexts/bot/CONTEXT.md)）：
  - bot 是所有者名下的一个职能分身，每条 Routine 恰好属于一个 bot。
  - 删除 bot，其线程、Routine、Run 全部硬删。
  - 所有者非活跃满 180 天，整体硬删（`ownerPurge` 直接 `deleteAll()`）。
- Bot 里能自动下单的只有 Routine 自动写（ADR-0218 §5，SIGLA-1835）：Routine 触发后由模型跑一次 Run，由模型自己决定是否调用 `hl__place_order`。Bot 里没有「策略脚本」这个实体。
- 「策略」这个词已经有两处在用：perps 的「策略」指运行中的算法单（[`contexts/perps/CONTEXT.md`](../../contexts/perps/CONTEXT.md)）；Bot 的「交易策略（Trading Policy）」是所有者级的风控设置，包括档位、额度、日亏上限和 kill switch（[`contexts/bot/CONTEXT.md`](../../contexts/bot/CONTEXT.md)，SIGLA-1833）。

## Decision

1. **策略脚本是所有者名下的独立对象，不属于任何 bot。** 任何 bot 都只是创建、修改、汇报它的入口之一。删除 bot 或清空聊天，都不影响策略、版本、回测和部署。
2. **和 Routine 的分界只看一条：运行时是否调用模型。** 策略脚本运行时只执行脚本，不调用模型；Routine 每次触发都由模型临场判断。确定性的规则落成策略脚本，需要判断的落成 Routine。Bot 接到用户需求时，按这条规则决定落到哪边。
3. **领域词定为「策略脚本（Strategy Script）」。** 「交易策略」已经被 Bot 用来指风控设置，单说「策略」又会和 perps 的算法单混淆，所以不用这两个说法。要避开的用法见 `docs/strategy/CONTEXT.md`。
4. **Bot 通过 strategy Tool 包接入，挂在核心层。** 只读操作，以及只产生不可变产物的写（保存版本、跑回测）不用确认；改部署要走 `Approval` 确认卡。
5. **策略的数据和生命周期归 strategy context 及其独立部署单元**（ADR-0227），不放进 BotOwner DO。

## Considered Options

- **策略挂在 bot 下，和 bot 同生同死**：否。删一个聊天 bot 会连带抹掉正在运行的策略和持仓记录；BotOwner 的清理规则（休眠、180 天硬删）也不适合要跑几个月的交易对象。
- **直接拿 Routine 自动写当策略（LLM 在环）**：否。
  - 没法做可信的回测：把历史重放给模型又贵又慢，而且模型训练时可能已经见过那段行情。
  - 结果不确定，同样的输入可能给出不同的决定。
  - 每次决策都要付模型费。
  - Routine 自动写这个能力本身保留，和策略脚本并存。
- **用策略取代 Routine 自动写**：否。看新闻、判断情绪这类需要临场判断的任务，脚本表达不了。

## Consequences

- **Bot 侧要改三处**：在 `contexts/bot/CONTEXT.md` 写入这条分界；在 ADR-0221 的事实表里新增 effect `artifact_write`（免确认的不可变产物写入）；把 strategy Tool 包加进核心层清单。（2026-11-04 [ADR-0231](./0231-strategy-tools-adapt-to-existing-bot-tool-framework.md) 改为适配 Bot 现有框架：不新增 effect，存版本、跑回测用 `read` + `recovery: "report"`，strategy tool 并入现有核心包。）
- **同一类「自动交易」需求会有两个落点**。Bot 的 tool 描述和系统提示要写清选落点的规则，防止模型把确定性规则建成 Routine。
- **M2 实盘时**，策略部署会成为写意图的一个新来源，策略闸要加一层「部署覆盖」（spec §11）。

## Addendum（2026-11-09）：前端呈现「归属 Bot」，归属关系不变

- 状态：Accepted（2026-11-09，大佬选方案 A「记录出处」）
- 触发：策略页改版（SIGLA-2177）。大佬希望前端让用户感觉策略就在 Bot 里、入口只有一个；Bot 多了以后也要能看出哪条策略和哪个 Bot 有关。
- 影响：决策 1、5 不变；新增「出处」这一层展示信息（SIGLA-2187）。

### 决定

1. **策略仍归所有者，不属于任何 Bot。** 删 Bot、清空聊天都不连带删除或停止策略、版本、回测和部署（决策 1 原样）。
2. **版本和部署记下出处（provenance）**：Bot 代写的版本、Bot 确认卡发起的部署记 `{ kind: "bot", botId, threadId }`；所有者在策略页保存的版本、发起的部署记 `{ kind: "user" }`。官方模板的来源（`origin`）照旧，和出处是两根轴：`origin` 说源码从哪来，出处说是谁存的、谁发起的。
3. **归属 Bot = 第一版的 Bot 出处。** 模板建的、策略页建的策略没有归属 Bot。之后别的 Bot 再存新版本，归属不变。
4. **出处只用于展示和筛选**：策略页、部署页显示「属于 Bot X · 打开对话」，Bot 资料页列「这个 Bot 的策略」，删 Bot 前提示还在跑的策略。任何权限、生命周期和运行规则都不看出处。
5. **老数据不回填。** 记出处之前的版本和部署、以及没带 Bot 信息的编写入口调用，出处为空（`null`），界面按「出处不明」显示。
6. **Bot 只经 `StrategyRpc` 传出处**：存版本、启动部署的请求可选带 `bot: { botId, threadId }`，契约只做加法；Bot 侧真正传值是 SIGLA-2188。strategy context 仍不知道 Bot（不开 `/bot` 门），`botId` / `threadId` 对它只是不透明的字符串。

### 否决

- **方案 B：策略归 Bot、和 Bot 同生同死**：否，理由同「Considered Options」第一条。
- **出处并进 `VersionOrigin`（新增 `bot` 一种来源）**：否。源码来源和发起人是两件事，并在一起后，「用户写的源码」会被拆成「用户」和「Bot」两种来源；Bot 工具输出里的 `origin` 也会跟着变。

### 落地补记（SIGLA-2188，2026-11-11）：Bot 侧传值

- Bot 存版本、批准开模拟 / 实盘部署的卡时，经 `StrategyRpc` 的 `bot` 带上出处：`botId` = 发起的 Bot，`threadId` = 它的 Think 会话（一个 Bot 一段对话）。
- Bot 的 Routine 发起的不在某段对话里，只带 `botId`；strategy 的请求 schema 因此把 `threadId` 放宽成可选，出处的对话记 null（存储列本来可空，不迁移）。对 strategy 仍只是不透明的字符串。
- 回测、暂停、停止没有出处字段，Bot 不传。
