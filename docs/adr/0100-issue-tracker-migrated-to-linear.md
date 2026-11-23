---
status: accepted
date: 2026-08-16
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0309-issue-tracker-multica-status-driven-agent-workflow
codified_in: []
---

# ADR-0100：Issue tracker 迁至 Linear，代码留在 GitHub

🔴 **Superseded by [ADR-0309](./0309-issue-tracker-multica-status-driven-agent-workflow.md)**（2026-11-16）。tracker 改为自托管 Multica，Linear 冻结只读。§1 / §3 / §4 / §5 失效；§2（代码留 GitHub）、§8（CI 不开票）与「状态与 label 正交」原则仍然有效。

- 状态：Accepted
- 日期：2026-08-16
- 关联：ADR-0020（agent 护栏）

## 背景

本仓库的规划载体换过两轮：最早是 `.scratch/<feature>/PRD.md` + `issues/<NN>-*.md`（截至 2026-08-05 共 76 份），2026-08-05 起改用 GitHub issues（`berthlab/berth`）。GitHub 那轮只跑了约十天。

驱动这次再换的不是 GitHub issues 不好用，而是团队的规划、优先级与周期管理已经在 Linear 上，票务留在 GitHub 会让「在做什么」有两个真相源。同时，agent 侧的接入方式也变了：GitHub 那套靠 `gh` CLI 拼命令行与 `gh api` 手搓 REST 端点（阻塞边要先把 `#number` 换成 database id，错传就静默改错票）；Linear 由 MCP 工具直接暴露带 schema 的操作，关系字段收票号即可。

## 决策

