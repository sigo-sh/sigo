---
name: triage-batch
description: 批量分诊：把 tracker 里一批 needs-triage / needs-info 票，每票一个新会话并行分诊成 ready-for-agent / ready-for-human / cancel，编排者核对、汇总。大佬说「分诊 backlog」「triage 这批票」「清 needs-triage」时用。只改票面，不写代码。
---

你是**编排者**：不分诊具体票，只拉清单、派会话、核对、汇总。每张票由一个新会话按 [`references/ticket-brief.md`](references/ticket-brief.md) 分诊。

`S=$(git rev-parse --show-toplevel)/.agents/skills/triage-batch/scripts`。状态目录 `RUN=$(git rev-parse --git-common-dir)/triage-batch/<日期>`，放 `queue.txt`（票号）、`sessions.txt`（票号 会话 id 状态）、`results.txt`（回报行）、设备锁 `device.lock`。tracker 按票号前缀选：`SIG-` → Multica，`SIGLA-` → Linear 存量票（SIG-14 切换日前，见 [`docs/agents/issue-tracker.md`](../../../docs/agents/issue-tracker.md)「切换日前的 Linear 存量票」）。

## 1. 拉清单

- Multica：状态 `backlog`、带 `needs-triage` 或 `needs-info` 标签的票（ADR-0313）：

  ```bash
  multica issue list --status backlog --output json --fields identifier,title,labels \
    | jq -r '.issues[] | select(any(.labels[]?; .name=="needs-triage" or .name=="needs-info")) | "\(.identifier) \(.title)"'
  ```
- Linear：带 `needs-triage` 或 `needs-info` 标签、状态不是 completed / canceled 的票：

  ```bash
  linear api '{ issues(first:100, filter:{team:{key:{eq:"SIGLA"}}, labels:{name:{in:["needs-triage","needs-info"]}}, state:{type:{nin:["completed","canceled"]}}}) { nodes { identifier title } } }'
  ```

**完成**：`queue.txt` 写全清单，并已对照 list_sessions 排除别的编排会话正在处理的票。

## 2. 派会话（并行）

按 [`docs/agents/parallel-sessions.md`](../../../docs/agents/parallel-sessions.md)「批量派活」：在大佬发消息的这一轮，**一次**为每张票开一个新会话（`use_worktree: false`，分诊不写代码），全部直接开工。prompt 只写差异项：

```
分诊 <ID>。完整读 .agents/skills/triage-batch/references/ticket-brief.md 并照做；编排会话 <自己的 session id>；RUN=<RUN>。
```

把会话 id 记进 `sessions.txt`。

**完成**：每张票都有一个在跑的会话。

## 3. 核对

每收到一条 `TRIAGE` 回报：跑 `$S/check.sh <ID>`，标签 / 状态与回报一致、最新评论以 `## Triage` 开头，才把回报行追加进 `results.txt`。不一致就 SendMessage 那个会话补齐。子会话要 testnet 资金时自己经脚本取用，见 [`test-resources.md`](../../../docs/agents/test-resources.md)。

**完成**：`results.txt` 行数等于 `queue.txt`，且第 1 步的查询重跑结果为空。

## 4. 汇总

向大佬报：三类各几张；ready-for-human 逐张写人工卡点；cancel 写已实现的提交或否决它的 ADR；旁注汇总成一张表，每条建议「建新票（Multica）/ 改已有票 / 不处理」。大佬点头后再归档分诊会话。

**完成**：汇总已发，旁注逐条有处置建议。
