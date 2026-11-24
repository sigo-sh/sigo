---
name: architecture-to-tickets
description: 把已核实的架构候选整理成 Multica HERD 票。用户给出架构评审、code-review 或诊断产出的候选清单，要求「开票」「整理成需求」「把候选变成 HERD 票」时使用。先核实证据、由用户确认分档，再建父票和带 stage 的子票；未核实的候选不开票。
disable-model-invocation: true
---

你是编排者：核实候选、分档、开票、自检、交付开工分组。不实现代码，不推送。

**输入**是当前对话里的候选清单，或用户给的报告路径（放 `.scratch/architecture-to-tickets/<timestamp>/`）。没有候选就停下，让用户先跑 `code-review`、`diagnosing-bugs` 或直接给出清单。不要凭印象补候选。

**事实源**：仓库当前 HEAD、[CONTEXT.md](../../../CONTEXT.md)、[领域模型](../../../docs/domain-model.md)、[ADR](../../../docs/adr/)、Multica 实际配置。tracker 是 Multica，票号前缀 `HERD`，项目 `Herdbeat`。工作区当前只有这些状态和标签，不要发明：

| 状态 key      | 用途                     |
| ------------- | ------------------------ |
| `backlog`     | 未排期                   |
| `todo`        | 可开工或待认领           |
| `in_progress` | 正在实现                 |
| `in_review`   | 实现完成，等人工验收     |
| `blocked`     | 缺决策、凭据、设备或上游 |
| `done`        | 验收标准与证据齐全       |
| `cancelled`   | 重复、已实现或过时       |

| 标签              | 用途                       |
| ----------------- | -------------------------- |
| `feat`            | 工作性质；当前唯一性质标签 |
| `ready-for-agent` | 已具备独立开工条件         |

## 1. 核实候选

逐条把票面要用的事实对到当前代码，不转抄报告：

```sh
git grep -n '<符号或文案>'
git log --oneline -S'<符号>' -- <路径>
git ls-files <路径>
git status --short
```

- 文件、行号、计数逐项复核；报告里的错误直接改正，不写进票面。
- 凡称「bug」，找到可达路径：谁写入、谁触发、用户怎样走到。找不到就降级为「潜在」，不当已确认缺陷开票。
- 能低成本复现的，跑现有测试或最小命令取证；不能复现的写明原因。
- 需要证明基线时跑 `pnpm check`，把它当作当前事实，不假设 CI。

**完成**：每个候选都有一行「说法 / 证据指针 / 结论」；错的计数已改正；没有可达证据的 bug 已降级。

## 2. 分档

分成「先修 / 值得投入 / 暂不做」，每项一句理由，附证据指针。这是全流程唯一的人工门：把表给用户，等用户确认。用户没确认前不建票。

**完成**：拿到用户确认的清单，含被删掉和改名的项。

## 3. 开票

先取实际 ID，不硬编码：

```sh
PROJECT=$(multica project list --output json | jq -r '.[] | select(.title=="Herdbeat") | .id')
ASSIGNEE=$(multica user profile get --output json | jq -r '.id')
FEAT=$(multica label list --output json | jq -r '.[] | select(.name=="feat") | .id')
RUN=".scratch/architecture-to-tickets/$(date +%Y%m%d-%H%M)"
mkdir -p "$RUN"
```

正文写到 `$RUN/` 下的文件，必须自包含，不链临时报告。每张票至少六段：

- **背景**：问题、证据、涉及文件；引用 `file:line` 或提交。
- **方向**：选定的做法和一句理由；有分叉就写「选项 → 选择 → 理由」。
- **接口与落点**：具体文件、导出、seam、调用方；跨 context 时按 [领域模型](../../../docs/domain-model.md) 声明入口。
- **验收**：`- [ ]` 可机械核对，写命令与预期结果，不只写「正常工作」。
- **阻塞于**：`无，可立即开始` 或 `HERD-<n>`；依赖不满足时写清楚。
- **不做**：范围外但相关的发现，一条一句。

