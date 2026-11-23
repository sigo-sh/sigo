---
name: ticket-pipeline
description: 串行跑完一张父票下的全部子票：默认新建实现 worktree，herdr pane（hc 驱动）里逐张起子 session（flash / sonnet / opus），编排者核收尾、传遗留、统一 review、合 develop。
disable-model-invocation: true
---

你是**编排者**：不写业务代码，只排序、派活、核对、传话、拍板。子票由 herdr pane 里的**子 session** 实现，终端用 `hc` 操作（读屏 / 发指令 / 关闭都认 spawn 给出的终端 id）。调用参数是父票号 `<PARENT>`，可加 `--here`（不建 worktree，用当前检出）或 `--branch <含父票号的分支名>`。

**实现 worktree** 是子票提交落地的那个检出（父票分支所在），默认由第 0 步新建。编排者的每条命令都在它里面跑（`cd <实现 worktree> && …`），子 session 也开在它里面：状态文件、`audit.mjs` 的 git 核对、子 session 的 Write / Edit 都认这个目录。`show` 的第三行就是它。

`S=<实现 worktree>/.agents/skills/ticket-pipeline/scripts`。**状态文件**是唯一事实源：每步先 `node $S/state.mjs show <PARENT>`，做完立刻 `set`。会话被压缩后，从 `show` 续跑，不翻日志。**所有命令（含 `state.mjs`）都在 `$W` 里跑**——在主仓跑会报「没有状态文件」。

**tracker 按票号前缀自动选**：`SIG-<n>` → Multica（[`docs/agents/issue-tracker.md`](../../../docs/agents/issue-tracker.md)），`SIGLA-<n>` → Linear（只剩在途流水线 SIGLA-2438 / 2479 / 2499，到切换日 SIG-14 为止）。下文的 tracker 命令按父票前缀取对应一列：

| 动作 | Multica（`SIG-`） | Linear（`SIGLA-`） |
|---|---|---|
| 读票 | `multica issue get <ID> --output json` | `linear issue view <ID> --json` |
| 写评论 | `multica issue comment add <ID> --content-file <path>`（文件在当前目录外加 `--allow-external-file`） | `linear issue comment add <ID> --body-file <path>` |
| 推到已完成 | `multica issue status <ID> done` | `linear issue update <ID> --state Done` |

Multica 票收尾（勾 AC + 证据评论 + done + audit）一条命令：`node $S/close.mjs <SIG-n> <证据.md>`。改脚本须知：tracker 读取只在 `tracker.mjs` 里调用，其余脚本吃它吐的规整形状；排序 / 选票 / audit / 提交归属是纯函数，`node --test "$S/*.test.mjs"` 跑 fixture 测试。

开工前读 [references/repo.md](references/repo.md)：子 session 的收尾句、密钥规则、合 develop 余项、发版顺序、设计稿票归属。

## 步骤

0. **实现 worktree**：`W=$(node .agents/skills/ticket-pipeline/scripts/worktree.mjs <PARENT> [--branch <分支名>] [--here])`（在任一检出里跑）。已有该父票状态文件或分支名含父票号的 worktree → 复用续跑；都没有 → 从 `origin/develop` 新建（默认分支 `feat/<父票号小写>`，按性质可传 `refactor/` / `fix/` 前缀，分支名须含父票号）并装好依赖。之后所有命令 `cd $W && …`。
   **完成**：`$W` 是一个装过依赖的检出，路径记下（`show` 第三行会显示它）。

