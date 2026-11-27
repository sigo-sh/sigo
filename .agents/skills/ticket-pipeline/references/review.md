# 统一 review：分区 reviewer

第 5 步用这里的做法，不调内置 `code-review` skill：它在独立执行环境里跑，工作目录和审查目标不跟随实现 worktree，会审到主检出的提交上。

## 分区

先看改动落在哪：

```sh
git diff --stat <base>..HEAD | awk '{print $1}' \
  | sed -E 's#^((apps|contexts|packages|tooling)/[^/]+).*#\1#' | sort | uniq -c | sort -rn
```

按区域拆 2–4 个 reviewer，区域互不重叠。常见三分：

- **服务端与安全**：`contexts/**`、`apps/companion/**`、`apps/desktop/src/**`、`apps/relay/**`、`packages/**`。
- **界面**：`apps/web/**`、`apps/mobile/**`。
- **测试与工具**：`tooling/**`。

改动只落在一两个区域时就少派几个。

## 派发

用 Agent 工具（`general-purpose`，后台并行），一次发出全部 reviewer。每个 prompt 都写明：

- 只读：不改文件、不提交；测试 reviewer 可以按 `docs/agents/acceptance.md` 的隔离方式单跑 spec 复现不稳。
- 实现 worktree 的**绝对路径**，所有 git 命令在那里跑；范围 `git diff <base>..HEAD -- <本区路径>`。
- 先读 `AGENTS.md`、对应 skill（`coding-standards`、`e2e`）和父票的规格、ADR。
- 本区要重点找的缺陷类别，以及流水线逐票攒下的待核实项（偏差、子会话报的可疑点）。
- 每条发现对照 HEAD 核实，给出 `file:line`、一句缺陷、具体失败场景、修法；丢掉推测和纯风格；设上限条数；中文回复。

## 汇总

三份结果加上逐票攒下的清单，合并成 `.scratch/ticket-pipeline/<PARENT>/review.md`：按区域分段，条目编号（A1、B1…），每条标「要修」或「不修：<理由>」。

修复量大时按段开修复会话，顺序执行：一段修完把交接写回 review.md，再开下一段。
