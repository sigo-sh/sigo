# 并行会话协作（同一 develop 工作区）

多个 agent 会话同时在一个检出里做不同的票（典型：wayfinder 的 frontier 票各开一个 herdr pane）。工作区、暂存区、`docs/adr/` 编号与 Multica map 正文都是共享的；下面每条都对应一种真实撞车。

开 pane 派活时，提示词只写差异项，其余引本文：

```
/mattpocock-skills:wayfinder SIG-<map> SIG-<票> 。按 docs/agents/parallel-sessions.md 协作；ADR 号 = 0XXX；完成后 hc send <主 pane> 与 <派活方>。
```

## 批量派活

一批票（分诊、实现、审计）由一个编排者分给多个会话时：

- **默认并行，每票一个新会话**。跑完的会话不接下一张票，旧上下文会串票。
- **认领先于开工**：开会话前把票推到进行中（见下「认领」）。派活前先 `list_sessions` 查有没有别的编排会话已经接了同一批票，接了就把清单转给它，不重复开。
- **同文件同线**：会改同一批文件（同一个 DO、同一处签名链路、同一份迁移号）的票排在同一条线上串行，线与线之间并行。只读的活（分诊）不分线。
- **写代码的会话各开 worktree**（`use_worktree: true`，`source_branch` 用 develop）；只读的会话共享主检出（`use_worktree: false`）。
- **设备锁**：模拟器、dev server、Playwright 在同一台机上只有一份。用之前 `until mkdir <状态目录>/device.lock 2>/dev/null; do sleep 20; done`，用完 `rmdir`；能靠读代码定论的不占设备。

### Claude 桌面上的三条平台约束

- **只有大佬发消息的那一轮能 `start_session`**。会话停下的通知、别的会话发来的消息唤起的那一轮会被拒，只能出卡片等大佬点。所以要在大佬这一轮把这批会话**一次开全**，要排队的会话首条 prompt 写「等编排者 SendMessage 放行再开工」。
- **`/implement` 只认大佬输入或会话首条 prompt**（`disable-model-invocation`）。要用它的会话，prompt 必须以它开头。
- **会话里挂的后台 `until` 循环会丢**（app 重启、长时间空闲后实测不在了）。放行一律再补一条 `SendMessage` 叫醒，不只靠循环。

## 认领

本次会话的第一个写操作：`multica issue status SIG-<n> in_progress --no-start`（负责人不是自己时先 `multica issue assign SIG-<n> --to-id <自己的 user id> --no-start`）。认领信号是**状态**——建票时负责人已是建票人，只改负责人别的会话看不出这张票有人在做（见 [`issue-tracker.md`](./issue-tracker.md)「Wayfinding operations」）。

## ADR 编号

派活方给每个可能写 ADR 的会话**预分配一个号**，会话只用这个号。派号前 `ls docs/adr` 看最大号（含未跟踪文件）。pre-commit 的撞号闸（`scripts/adr-number-collision.mjs`，扫整个目录）兜底，红了就换成派活方给的号，并改文件名、标题和所有引用。

## 提交

- 只提交本票的文件：`git commit -m "…" -- <路径...>`。工作区里别人的未提交改动原样留着，提交前用 `git diff --stat -- <路径>` 确认这些路径里只有自己的改动。
- 多个会话都会改的文件（`contexts/<ctx>/CONTEXT.md`、被多票修订的 ADR）：改之前 `git diff <文件>`；有别人的未提交改动就隔 1 分钟重查，等它提交后再改，改完立刻单独提交。
- commit 与 push 都走完整钩子；push 由大佬统一决定，会话里只本地提交。
- 工作区会在你脚下变：大佬或别的会话随时可能把你（或别人）的改动提走，`git diff` 突然变空不是改动丢失。汇报现状前重查 `git log --oneline -1` 与 `git status`，按当下 HEAD 说，不拿会话早期的快照。

## Multica map 正文

CLI 没有原子 patch。改 map 正文 = `multica issue get SIG-<map> --output json` 取**最新**正文 → 改 → 立刻 `multica issue update SIG-<map> --description-file <path>` 提交，中间不做别的事；不拿会话早期读到的副本覆盖。

## 汇报

完成（含提交与结票）后 `hc send <主 pane> "<票名 + 一句结论 + commit hash + 未决事项>"`，派活方要求抄送就再发一份。派出的会话不再开子 pane 或子 agent。
