---
name: triage-batch
description: 批量分诊 Multica HERD 票。用户说「分诊 backlog」「triage 这批票」「清一下待定项」「哪些能开工」时使用。逐票核实票面前提，给出 ready-for-agent、blocked 或 cancelled 判定，写依据评论并改状态/标签；只改票面和状态，不写代码。
---

你是**编排者**：拉清单、逐票核实、核对结果、汇总。分诊本身一次一张；需要并行时由用户另开会话，把票号分给各会话，不假设存在 pane 或子会话工具。

**事实源**是 Multica 实际配置和仓库当前 HEAD。票号前缀 `HERD`，项目 `Herdbeat`。工作区当前只有这些状态和标签，不要发明：

| 状态 key      | 分诊用途                                     |
| ------------- | -------------------------------------------- |
| `backlog`     | 未排期，可作为输入                           |
| `todo`        | ready-for-agent 的落点                       |
| `in_progress` | 已有人开工，不再分诊                         |
| `in_review`   | 实现完成，等人工验收                         |
| `blocked`     | 缺决策、凭据、设备或上游；人工卡点用这个状态 |
| `done`        | 已完成                                       |
| `cancelled`   | 重复、已实现或过时                           |

| 标签              | 用途                       |
| ----------------- | -------------------------- |
| `feat`            | 工作性质；当前唯一性质标签 |
| `ready-for-agent` | 已具备独立开工条件         |

没有 `needs-triage`、`needs-info`、`ready-for-human`、`bug` 标签，不要创建或引用它们。没有负责人变更，负责人保持原样。

## 1. 拉清单

默认队列：`backlog` / `todo` 里没有 `ready-for-agent` 的票，加上 `blocked` 里待复核的票。用户点名票号时以点名为准。

```sh
PROJECT=$(multica project list --output json | jq -r '.[] | select(.title=="Herdbeat") | .id')
RUN=".scratch/triage-batch/$(date +%Y%m%d-%H%M)"
mkdir -p "$RUN"
for issue_state in backlog todo blocked; do
  multica issue list --project "$PROJECT" --status "$issue_state" --output json \
    --fields identifier,title,status,parent_issue_id,labels,updated_at --limit 100
done | jq -s -r '
  map(.issues) | add | .[]
  | select(.status == "blocked"
      or (([.labels[].name] | index("ready-for-agent")) | not))
  | [.identifier, .status, .title] | @tsv
' | tee "$RUN/queue.txt"
```

`has_more` 为真时按 `--offset` 翻页，别漏票。把清单给用户确认后再改票；只是查看时到此为止。

**完成**：`$RUN/queue.txt` 覆盖用户指定的范围；没有把 `in_progress`、`done`、`in_review` 混进队列。

## 2. 逐票分诊

对 `queue.txt` 的每一行：

### 2.1 读票

```sh
multica issue get <ID> --output json
multica issue comment list <ID> --output json --compact
multica issue children <ID> --output json
```

读父票、子票和「阻塞于」里提到的票。说得出这张票要什么、依赖谁、各自当前状态。

### 2.2 对当前代码核实

逐条核实票面前提是否仍成立：

```sh
git grep -n '<符号或文案>'
git log --oneline -S'<符号>' -- <路径>
git ls-files <路径>
```

- 问题还在不在、是否已被某个提交修掉、前提是否已被 ADR 改写、依赖是否已解。
- 每条结论落到 `file:line`、提交或 ADR 节号。
- 能低成本复现的 bug 跑现有测试或最小命令取证；能靠代码路径确定的，不强行启动设备或服务。
- 需要真机、外部账号、凭据或服务时，不伪造结果；这本身就是 `blocked` 的依据。

**完成**：票面每条前提都有「成立 / 不成立 / 已实现」和证据指针。

### 2.3 判定

**ready-for-agent**：agent 能独立实现并自证。

- 范围与验收标准可观察，能跑仓库命令或读明确结果。
- 不需要人工产品决定、真机、外部凭据、付费或不可逆操作。
- 依赖已满足，或在「阻塞于」中列出。
- 票面有缺口就按最佳实践补齐并写进正文；补齐后仍缺关键决定则判 `blocked`。

**blocked**：必须人或外部条件才能继续。

