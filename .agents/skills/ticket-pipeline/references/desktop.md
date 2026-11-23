# 在 Claude 桌面编排（没有 herdr）

桌面没有 pane，子 session 用 `start_session` 起。平台约束（只有大佬那一轮能开会话、`/implement` 只认首条 prompt、后台循环会丢）与批量派活通则见 [`docs/agents/parallel-sessions.md`](../../../../docs/agents/parallel-sessions.md)「批量派活」；本文只写串行流水线怎么套用它们。

## 做法：一次预开，排队开工

1. **预开**：在用户发消息的那一轮，把剩下每张 pending 票各开一个新会话（`initiation: user_asked`、`use_worktree: false`、`wake_when_done: true`），`set <PARENT> <ID> agent=<session id> note=排队等<前一张>`。每张票一个新会话，不复用跑完的会话（旧上下文会串票）。
2. **prompt 以 `/implement <ID>` 开头**，skill 当场加载。参数里先写排队要求，再写收尾句：

   ```
   /implement <ID> ⚠️开工前第一步必须先排队：读代码、读票、改文件之前，先用 Bash run_in_background 跑
   `until node -e '<读 .git/ticket-pipeline/<PARENT>.json，前一张 status==="done" 时 exit 0>'; do sleep 120; done`，
   等它结束的通知，期间不做任何事。结束后再按本 skill 流程开工。
   收尾：（同 repo.md 收尾句）
   ```

   第一张直接开工，不写排队段。
3. **放行**：前一张核对（audit）、交接 comment 都写完之后，才 `set <PARENT> <前一张> status=done`。这一步就是下一张的开工信号，所以下一张开工时上游遗留已在票上。
4. **叫醒**：set done 之后，再 `SendMessage` 给下一张的会话：「<前一张> 已 done，现在开工」。等待循环可能已经丢了，不能只靠它。叫醒在自动唤起的那一轮也能发。
5. **统一 review 的修复会话**同样预开：prompt 不靠 `/implement`，写「先等 `.git/ticket-pipeline/<PARENT>-review.md` 出现，再按它逐条修」。编排者写出该文件即放行，同样补一条 `SendMessage` 叫醒。

## 并行一张

前置都已 done、与在做的票没有依赖的票，可以开 `use_worktree: true` 的会话并行做（`source_branch` 用 develop）。brief 里写明：不碰主检出、只在自己分支提交、本地端口避开主检出那张票在用的端口、先从主检出拷被忽略的 env 再 `pnpm install`。合回时由编排者 rebase 到 develop：DO 迁移号撞了就顺延，改过 tool description 的在合后代码上重录 eval，推上去由 CI 验（推前想自查跑 `pnpm check`）。
