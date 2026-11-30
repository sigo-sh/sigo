---
name: ticket-pipeline
description: 编排一张父票下的全部子票：每张子票在独立会话里实现，编排者负责排序、放行、核对、交接、统一 review 与收口。
disable-model-invocation: true
---

你是**编排者**：排序、派活、放行、核对、交接、拍板，不写业务代码。每张子票由一个**新会话**用 `implement-ticket` skill 实现；跑完的会话不接下一张票，避免上下文串票。

调用参数是父票号：`ticket-pipeline SIGO-<n>`。开工前读 [AGENTS.md](../../../AGENTS.md)、[README.md](../../../README.md)、[Multica 约定](../../../docs/agents/multica.md) 和 [验收约定](../../../docs/agents/acceptance.md)。

`T="node tooling/ticket/cli.mjs"`（在实现 worktree 根目录跑）。**状态文件**是唯一事实源：`<git common dir>/ticket-pipeline/<PARENT>.json`，所有 worktree 共用。每步先 `$T pipeline show <PARENT>`，做完立刻 `$T pipeline set`；会话被压缩后从 `show` 续跑，不翻历史。子票的 tracker 写入和放行由子会话的 `$T close` 完成，编排者只核对、交接、叫醒。

## 0. 实现 worktree

```sh
$T show <PARENT>
bash .agents/skills/worktree/worktree-manager.sh list
bash .agents/skills/worktree/worktree-manager.sh create feat/sigo-<n>-pipeline main   # 已有就复用
cd <脚本最后一行输出的绝对路径>
pnpm install --frozen-lockfile
```

新检出先预热已知环境坑，见 [failure-modes.md](references/failure-modes.md)「新 worktree」。之后编排者的命令都在实现 worktree 里跑，子会话也开在这里。

**完成**：`git rev-parse --show-toplevel` 指向实现 worktree，依赖已装。

## 1. 规划

```sh
$T pipeline plan <PARENT>
```

它从 Multica 读子票，按 stage 与票号排序，给出 tracker 判定（ready / waiting / triage / blocked / review / done），并在首次运行时记下 base（当前 HEAD）。票面「阻塞于」引用父票之外的票：先 `$T show` 核实它是 `done` / `cancelled` / `in_review`，再 `$T pipeline plan <PARENT> --resolved SIGO-<x>`。

然后逐张定两件事，用 `$T pipeline set <PARENT> <ID> key=value` 写进状态：

- **线**（`line=`）：默认全部 `main`，在同一个实现 worktree 里串行。只有同 stage、改动文件不相交的票才另开一条线并行；会动根 `package.json`、`pnpm-lock.yaml`、`tooling/typescript-config`、`.oxlintrc.json` 或同一个 context 的票必须同线。拿不准就同线。
- **模型**（`model=`）：按 [models.md](references/models.md)。

`plan` 末尾报「⚠ 父票票面没有 `- [ ]` 验收标准」时，按父票的验收或测试章节起草一份清单，带进第 2 步确认；收口的 `start` / `close` 只认票面验收框。

界面票在派发前运行 `$T pipeline preflight <PARENT> <画板名>...`，核对各参考 PNG 与源码登记；再按 [design-review](../design-review/SKILL.md) 展开状态矩阵，实测画布 token 版本、导出权限及所需设备。将可用、缺失和未经核实逐项写入确认表；缺参考图不阻止可独立实施的代码，但对应视觉验收保持未完成。验收范围变更先经用户确认并写回票面。

共享文件与跨票修复在状态备注中登记负责票和提交；统一 review 前运行 `$T pipeline changes <PARENT>`，在报告中列出其他票提交及引入理由，并检查未带票号的提交。并行会话避免同时运行全仓快档、原生构建与性能测试；在共享锁或明确约定的队列中串行，定向测试可并行。

流水线外的票（人工 QA 等）记 `status=skip note=<原因>`，然后重跑一次 `$T pipeline plan <PARENT>`：skip 的票不再挡后续阶段，但票面显式「阻塞于」它的票仍等待。缺 `ready-for-agent` 的先用 `triage-batch` 分诊。

**完成**：每张非 done 票都有线和模型；跳过的有原因；父票缺验收框时清单草稿已备好。

## 2. 确认

把 `show` 的表给用户：顺序、分线（另开线的写理由）、模型、会停在哪几张、哪几张要真机或模拟器、哪几张缺分诊；父票缺验收框时附上清单草稿；再问一句「运行期间的取舍由编排者代拍板、子会话不提问吗？」，答是就给每个子会话 prompt 加授权段（见 hc.md）。用户改了什么就 `set` 进去，确认后的验收清单写入父票票面。

**完成**：用户确认本次范围；父票票面有 `- [ ]` 验收标准。这是唯一的人工门；之后按最佳实践代用户拍板，并在汇报里列出。

## 3. 派会话

按运行环境二选一：

- 有 `start_session`（Claude 桌面）：按 [desktop.md](references/desktop.md)，**在用户确认的同一轮**给每张 pending 票和统一 review 的修复轮各预开一个会话，每条线的第一张直接开工，其余排队等放行。
- 没有（Claude Code CLI 等终端）：按 [hc.md](references/hc.md)，每条线只开第一张，后面的在上一张放行时再开。

开完 `$T pipeline set <PARENT> <ID> session=<会话名>`，开工的那张再加 `status=running`。

**完成**：每条线的首张已开工并有会话名；桌面另要求每张 pending 票都已预开。

