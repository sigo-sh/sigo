---
name: ticket-pipeline
description: 按依赖顺序执行一张 HERD 父票下的全部子票。用户给出父票号并要求「逐张做完」「按子票依赖执行」「跑完这个父票」「推进 done」时使用。编排者排序、核对、记录验收证据和偏差、勾验收标准、通过 Multica 推进状态；不擅自改真实票做工作流自测。
disable-model-invocation: true
---

你是**编排者**：排序、执行、核对、收尾。每一张票在当前会话完成实现与验收；需要并行时由用户另开会话，不假设存在 pane、spawn 或子代理工具。

父票号是唯一入口：`ticket-pipeline HERD-<n>`。开工前读 [AGENTS.md](../../../AGENTS.md)、[README.md](../../../README.md)、[领域模型](../../../docs/domain-model.md) 和 [验收约定](../../../docs/agents/acceptance.md)。

## 事实源

tracker 是 Multica，项目 `Herdbeat`。只用实际存在的状态和标签：

| 状态 key      | 用途                                       |
| ------------- | ------------------------------------------ |
| `backlog`     | 未排期                                     |
| `todo`        | 可开工                                     |
| `in_progress` | 本次执行中                                 |
| `in_review`   | 实现完成，等人工验收；阶段屏障视为实现完成 |
| `blocked`     | 缺决策、凭据、设备或上游；流水线停         |
| `done`        | 验收标准与证据齐全                         |
| `cancelled`   | 重复、已实现或过时；不阻塞下游             |

| 标签              | 用途                       |
| ----------------- | -------------------------- |
| `feat`            | 工作性质；当前唯一性质标签 |
| `ready-for-agent` | 允许 agent 独立开工        |

没有 `ready-for-human` 或其他分诊标签。人工验收用 `in_review`，人工阻塞用 `blocked`。

## 0. 实现 worktree

先读父票：

```sh
multica issue get <PARENT> --output json
```

用 `worktree` skill 创建或复用隔离检出（HERD-30 交付）。该 skill 尚不存在时，用本仓库当前约定兜底：

```sh
mkdir -p .scratch/worktrees
git worktree add .scratch/worktrees/herd-<n> -b feat/herd-<n>-pipeline main
cd .scratch/worktrees/herd-<n>
pnpm install --frozen-lockfile
```

已存在同名 worktree 或分支就复用，不重复创建（`git worktree list`、`git branch --list`）。

之后所有命令都在实现 worktree 里跑。不要在主检出直接改子票代码。

**完成**：`git rev-parse --show-toplevel` 指向实现 worktree，依赖已安装。

## 1. 规划

```sh
mkdir -p .scratch/ticket-pipeline
multica issue children <PARENT> --output json > .scratch/ticket-pipeline/<PARENT>.children.json
node .agents/skills/ticket-pipeline/scripts/plan.mjs \
  .scratch/ticket-pipeline/<PARENT>.children.json
```

`plan.mjs` 只读输入，不写 tracker。判定含义：

| 判定      | 动作                                                   |
| --------- | ------------------------------------------------------ |
| `ready`   | 按顺序执行                                             |
| `waiting` | 等更早 stage 或票面「阻塞于」里的票；不要抢跑          |
| `triage`  | 缺 `ready-for-agent`；先用 `triage-batch` 分诊，不执行 |
| `blocked` | 票面或状态已阻塞；停下问用户                           |
| `review`  | 已交人工验收；跳过，记入待验收清单                     |
| `done`    | 已完成；跳过                                           |

排序规则：`stage` 升序，同 stage 按票号；没有 stage 的票排在有 stage 的票之后。`done`、`cancelled`、`in_review` 满足阶段屏障；`blocked`、`todo`、`in_progress` 不满足。

票面「阻塞于」引用父票之外的票时，先核实：

```sh
multica issue get HERD-<n> --output json | jq -r '.status'
```

只有确认是 `done` / `cancelled` / `in_review` 才用 `--resolved HERD-<n>` 放行；否则保持等待。不要凭印象传 `--resolved`。

**完成**：每张子票都有判定；`ready` 的顺序已记录；`waiting` / `triage` / `blocked` 的停点已知。

