---
name: commit
description: 在用户明确要求提交 Herdbeat 变更时使用；只暂存用户授权的任务文件，提交前扫描暂存区的敏感文件名和常见凭据，禁止默认 git add -A / git add . / git commit -a，按仓库现有 Conventional Commits 风格写信息。触发词：提交、commit、暂存、生成提交信息、把改动提交。
---

# 提交任务变更

用户要求提交时执行本流程；提交不等于授权把所有工作区改动打包。只提交用户点名的任务范围；范围不清、混入无关 WIP 或发现敏感内容时停下问大佬。

## 1. 只读盘点

并行运行：

```sh
git status --short --branch
git diff --stat
git diff --cached --stat
git log --oneline -5
git rev-parse --show-toplevel
```

把文件分成三类：

- **本次任务**：用户明确授权、与当前票/需求直接相关。
- **无关 WIP**：其它分支、实验、调试文件，不暂存。
- **敏感/生成物**：`.env*`、密钥、抓包、数据库、`dist/`、`.turbo/` 等，不提交。

若当前在 `main`，先确认用户确实要提交到 `main`；本仓库没有分支保护配置，错误提交会直接进本地主分支。授权不明就停。

## 2. 只暂存明确路径

禁止：

```sh
git add -A
git add .
git commit -a
git add -f .env*        # 任何 ignored 文件都要先问
```

只按用户授权的路径暂存：

```sh
git add -- <path-1> <path-2>
```

- 删除文件也用同一路径显式暂存；不为了让 `git status` 干净而扩大范围。
- 若用户的授权是「全部改动」，仍先逐一列出路径再 `git add --` 那些路径；不要退化成 `-A`。
- 暂存后再次检查：

```sh
git diff --cached --stat
git diff --cached
```

确认没有无关文件、二进制、生成物或意外重命名。发现混入就 `git restore --staged <path>` 撤回该路径，只保留任务范围。

## 3. 敏感内容检查

暂存完成后运行：

```sh
bash .agents/skills/commit/scan-staged.sh
```

- 退出码 `0`：通过，继续。
- 退出码 `1`：发现敏感文件名或内容，**停止提交**。把命中的文件/模式告诉用户；由用户决定删除、改为占位符或移出仓库。
- 退出码 `2`：环境/用法错误，先修好再重跑。

扫描范围与限制：

- 只看暂存区（`git diff --cached`），不看未暂存内容；文件名覆盖 `.env*`（`.env.example` 除外）、私钥/证书（含 `.p8`、`.mobileprovision`、`.provisionprofile`）、SQLite、keystore、`id_rsa*`、`google-services.json` 等；内容启发式覆盖 AWS/GitHub/Slack/Stripe 风格令牌、私钥头和长 Bearer 令牌。
- 这是启发式，不替代人工读 diff。涉及认证、加密、中继密钥、设备信任与 grant 的改动必须逐行确认；不确定时停下问。
- 已经提交或推送过的凭据不能靠删文件修复；立即报告并让用户轮换。

## 4. 生成提交信息

- 用户给了原文就用原文，不改写。
- 否则按仓库现有风格，英文 Conventional Commits：

```text
<type>(<scope>): <subject>

<why，可选；需要时用中文>
```

常用 `type`：`feat`、`fix`、`docs`、`test`、`refactor`、`chore`、`build`、`ci`。`scope` 用受影响的包/context/领域，例如 `web`、`mobile`、`desktop`、`companion`、`relay`、`worktree`；不确定就省略 scope。主题说行为，不写「update files」。Herdbeat 票号按现有习惯放主题末尾，如 `(HERD-30)`。

多段正文用 `git commit -F -` 从 stdin 写入；不要用 `-m` 拼大段 shell 引号。

```sh
git commit -m "docs: add worktree, commit and push skills (HERD-30)"
```

不使用 `--no-verify`、`--no-gpg-sign` 或 `--amend`（用户明确要求改写上一次提交时另行处理）。仓库当前没有提交钩子；若以后出现 hook，按 hook 提示修复，不绕过。

## 5. 验证

```sh
git show --stat --oneline HEAD
git status --short
```

- 确认提交只包含授权路径，提交信息符合用户要求或 Conventional Commits。
- 若 hook 或格式化工具改了文件，重新检查 diff；只把本次任务相关改动再次暂存并补提交，不把生成物带进去。
- 有残留的无关改动就保持未暂存，在报告中说明；不要为了「干净」提交它们。

## 6. 失败处理

| 现象               | 处理                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| 扫描退出码 `1`     | 停止；报告命中文件和模式，不提交。由用户决定删除、改成占位符或移出仓库；不要把已暂存的密钥留在 index 里继续操作 |
| 工作区没有授权改动 | 停止，报告「没有可提交的任务变更」；不要为满足提交要求而扩大范围                                                |
| 暂存后发现无关文件 | 先 `git restore --staged <path>` 撤回该路径；若已经 commit，不要自行 amend/reset，停下让用户决定                |
| hook/格式化失败    | 读输出修到通过；不 `--no-verify`。hook 修改文件后重新检查 diff，只补暂存任务路径                                |
| 提交信息被拒       | 按仓库要求修正后重试；不要用空信息或跳过校验                                                                    |

## 7. 停止

提交完成后停在这里，不 push；推送走 `push` skill。报告：提交 sha、提交信息、包含的路径、敏感检查结果、仍未提交的无关改动。
