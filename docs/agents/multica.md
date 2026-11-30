# Multica 约定

本文件是 Sigo 使用 Multica tracker 的共享事实源。`architecture-to-tickets`、`triage-batch`、`ticket-pipeline`、`implement-ticket` 共用这里的项目、状态、标签和命令约定；各 skill 只写自己的判定和流程。

## 项目与命名

- 项目标题：`Sigo`。票号前缀 `SIGO`，例如 `SIGO-23`。工作区 slug 是 `sigo`，票的网址是 `multica.sigla.pro/sigo/issues/SIGO-<n>`。
- 本机默认工作区不一定是 Sigo。`tooling/ticket` 没设 `MULTICA_WORKSPACE_ID` 时按 slug `sigo` 自动解析；手敲 `multica` 读命令前先 `export MULTICA_WORKSPACE_ID=$(multica workspace list --output json | jq -r '.[] | select(.slug=="sigo") | .id')`。不要把工作区 ID 写进票面或脚本。
- 取项目 ID 不要硬编码：

```sh
PROJECT=$(multica project list --output json \
  | jq -r '.[] | select(.title=="Sigo") | .id')
```

## 状态

2026-11-24 用 `multica issue-status list --output json` 核实。不要发明状态；使用前可重跑该命令。

| 状态 key      | 名称        | 含义                                                            |
| ------------- | ----------- | --------------------------------------------------------------- |
| `backlog`     | Backlog     | 未排期；分配到此处不会启动 agent                                |
| `todo`        | Todo        | 已排队或可认领；普通分配会启动 agent，流水线写入用 `--no-start` |
| `in_progress` | In Progress | 正在实现                                                        |
| `in_review`   | In Review   | 实现完成，等人工验收；阶段屏障视为实现完成                      |
| `blocked`     | Blocked     | 缺决策、凭据、设备或上游；人工卡点停在这里                      |
| `done`        | Done        | 验收标准与证据齐全                                              |
| `cancelled`   | Cancelled   | 重复、已实现或过时                                              |

## 标签

标签和配套状态只有一份事实源：[triage-labels.md](./triage-labels.md)。只用那里列出的标签，不要创建或引用其它标签；核对现状用 `multica label list --output json`。

## 子票与 stage

- 子票用 `--parent <父票 id>` 和 `--stage <n>` 创建。
- `stage` 是顺序屏障：同一 stage 内的子票可并行；该 stage 全部达到 `done`、`cancelled` 或 `in_review` 后才放行下一 stage。
- `blocked`、`todo`、`in_progress` 不满足阶段屏障。
- 没有 `stage` 的子票排在有 `stage` 的子票之后，按票号排序。

## 命令约定

读操作：

```sh
node tooling/ticket/cli.mjs show <ID>
multica issue list --project "$PROJECT" --status todo --output json --limit 100
multica issue children <ID> --output json
multica issue comment list <ID> --output json --compact
```

- 单票优先用 `ticket show`：它复用 `workspaceEnv`，自动解析 `sigo` 工作区，不依赖本机默认工作区。
- 需要原始 `multica issue get` 时，先按上面的 `MULTICA_WORKSPACE_ID` 设置环境；不要用 `multica workspace switch` 改用户默认工作区。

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
- 写状态和正文时加 `--no-start`，避免本次操作再触发一个 agent 运行。`issue create` 没有 `--no-start`；不传 assignee 就不会启动 agent。
- 带 description 的 JSON（`issue create/get/list` 等）可能含未转义控制字符，jq 会报 `Invalid string: control characters`。这类输出用宽松解析：`python3 -c 'import json,sys; d=json.loads(sys.stdin.read(), strict=False); ...'`。jq 只用于 `project list`、`label list` 这类不带正文的输出。
- `issue create` 报错或拿不到 ID 时，先按标题 `issue list` 查重，确认没建成再重试，避免重复开票。
- 标签命令要标签 UUID，不是名字：`multica label list --output json` 取。
- `--description-file` 和 `--content-file` 默认只能读当前工作目录内的文件；把临时文件放 `.scratch/`，用相对路径。不要为绕过限制加 `--allow-external-file`。
- 取消重复票用 `--duplicate-of <原票>`，不要只写一句「重复」。

## 开发期只读红线

开发和验证票务 skill 与 `tooling/ticket/` 时只允许 `issue get/list/children/comment list`、`issue-status list`、`label list`、`project list`、`jq`、`git`、本地 fixture，以及 `tooling/ticket/cli.mjs` 的只读命令和 `--dry-run`；`tooling/ticket` 的测试只用假 tracker。**禁止**对真实票执行 `create`、`update`、`comment add`、`label add/remove`、`status`；写操作在开发阶段一律标为未实测。只有用户明确要求实现某张票、跑某批分诊或某张父票的流水线时，才可写入目标票。

实现票的状态、验收框和证据评论由 `tooling/ticket/cli.mjs` 的 `start` / `close` 写入（正文经 stdin，带 `--no-start`），不手敲上面的写命令。
