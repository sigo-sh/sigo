---
name: ticket-pipeline
description: 编排一张父票下的全部子票：每张子票在独立会话里实现，编排者负责排序、放行、核对、交接、统一 review 与收口。
disable-model-invocation: true
---

你是**编排者**：排序、派活、放行、核对、交接、拍板，不写业务代码。每张子票由一个**新会话**用 `implement-ticket` skill 实现；跑完的会话不接下一张票，避免上下文串票。

调用参数是父票号：`ticket-pipeline HERD-<n>`。开工前读 [AGENTS.md](../../../AGENTS.md)、[README.md](../../../README.md)、[Multica 约定](../../../docs/agents/multica.md) 和 [验收约定](../../../docs/agents/acceptance.md)。

`S=<实现 worktree>/.agents/skills/ticket-pipeline/scripts`。**状态文件**是唯一事实源：`<git common dir>/ticket-pipeline/<PARENT>.json`，所有 worktree 共用。每步先 `node $S/state.mjs show <PARENT>`，做完立刻 `set`；会话被压缩后从 `show` 续跑，不翻历史。

## 0. 实现 worktree

```sh
multica issue get <PARENT> --output json
bash .agents/skills/worktree/worktree-manager.sh list
bash .agents/skills/worktree/worktree-manager.sh create feat/herd-<n>-pipeline   # 已有就复用
cd <脚本最后一行输出的绝对路径>
pnpm install --frozen-lockfile
```

新检出先预热已知环境坑，见 [failure-modes.md](references/failure-modes.md)「新 worktree」。之后编排者的命令都在实现 worktree 里跑，子会话也开在这里。

**完成**：`git rev-parse --show-toplevel` 指向实现 worktree，依赖已装。

## 1. 规划

```sh
node $S/state.mjs plan <PARENT>
```

它从 Multica 读子票，按 stage 与票号排序，给出 tracker 判定（ready / waiting / triage / blocked / review / done），并在首次运行时记下 base（当前 HEAD）。票面「阻塞于」引用父票之外的票：先 `multica issue get` 核实它是 `done` / `cancelled` / `in_review`，再 `plan <PARENT> --resolved HERD-<x>`。

然后逐张定两件事，用 `set` 写进状态：

- **线**（`line=`）：默认全部 `main`，在同一个实现 worktree 里串行。只有同 stage、改动文件不相交的票才另开一条线并行；会动根 `package.json`、`pnpm-lock.yaml`、`tooling/typescript-config`、`.oxlintrc.json` 或同一个 context 的票必须同线。拿不准就同线。
- **模型**（`model=`）：按 [models.md](references/models.md)。

流水线外的票（人工 QA 等）记 `status=skip note=<原因>`；缺 `ready-for-agent` 的先用 `triage-batch` 分诊。

**完成**：每张非 done 票都有线和模型；跳过的有原因。

## 2. 确认

把 `show` 的表给用户：顺序、分线（另开线的写理由）、模型、会停在哪几张、哪几张要真机或模拟器、哪几张缺分诊。用户改了什么就 `set` 进去。

**完成**：用户确认本次范围。这是唯一的人工门；之后按最佳实践代用户拍板，并在汇报里列出。

## 3. 派会话

在 Claude 桌面按 [desktop.md](references/desktop.md) 做：**在用户确认的同一轮**，给每张 pending 票和统一 review 的修复轮各预开一个会话。每条线的第一张直接开工，其余排队等放行。开完 `set <PARENT> <ID> session=<会话名>`，开工的那张再加 `status=running`。

**完成**：每张 pending 票都有会话，首张已开工。

## 4. 逐张收

子会话停下时，app 会叫醒编排者。每张票一个循环：

