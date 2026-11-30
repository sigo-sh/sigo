---
name: architecture-to-tickets
description: 把 /improve-codebase-architecture 报告、code-review 或 diagnosing-bugs 产出的一批候选核实、分档，开成 SIGO 父票和子票。
disable-model-invocation: true
---

你是编排者，负责核实候选、分档、开票、自检，最后交付开工分组。不实现代码，不推送。

## 输入与分流

本 skill 的输入是**一批未经 grill 的候选**，来源有三种：

- `/improve-codebase-architecture` 的 HTML 报告里，用户想直接开票、不再逐个 grill 的那些候选卡片；
- `code-review` 的发现；
- `diagnosing-bugs` 的结论。

用户可以把候选清单直接贴在对话里，也可以给报告路径，报告复制到 `.scratch/architecture-to-tickets/<timestamp>/`。

如果某个方案已经在对话里 grill 定型（例如在报告里挑中一个候选后走完 grilling，或者用过 `/grill-with-docs`），它走主流程 `/to-spec` → `/to-tickets`，不进本 skill。

**事实源**：

- 代码以仓库当前 HEAD 为准，领域约束看 [GLOSSARY.md](../../../GLOSSARY.md)、[领域模型](../../../docs/domain-model.md) 和 [ADR](../../../docs/adr/)。
- 票务写法看 [issue-tracker.md](../../../docs/agents/issue-tracker.md)，项目、状态、标签和命令看 [Multica 约定](../../../docs/agents/multica.md)。

## 1. 核实

逐条把票面要用的事实对到当前代码，不转抄报告：

```sh
git grep -n '<符号或文案>'
git log --oneline -S'<符号>' -- <路径>
git ls-files <路径>
```

- 文件、行号、计数逐项复核，报告里的错误直接改正后再写进票面。
- 凡称「bug」，要找到可达路径：谁写入、谁触发、用户怎样走到。找不到可达路径的降级为「潜在」。
- 能低成本复现的，跑现有测试或最小命令取证，复现不了要写明原因。需要证明基线时跑 `pnpm check`。

**完成**：每个候选都有一行「说法 / 证据指针 / 结论」，错误计数已改正，缺少可达证据的 bug 已降级。

## 2. 分档

把候选分成三档：「先修 / 值得投入 / 暂不做」。每项写一句理由，附证据指针。

这是全流程唯一的人工门：把分档表交给用户，等用户确认后再开票。

**完成**：拿到用户确认过的清单，包括被删掉和改名的项。

## 3. 开票

正文写到 `.scratch/architecture-to-tickets/<timestamp>/` 下。正文要自包含，里面的链接只指向仓库内已提交的文件。每张票包含六段：

- **背景**：问题、证据和涉及的文件，引用 `file:line` 或提交。
- **方向**：选定的做法加一句理由。有分叉时写成「选项 → 选择 → 理由」。
- **接口与落点**：具体的文件、导出、seam 和调用方。跨 context 时按[领域模型](../../../docs/domain-model.md)声明入口。
- **验收**：用 `- [ ]` 写成可机械核对的条目，写明命令和预期结果。
- **阻塞于**：写 `无，可立即开始`，或 `Blocked by: SIGO-<n>`。
- **不做**：范围外但相关的发现，一条一句。

「先修」和「值得投入」档的每个候选各开一张父票，标签加 `feat`。一张票做不完的，拆成垂直切片的子票，带 `--parent` 和 `--stage`，正文开头写 `## 父票 SIGO-<n>`。

建票命令、stage 语义和标签 UUID 一律按 [issue-tracker.md](../../../docs/agents/issue-tracker.md) 里 `/to-spec`（父票）和 `/to-tickets`（子票）的写法执行。建票时不分配人，开工统一走 `ticket-pipeline`。

**完成**：确认清单里的每一项都有父票，拆出的子票都有 `parent_issue_id` 和 `stage`，正文六段齐全。

## 4. 自检与放行

逐票核对：

```sh
node tooling/ticket/cli.mjs show <ID>
git ls-files <票面引用的路径>
git status --short
```

满足下面四条，票才算可以由 agent 独立开工：

- 验收至少有一条，并且全部能由 agent 跑命令或读可观察结果来判断；
- 票面引用的文件都已提交在当前分支上；
- 票面上的设计分叉都写明了决定和理由；
- 依赖已经满足，或者已列在「阻塞于」里。

满足的加 `ready-for-agent`。不满足的留给 `triage-batch`，在交付表里写明缺什么。

**完成**：每张票要么带 `ready-for-agent`，要么记录了待分诊的原因；工作区没有未提交的票面文件。

## 5. 交付

交给用户以下内容：

- **开工分组表**：按 stage 和改动文件是否重叠分成几条并行线，每条线标明入口（`ticket-pipeline SIGO-<n>`）。
- **代拍板清单**：写进票面的决定，尤其是与现有 ADR 冲突、或需要新增 ADR 的。
- **「暂不做」逐条确认**：值得另开票的项，逐条问用户要不要开。
- **未验证项**：没有真实验证过的外部写操作。

开发和调试本 skill 时，遵守 [Multica 约定](../../../docs/agents/multica.md#开发期只读红线) 里的只读红线。