1. **排序**：`node $S/state.mjs plan <PARENT>`。脚本排序（Multica 按子票 stage 升序、同 stage 按票号；Linear 按 blocked-by 拓扑排序），标出 done / design / skip；`show` 第二列是 stage。手工核对子票用 `multica issue children <PARENT> --output json`（配方见 [`issue-tracker.md`](../../../docs/agents/issue-tracker.md)；`multica issue list` 没有 `--parent`）。再按 [references/models.md](references/models.md) 给每张 pending 票定模型（`set <PARENT> <ID> model=flash|sonnet|opus`）；流水线外的票（人工 QA、上架送审等）`set <PARENT> <ID> status=skip note=<原因>`。
   **完成**：每张非 done 票都有 status，pending 票都有 model。
   父票 AC 含 mainnet / 生产发布时，把门槛查在前面：`node scripts/ci-baseline.mjs --sha $(git rev-parse origin/main)`（在主仓跑）与 `gh run list --workflow nightly.yml -L 1`；任一红就在第 2 步的确认表里标「mainnet 阻塞：等专职 CI agent」，别做到最后才发现。

2. **确认**：把 `show` 的表格（顺序、模型、会停在哪几张）给用户，等用户确认。用户改了什么就 `set` 进去。

3. **逐张执行**，每张一个循环，直到 `next` 报「全部完成」：
   1. `node $S/state.mjs next <PARENT>` 取下一张（它先从 tracker 同步状态；Multica 票要等更早 stage 的票全部 done 才放行，skip 的也挡）。status 是 `design` → 停，交给用户（见暂停条件）。退出 1 且说「都卡在前置上」→ 前置是 skip / blocked 的，按暂停条件问用户。
   2. `bash $S/spawn.sh <PARENT> <ID> <model> "<收尾句>"`。末行 `spawned <pane> <终端>`，终端 id 同时记进状态文件的 agent 字段；同时把票面推到 `in_progress`（ADR-0315：`todo` = 还没人认领）。非 0 退出 → 按输出处理，常见情况见 [references/failure-modes.md](references/failure-modes.md)。
      编排者跑在 Claude 桌面（没有 herdr-core）时，按 [references/desktop.md](references/desktop.md) 做：在用户发消息的那一轮一次预开剩下各票的新会话，排队开工，set done 后 `SendMessage` 叫醒下一张。会话停下的通知代替下一步的 watch，读它的汇报代替读屏幕。
   3. 后台跑 `bash $S/watch.sh <ID> <终端>`（`run_in_background`），等唤醒；期间不轮询。要手动等子 session 停下（例如它在跑后台 check），用 `bash $S/wait-idle.sh <终端>`——`hc wait` 约 2 分钟就超时，且「idle 但挂着后台 shell」不算停。
   4. 按 watch 的末行处理：`committed-*` / `done-tracker`（tracker 上票已 done，含没有仓库提交的票）→ 直接去下一步 audit；`blocked` / `stopped-*` → `hc read <终端> --lines 80` 读屏幕：子 session 提问就按最佳实践代用户作答；偷停、卡住就补发单行指令；然后回到 3。
   5. **核对**：`node $S/audit.mjs <ID>`。有 ✗ → 用 `hc send <终端> "<补发>"` 把输出里的「补发」原样发给子 session，回到 3。全 ✓ → 下一步。⚠ 状态 = tracker 停在 `in_review`（实现者验不了、交人验收，ADR-0314），照常往下走，把证据 comment 里「还要验什么」记进人工验收清单。
      验不了的 AC（缺测试数据 / 设备登录态）勾成 `- [x] …（部分：见偏差 N）`，偏差小节写同编号的缺口；留空框会让 audit 红，假勾又不诚实。
   6. **交接**：audit 末尾打印的偏差 / 遗留，逐条判断归属，写进对应下游票的 comment（内容「上游 <ID>（<sha>）遗留：…」，命令见上表「写评论」）。只影响用户决策的项，记进待拍板清单，留到第 6 步汇报。
   7. 关 pane（`hc kill <终端>`），`set <PARENT> <ID> status=done commit=<sha> pane= agent=`。
   **完成**：audit 全 ✓，每条遗留都有去处，pane 已关。

   **流水线不依赖 CI**（ADR-0308 §10）：开工不查 develop 基线，票间、合入、收尾都不等 CI 结论。CI 红由专职 agent 自动接手修，编排者不管。

   需要中途上 staging 验证时，按仓库文档的发版顺序合 develop、推送、等部署，再继续。