父票：

```sh
PARENT=$(multica issue create \
  --title "<可执行的结果句>" \
  --description-file "$RUN/<slug>.md" \
  --project "$PROJECT" \
  --assignee-id "$ASSIGNEE" \
  --status todo \
  --priority none \
  --output json | jq -r '.id')
multica issue label add "$PARENT" "$FEAT"
```

一张票做不完 → 本票作父票，拆垂直切片子票。子票带 `--parent <父票 id>` 和 `--stage <n>`：

```sh
CHILD=$(multica issue create \
  --title "<切片结果>" \
  --description-file "$RUN/<slug>-s1.md" \
  --parent "$PARENT" \
  --stage 1 \
  --project "$PROJECT" \
  --assignee-id "$ASSIGNEE" \
  --status todo \
  --output json | jq -r '.id')
multica issue label add "$CHILD" "$FEAT"
```

`stage` 是顺序屏障：同一 stage 内的子票可并行，stage 全部完成（`done` / `cancelled` / `in_review`）后才放行下一 stage。子票正文也自包含，开头写 `## 父票` 和父票号。

**完成**：每个确认项都有父票；性质标签是 `feat`；拆出的子票都有 `parent_issue_id` 和 `stage`；正文五段齐全。

## 4. 自检与放行

逐票核对：

```sh
multica issue get <ID> --output json \
  | jq '{identifier,status,labels:[.labels[].name],parent_issue_id,stage,description}'
git ls-files <票面引用的路径>
git status --short
```

- 验收标准至少一条，全部是 `- [ ]`，能由 agent 跑命令或读可观察结果判断。
- 票面引用的文件必须已在当前分支，或票面明确写出所在分支；否则新检出里的 agent 看不到。本仓库当前只有本地 `main`、没有远端，不执行 push；引用文件未提交就不放行。
- 票面没有未决的设计分叉；有分叉就写决定和理由，或标 `blocked` 交人。
- 依赖已满足，或在「阻塞于」中列出未完成的 `HERD-<n>`。

自检通过且确实可由 agent 独立开工，才加放行标签：

```sh
READY=$(multica label list --output json | jq -r '.[] | select(.name=="ready-for-agent") | .id')
multica issue label add <ID> "$READY"
```

不满足就留给 `triage-batch`，在交付表里写明缺什么。不要为了「看起来整齐」给所有票加 `ready-for-agent`。

**完成**：每张票要么有 `ready-for-agent`，要么明确记录待分诊原因；没有未提交的票面文件。

## 5. 交付

给用户：

- 开工分组表：按 stage 和改动文件是否重叠分成并行线，每线标入口（父票走 `ticket-pipeline HERD-<n>`）。
- 代拍板清单：写进票面的决定，尤其是与既有 ADR 冲突或新增 ADR 的。
- 「暂不做」里值得另开票的项，逐条问是否开。
- 未验证项：没有真实验证过的外部写操作、未执行的分支或发布路径。

## 工作流自身验证

开发和验证本 skill 时只跑只读命令：`multica issue get/list/children/comment list`、`jq`、`git grep`、`git ls-files`、`pnpm check`。

- **禁止** `multica issue create/update/comment add/label add/label remove/status` 任何真实票。
- 用 `.scratch/` 下的只读快照或本地 fixture 校验正文模板和分档表。
- 建票、加标签、改状态在开发阶段属于未实测写操作；报告里如实写「未验证」，不要用真实票演练。

## 失败诊断

- `issue create` 报 project/assignee 无效：重新跑第 3 步取 ID，不要猜。
- `label add` 报找不到标签：它要标签 UUID，不是名字；用 `multica label list --output json` 取。
- `--description-file` 被拒绝：文件必须在当前工作目录内；放 `.scratch/` 并使用相对路径。
- 子票没有出现在父票下：`multica issue children <PARENT> --output json` 核对；补 `--parent <父票 id>`。
- 票面引用的文件在新检出不存在：先提交到 `main`，或在票面写明分支；不要留悬空指针。