## 2. 确认

把 plan 表和停点给用户确认：顺序、哪些会停、哪些交人工验收、哪些缺分诊。用户改顺序或范围后重跑 plan，不手工维护第二份状态。

**完成**：用户确认本次执行范围。这是流水线唯一的人工门；之后按最佳实践代用户拍板，并在汇报里列出。

## 3. 逐张执行

每次只处理一张。每张票一个循环：

### 3.1 读票与前置

```sh
multica issue get <ID> --output json
multica issue comment list <ID> --output json --compact
```

确认：

- 状态是 `todo` 或 `backlog`；`in_progress` 只用于中断后续跑。
- 标签含 `ready-for-agent`。
- 票面「阻塞于」已满足。
- 验收标准是 `- [ ]` 且可观察。

任一不满足 → 不写代码，回到规划或先分诊。不要在流水线里替票补一个没人确认的范围。

### 3.2 开工

```sh
multica issue status <ID> in_progress --no-start
```

`--no-start` 防止状态变更再触发一个 agent 运行；当前会话就是执行者。

### 3.3 实现与自测

按 [AGENTS.md](../../../AGENTS.md)、[CONTEXT.md](../../../CONTEXT.md) 和领域模型实现，只改本票范围。先跑最小可观察命令，再跑适用质量门：

```sh
pnpm lint
pnpm types:check
pnpm test
```

票面要求完整质量门时跑 `pnpm check`。票面只要求定向验收时，记录实际跑了哪条，不要写成跑过全部。真实 core 验收用 [验收约定](../../../docs/agents/acceptance.md) 的隔离步骤，并只清理本次启动的资源。

### 3.4 提交

```sh
git status --short
git add <本票文件>
git commit -m "<type>: <结果> (HERD-<n>)"
git show --stat --oneline HEAD
```

只提交本票改动；用户已有改动、无关文件、调试产物不进提交。不 push。本仓库当前只有本地 `main`，没有远端；合入 `main` 需要用户明确要求。

### 3.5 验收证据

写 `$RUN/<ID>-evidence.md`（`RUN=.scratch/ticket-pipeline/<PARENT>`），至少包含：

```md
## 验收证据 HERD-<n>

- 提交：<sha>（`<commit title>`）
- 分支：<branch>
- 质量门：`<命令>` → 通过 / 失败
- 命令与结果：
  - `<命令>` → <实际输出摘要>
- 验收对照：
  - `<AC 原文>` → <结果和证据路径>
- 偏差：
  1. <没做到或只做到一部分的项；没有写「无」>
- 未验证：
  - <缺设备、凭据、外部服务、未跑的真实 core 等；没有写「无」>
```

```sh
multica issue comment add <ID> --content-file ".scratch/ticket-pipeline/<PARENT>/<ID>-evidence.md"
```

证据必须是实际命令和结果，不抄票面推断。编排者亲手重跑的写「已复核」；只来自实现过程的写「本次执行自报」。

### 3.6 勾验收标准

取最新正文，只勾已验证的项：

```sh
multica issue get <ID> --output json | jq -r '.description' \
  > ".scratch/ticket-pipeline/<PARENT>/<ID>-description.md"
```

- 全部验证 → `- [ ]` 改 `- [x]`。
- 部分验证 → 勾成 `- [x] <原文>（部分：见偏差 N）`，偏差小节写同一编号。
- 完全没验证 → 保持 `- [ ]`，并把票移到 `in_review` 或 `blocked`。
- 不假勾；空框和假勾都不可接受。

```sh
multica issue update <ID> \
  --description-file ".scratch/ticket-pipeline/<PARENT>/<ID>-description.md" \
  --no-start
```

### 3.7 推进状态

```sh
# 全部验收标准已验证，且有证据评论与提交
multica issue status <ID> done --no-start

# 实现完成但需要人验（真机、图形会话、人工判断）
multica issue status <ID> in_review --no-start

# 依赖或外部条件卡住
multica issue status <ID> blocked --no-start
```

`in_review` 的票在阶段屏障里视为实现完成，但汇报里必须列「还要验什么」。

### 3.8 只读复核