4. **统一 review**：全部子票 done 后，对 `<base>..HEAD` 跑 `code-review` skill（`base` 是 `plan` 首次运行时记下的 HEAD，`show` 第二行可见）。把结论写成文件，修复交给一个 opus 子 session 一次做完：`spawn.sh <PARENT> <PARENT> opus "按 <结论文件> 修复，commit 标题带 <PARENT>，不 push"`，`watch.sh <PARENT> <终端>` 后用 `audit.mjs <PARENT> --git-only` 核。
   **完成**：review 的每条发现要么修了，要么写明不修的理由。

5. **收口**：
   1. **本地闸**：先按 `push` skill「把 worktree 功能分支落到 develop」第 0–2 步把 `$W` 对齐 origin/develop（它判 rebase 还是 merge，含 i18n 对齐）；对齐方式只定一次，之后不再换（merge 后再 rebase 会把冲突重解一遍，合并提交里的手修也会丢）。跑 `pnpm check` 前再确认一次 `git -C $W rev-list --count HEAD..origin/develop` 为 0（跑完才发现又落后 = 白跑一轮）；不为 0 就先按上一步再对齐。再跑 `pnpm check`（与 CI 同一清单）。红 → 按 `push` skill 分诊表修，修复提交带 `<PARENT>`，重跑到绿。绿了跑 `node $S/tick-gate.mjs <PARENT> $(git -C $W rev-parse --short HEAD)`：父票与随本分支合入的子票（状态文件 done）的合入闸 AC（`pnpm check` / `ci-ok` 那条，子票收尾时故意留空）统一勾上。它读 `pnpm check` 落的结果记录自证：要求同一份代码树（tree 相等即算，先跑 check 再 commit 也放行）、整份清单（分几轮 `--only` 拼出来的绿不算）、无红 job，否则拒勾并说明。
   2. 按 `push` skill 同一节剩下的步骤 ff 合入并推送。推完即收尾，不等 CI；汇报里附这次推送的 CI run 链接（`gh run list --branch develop --workflow ci.yml -L 1`），结论不追。需要等 testnet 部署再验收时，用 `node scripts/cf-builds.mjs wait <sha>` 阻塞到构建终态、`deployed <sha>` 判上线，不手写 sleep 轮询。
   3. **刷新提交号**：子票提交合 develop 前被 rebase，状态文件里记的是旧 sha。`git -C $W fetch origin` 后跑 `node $S/state.mjs refresh-commits <PARENT>`，按票号标题在 `origin/develop` 上重查每张 done 票的提交号写回；退出 1 = 有 done 票在 develop 上找不到提交，查明再收尾。
   4. `git -C $W status --short` 为空、`git -C $W log origin/develop..HEAD` 为空 → 从主仓根删掉第 0 步新建的 worktree，保留分支：`bash .claude/skills/worktree/worktree-manager.sh remove <分支>`（复用的、`--here` 的不删）；有残留就保留并写进汇报。更新 memory 里的流水线状态。
   **完成**：本地 `pnpm check` 绿、合入闸 AC 已勾、已推送、状态文件提交号已刷新、worktree 已处置。

6. **汇报**：给用户一张表（票 / 模型 / 提交），外加待拍板清单、已知遗留、需要人工验收的项。每条结论标明出处：audit ✓ 是「形式核对通过」，子 session 的实测是「子 session 自报（附截图路径）」，编排者亲手重跑过的才写「已复核」。编排者代用户拍的板，在汇报和发给子 session 的话里都写「编排者代决」。

## 暂停问用户

- 碰到设计稿票，或子 session 要改设计稿
- 不可逆操作；mainnet / 生产相关操作
- 同一张票升到 opus 后，验证仍连续两轮不过
- 第 5 步本地 `pnpm check` 同一症状修了一轮仍红
- 合 develop 冲突超出机械解法（`.po` 冲突、迁移号顺延之外的情况）

其余决策按最佳实践代用户拍板，并在汇报里列出来。
