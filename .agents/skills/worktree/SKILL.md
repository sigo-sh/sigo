---
name: worktree
description: 在用户要创建、列出、识别或清理 Sigo 的隔离 git worktree 时使用；用 .worktrees 下的独立检出并行开发（create 默认 fetch、从主检出当前分支切，copy ignored .env* / .dev.vars），remove 默认保留分支、拒绝脏工作区，prune 清理回收区；多个 worktree 各跑 `pnpm dev`（默认日常 core，agent 用 `--dev-core`）并行调试。触发词：建 worktree、隔离工作区、并行开发分支、查看 worktree、清理 worktree、git worktree、多 worktree 并行调试、多实例调试。
---

# git worktree 管理

worktree 统一落在**主检出根的 `.worktrees/<拍平分支名>`**：分支名的 `/` 拍平成目录名的 `-`，如 `feat/login` → `.worktrees/feat-login`，分支名本身保留 `feat/login`。

```sh
bash .agents/skills/worktree/worktree-manager.sh <create|list|remove|prune> ...
```

- `.claude/skills` 是指向 `.agents/skills` 的链接，两个路径等价。
- 脚本用 `git rev-parse --git-common-dir` 定位主检出，从任意目录执行都会落到主检出的 `.worktrees/`。
- 输出契约：**stdout 最后一行恒为新 worktree 绝对路径**，其余日志全走 stderr；改脚本别破坏。

只做检查和清理时不改代码；创建后由当前任务显式安装并验证，脚本本身不装依赖、不起服务。

## 何时使用

- 要并行改代码、验证分支或跑只影响本次任务的命令，但不想把主检出切来切去。
- 需要确认某个目录是主检出还是链接 worktree，或要清理已结束的检出。
- 用户明确要求「建/列/删 worktree」。

## 创建

```sh
# 默认先 fetch origin，从主检出当前分支切出并建隔离检出
bash .agents/skills/worktree/worktree-manager.sh create feat/login

# 显式指定基线（分支、tag 或 commit）
bash .agents/skills/worktree/worktree-manager.sh create feat/login main
bash .agents/skills/worktree/worktree-manager.sh create feat/login <commit-sha>

# 不联网，只用本地 refs
bash .agents/skills/worktree/worktree-manager.sh create feat/login --no-fetch

# 不复制 env 快照
bash .agents/skills/worktree/worktree-manager.sh create feat/login --no-env
```

行为：

1. 默认先 `git fetch origin`；失败即停，不会拿过期远端 ref 继续。`--no-fetch` 才只用本地 refs。
2. 分支解析三叉（在 fetch 之后）：
   - 本地已有该分支 → 挂载到新目录；
   - 只有 `refs/remotes/origin/<branch>` → 建跟踪分支；
   - 都没有 → 从基线新建，带 `--no-track`，不会误设 upstream。
3. 基线缺省取**主检出当前分支**（不是调用处 HEAD，也不是 `origin/main`）；detached HEAD 时退回当前 commit。要换基线显式传第二个参数。
4. 目录已存在、分支已在任何 worktree 检出、分支名非法、`.worktrees/` 未被忽略时立即失败，不覆盖、不删除已有内容。
5. 禁止在 linked worktree 内部再建 worktree，必须在主检出执行。
6. 默认从**主检出**复制被忽略的 `.env*` 与 `.dev.vars` 快照（含子目录，排除 `.env.example` 与其它 worktree）；目标已有同名文件时跳过，绝不覆盖。只复制，不反向同步；之后各 worktree 的 env 各自维护。
7. 不安装依赖、不启动 core/Companion、不碰其它 worktree 的文件或进程。

创建后立即做四件事，然后**停下等指令**：

1. 把会话切进新 worktree：OpenCode 用 `tools.opencode.session_move({ directory: "<绝对路径>" })`；Claude Code 用 `EnterWorktree({ path })`。还没切进去时对该目录的操作一律用绝对路径。
2. 汇报新 worktree 的绝对路径。
3. 后台起一次依赖安装：`pnpm install --frozen-lockfile`（monorepo 全量装慢，趁早并行）。
4. 用一句疑问把球递回：例如「这票要先看 PRD 再动手，还是你已有方案？」——**建 worktree 不是开工令**，不要顺手开始实现或深研。