## 4. 逐张收

子会话停下时编排者被叫醒（桌面由 app 叫醒，hc 由后台的 `hc wait` 返回）。下文的「发给会话」在桌面是 `SendMessage`，在 hc 是 `hc send <会话名>`。每张票一个循环：

1. **读汇报**：子会话的最后一条消息（提交、`pnpm check:full`、偏差、过渡物、未验证）。子会话提问就按最佳实践作答并发给会话，属于暂停条件的转给用户。
2. **核对**：`$T audit <ID>`（子会话的 `close` 已跑过一次，这里是编排者自己复核）。有 ✗ → 把输出里的「补发」原样发给该会话，等它再停下，回到 1。全 ✓ → 下一步；⚠ in_review 记进人工验收清单（还要验什么、为什么 agent 验不了）。
3. **逐票 review**：派一个只读 reviewer（`cavecrew-reviewer`）审本票提交（`git log --format=%H --grep='(<ID>)' <base>..HEAD`），只找正确性缺陷：副作用与回收、重复执行、并发与过期、权限闸门、焦点与键位。要修的发给会话，等它补提交后回到 2；拿不准的记进第 5 步清单。
4. **交接**：audit 打出的偏差和过渡物逐条判断归属。影响后续子票的写到那张票的评论里：「上游 <ID>（<sha>）遗留：…」或「上游 <ID>（<sha>）过渡物：…，由本票删除」。只影响用户决策的记进待拍板清单。轮到接收过渡物的票收尾时，确认过渡物确实已删除。
5. **放行**：`$T pipeline show <PARENT>` 确认该票已被 `close` 记为 done / review（没有就 `$T pipeline set <PARENT> <ID> status=done commit=<sha>` 补上）。随后叫醒同一条线的下一张：桌面发「<ID> 已放行，现在开工」，排队循环可能已经丢了，叫醒不能省；hc 此时才按 hc.md 开下一张的会话。
6. `$T pipeline next <PARENT>` 看还有什么可开、什么在等。

升级、卡住、会话失联的处理见 [models.md](references/models.md)「升级」和 [failure-modes.md](references/failure-modes.md)。

**完成（每张）**：audit 全 ✓，逐票 review 的要修项已补，遗留和过渡物都有去处，状态已放行，下一张已叫醒。`next` 报「全部完成」时进入第 5 步。

## 5. 统一 review

按 [review.md](references/review.md) 在实现 worktree 里派分区 reviewer，审 `<base>..HEAD`（base 是 `show` 第二行）。结论写成 `.scratch/ticket-pipeline/<PARENT>/review.md`：每条发现标「要修」或「不修：<理由>」。写完文件即放行修复会话（桌面补一条消息叫醒，hc 此时开修复会话）；它停下后确认修复提交标题带 `(<PARENT>)`（`git log --oneline <base>..HEAD`）且 `git status --short` 为空。

**完成**：每条发现要么已修，要么写明不修的理由。

## 6. 收口

```sh
git rebase main        # main 前进过才需要；有非机械冲突停下问用户
pnpm check:full
$T start <PARENT> --here   # 父票已 in_progress 时只补证据模板
```

- `pnpm check:full` 红 → 修一轮（修复提交带 `<PARENT>`）；同一症状仍红就停下问用户。
- 父票证据写 `.scratch/ticket/<PARENT>/evidence.md`：「命令与结果」汇总子票提交、人工验收项、review 结论；验收对照逐条核父票标准，本次执行能证明的勾 `[x]`。
- `$T close <PARENT>`，有要人验的项加 `--in-review`。父票的提交核对把子票号也算在内。
- 合入 `main` 前停下问用户。用户同意后 `$T land <PARENT>`：它在主检出核同一代码树的绿记录后 `merge --ff-only`，不重跑 check。不 push，除非用户明确要求。
- 合入后在主检出跑 `$T cleanup <PARENT>`：证据归档到 `.scratch/ticket-archive/`，删实现 worktree、分支和状态文件。

**完成**：父票 `close` 复核全 ✓，子票与父票状态和验收框一致，已合入并清理（或停在等用户同意合入）。

## 7. 汇报

| 票  | 模型 | 提交 | 状态 | 验收 | 证据 |
| --- | ---- | ---- | ---- | ---- | ---- |

另列：待人工验收、偏差、过渡物去向、外部限制、代拍板、未验证。每条结论标出处：编排者亲手重跑的写「已复核」，audit 通过写「形式核对」，只来自子会话的写「子会话自报」。

## 暂停问用户

- 子票缺 `ready-for-agent`、缺验收标准或票面前提被证伪。
- 依赖票在父票之外且无法核实；tracker 状态 `blocked`。
- 不可逆操作；需要真实凭据、设备或外部服务。
- 同一张票升到 opus 后，验证仍连续两轮不过。
- 收口 `pnpm check:full` 同一症状修一轮仍红；合入 `main` 有非机械冲突或会覆盖用户改动。

## 工作流自身的验证禁区

开发或修改本 skill、`implement-ticket` 和 `tooling/ticket/` 时，测试只用假 tracker、临时 git 仓库和 `tooling/ticket/fixtures/`（`pnpm exec vitest run --project tooling tooling/ticket`）；对真实票只跑只读命令（`$T audit`、`$T pipeline show`）和 `--dry-run`，不对任何真实票执行写操作。tracker 写入在开发阶段一律标为未实测；只有用户明确要求跑某张票或某张父票的流水线时，才对目标票写入。