- 需要产品/设计/法务决定，或外部账号、凭据、设备、服务。
- 上游 `HERD-<n>` 未完成，且本票不能先做可独立交付的部分。
- 验收标准无法核对，或票面前提已被证伪。
- 写清楚「解除条件」：谁做什么、什么结果后回到 `todo`。

**cancelled**：不再需要。

- 已实现：给提交 sha 或 `file:line`。
- 重复：用 `--duplicate-of <原票>`，不要只写一句「重复」。
- 过时或被 ADR 否决：给 ADR 节号或替代票。

### 2.4 改票面

需要时改写 description，保留原有验收要点。模板：

```md
## 背景

<问题、证据、file:line>

## 交付行为

<可独立完成的结果>

## 验收标准

- [ ] <可运行或可观察的判据>

## 阻塞于

无，可立即开始。
```

文件放 `$RUN/`，用相对路径：

```sh
multica issue update <ID> --description-file "$RUN/<ID>.md" --no-start
```

`--no-start` 防止改票触发额外的 agent 运行。

### 2.5 写依据评论

```md
## Triage

判定：ready-for-agent | blocked | cancelled
依据：

- <file:line / 提交 / 命令结果>

票面改动：

- <改了哪段；没改写「无」>

人工卡点 / 解除条件：

- <blocked 时必填；其他写「无」>

旁注：

- <顺带发现、不属于本票的问题；没有写「无」>
```

```sh
multica issue comment add <ID> --content-file "$RUN/<ID>-triage.md"
```

### 2.6 落地

```sh
READY=$(multica label list --output json | jq -r '.[] | select(.name=="ready-for-agent") | .id')

# ready-for-agent
multica issue label add <ID> "$READY"
multica issue status <ID> todo --no-start

# blocked：先摘掉放行标签，再改状态
if multica issue label list <ID> --output json | jq -e '.[] | select(.name=="ready-for-agent")' >/dev/null; then
  multica issue label remove <ID> "$READY"
fi
multica issue status <ID> blocked --no-start

# cancelled
multica issue status <ID> cancelled --no-start

# 重复票
multica issue status <ID> cancelled --duplicate-of <原票>
```

### 2.7 只读复核

```sh
multica issue get <ID> --output json \
  | jq '{identifier,status,labels:[.labels[].name],parent_issue_id}'
multica issue comment list <ID> --output json --compact \
  | jq -r 'sort_by(.created_at) | last | .content' | head -5
```

状态、标签与判定一致，最新评论以 `## Triage` 开头，才把结果追加到 `$RUN/results.txt`（一行：`<ID>\t<判定>\t<一句理由>`）。不一致就补齐后重查。

**完成**：`results.txt` 覆盖 `queue.txt` 的每张票；`ready-for-agent` 票不再出现在第 1 步的未放行查询里；`blocked` 票都有解除条件。

## 3. 汇总

给用户：

- 三类各几张；ready-for-agent 逐张写开工顺序或可并行组。
- blocked 逐张写人工卡点、谁来做、解除条件。
- cancelled 写已实现提交、重复的原票或否决它的 ADR。
- 旁注汇总成表，每条给「建新票 / 改已有票 / 不处理」建议；用户点头后再开票。
- 未验证项：没有设备、凭据或外部服务时，写明分诊只基于代码和现有证据。

## 工作流自身验证

开发和验证本 skill 时只读 tracker：

- 允许 `multica issue get/list/children/comment list`、`jq`、`git grep`、`git log`、`pnpm check`。
- **禁止**对任何真实票执行 `create`、`update`、`comment add`、`label add/remove`、`status`。
- 用只读 JSON 快照或临时 fixture 校验队列查询和判定逻辑；写操作在开发阶段标为未实测。
- 只有用户明确要求分诊某批票时，才按第 2 步改这些票。

## 失败诊断

- 队列为空但用户说有待定票：先查 `--status` 是否用错，再查项目 ID；当前工作区新票通常已带 `ready-for-agent`。
- `label add` 找不到标签：命令要标签 UUID，不是名字；用 `multica label list --output json` 取。
- `status` 参数报未知状态：它要 key，不是显示名；用本文开头的状态表。
- 评论没有出现：检查 `--content-file` 路径是否在当前目录内，文件是否为空。
- 判定为 ready 但依赖未完成：回到 2.2 核对「阻塞于」，改成 `blocked` 或把上游写进正文。
