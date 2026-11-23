---
name: linear-archive-done
description: 归档 Linear 里已 Done 的 issue（SIGLA team）。大佬说「归档 Done」「清理 Done 列」「archive done issues」时用。默认 dry-run 出预览，确认后才真归档。
---

# /linear-archive-done — 归档已完成的 Linear 票

`linear` CLI 没有 archive 子命令（`issue delete` 是永久删，**禁用**），脚本走 `linear api` GraphQL 的 `issueArchive`。归档可逆（Linear 里 unarchive）。

## 用法

```sh
node .claude/skills/linear-archive-done/scripts/archive-done.mjs          # dry-run
node .claude/skills/linear-archive-done/scripts/archive-done.mjs --apply  # 真归档
```

参数见 `node .claude/skills/linear-archive-done/scripts/archive-done.mjs --help`（flag 清单的单一来源，本文不抄）。

## 流程

1. 先跑 dry-run，把「将归档 / 跳过（按原因分组）」摘要给大佬。
2. **大佬确认后**才加 `--apply`；确认的是那份清单，就把它钉进 `--only <票号,...>`（apply 不重算集合，被护栏打回的票会单列出来且 exit 1）。
3. 汇报成功 / 失败计数。失败项不中断，列在末尾。

## 跳过规则（脚本已实现）

以 `state.type == completed` 判 Done（不按状态名）。**不看完成时间**（大佬 2026-11-13 定）。以下一律跳过；每条都查，一张票命中几条就列几条：

- 有父票且父票**未 Done**（子票是父票的进度证据）。父票 Done 即可，不要求父票自身也满足归档条件。`--relax-parent` 能放宽这条，但代价是父票还开着的 Epic 在 Linear 里失去进度证据（主线视图直接白掉），只在大佬显式同意后开。
- 带 `ready-for-human` label（还在等大佬看）。
- 它 `blocks` 某张**未完成**票（frontier 查询靠 blocked-by，别让依赖链断）。
- 挂着**未合并** GitHub PR（用 `gh pr view` 判）。

## 注意

- 大佬给了数量（「归档 50 张」）当上限用：凑不够就报实际可归档数 + 挡住最多的前几个原因，规则不动；要放宽先问大佬。
- 「父票未 Done」组按父票聚合、按挡住张数倒序——排前面的多半是子票做完但 Epic 没收口，提醒大佬收口即可放出一批，不要代改父票状态。
- 跳过里的 `ready-for-human` 可能是做完忘摘的陈旧 label，可以提醒大佬清，但不要代摘。
