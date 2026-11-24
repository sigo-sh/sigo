# Multica 约定

本文件是 Herdbeat 使用 Multica tracker 的共享事实源。`architecture-to-tickets`、`triage-batch`、`ticket-pipeline` 共用这里的项目、状态、标签和命令约定；各 skill 只写自己的判定和流程。

## 项目与命名

- 项目标题：`Herdbeat`。票号前缀 `HERD`，例如 `HERD-23`。
- 工作区由当前登录身份决定，用 `multica workspace list --output json` 核对；不要把工作区 ID 写进票面或脚本。
- 取项目 ID 不要硬编码：

```sh
PROJECT=$(multica project list --output json \
  | jq -r '.[] | select(.title=="Herdbeat") | .id')
```

## 状态

2026-11-24 用 `multica issue-status list --output json` 核实。不要发明状态；使用前可重跑该命令。

| 状态 key      | 名称        | 含义                                                     |
| ------------- | ----------- | -------------------------------------------------------- |
| `backlog`     | Backlog     | 未排期；分配到此处不会启动 agent                         |
| `todo`        | Todo        | 已排队或可认领；普通分配会启动 agent，流水线写入用 `--no-start` |
| `in_progress` | In Progress | 正在实现                                                 |
| `in_review`   | In Review   | 实现完成，等人工验收；阶段屏障视为实现完成               |
| `blocked`     | Blocked     | 缺决策、凭据、设备或上游；人工卡点停在这里               |
| `done`        | Done        | 验收标准与证据齐全                                       |
| `cancelled`   | Cancelled   | 重复、已实现或过时                                       |

## 标签

2026-11-24 用 `multica label list --output json` 核实。只用下表六个标签，不要创建或引用其它标签：

| 标签              | 用途                                                   | 配套状态 |
| ----------------- | ------------------------------------------------------ | -------- |
| `feat`            | 工作性质；当前唯一性质标签                             | —        |
| `needs-triage`    | 需要维护者评估                                         | `backlog` |
| `needs-info`      | 等待报告者补充信息                                     | `blocked` |
| `ready-for-agent` | 已具备独立开工条件；允许 agent 执行                    | `todo`   |
| `ready-for-human` | 需要人工实现、决策或验收                               | `blocked` 或 `in_review` |
| `wontfix`         | 不予处理                                               | `cancelled` |

分诊角色与标签的对应见 [triage-labels.md](./triage-labels.md)。没有 `bug` 标签。

## 子票与 stage

- 子票用 `--parent <父票 id>` 和 `--stage <n>` 创建。
- `stage` 是顺序屏障：同一 stage 内的子票可并行；该 stage 全部达到 `done`、`cancelled` 或 `in_review` 后才放行下一 stage。
- `blocked`、`todo`、`in_progress` 不满足阶段屏障。
- 没有 `stage` 的子票排在有 `stage` 的子票之后，按票号排序。

## 命令约定

读操作：

```sh
multica issue get <ID> --output json
multica issue list --project "$PROJECT" --status todo --output json --limit 100
multica issue children <ID> --output json
multica issue comment list <ID> --output json --compact
```

- `multica issue children <ID> --output json` 返回 `{stages:[{stage,total,done,issues}], total, unstaged}`；`unstaged` 是没有 stage 的子票。不要假设存在其它顶层形状。
- `issue list` 有分页；`has_more` 为真时按 `--offset` 继续。

写操作：

```sh
multica issue status <ID> <status-key> --no-start
multica issue update <ID> --description-file "<相对路径>" --no-start
multica issue comment add <ID> --content-file "<相对路径>"
multica issue label add <ID> "$LABEL_ID"
multica issue label remove <ID> "$LABEL_ID"
multica issue status <ID> cancelled --duplicate-of <原票>
```

- 状态参数是 key，不是显示名；key 以上表为准。
- 写状态和正文时加 `--no-start`，避免本次操作再触发一个 agent 运行。
- 标签命令要标签 UUID，不是名字：`multica label list --output json` 取。
- `--description-file` 和 `--content-file` 默认只能读当前工作目录内的文件；把临时文件放 `.scratch/`，用相对路径。不要为绕过限制加 `--allow-external-file`。
- 取消重复票用 `--duplicate-of <原票>`，不要只写一句「重复」。

## 开发期只读红线

开发和验证票务 skill 时只允许 `issue get/list/children/comment list`、`issue-status list`、`label list`、`project list`、`jq`、`git` 和本地 fixture。**禁止**对真实票执行 `create`、`update`、`comment add`、`label add/remove`、`status`；写操作在开发阶段一律标为未实测。只有用户明确要求跑某批分诊或某张父票的流水线时，才可写入目标票。