```sh
multica issue get <ID> --output json \
  | jq '{identifier,status,labels:[.labels[].name],description}'
multica issue comment list <ID> --output json --compact \
  | jq -r 'sort_by(.created_at) | last | .content' | head -5
```

状态、验收框、证据评论三者一致才进入下一张。然后重跑 plan，以 tracker 为唯一进度源；不要维护手工完成表。

**完成（每张）**：有提交、有证据评论、验收框与实际一致、状态已推进、plan 已刷新。

## 4. 收口

全部子票处理完后：

```sh
pnpm check
git status --short
git log --oneline main..HEAD
```

- `pnpm check` 红 → 修一轮；同一症状仍红就停下问用户，不把红树报成完成。
- 需要时对 `main..HEAD` 跑 `code-review` skill；每条发现要么修，要么写不修的理由。
- 工作区必须干净；残留文件要么属于本票并提交，要么清除，不偷偷留下。
- 父票验收标准逐条核对：能由本次执行证明的勾上，其余写偏差或留空并置 `in_review`。
- 父票也写一条证据评论，汇总子票提交、质量门、人工验收项和偏差；然后 `done` 或 `in_review`。

不 push，不合并 `main`，不改其他票。需要发布或合入时交给对应 skill，并按实际配置说明前置条件。

**完成**：`pnpm check` 绿、工作区干净、子票与父票状态和验收框一致、证据评论齐全。

## 5. 汇报

给用户一张表：

| 票       | 提交  | 状态                       | 验收                 | 证据         |
| -------- | ----- | -------------------------- | -------------------- | ------------ |
| HERD-<n> | <sha> | done / in_review / blocked | 全部 / 部分 / 未验证 | <评论或文件> |

另列：

- **待人工验收**：逐条写还要验什么、为什么 agent 验不了。
- **偏差**：每条的编号和影响；没有写「无」。
- **外部限制**：缺设备、凭据、服务、真实 core、远端或 CI 时逐条写，不把文档推断写成实测。
- **代拍板**：编排者替用户定的范围或实现选择。
- **未验证**：开发阶段没有实测的 tracker 写操作、发布路径等。

## 工作流自身验证禁区

开发和验证本 skill（含 `plan.mjs` 与其测试）时：

- 只允许 `multica issue get/list/children/comment list`、`jq`、`git` 和本地 fixture。
- **禁止**对任何真实票执行 `create`、`update`、`comment add`、`label add/remove`、`status`；不得用真实 `HERD-<n>` 演练写操作。
- `plan.mjs` 只读输入；用 `scripts/fixtures/` 或 `.scratch/` 下的只读快照验证规划和状态判断。
- 用 `node --test .agents/skills/ticket-pipeline/scripts/plan.test.mjs` 验证排序、阶段屏障、阻塞判断和只读 CLI。
- 外部写操作在开发阶段一律标为未实测；只有用户明确要求跑某张父票的流水线时，才可对目标票写入。

## 暂停问用户

- 子票缺 `ready-for-agent`、缺验收标准或票面前提被证伪。
- 遇到 `blocked` / `waiting`，或依赖票在父票之外且无法核实。
- 不可逆操作、需要真实凭据/设备/外部服务、涉及人工产品决定。
- 同一张票的同一验证连续两轮不过。
- 最终 `pnpm check` 同一症状修一轮仍红。
- 合入 `main` 出现非机械冲突，或用户已有改动会被覆盖。

其余实现选择按最佳实践代用户拍板，并在汇报里列出。

## 失败诊断

- `plan.mjs` 报「没有子票」：确认父票号正确，且输入来自 `multica issue children --output json`。
- plan 全是 `triage`：子票还没分诊；先跑 `triage-batch`，不要绕过标签直接开工。
- plan 一直 `waiting`：检查更早 stage 是否有 `blocked`/`in_progress`，或「阻塞于」引用了外部票未用 `--resolved` 核实。
- 状态改不动：`multica issue status` 要状态 key；项目/票号写错时先 `multica issue get` 确认。
- 评论或正文更新被拒绝：文件必须在当前工作目录内；用 `.scratch/` 下的相对路径。
- 验收框勾错：用 `multica issue get --output json | jq -r .description` 重新取正文再改，不凭记忆重写整段。
