---
name: design-pull
description: 把 Sigla Design canvas 的设计稿整体拉到仓库 design/ 只读镜像并重算 lock（ADR-0194）。设计稿在 canvas 上改过、交接票钉稿之前、或 pnpm design:check 报红时用。只能在 Claude 会话里跑（依赖 Artifact 工具）；Codex / Cursor 直接读 design/，不跑本 skill。
---

# design-pull

`design/project/` = canvas `project/` 的逐路径镜像，`design/canvas.lock.json` 记 version 与每个文件的 sha256。镜像**只**由本流程更新，永不手改（`pnpm design:check` 在 `arch:audit` 里逐字校验）。

canvas：https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X

## 怎么跑

**派一个 general-purpose 子 agent 执行下面「拉取」全部步骤**，brief 里给它本 skill 路径与你的 scratchpad 目录。Artifact read 会把小文件全文回显进调用方上下文，整份 canvas 约 10 万 token；放在子 agent 里，主线程只收报告。子 agent 不提交——提交留给主线程看完报告再做（「提交」节）。

子 agent 的报告只要这几项：version · `project/` 文件数 · `git status --short design` 全文 · `pnpm design:check` 末行 · 抽查的 sha256 是否一致。

## 拉取（子 agent 执行）

1. **列文件**：Artifact `{action:"list", url:<canvas>, scope:"files"}`。报 `content fetch failed in transit` 是偶发超时，重试一次。记下 version，取所有 `project/` 开头的路径（N 个）。`artifact-type/`、`index.html`、`SKILL.md` 是 Design 类型自带的运行时，不拉。
2. **清空保存目录**：`rm -rf <scratchpad>/artifact-files/8f6e0d1a-6e47-4a3f-aac6-10b32740898a`（该 canvas 的 read 固定落在这里）。它会跨次累积：之前读过、后来已从 canvas 删掉的板留在里面，第 4 步 `rsync --delete` 就会把它们带回镜像，lock 照算、`design:check` 照绿。
3. **读全部**：Artifact `{action:"read", url:<canvas>, paths:[...]}`，每批 ≤256 个，只传 `url` / `paths`（不传 `out_dir`：落默认 scratchpad 不弹确认；不传 `prompt`：带 path 的 read 不收它）。结果首行的保存目录记为 `<SAVED>`；每批的 `from version` 必须等于第 1 步的 version，不等说明有人正在改 canvas——重跑第 1 步再整批重读。
4. **核数并同步**：`find <SAVED>/project -type f | wc -l` 必须等于 N，不等就停下报告，不同步。相等后：
   ```bash
   rsync -a --delete "<SAVED>/project/" design/project/
   ```
5. **重算 lock 并校验**：`pnpm design:lock --version <version>`，再跑 `pnpm design:check`（含版本闸：DS bundle、Web kit 板、Mobile kit 板必须与本地生成逐字一致，不一致说明 canvas 上发布的不是当前代码的产物，回 `design-edit` 重新发布后再拉；kit 契约基线报「已补齐」时按提示删条目）。
6. **交叉核对**：抽查几项 read 结果报告的 sha256 与 `design/canvas.lock.json` 相同（不等说明落盘出错，重拉）。

## 提交（主线程）

看报告里的 `git status --short design`：应只含 canvas 上真实改动的文件；canvas 上删掉的板必须是 ` D`。只提交 `design/`，单独一个 commit，用 pathspec：

```bash
git add design && git commit -m "chore(design): pull canvas <version>" -- design
```

改稿本身走 `design-edit` skill；它的收尾就是本 skill。

## 交接时

拉取并提交后，`pnpm design:handoff SIGLA-<n> '<artboard 模式>'… --write` 把四元组钉进票面（规则见 `docs/agents/issue-tracker.md`「设计稿交接与读取」）。

## 不要

- 不要手改 `design/` 下任何文件再跑 `design:lock` 让闸变绿——改稿去 canvas 改。
- 不要只拉单个文件：lock 记的是整个 canvas 某一 version 的快照，混拉两个 version 会让 lock 的 version 失真。
