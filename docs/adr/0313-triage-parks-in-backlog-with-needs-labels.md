---
status: accepted
date: 2026-11-17
supersedes: []
amends:
  - 0309-issue-tracker-multica-status-driven-agent-workflow
superseded_by: []
amended_by: []
codified_in: []
---

# 0313. 分诊并入待规划：去掉「待分诊」状态，`needs-triage` / `needs-info` 改为 backlog 里的标签

Date: 2026-11-17

## Status

Accepted（2026-11-17 大佬拍板）。**修订** [ADR-0309](./0309-issue-tracker-multica-status-driven-agent-workflow.md)：

- D3：状态库删掉自建的「待分诊」（`unstarted_2`），从 9 个状态降到 8 个；`backlog` 的角色从「规格齐、负责人已定」扩为「所有未放行的票」。
- D4：`needs-triage` / `needs-info` 从「状态『待分诊』」改为标签；「会离开的放状态」一条对这两个角色不再适用，例外理由见下。
- D6 入口表：dogfood / parity-audit / 外部报告的入口状态从 `unstarted_2` 改为 `backlog`，并打 `needs-triage`。
- 「已知妥协」2（`needs-info` 借用「待分诊 + 负责人」）随之消失，换成本文「后果」里的新妥协。

ADR-0309 其余条款不变。

Decision 2「`backlog` = 所有未放行的票」与 3 中「分诊后票留在 backlog」**由 [ADR-0315](./0315-status-means-can-start-ready-frontier-goes-todo.md) 修订**：分诊判定 `ready-*` 即推 `todo`，`backlog` 只放开不了工的票。

## Context

ADR-0309 D3 新建「待分诊」状态承载 `needs-triage` / `needs-info`，依据是 D4 的原则：分诊角色会离开，所以放状态。上线一天后暴露三个问题：

1. **它挡不住 agent。** Multica 官方文档 `assigning-issues.mdx`：「Only the fixed `backlog` status works this way. A custom status in the `unstarted` category does **not** park work: assigning an agent to an issue there starts a run right away.」票在待分诊时被分配给 agent 会当场开跑。现状只靠约定（负责人是人、`--no-start`）兜着。
2. **它排不到最前。** 上游 `server/internal/issueworkflow/issueworkflow.go` 写死 `fixedHead = [backlog, todo]`，前端 `packages/core/issue-workflows/queries.ts` 写死 `WORKFLOW_HEAD_STATUSES`；自定义状态无论怎么提交都被重排到 `todo` 之后（2026-11-17 实测：提交把 `unstarted_2` 放第一，服务端接受但存回 `backlog, todo, unstarted_2, …`）。内置状态又不可改名。看板上「收件箱」排在「已放行」右边，和语义相反。
3. **官方语义已经覆盖它。** Multica 内置状态没有分诊一步；`backlog` 的定义是「Not starting yet」，是唯一一个分配 agent 不开跑的状态（`issues.mdx`）。没分诊的票正属于「没开始、先放着」。

改上游源码自建镜像能解决 2，但要长期维护补丁，大佬否决。

## Decision

1. **状态**：删掉 `unstarted_2`（待分诊），从「Sigla 交付」与 `Default` 两个工作流移除后归档。未开始只剩 `backlog`（待规划）与 `todo`（待办）。
2. **`backlog` = 所有未放行的票**：没分诊的、等补信息的、分诊完未放行的都在这里。放没放行看状态（`backlog` / `todo`），分没分诊看标签。
3. **标签**：新建 `needs-triage`、`needs-info`。它们与 `ready-for-agent` / `ready-for-human` 组成**执行模式组，非 wayfinder 的票恰好一个**：
   - 分诊前：`needs-triage`；等提出者补信息：`needs-info` + 负责人改为提出者 + `## Triage Notes` 评论。
   - 分诊后：摘掉 `needs-*`，换成 `ready-*`。`ready-*` 照旧在 Done 之后保留。
   - 取消：摘掉 `needs-*`，推到 `cancelled`。
4. **放行闸**：只有带 `ready-for-agent` / `ready-for-human` 的票能离开 `backlog`。带 `needs-*` 的票不推 `todo`、不认领。
5. **收件箱视图**：工作区建保存视图「待分诊」，筛 `needs-triage` / `needs-info` 标签，替代原来的那一列。
6. **互斥由脚本保证**：`triage-batch/scripts/set.sh` 落判定时同一步摘 `needs-*`、加 `ready-*` 或取消，人和 agent 不手动拼。

### 为什么 D4 的原则在这里让步

D4「会离开的放状态」要防的是「同一件事两个真相源」。本文之后，分诊进度只有标签一个真相源，没有同名状态，所以不违背 D4 的本意；让步的只是落点形式。代价是 `needs-*` 不像其它标签那样 Done 后保留，而是分诊时被摘掉——由 §6 的脚本保证摘净。

## Consequences

- 重写 `docs/agents/triage-labels.md` 映射表与 `issue-tracker.md` 的状态表、标签 UUID 表、建票入口表；`AGENTS.md` 的 tracker 一行同步。
- 建票入口改 `backlog` + `needs-triage` 的 skill：`dogfood`、`parity-audit`、`mobile-trade-parity-audit`、`diagnose-mobile`；`triage-batch` 的拉清单条件改为按标签。
- 存量：唯一一张待分诊票 SIG-19 迁到 `backlog` + `needs-triage`。
- **新妥协**：`needs-*` 是会被摘掉的标签，若有人绕过 `set.sh` 手动分诊，可能留下 `needs-triage` 与 `ready-*` 并存的脏票。`triage-batch` 的核对步骤（`check.sh`）把它当不一致处理。
- 看板「待规划」一列混着未分诊与已分诊的票，日常分诊用「待分诊」视图看。