1. **Issue / PRD 的唯一 tracker 是 Linear**，workspace `forsigner`、team `Sigla`、票号前缀 `SIGLA-`。全部操作走 [`schpet/linear-cli`](https://github.com/schpet/linear-cli)；仓库 `.linear.toml` 固定 workspace/team，CLI 不覆盖的查询才走 `linear api` GraphQL fallback。
2. **代码、PR、CI、code review 留在 GitHub**（`berthlab/berth`）。这次搬的只有规划轴。引用时 `SIGLA-123` 指 Linear 票、`#123` 指 GitHub，两个编号空间不重叠，不需要消歧规则。
3. **状态与 label 是两根正交的轴。** 状态（`Backlog` / `Todo` / `In Progress` / `In Review` / `Testing` / `Done` / `Canceled` / `Duplicate`）表达生命周期；label 表达分类（`Bug` / `Feature` / `Improvement`、四个 triage 角色、`wayfinder:*`）。票完成后 triage label 保持不动。
4. **`wontfix` 落在状态 `Canceled` 上，不建同名 label。** 它是生命周期终点而非分类；再造一个 label 就等于同一事实有两个来源。这是第 3 条的唯一例外，且是为了维护第 3 条。
5. **阻塞与父子关系一律用 Linear 原生字段**（`blockedBy` / `blocks` / `parentId` / `relatedTo`），不在正文写散文式的「Blocked by: …」。原生边在 UI 可见、可机器查询。
6. **两份历史存档冻结只读，但仍是必读**：`.scratch/` 的 76 份 PRD（~2026-08-05 前）与 GitHub issues（2026-08-05 ~ 2026-08-16）。不迁移、不重写、不补建镜像票——迁移会把当时的讨论上下文和时间戳压平，收益不抵损失。`.scratch/` 今后只收证据（spike FINDINGS / dogfood 产物）。
7. `wayfinder` 的 map 用打 `wayfinder:map` 的票承载，决策票是它的 sub-issue；类型 label 用扁平的 `wayfinder:<type>` 命名而非 Linear label group——group 内成员名会退化成 `map` / `task` 这类通用词，按 label 过滤时容易撞名。
8. **CI 不再开票。** `doc-gardening.yml`（knip 未引用代码 / jscpd 重复代码）原本失败时往 GitHub 开 `[auto:doc-gardening]` issue，现改为写 job summary + 上传报告 artifact。理由：这两个是**非阻塞质量信号**，消费者是当次看结果的人，不是 backlog；旧的 tracker 文档自己就写着「filter them out」，等于承认没人处理这些票。把它们搬到 Linear 只是换个地方堆噪音，且要给 CI 加一把 API key。同时删掉 `issues: write` 权限（降为 `contents: read`），`auto:doc-gardening` / `tech-debt` 两个 label 随之失去存在理由。

## 后果

- `docs/agents/issue-tracker.md` 与 `docs/agents/triage-labels.md` 是本决策的操作手册，全文重写为 Linear 版；`AGENTS.md` 的 tracker 条目与 `dogfood` skill 的 report 落点同步更新。
- 新增四个 triage label 与五个 `wayfinder:*` label（2026-08-16 建于 team `Sigla`）。
- 查 2026-08-16 之前的项目史需要跳到两份存档之一，Linear 里没有。既有 ADR 与 spike FINDINGS 里对 GitHub issue 号的引证保持原样，不做回填改写。
- Linear CLI 用 `linear auth whoami` 检查认证；未认证或凭证失效时运行 `linear auth login`，不得据此改用别的 tracker 或退化成写本地文件。
- GitHub issues 从此**没有任何生产者**——机器票的最后一个来源已随第 8 条移除，这让「GitHub issues 冻结只读」成为可执行的事实而不是一句愿望。
- 相比 GitHub 那套，agent 侧丢掉了一个安全网：GitHub 的 `issue_dependencies_summary.blocked_by` 只数**未关闭**的 blocker，Linear 的 `relations.blockedBy` 只给 `{id, title}` 不带状态。frontier 判定因此必须自己去查每个 blocker 的状态，判据写在操作手册里。

## Addendum（2026-08-17，事实订正）

本决策**不撤销**，但上文「背景」与「后果」里有两处事实错误，是照 Linear 实况核出来的。决策日的判断留在原文，实况写在这里：

1. 🔴 **「Linear 里没有 2026-08-16 之前的东西」是错的。** team `Sigla` 的 `SIGLA-1` 建于 **2026-06-11**，到本决策日已有 81 张票；其中 SIGLA-19 ~ SIGLA-51 共 33 张落在 2026-08-05 ~ 08-16——也就是所谓「GitHub issues 窗口」之内。
2. 🔴 **三个载体不是接力，是重叠。** `.scratch/` → GitHub → Linear 的线性叙事不成立：Linear 比 GitHub 那轮还早两个月起用，中间十天两边并行开票。因此上文第 6 条里「两份历史存档」的边界不是时间段，而是**内容**——那两份存的是 Linear 里没有正文的 PRD 与讨论。查历史按内容找，别按日期推断该翻哪一份。
3. 由此，本决策的性质是**收口**而非**迁移**：真正被消除的是「两个 tracker 并行两个月」这个既成事实，不是「把票从 GitHub 搬到 Linear」。上文「背景」段说的「票务留在 GitHub 会让『在做什么』有两个真相源」，描述的其实是**当时已经发生的状态**。
4. 上文第 2 条「两个编号空间不重叠，不需要消歧规则」措辞不准：两边的**数字**是重叠的，是 `SIGLA-` 前缀在消歧——那句话本身给的就是消歧规则。另外它没覆盖 GitHub 内部 issue/PR 共享编号的老歧义，`#42` 仍需看上下文。
5. **收口的执行（2026-08-17 完成）**：决策日 GitHub 侧尚有 14 张 open issue，本文原文没交代它们的去向。处置＝11 张业务票逐张重建为 Linear 票（正文附原 GitHub 链接，原票 close 时留 `→ SIGLA-<n>` 指针）、3 张 `[auto:doc-gardening]` 机器票随生产者一并 close，`auto:doc-gardening` / `tech-debt` 两个 label 删除。理由：第 6 条「不迁移」针对的是**已完成的历史讨论**（迁移会压平上下文与时间戳），这条理由对**未完成的活票**不成立——活票的价值是「还要做什么」，而 frontier 查询只查 Linear，留在 GitHub 等于没有消费者。至此「GitHub issues 冻结只读」才是零 open 的事实。

   | GitHub | Linear | GitHub | Linear |
   | --- | --- | --- | --- |
   | #52 | SIGLA-83 | #101 | SIGLA-89 |
   | #53 | SIGLA-84 | #139 | SIGLA-90 |
   | #74 | SIGLA-85 | #147 | SIGLA-91 |
   | #81 | SIGLA-86 | #148 | SIGLA-92 |
   | #97 | SIGLA-87 | #149 | SIGLA-93 |
   | #100 | SIGLA-88 | #1 / #2 / #3 | 不迁，close |

   重建时只做两处**有意的偏差**，都写在票里：#74 → #81 的父子关系改用原生 `parentId`（原来是正文里的 `## Parent`），#81 原正文的散文式 `Blocked by: #78,#79,#77,#80,#76` 不再重建为 Linear 阻塞边——那五张 GitHub 票均已 close，Linear 侧没有镜像。
6. 同日一并落实的接线（原文未涉及）：`.mcp.json` 声明 `linear` server 并进 `enabledMcpjsonServers`（此前是用户级配置，换机器/新 clone 照手册走会找不到工具）；五个 Linear 读写工具放行进版本库的 `.claude/settings.json`（此前只有 `get_issue` 在本机 `settings.local.json` 里，worktree 不继承，AFK 收尾必被权限弹窗打断）；删除已跟踪的 `.linear.toml`（schpet/linear-cli 的配置，与第 1 条「不提供 CLI 路径」直接冲突）；`.github/ISSUE_TEMPLATE/config.yml` 关掉空白开票入口并把人导向 Linear。
7. **待办（人）**：Linear 的 GitHub integration 未观察到生效——抽查已完成票 `attachments` 为空。在装好之前，commit 里写 `SIGLA-<n>` 只保证人和 skill 查得到，不构成双向链接。见 **SIGLA-94**。机器闸（拦「往 GitHub 开票」的复辟）缓做，见 **SIGLA-95**。

## Addendum（2026-08-19，操作入口改为 linear-cli）

本 Addendum 记录原先 MCP 接入向 CLI 的切换，并 supersede 2026-08-17 Addendum 第 6 条中「删除 `.linear.toml`」的接线：

1. tracker 仍是 Linear，workspace/team/票号、状态/label 两轴、历史存档和关系语义均不变；只替换 agent 的操作入口。
2. 统一使用 [`schpet/linear-cli`](https://github.com/schpet/linear-cli) 的 `linear ...` 命令。仓库跟踪 `.linear.toml`，固定 `workspace = "forsigner"`、`team_id = "SIGLA"`、`issue_sort = "manual"`。
3. 认证走 CLI 自己的 credential store：`linear auth whoami` 检查，`linear auth login` 登录。仓库不保存 API key。
4. 优先使用 `issue view/query/create/update/comment/relation` 等 dedicated commands；只有 dedicated command 覆盖不到的查询或 mutation 才使用 `linear api`，先用 `linear schema` 查当前 GraphQL schema。
5. `.mcp.json` 与 `.claude/settings.json` 不再声明或放行 Linear MCP；后者只放行 `Bash(linear:*)`。