创建后验证：

```sh
cd <新 worktree 绝对路径>
pnpm check
```

完成判据：`git worktree list` 出现目标路径和目标分支；目标目录存在；主检出与其它 worktree 的 `git status --porcelain` 不变；env 快照符合预期。

## 识别现有 worktree

```sh
bash .agents/skills/worktree/worktree-manager.sh list
git worktree list --porcelain
git -C <path> status --short --branch
git -C <path> rev-parse --show-toplevel
```

- `git worktree list` 第一项是主检出；其余是链接 worktree。
- 链接 worktree 的 `.git` 是文件，不是目录；不要误判为未初始化仓库。
- 比较路径前先 `cd <path> && pwd -P` 归一化；macOS 的 `/var` 与 `/private/var` 可能指向同一目录。
- 看到不认识的路径、分支或未提交改动时先停，确认归属；不要删除或 reset 别人的 checkout。

## 多 worktree 并行调试（共用一份 core 数据）

建好 worktree、`pnpm install` 后，在它的根目录跑 `pnpm dev`（SIGO-161）。每个 worktree 起自己的 Companion 和 Vite。默认连**日常 core**（herdr-core 的 `default` 会话），直接看真实终端数据，更容易暴露问题；布局与 Space 会写进日常 core。agent 自行起实例时一律加 `--dev-core` 连**共享开发 core**（会话 `sigo-dev`，在 `~/.sigo-dev`），不碰大佬的日常 core。

```sh
pnpm dev                    # 连日常 core（没在跑就报错）；打印实例名、页面地址和所连 core，打开浏览器
pnpm dev --dev-core         # 连共享开发 core，没在跑就先起它（agent 用这个）
pnpm dev --isolated         # 本实例自己的一次性隔离 core，退出时停掉并删除
pnpm dev --core <socket>    # 显式连指定 core（其他会话、新版本 core），退出时不停它
pnpm dev --no-open          # 不自动打开浏览器（agent 用 Playwright 打印出来的本机主人地址）
pnpm dev:core status        # 共享开发 core 是否在跑，列出正在运行的实例
pnpm dev:core stop          # 停止共享开发 core
```

- 状态目录在 worktree 内（`.scratch/dev/state`，已 gitignore）：Access、Inbox 标记、本机凭据、单实例锁各实例独立。同一个 worktree 只能跑一个 `pnpm dev`。
- Vite 端口从 5173 往上挑空闲的，Companion 端口由系统分配；cookie 名按状态目录区分，同一浏览器里多个实例的标签页互不掉线。页面标题和状态栏写着实例名（worktree 目录名）。
- Ctrl+C 只停本实例的 Companion、Vite 和（`--isolated` 时）隔离 core；日常 core、共享开发 core 与其他实例照常运行，只有 `pnpm dev:core stop` 停它。
- 改 `apps/web` 热更新；改 Companion、contexts、packages 的源码后 Companion 自动重启，页面自动重连回原终端。开发入口直接跑源码，不需要先 `pnpm build`。
- 连同一个 core 的实例共用它的版本；测新版 core 用 `--isolated` 或 `--core`。
- 实例 A 里输入抢走输入权时，实例 B 只看到尺寸变化、写不出是谁；与直连 core 的 CLI 输入是同一条已记录的产品边界。
- 正式验收仍按 `verify-web` / `verify-desktop` skill 用每次独立的隔离 core，不用共享开发 core 出证据。

## 删除

```sh
# 只删目录，默认有未提交改动就拒绝；分支保留
bash .agents/skills/worktree/worktree-manager.sh remove feat/login

# 用户明确确认要丢弃该 worktree 的未提交改动后才用
bash .agents/skills/worktree/worktree-manager.sh remove feat/login --force

# 连带删除已合并的分支（未合并会跳过并提示 git branch -D）
bash .agents/skills/worktree/worktree-manager.sh remove feat/login --with-branch
```

保护规则：

