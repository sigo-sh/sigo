---
name: worktree
description: 在用户要创建、列出、识别或清理 Sigo 的隔离 git worktree 时使用；用 .scratch/worktrees 下的独立检出并行开发，只复制主检出的 ignored .env* 快照、不覆盖已有文件，默认拒绝删除脏 worktree、主检出和 .scratch 之外的检出。触发词：建 worktree、隔离工作区、并行开发分支、查看 worktree、清理 worktree、git worktree。
---

# Sigo 隔离 worktree

## 何时使用

- 要并行改代码、验证分支或跑只影响本次任务的命令，但不想把主检出切来切去。
- 需要确认某个目录是主检出还是链接 worktree，或要清理已结束的检出。
- 用户明确要求「建/列/删 worktree」。

只做检查和清理时不改代码；创建后也不自动安装依赖、启动服务或开始实现。

## 固定约定

- worktree 只放在主仓库根的 `.scratch/worktrees/<拍平分支名>/`。分支名的 `/` 拍平成 `-`，例如 `feat/sigo-30-workflow` → `.scratch/worktrees/feat-sigo-30-workflow`，分支名本身不变。
- `.scratch/` 已被仓库根 `.gitignore` 忽略；不再另建 worktree 根目录或修改 `.gitignore`。
- 脚本：`.agents/skills/worktree/worktree-manager.sh`（`.claude/skills` 是指向 `.agents/skills` 的链接，两个路径等价）。
- 从任意检出执行都行，脚本通过 `git rev-parse --git-common-dir` 定位主仓库；建出的目录始终在主检出的 `.scratch/worktrees/` 下。

```sh
bash .agents/skills/worktree/worktree-manager.sh <create|list|remove|prune> ...
```

## 创建

```sh
# 从当前检出 HEAD 新建分支并建隔离检出
bash .agents/skills/worktree/worktree-manager.sh create feat/sigo-30-workflow

# 显式从 main、某个提交或本地分支切
bash .agents/skills/worktree/worktree-manager.sh create feat/demo main
bash .agents/skills/worktree/worktree-manager.sh create feat/demo <commit-sha>
bash .agents/skills/worktree/worktree-manager.sh create feat/demo feat/sigo-23-project-skills

# 不复制 env 快照
bash .agents/skills/worktree/worktree-manager.sh create feat/demo --no-env

# 显式联网更新 origin 的远端跟踪 ref 后再解析分支
bash .agents/skills/worktree/worktree-manager.sh create feat/demo --fetch
```

行为：

1. 先取**调用处**的 `HEAD` 作为默认基线，不是主检出当前分支，也不是 `origin/main`。
2. 分支解析：
   - 本地已有该分支 → 挂载到新目录；
   - 只有本地 `refs/remotes/origin/<branch>` → 建跟踪分支；
   - 都没有 → 从基线新建，带 `--no-track`，不会误设 upstream。
3. 默认不联网；`--fetch` 才执行 `git fetch origin`，失败即停，不会拿过期远端 ref 继续。
4. 目录已存在、分支已在任何 worktree 检出、分支名非法、`.scratch/` 未被忽略时立即失败，不覆盖、不删除已有内容。
5. 默认从**主检出**复制被忽略的 `.env*` 快照（含子目录，排除 `.env.example`）；目标已有同名文件时跳过，绝不覆盖。只复制，不反向同步；之后各 worktree 的 env 各自维护。
6. 不安装依赖、不启动 core/Companion、不碰其它 worktree 的文件或进程。stdout 最后一行是新 worktree 的绝对路径，其余日志走 stderr。

创建后由当前任务显式安装并验证：

```sh
cd <新 worktree 绝对路径>
pnpm install --frozen-lockfile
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

## 删除

```sh
# 只删目录，默认有未提交改动就拒绝；分支保留
bash .agents/skills/worktree/worktree-manager.sh remove feat/sigo-30-workflow

# 用户明确确认要丢弃该 worktree 的未提交改动后才用
bash .agents/skills/worktree/worktree-manager.sh remove feat/sigo-30-workflow --force
```

保护规则：

- 只接受 `.scratch/worktrees/` 下的链接 worktree；主检出一律拒绝。
- 默认用 `git status --porcelain` 拒绝任何未提交或未跟踪文件（ignored 的 env 不算脏）；不自动 `rm -rf`，走 `git worktree remove` 更新 git 元数据。
- worktree 自己的 `.scratch/` 有文件时也拒绝：那里多是验收证据，git status 看不到；先移到主检出的 `.scratch/<票号>/`。
- 分支不会被自动删除。确认已合并后显式执行 `git branch -d <branch>`；`git branch -D` 只在用户明确要求丢弃分支时使用。
- 不杀进程、不按端口或 PID 批量清理。worktree 里可能有别人启动的 dev server、core 或 Companion；只停自己启动且能由 PID/socket 锁定的进程。隔离 core/Companion 的临时 `HOME`、XDG 目录、`HC_SOCKET` 和清理边界按 [docs/agents/acceptance.md](../../../docs/agents/acceptance.md)。删除目录前若不确定，先 `lsof +D <path>` 查占用并询问归属。
- 删除失败先看原因：有改动 → 在该 worktree 提交或征求丢弃授权；被 lock → 确认没有活跃使用者后再由用户决定 `git worktree unlock`；路径已消失 → 用 `prune`。

完成判据：目标路径消失，`git worktree list` 不再含该条目，主检出和其它 worktree 的路径、文件、分支不变，目标分支仍存在（除非用户另行要求删分支）。

## 清理陈旧记录

```sh
bash .agents/skills/worktree/worktree-manager.sh prune
```

只清理目录已被手工删除、git 仍保留的 worktree 元数据；活跃检出不受影响。不要在不确定其它检出是否还在使用时执行。

## 故障诊断

| 现象                          | 处理                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `目录已存在`                  | 先 `list`，确认是同一分支的遗留检出；需要清理走 `remove`，不要直接覆盖                              |
| `分支已在检出中`              | 分支被另一个 worktree 占用；去那边处理，或换分支名，不要删别人的检出                                |
| `.scratch/ 未被 git 忽略`     | 停下来让用户确认 `.gitignore`；不要自动改文件或用 `git add -f` 把 worktree 加进索引                 |
| 删除被拒绝（有改动）          | 在该 worktree 里按 `commit` skill 提交，或让用户明确授权 `--force` 丢弃                             |
| 删除被拒绝（.scratch 有文件） | 把证据移到主检出的 `.scratch/<票号>/`，或让用户明确授权 `--force` 一并删除                          |
| 删除提示 locked               | 先确认没有活跃进程/会话；`git worktree unlock` 必须由用户决定                                       |
| 手工删目录后仍出现在 list     | 用 `prune`；不要手工编辑 `.git/worktrees`                                                           |
| 环境文件缺失                  | 确认 create 是否用了 `--no-env`，或主检出是否有对应 ignored 文件；只补该 worktree，不要覆盖已有文件 |

未验证范围：脚本只在隔离临时仓库里验证了 create/list/remove/prune、重复目标、已检出分支、脏工作区拒绝、env 不覆盖、越界删除拒绝和 prune；真实主仓库的删除仍需执行前确认归属。

## 完成标准

- 新建：目录、分支、env 快照正确，主检出和其它 worktree 未被改动，依赖安装与 `pnpm check` 由当前任务显式执行。
- 列出：只读命令，不产生修改。
- 删除：目标条目消失，其它 worktree、主检出、env 和进程未受影响；分支保留或按用户明确要求单独删除。
