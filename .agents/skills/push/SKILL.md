---
name: push
description: 在用户明确要求把 Sigo 当前分支推到远端时使用；推送前重查实际 remote/分支、确认只包含授权提交、工作区干净且 pnpm check:full 通过，按当前仓库现状推送；不假设长期集成分支、PR、发布或部署流程，首次发布、推送 main、force push 等不可逆动作必须停下询问。触发词：push、推到 origin、远端、发布分支、推送当前分支。
---

# 推送当前分支

## 先重查实际仓库

不要凭记忆套用分支模型。每次先运行：

```sh
BRANCH="$(git branch --show-current)"
git status --short --branch
git remote -v
git branch -vv
git ls-remote --heads origin
git log --oneline --decorate -10
```

下面的命令以 `origin` 为目标远端；若 `git remote -v` 显示的不是这个远端，先停下确认，不要直接替换。

本票实测（2026-11-24，之后必须重查）：

- `origin` 为 `git@github.com:sigo-sh/sigo.git`。
- 本地有 `main` 和多个 `feat/*` 工作分支；`git ls-remote --heads origin` 返回空，即远端当前没有分支。
- `.github/workflows/ci.yml` 在 `push` 和 `pull_request` 上跑 `pnpm check`（快档，不含 Playwright）；全量 Playwright 只在本地 `pnpm check:full` 里跑。
- 仓库没有长期集成分支、发布/部署 job、PR 模板或自动上线流程。

因此：

- 不假设 GitHub Flow、长期集成分支、staging、release 或 CI 自动部署。
- 远端还没有该分支时，第一次 push 会**创建**远端 ref；推送 `main` 会发布整段历史。两者都按不可逆动作处理。
- 用户要求 PR、部署或发布时，本仓库没有既定流程，停下问大佬，不要自行 `gh pr create` 或触发部署。

## 铁律

- 只有用户明确说「push / 推到远端」才执行；`commit` 完成后不自动 push。
- 不执行 `git push --force`、`--force-with-lease`、`--mirror`、`--delete`、`+refspec`、`--no-verify`。用户要求 force 或删除远端分支时，停下说明会改写/移除已发布历史，让用户单独明确决定，本流程不自动做。
- 工作区必须干净（`git status --porcelain` 为空；忽略文件不算）。有本次任务改动 → 先走 `commit` skill；有无关 WIP → 停下问，绝不在 push 流程里 `git add -A`。
- 推前在同一检出跑通 `pnpm check:full`；失败不推，修完重跑。
- 不推 tag、不推其它分支、不 `git push --all`。

## 前置条件

全部满足才进入推送：

1. **授权清楚**：用户确认了 remote 和目标分支。当前分支与目标分支不一致时先停。
2. **分支正常**：`git branch --show-current` 有输出（不是 detached HEAD），至少有 1 个提交。
3. **工作区干净**：`git status --porcelain` 为空。仅 ignored 文件（`.env*`、`.scratch/`）不算脏。
4. **质量门通过**：在包含这些提交的检出里跑 `pnpm check:full`。该检出还没装依赖时先 `pnpm install --frozen-lockfile`；浏览器缺失时按 README 执行 `pnpm exec playwright install chromium`。不要另开一个不含提交的 worktree 来检查。

   ```sh
   pnpm install --frozen-lockfile   # 仅当该检出还没装依赖
   pnpm check:full
   ```

   `pnpm check:full` 是快档 `pnpm check`（格式、lint、类型、构建、单测）加全量 Playwright，比 CI 多跑 Playwright。读失败输出修到绿；不跳过、不 `--no-verify`。

5. **提交范围可核对**：
   - 已跟踪远端分支：先 `git fetch origin`，再 `git log --oneline "origin/$BRANCH..HEAD"`，确认只有本次授权的提交。
   - 首次推送：`git log --oneline --decorate --max-count=20` 和 `git show --stat` 核对要发布的提交；确认没有凭据或无关 WIP。若提交不是经 `commit` skill 产生，先人工检查 `git log -p` 中涉及认证、密钥、环境变量的改动。
6. **远端可读**：`git ls-remote --heads origin` 成功。认证失败或远端不存在时停下报告，不改 remote 配置。

## 推送

先 dry-run：

```sh
git push --dry-run origin "$BRANCH"
```

以下情况**停下取得明确确认**，不能 dry-run 后直接真推：

- 目标分支是 `main`；
- `git ls-remote --heads origin "refs/heads/$BRANCH"` 为空（首次发布该分支）；
- 远端该分支的 sha 与本地不一致且不是本地可直接快进的祖先（不确定就停）；
- 任何 force、删除、改历史的要求。

确认后执行：

```sh
# 首次推送该分支，设置 upstream
git push -u origin "$BRANCH"

# 已有 upstream 或不需要设置跟踪
git push origin "$BRANCH"
```

不等待 CI 作为完成判据，也不在 push 后自动部署。CI 会按 `.github/workflows/ci.yml` 运行；用户要看结果时再查日志。

## 完成判据

```sh
git rev-parse HEAD
git ls-remote origin "refs/heads/$BRANCH"
git status --short --branch
git rev-list --left-right --count "$BRANCH@{upstream}...HEAD"
```

- 两个 sha 相等，`git rev-list --left-right --count` 输出 `0 0`（behind 0、ahead 0）。`git status` 在同步时可能只显示 `## branch...origin/branch`，不要仅凭这一行判断。
- `ls-remote` 因认证/网络无法执行时，如实报告「远端更新未验证」，不要宣称成功。
- 报告推送的 branch、old..new 范围、`pnpm check:full` 结果和未验证项。

## 失败诊断

| 现象                                                     | 处理                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `non-fast-forward` / `cannot lock ref` / 远端有他人提交  | 停下；不要 force。先 `git fetch origin` 看差异，是否 merge/rebase 由用户决定；尚未成功 push 的历史改写也要明确授权 |
| 认证失败（`Permission denied`、`Authentication failed`） | 停止，报告 remote URL 和错误；不改 SSH key、不换 remote、不用其它账号                                              |
| `pnpm check:full` 失败                                   | 在当前 worktree 修复并重跑；不在 push 流程里临时跳过检查或提交无关改动                                             |
| 推送成功但 CI 红                                         | 读 `.github/workflows/ci.yml` 对应 job 的失败输出；修代码后走正常 commit + push。没有部署 job，不要触发发布        |
| 远端无分支 / 目标为 `main`                               | 按上文停下确认；首次发布和主分支更新都不可当作普通 feature push                                                    |
| 不确定是否该推                                           | 停。保留本地提交，报告已完成的检查，让用户决定                                                                     |

## 边界

- 本仓库远端当前没有分支，本地有 `main` 和 `feat/*` 工作分支。本 skill 未在真实远端执行 push；推送命令和 fast-forward 判据在隔离临时裸仓库验证。真实推送需要用户授权、有效凭据和实际远端状态。
- 推送不等于部署。Web 静态站点、relay Worker、桌面/手机打包按 README 各自手动执行，和本流程无关。