- 只接受 `.worktrees/` 下**已登记**的链接 worktree；主检出和 `.worktrees/` 之外的路径一律拒绝。
- 默认用 `git status --porcelain` 拒绝任何未提交或未跟踪文件（ignored 的 env 不算脏）。
- 目录先进 `.worktrees/.trash/` 再后台删：改名瞬间完成，删 `node_modules` 可能几分钟；中途被打断只留回收区残骸，由 `prune` 清。
- 默认保留分支。只有 `--with-branch` 才 `git branch -d`（只删已合并）；`git branch -D` 只在用户明确要求丢弃分支时使用。
- 不杀进程、不按端口或 PID 批量清理。worktree 里可能有别人启动的 dev server、core 或 Companion；只停自己启动且能由 PID/socket 锁定的进程。隔离 core/Companion 的临时 `HOME`、XDG 目录、`HC_SOCKET` 和清理边界按 [docs/agents/acceptance.md](../../../docs/agents/acceptance.md)。删除目录前若不确定，先 `lsof +D <path>` 查占用并询问归属。

完成判据：目标路径消失，`git worktree list` 不再含该条目，主检出和其它 worktree 的路径、文件、分支不变，目标分支按参数保留或删除。

## 清理陈旧记录

```sh
bash .agents/skills/worktree/worktree-manager.sh prune
```

清理目录已消失但 git 仍登记的记录，并清空 `.worktrees/.trash`；活跃检出不受影响。不要在不确定其它检出是否还在使用时执行。

## 迁移旧的 `.scratch/worktrees` 检出

历史检出可能还留在 `.scratch/worktrees/`。脚本只认 `.worktrees/`，不会自动搬；逐个迁移：

```sh
git worktree move .scratch/worktrees/feat-x .worktrees/feat-x
```

先把该检出里自己启动的进程停掉，并确认没有未提交改动；不确定归属就先不动。

## 故障诊断

| 现象                        | 处理                                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| `目录已存在`                | 先 `list`，确认是同一分支的遗留检出；需要清理走 `remove`，不要直接覆盖                                   |
| `分支已在检出中`            | 分支被另一个 worktree 占用；去那边处理，或换分支名，不要删别人的检出                                     |
| `当前在 linked worktree 内` | 回主检出再创建；禁止套娃                                                                                 |
| `.worktrees/ 未被 git 忽略` | 停下来让用户确认仓库根 `.gitignore` 含 `.worktrees/`；不要自动改文件或 `git add -f` 把 worktree 加进索引 |
| `不是已登记的 worktree`     | 目录可能已从 git 元数据摘掉；先 `prune`，剩余目录手工确认归属后再处理                                    |
| 删除被拒绝（有改动）        | 在该 worktree 里按 `commit` skill 提交，或让用户明确授权 `--force` 丢弃                                  |
| 删除提示 locked             | 先确认没有活跃进程/会话；`git worktree unlock` 必须由用户决定                                            |
| 手工删目录后仍出现在 list   | 用 `prune`；不要手工编辑 `.git/worktrees`                                                                |
| 环境文件缺失                | 确认 create 是否用了 `--no-env`，或主检出是否有对应 ignored 文件；只补该 worktree，不要覆盖已有文件      |

## 与 berth 的差异（有意不照搬）

- **无 hook 接管**：本仓库没有 `.claude/hooks`，OpenCode 也没有 `WorktreeCreate` / `PreToolUse` 等价物，所以没有「强制所有 worktree 都走脚本」的拦截层。手敲 `git worktree add` 不会被拦，靠 `list` 时识别。
- **fetch 失败即停**：berth 会警告后用本地 refs 继续；这里直接失败，避免把过期远端 ref 当成最新。
- **不自动加 `.gitignore`**：`.worktrees/` 已进仓库根 `.gitignore`；缺配置时脚本报错而不是改文件。

未验证范围：脚本只在隔离临时仓库里验证了 create/list/remove/prune、重复目标、已检出分支、套娃拒绝、脏工作区拒绝、env 不覆盖、越界删除拒绝、`.trash` 后台清理和 prune 回收；真实主仓库的删除仍需执行前确认归属。