1. **读汇报**：子会话的最后一条消息（提交、`pnpm check`、偏差、过渡物、未验证）。子会话提问就按最佳实践作答（`SendMessage`），属于暂停条件的转给用户。
2. **核对**：`node $S/audit.mjs <PARENT> <ID>`。有 ✗ → 把输出里的「补发」原样 `SendMessage` 给该会话，等它再停下，回到 1。全 ✓ → 下一步；⚠ in_review 记进人工验收清单（还要验什么、为什么 agent 验不了）。
3. **交接**：audit 打出的偏差和过渡物逐条判断归属。影响后续子票的写到那张票的评论里：「上游 <ID>（<sha>）遗留：…」或「上游 <ID>（<sha>）过渡物：…，由本票删除」。只影响用户决策的记进待拍板清单。轮到接收过渡物的票收尾时，确认过渡物确实已删除。
4. **放行**：`set <PARENT> <ID> status=done commit=<sha>`（in_review 的记 `status=review`）。这就是下一张的开工信号。随后 `SendMessage` 给同一条线的下一张：「<ID> 已放行，现在开工」。排队循环可能已经丢了，叫醒不能省。
5. `node $S/state.mjs next <PARENT>` 看还有什么可开、什么在等。

升级、卡住、会话失联的处理见 [models.md](references/models.md)「升级」和 [failure-modes.md](references/failure-modes.md)。

**完成（每张）**：audit 全 ✓，遗留和过渡物都有去处，状态已放行，下一张已叫醒。`next` 报「全部完成」时进入第 5 步。

## 5. 统一 review

对 `<base>..HEAD` 跑 `code-review` skill（base 是 `show` 第二行）。结论写成 `.scratch/ticket-pipeline/<PARENT>/review.md`：每条发现标「要修」或「不修：<理由>」。写完文件即放行修复会话，再补一条 `SendMessage` 叫醒；它停下后用 `audit.mjs` 只看提交与工作区两项，确认修复提交带 `<PARENT>` 且工作区干净。

**完成**：每条发现要么已修，要么写明不修的理由。

## 6. 收口

```sh
pnpm check
git status --short
git log --oneline main..HEAD
```

- `pnpm check` 红 → 修一轮（修复提交带 `<PARENT>`）；同一症状仍红就停下问用户。
- 工作区必须干净。
- 父票验收标准逐条核对：能由本次执行证明的勾上，其余写偏差或留空并置 `in_review`。
- 父票写一条证据评论，汇总子票提交、质量门、人工验收项、偏差、review 结论；然后 `done` 或 `in_review`。
- 合入 `main` 前停下问用户。用户同意后在主检出 `git merge --ff-only`，再在主检出跑一次 `pnpm check`（主检出可能有本机文件）。不 push，除非用户明确要求。
- 合入后用 `worktree` skill 清理实现 worktree 与分支，并删除状态文件。

**完成**：`pnpm check` 绿、工作区干净、子票与父票状态和验收框一致、证据评论齐全。

## 7. 汇报

| 票  | 模型 | 提交 | 状态 | 验收 | 证据 |
| --- | ---- | ---- | ---- | ---- | ---- |

另列：待人工验收、偏差、过渡物去向、外部限制、代拍板、未验证。每条结论标出处：编排者亲手重跑的写「已复核」，audit 通过写「形式核对」，只来自子会话的写「子会话自报」。

## 暂停问用户

- 子票缺 `ready-for-agent`、缺验收标准或票面前提被证伪。
- 依赖票在父票之外且无法核实；tracker 状态 `blocked`。
- 不可逆操作；需要真实凭据、设备或外部服务。
- 同一张票升到 opus 后，验证仍连续两轮不过。
- 收口 `pnpm check` 同一症状修一轮仍红；合入 `main` 有非机械冲突或会覆盖用户改动。

## 工作流自身的验证禁区

开发或修改本 skill、`implement-ticket` 和 `scripts/` 时，只用 `multica issue get/list/children/comment list`、`git` 和 `scripts/fixtures/`；不对任何真实票执行 `create`、`update`、`comment add`、`label`、`status`。脚本只读 tracker，测试用 `pnpm exec vitest run .agents/skills/ticket-pipeline/scripts`。外部写操作在开发阶段一律标为未实测；只有用户明确要求跑某张父票的流水线时，才对目标票写入。
