# 在 Claude 桌面派会话

桌面没有 pane，子会话用 `mcp__ccd_session__start_session` 起，用 `SendMessage` 放行。三条平台约束决定了做法：

- **只有用户发消息的那一轮能开会话。** 会话停下的通知、别的会话发来的消息唤起的那一轮，`start_session` 会被拒。所以要在用户确认（第 2 步）的那一轮，把全部会话一次开齐。
- **`/implement-ticket` 只认会话的首条 prompt。** 它是 `disable-model-invocation`，prompt 必须以它开头。
- **会话里挂的后台等待循环会丢**（app 重启、长时间空闲）。放行一律再补一条 `SendMessage`，不只靠循环。

## 预开参数

每张 pending 票一个会话：

| 参数             | 值                                                                       |
| ---------------- | ------------------------------------------------------------------------ |
| `initiation`     | `user_asked`（用户确认流水线就是要求开这些会话）                         |
| `context`        | `fresh`                                                                  |
| `cwd`            | 实现 worktree 的绝对路径；同线的票共用它                                 |
| `use_worktree`   | `false`（另开的并行线见下文）                                            |
| `model`          | 按 [models.md](models.md)；opus 档省略，继承编排者                       |
| `name`           | 票号小写，例如 `sigo-57`；放行时 `SendMessage` 的 `to` 就用它            |
| `wake_when_done` | `true`                                                                   |
| `title`          | `SIGO-<n> <票标题>`                                                      |
| `background`     | 父票目标、本票在流水线里的位置、实现 worktree 路径、上一张是谁（≥80 字） |

## prompt

每条线的第一张：

```
/implement-ticket SIGO-<n> 开工用 `start SIGO-<n> --here`。收尾：只改本票范围；按 commit skill 提交、不 push；最终代码树上跑 pnpm check:full；close 复核全 ✓ 后停下汇报。
```

排在后面的票，在票号之后加排队段：

```
/implement-ticket SIGO-<n> 排队：开工前第一步先用 Bash run_in_background 跑 `until node tooling/ticket/cli.mjs pipeline ready SIGO-<p> SIGO-<n>; do sleep 60; done`，等它结束或编排者发来「已放行」再开工，期间不做任何事。开工用 `start SIGO-<n> --here`。收尾：（同上）
```

统一 review 的修复会话（`name` 用父票号小写加 `-review`）：

```
等 .scratch/ticket-pipeline/SIGO-<p>/review.md 出现（Bash run_in_background：`until test -f …; do sleep 60; done`）或编排者发来「review 已就绪」，再逐条修其中标「要修」的发现：修复提交标题带 (SIGO-<p>)，不 push，最终代码树上 pnpm check:full 绿，停下汇报每条的处理。
```

## 放行顺序

1. 上一张 audit 全 ✓，交接评论都已写到下游票上。
2. 上一张的 `close` 已在状态文件里记为 done / review，排队循环据此退出；`pipeline show` 没看到就 `pipeline set <PARENT> <上一张> status=done commit=<sha>` 补上。
3. `SendMessage`：`to` = 下一张的会话名，`message` 第一行「SIGO-<上一张> 已放行，现在开工」。

先写交接、再放行，下一张开工时上游遗留已经在票上。

## 另开一条线并行

同 stage、改动文件不相交、确认表里写过理由的票，才另开线：

- `use_worktree: true`，`source_branch` = 实现分支，不传 `cwd`；brief 写明：不碰实现 worktree、只在自己分支提交、先 `pnpm install --frozen-lockfile`、按 failure-modes.md 预热新 worktree。
- 这条线的票收尾后，编排者在实现 worktree 里 `git rebase` 或 `git merge --ff-only` 合回它的分支，再跑一次 `pnpm check:full`，然后才放行下一 stage。
- 状态文件在 git common dir，另开的 worktree 里 `pipeline ready` 读到的是同一份。
