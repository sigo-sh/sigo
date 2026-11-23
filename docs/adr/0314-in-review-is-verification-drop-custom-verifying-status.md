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

# 0314. 「审核中」改承载验证：去掉自建「验证中」，逐票不设代码审查关

Date: 2026-11-17

## Status

Accepted（2026-11-17 大佬拍板）。**修订** [ADR-0309](./0309-issue-tracker-multica-status-driven-agent-workflow.md)：

- D3：状态库删掉自建的「验证中」（`started_2`），从 8 个状态（[ADR-0313](./0313-triage-parks-in-backlog-with-needs-labels.md) 之后）降到 7 个，全部是 Multica 内置状态；`in_review` 的角色从「等 code review」改为「交付待验证」。
- D5：父票走完全部 stage 后，orchestrator 的统一 `/code-review` 保留，之后父票推「审核中」等整体验证。
- D7：取消 `sigla-reviewer`；`sigla-qa` 改接「审核中」。执行者从 4 个降到 3 个。
- D8：PR 合并后推到「审核中」（工作区设置 `pr_merge_status = in_review`），不再推「验证中」。

## Context

ADR-0309 在「进行中」与「已完成」之间设了两关：「审核中」做逐票 `/code-review`（Standards + Spec），「验证中」做 testnet / 真机 QA。上线一天后看：

1. **Standards 关与 CI 重复。** ADR-0308 起三条铁律、架构闸、react-doctor、typecheck 都是 CI 的硬门，`ci-ok` 不绿进不了 develop。逐票再审一遍规范是重复劳动。
2. **逐票 code review 从没跑过。** 现行做法是 `ticket-pipeline`「只串行 + 末尾统一 review」，ADR-0309 D5 本身也让 orchestrator 在父票末尾统一审。逐票的「审核中 = code review」没有消费者。
3. **Spec 核对放在验证里更硬。** 对照 AC 在 testnet / 真机逐条取证，是独立于实现者的需求核对，比读 diff 判断「满不满足票面」证据更强。
4. **内置语义正好对口。** Multica 官方对 `in_review` 的定义是「Has a result waiting for review」，agent 默认交付后设 `in_review`。验证就是对交付结果的检验，不需要另建自定义状态；自定义状态还会被固定列序夹在中间，且不享受内置状态的行为。

## Decision

1. **状态**：删掉 `started_2`（验证中），从「Sigla 交付」与 `Default` 两个工作流移除后归档。状态库只剩 7 个内置状态：`backlog` / `todo` / `in_progress` / `in_review` / `blocked` / `done` / `cancelled`。
2. **`in_review` = 交付待验证**：在 testnet / 真机用 `verify` / `verify-mobile` 取证，对照 AC 逐条核，跑 audit 后推 `done`；不过就退回 `in_progress`。签名活路径的验证必须交给人。
3. **逐票不设代码审查关**：Standards 由 CI 守；Spec 由验证时对照 AC 核；跨票的设计层问题由父票收尾的统一 `/code-review` 兜（D5 不变）。
4. **P1 期间（还没有 `sigla-qa`）**：实现者当轮能自证的票，照 `issue-tracker.md`「实现票的收尾」直接推 `done`；需要别人验的票（签名活路径、实现者跑不了的设备）推 `in_review`，负责人改为验证者，并在评论里写清要验什么。
5. **PR 合并去向**：工作区设置 `pr_merge_status` 改为 `in_review`（2026-11-17 已改）。

## Consequences

- `issue-tracker.md` 状态表与 frontier 说明同步；`ticket-pipeline` 测试里拿「验证中」举例的自定义状态用例改为假想状态。
- `scripts/linear-to-multica-*.mjs` 是已执行完的一次性迁移脚本，里面把 Linear `Testing` 映射到 `started_2` 的代码保持原样，不再运行。
- 失去的东西：看板上「已合并、待验证」与「待代码审查」不再分列——后者本来就不存在了。
- 若日后恢复逐票人审（例如开放外部贡献），优先用 GitHub PR review 承载，不在 tracker 上再加状态。
