---
status: accepted
date: 2026-11-22
supersedes: []
amends:
  - 0218-bot-write-action-pipeline
  - 0242-bot-long-thread-cold-archive-compaction-and-recall
  - 0307-skills-owner-library-on-demand-methods
superseded_by: []
amended_by: []
codified_in:
  - contexts/routines/CONTEXT.md
  - contexts/skills/CONTEXT.md
  - contexts/bot/CONTEXT.md
  - contexts/trade-execution/CONTEXT.md
---

# 0370. Routine 去掉 Skill 引用与钉版本，保留自动下单；Run 与聊天同权开目录

Date: 2026-11-22

## Status

Accepted（2026-11-22，`/grill-with-docs` 会话大佬确认整棵设计树）。部分取代：

- [0307-skills-owner-library-on-demand-methods](./0307-skills-owner-library-on-demand-methods.md) **§9**（Routine 显式引用 / 钉版本 / 封闭视图预载 / 引用不可用即不生效 / 先存 skill 再结构化引用），以及 §6.4 第 5 条、§10 里「模板经 `officialSkills` 写入 Routine 引用」的绑定方式；Skill 本体、目录按需读、信任与污染、聊天点名、自写闸不变。
- [0218-bot-write-action-pipeline](./0218-bot-write-action-pipeline.md) **§5** 经 0307 补上的第 5 条（在场 skill ⊆ 钉住可信版本 / `unpinned_skill`）；前四条与「允许自动下单」开关形态不变。
- [0242-bot-long-thread-cold-archive-compaction-and-recall](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) **§11** 经 0307 改成的「Routine 视图无目录 + 预载钉住正文」，以及「task + 引用」来源可信扩口径——改回 **只看 task**；Routine 视图改与聊天同权挂 Skill 目录。

无存量数据：实现一次性硬删 `skillRefs` 及相关列 / API / tool 入参 / 两壳 UI，不做空数组兼容层。落地拆实现票，本 ADR 先定规则。

现行规则落在：`contexts/routines/CONTEXT.md`、`contexts/skills/CONTEXT.md`、`contexts/bot/CONTEXT.md`、`contexts/trade-execution/CONTEXT.md`。

## 背景

Routine 表单上的 Skills 配置（`skillRefs`、钉版本、封闭预载）与「允许自动下单」叠在一起，产品形态重于 Grok Bot / Cue 等同族 personal agent：那边是「skill = 怎么做、routine = 何时做」，instruction 点名或靠目录发现，**跟当前版**，没有无人值守钉版字段。

0307 §9 的钉版与封闭集，主要是为自动下单补「方法集合可审计、不随库漂移」的闸。grill 结论：这层过度了——不可信方法加载本就会让 Run [[污染]]，污染已挡自动下单（0218 §5 第 4 条）；可信方法一改就影响已开自动下单的 Routine，与 Grok 对齐、可接受。自动下单本身仍是交易 Agent 与「只会定时发摘要」的分界（0218 曾否决「Routine 永不自动写」），**保留**。

## 决定

1. **砍掉 Routine ↔ Skill 的结构化引用。** 不再有 `skillRefs`（含来源污记、不可用通知、表单字段、`propose_routine*` 的 `skills` 入参、模板 `officialSkills` → 引用写入）。绑定不靠字段；task 里自然语言点名只是给模型的提示，不是引用。

2. **Routine Run 与聊天同权用 Skill。** 挂 [[Skill 目录]]，可 `read_skill`，始终跟当前版；无封闭视图、无预载钉住正文。Routine Run 仍不挂 `save_skill`（无人值守不得改方法库）。

3. **「允许自动下单」形态不动**：默认关、创建/编辑显式开；闸内自动仍须委托授权、所有者闸内自动档、本 Run 未污染（及既有预算 / webhook 信号等约束）。**删除**「在场 skill 须为钉住可信版本」第 5 条与理由码 `unpinned_skill`。

4. **接受开放目录的后果**：模型可能读到 task 未点名的 skill；可信 skill 编辑后，已开自动下单的 Routine 下次 Run 即跟新。缓解靠写紧 task、`owner_only`、污染闸与限额——不靠封闭集。

5. **模板**：不再带结构化官方 skill 列表写入 Routine；task 可用自然语言点名官方 skill name；做法正文仍住官方 skill，经目录到达。

6. **「用它建 Routine」**：只预填 task 文案（点名 skill），不再产生结构化引用。

7. **版本保留**：去掉「被 Routine 钉住的版本永不裁剪」；保留近 20 版、当前版、最近可信版等原规则。

8. **Routine 来源可信只看 task**（`routine_task_untrusted`）；删除与引用相关的污路径与「手改引用才解污」。

## 考虑过的选项

- **连自动下单一起砍**：Routine 变纯情报/告警，LLM 在环自动交易只剩策略脚本。否——丢掉交易 Agent 差异化；0218 已否决「Routine 永不自动写」。
- **只藏 UI、底下仍钉 `skillRefs`**：表单变干净，系统复杂度还在。否。
- **Routine Run 完全不用 Skill（方法只写进 task）**：更干净，但官方/个人方法无法复用与跟新。否；选开放目录。
- **开了自动下单则一加载任何 skill 就转人审**：比钉版简单，但等于惩罚「按说明书做事」，自动下单几乎用不了 skill。否；污染闸已覆盖不可信。
- **保留软引用、跟 `latest`、不钉版**：仍要维护引用字段与生效合取。否；硬删概念。

## 后果

- 实现票须删：库列与仓储、生效 `skill_ref` blocker、预载 / 封闭目录分支、写闸 `unpinned_skill`、两壳 Skills 字段与「新版本可用」提示、模板 `officialSkills` 实例化路径、相关测试与 `bot-owner-do` 列文档。
- 竞品对齐：形态贴近 Grok「先做通 → 存 skill → 排程」，安全仍靠写管线前四条 + 污染，不靠 Routine 钉 skill。
- 0307 其余章节（Skill 库、信任、自写、官方 skill 实体）继续有效；凡写「Routine 引用 / 钉版本 / 封闭预载」处，以本 ADR 与活文档为准。
