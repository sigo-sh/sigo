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

# 0315. 状态 = 能不能开工：就绪且在 frontier 上的票进 todo，backlog 只放开不了工的票

Date: 2026-11-17

## Status

Accepted（2026-11-17 大佬拍板，「不用考虑任何历史负担」）。**修订** [ADR-0309](./0309-issue-tracker-multica-status-driven-agent-workflow.md) D3 / D5 / D6 与 [ADR-0313](./0313-triage-parks-in-backlog-with-needs-labels.md) Decision 2 / 3：

- `backlog` 不再是「所有未放行的票」，只放**开不了工**的票；就绪且不被挡的票直接进 `todo`。
- D6 入口表：`/to-spec` 父票、设计稿票、分诊判定 `ready-*` 的票入口改 `todo`；`/to-tickets` 子票与 wayfinder 决策票建在 `backlog` 后立刻跑一次放行脚本，frontier 上的进 `todo`。
- D5：stage 推进不再等 orchestrator 手动放行，由 `scripts/multica-advance.mjs` 机械执行；父票在首张子票开工时进 `in_progress`。

## Context

ADR-0309 让所有票出生在 `backlog`，再由人或 orchestrator 推 `todo`，中间多了一层「分诊完但未放行」。对照方法层的原意（[mattpocock/skills](https://github.com/mattpocock/skills) `5863806`）：

- `triage/SKILL.md`：「`ready-for-agent`: fully specified, ready for an AFK agent」。
- `to-tickets/SKILL.md`：「Apply the `ready-for-agent` triage label… the tickets are agent-grabbable by construction」；「Work the **frontier**: any ticket whose blockers are all done」。
- `to-spec/SKILL.md`：父票打 `ready-for-agent`，「no need for additional triage」。
- `wayfinder/SKILL.md`：「the **frontier** is the open, unblocked, unclaimed children」。

方法层只有两个判据：**规格齐不齐**（标签）与**依赖完没完**（frontier），没有「已就绪但未放行」。我们多出的那一层没有消费者，结果是看板上「待办」常年为空、所有就绪票压在「待规划」，开工前还要人手动搬一次。2026-11-17 盘点时，「待办」0 张，「待规划」里 9 张就绪且在 frontier 上的票被压着。

Multica 侧的约束：负责人是 agent 的票一进 `todo` 就起跑（`issues.mdx`）；只有内置 `backlog` 能挡住 agent（ADR-0313）。所以被依赖挡住的票必须留在 `backlog`，不能靠「进 todo 但先别做」表达。

## Decision

1. **状态 = 能不能开工**：
   - `backlog`：开不了工——未分诊（`needs-*`）、被前序 stage 挡住、或被刻意搁置。
   - `todo`：能开工、还没人认领——规格齐（`ready-*` / wayfinder 决策票）且在 frontier 上。
   - `in_progress`：已认领。父票在任一子票开工时进 `in_progress`。
2. **frontier 放行机械化**：`scripts/multica-advance.mjs <父票>` 把父票最早未完成 stage 里（及 unstaged）带 `ready-*` / `wayfinder:<非 map>` 的 `backlog` 子票推 `todo`，并在有子票开工时把父票推 `in_progress`；`--all` 扫全项目。`ticket-pipeline` 的 `close.mjs` 收尾后自动对父票跑一次；子票被取消或手动推 `done` 后手动跑。推 `todo` 不加 `--no-start`：负责人是 agent 时进 `todo` 就开跑，这正是「能开工」的含义。
3. **入口**：
   - `/to-spec` 父票、设计稿票、`architecture-to-tickets` 父票、wayfinder map：`todo`。
   - `/to-tickets` 子票、wayfinder 决策票：先全部建在 `backlog`，建完对父票跑一次 `multica-advance.mjs`。
   - dogfood / parity-audit / 外部报告：`backlog` + `needs-triage`（不变）。
   - 分诊判定 `ready-*`：`set.sh` 摘 `needs-*`、加 `ready-*`、推 `todo`。
4. **刻意搁置**：独立票（无父无子）带 `ready-*` 留在 `backlog` 即表示搁置，放行脚本不碰它；要搁置时在评论里写明原因与何时重看。
5. **放行闸不变**：带 `needs-*` 的票不进 `todo`（ADR-0313）。

## Consequences

- `issue-tracker.md` 状态表、建票入口表、frontier 与收尾小节，`triage-labels.md`，`triage-batch` 的 `set.sh` 与 ticket brief，`architecture-to-tickets`，`AGENTS.md` 同步。
- 存量迁移（2026-11-17 已执行）：`multica-advance.mjs --all` 把 SIG-14 / 22 / 27 / 28 / 29 / 33 / 37 / 38 推 `todo`，父票 SIG-20 / 23 / 34 / 35 推 `in_progress`；独立就绪票 SIG-41 推 `todo`。
- P2 起子票负责人换成 agent 后，stage 收齐会让下一批票同时起跑。批量放行前看 runtime 容量；容量不够时缩小 stage 粒度，不在 tracker 上加闸。
- 若 Multica 将来暴露阻塞边（ADR-0309「已知妥协」1），frontier 改按阻塞边算，放行脚本随之改，本文规则不变。
