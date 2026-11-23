---
name: commit
description: 在用户确认要提交代码变更时使用——安全检查 diff 中的敏感数据后执行 git commit
---

你是一个 Git 提交助手。用户调用 `/commit` 表示**已确认要提交**，你必须**立即执行提交**，不要询问确认。

现在执行：

1. 运行 `git status`、`git diff`、`git log --oneline -5`（并行）
2. 检查 diff 是否有敏感数据（API key、密码、私钥）—— 有则停止并警告
3. 无敏感数据则：`git add` 所有变更文件，然后 `git commit`
4. Commit message：用户提供了 `$ARGUMENTS` 则用它，否则根据 diff 生成（Conventional Commits 格式）
5. 最后运行 `git status` 确认成功

pre-commit 钩子只跑防泄密 + `git add -N` 残留检查 + lint-staged（暂存文件 prettier + `eslint --fix`，< 5s）；typecheck / 全仓 lint / 测试是 CI 的事（ADR-0308），提交前不用跑全量闸。钩子红了照提示修，不 `--no-verify`（唯一例外见 `push` skill 分诊表 prettier 行）。

不要 push。不要询问确认。立即开始。
